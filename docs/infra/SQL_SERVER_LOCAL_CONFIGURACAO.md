# Configuração efetiva — SQL Server 2022 Express, instância `MVPCERTIDOES`

> Estado **verificado em 2026-07-25** na máquina `WKS-RAMON`. Este documento
> descreve o que **existe**, não o que se pretendia. Ver `ADR-020` para o porquê
> e `SQL_SERVER_LOCAL_PLANO_INSTALACAO.md` para como foi instalado.
>
> A base institucional **`etcm` permanece remota e SOMENTE LEITURA**. Nada aqui a
> altera, e nenhuma escrita foi feita nela em nenhum momento.

## 1. Instância

| Parâmetro | Valor verificado | Como conferir |
|---|---|---|
| Produto/edição | SQL Server 2022 **Express Edition (64-bit)** | `SERVERPROPERTY('Edition')` |
| Versão/build | `16.0.1000.6` (RTM) | `SERVERPROPERTY('ProductVersion')` |
| Instância | `MVPCERTIDOES` | `SERVERPROPERTY('InstanceName')` |
| Serviço | `MSSQL$MVPCERTIDOES` (Automatic) | `Get-Service 'MSSQL$MVPCERTIDOES'` |
| Conta de serviço | virtual account `NT Service\MSSQL$MVPCERTIDOES` | `sys.dm_server_services` |
| Porta TCP | **14333 fixa** (`TcpDynamicPorts` vazio) | registro `.../SuperSocketNetLib/Tcp/IPAll` |
| Named Pipes | **desabilitado** | registro `.../SuperSocketNetLib/Np` |
| SQL Browser | **desabilitado** | `Get-Service SQLBrowser` |
| SQL Agent | **desabilitado** (Express não o utiliza) | `Get-Service 'SQLAgent$MVPCERTIDOES'` |
| Collation do servidor | `Latin1_General_CI_AI` | `SERVERPROPERTY('Collation')` |
| `max server memory` | **4096 MB** | `sys.configurations` |
| `min server memory` | **não fixado** (default) | `sys.configurations` |
| Autenticação | **Windows apenas** | `SERVERPROPERTY('IsIntegratedSecurityOnly') = 1` |
| Exposição de rede | **somente local**; nenhuma regra de firewall criada | — |

> **Conectar sempre por `localhost,14333`.** Com o Browser desligado, a resolução
> por nome de instância (`WKS-RAMON\MVPCERTIDOES`) **não funciona**. Por isso
> `APP_DB_INSTANCE` é usada apenas como **asserção de identidade** (comparada a
> `SERVERPROPERTY('InstanceName')`), nunca como rota de conexão.

## 2. Banco `mvp_certidoes_lab`

| Propriedade | Valor |
|---|---|
| Recovery model | `SIMPLE` |
| Compatibility level | `160` |
| `AUTO_CLOSE` / `AUTO_SHRINK` | `OFF` / `OFF` |
| Query Store | habilitado |
| Collation | `Latin1_General_CI_AI` (igual à do `etcm`) |
| Proprietário | **`sa`** (login **desabilitado**) — não a identidade da aplicação |

### Schemas (allowlist de escrita)

| Schema | Responsabilidade | Permissão da aplicação |
|---|---|---|
| `app` | usuários, sessões, histórico, feedback, sugestões, versões de regra | `SELECT, INSERT, UPDATE, DELETE` |
| `dq` | execuções, métricas, evidências, revisão humana, validação | `SELECT, INSERT, UPDATE, DELETE` |
| `stage` | área temporária, importações controladas, saída de modelos | `SELECT, INSERT, UPDATE, DELETE` |
| `curated` | cadastro canônico e aliases aprovados | `SELECT, INSERT, UPDATE, DELETE` |
| `audit` | auditoria, migrations, histórico técnico | **`SELECT, INSERT`** + `DENY UPDATE, DELETE` (*append-only*) |

Tabelas criadas pela migration `0001_init` (16, incluindo `audit.schema_migrations`):
`app.users`, `app.sessions`, `app.query_history`, `app.feedback`, `app.suggestions`,
`app.rule_versions`, `audit.audit_logs`, `audit.incidents`, `dq.saneamento_runs`,
`dq.saneamento_metrics`, `dq.saneamento_evidencias`, `dq.saneamento_revisao_manual`,
`dq.saneamento_feedback_validacao`, `curated.saneamento_pj_canonica`,
`curated.saneamento_pj_alias`.

## 3. Identidades e permissões

A separação exigida pela Fase 6 é feita pelo **nível de elevação** do processo
(filtro de token da UAC), não por duas contas Windows distintas:

| Conta | Como se obtém | Papel | Poderes |
|---|---|---|---|
| **A — administrador/migrator** | terminal **elevado** (`sysadmin` via `BUILTIN\Administradores`) | migrations, backup, configuração | `sysadmin` |
| **B — aplicação** | processo **normal, não elevado** (`TCM\20386`) | operação do MVP | CRUD nos 4 schemas + append em `audit` |

**Verificado empiricamente** no processo não elevado:

```
IS_SRVROLEMEMBER('sysadmin') = 0     IS_MEMBER('db_owner') = 0
SELECT em app.*            -> OK        INSERT em audit.*        -> OK
UPDATE/DELETE em audit.*   -> NEGADO    CREATE TABLE             -> NEGADO
CREATE DATABASE            -> NEGADO    BACKUP DATABASE          -> NEGADO
sp_configure               -> NEGADO
```

Acessos genéricos removidos: `guest` sem `CONNECT` no banco; `BUILTIN\Usuários`
sem `CONNECT SQL`. Login `sa` **desabilitado** (herdado do modo Windows-only).

> ⚠️ Como A e B são a **mesma conta Windows**, quem tiver a sessão do usuário e
> puder elevar tem acesso administrativo. Isso é aceitável no laboratório; em
> produção, use uma **conta de serviço dedicada** (ver pendências do ADR-020).
>
> ⚠️ Isso **não** valeria sozinho: o Setup havia adicionado `TCM\20386` como membro
> **direto** de `sysadmin`, o que anulava a separação. Ver o achado de segurança
> no ADR-020 e `scripts/infra/harden-mvpcertidoes.ps1`.

## 4. Criptografia da conexão

A aplicação conecta com `Encrypt=yes` **e** `TrustServerCertificate=yes`
(`APP_DB_ENCRYPT=true`, `APP_DB_TRUST_SERVER_CERTIFICATE=true`).

- O tráfego é **cifrado**, mas o certificado é o **autoassinado** gerado pela
  instância — não há CA validando a identidade do servidor.
- Isso é aceitável **exclusivamente** porque o destino é `localhost`: não há
  tráfego saindo da máquina, logo não há superfície para *man-in-the-middle*.
- **Proibido como padrão de produção ou para qualquer host remoto.** Fora de
  `localhost`, instale certificado emitido por CA confiável e use
  `TrustServerCertificate=false`.

## 5. Variáveis de ambiente (`.env`, fora do Git)

```
APP_PERSISTENCE_PROVIDER=sqljs        # corte é SHADOW: sqljs segue como fonte
APP_DB_HOST=localhost
APP_DB_PORT=14333
APP_DB_INSTANCE=MVPCERTIDOES          # asserção de identidade, não rota
APP_DB_DATABASE=mvp_certidoes_lab
APP_DB_AUTH_MODE=windows              # sem usuário/senha
APP_DB_ODBC_DRIVER=ODBC Driver 18 for SQL Server
APP_DB_ENCRYPT=true
APP_DB_TRUST_SERVER_CERTIFICATE=true  # exceção LOCAL (ver §4)
APP_SQLITE_WRITE_LOCK=true            # lock de escrita do sql.js (AF-13b)
```

**Nenhum segredo** é necessário para o banco do MVP: a autenticação é Windows.
As guardas de código recusam iniciar se `APP_DB_DATABASE` for `etcm` ou se a
conexão da app coincidir com a do `etcm` (`src/server/db/appDb/etcmGuard.ts`).

## 6. Proibições

- Não copiar/restaurar `etcm` neste banco sem autorização específica.
- Não armazenar CPF nem CNPJ completo além do necessário e autorizado (mesma
  política LGPD do MVP: hash + máscara + preview).
- Não conceder à aplicação permissão de instância (`ALTER SERVER`,
  `CREATE DATABASE`, `BACKUP`) — hoje há `DENY` explícito.

## 7. O que NÃO foi instalado

Machine Learning Services, SSIS, SSRS, SSAS, PolyBase, DQS/MDS, Full-Text e
Replicação — nenhum deles. Apenas o **Database Engine**. SSMS não foi instalado
(desnecessário: a administração é feita por scripts PowerShell com
`System.Data.SqlClient` e pelo CLI do projeto).
