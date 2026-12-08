# PRD-03 — Migração de dados sql.js → SQL Server

> Estado em **2026-09-23**: a **ferramenta** está pronta e foi provada em
> laboratório, inclusive com um snapshot da origem real. A **migração real**
> **não foi executada** e continua bloqueada pelos gates listados em
> [Pré-condições do corte](#pré-condições-do-corte-o-que-falta). Nenhum
> número deste documento vem de rodada anterior sem ter sido medido de novo.

Código: `src/server/db/appDb/migracaoDados/` · CLI:
`scripts/migrar-dados-sqljs-para-sqlserver.ts` · ensaio:
`scripts/dev/ensaio-migracao.ts` · esquema de controle: migration
`0009_migracao_de_dados`.

---

## 1. Matriz origem × destino

Origem = `data/app.sqlite` (sql.js), serviço de homologação em :8081.
Levantamento por `sqlite_master` (sem `sqlite_*`), snapshot
`sha256 f4002a2b…d4046b`, 2 224 128 bytes, `integrity_check = ok`,
`foreign_key_check` sem violações.

| # | Origem (sql.js) | Linhas | Categoria | Destino (SQL Server) |
|---|---|---:|---|---|
| 1 | `users` | 1 | MIGRADA | `app.users` |
| 2 | `rule_versions` | 1 | MIGRADA | `app.rule_versions` (IDENTITY reseed pela marca d'água **178**) |
| 3 | `audit_logs` | 420 | MIGRADA | `audit.audit_logs` |
| 4 | `incidents` | 0 | MIGRADA | `audit.incidents` |
| 5 | `query_history` | 42 | MIGRADA | `app.query_history` |
| 6 | `feedback` | 0 | MIGRADA | `app.feedback` |
| 7 | `suggestions` | 0 | MIGRADA | `app.suggestions` |
| 8 | `saneamento_runs` | 2 | MIGRADA | `dq.saneamento_runs` |
| 9 | `saneamento_metrics` | 26 | MIGRADA | `dq.saneamento_metrics` |
| 10 | `saneamento_evidencias` | 1 718 | MIGRADA | `dq.saneamento_evidencias` |
| 11 | `saneamento_revisao_manual` | 714 | MIGRADA (ver limitação §5) | `dq.saneamento_revisao_manual` |
| 12 | `saneamento_feedback_validacao` | 0 | MIGRADA | `dq.saneamento_feedback_validacao` |
| 13 | `saneamento_pj_canonica` | 800 | MIGRADA | `curated.saneamento_pj_canonica` |
| 14 | `saneamento_pj_alias` | 904 | MIGRADA | `curated.saneamento_pj_alias` |
| 15 | `sessions` | 0 (seq. 28) | **EXCLUÍDA** | — token não atravessa o corte; todos refazem login |
| — | `curadoria_provisionamento` | **não existe** na origem atual | **EXIGE REGRA** | análogo: `app.curadoria_principal` |
| — | `curadoria_provisionamento_idem` | **não existe** na origem atual | **EXIGE REGRA** | análogo: `app.provisionamento_idempotencia` |

As duas tabelas de provisionamento são criadas pelo esquema sql.js do **código
novo** (`src/server/db/migrations.ts`), não pelo serviço que roda em :8081
(commit `a4a27f7`). Guardam estado de retomada (`PENDENTE_SINCRONIZACAO`,
perfis a projetar, tentativas) e idempotência de atos administrativos. Não há
regra aprovada de conversão. **O migrador passou a classificar toda tabela da
origem**: tabela desconhecida, ou tabela "exige regra" **com linhas**, faz a
migração **recusar** (`MIGRACAO_ORIGEM_NAO_CLASSIFICADA`); vazia passa com aviso.
Antes desta rodada, uma tabela fora do plano era ignorada em silêncio.

Somente no destino (sem origem, não são "esquecidas"): `app.curadoria_casos`,
`app.user_perfis_curadoria`, `app.curadoria_principal`,
`app.provisionamento_idempotencia`, `app.execucao_deteccao`,
`audit.provisionamento_eventos`.

### `users`: as duas variantes de esquema

| Variante | Onde existe | Comportamento provado |
|---|---|---|
| **Sem** `ativo`/`deve_trocar_senha` | origem real (serviço `a4a27f7`) | destino aplica DEFAULT da 0008: `ativo=1`, `deve_trocar_senha=0`. Medido na carga de laboratório do snapshot real. O migrador **avisa** e pede confirmação |
| **Com** as colunas | bases criadas pelo código novo | valor da origem é **preservado**: conta revogada chega com `ativo=0`, `deve_trocar_senha=1` chega 1 (ensaio sintético, cenário 2) |

O DEFAULT **não** é assumido como correto: na variante antiga ele reproduz o
comportamento efetivo do serviço antigo (não havia revogação nem troca
obrigatória). **Decisão de negócio pendente:** se a única conta (admin) ainda
usa a senha inicial, marcar `deve_trocar_senha=1` após a carga.

---

## 2. Resultados desta rodada (2026-09-23)

| Verificação | Resultado |
|---|---|
| Testes do módulo `migracaoDados` | **83/83** (78 anteriores + trava de leitura + classificação) |
| Ensaio sintético contra SQL Server (`mvp_certidoes_ensaio`) | **37/37** |
| `appdb:migrate` em `mvp_certidoes_ensaio_vazio` (vazio → 0009) | 9/9 aplicadas |
| **Dry-run na origem real** (`data/app.sqlite` viva → `mvp_certidoes_ensaio_vazio`) | origem aprovada; 14 migradas + 1 excluída; 0 tabela desconhecida; **nada gravado** (0 execução, 0 checkpoint, 9 linhas, sem DDL — medido antes e depois) |
| **Carga de laboratório do snapshot real** (cópia fora do repositório → `mvp_certidoes_ensaio_vazio`) | **14/14 reconciliadas** por contagem e hash SHA-256 canônico por linha; 4 628 linhas |
| Verificação independente pós-carga | FKs 0 não confiáveis; IDENTITY = marca d'água em todas as tabelas migradas; hash de senha bcrypt preservado (formato e tamanho; igualdade pelo hash de linha); datas iguais às da origem (UTC, sem deslocamento) |
| Backup/restauração do destino carregado (`curadoria:recuperacao`) | **8/8** — backup `COPY_ONLY` 10,5 MB, restauração em cópia, cópia e `.bak` removidos |

**Isto não é a migração real.** O ensaio sintético prova o mecanismo; a carga
de laboratório prova que os dados reais de **um instante** convertem e
reconciliam. A migração real exige as pré-condições da seção 4.

Observações medidas:

- **Unicode**: a origem real tem **0** valores de texto não-ASCII. A
  preservação de acentos está provada apenas pelo ensaio sintético.
- **`app.sessions`** fica com IDENTITY 1, embora `sqlite_sequence` marque 28.
  Sem efeito: sessão é localizada por `token_hash`, nenhuma sessão atravessa o
  corte.
- **Sessões não migradas**: comportamento intencional.

### Separação de privilégio no dry-run

Não há conta dedicada (bloqueio **B-01**): a única identidade da instância é
`TCM\20386`, **sysadmin**. O dry-run roda em modo migrator porque a guarda de
runtime recusa sysadmin — e ela **continua recusando** (`appdb:status` e
`appdb:permissoes` foram rejeitados nesta rodada, como esperado).

Risco real encontrado: o pool entregue ao migrador é gravável, e "dry-run não
grava" era garantido só pelo caminho do código. Corrigido com `somenteLeitura()`:
todas as etapas de validação e o dry-run usam um provider que **recusa**
`run`/`runMany`/`runIdempotent`/`transaction` e só aceita um único `SELECT` sem
`INTO`. É defesa em profundidade; não substitui conta de leitura dedicada.

---

## 3. Comandos (sem segredos)

Autenticação Windows; nenhuma senha em linha de comando. O destino é sempre
**nomeado duas vezes** (variável e `--destino`) e o migrador recusa divergência.

```powershell
# Preparar um banco de ensaio vazio (identidade de migração, terminal elevado)
$env:APP_DB_DATABASE = 'mvp_certidoes_ensaio_vazio'
npm run appdb:migrate

# Prévia somente leitura contra a origem viva
npm run migracao:dados -- --origem data/app.sqlite --destino mvp_certidoes_ensaio_vazio --modo dry-run

# Carga de laboratório (exige origem sem lock: use um snapshot copiado)
npm run migracao:dados -- --origem <snapshot> --destino <banco_ensaio> --modo laboratorio --confirmo laboratorio

# Corte (NÃO executado): o operador digita o nome do banco por extenso
npm run migracao:dados -- --origem <snapshot-congelado> --destino <banco_corte> --modo corte --confirmo <banco_corte>

# Plano impresso
npm run migracao:plano
```

`etcm` é recusado como destino em qualquer modo.

### Esquema de ensaio

| Banco | Uso | Estado em 2026-09-23 |
|---|---|---|
| `mvp_certidoes_ensaio` | ensaio sintético (apagado entre cenários) | 0001–0009 |
| `mvp_certidoes_ensaio_vazio` | prévia e carga de laboratório do snapshot real | 0001–0009; **contém cópia dos dados reais** — derrubar após aceite do ensaio |
| `mvp_certidoes_lab` | alvo do `.env`; usado pelo gate `corte:dialeto` | 0001–0008 (**0009 não aplicada**) |

---

## 4. Pré-condições do corte (o que falta)

| Gate | Situação |
|---|---|
| Banco de destino do corte definido e autorizado | **não definido** |
| Conta dedicada de migrator e de runtime (B-01 / PRD-09) | **não existe** na instância |
| Janela aprovada e congelamento de escrita | **não aprovada** |
| Regra para `curadoria_provisionamento*` | pendente — hoje vazias/inexistentes, a recusa protege |
| `deve_trocar_senha` do admin | decisão pendente |
| Aceites CP / DBA / NTI | **nenhum registrado** |
| Piloto humano supervisionado sobre SQL Server | **não executado** |

### Procedimento previsto para a janela

1. Aviso aos usuários: todos refazem login.
2. **Congelar escrita**: parar o serviço :8081 (`scripts/windows/mvp-stop-homolog.ps1`).
   O lock `app.sqlite.writelock` deve desaparecer.
3. **Snapshot**: copiar `data/app.sqlite`, registrar `sha256`, guardar a cópia
   como backup da origem (fora do Git).
4. **Backup do destino** antes da carga (`BACKUP DATABASE … COPY_ONLY`).
5. `--modo dry-run` contra o snapshot → conferir classificação e avisos.
6. `--modo corte --confirmo <banco>` → **RESULTADO: RECONCILIADO** obrigatório.
7. Reconciliar o delta: o `sha256` da origem no livro (`app.migracao_dados_execucao`)
   tem de ser o do snapshot; qualquer escrita após o passo 2 invalida a janela.
8. Subir o novo serviço com `APP_PERSISTENCE_PROVIDER=sqlserver` **sob a conta
   de runtime dedicada** (a guarda recusa sysadmin — não há atalho).
9. Smoke das duas rotas e login.

### Rollback

- **Antes de aceitar escrita no destino**: parar o serviço novo, religar o
  anterior com `sqljs` sobre o arquivo congelado. Perda zero: nada foi escrito.
- **Depois de aceitar escrita no destino**: **não existe migração reversa**
  SQL Server → sql.js. Voltar significa **perder** o que foi gravado após o
  corte ou redigitá-lo. Por isso o go/no-go precisa de um **ponto de não retorno**
  explícito, decidido pelo dono do sistema (PRD-30), e o backup do destino
  do passo 4 precisa estar restaurável (ensaiado: `curadoria:recuperacao` 8/8).

---

## 5. Limitação: revisões manuais legadas

As **714** linhas de `saneamento_revisao_manual` chegam com `revisor`,
`revisado_em`, `aprovador` e `aprovado_em` **NULL** (medido: 0 linhas com
revisor ou aprovador). O sql.js nunca registrou quem revisou nem quem aprovou.
**Essas revisões não podem ser apresentadas como dupla revisão comprovada**: a
segregação revisor × aprovador da migration 0002 só vale para atos posteriores
ao corte. A migração não inventa nenhum dos dois.
