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

## 4. Rollback da mitigação de concorrência (lock do sql.js) — **implementada (AF-13b)**
- O lock de escrita entre processos está **ligado por padrão**
  (`APP_SQLITE_WRITE_LOCK=true`). Para voltar exatamente ao comportamento
  anterior: `APP_SQLITE_WRITE_LOCK=false` — sem migração, sem alteração de dados.
- ⚠️ Desligar **restaura o risco P0-2** (sobrescrita silenciosa entre servidor e
  CLI). Só faça isso para diagnóstico pontual, com um único escritor ativo.
- Arquivo de lock: `<caminho-do-sqlite>.writelock`. Apagá-lo à mão só é seguro
  quando nenhum processo estiver escrevendo.

## 4b. Rollback da migração de dados (SQL Server → estado anterior)
- O `data/app.sqlite` **não foi alterado** pela migração: a cópia é somente
  leitura na origem. Backups datados ficam em `data/backup/` (fora do Git), com
  SHA-256 registrado na saída do comando.
- Para descartar os dados copiados e recomeçar, com identidade **elevada**:
  `DELETE` nas tabelas de destino ou `DROP DATABASE [mvp_certidoes_lab]` seguido
  de `appdb-provision.sql` + `npm run appdb:migrate`. O SQLite continua íntegro.
- O script de cópia **pula** tabelas que já contêm dados, evitando duplicidade em
  reexecuções acidentais.

## 4c. Rollback do endurecimento de privilégios
- Para devolver `sysadmin` à conta (em terminal **elevado**):
  `ALTER SERVER ROLE sysadmin ADD MEMBER [TCM\20386];`
- O próprio `harden-mvpcertidoes.ps1` faz esse rollback **automaticamente** se
  detectar que a sessão elevada perderia o acesso administrativo.

## 5. Rollback do checkpoint Git (se necessário)
- Commits desta frente são **locais** (sem push). Reverter um commit local:
  `git revert <hash>` (preferível) ou, se ainda não compartilhado e desejado,
  `git reset --soft HEAD~1` para reabrir as mudanças no stage. **Nunca** `reset --hard`.

## 6. Condições em que NÃO se deve fazer rollback automático
- Se houver dúvida sobre integridade, **preservar** o estado atual e escalar ao
  autor antes de qualquer remoção. Nunca apagar backups/SQLite sem confirmação.
