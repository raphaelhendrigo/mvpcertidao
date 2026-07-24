# Rollback — persistência SQL Server local

- **Status:** referência. Objetivo: qualquer passo do corte é **reversível** sem
  perder dados e sem indisponibilidade desnecessária.

## 1. Princípios
- `data/app.sqlite` (SQLite) é **preservado** e **nunca apagado** após a migração —
  serve de rollback protegido (fora do Git). Verificar hash antes/depois.
- Provider é feature flag: reverter é trocar `APP_PERSISTENCE_PROVIDER` de volta
  para `sqljs` e reiniciar. Nenhuma migração destrutiva no SQLite.

## 2. Rollback do provider (SQL Server → sql.js)
1. `APP_PERSISTENCE_PROVIDER=sqljs` no `.env`.
2. Reiniciar a app; `GET /health/local-db` deve responder ok.
3. Confirmar que o `data/app.sqlite` preservado está íntegro (contagem por tabela).

## 3. Rollback da instalação (remover SQL Server)
1. Parar serviços `MSSQL$MVPCERTIDOES` (identidade admin).
2. Desinstalar a instância `MVPCERTIDOES` via "Add/Remove" ou `setup.exe /ACTION=Uninstall`.
3. Remover diretórios de dados/backup **após** confirmar que não há dado necessário.
4. Registrar no diário técnico.

## 4. Rollback da mitigação interina (lock do sql.js) — **planejado (AF-13b)**
- A mitigação interina de escrita do sql.js (lock de processo) **ainda não foi
  implementada** nesta rodada; quando for, será **opt-in** por variável de
  ambiente e desligá-la restaurará o comportamento anterior. Mitigação atual é
  operacional: não rodar servidor + CLI escrevendo ao mesmo tempo.

## 5. Rollback do checkpoint Git (se necessário)
- Commits desta frente são **locais** (sem push). Reverter um commit local:
  `git revert <hash>` (preferível) ou, se ainda não compartilhado e desejado,
  `git reset --soft HEAD~1` para reabrir as mudanças no stage. **Nunca** `reset --hard`.

## 6. Condições em que NÃO se deve fazer rollback automático
- Se houver dúvida sobre integridade, **preservar** o estado atual e escalar ao
  autor antes de qualquer remoção. Nunca apagar backups/SQLite sem confirmação.
