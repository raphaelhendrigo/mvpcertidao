# Runbook — persistência do MVP (sql.js ↔ SQL Server local)

- **Estado em 2026-07-25:** instância `MVPCERTIDOES` **instalada e provisionada**;
  dados do sql.js **migrados e validados**. O provider padrão continua **`sqljs`**
  — o corte é **shadow** (ver §4).

## 1. Regra de ouro da elevação

| Operação | Terminal |
|---|---|
| Rodar a aplicação, `npm run dev`, `preflight`, `diagnostics`, `appdb:status`, `appdb:shadow` (dry-run) | **normal** |
| `appdb:migrate`, `appdb:shadow -- --apply`, backup/restore, mudar configuração da instância | **Administrador** |

Se rodar uma operação administrativa em terminal normal, o erro é explícito:
`APP_DB_NOT_MIGRATOR — ... esta conectado com a identidade da APLICACAO`. Isso é
o desenho funcionando, não um defeito.

## 2. Comandos do dia a dia

```powershell
npm run appdb:status     # migrations aplicadas/pendentes (não altera nada)
npm run preflight        # etcm somente leitura + banco do MVP gravável e isolado
npm run diagnostics      # ambiente, drivers, rede, e as DUAS conexões separadas
npm run check            # tsc servidor + tsc cliente + vitest
```

Saúde por HTTP:
```
GET /health           -> app + demoMode
GET /health/local-db  -> SQLite ok
GET /health/db        -> etcm (somente leitura)
```

## 3. Concorrência no sql.js (P0-2) — resolvida por lock

O `sql.js` exporta o **arquivo inteiro** a cada escrita; dois processos escrevendo
no mesmo `data/app.sqlite` se sobrescreviam **silenciosamente**. Agora o primeiro
escritor adquire `data/app.sqlite.writelock` e o segundo **falha visivelmente**.

Reproduzir (dois terminais):
```powershell
npx tsx scripts/dev/concorrencia-sqlite.ts ./data/teste.sqlite servidor 8000
npx tsx scripts/dev/concorrencia-sqlite.ts ./data/teste.sqlite cli:saneamento 0
```
O segundo termina com **exit 42** e a mensagem indicando pid, host, horário e
rótulo de quem detém o lock.

**Lock órfão** (processo morto): é detectado e reaproveitado automaticamente na
mesma máquina. Se precisar liberar à mão, apague `<arquivo>.writelock` — **só**
depois de confirmar que nenhum processo escreve nele.

Desligar (apenas para diagnóstico): `APP_SQLITE_WRITE_LOCK=false`.

## 4. Corte para SQL Server — modo shadow (Fase 11)

Estado de cada passo:

1. ✅ SQLite permanece **fonte principal** (`APP_PERSISTENCE_PROVIDER=sqljs`).
2. ✅ Migration inicial aplicada (`npm run appdb:migrate`, elevado).
3. ✅ Dados copiados e validados por contagem (`npm run appdb:shadow -- --apply`, elevado).
4. ⬜ Leitura comparativa sistemática (shadow read) entre os dois providers.
5. ⬜ Ativar `APP_PERSISTENCE_PROVIDER=sqlserver` **em teste**.
6. ⬜ Testes de concorrência e rollback com o provider ativo.
7. ⬜ Só então trocar o provider padrão. **Sem dual-write permanente.**

> **Por que o corte não é imediato:** `sql.js` é **síncrono** e o SQL Server é
> **assíncrono**. Os ~15 arquivos consumidores usam `db.get()/all()/run()` de
> forma síncrona; trocar o provider exige convertê-los para `await`. É refatoração
> real, não flag. Por isso o passo 5 ainda não foi dado.

## 5. Incidentes comuns

| Sintoma | Ação |
|---|---|
| `APP_SQLITE_WRITE_LOCK_HELD` | Outro processo escreve no SQLite. Encerre-o; a mensagem diz o pid e o rótulo |
| `APP_DB_NOT_MIGRATOR` | Operação administrativa em terminal normal. Reabra como Administrador |
| `APP_DB_TARGET_IS_ETCM` | Configuração aponta o banco gravável para `etcm`. **Não contornar**: corrigir `APP_DB_DATABASE` |
| `APP_DB_UNEXPECTED_DATABASE`/`_INSTANCE` | Conectou no lugar errado. Conferir `APP_DB_*` |
| Migration "MODIFICADA" | Alguém editou uma migration já aplicada. Reverter a edição e criar `0002_...` |
| Instância inacessível | `Get-Service 'MSSQL$MVPCERTIDOES'`; porta 14333 em LISTEN; **não** cair para `etcm`; manter `sqljs` |
| Suspeita de escrita em `etcm` | **Impossível pela app**: guarda `assertReadOnly` + pool separado + login sem escrita. Auditar mesmo assim |

## 6. Rotinas

- **Backup antes de qualquer migration** (ver `SQL_SERVER_LOCAL_BACKUP_RESTORE.md`).
- `npm run check` + `npm run build` verdes antes de qualquer corte.
- Nunca alterar controles de segurança do domínio (firewall/EDR/UAC).
- Nunca apagar `data/app.sqlite` nem `data/backup/` — é o rollback.
