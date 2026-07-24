-- ============================================================================
-- Provisionamento do banco GRAVAVEL do MVP (AF-13) — SQL Server 2022 Express,
-- instancia local MVPCERTIDOES, autenticacao Windows.
--
-- Executar SOMENTE na instancia LOCAL do MVP (localhost,14333), como sysadmin:
--   sqlcmd -S localhost,14333 -E -b -i scripts\sql\appdb-provision.sql ^
--          -v AppWindowsLogin="WKS-RAMON\mvpapp"
--
-- NUNCA executar contra a base institucional `etcm` (remota, SOMENTE LEITURA).
-- Idempotente: pode rodar mais de uma vez. Sem segredo (auth Windows).
-- Preencher AppWindowsLogin com a identidade Windows DEDICADA e de BAIXO
-- privilegio sob a qual o app/servico Node roda (NAO a conta sysadmin).
-- ============================================================================
:on error exit

-- Defesa em profundidade: recusar se por engano estivermos numa base 'etcm'.
IF DB_NAME() = N'etcm' OR @@SERVERNAME LIKE N'%etcm%'
BEGIN
    RAISERROR('BLOQUEADO: alvo parece ser a base institucional etcm. Abortando.', 20, 1) WITH LOG;
END
GO

-- 1) Banco do laboratorio ------------------------------------------------------
IF DB_ID(N'mvp_certidoes_lab') IS NULL
    CREATE DATABASE [mvp_certidoes_lab];
GO
ALTER DATABASE [mvp_certidoes_lab] SET RECOVERY SIMPLE;
ALTER DATABASE [mvp_certidoes_lab] SET AUTO_CLOSE OFF;
ALTER DATABASE [mvp_certidoes_lab] SET AUTO_SHRINK OFF;
ALTER DATABASE [mvp_certidoes_lab] SET COMPATIBILITY_LEVEL = 160;
BEGIN TRY
    ALTER DATABASE [mvp_certidoes_lab] SET QUERY_STORE = ON;
END TRY BEGIN CATCH END CATCH;
GO

USE [mvp_certidoes_lab];
GO

-- 2) Schemas (allowlist de escrita) -------------------------------------------
IF SCHEMA_ID(N'app')     IS NULL EXEC(N'CREATE SCHEMA app');
IF SCHEMA_ID(N'dq')      IS NULL EXEC(N'CREATE SCHEMA dq');
IF SCHEMA_ID(N'stage')   IS NULL EXEC(N'CREATE SCHEMA stage');
IF SCHEMA_ID(N'curated') IS NULL EXEC(N'CREATE SCHEMA curated');
IF SCHEMA_ID(N'audit')   IS NULL EXEC(N'CREATE SCHEMA audit');
GO

-- 3) Login Windows DEDICADO (baixo privilegio) para o app ---------------------
--    Preencher via -v AppWindowsLogin="DOMINIO\conta" (identidade do servico).
IF N'$(AppWindowsLogin)' = N'' OR N'$(AppWindowsLogin)' LIKE N'%AppWindowsLogin%'
BEGIN
    RAISERROR('Defina -v AppWindowsLogin="DOMINIO\conta" (identidade do app, NAO sysadmin).', 16, 1);
END
GO
IF SUSER_ID(N'$(AppWindowsLogin)') IS NULL
    CREATE LOGIN [$(AppWindowsLogin)] FROM WINDOWS;
GO
IF USER_ID(N'$(AppWindowsLogin)') IS NULL
    CREATE USER [$(AppWindowsLogin)] FOR LOGIN [$(AppWindowsLogin)];
GO

-- 4) Permissoes de MENOR PRIVILEGIO (app SEM sysadmin/db_owner/DDL) ------------
GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::app     TO [$(AppWindowsLogin)];
GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::dq      TO [$(AppWindowsLogin)];
GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::stage   TO [$(AppWindowsLogin)];
GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::curated TO [$(AppWindowsLogin)];
GRANT SELECT, INSERT                 ON SCHEMA::audit   TO [$(AppWindowsLogin)]; -- auditoria append-only
GO

-- 5) Endurecimento: revisar acessos genericos --------------------------------
-- (Opcional/ambiente) remover BUILTIN\Users se existir como login com acesso amplo.
-- Revisar manualmente com a equipe antes de remover em maquina de dominio.

PRINT 'Provisionamento OK: mvp_certidoes_lab + schemas + login app (menor privilegio).';
GO
