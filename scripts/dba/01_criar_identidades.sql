/* =====================================================================
   CRIACAO DAS IDENTIDADES DO MVP — para execucao pelo DBA.

   ALVO: a instancia do banco GRAVAVEL do MVP (mvp_certidoes_lab em
   laboratorio; o banco proprio do MVP em producao).
   NUNCA execute este script contra a base institucional `etcm`.

   PRE-REQUISITO (caminho A): a instancia precisa aceitar autenticacao
   SQL (LoginMode = 2) e ter sido reiniciada. Ver §3 de
   docs/producao/MATRIZ_IDENTIDADES_E_PERMISSOES.md. Se a instituicao
   preferir o caminho B (conta de servico Windows), troque os dois
   CREATE LOGIN por:
       CREATE LOGIN [DOMINIO\conta] FROM WINDOWS;
   e mantenha todo o resto igual.

   IDEMPOTENTE: pode ser reexecutado. Nao apaga nada.

   SENHAS: os dois placeholders abaixo DEVEM ser trocados antes de rodar,
   por valores gerados no cofre institucional. Nao versione os valores.
   ===================================================================== */

SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

/* ---------- Guarda: recusa rodar contra a base institucional ---------- */
IF DB_NAME() IN (N'etcm', N'ETCM')
BEGIN
    RAISERROR(N'RECUSADO: este script nunca roda contra a base institucional etcm.', 16, 1);
    SET NOEXEC ON;
END
GO

/* ===================================================================== */
/* 1) LOGINS no servidor                                                  */
/* ===================================================================== */

IF SUSER_ID(N'mvp_migrator') IS NULL
    CREATE LOGIN mvp_migrator
        WITH PASSWORD = N'<TROCAR-MIGRATOR>',
             CHECK_POLICY = ON,
             DEFAULT_DATABASE = [mvp_certidoes_lab];
GO

IF SUSER_ID(N'mvp_app_runtime') IS NULL
    CREATE LOGIN mvp_app_runtime
        WITH PASSWORD = N'<TROCAR-RUNTIME>',
             CHECK_POLICY = ON,
             DEFAULT_DATABASE = [mvp_certidoes_lab];
GO

/* NENHUM dos dois entra em sysadmin, serveradmin ou securityadmin.
   Esta ausencia e o ponto do script: nao ha ALTER SERVER ROLE aqui. */

/* ===================================================================== */
/* 2) USUARIOS no banco do MVP                                            */
/* ===================================================================== */

USE [mvp_certidoes_lab];
GO

IF DATABASE_PRINCIPAL_ID(N'mvp_migrator') IS NULL
    CREATE USER mvp_migrator FOR LOGIN mvp_migrator;
GO

IF DATABASE_PRINCIPAL_ID(N'mvp_app_runtime') IS NULL
    CREATE USER mvp_app_runtime FOR LOGIN mvp_app_runtime;
GO

/* ===================================================================== */
/* 3) PAPEIS                                                              */
/*                                                                        */
/* Os papeis e os GRANT/DENY por tabela ja vem da migration 0002          */
/* (0002_harden_runtime_permissions). Este script NAO os redefine: ele    */
/* apenas coloca cada identidade no papel certo. Duplicar os grants aqui  */
/* criaria duas fontes de verdade que divergiriam na proxima migration.   */
/* ===================================================================== */

ALTER ROLE mvp_runtime  ADD MEMBER mvp_app_runtime;
GO

/* O migrator precisa de DDL. `db_ddladmin` da DDL SEM dar leitura de
   dados nem controle do banco; e menos que `db_owner` de proposito. */
ALTER ROLE db_ddladmin  ADD MEMBER mvp_migrator;
ALTER ROLE mvp_migrator ADD MEMBER mvp_migrator;
GO

/* O migrator precisa registrar o historico de migration. O runtime tem
   DENY explicito nesta tabela (0002), e continua tendo. */
GRANT SELECT, INSERT ON audit.schema_migrations TO mvp_migrator;
GO

/* ===================================================================== */
/* 4) O QUE NAO SE CONCEDE — deixado explicito para a revisao             */
/*                                                                        */
/*   - mvp_app_runtime NAO recebe db_owner, db_ddladmin nem sysadmin;     */
/*   - mvp_app_runtime NAO recebe CONTROL, ALTER nem qualquer DDL;        */
/*   - mvp_app_runtime NAO recebe acesso a instancia da replica;          */
/*   - mvp_migrator NAO e usado pelo servidor HTTP: o startup recusa      */
/*     APP_DB_OPERATION_MODE=migrator (src/server/config/startupChecks).  */
/* ===================================================================== */

PRINT N'Identidades criadas. Rode 03_verificar_identidades.sql com CADA uma.';
GO
