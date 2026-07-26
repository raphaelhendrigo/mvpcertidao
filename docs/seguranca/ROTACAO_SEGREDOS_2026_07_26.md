# Rotação de segredos — 2026-07-26

> **Este documento não contém nenhum valor de segredo.** Todas as referências são
> por **nome de variável** e por **estado** (preenchida / vazia / placeholder /
> ausente). Nenhum valor foi lido, impresso ou registrado em log durante a operação.

## 1. Autorização

Decisões formais do autor (2026-07-26):

| # | Autorização | Situação |
|---|---|---|
| 4 | Rotação de `SESSION_SECRET` | ✅ **executada** |
| 4 | Troca da senha do administrador | ⏳ **não executada** — decisão do autor nesta rodada |
| 5 | Invalidação de todas as sessões | ✅ **executada** (23 sessões) |
| 6 | `AUDIT_HASH_SALT`, `HASH_KEY_ID`, chaves de pseudonimização | 🚫 **NÃO autorizada** — intocadas |
| 7 | Credencial da base `etcm` | ✅ verificada: **`SQLSERVER_PASSWORD` está VAZIA** — não há credencial preenchida, logo não houve o que coordenar com DBA/NTI |

## 2. Estado das variáveis sensíveis — antes da rotação

Levantado por leitura do `.env` sem exibir conteúdo:

| Variável | Estado antes |
|---|---|
| `SESSION_SECRET` | PREENCHIDA (64 caracteres) |
| `ADMIN_INITIAL_PASSWORD` | **PLACEHOLDER** |
| `AUDIT_HASH_SALT` | PREENCHIDA (32 caracteres) |
| `SQLSERVER_PASSWORD` | **VAZIA** |
| `APP_DB_PASSWORD` | AUSENTE do `.env` (autenticação Windows — sem senha) |
| `HASH_KEYS_JSON` | AUSENTE (nenhuma era anterior carregada) |
| `HASH_KEY_ID` | AUSENTE (default `1` = era legada ativa) |

## 3. Pré-condições verificadas antes de tocar em qualquer coisa

1. **Nenhum escritor ativo.** Havia 4 processos do projeto no ar (`npm run dev`
   reiniciado às 05:53), sendo **um** backend (PID 15696) que detinha o lock do
   SQLite e a porta 8081. Todos encerrados com `npm run homolog:stop -- --tudo`,
   que atua **somente** em PIDs deste repositório.
2. **Lock liberado** e porta 8081 livre, confirmados por `npm run homolog:status`.
3. **Backup do SQLite** com SHA-256 registrado (ver §4).
4. O próprio script **recusa executar** se detectar backend no ar — porque um
   backend com o banco em memória reescreveria o arquivo e **ressuscitaria as
   sessões apagadas**.

## 4. Artefatos de rollback (fora do Git)

| Artefato | Caminho | SHA-256 |
|---|---|---|
| SQLite antes da rotação | `data/backup/pre-rotacao-20260726-074949.sqlite` | `5C47D573618DE044F348B9E2AAB13C18EA51707B095103185D64ECF3F1D141DF` |
| SQLite (backup do próprio script) | `data/backup/pre-rotacao-sessao-2026-07-26T10-59-59-072Z.sqlite` | `5c47d573618de044f348b9e2aab13c18ea51707b095103185d64ecf3f1d141df` |
| `.env` anterior (**contém o segredo ANTIGO**) | `.env.bak-2026-07-26T10-59-59-072Z` | — |

`.gitignore` passou a cobrir `.env.bak-*` **antes** de o arquivo ser criado —
sem isso, o backup do `.env` com o segredo antigo entraria no versionamento.

## 5. O que foi executado

`npm run session:rotate -- --confirmar` (`scripts/rotate-session-secret.ts`), na
ordem em que a ordem importa:

1. verificou que **nenhum backend** estava no ar;
2. contou o estado: **23 sessões ativas**, 1 usuário;
3. fez backup do SQLite e do `.env`;
4. **apagou as sessões primeiro** — para que nenhum cookie assinado com a chave
   antiga continuasse válido nem por um instante;
5. gravou o **`SESSION_SECRET` novo** (48 bytes aleatórios de
   `crypto.randomBytes`, codificados em base64url) apenas no `.env`;
6. registrou o ato em `audit_logs` — **sem** qualquer valor de segredo.

### Verificação pós-rotação

| Verificação | Resultado |
|---|---|
| `SESSION_SECRET` mudou | ✅ sim (comparação de linha entre `.env` e `.env.bak-*`) |
| Comprimento do novo segredo | 64 caracteres base64url (48 bytes de entropia) |
| Ainda é placeholder? | ✅ não |
| `AUDIT_HASH_SALT` intacto | ✅ sim — linha idêntica à do backup |
| Sessões restantes | **0** (o script aborta se sobrar alguma) |
| Valor impresso em terminal/log | ❌ nunca |
| `.env` e `.env.bak-*` versionados | ❌ ambos ignorados pelo Git |

### Sessões no SQL Server

O banco shadow (`app.sessions`, 22 linhas copiadas na migração) **não foi
limpo nesta rodada** e não precisa ser para efeito de segurança: o provider ativo
é `sqljs`, o servidor não lê sessões do SQL Server, e o corte para SQL Server
está bloqueado por desenho. A limpeza está prevista como pré-condição do corte
(ADR-021 §6) e registrada como pendência.

## 6. Senha administrativa — NÃO trocada (decisão do autor)

O autor optou por não trocar nesta rodada.

**Risco em aberto, registrado explicitamente:** `ADMIN_INITIAL_PASSWORD` está com
o valor **placeholder**, o que indica que a conta `admin` foi criada com uma senha
conhecida e fraca — e esse mesmo valor esteve nos dois pacotes compartilhados.

Quando decidir trocar, o comando é:

```powershell
npm run admin:senha -- --usuario admin --encerrar-sessoes
```

A senha é lida por **prompt oculto**, nunca aparece em `argv`, log ou terminal.
Trocar `ADMIN_INITIAL_PASSWORD` no `.env` **não** altera o usuário já existente:
a senha efetiva é o hash gravado em `users.password_hash`.

## 7. O que NÃO foi tocado

- `AUDIT_HASH_SALT` — rotação **não autorizada** nesta rodada. Trocá-la sem
  reprocessamento separaria universos de dados: hashes antigos não podem ser
  recalculados porque o CNPJ original não é armazenado (ADR-021 §3).
- `HASH_KEY_ID` / `HASH_KEYS_JSON` — era legada segue ativa.
- `SQLSERVER_PASSWORD` — vazia; nada a alterar. Se algum dia for preenchida,
  qualquer alteração exige coordenação com DBA/NTI, nunca automação.
- Base `etcm` — nenhuma escrita, nenhum DDL, nenhum DML.

## 8. Rollback

1. Pare o backend: `npm run homolog:stop`.
2. Restaure o `.env`: copie `.env.bak-2026-07-26T10-59-59-072Z` sobre `.env`.
3. Restaure o SQLite, se quiser as sessões de volta: copie
   `data/backup/pre-rotacao-sessao-2026-07-26T10-59-59-072Z.sqlite` sobre
   `data/app.sqlite`.
4. Suba de novo: `npm run homolog:start`.

O rollback **restaura o segredo exposto** — só faz sentido para diagnóstico,
nunca como estado final.
