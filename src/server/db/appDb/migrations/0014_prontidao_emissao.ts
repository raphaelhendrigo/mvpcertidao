import type { AppMigration } from "../appDbMigrations";

/**
 * MIGRATION 0014 — prontidão operacional da emissão (prompt 5, 07/10/2026).
 * ADITIVA: colunas novas anuláveis, tabelas novas e CHECKs ampliados (os
 * valores antigos continuam válidos). Nenhuma linha existente muda.
 *
 *   app.users.senha_provisoria_expira_em
 *       prazo da senha provisória (texto ISO, igual ao sql.js). Paridade com o
 *       esquema do sql.js — a lição da 0008: sem a coluna, o AuthService no
 *       SQL Server deixaria todo mundo sem login.
 *   emissao.pedido.estado += NAO_EMITIR_POR_CONFERENCIA_PRODUCAO
 *       o conferente achou processo no eTCM de produção, no trecho que a
 *       réplica não cobre: não emite e fica marcado para o próximo recorte.
 *   emissao.conferencia.decisao += PROCESSO_NA_PRODUCAO;
 *   emissao.conferencia.verificacao_json / motivo_recusa
 *       formulário estruturado da verificação do trecho descoberto (data e
 *       hora, critérios, período, resultado e quantidade — sem número de
 *       processo) e motivo categorizado da recusa.
 *   emissao.anexo
 *       comprovante opcional da verificação (PDF/imagem) guardado FORA do Git e
 *       do banco, em pasta restrita; aqui só o SHA-256, o tipo e o tamanho.
 *   emissao.frescor_medicao
 *       medições da réplica do eTCM (datas máximas e curva), para a faixa de
 *       frescor e para decidir se vale recoletar o recorte.
 *   emissao.fonte_vinculo.data_autuacao
 *       data de autuação por vínculo (recorte v2), para mostrar primeiro e
 *       último processo de um candidato sem expor o número.
 */
const RUNTIME = ["mvp_runtime", "piloto_runtime"];

const grants = (role: string) => `IF DATABASE_PRINCIPAL_ID(N'${role}') IS NOT NULL BEGIN
  GRANT SELECT, INSERT ON emissao.anexo TO [${role}];
  DENY UPDATE, DELETE ON emissao.anexo TO [${role}];
  GRANT SELECT, INSERT ON emissao.frescor_medicao TO [${role}];
  DENY UPDATE, DELETE ON emissao.frescor_medicao TO [${role}];
END;`;

export const prontidaoEmissao: AppMigration = {
  id: "0014_prontidao_emissao",
  name: "Prazo da senha provisoria, verificacao do trecho descoberto, anexos, frescor da replica e data de autuacao no recorte",
  statements: [
    `IF COL_LENGTH(N'app.users', N'senha_provisoria_expira_em') IS NULL
       ALTER TABLE app.users ADD senha_provisoria_expira_em NVARCHAR(30) NULL;`,

    `IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_emissao_pedido_estado' AND parent_object_id = OBJECT_ID(N'emissao.pedido'))
       ALTER TABLE emissao.pedido DROP CONSTRAINT CK_emissao_pedido_estado;`,
    `ALTER TABLE emissao.pedido ADD CONSTRAINT CK_emissao_pedido_estado CHECK (estado IN (
       N'AGUARDANDO_CONFERENCIA', N'PRONTO_PARA_EMITIR', N'EMITIDO', N'RECUSADO_NA_CONFERENCIA',
       N'ENCERRADO_SEM_EMISSAO', N'EM_SANEAMENTO', N'REVISAO_HUMANA', N'NAO_EMITIR_POR_CONFERENCIA_PRODUCAO'));`,

    `IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_emissao_conferencia_decisao' AND parent_object_id = OBJECT_ID(N'emissao.conferencia'))
       ALTER TABLE emissao.conferencia DROP CONSTRAINT CK_emissao_conferencia_decisao;`,
    `ALTER TABLE emissao.conferencia ADD CONSTRAINT CK_emissao_conferencia_decisao CHECK (decisao IN (N'CONFERIDO', N'RECUSADO', N'PROCESSO_NA_PRODUCAO'));`,
    `IF COL_LENGTH(N'emissao.conferencia', N'verificacao_json') IS NULL
       ALTER TABLE emissao.conferencia ADD verificacao_json NVARCHAR(MAX) NULL
         CONSTRAINT CK_emissao_conferencia_verificacao CHECK (verificacao_json IS NULL OR ISJSON(verificacao_json) = 1);`,
    `IF COL_LENGTH(N'emissao.conferencia', N'motivo_recusa') IS NULL
       ALTER TABLE emissao.conferencia ADD motivo_recusa NVARCHAR(40) NULL;`,

    `IF OBJECT_ID(N'emissao.anexo', N'U') IS NULL
     CREATE TABLE emissao.anexo (
       id          UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_emissao_anexo PRIMARY KEY,
       pedido_id   UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_emissao_anexo_pedido REFERENCES emissao.pedido(id),
       tipo        NVARCHAR(40)     NOT NULL CONSTRAINT CK_emissao_anexo_tipo CHECK (tipo IN (N'application/pdf', N'image/png', N'image/jpeg')),
       bytes       INT              NOT NULL CONSTRAINT CK_emissao_anexo_bytes CHECK (bytes > 0),
       sha256      CHAR(64)         NOT NULL,
       enviado_por INT              NOT NULL,
       criado_em   DATETIME2(3)     NOT NULL CONSTRAINT DF_emissao_anexo_criado DEFAULT (SYSUTCDATETIME())
     );`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_emissao_anexo_pedido' AND object_id = OBJECT_ID(N'emissao.anexo'))
       CREATE INDEX IX_emissao_anexo_pedido ON emissao.anexo(pedido_id);`,

    `IF OBJECT_ID(N'emissao.frescor_medicao', N'U') IS NULL
     CREATE TABLE emissao.frescor_medicao (
       seq                BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_emissao_frescor PRIMARY KEY,
       medido_em          DATETIME2(3)  NOT NULL,
       data_corte_replica DATE          NULL,
       fonte_ativa_id     NVARCHAR(80)  NULL,
       data_corte_recorte DATE          NULL,
       recomendacao       NVARCHAR(40)  NOT NULL,
       resumo_json        NVARCHAR(MAX) NOT NULL CONSTRAINT CK_emissao_frescor_resumo CHECK (ISJSON(resumo_json) = 1),
       registrado_em      DATETIME2(3)  NOT NULL CONSTRAINT DF_emissao_frescor_reg DEFAULT (SYSUTCDATETIME())
     );`,

    `IF COL_LENGTH(N'emissao.fonte_vinculo', N'data_autuacao') IS NULL
       ALTER TABLE emissao.fonte_vinculo ADD data_autuacao DATE NULL;`,

    ...RUNTIME.map(grants),

    `IF COL_LENGTH(N'app.users', N'senha_provisoria_expira_em') IS NULL
        OR COL_LENGTH(N'emissao.conferencia', N'verificacao_json') IS NULL
        OR OBJECT_ID(N'emissao.anexo', N'U') IS NULL
        OR OBJECT_ID(N'emissao.frescor_medicao', N'U') IS NULL
        OR COL_LENGTH(N'emissao.fonte_vinculo', N'data_autuacao') IS NULL
       THROW 50140, 'Pos-condicao da 0014 falhou.', 1;`
  ]
};
