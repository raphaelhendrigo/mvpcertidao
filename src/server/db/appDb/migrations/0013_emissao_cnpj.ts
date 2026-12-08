import type { AppMigration } from "../appDbMigrations";

/**
 * MIGRATION 0013 — emissão de certidão por CNPJ com validação na Receita
 * (ADR-025). ADITIVA: só cria o esquema `emissao` e seus objetos; não altera
 * nenhuma tabela existente.
 *
 *   fonte_etcm / fonte_pessoa / fonte_vinculo / fonte_grupo_etcm
 *       recorte CONGELADO e somente leitura do eTCM usado pela emissão no
 *       piloto (o servidor do piloto não conecta na réplica). Substituível por
 *       recarga controlada; um recorte ativo por vez.
 *   pedido / conferencia / minuta
 *       cada consulta gera um pedido com a avaliação completa (evidência da
 *       Receita, busca forte, busca ampliada, cobertura e versões de regra);
 *       conferência humana e minuta numerada.
 *   lote / lote_item
 *       fila persistente, idempotente por (lote, CNPJ), retomável.
 *   caso_saneamento / caso_decisao
 *       ponte com o saneamento: candidatos por nome viram caso; a decisão
 *       humana (VINCULAR / NAO_E_A_MESMA, com DESFAZER/REFAZER) é append-only.
 *   evento
 *       trilha append-only (CNPJ só como hash e máscara).
 *
 * Menor privilégio no padrão da 0011: o runtime não apaga histórico.
 */
const RUNTIME = ["mvp_runtime", "piloto_runtime"];

const grants = (role: string) => `IF DATABASE_PRINCIPAL_ID(N'${role}') IS NOT NULL BEGIN
  GRANT SELECT, INSERT, UPDATE ON emissao.fonte_etcm TO [${role}];
  GRANT SELECT, INSERT, DELETE ON emissao.fonte_pessoa TO [${role}];
  GRANT SELECT, INSERT, DELETE ON emissao.fonte_vinculo TO [${role}];
  GRANT SELECT, INSERT, DELETE ON emissao.fonte_grupo_etcm TO [${role}];
  GRANT SELECT, INSERT, UPDATE ON emissao.pedido TO [${role}];
  GRANT SELECT, INSERT ON emissao.conferencia TO [${role}];
  GRANT SELECT, INSERT ON emissao.minuta TO [${role}];
  GRANT SELECT, INSERT, UPDATE ON emissao.lote TO [${role}];
  GRANT SELECT, INSERT, UPDATE ON emissao.lote_item TO [${role}];
  GRANT SELECT, INSERT, UPDATE ON emissao.caso_saneamento TO [${role}];
  GRANT SELECT, INSERT ON emissao.caso_decisao TO [${role}];
  GRANT SELECT, INSERT ON emissao.evento TO [${role}];
  GRANT UPDATE ON OBJECT::emissao.seq_minuta TO [${role}];
  GRANT UPDATE ON OBJECT::emissao.seq_certidao TO [${role}];
  DENY UPDATE, DELETE ON emissao.conferencia TO [${role}];
  DENY UPDATE, DELETE ON emissao.minuta TO [${role}];
  DENY UPDATE, DELETE ON emissao.caso_decisao TO [${role}];
  DENY UPDATE, DELETE ON emissao.evento TO [${role}];
  DENY DELETE ON emissao.pedido TO [${role}];
  DENY DELETE ON emissao.lote TO [${role}];
  DENY DELETE ON emissao.lote_item TO [${role}];
  DENY DELETE ON emissao.caso_saneamento TO [${role}];
  DENY DELETE ON emissao.fonte_etcm TO [${role}];
END;`;

export const emissaoCnpj: AppMigration = {
  id: "0013_emissao_cnpj",
  name: "Emissao por CNPJ: recorte do eTCM, pedidos, conferencia, minutas, lotes e ponte com o saneamento",
  statements: [
    "IF SCHEMA_ID(N'emissao') IS NULL EXEC(N'CREATE SCHEMA emissao');",

    `IF OBJECT_ID(N'emissao.fonte_etcm', N'U') IS NULL
     CREATE TABLE emissao.fonte_etcm (
       id              NVARCHAR(80)  NOT NULL CONSTRAINT PK_emissao_fonte_etcm PRIMARY KEY,
       coletado_em     DATETIME2(3)  NOT NULL,
       data_corte      DATE          NOT NULL,
       carregado_em    DATETIME2(3)  NOT NULL CONSTRAINT DF_emissao_fonte_carregado DEFAULT (SYSUTCDATETIME()),
       arquivo_sha256  CHAR(64)      NOT NULL,
       consulta_sha256 CHAR(64)      NOT NULL,
       manifesto_json  NVARCHAR(MAX) NOT NULL CONSTRAINT CK_emissao_fonte_manifesto CHECK (ISJSON(manifesto_json) = 1),
       estado          NVARCHAR(20)  NOT NULL CONSTRAINT CK_emissao_fonte_estado CHECK (estado IN (N'CARREGANDO', N'PRONTA', N'SUBSTITUIDA')),
       ativa           BIT           NOT NULL CONSTRAINT DF_emissao_fonte_ativa DEFAULT (0)
     );`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_emissao_fonte_ativa' AND object_id = OBJECT_ID(N'emissao.fonte_etcm'))
       CREATE UNIQUE INDEX UX_emissao_fonte_ativa ON emissao.fonte_etcm(ativa) WHERE ativa = 1;`,

    `IF OBJECT_ID(N'emissao.fonte_pessoa', N'U') IS NULL
     CREATE TABLE emissao.fonte_pessoa (
       fonte_id     NVARCHAR(80)  NOT NULL,
       cod_pessoa   INT           NOT NULL,
       tipo         NVARCHAR(12)  NOT NULL,
       cnpj         NVARCHAR(20)  NULL,
       raiz         NVARCHAR(8)   NULL,
       cnpj_valido  BIT           NOT NULL,
       razao_social NVARCHAR(255) NULL,
       nome         NVARCHAR(255) NULL,
       CONSTRAINT PK_emissao_fonte_pessoa PRIMARY KEY (fonte_id, cod_pessoa),
       CONSTRAINT CK_emissao_fonte_pessoa_tipo CHECK (tipo IN (N'PJ', N'PF_SEM_CPF', N'SEM_TIPO')),
       CONSTRAINT FK_emissao_fonte_pessoa FOREIGN KEY (fonte_id) REFERENCES emissao.fonte_etcm(id)
     );`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_emissao_fonte_pessoa_raiz' AND object_id = OBJECT_ID(N'emissao.fonte_pessoa'))
       CREATE INDEX IX_emissao_fonte_pessoa_raiz ON emissao.fonte_pessoa(fonte_id, raiz) WHERE raiz IS NOT NULL;`,

    `IF OBJECT_ID(N'emissao.fonte_vinculo', N'U') IS NULL
     CREATE TABLE emissao.fonte_vinculo (
       fonte_id        NVARCHAR(80) NOT NULL,
       cod_pessoa      INT          NOT NULL,
       cod_processo    NVARCHAR(40) NOT NULL,
       incluido        BIT          NOT NULL,
       motivo_exclusao NVARCHAR(30) NULL,
       sigiloso        BIT          NOT NULL,
       anterior_1986   BIT          NOT NULL,
       CONSTRAINT PK_emissao_fonte_vinculo PRIMARY KEY (fonte_id, cod_pessoa, cod_processo),
       CONSTRAINT FK_emissao_fonte_vinculo FOREIGN KEY (fonte_id) REFERENCES emissao.fonte_etcm(id)
     );`,

    `IF OBJECT_ID(N'emissao.fonte_grupo_etcm', N'U') IS NULL
     CREATE TABLE emissao.fonte_grupo_etcm (
       fonte_id   NVARCHAR(80) NOT NULL,
       grupo      INT          NOT NULL,
       cod_pessoa INT          NOT NULL,
       papel      NVARCHAR(12) NOT NULL,
       processado BIT          NOT NULL,
       CONSTRAINT PK_emissao_fonte_grupo PRIMARY KEY (fonte_id, grupo, cod_pessoa),
       CONSTRAINT CK_emissao_fonte_grupo_papel CHECK (papel IN (N'PRINCIPAL', N'SUBSTITUIDO')),
       CONSTRAINT FK_emissao_fonte_grupo FOREIGN KEY (fonte_id) REFERENCES emissao.fonte_etcm(id)
     );`,

    `IF OBJECT_ID(N'emissao.lote', N'U') IS NULL
     CREATE TABLE emissao.lote (
       id             UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_emissao_lote PRIMARY KEY,
       criado_por     INT              NOT NULL,
       total          INT              NOT NULL,
       invalidos      INT              NOT NULL,
       duplicados     INT              NOT NULL,
       processados    INT              NOT NULL CONSTRAINT DF_emissao_lote_proc DEFAULT (0),
       estado         NVARCHAR(20)     NOT NULL CONSTRAINT CK_emissao_lote_estado CHECK (estado IN (N'PENDENTE', N'PROCESSANDO', N'CONCLUIDO')),
       invalidos_json NVARCHAR(MAX)    NOT NULL CONSTRAINT CK_emissao_lote_invalidos CHECK (ISJSON(invalidos_json) = 1),
       chave_idempotencia NVARCHAR(80) NOT NULL CONSTRAINT UQ_emissao_lote_chave UNIQUE,
       criado_em      DATETIME2(3)     NOT NULL CONSTRAINT DF_emissao_lote_criado DEFAULT (SYSUTCDATETIME()),
       atualizado_em  DATETIME2(3)     NOT NULL CONSTRAINT DF_emissao_lote_atual DEFAULT (SYSUTCDATETIME())
     );`,

    `IF OBJECT_ID(N'emissao.pedido', N'U') IS NULL
     CREATE TABLE emissao.pedido (
       id                  UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_emissao_pedido PRIMARY KEY,
       cnpj                NVARCHAR(14)     NOT NULL,
       raiz                NVARCHAR(8)      NOT NULL,
       cnpj_hash           NVARCHAR(128)    NOT NULL,
       origem              NVARCHAR(10)     NOT NULL CONSTRAINT CK_emissao_pedido_origem CHECK (origem IN (N'UNITARIO', N'LOTE')),
       lote_id             UNIQUEIDENTIFIER NULL CONSTRAINT FK_emissao_pedido_lote REFERENCES emissao.lote(id),
       solicitante         INT              NOT NULL,
       desfecho            NVARCHAR(30)     NOT NULL,
       classe              NVARCHAR(60)     NOT NULL,
       estado              NVARCHAR(30)     NOT NULL CONSTRAINT CK_emissao_pedido_estado CHECK (estado IN (
                             N'AGUARDANDO_CONFERENCIA', N'PRONTO_PARA_EMITIR', N'EMITIDO', N'RECUSADO_NA_CONFERENCIA',
                             N'ENCERRADO_SEM_EMISSAO', N'EM_SANEAMENTO', N'REVISAO_HUMANA')),
       exige_conferencia   BIT              NOT NULL,
       fonte_etcm_id       NVARCHAR(80)     NULL,
       rfb_status          NVARCHAR(30)     NOT NULL,
       rfb_natureza        NVARCHAR(20)     NULL,
       rfb_data_referencia NVARCHAR(10)     NULL,
       rfb_hash            CHAR(64)         NULL,
       avaliacao_json      NVARCHAR(MAX)    NOT NULL CONSTRAINT CK_emissao_pedido_avaliacao CHECK (ISJSON(avaliacao_json) = 1),
       avaliacoes          INT              NOT NULL CONSTRAINT DF_emissao_pedido_avaliacoes DEFAULT (1),
       versao              INT              NOT NULL CONSTRAINT DF_emissao_pedido_versao DEFAULT (1),
       criado_em           DATETIME2(3)     NOT NULL CONSTRAINT DF_emissao_pedido_criado DEFAULT (SYSUTCDATETIME()),
       atualizado_em       DATETIME2(3)     NOT NULL CONSTRAINT DF_emissao_pedido_atual DEFAULT (SYSUTCDATETIME())
     );`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_emissao_pedido_estado' AND object_id = OBJECT_ID(N'emissao.pedido'))
       CREATE INDEX IX_emissao_pedido_estado ON emissao.pedido(estado, criado_em);`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_emissao_pedido_raiz' AND object_id = OBJECT_ID(N'emissao.pedido'))
       CREATE INDEX IX_emissao_pedido_raiz ON emissao.pedido(raiz);`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_emissao_pedido_lote' AND object_id = OBJECT_ID(N'emissao.pedido'))
       CREATE INDEX IX_emissao_pedido_lote ON emissao.pedido(lote_id) WHERE lote_id IS NOT NULL;`,

    `IF OBJECT_ID(N'emissao.lote_item', N'U') IS NULL
     CREATE TABLE emissao.lote_item (
       lote_id       UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_emissao_lote_item REFERENCES emissao.lote(id),
       seq           INT              NOT NULL,
       cnpj          NVARCHAR(14)     NOT NULL,
       estado        NVARCHAR(20)     NOT NULL CONSTRAINT CK_emissao_lote_item_estado CHECK (estado IN (N'PENDENTE', N'PROCESSANDO', N'CONCLUIDO', N'ERRO')),
       pedido_id     UNIQUEIDENTIFIER NULL CONSTRAINT FK_emissao_lote_item_pedido REFERENCES emissao.pedido(id),
       tentativas    INT              NOT NULL CONSTRAINT DF_emissao_lote_item_tent DEFAULT (0),
       erro          NVARCHAR(200)    NULL,
       atualizado_em DATETIME2(3)     NOT NULL CONSTRAINT DF_emissao_lote_item_atual DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT PK_emissao_lote_item PRIMARY KEY (lote_id, seq),
       CONSTRAINT UQ_emissao_lote_item_cnpj UNIQUE (lote_id, cnpj)
     );`,

    `IF OBJECT_ID(N'emissao.conferencia', N'U') IS NULL
     CREATE TABLE emissao.conferencia (
       id                 UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_emissao_conferencia PRIMARY KEY,
       pedido_id          UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_emissao_conferencia_pedido REFERENCES emissao.pedido(id),
       versao_pedido      INT              NOT NULL,
       conferente         INT              NOT NULL,
       decisao            NVARCHAR(12)     NOT NULL CONSTRAINT CK_emissao_conferencia_decisao CHECK (decisao IN (N'CONFERIDO', N'RECUSADO')),
       checklist_json     NVARCHAR(MAX)    NOT NULL CONSTRAINT CK_emissao_conferencia_checklist CHECK (ISJSON(checklist_json) = 1),
       justificativa      NVARCHAR(1000)   NOT NULL,
       chave_idempotencia NVARCHAR(80)     NOT NULL CONSTRAINT UQ_emissao_conferencia_chave UNIQUE,
       criado_em          DATETIME2(3)     NOT NULL CONSTRAINT DF_emissao_conferencia_criado DEFAULT (SYSUTCDATETIME())
     );`,

    `IF OBJECT_ID(N'emissao.minuta', N'U') IS NULL
     CREATE TABLE emissao.minuta (
       id             UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_emissao_minuta PRIMARY KEY,
       pedido_id      UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_emissao_minuta_pedido REFERENCES emissao.pedido(id),
       conferencia_id UNIQUEIDENTIFIER NULL CONSTRAINT FK_emissao_minuta_conferencia REFERENCES emissao.conferencia(id),
       numero         NVARCHAR(40)     NOT NULL CONSTRAINT UQ_emissao_minuta_numero UNIQUE,
       natureza       NVARCHAR(10)     NOT NULL CONSTRAINT CK_emissao_minuta_natureza CHECK (natureza IN (N'MINUTA', N'CERTIDAO')),
       emitida_por    INT              NOT NULL,
       emitida_em     DATETIME2(3)     NOT NULL,
       valida_ate     DATETIME2(3)     NOT NULL,
       texto          NVARCHAR(MAX)    NOT NULL,
       dados_json     NVARCHAR(MAX)    NOT NULL CONSTRAINT CK_emissao_minuta_dados CHECK (ISJSON(dados_json) = 1),
       token_sha256   CHAR(64)         NOT NULL,
       CONSTRAINT UQ_emissao_minuta_pedido UNIQUE (pedido_id)
     );`,
    `IF OBJECT_ID(N'emissao.seq_minuta', N'SO') IS NULL CREATE SEQUENCE emissao.seq_minuta AS INT START WITH 1 INCREMENT BY 1 NO CYCLE;`,
    `IF OBJECT_ID(N'emissao.seq_certidao', N'SO') IS NULL CREATE SEQUENCE emissao.seq_certidao AS INT START WITH 1 INCREMENT BY 1 NO CYCLE;`,

    `IF OBJECT_ID(N'emissao.caso_saneamento', N'U') IS NULL
     CREATE TABLE emissao.caso_saneamento (
       id              UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_emissao_caso PRIMARY KEY,
       cnpj            NVARCHAR(14)     NOT NULL,
       raiz            NVARCHAR(8)      NOT NULL,
       pedido_origem   UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_emissao_caso_pedido REFERENCES emissao.pedido(id),
       estado          NVARCHAR(20)     NOT NULL CONSTRAINT CK_emissao_caso_estado CHECK (estado IN (N'ABERTO', N'RESOLVIDO')),
       rfb_json        NVARCHAR(MAX)    NOT NULL CONSTRAINT CK_emissao_caso_rfb CHECK (ISJSON(rfb_json) = 1),
       candidatos_json NVARCHAR(MAX)    NOT NULL CONSTRAINT CK_emissao_caso_candidatos CHECK (ISJSON(candidatos_json) = 1),
       versao          INT              NOT NULL CONSTRAINT DF_emissao_caso_versao DEFAULT (1),
       criado_em       DATETIME2(3)     NOT NULL CONSTRAINT DF_emissao_caso_criado DEFAULT (SYSUTCDATETIME()),
       atualizado_em   DATETIME2(3)     NOT NULL CONSTRAINT DF_emissao_caso_atual DEFAULT (SYSUTCDATETIME())
     );`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_emissao_caso_aberto_raiz' AND object_id = OBJECT_ID(N'emissao.caso_saneamento'))
       CREATE UNIQUE INDEX UX_emissao_caso_aberto_raiz ON emissao.caso_saneamento(raiz) WHERE estado = N'ABERTO';`,

    `IF OBJECT_ID(N'emissao.caso_decisao', N'U') IS NULL
     CREATE TABLE emissao.caso_decisao (
       seq                BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_emissao_caso_decisao PRIMARY KEY,
       caso_id            UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_emissao_caso_decisao_caso REFERENCES emissao.caso_saneamento(id),
       raiz               NVARCHAR(8)      NOT NULL,
       cod_pessoa         INT              NOT NULL,
       acao               NVARCHAR(20)     NOT NULL CONSTRAINT CK_emissao_caso_decisao_acao CHECK (acao IN (N'VINCULAR', N'NAO_E_A_MESMA', N'DESFAZER', N'REFAZER')),
       ator               INT              NOT NULL,
       justificativa      NVARCHAR(1000)   NOT NULL,
       versao_caso        INT              NOT NULL,
       chave_idempotencia NVARCHAR(80)     NOT NULL CONSTRAINT UQ_emissao_caso_decisao_chave UNIQUE,
       criado_em          DATETIME2(3)     NOT NULL CONSTRAINT DF_emissao_caso_decisao_criado DEFAULT (SYSUTCDATETIME())
     );`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_emissao_caso_decisao_raiz' AND object_id = OBJECT_ID(N'emissao.caso_decisao'))
       CREATE INDEX IX_emissao_caso_decisao_raiz ON emissao.caso_decisao(raiz, cod_pessoa, seq);`,

    `IF OBJECT_ID(N'emissao.evento', N'U') IS NULL
     CREATE TABLE emissao.evento (
       seq          BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_emissao_evento PRIMARY KEY,
       pedido_id    UNIQUEIDENTIFIER NULL,
       lote_id      UNIQUEIDENTIFIER NULL,
       caso_id      UNIQUEIDENTIFIER NULL,
       acao         NVARCHAR(40)     NOT NULL,
       ator         INT              NULL,
       cnpj_hash    NVARCHAR(128)    NULL,
       cnpj_mascara NVARCHAR(32)     NULL,
       classe       NVARCHAR(60)     NULL,
       detalhe_json NVARCHAR(MAX)    NULL,
       criado_em    DATETIME2(3)     NOT NULL CONSTRAINT DF_emissao_evento_criado DEFAULT (SYSUTCDATETIME())
     );`,

    ...RUNTIME.map(grants)
  ]
};
