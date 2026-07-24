# Configuração segura da instância `MVPCERTIDOES` + banco `mvp_certidoes_lab`

- **Status:** referência (aplicar quando o host estiver aprovado — ADR-020).
- Princípios: menor privilégio; app **sem sysadmin**; **sem** acesso ao `etcm` pela
  credencial da app; **sem** exposição externa; segredos só em `.env`.

## 1. Endurecimento da instância
1. Aplicar **CU estável** aplicável ao SQL Server 2022.
2. `max server memory = 4096 MB` (`min` não fixar):
   ```sql
   EXEC sp_configure 'show advanced options', 1; RECONFIGURE;
   EXEC sp_configure 'max server memory (MB)', 4096; RECONFIGURE;
   ```
3. Rede: **TCP/IP** habilitado com **porta fixa 14333**; **Named Pipes OFF**;
   **SQL Browser OFF**; **sem** regra de firewall externa; **sem** porta dinâmica.
4. Autenticação **Windows**; evitar Mixed Mode. Se SQL auth for indispensável:
   justificar no ADR, senha forte só em `.env`, `sa` **desabilitado**, política de
   senha ativa. Nunca imprimir/logar segredo.
5. Remover acessos genéricos: revisar/remover `BUILTIN\Users`; revisar logins.
6. Criptografia da conexão: testar `Encrypt=true`; `TrustServerCertificate` **só**
   como exceção local explícita (proibido como padrão de produção).
7. Auditoria mínima: logins/erros; Query Store habilitado no banco.
8. **Aplicação nunca recebe `sysadmin`, `BACKUP DATABASE`, nem `CREATE DATABASE`.**

## 2. Contas separadas (menor privilégio)

> **Decisão do autor: autenticação Windows.** O caminho efetivo é o login
> **Windows** dedicado do app (ver `scripts/sql/appdb-provision.sql`,
> `CREATE LOGIN [WKS-RAMON\mvpapp] FROM WINDOWS`), **sem senha**. Os exemplos de
> login **SQL** abaixo ficam como **alternativa** (se `APP_DB_AUTH_MODE=sql`).

**A. migrator/admin** (usada só por migrations e administração; nunca pela app em runtime):
```sql
-- Preferir login Windows (grupo/serviço). Exemplo SQL auth só se indispensável:
CREATE LOGIN [mvp_migrator] WITH PASSWORD = N'<forte-somente-no-.env>', CHECK_POLICY = ON;
```
**B. aplicação** (runtime; acesso só a `mvp_certidoes_lab`; sem criar banco/alterar instância; sem sysadmin; sem acesso a `etcm`):
```sql
CREATE LOGIN [mvp_app] WITH PASSWORD = N'<forte-somente-no-.env>', CHECK_POLICY = ON;
```

## 3. Banco e schemas
```sql
IF DB_ID('mvp_certidoes_lab') IS NULL
    CREATE DATABASE [mvp_certidoes_lab];
GO
ALTER DATABASE [mvp_certidoes_lab] SET RECOVERY SIMPLE;
ALTER DATABASE [mvp_certidoes_lab] SET AUTO_CLOSE OFF;
ALTER DATABASE [mvp_certidoes_lab] SET AUTO_SHRINK OFF;
ALTER DATABASE [mvp_certidoes_lab] SET COMPATIBILITY_LEVEL = 160;
ALTER DATABASE [mvp_certidoes_lab] SET QUERY_STORE = ON;
GO
USE [mvp_certidoes_lab];
GO
CREATE SCHEMA app;      -- persistência funcional: usuários, sessões, config próprias
GO
CREATE SCHEMA dq;       -- dimensões, regras, métricas, execuções, violações, incidentes
GO
CREATE SCHEMA stage;    -- temporários, importações controladas, sugestões NÃO aprovadas, saída de modelos
GO
CREATE SCHEMA curated;  -- decisões aprovadas, cadastro canônico, aliases, evidências aprovadas
GO
CREATE SCHEMA audit;    -- eventos de auditoria, migrations, decisões, histórico técnico
GO
```

## 4. Permissões (allowlist de schemas graváveis)
```sql
USE [mvp_certidoes_lab];
CREATE USER [mvp_app]      FOR LOGIN [mvp_app];
CREATE USER [mvp_migrator] FOR LOGIN [mvp_migrator];

-- App: CRUD apenas nos schemas graváveis; SEM DDL, SEM db_owner.
GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::app     TO [mvp_app];
GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::dq      TO [mvp_app];
GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::stage   TO [mvp_app];
GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::curated TO [mvp_app];
GRANT SELECT, INSERT             ON SCHEMA::audit        TO [mvp_app]; -- auditoria é append-only p/ app

-- Migrator: DDL nos schemas do lab (executa migrations). Nunca sysadmin.
ALTER ROLE db_ddladmin  ADD MEMBER [mvp_migrator];
ALTER ROLE db_datawriter ADD MEMBER [mvp_migrator];
ALTER ROLE db_datareader ADD MEMBER [mvp_migrator];
```
> A app **não** recebe `db_owner`, `db_ddladmin`, `CREATE DATABASE`, `BACKUP` nem
> acesso a qualquer outro banco (incluindo `etcm`). O login `etcm` (somente
> leitura) **é outro**, configurado em `SQLSERVER_*` e nunca reutilizado aqui.

## 5. Proibições
- Não copiar/restaurar `etcm` neste banco sem autorização específica.
- Não armazenar CPF nem CNPJ completo além do necessário e autorizado (mesma
  política LGPD do MVP: hash+máscara+preview).
- Não conceder à app permissão de instância (`ALTER SERVER`, `CREATE DATABASE`, `BACKUP`).

## 6. Variáveis de ambiente (só em `.env`; ver `.env.example`)
`APP_PERSISTENCE_PROVIDER=sqlserver` ativa o provider. Conexão da app separada da
do `etcm`. **Windows auth (escolhido)** — sem senha:
```
APP_PERSISTENCE_PROVIDER=sqlserver
APP_DB_HOST=localhost
APP_DB_INSTANCE=MVPCERTIDOES
APP_DB_PORT=14333
APP_DB_DATABASE=mvp_certidoes_lab
APP_DB_AUTH_MODE=windows
APP_DB_ODBC_DRIVER=ODBC Driver 18 for SQL Server
APP_DB_ENCRYPT=true
APP_DB_TRUST_SERVER_CERTIFICATE=false
```
Alternativa SQL auth: `APP_DB_AUTH_MODE=sql` + `APP_DB_USER=mvp_app` +
`APP_DB_PASSWORD=<forte-somente-aqui>` (login SQL dedicado).
As guardas de código recusam iniciar se `APP_DB_DATABASE` for `etcm` ou se a
conexão da app coincidir com a do `etcm` (ver `src/server/db/appDb/etcmGuard.ts`).
