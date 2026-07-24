# Runbook — persistência do MVP (sql.js ↔ SQL Server local)

- **Status:** referência operacional. O provider padrão hoje é **`sqljs`**.

## 1. Estado atual (sem SQL Server)
- Persistência em `data/app.sqlite` (sql.js). **Regra de ouro:** não rodar o
  **servidor** e a **CLI de saneamento** escrevendo ao mesmo tempo (P0-2). Ver
  [[sqlite-escritor-unico]]. Mitigação interina: lock de escrita (ADR-020 §interino).
- `APP_PERSISTENCE_PROVIDER=sqljs` (default). Modo mock/demo inalterado.
- Mitigação interina de lock (AF-13b) **planejada**, ainda não implementada.

## 2. Verificações de saúde
```
GET /health           -> app + demoMode
GET /health/local-db  -> SQLite ok
GET /health/db        -> etcm (somente leitura)
npm run preflight     -> valida etcm somente leitura (login SELECT/VIEW DEFINITION)
npm run diagnostics   -> diagnóstico de conexão/ambiente
```

## 3. Corte para SQL Server (quando o host existir) — modo shadow (Fase 11)
1. SQLite permanece **fonte principal**.
2. Aplicar migration inicial no SQL Server (`mvp_certidoes_lab`).
3. Leitura comparativa (shadow read) — comparar resultados chave.
4. Ativar SQL Server **em ambiente de teste** via flag `APP_PERSISTENCE_PROVIDER=sqlserver`.
5. Testes de concorrência + rollback.
6. **Só então** trocar o provider padrão do host. **Sem dual-write permanente.**

## 4. Troca de provider (feature flag)
- `APP_PERSISTENCE_PROVIDER=sqljs|sqlserver` (default `sqljs`).
- Guardas de startup recusam iniciar se o provider for `sqlserver` mas o banco da
  app for `etcm` ou a conexão coincidir com a do `etcm` (ver `etcmGuard.ts`).

## 5. Incidentes comuns
| Sintoma | Ação |
|---|---|
| Escrita perdida no SQLite | Verificar se CLI + servidor rodaram juntos; aplicar lock interino |
| App não sobe em produção | Segredos placeholder? (guarda AF-01). Definir segredos reais |
| SQL Server inacessível | `preflight`/`diagnostics`; **não** cair para `etcm`; manter `sqljs` |
| Suspeita de escrita em `etcm` | **Impossível pela app** (guarda read-only + credencial separada); auditar |

## 6. Rotinas
- Backup antes de migrations (ver BACKUP_RESTORE).
- `npm run check` + `npm run build` antes de qualquer corte.
- Nunca alterar controles de segurança do domínio (firewall/EDR).
