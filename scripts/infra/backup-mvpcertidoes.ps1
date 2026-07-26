#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Backup, verificacao, retencao e restore de teste do banco `mvp_certidoes_lab`
  (AF-13 / ADR-020, Fase 13). NAO toca a base institucional `etcm`.

.DESCRIPTION
  Executar em PowerShell ELEVADO: `BACKUP DATABASE` exige a identidade
  ADMINISTRADOR/MIGRATOR. A identidade da APLICACAO tem DENY explicito de
  BACKUP DATABASE/LOG (ver harden-mvpcertidoes.ps1) - por desenho.

  Acoes:
    -Acao backup   (padrao) backup FULL + CHECKSUM + RESTORE VERIFYONLY + retencao
    -Acao restore           restaura o backup mais recente em um banco de TESTE
    -Acao listar            lista os backups existentes

  O diretorio de backup recebe ACL restrita (SYSTEM, Administradores e a conta de
  servico da instancia). Nao habilite agendamento sem checar espaco e politica
  institucional (ver docs/infra/SQL_SERVER_LOCAL_BACKUP_RESTORE.md).
#>
param(
  [ValidateSet("backup", "restore", "listar", "limpar")]
  [string]$Acao = "backup",
  [string]$Server = "localhost,14333",
  [string]$Database = "mvp_certidoes_lab",
  [string]$BackupDir = "C:\sqlbackup\MVPCERTIDOES",
  [string]$RestoreTestDb = "mvp_certidoes_lab_restore_test",
  [int]$Reter = 7,
  # Transcricao da execucao, para conferencia posterior (sem segredo).
  [string]$LogPath = "$env:USERPROFILE\sqlsetup\backup-mvpcertidoes.log"
)
$ErrorActionPreference = "Stop"
try { New-Item -ItemType Directory -Force (Split-Path -Parent $LogPath) | Out-Null } catch {}
Start-Transcript -Path $LogPath -Append | Out-Null
trap { Write-Host "[backup] ERRO: $($_.Exception.Message)" -ForegroundColor Red; Stop-Transcript | Out-Null; exit 1 }

function Info($m) { Write-Host "[backup] $m" -ForegroundColor Cyan }
function Warn($m) { Write-Host "[backup] $m" -ForegroundColor Yellow }

function Exec([string]$sql, [int]$timeout = 600) {
  $cn = New-Object System.Data.SqlClient.SqlConnection(
    "Server=$Server;Database=master;Integrated Security=SSPI;Encrypt=False;Connect Timeout=30;Application Name=mvp-af13-backup")
  $cn.Open()
  try { $c = $cn.CreateCommand(); $c.CommandText = $sql; $c.CommandTimeout = $timeout; [void]$c.ExecuteNonQuery() }
  finally { $cn.Close() }
}
function Scalar([string]$sql) {
  $cn = New-Object System.Data.SqlClient.SqlConnection(
    "Server=$Server;Database=master;Integrated Security=SSPI;Encrypt=False;Connect Timeout=30")
  $cn.Open()
  try { $c = $cn.CreateCommand(); $c.CommandText = $sql; return $c.ExecuteScalar() } finally { $cn.Close() }
}

# Guardas: nunca a base institucional; sempre a instancia do MVP.
if ($Database -ieq 'etcm') { throw "BLOQUEADO: a base institucional etcm nao e objeto deste script." }
$inst = Scalar "SELECT CAST(SERVERPROPERTY('InstanceName') AS nvarchar(50))"
if ($inst -ne 'MVPCERTIDOES') { throw "BLOQUEADO: instancia '$inst' nao e MVPCERTIDOES." }

# Diretorio protegido (ACL restrita) -----------------------------------------
if (-not (Test-Path $BackupDir)) {
  New-Item -ItemType Directory -Force $BackupDir | Out-Null
  Info "Diretorio criado: $BackupDir"
}
$acl = Get-Acl $BackupDir
$acl.SetAccessRuleProtection($true, $false)   # remove heranca
$acl.Access | ForEach-Object { [void]$acl.RemoveAccessRule($_) }
foreach ($conta in @("NT AUTHORITY\SYSTEM", "BUILTIN\Administradores", "NT Service\MSSQL`$MVPCERTIDOES")) {
  try {
    $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
      $conta, "FullControl", "ContainerInherit,ObjectInherit", "None", "Allow")))
  } catch { Warn "ACL: conta nao resolvida ($conta) - seguindo." }
}
Set-Acl -Path $BackupDir -AclObject $acl

switch ($Acao) {
  "listar" {
    Get-ChildItem $BackupDir -Filter *.bak -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending |
      Select-Object Name, @{n = 'MB'; e = { [math]::Round($_.Length / 1MB, 2) } }, LastWriteTime |
      Format-Table -AutoSize | Out-String | Write-Host
  }

  "backup" {
    $carimbo = Get-Date -Format 'yyyyMMdd-HHmmss'
    $arquivo = Join-Path $BackupDir "$Database-FULL-$carimbo.bak"

    Info "BACKUP FULL com CHECKSUM e COMPRESSION..."
    # Express nao suporta compressao de backup: tenta e cai para sem compressao.
    try {
      Exec "BACKUP DATABASE [$Database] TO DISK = N'$arquivo' WITH INIT, CHECKSUM, COMPRESSION, STATS = 10;"
    } catch {
      Warn "Compressao indisponivel nesta edicao; refazendo sem COMPRESSION."
      Exec "BACKUP DATABASE [$Database] TO DISK = N'$arquivo' WITH INIT, CHECKSUM, STATS = 10;"
    }
    Info "Arquivo: $arquivo ($([math]::Round((Get-Item $arquivo).Length/1MB,2)) MB)"

    Info "Verificando o backup (RESTORE VERIFYONLY)..."
    Exec "RESTORE VERIFYONLY FROM DISK = N'$arquivo' WITH CHECKSUM;"
    Info "OK: backup integro."

    Info "SHA256: $((Get-FileHash $arquivo -Algorithm SHA256).Hash)"

    # Retencao -----------------------------------------------------------------
    $antigos = Get-ChildItem $BackupDir -Filter "$Database-FULL-*.bak" |
               Sort-Object LastWriteTime -Descending | Select-Object -Skip $Reter
    foreach ($f in $antigos) {
      Info "Retencao: removendo $($f.Name)"
      Remove-Item $f.FullName -Force
    }
    Info "Retencao: mantendo os $Reter backups mais recentes."
  }

  "restore" {
    $ultimo = Get-ChildItem $BackupDir -Filter "$Database-FULL-*.bak" |
              Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $ultimo) { throw "Nenhum backup encontrado em $BackupDir." }
    if ($RestoreTestDb -ieq $Database) { throw "BLOQUEADO: o restore de teste nao pode sobrescrever o banco de trabalho." }
    if ($RestoreTestDb -ieq 'etcm') { throw "BLOQUEADO: alvo etcm." }

    Info "Restaurando $($ultimo.Name) em [$RestoreTestDb] (banco de TESTE)..."
    $dataDir = Scalar "SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS nvarchar(400))"
    $logDir  = Scalar "SELECT CAST(SERVERPROPERTY('InstanceDefaultLogPath') AS nvarchar(400))"
    Exec @"
RESTORE DATABASE [$RestoreTestDb] FROM DISK = N'$($ultimo.FullName)'
WITH MOVE N'$Database'     TO N'$dataDir$RestoreTestDb.mdf',
     MOVE N'${Database}_log' TO N'$logDir$RestoreTestDb`_log.ldf',
     RECOVERY, REPLACE, STATS = 10;
"@
    $tabelas = Scalar "SELECT COUNT(*) FROM [$RestoreTestDb].sys.tables"
    Info "OK: restore concluido. Tabelas no banco restaurado: $tabelas"
    Info "Compare antes de limpar; depois rode: -Acao limpar"
  }

  "limpar" {
    # Remove SOMENTE o banco de TESTE do restore, nunca o de trabalho.
    if ($RestoreTestDb -ieq $Database) { throw "BLOQUEADO: -RestoreTestDb aponta para o banco de trabalho." }
    if ($RestoreTestDb -ieq 'etcm') { throw "BLOQUEADO: alvo etcm." }
    if ($RestoreTestDb -notmatch 'restore_test$') {
      throw "BLOQUEADO: por seguranca, so remove bancos cujo nome termina em 'restore_test'."
    }
    if ([int](Scalar "SELECT CASE WHEN DB_ID('$RestoreTestDb') IS NULL THEN 0 ELSE 1 END") -eq 0) {
      Info "Banco de teste [$RestoreTestDb] nao existe: nada a fazer."
    } else {
      Info "Removendo o banco de TESTE [$RestoreTestDb]..."
      Exec "ALTER DATABASE [$RestoreTestDb] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;"
      Exec "DROP DATABASE [$RestoreTestDb];"
      Info "Removido. Os backups em $BackupDir foram PRESERVADOS."
    }
  }
}

Info "Concluido."
Stop-Transcript | Out-Null
