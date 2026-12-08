/**
 * MIGRATION 0004 — identidade canônica e camada curada por DECISÃO.
 *
 * Corrige, no esquema, os dois achados de maior risco do diagnóstico:
 *
 * ACHADO 2.B — hash de nome usado como identidade.
 *   `curated.saneamento_pj_canonica` (da `0001`) é indexada por `cnpj_hash`, e
 *   `chaveCanonica()` coloca ali o HASH DO NOME quando não há CNPJ. Homônimos
 *   colidem. Como 22.039 dos 25.542 cadastros históricos não têm CNPJ válido,
 *   esse é o caminho majoritário.
 *
 *   Aqui a identidade é `curated.entidade_canonica.id`, um UNIQUEIDENTIFIER que
 *   não deriva de nada. E `curated.indice_blocking_nome` é explicitamente 1:N —
 *   **não** existe unique em `nome_hash` sozinho. Um hash aponta para várias
 *   entidades, que é o fato do mundo real que o modelo antigo negava.
 *
 * ACHADO 2.C — "run concluído" lido como aprovação.
 *   `curated.entidade_canonica.criado_por_publicacao_id` é **NOT NULL**. Uma
 *   entidade canônica não pode existir sem a publicação que a criou, e uma
 *   publicação carrega as decisões humanas que a sustentam. Não há caminho, no
 *   esquema, para o robô criar identidade canônica.
 *
 * A `0001` NÃO é alterada: `saneamento_pj_canonica` e `saneamento_pj_alias`
 * continuam existindo e servindo aos runs históricos. A camada nova entra ao
 * lado, e a migração dos dados antigos é decisão de negócio, não de esquema.
 *
 * Aditiva. Não altera nem remove objeto das migrations anteriores.
 */

import type { AppMigration } from "../appDbMigrations";

export const identidadeCanonica: AppMigration = {
  id: "0004_identidade_canonica",
  name: "Entidade canonica por UUID, indice de blocking 1:N e publicacao por decisao",
  statements: [
    // -----------------------------------------------------------------------
    // 1) PUBLICAÇÃO — vem primeiro porque a entidade depende dela
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'curated.publicacao', N'U') IS NULL
     CREATE TABLE curated.publicacao (
       id              UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_curated_publicacao PRIMARY KEY
                         CONSTRAINT DF_curated_publicacao_id DEFAULT (NEWID()),
       versao          INT           NOT NULL,
       publicado_por   INT           NOT NULL,
       publicado_em    DATETIME2(3)  NOT NULL CONSTRAINT DF_curated_publicacao_em DEFAULT (SYSUTCDATETIME()),
       -- Procedencia. Guardado porque o run E procedencia; nunca porque ele
       -- autoriza a publicacao (ver cabecalho, achado 2.C).
       run_id          NVARCHAR(80)  NULL,
       snapshot_id     NVARCHAR(80)  NULL,
       motivo          NVARCHAR(400) NOT NULL CONSTRAINT DF_curated_publicacao_motivo DEFAULT (N''),
       -- Reversao: publica uma versao que desfaz, sem apagar a anterior (§11.2).
       revertida_em    DATETIME2(3)  NULL,
       revertida_por   INT           NULL,
       revertida_justificativa NVARCHAR(1000) NULL,
       CONSTRAINT UQ_curated_publicacao_versao UNIQUE (versao),
       CONSTRAINT FK_curated_publicacao_autor FOREIGN KEY (publicado_por) REFERENCES app.users(id),
       CONSTRAINT FK_curated_publicacao_revisor FOREIGN KEY (revertida_por) REFERENCES app.users(id)
     );`,

    // Decisões que sustentam cada publicação. Sem isto, "publicação aprovada"
    // seria uma afirmação sem lastro.
    `IF OBJECT_ID(N'curated.publicacao_decisao', N'U') IS NULL
     CREATE TABLE curated.publicacao_decisao (
       publicacao_id UNIQUEIDENTIFIER NOT NULL,
       decisao_id    UNIQUEIDENTIFIER NOT NULL,
       CONSTRAINT PK_curated_publicacao_decisao PRIMARY KEY (publicacao_id, decisao_id),
       CONSTRAINT FK_curated_pubdec_pub FOREIGN KEY (publicacao_id) REFERENCES curated.publicacao(id),
       CONSTRAINT FK_curated_pubdec_dec FOREIGN KEY (decisao_id) REFERENCES dq.curadoria_decisoes(id)
     );`,

    // -----------------------------------------------------------------------
    // 2) ENTIDADE CANÔNICA — UUID próprio, criada por publicação
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'curated.entidade_canonica', N'U') IS NULL
     CREATE TABLE curated.entidade_canonica (
       id            UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_curated_entidade PRIMARY KEY
                       CONSTRAINT DF_curated_entidade_id DEFAULT (NEWID()),
       -- NOT NULL: nao existe entidade canonica sem decisao humana por tras.
       criado_por_publicacao_id UNIQUEIDENTIFIER NOT NULL,
       -- Identificadores PROTEGIDOS. Nunca CNPJ completo em claro.
       cnpj_hash      NVARCHAR(128) NULL,
       cnpj_raiz_hash NVARCHAR(128) NULL,
       cnpj_masked    NVARCHAR(30)  NULL,
       nome_preview   NVARCHAR(120) NOT NULL,
       ativa          BIT           NOT NULL CONSTRAINT DF_curated_entidade_ativa DEFAULT (1),
       criado_em      DATETIME2(3)  NOT NULL CONSTRAINT DF_curated_entidade_criado DEFAULT (SYSUTCDATETIME()),
       atualizado_em  DATETIME2(3)  NOT NULL CONSTRAINT DF_curated_entidade_atual DEFAULT (SYSUTCDATETIME()),
       versao         ROWVERSION    NOT NULL,
       CONSTRAINT FK_curated_entidade_pub FOREIGN KEY (criado_por_publicacao_id)
         REFERENCES curated.publicacao(id)
     );`,

    // -----------------------------------------------------------------------
    // 3) VÍNCULO COM A ORIGEM — relação TIPADA e temporal, nunca fusão destrutiva
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'curated.entidade_origem', N'U') IS NULL
     CREATE TABLE curated.entidade_origem (
       id           UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_curated_ent_origem PRIMARY KEY
                      CONSTRAINT DF_curated_ent_origem_id DEFAULT (NEWID()),
       entidade_id  UNIQUEIDENTIFIER NOT NULL,
       fonte        NVARCHAR(40)  NOT NULL,
       tabela_origem NVARCHAR(120) NOT NULL,
       -- Chave da origem preservada como STRING OPACA. cod_processo e afins
       -- nunca viram numero (regressao historica registrada na §6).
       chave_origem NVARCHAR(200) NOT NULL,
       relacao      NVARCHAR(40)  NOT NULL CONSTRAINT CK_curated_ent_origem_relacao
                      CHECK (relacao IN (N'MESMO_ESTABELECIMENTO', N'ESTABELECIMENTOS_MESMA_RAIZ',
                                         N'ALIAS_DENOMINACAO_HISTORICA', N'POSSIVEL_SUCESSAO_A_ANALISAR')),
       decisao_id   UNIQUEIDENTIFIER NOT NULL,
       -- Vigencia do FATO, distinta do instante de registro (§8).
       valido_de    DATETIME2(3)  NULL,
       valido_ate   DATETIME2(3)  NULL,
       registrado_em DATETIME2(3) NOT NULL CONSTRAINT DF_curated_ent_origem_reg DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT FK_curated_ent_origem_ent FOREIGN KEY (entidade_id) REFERENCES curated.entidade_canonica(id),
       CONSTRAINT FK_curated_ent_origem_dec FOREIGN KEY (decisao_id) REFERENCES dq.curadoria_decisoes(id),
       CONSTRAINT UQ_curated_ent_origem UNIQUE (entidade_id, fonte, tabela_origem, chave_origem, relacao)
     );`,

    // -----------------------------------------------------------------------
    // 4) RESTRIÇÃO CANNOT-LINK — a decisão de que duas coisas NÃO são a mesma
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'curated.restricao_nao_ligar', N'U') IS NULL
     CREATE TABLE curated.restricao_nao_ligar (
       id          UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_curated_restricao PRIMARY KEY
                     CONSTRAINT DF_curated_restricao_id DEFAULT (NEWID()),
       -- Par NORMALIZADO (menor primeiro) para a unique valer nos dois sentidos.
       entidade_a  UNIQUEIDENTIFIER NOT NULL,
       entidade_b  UNIQUEIDENTIFIER NOT NULL,
       decisao_id  UNIQUEIDENTIFIER NOT NULL,
       motivo      NVARCHAR(1000) NOT NULL,
       criado_em   DATETIME2(3) NOT NULL CONSTRAINT DF_curated_restricao_criado DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT CK_curated_restricao_ordem CHECK (entidade_a < entidade_b),
       CONSTRAINT UQ_curated_restricao_par UNIQUE (entidade_a, entidade_b),
       CONSTRAINT FK_curated_restricao_a FOREIGN KEY (entidade_a) REFERENCES curated.entidade_canonica(id),
       CONSTRAINT FK_curated_restricao_b FOREIGN KEY (entidade_b) REFERENCES curated.entidade_canonica(id),
       CONSTRAINT FK_curated_restricao_dec FOREIGN KEY (decisao_id) REFERENCES dq.curadoria_decisoes(id)
     );`,

    // -----------------------------------------------------------------------
    // 5) ÍNDICE DE BLOCKING POR NOME — 1:N DE PROPÓSITO
    //
    // Repare no que NAO existe aqui: nenhuma constraint unique sobre
    // `nome_hash` sozinho. Um hash de nome aponta para VARIAS entidades, porque
    // homonimos existem. Acrescentar essa unique reintroduziria exatamente o
    // achado 2.B.
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'curated.indice_blocking_nome', N'U') IS NULL
     CREATE TABLE curated.indice_blocking_nome (
       nome_hash   NVARCHAR(128) NOT NULL,
       entidade_id UNIQUEIDENTIFIER NOT NULL,
       estrategia  NVARCHAR(40) NOT NULL CONSTRAINT CK_curated_blocking_estrategia
                     CHECK (estrategia IN (N'HASH_NOME_NORMALIZADO', N'PREFIXO_NOME', N'ALIAS_CONHECIDO')),
       criado_em   DATETIME2(3) NOT NULL CONSTRAINT DF_curated_blocking_criado DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT PK_curated_blocking PRIMARY KEY (nome_hash, entidade_id, estrategia),
       CONSTRAINT FK_curated_blocking_ent FOREIGN KEY (entidade_id) REFERENCES curated.entidade_canonica(id)
     );`,

    // -----------------------------------------------------------------------
    // 6) Índices
    // -----------------------------------------------------------------------
    `IF INDEXPROPERTY(OBJECT_ID(N'curated.entidade_canonica'), N'IX_curated_entidade_cnpj_hash', N'IndexID') IS NULL
     CREATE INDEX IX_curated_entidade_cnpj_hash ON curated.entidade_canonica(cnpj_hash) WHERE cnpj_hash IS NOT NULL;`,
    `IF INDEXPROPERTY(OBJECT_ID(N'curated.entidade_canonica'), N'IX_curated_entidade_raiz', N'IndexID') IS NULL
     CREATE INDEX IX_curated_entidade_raiz ON curated.entidade_canonica(cnpj_raiz_hash) WHERE cnpj_raiz_hash IS NOT NULL;`,
    `IF INDEXPROPERTY(OBJECT_ID(N'curated.entidade_origem'), N'IX_curated_ent_origem_ent', N'IndexID') IS NULL
     CREATE INDEX IX_curated_ent_origem_ent ON curated.entidade_origem(entidade_id);`,
    `IF INDEXPROPERTY(OBJECT_ID(N'curated.indice_blocking_nome'), N'IX_curated_blocking_hash', N'IndexID') IS NULL
     CREATE INDEX IX_curated_blocking_hash ON curated.indice_blocking_nome(nome_hash);`,

    // -----------------------------------------------------------------------
    // 7) Menor privilégio, no padrão da 0002 e da 0003.
    //
    // A camada curada e ACUMULATIVA: o runtime nao apaga entidade, vinculo nem
    // restricao. Reverter e publicar uma versao nova, nao apagar a anterior.
    // -----------------------------------------------------------------------
    `IF DATABASE_PRINCIPAL_ID(N'mvp_runtime') IS NOT NULL
     BEGIN
       GRANT SELECT, INSERT, UPDATE ON curated.publicacao TO mvp_runtime;
       GRANT SELECT, INSERT ON curated.publicacao_decisao TO mvp_runtime;
       GRANT SELECT, INSERT, UPDATE ON curated.entidade_canonica TO mvp_runtime;
       GRANT SELECT, INSERT ON curated.entidade_origem TO mvp_runtime;
       GRANT SELECT, INSERT ON curated.restricao_nao_ligar TO mvp_runtime;
       GRANT SELECT, INSERT, DELETE ON curated.indice_blocking_nome TO mvp_runtime;
       DENY DELETE ON curated.publicacao TO mvp_runtime;
       DENY UPDATE, DELETE ON curated.publicacao_decisao TO mvp_runtime;
       DENY DELETE ON curated.entidade_canonica TO mvp_runtime;
       DENY UPDATE, DELETE ON curated.entidade_origem TO mvp_runtime;
       DENY UPDATE, DELETE ON curated.restricao_nao_ligar TO mvp_runtime;
     END;`
  ]
};
