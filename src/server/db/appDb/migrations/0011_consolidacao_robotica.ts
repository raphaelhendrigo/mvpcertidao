import type { AppMigration } from "../appDbMigrations";

/** Aditiva: nunca escreve no legado nem na publicação humana. */
export const consolidacaoRobotica: AppMigration = {
  id: "0011_consolidacao_robotica",
  name: "Consolidacao tecnica separada, checkpoint e conferencia humana auditavel",
  statements: [
    `IF OBJECT_ID(N'curated.consolidacao_execucao', N'U') IS NULL CREATE TABLE curated.consolidacao_execucao (
      id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY,
      idempotencia NVARCHAR(64) NOT NULL CONSTRAINT UQ_consolidacao_idempotencia UNIQUE,
      escopo NVARCHAR(160) NOT NULL, manifesto_json NVARCHAR(MAX) NOT NULL CHECK (ISJSON(manifesto_json)=1),
      estado NVARCHAR(24) NOT NULL CHECK (estado IN ('EXECUTANDO','CONCLUIDA','CANCELADA','REVERTIDA')),
      [checkpoint] INT NOT NULL DEFAULT(0) CHECK([checkpoint] >= 0),
      criado_em DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(), atualizado_em DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
    );`,
    `IF OBJECT_ID(N'curated.consolidacao_entidade', N'U') IS NULL CREATE TABLE curated.consolidacao_entidade (
      id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY, escopo NVARCHAR(160) NOT NULL,
      chave_estavel NVARCHAR(64) NOT NULL, execucao_id UNIQUEIDENTIFIER NOT NULL REFERENCES curated.consolidacao_execucao(id),
      payload_original_json NVARCHAR(MAX) NOT NULL CHECK(ISJSON(payload_original_json)=1),
      payload_atual_json NVARCHAR(MAX) NOT NULL CHECK(ISJSON(payload_atual_json)=1),
      estado_tecnico NVARCHAR(20) NOT NULL CHECK(estado_tecnico IN ('ATIVO','INATIVO')),
      estado_revisao NVARCHAR(24) NOT NULL CHECK(estado_revisao IN ('NAO_CONFERIDO','CONFIRMADO','CORRIGIDO','REJEITADO')),
      versao INT NOT NULL DEFAULT(1), versao_humana INT NOT NULL DEFAULT(0),
      CONSTRAINT UQ_consolidacao_identidade UNIQUE(escopo,chave_estavel)
    );`,
    `IF OBJECT_ID(N'curated.consolidacao_vinculo', N'U') IS NULL CREATE TABLE curated.consolidacao_vinculo (
      escopo NVARCHAR(160) NOT NULL, chave_origem NVARCHAR(200) NOT NULL,
      entidade_id UNIQUEIDENTIFIER NOT NULL REFERENCES curated.consolidacao_entidade(id),
      ativo BIT NOT NULL, CONSTRAINT PK_consolidacao_vinculo PRIMARY KEY(escopo,chave_origem,entidade_id)
    );`,
    `IF NOT EXISTS(SELECT 1 FROM sys.indexes WHERE name=N'UX_consolidacao_vinculo_ativo' AND object_id=OBJECT_ID(N'curated.consolidacao_vinculo'))
      CREATE UNIQUE INDEX UX_consolidacao_vinculo_ativo ON curated.consolidacao_vinculo(escopo,chave_origem) WHERE ativo=1;`,
    `IF OBJECT_ID(N'curated.consolidacao_historico', N'U') IS NULL CREATE TABLE curated.consolidacao_historico (
      seq BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
      entidade_id UNIQUEIDENTIFIER NULL REFERENCES curated.consolidacao_entidade(id),
      execucao_id UNIQUEIDENTIFIER NOT NULL REFERENCES curated.consolidacao_execucao(id),
      acao NVARCHAR(40) NOT NULL, ator INT NULL, justificativa NVARCHAR(2000) NOT NULL,
      antes_json NVARCHAR(MAX) NULL, depois_json NVARCHAR(MAX) NOT NULL CHECK(ISJSON(depois_json)=1),
      criado_em DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
    );`,
    ...["mvp_runtime", "piloto_runtime"].map(role => `IF DATABASE_PRINCIPAL_ID(N'${role}') IS NOT NULL BEGIN
      GRANT SELECT, INSERT, UPDATE ON curated.consolidacao_execucao TO [${role}];
      GRANT SELECT, INSERT, UPDATE ON curated.consolidacao_entidade TO [${role}];
      GRANT SELECT, INSERT, UPDATE ON curated.consolidacao_vinculo TO [${role}];
      GRANT SELECT, INSERT ON curated.consolidacao_historico TO [${role}];
      DENY UPDATE, DELETE ON curated.consolidacao_historico TO [${role}];
      DENY DELETE ON curated.consolidacao_execucao TO [${role}];
      DENY DELETE ON curated.consolidacao_entidade TO [${role}];
      DENY DELETE ON curated.consolidacao_vinculo TO [${role}];
    END;`)
  ]
};
