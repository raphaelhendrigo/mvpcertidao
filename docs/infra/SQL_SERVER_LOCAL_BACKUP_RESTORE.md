# Backup e recuperação — `mvp_certidoes_lab`

- **Status:** referência (aplicar quando o host estiver aprovado).
- Princípio: **a aplicação NÃO tem permissão de `BACKUP DATABASE`**. Backups são
  executados por identidade administrativa (`mvp_migrator`/admin), não pela app.

## 1. Diretório protegido
- Ex.: `C:\sqlbackup\MVPCERTIDOES\` com ACL restrita (somente conta de serviço do
  SQL + admins). **Fora do Git.** Nunca em pasta versionada nem em share aberto.

## 2. Backup completo (identidade admin)
```sql
BACKUP DATABASE [mvp_certidoes_lab]
TO DISK = N'C:\sqlbackup\MVPCERTIDOES\mvp_certidoes_lab_FULL.bak'
WITH INIT, CHECKSUM, COMPRESSION, STATS = 10,
     NAME = N'mvp_certidoes_lab-full';
```

## 3. Verificação do backup (obrigatória)
```sql
RESTORE VERIFYONLY FROM DISK = N'C:\sqlbackup\MVPCERTIDOES\mvp_certidoes_lab_FULL.bak'
WITH CHECKSUM;
```

## 4. Restore em banco de TESTE (nunca sobrescrever o de trabalho sem necessidade)
```sql
RESTORE DATABASE [mvp_certidoes_lab_restore_test]
FROM DISK = N'C:\sqlbackup\MVPCERTIDOES\mvp_certidoes_lab_FULL.bak'
WITH MOVE 'mvp_certidoes_lab'     TO N'C:\sqldata\mvp_certidoes_lab_restore_test.mdf',
     MOVE 'mvp_certidoes_lab_log' TO N'C:\sqldata\mvp_certidoes_lab_restore_test.ldf',
     RECOVERY, CHECKSUM, STATS = 10;
```

## 5. Backup antes de cada migration
Rotina: **backup completo + VERIFYONLY** antes de aplicar migrations em ambiente
com dados que importem (ver runbook). Recovery model do lab é `SIMPLE` (sem log
backups); para retenção maior, avaliar `FULL` + backups de log **com política de
espaço** definida — não habilitar automação sem verificar espaço e política NTI.

## 6. Retenção / limpeza segura
- Definir retenção (ex.: manter N completos). Limpeza remove só arquivos expirados,
  com verificação de que um backup válido recente existe. Nunca apagar o último
  backak válido.
- **Não** habilitar job automático de backup sem confirmar espaço e política institucional.

## 7. Proibições
- App sem `BACKUP`/`RESTORE`. Sem restaurar backup do `etcm` aqui sem autorização.
- Backups nunca versionados no Git; nunca em local exposto à rede.
