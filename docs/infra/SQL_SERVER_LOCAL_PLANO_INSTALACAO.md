# Plano de instalação — SQL Server 2022 Express (instância `MVPCERTIDOES`)

- **Agente:** Opus 4.8 · **Data:** 2026-07-24 · **Status:** PRONTO PARA EXECUÇÃO PELO AUTOR.
- **Decisões do autor:** edição **Express** (legal em produção); autenticação **Windows**; host **`WKS-RAMON`**.

> ⚠️ **A instalação é executada pelo AUTOR** (tem admin). O processo do agente é
> **não-elevado** e a **UAC está ativa** — o instalador é machine-wide e exige
> elevação interativa, que só o autor pode aprovar. Alternativa: **relançar o
> terminal do agente “como Administrador”** para o agente executar os comandos.

## 0. Estado dos gates
1. **Autorização/admin:** concedida pelo autor. ✔
2. **Classificação/licença:** resolvida escolhendo **Express** (grátis, legal em produção). ✔
3. **Elevação:** pendente — executar os comandos abaixo em **PowerShell elevado**.
4. **Política de domínio (firewall/EDR):** não alterar; se bloquear a instalação, escalar ao NTI.

## 1. Configuração-alvo

| Parâmetro | Valor |
|---|---|
| Produto | SQL Server 2022 |
| Edição | **Express** (grátis, legal em produção; limites 10 GB/db, ~1,4 GB buffer, 4 cores) |
| Instância nomeada | `MVPCERTIDOES` |
| Componentes | **Database Engine apenas** |
| Porta TCP fixa | **14333** (Named Pipes OFF; portas dinâmicas OFF; Browser OFF ⇒ conectar por `localhost,14333`) |
| SQL Browser | **Desabilitado** |
| Acesso | **somente local** (sem regra de firewall externa; sem exposição à internet) |
| Conta de serviço | **Virtual account** de baixo privilégio (`NT Service\MSSQL$MVPCERTIDOES`) |
| Autenticação | **Windows apenas** (sem Mixed Mode / sem `sa`) |
| ODBC Driver 18 | **instalar** (app conecta por Windows auth via `msnodesqlv8`) |
| Identidade do app | **conta Windows dedicada de baixo privilégio** (NÃO a sysadmin) |
| `max server memory` | **4096 MB** |
| `min server memory` | não fixar |
| Collation | **definir após inspecionar o `etcm`** (ver §5) |
| Recovery model (lab) | `SIMPLE` |
| Compatibility level | `160` |
| `AUTO_CLOSE` / `AUTO_SHRINK` | **OFF** |
| Query Store | **habilitado** |
| Não instalar | ML Services, SSIS, SSRS, SSAS, PolyBase, DQS/MDS |
| SSMS | instalar só se ausente e necessário |

## 2. Obtenção do instalador (mídia oficial apenas)
- Baixar de **Microsoft oficial** (`https://www.microsoft.com/sql-server/sql-server-2022`
  ou `https://learn.microsoft.com/sql`). Nunca terceiros/cracks/ativadores.
- Registrar (em documento fora do Git): origem, edição, versão/build, CU aplicado
  e **hash** do instalador (`Get-FileHash -Algorithm SHA256 <arquivo>`).
- **Não versionar o instalador no Git.**

## 3. `ConfigurationFile.ini` (Express + Windows auth)

Template pronto gerado nesta rodada (sem segredo — auth Windows). Copiar para
`C:\sqlsetup\MVPCERTIDOES.ini` (**fora do Git**). Ajustar `SQLCOLLATION` após checar
o `etcm` (§5) e `SQLSYSADMINACCOUNTS` se a conta admin não for `TCM\20386`:

```ini
[OPTIONS]
ACTION="Install"
QUIETSIMPLE="True"
IACCEPTSQLSERVERLICENSETERMS="True"
FEATURES=SQLENGINE
INSTANCENAME="MVPCERTIDOES"
INSTANCEID="MVPCERTIDOES"
SQLSVCACCOUNT="NT Service\MSSQL$MVPCERTIDOES"
SQLSVCSTARTUPTYPE="Automatic"
AGTSVCSTARTUPTYPE="Disabled"
BROWSERSVCSTARTUPTYPE="Disabled"
SQLSYSADMINACCOUNTS="TCM\20386"
SQLCOLLATION="Latin1_General_CI_AI"
TCPENABLED="1"
NPENABLED="0"
SQLSVCINSTANTFILEINIT="True"
SQLTEMPDBFILECOUNT="4"
```
> Windows-only: **sem** `SECURITYMODE=SQL` (sem Mixed Mode / sem `sa`). Express
> ignora `SQLMAXMEMORY` acima do seu teto (~1,4 GB de buffer pool) — não fixar aqui.

## 4. Sequência exata (PowerShell **ELEVADO**, no `WKS-RAMON`)

```powershell
# (0) Pasta de trabalho (fora do Git)
New-Item -ItemType Directory -Force C:\sqlsetup | Out-Null
# copiar o MVPCERTIDOES.ini para C:\sqlsetup\  (gerado pelo agente)

# (1) ODBC Driver 18 (necessario para auth Windows do app via msnodesqlv8)
winget install --id Microsoft.msodbcsql.18 -e --accept-source-agreements --accept-package-agreements

# (2) Baixar a MIDIA do SQL Server 2022 Express (instalador oficial "SSEI")
#     Baixe SQL2022-SSEI-Expr.exe da pagina oficial da Microsoft para C:\sqlsetup\
#     https://www.microsoft.com/sql-server/sql-server-downloads  (secao Express)
#     Registrar o hash antes de executar:
Get-FileHash C:\sqlsetup\SQL2022-SSEI-Expr.exe -Algorithm SHA256

# (3) Extrair a midia "Core" (gera a pasta com setup.exe), sem instalar ainda:
C:\sqlsetup\SQL2022-SSEI-Expr.exe /ACTION=Download /MEDIATYPE=Core /MEDIAPATH=C:\sqlsetup /QUIET
#     -> extrai SQLEXPR_x64_ENU.exe; extrair para pasta:
C:\sqlsetup\SQLEXPR_x64_ENU.exe /q /x:C:\sqlsetup\expr

# (4) Instalar a instancia MVPCERTIDOES com o ConfigurationFile:
C:\sqlsetup\expr\setup.exe /ConfigurationFile=C:\sqlsetup\MVPCERTIDOES.ini /IACCEPTSQLSERVERLICENSETERMS /QS

# (5) Porta TCP estatica 14333 (Browser OFF ⇒ conectar por localhost,14333) + restart:
$tcp = "HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server\MSSQL16.MVPCERTIDOES\MSSQLServer\SuperSocketNetLib\Tcp\IPAll"
Set-ItemProperty $tcp -Name TcpPort -Value "14333"
Set-ItemProperty $tcp -Name TcpDynamicPorts -Value ""
Restart-Service 'MSSQL$MVPCERTIDOES'

# (6) Conferir servico e porta em LISTEN:
Get-Service 'MSSQL$MVPCERTIDOES'
Get-NetTCPConnection -State Listen | Where-Object LocalPort -eq 14333
```

## 4b. Após a instalação (o AGENTE pode assumir, sem elevação)
Conexão à instância já não é operação elevada. O agente (ou o autor) executa o
provisionamento com identidade sysadmin (Windows):
```powershell
# criar banco + schemas + login Windows do app (menor privilegio):
sqlcmd -S localhost,14333 -E -b -i scripts\sql\appdb-provision.sql -v AppWindowsLogin="WKS-RAMON\mvpapp"
```
Depois: shadow test com `APP_PERSISTENCE_PROVIDER=sqlserver` + `APP_DB_AUTH_MODE=windows`
(ver runbook). App deve rodar sob a identidade dedicada `WKS-RAMON\mvpapp`, **não**
sob a conta sysadmin.

## 5. Collation — decidir com evidência (não adotar às cegas)
Inspecionar o `etcm` (somente leitura) e as necessidades da app **antes** de fixar:
```sql
-- rodar contra etcm (SOMENTE LEITURA):
SELECT SERVERPROPERTY('Collation') AS server_collation, DATABASEPROPERTYEX('etcm','Collation') AS etcm_collation;
```
Registrar impacto em: acentuação, case sensitivity, comparação de nomes, **CNPJ
alfanumérico** (A–Z maiúsculas), ordenação e joins com a base remota. Se a app
comparar nomes de forma acento/caixa-insensível, considerar `Latin1_General_CI_AI`;
alinhar com o collation do `etcm` para reduzir surpresas em comparações cruzadas.
Documentar a escolha e o motivo.

## 6. Pré-checklist antes de executar
- [ ] Host **não produtivo confirmado** (para Developer) — ou edição licenciada definida.
- [ ] **Admin** disponível; política de domínio permite instalar.
- [ ] Host não é DC (✔ no inventário); sem instância conflitante (✔); ≥15 GB (✔).
- [ ] Checkpoint Git concluído (✔ `9c64f4b`).
- [ ] Instalador oficial validado (origem + hash).
- [ ] `.ini` salvo fora do Git; sem senha em claro.
- [ ] Plano de rollback lido (`SQL_SERVER_LOCAL_ROLLBACK.md`).
