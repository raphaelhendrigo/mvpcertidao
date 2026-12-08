/**
 * MIGRATION 0007 — execuções do detector, checkpoint e trilha de lotes.
 *
 * MOTIVO: `deteccao.ts` é um módulo puro, testado, com triagem e prioridade
 * explicável — e nada lê a fonte para produzir achados. A fila de `OPERACAO`
 * está vazia e continuaria vazia. Falta o que esta migration sustenta: uma
 * EXECUÇÃO com identidade, procedência, contagens reconciliáveis e um ponto de
 * retomada.
 *
 * O QUE CADA DECISÃO DE MODELAGEM EVITA
 *
 *   - `estado` com seis valores, e não um booleano `concluido`. `PARCIAL` é o
 *     estado que existe para impedir a mentira mais fácil deste domínio:
 *     apresentar uma execução truncada como concluída. Uma execução que
 *     alcançou um teto, perdeu a conexão no meio ou foi cancelada não é uma
 *     execução concluída com menos resultados — é outra coisa.
 *
 *   - CONTAGENS SEPARADAS: lidos, elegíveis, detectados, duplicados, rejeitados
 *     e com erro. Um único "total" não permite reconciliar nada. Com estas seis,
 *     `lidos = elegiveis + rejeitados + com_erro` é uma identidade verificável,
 *     e `detectados + duplicados = elegiveis` é outra.
 *
 *   - `total_declarado` separado de `lidos`. O primeiro é o que a FONTE diz que
 *     existe; o segundo é o que a execução conseguiu ler. A diferença entre os
 *     dois é a cobertura, e ela precisa ser calculável sem adivinhação.
 *
 *   - `high_water_mark` como TEXTO. As chaves de origem do e-TCM são opacas
 *     (`TC/000900/2022`); guardar o ponto de retomada como número reproduziria
 *     a regressão histórica de converter `cod_processo` para inteiro.
 *
 *   - ÍNDICE ÚNICO FILTRADO sobre `escopo` para os estados ativos. É assim que
 *     duas execuções do mesmo escopo não rodam ao mesmo tempo **sem** travar
 *     nenhuma tabela da origem: a exclusão é uma restrição no banco PRÓPRIO.
 *     A §10.4 proíbe `UPDLOCK`/`READPAST` em tabela institucional, e aqui não
 *     há nenhuma envolvida.
 *
 *   - `cancelamento_solicitado` como BIT que o job LÊ entre lotes. Cancelar não
 *     mata a execução no meio de uma transação: marca o pedido, e o job para no
 *     limite de lote seguinte, com checkpoint gravado. É a diferença entre
 *     cancelar e corromper.
 *
 *   - PROCEDÊNCIA DA FONTE copiada para a linha da execução. O `.env` muda; a
 *     execução precisa registrar o que valia QUANDO ela rodou. Sem isso,
 *     "a fonte estava atualizada?" viraria uma pergunta sobre a configuração de
 *     hoje.
 *
 * ADITIVA. Não altera nem remove objeto das migrations 0001–0006.
 */

import type { AppMigration } from "../appDbMigrations";

export const execucaoDeteccao: AppMigration = {
  id: "0007_execucao_deteccao",
  name: "Execucoes do detector, checkpoint retomavel e trilha de lotes",
  statements: [
    // -----------------------------------------------------------------------
    // 1) EXECUÇÕES
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'dq.deteccao_execucoes', N'U') IS NULL
     CREATE TABLE dq.deteccao_execucoes (
       id              UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_dq_deteccao_execucoes PRIMARY KEY
                         CONSTRAINT DF_dq_deteccao_execucoes_id DEFAULT (NEWID()),
       -- Unidade de exclusividade. Duas execucoes do mesmo escopo nao coexistem.
       escopo          NVARCHAR(80)  NOT NULL,
       fila            NVARCHAR(30)  NOT NULL CONSTRAINT CK_dq_deteccao_execucoes_fila
                         CHECK (fila IN (N'OPERACAO', N'AMOSTRA_OURO', N'INVESTIGACAO_REGRA')),
       estado          NVARCHAR(20)  NOT NULL CONSTRAINT CK_dq_deteccao_execucoes_estado
                         CHECK (estado IN (N'CRIADO', N'EM_EXECUCAO', N'PARCIAL',
                                           N'CANCELADO', N'FALHOU', N'CONCLUIDO')),

       -- --------------------------------------------------- PROCEDENCIA
       -- Copiada da fonte no inicio da execucao. A configuracao muda; isto nao.
       modo_fonte      NVARCHAR(30)  NOT NULL CONSTRAINT CK_dq_deteccao_execucoes_modo
                         CHECK (modo_fonte IN (N'demo', N'replica', N'production_readonly')),
       snapshot_id     NVARCHAR(80)  NULL,
       fonte_ambiente  NVARCHAR(120) NULL,
       fonte_database  NVARCHAR(120) NULL,
       fonte_esquema_versao NVARCHAR(60) NULL,
       fonte_mecanismo NVARCHAR(40)  NULL,
       fonte_atualizada_em DATETIME2(3) NULL,
       fonte_qualidade_atualidade NVARCHAR(20) NULL,
       fonte_limitacoes NVARCHAR(MAX) NULL,
       versao_regras   NVARCHAR(60)  NOT NULL,

       leitura_inicio  DATETIME2(3)  NULL,
       leitura_fim     DATETIME2(3)  NULL,

       -- ----------------------------------------------------- COBERTURA
       -- O que a FONTE diz que existe, e o que a execucao conseguiu ler.
       total_declarado BIGINT        NULL,
       lidos           BIGINT        NOT NULL CONSTRAINT DF_dq_deteccao_lidos DEFAULT (0),
       elegiveis       BIGINT        NOT NULL CONSTRAINT DF_dq_deteccao_eleg DEFAULT (0),
       detectados      BIGINT        NOT NULL CONSTRAINT DF_dq_deteccao_det DEFAULT (0),
       duplicados      BIGINT        NOT NULL CONSTRAINT DF_dq_deteccao_dup DEFAULT (0),
       rejeitados      BIGINT        NOT NULL CONSTRAINT DF_dq_deteccao_rej DEFAULT (0),
       com_erro        BIGINT        NOT NULL CONSTRAINT DF_dq_deteccao_err DEFAULT (0),
       truncado        BIT           NOT NULL CONSTRAINT DF_dq_deteccao_trunc DEFAULT (0),

       -- ----------------------------------------------------- CONTROLE
       cancelamento_solicitado BIT   NOT NULL CONSTRAINT DF_dq_deteccao_cancel DEFAULT (0),
       heartbeat_em    DATETIME2(3)  NULL,
       -- Ate quando a posse do escopo vale sem heartbeat. Um processo morto
       -- nao pode bloquear o escopo para sempre.
       lease_ate       DATETIME2(3)  NULL,
       executor        NVARCHAR(120) NULL,
       motivo_encerramento NVARCHAR(1000) NULL,

       criado_em       DATETIME2(3)  NOT NULL CONSTRAINT DF_dq_deteccao_criado DEFAULT (SYSUTCDATETIME()),
       atualizado_em   DATETIME2(3)  NOT NULL CONSTRAINT DF_dq_deteccao_atual DEFAULT (SYSUTCDATETIME()),
       versao          ROWVERSION    NOT NULL
     );`,

    /**
     * EXCLUSIVIDADE POR ESCOPO, sem lock na origem.
     *
     * Um indice unico FILTRADO nos estados ativos: no maximo uma execucao
     * `CRIADO` ou `EM_EXECUCAO` por escopo. Execucoes encerradas (concluidas,
     * parciais, canceladas, falhas) saem do filtro e nao bloqueiam a proxima.
     */
    `IF INDEXPROPERTY(OBJECT_ID(N'dq.deteccao_execucoes'), N'UQ_dq_deteccao_escopo_ativo', N'IndexID') IS NULL
     CREATE UNIQUE INDEX UQ_dq_deteccao_escopo_ativo ON dq.deteccao_execucoes(escopo)
       WHERE estado IN (N'CRIADO', N'EM_EXECUCAO');`,

    `IF INDEXPROPERTY(OBJECT_ID(N'dq.deteccao_execucoes'), N'IX_dq_deteccao_estado', N'IndexID') IS NULL
     CREATE INDEX IX_dq_deteccao_estado ON dq.deteccao_execucoes(estado, criado_em DESC);`,

    // -----------------------------------------------------------------------
    // 2) CHECKPOINT — uma linha por execução, atualizada após lote confirmado
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'dq.deteccao_checkpoints', N'U') IS NULL
     CREATE TABLE dq.deteccao_checkpoints (
       execucao_id    UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_dq_deteccao_checkpoints PRIMARY KEY,
       lote_seq       INT           NOT NULL CONSTRAINT DF_dq_deteccao_ckpt_lote DEFAULT (0),
       -- Chave de origem do ULTIMO item confirmado. Texto opaco, nunca numero.
       ultima_chave   NVARCHAR(200) NULL,
       lidos_ate      BIGINT        NOT NULL CONSTRAINT DF_dq_deteccao_ckpt_lidos DEFAULT (0),
       confirmado_em  DATETIME2(3)  NOT NULL CONSTRAINT DF_dq_deteccao_ckpt_em DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT FK_dq_deteccao_ckpt_exec FOREIGN KEY (execucao_id)
         REFERENCES dq.deteccao_execucoes(id)
     );`,

    // -----------------------------------------------------------------------
    // 3) TRILHA DE LOTES — append-only
    //
    // Um lote perdido precisa ser detectavel. A sequencia e contigua por
    // execucao; um salto e a evidencia de que algo nao foi confirmado.
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'audit.deteccao_lotes', N'U') IS NULL
     CREATE TABLE audit.deteccao_lotes (
       seq            BIGINT IDENTITY(1,1) CONSTRAINT PK_audit_deteccao_lotes PRIMARY KEY,
       execucao_id    UNIQUEIDENTIFIER NOT NULL,
       lote_seq       INT           NOT NULL,
       lidos          INT           NOT NULL,
       elegiveis      INT           NOT NULL,
       detectados     INT           NOT NULL,
       duplicados     INT           NOT NULL,
       rejeitados     INT           NOT NULL,
       com_erro       INT           NOT NULL,
       primeira_chave NVARCHAR(200) NULL,
       ultima_chave   NVARCHAR(200) NULL,
       duracao_ms     INT           NULL,
       ocorrido_em    DATETIME2(3)  NOT NULL CONSTRAINT DF_audit_deteccao_lotes_em DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT FK_audit_deteccao_lotes_exec FOREIGN KEY (execucao_id)
         REFERENCES dq.deteccao_execucoes(id),
       CONSTRAINT UQ_audit_deteccao_lotes UNIQUE (execucao_id, lote_seq)
     );`,

    `IF INDEXPROPERTY(OBJECT_ID(N'audit.deteccao_lotes'), N'IX_audit_deteccao_lotes_exec', N'IndexID') IS NULL
     CREATE INDEX IX_audit_deteccao_lotes_exec ON audit.deteccao_lotes(execucao_id, lote_seq);`,

    // -----------------------------------------------------------------------
    // 4) Menor privilégio.
    //
    // O detector CRIA e ATUALIZA execucoes e checkpoints; nao apaga nada. A
    // trilha de lotes e append-only como toda auditoria.
    // -----------------------------------------------------------------------
    `IF DATABASE_PRINCIPAL_ID(N'mvp_runtime') IS NOT NULL
     BEGIN
       GRANT SELECT, INSERT, UPDATE ON dq.deteccao_execucoes TO mvp_runtime;
       DENY DELETE ON dq.deteccao_execucoes TO mvp_runtime;

       GRANT SELECT, INSERT, UPDATE ON dq.deteccao_checkpoints TO mvp_runtime;
       DENY DELETE ON dq.deteccao_checkpoints TO mvp_runtime;

       GRANT SELECT, INSERT ON audit.deteccao_lotes TO mvp_runtime;
       DENY UPDATE, DELETE ON audit.deteccao_lotes TO mvp_runtime;
     END;`
  ]
};
