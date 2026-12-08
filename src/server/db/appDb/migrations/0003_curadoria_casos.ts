/**
 * MIGRATION 0003 — casos, decisões e trilha da CURADORIA HUMANA.
 *
 * MOTIVO: `dq.saneamento_revisao_manual` (criada na `0001`, reforçada na `0002`)
 * guarda UMA revisão por linha, com `status` textual, `revisor`/`aprovador` como
 * strings de nome de usuário e nenhuma versão. Ela sustenta o fluxo legado de
 * "registrar e aprovar", e continua intacta.
 *
 * Ela NÃO sustenta o fluxo dos dois servidores da CP, que precisa de: rodadas de
 * decisão, relação tipada entre cadastros, evidência vista, proposta separada da
 * decisão, reserva com prazo, concorrência otimista e adjudicação de divergência.
 * Forçar isso em colunas novas da tabela antiga produziria uma tabela que
 * significa duas coisas diferentes conforme a linha.
 *
 * DECISÕES DE MODELAGEM que o domínio (`src/server/domain/curadoria/`) exige:
 *
 *   - PK `UNIQUEIDENTIFIER` própria. §8: "PKs independentes de CNPJ/nome/hash
 *     mutável". O identificador do caso não deriva de nada do dado.
 *   - `fingerprint` UNIQUE. §8: dois achados iguais em execuções sucessivas
 *     reencontram o caso existente em vez de criar fila duplicada.
 *   - `versao ROWVERSION`. Concorrência otimista. NUNCA é data/hora nem PK, e
 *     trafega como token opaco (o repositório converte para base64).
 *   - Reserva na PRÓPRIA tabela da aplicação, com `reservado_ate`. A §10.4 proíbe
 *     `UPDLOCK/READPAST` em tabela institucional; aqui não há tabela
 *     institucional envolvida, e a reserva é um UPDATE condicional com OUTPUT.
 *   - `dq.curadoria_decisoes` é APPEND-ONLY e tem UNIQUE
 *     `(caso_id, rodada, autor_user_id)`: ninguém vota duas vezes na mesma
 *     rodada, e a segregação de funções fica verificável na trilha.
 *   - A proposta de valor é tabela SEPARADA da decisão. Confirmar um problema
 *     não cria proposta; é a diferença entre "encerrar a tarefa" e "completar o
 *     cadastro" (§10.2).
 *   - `audit.curadoria_eventos` grava em UTC (`SYSUTCDATETIME`). Apresentação em
 *     America/Sao_Paulo é responsabilidade da UI.
 *
 * NENHUMA coluna guarda CNPJ, CPF ou razão social completos: apenas hash,
 * máscara e preview truncado, como a `0001` e `docs/lgpd-e-seguranca.md`.
 *
 * Esta migration é ADITIVA. Não altera nem remove objeto da `0001`/`0002`.
 */

import type { AppMigration } from "../appDbMigrations";

export const curadoriaCasos: AppMigration = {
  id: "0003_curadoria_casos",
  name: "Casos, decisoes, propostas, idempotencia e eventos da curadoria humana",
  statements: [
    // -----------------------------------------------------------------------
    // 1) CASOS
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'dq.curadoria_casos', N'U') IS NULL
     CREATE TABLE dq.curadoria_casos (
       id                UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_dq_curadoria_casos PRIMARY KEY
                           CONSTRAINT DF_dq_curadoria_casos_id DEFAULT (NEWID()),
       codigo_publico    NVARCHAR(40)  NOT NULL CONSTRAINT UQ_dq_curadoria_casos_codigo UNIQUE,
       assunto           NVARCHAR(80)  NOT NULL,
       fila              NVARCHAR(30)  NOT NULL CONSTRAINT CK_dq_curadoria_casos_fila
                           CHECK (fila IN (N'OPERACAO', N'AMOSTRA_OURO', N'INVESTIGACAO_REGRA')),
       estado            NVARCHAR(40)  NOT NULL CONSTRAINT CK_dq_curadoria_casos_estado
                           CHECK (estado IN (N'NOVO', N'EM_ANALISE', N'AGUARDANDO_EVIDENCIA',
                                             N'AGUARDANDO_CONFERENCIA', N'DIVERGENTE', N'VALIDADO',
                                             N'REJEITADO', N'PUBLICADO_NA_CAMADA_CURADA',
                                             N'REABERTO', N'SUPERADO')),
       prioridade        INT           NOT NULL CONSTRAINT DF_dq_curadoria_casos_prio DEFAULT (50),
       motivo_prioridade NVARCHAR(400) NOT NULL CONSTRAINT DF_dq_curadoria_casos_motivo DEFAULT (N''),
       exige_dois_usuarios BIT         NOT NULL CONSTRAINT DF_dq_curadoria_casos_dois DEFAULT (1),
       afeta_certidao    BIT           NOT NULL CONSTRAINT DF_dq_curadoria_casos_cert DEFAULT (0),
       -- Procedencia: de qual execucao e de qual versao da fonte o caso nasceu.
       run_id            NVARCHAR(80)  NULL,
       snapshot_id       NVARCHAR(80)  NULL,
       -- Idempotencia da DETECCAO: mesma evidencia reencontra o mesmo caso.
       fingerprint       NVARCHAR(128) NOT NULL CONSTRAINT UQ_dq_curadoria_casos_fp UNIQUE,
       observacoes_robo  NVARCHAR(MAX) NULL,
       -- Reserva de tarefa (§10.4).
       reservado_por     INT           NULL,
       reservado_ate     DATETIME2(3)  NULL,
       reserva_heartbeat DATETIME2(3)  NULL,
       -- Referencia ao caso que substituiu este, quando SUPERADO.
       superado_por      UNIQUEIDENTIFIER NULL,
       criado_em         DATETIME2(3)  NOT NULL CONSTRAINT DF_dq_curadoria_casos_criado DEFAULT (SYSUTCDATETIME()),
       atualizado_em     DATETIME2(3)  NOT NULL CONSTRAINT DF_dq_curadoria_casos_atual DEFAULT (SYSUTCDATETIME()),
       -- Concorrencia otimista. Nao e data/hora e nao e PK.
       versao            ROWVERSION    NOT NULL,
       CONSTRAINT FK_dq_curadoria_casos_reserva FOREIGN KEY (reservado_por) REFERENCES app.users(id),
       CONSTRAINT FK_dq_curadoria_casos_superado FOREIGN KEY (superado_por) REFERENCES dq.curadoria_casos(id)
     );`,

    // -----------------------------------------------------------------------
    // 2) DECISÕES — append-only
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'dq.curadoria_decisoes', N'U') IS NULL
     CREATE TABLE dq.curadoria_decisoes (
       id                UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_dq_curadoria_decisoes PRIMARY KEY
                           CONSTRAINT DF_dq_curadoria_decisoes_id DEFAULT (NEWID()),
       caso_id           UNIQUEIDENTIFIER NOT NULL,
       rodada            NVARCHAR(20)  NOT NULL CONSTRAINT CK_dq_curadoria_decisoes_rodada
                           CHECK (rodada IN (N'PRIMEIRA', N'CONFERENCIA', N'ADJUDICACAO')),
       -- Vem da SESSAO autenticada, nunca do corpo da requisicao (§6).
       autor_user_id     INT           NOT NULL,
       resultado         NVARCHAR(40)  NOT NULL CONSTRAINT CK_dq_curadoria_decisoes_resultado
                           CHECK (resultado IN (N'CONFIRMAR_PROBLEMA', N'REJEITAR_SUSPEITA',
                                                N'CONFIRMAR_CORRECAO_PROPOSTA', N'PROPOR_OUTRA_CORRECAO',
                                                N'EVIDENCIA_INSUFICIENTE', N'NAO_APLICAVEL',
                                                N'ENCAMINHAR_SUPERVISAO', N'REABRIR')),
       relacao           NVARCHAR(40)  NULL CONSTRAINT CK_dq_curadoria_decisoes_relacao
                           CHECK (relacao IS NULL OR relacao IN (N'MESMO_ESTABELECIMENTO',
                                  N'ESTABELECIMENTOS_MESMA_RAIZ', N'ALIAS_DENOMINACAO_HISTORICA',
                                  N'ENTIDADES_DISTINTAS', N'POSSIVEL_SUCESSAO_A_ANALISAR', N'INCONCLUSIVO')),
       justificativa     NVARCHAR(4000) NULL,
       evidencias_json   NVARCHAR(MAX) NOT NULL CONSTRAINT DF_dq_curadoria_decisoes_ev DEFAULT (N'[]'),
       -- Qual versao do caso o revisor tinha na tela quando decidiu.
       versao_caso_vista VARBINARY(8)  NULL,
       -- Versao da regra/modelo que produziu a sugestao conferida.
       versao_proposta   NVARCHAR(60)  NULL,
       registrado_em     DATETIME2(3)  NOT NULL CONSTRAINT DF_dq_curadoria_decisoes_reg DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT FK_dq_curadoria_decisoes_caso FOREIGN KEY (caso_id) REFERENCES dq.curadoria_casos(id),
       CONSTRAINT FK_dq_curadoria_decisoes_autor FOREIGN KEY (autor_user_id) REFERENCES app.users(id),
       -- Ninguem vota duas vezes na mesma rodada do mesmo caso.
       CONSTRAINT UQ_dq_curadoria_decisoes_rodada UNIQUE (caso_id, rodada, autor_user_id)
     );`,

    // -----------------------------------------------------------------------
    // 3) PROPOSTAS — separadas da decisão, de propósito
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'dq.curadoria_propostas', N'U') IS NULL
     CREATE TABLE dq.curadoria_propostas (
       id                  UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_dq_curadoria_propostas PRIMARY KEY
                             CONSTRAINT DF_dq_curadoria_propostas_id DEFAULT (NEWID()),
       caso_id             UNIQUEIDENTIFIER NOT NULL,
       decisao_id          UNIQUEIDENTIFIER NULL,
       campo               NVARCHAR(120) NOT NULL,
       -- PROTEGIDOS: hash/mascara/preview. Nunca o identificador completo.
       valor_original_masc NVARCHAR(120) NULL,
       valor_original_hash NVARCHAR(128) NULL,
       valor_proposto_masc NVARCHAR(120) NULL,
       valor_proposto_hash NVARCHAR(128) NULL,
       origem              NVARCHAR(40)  NOT NULL CONSTRAINT CK_dq_curadoria_propostas_origem
                             CHECK (origem IN (N'ROBO', N'REVISOR', N'ADJUDICACAO')),
       -- So vira publicavel quando a decisao que a sustenta e validada.
       elegivel_publicacao BIT           NOT NULL CONSTRAINT DF_dq_curadoria_propostas_eleg DEFAULT (0),
       criado_em           DATETIME2(3)  NOT NULL CONSTRAINT DF_dq_curadoria_propostas_criado DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT FK_dq_curadoria_propostas_caso FOREIGN KEY (caso_id) REFERENCES dq.curadoria_casos(id),
       CONSTRAINT FK_dq_curadoria_propostas_dec FOREIGN KEY (decisao_id) REFERENCES dq.curadoria_decisoes(id)
     );`,

    // -----------------------------------------------------------------------
    // 4) IDEMPOTÊNCIA de operação crítica (§10.4)
    //
    // Mesma chave + mesmo payload devolve o resultado original; mesma chave com
    // payload diferente e CONFLITO. O hash do payload e o que distingue os dois.
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'dq.curadoria_idempotencia', N'U') IS NULL
     CREATE TABLE dq.curadoria_idempotencia (
       chave         NVARCHAR(120) NOT NULL CONSTRAINT PK_dq_curadoria_idem PRIMARY KEY,
       operacao      NVARCHAR(60)  NOT NULL,
       payload_hash  NVARCHAR(128) NOT NULL,
       resultado_json NVARCHAR(MAX) NULL,
       criado_em     DATETIME2(3)  NOT NULL CONSTRAINT DF_dq_curadoria_idem_criado DEFAULT (SYSUTCDATETIME())
     );`,

    // -----------------------------------------------------------------------
    // 5) EVENTOS — trilha append-only, em UTC
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'audit.curadoria_eventos', N'U') IS NULL
     CREATE TABLE audit.curadoria_eventos (
       seq              BIGINT IDENTITY(1,1) CONSTRAINT PK_audit_curadoria_eventos PRIMARY KEY,
       caso_id          UNIQUEIDENTIFIER NOT NULL,
       ator_user_id     INT           NULL,
       ator_tipo        NVARCHAR(20)  NOT NULL CONSTRAINT CK_audit_curadoria_eventos_ator
                          CHECK (ator_tipo IN (N'USUARIO', N'ROBO', N'SISTEMA')),
       acao             NVARCHAR(60)  NOT NULL,
       estado_anterior  NVARCHAR(40)  NULL,
       estado_posterior NVARCHAR(40)  NULL,
       correlacao       NVARCHAR(80)  NULL,
       detalhe_json     NVARCHAR(MAX) NULL,
       ocorrido_em      DATETIME2(3)  NOT NULL CONSTRAINT DF_audit_curadoria_eventos_em DEFAULT (SYSUTCDATETIME())
     );`,

    // -----------------------------------------------------------------------
    // 6) Índices de fila e de trilha
    // -----------------------------------------------------------------------
    `IF INDEXPROPERTY(OBJECT_ID(N'dq.curadoria_casos'), N'IX_dq_curadoria_casos_fila', N'IndexID') IS NULL
     CREATE INDEX IX_dq_curadoria_casos_fila ON dq.curadoria_casos(fila, estado, prioridade DESC);`,
    `IF INDEXPROPERTY(OBJECT_ID(N'dq.curadoria_casos'), N'IX_dq_curadoria_casos_reserva', N'IndexID') IS NULL
     CREATE INDEX IX_dq_curadoria_casos_reserva ON dq.curadoria_casos(reservado_por, reservado_ate);`,
    `IF INDEXPROPERTY(OBJECT_ID(N'dq.curadoria_decisoes'), N'IX_dq_curadoria_decisoes_caso', N'IndexID') IS NULL
     CREATE INDEX IX_dq_curadoria_decisoes_caso ON dq.curadoria_decisoes(caso_id, registrado_em);`,
    `IF INDEXPROPERTY(OBJECT_ID(N'dq.curadoria_decisoes'), N'IX_dq_curadoria_decisoes_autor', N'IndexID') IS NULL
     CREATE INDEX IX_dq_curadoria_decisoes_autor ON dq.curadoria_decisoes(autor_user_id);`,
    `IF INDEXPROPERTY(OBJECT_ID(N'dq.curadoria_propostas'), N'IX_dq_curadoria_propostas_caso', N'IndexID') IS NULL
     CREATE INDEX IX_dq_curadoria_propostas_caso ON dq.curadoria_propostas(caso_id);`,
    `IF INDEXPROPERTY(OBJECT_ID(N'audit.curadoria_eventos'), N'IX_audit_curadoria_eventos_caso', N'IndexID') IS NULL
     CREATE INDEX IX_audit_curadoria_eventos_caso ON audit.curadoria_eventos(caso_id, seq);`,

    // -----------------------------------------------------------------------
    // 7) Menor privilégio, no padrão da 0002.
    //
    // O runtime NAO recebe DELETE em nenhuma tabela da curadoria, e a trilha de
    // decisoes e eventos e append-only tambem por permissao: UPDATE e DELETE sao
    // negados explicitamente (DENY vence GRANT).
    // -----------------------------------------------------------------------
    `IF DATABASE_PRINCIPAL_ID(N'mvp_runtime') IS NOT NULL
     BEGIN
       GRANT SELECT, INSERT, UPDATE ON dq.curadoria_casos TO mvp_runtime;
       GRANT SELECT, INSERT ON dq.curadoria_decisoes TO mvp_runtime;
       GRANT SELECT, INSERT, UPDATE ON dq.curadoria_propostas TO mvp_runtime;
       GRANT SELECT, INSERT ON dq.curadoria_idempotencia TO mvp_runtime;
       GRANT SELECT, INSERT ON audit.curadoria_eventos TO mvp_runtime;
       DENY DELETE ON dq.curadoria_casos TO mvp_runtime;
       DENY UPDATE, DELETE ON dq.curadoria_decisoes TO mvp_runtime;
       DENY DELETE ON dq.curadoria_propostas TO mvp_runtime;
       DENY UPDATE, DELETE ON dq.curadoria_idempotencia TO mvp_runtime;
       DENY UPDATE, DELETE ON audit.curadoria_eventos TO mvp_runtime;
     END;`
  ]
};
