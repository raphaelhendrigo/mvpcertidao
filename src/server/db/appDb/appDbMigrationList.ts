/**
 * CATALOGO DE MIGRATIONS do banco gravavel do MVP (AF-13 / ADR-020, Fase 9).
 *
 * Espelha o esquema hoje mantido em sql.js (`src/server/db/migrations.ts`),
 * distribuido nos schemas da Fase 7:
 *   app     -> persistencia funcional (usuarios, sessoes, historico, feedback, regras)
 *   audit   -> auditoria e incidentes (append-only para a identidade da aplicacao)
 *   dq      -> qualidade de dados (execucoes, metricas, evidencias, revisao humana)
 *   curated -> cadastro canonico e aliases aprovados
 *   stage   -> area temporaria (criada vazia; usada por importacoes controladas)
 *
 * REGRAS: nunca armazenar CNPJ/CPF completos nem razao social completa — apenas
 * hash, mascara e preview truncado (mesma politica do SQLite; docs/lgpd-e-seguranca.md).
 *
 * NAO EDITAR uma migration ja aplicada: o checksum detecta a alteracao e o runner
 * ABORTA. Para mudar o esquema, acrescente `0002_...`.
 */

import type { AppMigration } from "./appDbMigrations";
import { hardenRuntimePermissions } from "./migrations/0002_harden_runtime_permissions";
import { curadoriaCasos } from "./migrations/0003_curadoria_casos";
import { identidadeCanonica } from "./migrations/0004_identidade_canonica";
import { perfisCuradoria } from "./migrations/0005_perfis_curadoria";
import { projecaoPrincipalCuradoria } from "./migrations/0006_projecao_principal_curadoria";
import { execucaoDeteccao } from "./migrations/0007_execucao_deteccao";
import { usersAcessoETrocaDeSenha } from "./migrations/0008_users_acesso_e_troca_de_senha";
import { migracaoDeDados } from "./migrations/0009_migracao_de_dados";
import { pilotoReal } from "./migrations/0010_piloto_real";
import { consolidacaoRobotica } from "./migrations/0011_consolidacao_robotica";
import { revisoresPlenos } from "./migrations/0012_revisores_plenos";
import { emissaoCnpj } from "./migrations/0013_emissao_cnpj";
import { prontidaoEmissao } from "./migrations/0014_prontidao_emissao";
import { emissaoColunasEstado } from "./migrations/0015_emissao_colunas_estado";

const init: AppMigration = {
  id: "0001_init",
  name: "Esquema inicial do MVP (app/audit/dq/curated/stage)",
  statements: [
    // ---- schemas -----------------------------------------------------------
    "IF SCHEMA_ID(N'app') IS NULL EXEC(N'CREATE SCHEMA app');",
    "IF SCHEMA_ID(N'dq') IS NULL EXEC(N'CREATE SCHEMA dq');",
    "IF SCHEMA_ID(N'stage') IS NULL EXEC(N'CREATE SCHEMA stage');",
    "IF SCHEMA_ID(N'curated') IS NULL EXEC(N'CREATE SCHEMA curated');",
    "IF SCHEMA_ID(N'audit') IS NULL EXEC(N'CREATE SCHEMA audit');",

    // ---- app ---------------------------------------------------------------
    `IF OBJECT_ID(N'app.users', N'U') IS NULL
     CREATE TABLE app.users (
       id                 INT IDENTITY(1,1) CONSTRAINT PK_app_users PRIMARY KEY,
       username           NVARCHAR(150) NOT NULL CONSTRAINT UQ_app_users_username UNIQUE,
       password_hash      NVARCHAR(300) NOT NULL,
       role               NVARCHAR(20)  NOT NULL CONSTRAINT CK_app_users_role
                            CHECK (role IN ('admin','analista','visualizador')),
       can_view_full_cnpj BIT           NOT NULL CONSTRAINT DF_app_users_full_cnpj DEFAULT (0),
       failed_attempts    INT           NOT NULL CONSTRAINT DF_app_users_failed DEFAULT (0),
       locked_until       DATETIME2(3)  NULL,
       created_at         DATETIME2(3)  NOT NULL CONSTRAINT DF_app_users_created DEFAULT (SYSUTCDATETIME()),
       updated_at         DATETIME2(3)  NOT NULL CONSTRAINT DF_app_users_updated DEFAULT (SYSUTCDATETIME())
     );`,

    `IF OBJECT_ID(N'app.sessions', N'U') IS NULL
     CREATE TABLE app.sessions (
       id         INT IDENTITY(1,1) CONSTRAINT PK_app_sessions PRIMARY KEY,
       user_id    INT           NOT NULL,
       token_hash NVARCHAR(200) NOT NULL CONSTRAINT UQ_app_sessions_token UNIQUE,
       expires_at DATETIME2(3)  NOT NULL,
       created_at DATETIME2(3)  NOT NULL CONSTRAINT DF_app_sessions_created DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT FK_app_sessions_user FOREIGN KEY (user_id) REFERENCES app.users(id) ON DELETE CASCADE
     );`,

    `IF OBJECT_ID(N'app.query_history', N'U') IS NULL
     CREATE TABLE app.query_history (
       id             INT IDENTITY(1,1) CONSTRAINT PK_app_query_history PRIMARY KEY,
       user_id        INT           NULL,
       cnpj_hash      NVARCHAR(128) NOT NULL,
       cnpj_masked    NVARCHAR(32)  NOT NULL,
       class_returned NVARCHAR(60)  NOT NULL,
       created_at     DATETIME2(3)  NOT NULL CONSTRAINT DF_app_query_history_created DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT FK_app_query_history_user FOREIGN KEY (user_id) REFERENCES app.users(id)
     );`,

    `IF OBJECT_ID(N'app.feedback', N'U') IS NULL
     CREATE TABLE app.feedback (
       id             INT IDENTITY(1,1) CONSTRAINT PK_app_feedback PRIMARY KEY,
       user_id        INT            NULL,
       cnpj_hash      NVARCHAR(128)  NULL,
       cnpj_masked    NVARCHAR(32)   NULL,
       type           NVARCHAR(60)   NOT NULL,
       observation    NVARCHAR(2000) NULL,
       status         NVARCHAR(30)   NOT NULL CONSTRAINT DF_app_feedback_status DEFAULT ('novo'),
       class_returned NVARCHAR(60)   NULL,
       created_at     DATETIME2(3)   NOT NULL CONSTRAINT DF_app_feedback_created DEFAULT (SYSUTCDATETIME()),
       updated_at     DATETIME2(3)   NOT NULL CONSTRAINT DF_app_feedback_updated DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT FK_app_feedback_user FOREIGN KEY (user_id) REFERENCES app.users(id)
     );`,

    `IF OBJECT_ID(N'app.suggestions', N'U') IS NULL
     CREATE TABLE app.suggestions (
       id          INT IDENTITY(1,1) CONSTRAINT PK_app_suggestions PRIMARY KEY,
       user_id     INT            NULL,
       title       NVARCHAR(300)  NOT NULL,
       description NVARCHAR(4000) NOT NULL,
       status      NVARCHAR(30)   NOT NULL CONSTRAINT DF_app_suggestions_status DEFAULT ('novo'),
       created_at  DATETIME2(3)   NOT NULL CONSTRAINT DF_app_suggestions_created DEFAULT (SYSUTCDATETIME()),
       updated_at  DATETIME2(3)   NOT NULL CONSTRAINT DF_app_suggestions_updated DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT FK_app_suggestions_user FOREIGN KEY (user_id) REFERENCES app.users(id)
     );`,

    `IF OBJECT_ID(N'app.rule_versions', N'U') IS NULL
     CREATE TABLE app.rule_versions (
       id          INT IDENTITY(1,1) CONSTRAINT PK_app_rule_versions PRIMARY KEY,
       version     NVARCHAR(60)  NOT NULL CONSTRAINT UQ_app_rule_versions_version UNIQUE,
       description NVARCHAR(600) NOT NULL,
       created_at  DATETIME2(3)  NOT NULL CONSTRAINT DF_app_rule_versions_created DEFAULT (SYSUTCDATETIME())
     );`,

    // ---- audit -------------------------------------------------------------
    `IF OBJECT_ID(N'audit.audit_logs', N'U') IS NULL
     CREATE TABLE audit.audit_logs (
       id               BIGINT IDENTITY(1,1) CONSTRAINT PK_audit_logs PRIMARY KEY,
       user_id          INT            NULL,
       username         NVARCHAR(150)  NULL,
       occurred_at      DATETIME2(3)   NOT NULL CONSTRAINT DF_audit_logs_occurred DEFAULT (SYSUTCDATETIME()),
       ip               NVARCHAR(60)   NULL,
       method           NVARCHAR(10)   NOT NULL,
       route            NVARCHAR(400)  NOT NULL,
       action           NVARCHAR(120)  NOT NULL,
       cnpj_hash        NVARCHAR(128)  NULL,
       cnpj_masked      NVARCHAR(32)   NULL,
       class_returned   NVARCHAR(60)   NULL,
       response_time_ms INT            NULL,
       success          BIT            NOT NULL,
       error_message    NVARCHAR(2000) NULL,
       rule_version     NVARCHAR(60)   NULL
     );`,

    `IF OBJECT_ID(N'audit.incidents', N'U') IS NULL
     CREATE TABLE audit.incidents (
       id         INT IDENTITY(1,1) CONSTRAINT PK_audit_incidents PRIMARY KEY,
       level      NVARCHAR(20)   NOT NULL,
       message    NVARCHAR(1000) NOT NULL,
       details    NVARCHAR(MAX)  NULL,
       created_at DATETIME2(3)   NOT NULL CONSTRAINT DF_audit_incidents_created DEFAULT (SYSUTCDATETIME())
     );`,

    // ---- dq (qualidade de dados) -------------------------------------------
    `IF OBJECT_ID(N'dq.saneamento_runs', N'U') IS NULL
     CREATE TABLE dq.saneamento_runs (
       id              NVARCHAR(80)  CONSTRAINT PK_dq_saneamento_runs PRIMARY KEY,
       started_at      DATETIME2(3)  NOT NULL,
       finished_at     DATETIME2(3)  NULL,
       status          NVARCHAR(20)  NOT NULL CONSTRAINT CK_dq_runs_status
                         CHECK (status IN ('executando','concluido','erro','cancelado')),
       mode            NVARCHAR(20)  NOT NULL CONSTRAINT CK_dq_runs_mode
                         CHECK (mode IN ('mock','dry_run','real')),
       source_database NVARCHAR(200) NOT NULL,
       rule_version    NVARCHAR(60)  NOT NULL,
       total_records   INT           NOT NULL CONSTRAINT DF_dq_runs_records DEFAULT (0),
       total_errors    INT           NOT NULL CONSTRAINT DF_dq_runs_errors DEFAULT (0),
       notes           NVARCHAR(2000) NULL
     );`,

    `IF OBJECT_ID(N'dq.saneamento_metrics', N'U') IS NULL
     CREATE TABLE dq.saneamento_metrics (
       id           INT IDENTITY(1,1) CONSTRAINT PK_dq_saneamento_metrics PRIMARY KEY,
       run_id       NVARCHAR(80)  NOT NULL,
       metric_key   NVARCHAR(120) NOT NULL,
       metric_value FLOAT         NOT NULL,
       metric_group NVARCHAR(80)  NOT NULL,
       description  NVARCHAR(600) NOT NULL,
       CONSTRAINT FK_dq_metrics_run FOREIGN KEY (run_id) REFERENCES dq.saneamento_runs(id) ON DELETE CASCADE
     );`,

    `IF OBJECT_ID(N'dq.saneamento_evidencias', N'U') IS NULL
     CREATE TABLE dq.saneamento_evidencias (
       id            INT IDENTITY(1,1) CONSTRAINT PK_dq_saneamento_evidencias PRIMARY KEY,
       run_id        NVARCHAR(80)   NOT NULL,
       cnpj_hash     NVARCHAR(128)  NOT NULL,
       tipo          NVARCHAR(80)   NOT NULL,
       severidade    NVARCHAR(20)   NOT NULL,
       origem_schema NVARCHAR(120)  NULL,
       origem_tabela NVARCHAR(200)  NULL,
       origem_campo  NVARCHAR(200)  NULL,
       processo_masked NVARCHAR(60) NULL,
       descricao     NVARCHAR(1000) NOT NULL,
       recomendacao  NVARCHAR(1000) NOT NULL,
       payload_json  NVARCHAR(MAX)  NULL,
       CONSTRAINT FK_dq_evidencias_run FOREIGN KEY (run_id) REFERENCES dq.saneamento_runs(id) ON DELETE CASCADE
     );`,

    `IF OBJECT_ID(N'dq.saneamento_revisao_manual', N'U') IS NULL
     CREATE TABLE dq.saneamento_revisao_manual (
       id          INT IDENTITY(1,1) CONSTRAINT PK_dq_saneamento_revisao PRIMARY KEY,
       run_id      NVARCHAR(80)   NOT NULL,
       cnpj_hash   NVARCHAR(128)  NOT NULL,
       cnpj_masked NVARCHAR(32)   NOT NULL,
       motivo      NVARCHAR(1000) NOT NULL,
       prioridade  NVARCHAR(20)   NOT NULL CONSTRAINT CK_dq_revisao_prioridade
                     CHECK (prioridade IN ('maxima','alta','media','baixa')),
       status      NVARCHAR(20)   NOT NULL CONSTRAINT DF_dq_revisao_status DEFAULT ('pendente')
                     CONSTRAINT CK_dq_revisao_status
                     CHECK (status IN ('pendente','em_analise','validado','rejeitado')),
       observacao  NVARCHAR(2000) NULL,
       created_at  DATETIME2(3)   NOT NULL CONSTRAINT DF_dq_revisao_created DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT FK_dq_revisao_run FOREIGN KEY (run_id) REFERENCES dq.saneamento_runs(id) ON DELETE CASCADE
     );`,

    `IF OBJECT_ID(N'dq.saneamento_feedback_validacao', N'U') IS NULL
     CREATE TABLE dq.saneamento_feedback_validacao (
       id              INT IDENTITY(1,1) CONSTRAINT PK_dq_saneamento_feedback PRIMARY KEY,
       run_id          NVARCHAR(80)   NOT NULL,
       cnpj_hash       NVARCHAR(128)  NOT NULL,
       classe_sistema  NVARCHAR(60)   NOT NULL,
       classe_validada NVARCHAR(60)   NOT NULL,
       falso_positivo  BIT            NOT NULL CONSTRAINT DF_dq_fb_fp DEFAULT (0),
       falso_negativo  BIT            NOT NULL CONSTRAINT DF_dq_fb_fn DEFAULT (0),
       observacao      NVARCHAR(2000) NULL,
       usuario         NVARCHAR(150)  NOT NULL,
       created_at      DATETIME2(3)   NOT NULL CONSTRAINT DF_dq_fb_created DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT FK_dq_feedback_run FOREIGN KEY (run_id) REFERENCES dq.saneamento_runs(id) ON DELETE CASCADE
     );`,

    // ---- curated (cadastro canonico e aliases) -----------------------------
    `IF OBJECT_ID(N'curated.saneamento_pj_canonica', N'U') IS NULL
     CREATE TABLE curated.saneamento_pj_canonica (
       id                     INT IDENTITY(1,1) CONSTRAINT PK_curated_pj_canonica PRIMARY KEY,
       run_id                 NVARCHAR(80)  NOT NULL,
       cnpj_hash              NVARCHAR(128) NOT NULL,
       cnpj_masked            NVARCHAR(32)  NOT NULL,
       cnpj_raiz_hash         NVARCHAR(128) NULL,
       cnpj_valido            BIT           NOT NULL CONSTRAINT DF_curated_canonica_valido DEFAULT (0),
       total_cod_pessoa       INT           NOT NULL CONSTRAINT DF_curated_canonica_cod DEFAULT (0),
       total_processos        INT           NOT NULL CONSTRAINT DF_curated_canonica_proc DEFAULT (0),
       total_julgamentos      INT           NOT NULL CONSTRAINT DF_curated_canonica_julg DEFAULT (0),
       total_irregular_8_anos INT           NOT NULL CONSTRAINT DF_curated_canonica_irreg DEFAULT (0),
       classe_qualidade       NVARCHAR(60)  NOT NULL,
       classe_certidao_1      NVARCHAR(60)  NOT NULL,
       classe_certidao_2      NVARCHAR(60)  NOT NULL,
       requer_revisao_manual  BIT           NOT NULL CONSTRAINT DF_curated_canonica_revisao DEFAULT (0),
       motivos_json           NVARCHAR(MAX) NULL,
       created_at             DATETIME2(3)  NOT NULL CONSTRAINT DF_curated_canonica_created DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT FK_curated_canonica_run FOREIGN KEY (run_id) REFERENCES dq.saneamento_runs(id) ON DELETE CASCADE
     );`,

    `IF OBJECT_ID(N'curated.saneamento_pj_alias', N'U') IS NULL
     CREATE TABLE curated.saneamento_pj_alias (
       id                  INT IDENTITY(1,1) CONSTRAINT PK_curated_pj_alias PRIMARY KEY,
       run_id              NVARCHAR(80)  NOT NULL,
       cnpj_hash           NVARCHAR(128) NOT NULL,
       cod_pessoa          INT           NOT NULL,
       nome_hash           NVARCHAR(128) NOT NULL,
       nome_preview        NVARCHAR(120) NOT NULL,
       origem_match        NVARCHAR(60)  NOT NULL,
       tem_cnpj            BIT           NOT NULL CONSTRAINT DF_curated_alias_tem_cnpj DEFAULT (0),
       possivel_pf_migrada BIT           NOT NULL CONSTRAINT DF_curated_alias_pf DEFAULT (0),
       qualidade           NVARCHAR(60)  NOT NULL,
       CONSTRAINT FK_curated_alias_run FOREIGN KEY (run_id) REFERENCES dq.saneamento_runs(id) ON DELETE CASCADE
     );`,

    // ---- indices -----------------------------------------------------------
    "IF INDEXPROPERTY(OBJECT_ID(N'audit.audit_logs'), N'IX_audit_logs_occurred_at', N'IndexID') IS NULL CREATE INDEX IX_audit_logs_occurred_at ON audit.audit_logs(occurred_at);",
    "IF INDEXPROPERTY(OBJECT_ID(N'audit.audit_logs'), N'IX_audit_logs_username', N'IndexID') IS NULL CREATE INDEX IX_audit_logs_username ON audit.audit_logs(username);",
    "IF INDEXPROPERTY(OBJECT_ID(N'app.feedback'), N'IX_app_feedback_status', N'IndexID') IS NULL CREATE INDEX IX_app_feedback_status ON app.feedback(status);",
    "IF INDEXPROPERTY(OBJECT_ID(N'app.query_history'), N'IX_app_query_history_created_at', N'IndexID') IS NULL CREATE INDEX IX_app_query_history_created_at ON app.query_history(created_at);",
    "IF INDEXPROPERTY(OBJECT_ID(N'curated.saneamento_pj_canonica'), N'IX_curated_canonica_hash', N'IndexID') IS NULL CREATE INDEX IX_curated_canonica_hash ON curated.saneamento_pj_canonica(cnpj_hash);",
    "IF INDEXPROPERTY(OBJECT_ID(N'curated.saneamento_pj_canonica'), N'IX_curated_canonica_run', N'IndexID') IS NULL CREATE INDEX IX_curated_canonica_run ON curated.saneamento_pj_canonica(run_id);",
    "IF INDEXPROPERTY(OBJECT_ID(N'curated.saneamento_pj_alias'), N'IX_curated_alias_run', N'IndexID') IS NULL CREATE INDEX IX_curated_alias_run ON curated.saneamento_pj_alias(run_id);",
    "IF INDEXPROPERTY(OBJECT_ID(N'dq.saneamento_evidencias'), N'IX_dq_evidencias_run', N'IndexID') IS NULL CREATE INDEX IX_dq_evidencias_run ON dq.saneamento_evidencias(run_id);",
    "IF INDEXPROPERTY(OBJECT_ID(N'dq.saneamento_revisao_manual'), N'IX_dq_revisao_run', N'IndexID') IS NULL CREATE INDEX IX_dq_revisao_run ON dq.saneamento_revisao_manual(run_id);"
  ]
};

export const APP_DB_MIGRATIONS: AppMigration[] = [
  init,
  hardenRuntimePermissions,
  curadoriaCasos,
  identidadeCanonica,
  perfisCuradoria,
  projecaoPrincipalCuradoria,
  execucaoDeteccao,
  usersAcessoETrocaDeSenha,
  migracaoDeDados,
  pilotoReal,
  consolidacaoRobotica,
  revisoresPlenos,
  emissaoCnpj,
  prontidaoEmissao,
  emissaoColunasEstado
];
