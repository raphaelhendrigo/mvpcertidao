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

---

# Rodada 2026-07-26 — segunda revisão independente

## 10. Estado reconstruído (validado, não relatado)

| Item | Verificado |
|---|---|
| Branch / HEAD | `feat/alinhamento-fundamentacao-tcc` / `4eaf348` ✅ |
| Working tree | limpo (`git diff` vazio) ✅ |
| Node / npm | **v24.14.1** / **11.11.0**; `npm ci` limpo (402 pacotes) ✅ |
| SQL Server | `16.0.1000.6` **RTM**, instância `MVPCERTIDOES`, `mvp_certidoes_lab` ✅ |
| Identidade SQL (não elevada) | `TCM86` · `sysadmin=0` · `db_owner=0` · membro de `mvp_runtime` ✅ |
| Migrations | 2/2 aplicadas ✅ |
| Permissões | **38/38** regras corretas ✅ |
| Provider ativo | `sqljs` ✅ |
| check / build / preflight / diagnostics | 415 testes / exit 0 / exit 0 / exit 0 ✅ |

## 11. Divergências encontradas nesta rodada

### D5. Dois servidores do projeto rodando em paralelo — escrita concorrente ATIVA
`npm run dev` (pids 8932/15560/15516/12820, desde **02/07**) **e** um
`dist/server/index.js` (pid 8096, desde **21/07**) estavam no ar ao mesmo tempo,
ambos com código **anterior** ao lock de escrita. Eram **dois escritores
simultâneos** de `data/app.sqlite` — o próprio P0-2 acontecendo em produção
local. Também travavam `esbuild.exe`, impedindo o `npm ci`. Encerrados com
autorização do autor; o hash do banco não mudou (estavam ociosos).

### D6. Lock órfão no repositório
`data/app.sqlite.writelock` existia apontando para o **pid 21296, morto**. Prova
de que o encerramento não liberava o lock.

### D7. `close()` podia deixar o lock preso
`closed = true` era marcado **antes** de persistir e o lock era liberado só no
caminho de sucesso: uma falha em `persist()` ou `db.close()` deixava o lock preso
**e** tornava a segunda chamada um no-op silencioso.

### D8. Falso corte de provider era possível
`APP_PERSISTENCE_PROVIDER=sqlserver` era **aceito** pelo startup, mas 9 módulos
seguiam usando `getLocalDb()`. O servidor anunciaria SQL Server gravando no
SQLite — alguém poderia apagar o SQLite acreditando que os dados migraram.

### D9. Erros 500 vazavam infraestrutura
`AppError.expose` era `true` por padrão, e havia a regra "se a mensagem contiver
'login', exponha". O SQL Server responde *"Login failed for user 'X'"* — a regra
vazava **o nome da conta** e o driver para o cliente HTTP.

### D10. CNPJ alfanumérico minúsculo não era redigido
A regra era *case-sensitive*: `ab.cde.f12/3456-78` ia **intacto** para o log.

### D11. Chaveiro só conhecia duas eras
Após uma **segunda** rotação, hashes da primeira era HMAC deixariam de ser
verificáveis e a comparação devolveria "não corresponde" **silenciosamente**.

### D12. A era do hash não era decidida em um só lugar
6 dos 7 pontos de chamada de `hashCnpj` **não** passavam `HASH_KEY_ID`. Numa
rotação, a rota pública gravaria `v2:…` e os demais continuariam no legado —
duas eras para a mesma entidade, e contagens por `cnpj_hash` em dobro.

### D13. `errors.ts` importando `logger` arrastou `config/env` para todo o grafo
Efeito observado: `process.env.SQLITE_PATH` definido no topo de um teste chegava
**depois** do parse do env, e o teste passaria a escrever no `data/app.sqlite`
**real**. Corrigido extraindo a redação para `utils/redact.ts` (sem dependências).

## 12. Aberto ao fim desta rodada

| Fase | Item | Situação |
|---|---|---|
| 3 | Migration `0003` (integridade do workflow de revisão) | **não feita** |
| 5 | `npm run appdb:compare` (equivalência rica SQLite × SQL Server) | **não feita** |
| 8 | `NO_ENTITY_MATCH_POLICY` (entidade não localizada ⇒ abstenção) | **não feita** |
| 9 | Lote A do corte assíncrono | **não feito** |
| 11 | CU/GDR (CU26 / 16.0.4265.3 a confirmar na fonte) | **não aplicado** |
| 12 | AF-03/AF-04/AF-05 | não iniciadas |
| — | Rotação efetiva de `SESSION_SECRET` / senha / `AUDIT_HASH_SALT` | mecanismo pronto; **exige confirmação do autor** |

---

# Rodada 2026-07-26 (tarde) — 3a revisao

## 13. Estado encontrado (validado)

| Item | Resultado |
|---|---|
| Branch / HEAD | `feat/alinhamento-fundamentacao-tcc` / **`3d7a7af`** ✅ |
| Working tree | limpo ✅ |
| Node / npm | **v24.14.1 / 11.11.0**; `npm ci` limpo ✅ |
| SQL Server | `16.0.1000.6` RTM, `MVPCERTIDOES`, `mvp_certidoes_lab` ✅ |
| Migrations / permissoes | 2/2 · **38/38** ✅ |
| check / build / preflight / diagnostics | 505 -> **525** testes / exit 0 / exit 0 / exit 0 ✅ |

## 14. Divergencia do relato

### D14. "Servidor atualmente parado" — **FALSO**

Havia **4 processos do projeto** no ar (`npm run dev` reiniciado as 05:53), com o
backend **PID 15696** detendo o **lock do SQLite** e a **porta 8081**. Ou seja,
havia **escritor ativo** no momento em que se pretendia mexer em SQLite, sessoes e
segredos. Encerrados com `npm run homolog:stop`, que atua apenas em PIDs deste
repositorio.

### D15. `ADMIN_INITIAL_PASSWORD` esta com valor PLACEHOLDER

Indica que a conta `admin` foi criada com senha conhecida — e esse valor esteve
nos **dois** pacotes compartilhados. **Risco aberto**: o autor optou por nao
trocar nesta rodada.

## 15. Dois defeitos no proprio codigo novo (encontrados por execucao)

1. **Classificador de processos contou 3 backends onde havia 1.** `concurrently`
   e o supervisor `tsx watch` carregam `src/server/index.ts` nos **proprios
   argumentos**. Corrigido pela ordem das regras.
2. **O guard "existe backend no ar" acusou o proprio script de rotacao.** Ele
   roda sob `tsx` e carrega `tsx/dist/loader.mjs`, como o backend de dev.
   Corrigido classificando tudo sob `scripts/` como ferramenta.

Ambos viraram teste de regressao. A licao: identificar processo por substring de
linha de comando exige considerar **quem mais carrega aquela substring** —
inclusive a ferramenta que esta fazendo a pergunta.

## 16. Entregue

| Fase | Situacao |
|---|---|
| 0 | Estado reconstruido e validado ✅ |
| 1 | `SESSION_SECRET` rotacionado; **23 sessoes invalidadas** (verificado por HTTP) ✅ |
| 2 | `homolog:status\|start\|stop` com identificacao segura de processos ✅ |
| 3 | **R-ENL** — entidade nao localizada ⇒ **ABSTER** ✅ |
| 7 | Classificacao do ambiente corrigida na documentacao ✅ |
| 8 | Pacote seguro gerado e verificado ✅ |
| 9 | CU consultado (**CU26 / `16.0.4265.3`**), **nao aplicado** por decisao ✅ |

## 17. Nao entregue nesta rodada

| Fase | Item | Situacao |
|---|---|---|
| 4 | migration `0003` (workflow de revisao) | **nao feita** |
| 5 | `npm run appdb:compare` | **nao feita** |
| 6 | Lote A do provider assincrono | **nao feito** |
| — | troca da senha administrativa | **nao feita** (decisao do autor); risco registrado |
