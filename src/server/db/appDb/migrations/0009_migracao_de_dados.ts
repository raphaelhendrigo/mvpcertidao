/**
 * MIGRATION 0009 — livro de execuções e checkpoint da MIGRAÇÃO DE DADOS.
 *
 * POR QUE O CHECKPOINT MORA NO BANCO DE DESTINO, e não num arquivo.
 *
 * A retomada só é segura se o registro "a tabela X foi carregada até o id N"
 * for gravado na MESMA transação que gravou as linhas até N. Num arquivo
 * separado isso é impossível: o processo pode morrer entre o commit do lote e
 * a escrita do arquivo, e a retomada recarregaria linhas já presentes (ou,
 * pior, pularia linhas se a ordem fosse a inversa).
 *
 * Com o checkpoint no destino, o par (lote, checkpoint) é atômico. Uma queda
 * de energia deixa o destino num PREFIXO consistente da origem, e a retomada
 * sabe exatamente onde continuar.
 *
 * A IDEMPOTÊNCIA NÃO DEPENDE DISTO. A carga preserva o id da origem como PK do
 * destino e insere com `WHERE NOT EXISTS`, então reexecutar do zero também é
 * seguro — o checkpoint existe para não RELER 1.718 linhas à toa e para deixar
 * a trilha do que foi feito. Duas defesas independentes, de propósito: a
 * correção não fica pendurada só no checkpoint.
 *
 * `origem_sha256` É PARTE DO CONTRATO DE RETOMADA. Retomar contra um arquivo
 * de origem diferente do que iniciou a execução misturaria dois estados da
 * base. O migrador recusa; a coluna é o que permite recusar.
 */

import type { AppMigration } from "../appDbMigrations";

export const migracaoDeDados: AppMigration = {
  id: "0009_migracao_de_dados",
  name: "Livro de execucoes e checkpoint da migracao de dados sql.js -> SQL Server",
  statements: [
    `IF OBJECT_ID(N'app.migracao_dados_execucao', N'U') IS NULL
     CREATE TABLE app.migracao_dados_execucao (
       execucao_id    NVARCHAR(80)  CONSTRAINT PK_app_migracao_exec PRIMARY KEY,
       -- Caminho COMO INFORMADO, para a trilha dizer de onde veio o dado.
       origem_caminho NVARCHAR(400) NOT NULL,
       -- Identidade do SNAPSHOT. Retomada exige o mesmo arquivo.
       origem_sha256  NVARCHAR(64)  NOT NULL,
       origem_bytes   BIGINT        NOT NULL,
       modo           NVARCHAR(20)  NOT NULL CONSTRAINT CK_app_migracao_modo
                        CHECK (modo IN (N'dry-run', N'laboratorio', N'corte')),
       status         NVARCHAR(20)  NOT NULL CONSTRAINT CK_app_migracao_status
                        CHECK (status IN (N'EM_ANDAMENTO', N'CONCLUIDA', N'ABORTADA')),
       iniciada_em    DATETIME2(3)  NOT NULL
                        CONSTRAINT DF_app_migracao_iniciada DEFAULT (SYSUTCDATETIME()),
       concluida_em   DATETIME2(3)  NULL,
       -- Principal EFETIVO que rodou (SUSER_SNAME), nao o que o .env dizia.
       executada_por  NVARCHAR(200) NOT NULL,
       observacao     NVARCHAR(2000) NULL
     );`,

    `IF OBJECT_ID(N'app.migracao_dados_checkpoint', N'U') IS NULL
     CREATE TABLE app.migracao_dados_checkpoint (
       execucao_id       NVARCHAR(80)  NOT NULL,
       -- Nome da tabela de ORIGEM (o plano casa origem -> destino).
       tabela            NVARCHAR(200) NOT NULL,
       -- Ultima chave JA CARREGADA E CONFIRMADA. NULL = nada carregado ainda.
       -- NVARCHAR porque a chave pode ser inteira (ids) ou texto (run_id).
       ultima_chave      NVARCHAR(200) NULL,
       linhas_carregadas INT           NOT NULL
                           CONSTRAINT DF_app_migracao_ckpt_linhas DEFAULT (0),
       concluida         BIT           NOT NULL
                           CONSTRAINT DF_app_migracao_ckpt_concl DEFAULT (0),
       atualizado_em     DATETIME2(3)  NOT NULL
                           CONSTRAINT DF_app_migracao_ckpt_atual DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT PK_app_migracao_ckpt PRIMARY KEY (execucao_id, tabela),
       CONSTRAINT FK_app_migracao_ckpt_exec FOREIGN KEY (execucao_id)
         REFERENCES app.migracao_dados_execucao(execucao_id)
     );`,

    // Relatório de reconciliação PERSISTIDO. Sem isto, a prova de que a
    // migração conferiu vive só no stdout de quem rodou — e some.
    // Guarda HASH, nunca dado: ver `reconciliacao.ts`.
    `IF OBJECT_ID(N'app.migracao_dados_reconciliacao', N'U') IS NULL
     CREATE TABLE app.migracao_dados_reconciliacao (
       execucao_id    NVARCHAR(80)  NOT NULL,
       tabela         NVARCHAR(200) NOT NULL,
       destino        NVARCHAR(200) NOT NULL,
       linhas_origem  INT           NOT NULL,
       linhas_destino INT           NOT NULL,
       hash_origem    NVARCHAR(64)  NOT NULL,
       hash_destino   NVARCHAR(64)  NOT NULL,
       contagem_bate  BIT           NOT NULL,
       hash_bate      BIT           NOT NULL,
       verificada_em  DATETIME2(3)  NOT NULL
                        CONSTRAINT DF_app_migracao_rec_em DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT PK_app_migracao_rec PRIMARY KEY (execucao_id, tabela),
       CONSTRAINT FK_app_migracao_rec_exec FOREIGN KEY (execucao_id)
         REFERENCES app.migracao_dados_execucao(execucao_id)
     );`,

    // ------------------------------------------------------------------
    // PERMISSÕES. O RUNTIME NÃO MIGRA.
    //
    // Estas tabelas pertencem ao MIGRATOR. O runtime da aplicação recebe
    // SELECT — para que `/health` possa um dia dizer "migrado em X" — e é
    // explicitamente NEGADO de escrever. Se o runtime pudesse gravar aqui,
    // a separação migrator/runtime seria decorativa.
    // ------------------------------------------------------------------
    `IF EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'mvp_runtime')
     BEGIN
       GRANT SELECT ON app.migracao_dados_execucao TO mvp_runtime;
       GRANT SELECT ON app.migracao_dados_checkpoint TO mvp_runtime;
       GRANT SELECT ON app.migracao_dados_reconciliacao TO mvp_runtime;
       DENY INSERT, UPDATE, DELETE ON app.migracao_dados_execucao TO mvp_runtime;
       DENY INSERT, UPDATE, DELETE ON app.migracao_dados_checkpoint TO mvp_runtime;
       DENY INSERT, UPDATE, DELETE ON app.migracao_dados_reconciliacao TO mvp_runtime;
     END;`,

    // PÓS-CONDIÇÃO: uma migration que "aplica" sem deixar o objeto no lugar é
    // pior que uma que falha, porque marca o histórico como concluída.
    `IF OBJECT_ID(N'app.migracao_dados_execucao', N'U') IS NULL
        OR OBJECT_ID(N'app.migracao_dados_checkpoint', N'U') IS NULL
        OR OBJECT_ID(N'app.migracao_dados_reconciliacao', N'U') IS NULL
       THROW 50090, 'Pos-condicao da 0009 falhou: tabelas de controle da migracao ausentes.', 1;`
  ]
};
