# ADR-020 — Persistência própria do MVP: SQL Server 2022 local × sql.js

- **Status:** **IMPLEMENTADA (2026-07-25).** SQL Server 2022 **Express** instalado
  na instância **`MVPCERTIDOES`** do host `WKS-RAMON`, autenticação **Windows**,
  banco `mvp_certidoes_lab` criado, migrations aplicadas e dados do sql.js
  migrados e validados. Provider padrão **permanece `sqljs`** (corte é shadow).
- **Data:** 2026-07-24 (decisão) · 2026-07-25 (execução) · **Autor técnico:** Opus 4.8/5
  · **Decisão institucional:** Raphael (autor do TCC) + NTI/TCM-SP quando envolver host/domínio.
- **Relacionado:** AF-13 do `docs/PLANO_ALINHAMENTO_FUNDAMENTACAO.md`; [[sqlite-escritor-unico]]; ADR-001 (base saneada); `docs/infra/SQL_SERVER_LOCAL_INVENTARIO_VM.md`.

## Resultado verificado (2026-07-25)

| Item | Valor verificado |
|---|---|
| Produto/edição | SQL Server 2022 **Express Edition (64-bit)** |
| Versão/build | **16.0.1000.6** (RTM; sem CU aplicado — ver pendências) |
| Instância | `MVPCERTIDOES` · porta TCP estática **14333** · Named Pipes OFF · Browser OFF |
| Collation | **`Latin1_General_CI_AI`** (servidor e banco) — **igual à do `etcm`** |
| `max server memory` | **4096 MB** (`value_in_use` confirmado) |
| Banco | `mvp_certidoes_lab` · `SIMPLE` · compat **160** · `AUTO_CLOSE`/`AUTO_SHRINK` **OFF** |
| Schemas | `app`, `dq`, `stage`, `curated`, `audit` |
| Autenticação | **Windows apenas** (`IsIntegratedSecurityOnly = 1`); `sa` **desabilitado** |
| Dono do banco | `sa` (login desabilitado) — **não** a identidade da aplicação |
| Migrations | `0001_init` aplicada; 16 tabelas; histórico em `audit.schema_migrations` |
| Dados migrados | **4.575 linhas** em 15 tabelas, contagens validadas |
| Acesso externo | **nenhuma** regra de firewall criada; somente `localhost,14333` |

### Collation — decidida com evidência, não por hábito
Consulta **somente leitura** ao `etcm` (`SQL2022-4`, SQL Server 2022 Standard
16.0.4250.1) retornou `SERVERPROPERTY('Collation')` e
`DATABASEPROPERTYEX('etcm','Collation')` = **`Latin1_General_CI_AI`**. Adotou-se a
**mesma** collation no banco do MVP. Efeitos: comparação de nomes **insensível a
acento e caixa** (adequada ao casamento de razão social); ordenação e joins
cruzados com a réplica **sem surpresa de collation**; **CNPJ alfanumérico**
(letras maiúsculas A–Z, AF-18) comparado sem distinção de caixa — o que é
desejável para o identificador, mas exige que a **normalização para maiúsculas
continue no domínio**, não na collation.

## Achado de segurança (2026-07-25) — separação por UAC exige remover o membro direto

A separação pretendida entre a conta **administrador/migrator** e a conta da
**aplicação** apoia-se no filtro de token da UAC: um processo **não elevado**
carrega `BUILTIN\Administradores` como SID **DENY ONLY** (logo, sem `sysadmin`),
enquanto um processo **elevado** carrega o grupo habilitado.

**Porém**, após a instalação, `sys.login_token` mostrou `sysadmin` com
`GRANT OR DENY` mesmo **não elevado**: o Setup havia provisionado a conta
instaladora (`TCM\20386`) como membro **DIRETO** de `sysadmin`, além do grupo.
Enquanto esse membro direto existir, **a aplicação roda como sysadmin** e o
menor privilégio é ilusório.

**Correção aplicada** (`scripts/infra/harden-mvpcertidoes.ps1`, executado elevado):
1. `ALTER AUTHORIZATION ON DATABASE::mvp_certidoes_lab TO [sa]` — a identidade da
   aplicação deixa de ser `dbo` no banco;
2. usuário da aplicação com **menor privilégio** (CRUD em `app`/`dq`/`stage`/`curated`;
   **somente `SELECT`/`INSERT`** em `audit`, com `DENY UPDATE, DELETE` — auditoria
   *append-only*); `DENY` de DDL, `BACKUP DATABASE`/`LOG`;
3. `REVOKE CONNECT FROM guest` e `REVOKE CONNECT SQL FROM BUILTIN\Usuários`;
4. `ALTER SERVER ROLE sysadmin DROP MEMBER [TCM\20386]` — **por último**, com
   verificação **antes e depois** de que a sessão elevada mantém `sysadmin` pelo
   grupo e **rollback automático** caso contrário (evita deixar a instância sem
   administrador, já que `sa` está desabilitado).

**Verificação empírica pós-correção**, em processo **não elevado**:
`IS_SRVROLEMEMBER('sysadmin') = 0`, `IS_MEMBER('db_owner') = 0`; `SELECT` em `app`
e `INSERT` em `audit` **funcionam**; `UPDATE`/`DELETE` em `audit`, `CREATE TABLE`,
`CREATE DATABASE`, `BACKUP DATABASE` e `sp_configure` são **negados**.

**Consequência operacional:** migrations e backup passam a exigir **terminal
elevado**. O código falha com mensagem explícita (`APP_DB_NOT_MIGRATOR`) em vez
do erro genérico "objeto não existe ou você não tem permissões".

## Contexto

O MVP usa **sql.js** (`src/server/db/sqlite.ts`) para toda a persistência própria
(usuários, sessões, auditoria, `rule_versions`, `query_history`, feedback e todas
as tabelas `saneamento_*`). O `sql.js` mantém o banco em memória e, a cada escrita,
**exporta o arquivo inteiro** (`persist()` → `db.export()` → `fs.writeFileSync`).

**Problema P0-2 (diagnóstico):** dois processos que escrevem no mesmo
`data/app.sqlite` (ex.: servidor Fastify + CLI de saneamento) **sobrescrevem-se
silenciosamente** — o último a persistir vence, sem erro. O singleton
`getLocalDb` só protege dentro de um mesmo processo.

**Decisão do autor:** instalar SQL Server 2022 na VM como banco **gravável,
separado e paralelo** ao institucional. A base **`etcm` permanece remota e
SOMENTE LEITURA** — o novo banco nunca a substitui nem recebe escrita destinada a ela.

## Classificação do ambiente (obrigatória antes de instalar) — resolvida pela EDIÇÃO

A regra de licenciamento exige classificar o ambiente. O host inspecionado
(`docs/infra/SQL_SERVER_LOCAL_INVENTARIO_VM.md`) é **`WKS-RAMON`**, uma
**estação Windows 10 Pro ingressada no domínio `tcm.gov.br`** (workstation, não
servidor), **sem privilégio administrativo elevado** disponível ao agente.

- Não é possível **comprovar** que se trata de ambiente exclusivamente de
  pesquisa/desenvolvimento/homologação (parece estação de usuário no domínio
  corporativo). Logo, **não se pode autorizar a edição Developer** aqui.
- **Sem admin** → instalação impossível de qualquer forma.
- Evidência de gestão de segurança por domínio (firewall/EDR) que **não deve ser
  alterada**.

**Conclusão (atualizada):** por o host ser uma estação no domínio (uso
possivelmente produtivo), o autor optou pela edição **Express** — grátis e
**legal em produção** —, que **elimina o risco de licenciamento** e é suficiente
para o volume do MVP. Assim o gate de classificação deixa de bloquear a edição.
Permanece o gate de **elevação**: o instalador é machine-wide e exige processo
elevado (UAC ativa) — executado pelo autor, não pelo agente não-elevado.

## Achado técnico decisivo: impedância síncrono × assíncrono

`sql.js` é **síncrono**: todo o código consumidor faz `db.get()/db.all()/db.run()`
de forma **síncrona** (15 arquivos). Qualquer acesso a SQL Server pelo Node
(`mssql`/`msnodesqlv8`) é **assíncrono** (`await request.query(...)`).

⇒ Migrar a persistência para SQL Server **não é um "drop-in"**: exige converter os
consumidores (auth, auditoria, feedback, repositórios de saneamento, migrations)
para **assíncronos**, ou introduzir uma camada de compatibilidade. Isso torna a
`PersistenceProvider` alvo **assíncrona** e o corte **incremental e testado**
(Fase 11), não uma troca única. É o principal motivo para **não** arrancar o
sql.js agora.

## Opções avaliadas

| # | Opção | Concorrência | Transações | Migrations | Backup/Restore | Integração Node | Windows/Instalação | Licenciamento | Temporal tables | Rollback | Veredito |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Manter sql.js puro | ❌ escrita concorrente silenciosa | Simuladas (export inteiro) | Ad-hoc em `migrations.ts` | Cópia de arquivo | Nativa (sync) | Trivial | N/A | ❌ | Trivial | Insuficiente (mantém P0-2) |
| 2 | sql.js + lock de processo | ⚠️ serializa via lock; 2º escritor recusado | Idem 1 | Idem 1 | Cópia de arquivo | Nativa (sync) | Trivial | ❌ | Trivial | **Bom como INTERINO** |
| 3 | better-sqlite3 | ⚠️ 1 processo; WAL ajuda leitura | ✅ reais, síncronas | Simples | Cópia/backup API | **Síncrona** (mantém API atual!) | Módulo **nativo** (build tools no Windows) | MIT | ❌ | Fácil | Forte candidato técnico (sem servidor) |
| 4 | SQLite nativo (node:sqlite) | ⚠️ 1 processo | ✅ | Simples | Cópia | Síncrona (Node ≥ 22 experimental) | Sem build nativo | Domínio público | ❌ | Fácil | Promissor, porém API experimental |
| 5 | **SQL Server 2022 Express** | ✅ multiprocesso real | ✅ ACID | Robustas | ✅ nativo | **Assíncrona** | Instalador; **limites** (10GB/db, 1GB RAM, 1 socket/4 cores) | Grátis, **pode produção** | ✅ | Bom | Bom se produção leve |
| 6 | **SQL Server 2022 Developer** | ✅ multiprocesso real | ✅ ACID | Robustas | ✅ nativo | **Assíncrona** | Instalador | Grátis, **PROIBIDO produção** | ✅ | Bom | **Preferência p/ NÃO produtivo confirmado** |
| 7 | SQL Server 2022 Standard | ✅ | ✅ | Robustas | ✅ | Assíncrona | Instalador | **Licença institucional** | ✅ | Bom | Só com licença + uso produtivo |
| 8 | Banco em servidor institucional | ✅ | ✅ | Robustas | ✅ (NTI) | Assíncrona | Sem instalação local | Licença institucional | ✅ | Depende | Depende de autorização NTI |

### Critérios adicionais
- **Auditabilidade / temporal:** só as opções SQL Server (5–8) oferecem *system-versioned temporal tables* nativas, úteis à camada curada e ao cadastro canônico (FT §2.6/§2.9). SQLite (1–4) exigiria modelar temporalidade no domínio.
- **Recursos da VM:** 32 GB RAM / 4 vCPU comportam `max server memory = 4096 MB`.
- **Compatibilidade com o TCC:** SQL Server 2022 alinha o experimento ao SGBD real do eTCM e à Fundamentação (§2.6/§2.9 citam temporal tables). Ponto a favor de 5/6.
- **Portabilidade:** opções SQLite (1–4) vencem; SQL Server acopla à plataforma.

## Decisão (atualizada 2026-07-24 após respostas do autor)

1. **Edição:** **SQL Server 2022 Express** (decisão do autor) — grátis e **legal em
   produção**, evitando o risco de licenciamento do Developer numa estação de uso
   possivelmente produtivo. Limites do Express (10 GB/banco, ~1,4 GB de buffer
   pool, 4 cores) são **folgados** para o volume do MVP. Instância local nomeada
   **`MVPCERTIDOES`**, banco `mvp_certidoes_lab`, host **`WKS-RAMON`** (alvo
   confirmado pelo autor).
2. **Autenticação: Windows integrada** (decisão do autor) — sem `sa`/Mixed Mode,
   sem senha em `.env`. **CORREcaO (2026-07-26):** a conta dedicada NAO existe — a aplicacao e o administrador sao a MESMA conta Windows, separadas apenas pelo nivel de elevacao (UAC). O texto original previa **identidade Windows dedicada de baixo
   privilégio** (não a sysadmin), via `msnodesqlv8` + **ODBC Driver 18** (a
   instalar). Alternativa registrada: login SQL `mvp_app`.
3. **Instalação:** autorizada pelo autor (tem admin), porém **executada por ele**
   (o processo do agente é não-elevado e a UAC está ativa; o instalador é
   machine-wide e exige elevação interativa). Comandos exatos em
   `docs/infra/SQL_SERVER_LOCAL_PLANO_INSTALACAO.md`. Nenhuma instalação foi
   simulada.
3. **Interino (P0-2, independe de SQL Server):** **sql.js + lock de escrita de
   processo** (opção 2) — impede escrita concorrente silenciosa entre CLI e
   servidor. Alternativa técnica a considerar quando houver janela: **better-sqlite3**
   (opção 3) mantém a API síncrona e elimina o export-arquivo-inteiro sem servidor.
4. **Preparação de software (feita nesta rodada, sem servidor):** guardas
   anti-`etcm`, variáveis de ambiente do provider (default `sqljs`), resolução de
   provider e testes — para o corte futuro ser incremental e seguro (Fase 8/9/11).

## Consequências

- **Positivas:** P0-2 endereçável já (lock interino); caminho claro e testado para
  SQL Server quando houver host; nenhuma dependência nova em produção agora
  (provider default continua `sqljs`); base para temporal tables/auditoria forte.
- **Negativas / custos:** o corte para SQL Server exige refatorar consumidores para
  **assíncrono** (não trivial); Developer não serve produção (reinstalar se o uso
  virar produtivo → Express/Standard); instância nova exige backup/rotina.

## Rollback
- Interino: remover o lock (variável de ambiente desliga) volta ao comportamento atual.
- SQL Server: `APP_PERSISTENCE_PROVIDER=sqljs` mantém o SQLite como fonte; o
  `data/app.sqlite` é preservado como rollback (nunca apagado após migração).

## Pendências para decisão institucional
- [x] ~~Classe do ambiente~~ — resolvida pela edição **Express** (gratuita e
      **legal em produção**), o que torna a classificação irrelevante para licença.
- [x] ~~Autorização administrativa~~ — concedida pelo autor; instalação executada
      com elevação aprovada por ele (UAC), **sem** desativar UAC, firewall ou EDR e
      **sem** alterar política de domínio.
- [x] ~~Collation-alvo~~ — `Latin1_General_CI_AI`, igual à do `etcm` (verificado).
- [ ] **Cumulative Update:** a instância está em **16.0.1000.6 (RTM)**. Aplicar o CU
      estável vigente exige download adicional e janela; **pendente**.
- [ ] **Backup automatizado:** os scripts existem (`backup-mvpcertidoes.ps1`), mas
      **não** foi criada tarefa agendada — depende de checagem de espaço e da
      política institucional de retenção/armazenamento.
- [ ] **Identidade dedicada da aplicação:** hoje app e administrador são a **mesma
      conta Windows** (`TCM\20386`), separadas apenas pelo **nível de elevação**.
      É suficiente para o laboratório, mas o ideal em produção é uma conta de
      serviço própria (ou login SQL dedicado, exigindo Mixed Mode e segredo).
- [ ] **`trustServerCertificate=true`** é exceção **local** (certificado autoassinado
      em `localhost`). Proibido como padrão fora desta máquina.
