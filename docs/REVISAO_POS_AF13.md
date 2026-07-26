# Revisão pós-AF-13 — validação independente do estado relatado

- **Data:** 2026-07-25 · **Branch:** `feat/alinhamento-fundamentacao-tcc` · **Commit:** `4669bfa`
- **Método:** não se confiou no relato. Cada afirmação foi verificada contra Git,
  código, instância SQL Server, permissões efetivas e arquivos em disco.
- **Nenhuma escrita em `etcm`** durante a revisão: apenas leituras de metadados.

## 1. Confirmado

| Afirmação relatada | Verificação | Resultado |
|---|---|---|
| Branch `feat/alinhamento-fundamentacao-tcc` | `git rev-parse --abbrev-ref HEAD` | ✅ |
| Commit local `4669bfa` | `git log --oneline -15` | ✅ (HEAD) |
| Nenhum push | `git branch -vv` sem upstream | ✅ |
| SQL Server 2022 Express `16.0.1000.6` | `SERVERPROPERTY('ProductVersion'/'Edition')` | ✅ |
| Instância `MVPCERTIDOES`, `localhost,14333` | `SERVERPROPERTY('InstanceName')` + conexão | ✅ |
| Banco `mvp_certidoes_lab` + 5 schemas | `sys.tables`/`sys.schemas` | ✅ (16 tabelas) |
| Autenticação Windows, `sa` desabilitado | `IsIntegratedSecurityOnly = 1` | ✅ |
| Runtime **não** é `sysadmin` nem `db_owner` | `IS_SRVROLEMEMBER`/`IS_MEMBER` em processo não elevado | ✅ (`0`/`0`) |
| 4.575 linhas migradas | soma de `sys.partitions` nas 15 tabelas de destino | ✅ (exatamente 4.575) |
| `APP_PERSISTENCE_PROVIDER=sqljs` | `.env` + `diagnostics` | ✅ |
| 333 testes verdes | `npm run check` | ✅ 30 arquivos / 333 testes |
| Build verde | `npm run build` | ✅ exit 0 |
| `preflight` / `diagnostics` verdes | execução | ✅ exit 0 / exit 0 |
| Migrations 1/1 aplicadas | `npm run appdb:status` | ✅ |
| Lock do SQLite ativo | `APP_SQLITE_WRITE_LOCK=true` + aviso do preflight | ✅ |

## 2. Divergente — o relato anterior estava ERRADO em um ponto material

### D1. "O SQLite não foi alterado pela migração" — **FALSO**

O `data/app.sqlite` **foi reescrito**. Evidência:

| Momento | SHA-256 |
|---|---|
| No instante da migração (3 backups em `data/backup/`) | `49a7cab5…11df2` |
| Arquivo atual | `519f02d1…985d21` |

**Causa raiz confirmada no código:** `LocalSqlite.close()` chama `persist()`
incondicionalmente. O script de migração abre a origem com `writeLock:false`
(intenção de "somente leitura") e chama `origem.close()` no `finally` — o que
**reescreve o arquivo de origem**. Com `writeLock:false` nem o lock é adquirido,
ou seja, a reescrita acontece **sem proteção de concorrência**.

**Reprodução controlada** (após a revisão, com o arquivo já em forma canônica):

```
mtime antes : 07:55:38.817
npm run appdb:shadow          (dry-run, "somente leitura")
mtime depois: 08:11:13.465    -> houve escrita
```

Os **bytes** hoje não mudam mais a cada execução porque a primeira reescrita já
converteu o arquivo para a serialização canônica do `sql.js`; o **mtime** muda
sempre, provando a escrita. O dano potencial não é a mudança de bytes: é que uma
falha no meio de um `writeFileSync` sobre o arquivo principal **destruiria o
banco**, e este é justamente o artefato designado como *rollback*.

> **Correção de registro:** a afirmação "o SQLite não foi alterado" feita ao final
> da rodada anterior não se sustenta. Os dados lógicos permanecem íntegros (nenhuma
> mutação foi executada; os 3 backups pré-migração estão preservados e conferem
> entre si), mas o arquivo foi reescrito. Corrigido na Fase 3 desta rodada.

### D2. Permissões de runtime mais amplas do que o documentado

`SQL_SERVER_LOCAL_CONFIGURACAO.md` descrevia "menor privilégio" com base em
`GRANT ... ON SCHEMA::`. Grant por **schema** alcança **todas** as tabelas do
schema, inclusive as administrativas. Permissões efetivas medidas com o processo
**não elevado** (`HAS_PERMS_BY_NAME`):

| Objeto | Permissão | Efetivo | Deveria ser |
|---|---|---|---|
| `audit.schema_migrations` | INSERT | **1** ❌ | 0 |
| `audit.schema_migrations` | UPDATE/DELETE | 0 ✅ | 0 |
| `audit.audit_logs` | UPDATE | 0 ✅ | 0 |
| `dq.saneamento_runs` | DELETE | **1** ❌ | 0 |
| `curated.saneamento_pj_canonica` | DELETE | **1** ❌ | 0 |
| `app.rule_versions` | UPDATE | **1** ❌ | 0 |
| `app.rule_versions` | DELETE | **1** ❌ | 0 |

Ou seja: a aplicação pode **forjar histórico de migration** e **apagar** dados
curados e de qualidade. Endereçado na Fase 6 (migration `0002`, sem editar a `0001`).

### D3. Retry aplicado a escritas não idempotentes

`SqlServerPersistenceProvider.executar()` aplica a mesma política de retry a
`get`/`all` **e** a `run`. Um `INSERT` que falhe de forma **ambígua** (timeout de
rede após o servidor ter confirmado) seria **reexecutado**, duplicando a linha.
Endereçado na Fase 4.

### D4. Validação da migração apenas por contagem

A validação compara número de linhas. Não detecta truncamento de texto, perda de
precisão de data, booleano invertido, FK órfã nem valor convertido em `NULL` por
`convertValue`. Endereçado na Fase 9.

## 3. Divergências menores / registro

- **"Seis arquivos modificados apenas por EOL" (Fase 11 do enunciado):** não se
  aplica a este repositório. `git status --porcelain` mostra **apenas** o
  `Fundamentação Teórica(3).pdf` não rastreado; `git diff` está **vazio**. Nada a
  restaurar. Mantida a criação do `.gitattributes` como medida preventiva.
- **`regimento-tcmsp.pdf`** está **rastreado** no Git (documento normativo público
  do TCM-SP) e **deve continuar**. Só o `Fundamentação Teórica*.pdf` será ignorado.
- **`audit.incidents` tem 1 linha** — registro do teste de permissão da rodada
  anterior (`'teste de permissao'`), não migrado do SQLite. Não é dado sensível;
  fica como traço do teste.

## 4. Não reproduzido / fora do alcance desta revisão

- **Conteúdo do ZIP compartilhado:** o pacote não está neste diretório. A análise
  de exposição baseia-se na descrição do autor (Fase 1), não em inspeção do ZIP.
- **Valores de segredos:** deliberadamente **não lidos e não impressos**. A
  classificação de exposição é por **nome de variável**, nunca por valor.
- **Aplicabilidade do CU:** exige consulta à página oficial da Microsoft no momento
  da execução e verificação de política do NTI (Fase 7).

## 5. Situação de segurança web (baseline medido)

| Item | Estado atual | Fase |
|---|---|---|
| CSP | **desabilitada** (`contentSecurityPolicy: false`, `app.ts:59`) | 10 |
| `trustProxy` | default **`true`** via `SECURITY_TRUST_PROXY` | 10 |
| Rate limit | **global único**, sem limite específico de login/rota pública | 10 |
| CSRF | dependente de SameSite | 10 |
| Redação de CNPJ alfanumérico em logs | a verificar | 10 |

## 6. Arquivos sensíveis presentes no diretório (nomes, sem conteúdo)

`.env`, `data/app.sqlite`, `data/backup/` (3 backups), `logs/`, `node_modules/`,
`dist/`, `Fundamentação Teórica(3).pdf`. Todos **ignorados pelo Git** — a exposição
relatada foi por **empacotamento**, não por versionamento (ver
`docs/seguranca/INCIDENTE_EMPACOTAMENTO_2026_07_25.md`).

## 7. Correções aplicadas nesta rodada (todas verificadas)

| # | Divergência | Correção | Evidência |
|---|---|---|---|
| D1 | `close()` reescrevia o SQLite em leitura | `readOnly` + `dirty` + persistência **atômica** (tmp → fsync → rename) | 12 testes; `appdb:shadow` não altera mais hash nem mtime do `data/app.sqlite` |
| D2 | Privilégio acima do documentado | Migration **`0002`**: papéis, GRANT por tabela, `DENY` em objetos críticos, segregação revisor×aprovador por *stored procedure* | `npm run appdb:permissoes`: **25/38 → 38/38** |
| D3 | Retry repetia escrita | `executeRead` (com retry) × `executeWrite` (sem) × `runIdempotent` (com prova) × transação (retry da unidade) | 20 testes, incluindo timeout ambíguo em `INSERT` |
| D4 | Validação só por contagem | **Parcial** — ver §8 | comparação completa feita no **restore** (constraints, nulos, órfãos, amostra) |
| — | Rate limit por usuário não existia | resolução da sessão movida para `onRequest` antes do limitador | teste de `rateLimitKey` |
| — | CNPJ alfanumérico não redigido | padrão adicional em `redactSensitiveDocuments` | teste com `AB.CDE.F12/3456-78` |
| — | `429` do rate limit virava `500` | handler passa a respeitar `statusCode` do framework | — |
| — | `upgrade-insecure-requests` quebraria a UI em HTTP | diretiva desligada explicitamente | header conferido no servidor real |
| — | `.ps1` com não-ASCII quebrava no PowerShell 5.1 | normalização para ASCII + verificador | 4 scripts, 0 erros de sintaxe |

## 8. O que permanece aberto

| Item | Situação | Onde está registrado |
|---|---|---|
| **Equivalência da migração além de contagem** | **NÃO implementada.** O `--apply` valida linhas acrescentadas por tabela; falta o relatório com nulos por coluna, distintos, min/max de datas, checksum por blocos, órfãos e conversões que viraram `NULL`. A mesma comparação **foi** feita no ciclo de restore, mas entre SQL Server e SQL Server — não entre SQLite e SQL Server | Fase 9 |
| **CU/GDR do SQL Server** | Bloqueio documentado (janela + NTI) | `SQL_SERVER_PATCH_HISTORY.md` |
| **Rotação de segredos** | Mecanismo pronto; execução exige decisão do autor | `ADR-021`, `INCIDENTE_...` |
| **Sessões no corte** | Estratégia definida (não migrar; invalidar) mas **não executada** — depende do corte | `ADR-021 §6` |
| **Corte para SQL Server** | Bloqueado pela impedância síncrono×assíncrono; plano em lotes A–E | `PLANO_...`, Fase 12 |
| **AF-03/AF-04/AF-05 e modelo formal persistido** | Não iniciados | Fase 13 |

## 9. Conclusão

O estado de **infraestrutura** relatado é verdadeiro e reprodutível. As
divergências são de **código e de permissão**, todas na direção "menos seguro do
que o documentado": escrita indevida no artefato de rollback (D1), privilégio
maior que o declarado (D2), retry inseguro (D3) e validação fraca (D4). Nenhuma
delas afeta a base `etcm`, que permanece intocada.
