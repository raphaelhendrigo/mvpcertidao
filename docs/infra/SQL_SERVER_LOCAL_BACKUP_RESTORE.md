# Backup e recuperação — `mvp_certidoes_lab` (instância `MVPCERTIDOES`)

- **Escopo:** apenas o banco **próprio do MVP**. A base institucional `etcm` é
  **remota e somente leitura**: seu backup é responsabilidade do NTI e **não** é
  objeto deste procedimento. O script recusa `-Database etcm` explicitamente.
- **Identidade:** `BACKUP DATABASE` exige a conta **administrador/migrator** →
  **terminal elevado**. A identidade da aplicação tem `DENY BACKUP DATABASE, BACKUP LOG`
  — por desenho (Fase 13: "não conceder à aplicação permissão de BACKUP"),
  verificado empiricamente.

## 1. Script

`scripts/infra/backup-mvpcertidoes.ps1` (PowerShell **elevado**):

```powershell
# backup FULL + CHECKSUM + verificação + retenção (mantém 7 por padrão)
.\scripts\infra\backup-mvpcertidoes.ps1 -Acao backup

# listar backups existentes
.\scripts\infra\backup-mvpcertidoes.ps1 -Acao listar

# restaurar o mais recente em um banco de TESTE (não sobrescreve o de trabalho)
.\scripts\infra\backup-mvpcertidoes.ps1 -Acao restore
```

Parâmetros úteis: `-BackupDir` (padrão `C:\sqlbackup\MVPCERTIDOES`), `-Reter`
(quantidade retida), `-RestoreTestDb` (padrão `mvp_certidoes_lab_restore_test`).

## 2. O que o script garante

| Requisito | Como é atendido |
|---|---|
| Backup completo | `BACKUP DATABASE ... WITH INIT, CHECKSUM` (tenta `COMPRESSION`; Express não suporta e cai para sem compressão) |
| Verificação | `RESTORE VERIFYONLY ... WITH CHECKSUM` logo após o backup |
| Integridade externa | SHA-256 do arquivo impresso para registro no diário técnico |
| Restore em banco de teste | `RESTORE ... WITH MOVE, REPLACE` para `mvp_certidoes_lab_restore_test`; recusa sobrescrever o banco de trabalho e recusa alvo `etcm` |
| Retenção | mantém os N mais recentes; remove apenas os excedentes |
| ACL do diretório | herança removida; acesso apenas a `SYSTEM`, `BUILTIN\Administradores` e à conta de serviço `NT Service\MSSQL$MVPCERTIDOES` |
| Limpeza segura | remove só arquivos além da retenção — nunca o banco, nunca o SQLite |
| Guardas | aborta se a instância não for `MVPCERTIDOES` ou se o alvo for `etcm` |

## 3. Antes de qualquer migration

```powershell
.\scripts\infra\backup-mvpcertidoes.ps1 -Acao backup   # 1) backup verificado
npm run appdb:migrate                                   # 2) só então aplicar
```

O runner de migrations é transacional e idempotente, mas o backup é a rede de
segurança para o que a transação não cobre (ex.: decisão errada de esquema).

## 4. Recuperação — ordem recomendada

1. **Não apague nada.** Preserve o estado atual antes de qualquer tentativa.
2. Restaure o backup mais recente em **banco de teste** (`-Acao restore`) e
   confira as contagens por tabela.
3. Se o teste estiver íntegro, decida com o autor entre apontar a aplicação ao
   banco restaurado ou reimportar do SQLite.
4. **Rollback sempre disponível:** `data/app.sqlite` continua íntegro e é a fonte
   corrente do MVP (o provider padrão ainda é `sqljs`). Basta continuar usando-o.

## 5. Pendências (não automatizar às cegas)

- **Sem agendamento.** Nenhuma tarefa agendada foi criada: depende de checar
  espaço livre e a política institucional de retenção e de local de guarda
  (`C:\sqlbackup` é local — backup local não protege contra perda da máquina).
- **Sem cópia externa.** Definir com o NTI se os backups do laboratório podem/devem
  ir para armazenamento de rede, e sob quais controles.
- **Recovery `SIMPLE`:** não há backup de log nem *point-in-time recovery*. É
  adequado ao laboratório; se o banco passar a sustentar trabalho relevante,
  reavaliar para `FULL` + backup de log com política de espaço definida.

## 6. Proibições

- Aplicação sem `BACKUP`/`RESTORE` (há `DENY` explícito).
- Não restaurar backup do `etcm` neste banco sem autorização específica.
- Backups nunca versionados no Git; nunca em local exposto à rede.
