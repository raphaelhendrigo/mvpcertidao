# Release em 10.20.1.214:8081 — decisão de 2026-09-23

> **Decisão: NÃO substituir o serviço existente.** Os gates críticos de corte
> institucional não estão satisfeitos (seção 3). O pacote está pronto para
> revisão na branch `feat/saneamento-assistido-curadoria`; a publicação no
> servidor espera os aceites abaixo.

## 1. Serviço existente (medido, não alterado)

| Item | Valor |
|---|---|
| Processo | `node dist/server/index.js`, PID 21180, iniciado em 2026-09-15 12:37 (−03) |
| Commit em execução | `a4a27f7` (2026-07-27), segundo `data/homolog.pid.json` — 44 commits atrás do HEAD |
| Persistência | `APP_PERSISTENCE_PROVIDER=sqljs`, arquivo `data/app.sqlite` com lock de escrita ativo |
| Ambiente declarado | `homologacao-interna`; `/health` responde `"environment":"development"` |
| Scripts | `scripts/windows/mvp-start-homolog.ps1`, `mvp-stop-homolog.ps1`, `mvp-status.ps1` |

**Risco de reinício encontrado:** `dist/` deste checkout foi recompilado em
2026-09-19 08:40 por uma sessão anterior, **depois** de o processo subir. O
código em memória é `a4a27f7`; o código em disco não é. Um reinício do
serviço (queda, reboot, `mvp-start-homolog`) sobe **outro código** sem que
ninguém tenha decidido o deploy. Recomendação: antes de qualquer reinício,
recompilar `dist/` a partir de `a4a27f7` ou tratar o reinício como deploy,
com os gates abaixo. Nesta rodada o build foi feito em diretório temporário,
fora de `dist/`.

## 2. Smoke das duas rotas (2026-09-23, somente GET)

| URL | Resposta |
|---|---|
| `http://10.20.1.214:8081/` | 200 `text/html` (SPA) |
| `http://10.20.1.214:8081/emissao-certidoes` | 200 `text/html` (SPA) |
| `http://10.20.1.214:8081/health` | 200 `{"ok":true,…,"environment":"development","demoMode":false}` |

As rotas respondem com o serviço **antigo**. Smoke do pacote novo nessas URLs:
**não executado** (sem deploy).

## 3. Gates do corte institucional

| Gate | Situação |
|---|---|
| Classificação formal do servidor 10.20.1.214 (homologação × produção) | **não comprovada** |
| Procedimento de mudança aprovado | **ausente** |
| Migração real reconciliada (PRD-03) | **não executada** — só laboratório, ver [`PRD03_MIGRACAO_DE_DADOS.md`](PRD03_MIGRACAO_DE_DADOS.md) |
| Runtime dedicado com menor privilégio (PRD-09 / B-01) | **não existe** conta; a guarda recusa sysadmin |
| Piloto humano supervisionado | **não executado** sobre SQL Server |
| Aceites CP / DBA / NTI | **nenhum registrado** |
| Backup/rollback ensaiados | destino: ensaiado (8/8); origem `data/app.sqlite`: sem ensaio de restauração; **sem migração reversa** |
| Smoke pós-deploy | não aplicável sem deploy |

A curadoria **não está ligada à certidão oficial**: nada nesta release altera
`pjCertidaoService.ts` nem a emissão. Não se infere essa ligação.

## 4. Verificações do pacote (HEAD da branch, 2026-09-23)

| Verificação | Estado |
|---|---|
| `npm run check` (4 typechecks + vitest) | **APROVADO** — 81 arquivos, 1 342 testes |
| `check:scripts` | **APROVADO** (parte do `check`) |
| Build | **APROVADO** — em diretório temporário |
| `lint:bom` / `lint:ps1` | **APROVADO** (424 / 7 arquivos) |
| `corte:dialeto` | **APROVADO** 32/32 (em `mvp_certidoes_lab`) |
| `appdb:trajetorias` (0001→0009) | **APROVADO** 6/6, 355 colunas |
| `migracao:ensaio` | **APROVADO** 37/37 |
| `curadoria:recuperacao` | **APROVADO** 8/8 |
| `appdb:permissoes` | **BLOQUEADO** — recusa sysadmin, não há conta de runtime |
| `curadoria:piloto`, `curadoria:reinicio` | **BLOQUEADO** — exigem instância :8099 sob runtime não privilegiado |
| `npm audit` | 0 alta/crítica; **2 moderadas** (`exceljs` → `uuid`); correção sugerida é downgrade quebrador, não aplicada |

## 5. Classificação honesta

**Laboratório / piloto sintético.** A ferramenta de migração e o esquema estão
provados em laboratório, inclusive com dados reais de um instante. Não há
piloto supervisionado nem produção.
