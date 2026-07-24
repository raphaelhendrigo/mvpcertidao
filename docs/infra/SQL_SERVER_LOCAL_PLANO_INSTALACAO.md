# Plano de instalação — SQL Server 2022 local (instância `MVPCERTIDOES`)

- **Agente:** Opus 4.8 · **Data:** 2026-07-24 · **Status:** PLANO (não executado — ver bloqueios).
- **Pré-requisito:** host **não produtivo confirmado** + **admin** + política de domínio verificada (ADR-020, inventário).

> ⚠️ **Não executar em `WKS-RAMON`** (estação de usuário no domínio). Este plano é
> para uma **VM/host dedicado não produtivo** aprovado pelo autor + NTI.

## 0. Bloqueios atuais (repetidos do inventário)
1. Sem privilégio administrativo elevado no host inspecionado.
2. Classe do ambiente não confirmada como não-produtiva (Developer proibido em produção).
3. Provável gestão de segurança por GPO/EDR do domínio — não alterar.

## 1. Configuração-alvo

| Parâmetro | Valor |
|---|---|
| Produto | SQL Server 2022 |
| Edição | **Developer** (somente ambiente não produtivo) — senão Express/Standard licenciada |
| Instância nomeada | `MVPCERTIDOES` |
| Componentes | **Database Engine apenas** |
| Porta TCP fixa | **14333** (Named Pipes OFF; portas dinâmicas OFF) |
| SQL Browser | **Desabilitado** |
| Acesso | **somente local** (sem regra de firewall externa; sem exposição à internet) |
| Conta de serviço | **Virtual account** de baixo privilégio (`NT Service\MSSQL$MVPCERTIDOES`) |
| Autenticação | **Windows** preferencial (Mixed Mode só com justificativa no ADR) |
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

## 3. Arquivo de configuração reproduzível (`ConfigurationFile.ini`)

Salvar **fora do Git** no host (ex.: `C:\sqlsetup\MVPCERTIDOES.ini`). **Sem senha**
no arquivo/linha de comando. Template (ajustar `SQLSYSADMINACCOUNTS` para a conta
administrativa real do host):

```ini
[OPTIONS]
ACTION="Install"
QUIET="True"
IACCEPTSQLSERVERLICENSETERMS="True"
FEATURES=SQLENGINE
INSTANCENAME="MVPCERTIDOES"
INSTANCEID="MVPCERTIDOES"
; Conta de serviço = virtual account de baixo privilégio (padrão recomendado)
SQLSVCACCOUNT="NT Service\MSSQL$MVPCERTIDOES"
SQLSVCSTARTUPTYPE="Automatic"
AGTSVCSTARTUPTYPE="Disabled"
BROWSERSVCSTARTUPTYPE="Disabled"
; Autenticação Windows apenas (sem Mixed Mode). Trocar pela conta admin do host:
SECURITYMODE=""
SQLSYSADMINACCOUNTS="TCM\<conta_admin_migrator>"
SQLCOLLATION="<DEFINIR_APOS_CHECAR_ETCM>"
TCPENABLED="1"
NPENABLED="0"
SQLSVCINSTANTFILEINIT="True"
SQLMAXMEMORY="4096"
SQLTEMPDBFILECOUNT="4"
```

> Se Mixed Mode for **indispensável** (ex.: driver Node por SQL auth): adicionar
> `SECURITYMODE="SQL"` e informar a senha do `sa` **interativamente** (nunca no
> `.ini`/linha de comando), mantê-lo **desabilitado** depois, e justificar no ADR.

Instalação silenciosa (rodar **elevado**, no host aprovado):
```powershell
# NÃO exibir senha; NÃO colar senha em linha de comando.
.\setup.exe /ConfigurationFile=C:\sqlsetup\MVPCERTIDOES.ini
```

## 4. Pós-instalação (resumo — detalhe em CONFIGURACAO)
Aplicar CU estável; porta fixa 14333; TCP on / NP off / Browser off; `max memory`
4096; contas separadas (migrator × aplicação); aplicação **sem sysadmin**; criar
`mvp_certidoes_lab` + schemas `app/dq/stage/curated/audit`. Ver
`SQL_SERVER_LOCAL_CONFIGURACAO.md`.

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
