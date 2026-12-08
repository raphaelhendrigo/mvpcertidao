<#
.SYNOPSIS
  Backup, ensaio de restauracao, restauracao e retencao do PILOTO REAL.

.DESCRIPTION
  Identidade: MIGRADOR (terminal ELEVADO). Nunca toca etcm, mvp_certidoes_lab,
  os bancos de ensaio nem o snapshot-base (que e imutavel e tem backup proprio).

  O piloto tem DOIS estados que precisam andar juntos:
    - o banco de trabalho (SQL Server) - casos, decisoes, trilha, camada curada;
    - o SQLite de autenticacao (usuarios e sessoes do piloto).
  O backup copia os dois no mesmo instante logico e registra o SHA-256 de ambos.

  -Acao backup      BACKUP COPY_ONLY + CHECKSUM + VERIFYONLY do banco e copia do SQLite.
  -Acao ensaio      restaura o backup mais recente num banco TEMPORARIO exclusivo, compara
                    contagens com o manifesto do backup e derruba so o temporario criado.
  -Acao restaurar   restaura um backup (-Carimbo) SOBRE o banco do piloto. Exige o piloto
                    PARADO e -Confirmo <nome do banco>. Faz antes um backup de seguranca.
  -Acao limpar      retencao: mantem os -Reter backups mais recentes do piloto.
  Sem -Acao: apenas plano. Backup exige piloto parado; ensaio/restaurar/limpar
  exigem -Confirmo com o nome exato. Nunca usar como smoke da demonstracao.
#>
param(
  [ValidateSet("plano", "backup", "ensaio", "restaurar", "limpar")]
  [string]$Acao = "plano",
  [string]$Server = "localhost,14333",
  [string]$Banco = "mvp_certidoes_piloto_real_202609",
  [string]$BackupDir = "C:\sqlbackup\MVPCERTIDOES\piloto-real",
  [string]$Raiz = "C:\Users\20386\certidao\piloto-real",
  [string]$Carimbo = "",
  [string]$Confirmo = "",
  [ValidateRange(1, 1000)][int]$Reter = 10
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot 'lib\seguranca.ps1')
if ($Acao -eq 'plano') { Write-Host '[plano] Nenhuma operacao executada. Backup exige piloto parado; ensaio/restaurar/limpar exigem -Confirmo com banco exato.'; return }
if ($Banco -cne 'mvp_certidoes_piloto_real_202609' -or $Server -cne 'localhost,14333') { throw 'BLOQUEADO: alvo nao autorizado.' }
if ($Acao -in @('ensaio', 'restaurar', 'limpar') -and $Confirmo -cne $Banco) { throw 'Operacao destrutiva exige -Confirmo com o banco exato.' }
if ($Carimbo -and $Carimbo -notmatch '^\d{8}T\d{6}(?:\d{3})?Z$') { throw 'Carimbo invalido.' }
$sqlite = Join-Path $Raiz "runtime\dados\piloto-auth.sqlite"
$pidFile = Join-Path $Raiz "runtime\piloto.pid.json"
$evid = Join-Path $Raiz "evidencias"
$null = ExigirCaminhoInterno $sqlite $Raiz
$null = ExigirCaminhoInterno (Join-Path $BackupDir 'validacao') $BackupDir
if ($Acao -in @('backup', 'restaurar')) { ExigirPilotoParado $Raiz }
New-Item -ItemType Directory -Force $BackupDir, $evid | Out-Null
function Info($m) { Write-Host "[backup-piloto] $m" -ForegroundColor Cyan }
function Conexao([string]$db) {
  $cn = New-Object System.Data.SqlClient.SqlConnection("Server=$Server;Database=$db;Integrated Security=SSPI;Encrypt=False;Connect Timeout=30;Application Name=MVP piloto-real backup")
  $cn.Open(); return $cn
}
function Exec([string]$db, [string]$sql, [hashtable]$p = @{}) {
  $cn = Conexao $db
  try { $c = $cn.CreateCommand(); $c.CommandText = $sql; $c.CommandTimeout = 900; foreach ($k in $p.Keys) { [void]$c.Parameters.AddWithValue("@$k", $p[$k]) }; [void]$c.ExecuteNonQuery() } finally { $cn.Close() }
}
function Scalar([string]$db, [string]$sql, [hashtable]$p = @{}) {
  $cn = Conexao $db
  try { $c = $cn.CreateCommand(); $c.CommandText = $sql; foreach ($k in $p.Keys) { [void]$c.Parameters.AddWithValue("@$k", $p[$k]) }; return $c.ExecuteScalar() } finally { $cn.Close() }
}
$TABELAS = @("app.users", "app.curadoria_principal", "app.user_perfis_curadoria", "dq.curadoria_casos", "dq.curadoria_decisoes",
  "dq.curadoria_propostas", "audit.curadoria_eventos", "audit.piloto_acesso_caso", "curated.publicacao", "curated.entidade_canonica",
  "piloto.onda", "piloto.onda_item", "piloto.snapshot_registro", "dq.saneamento_evidencias", "curated.saneamento_pj_alias")
function Contagens([string]$db) {
  $r = [ordered]@{}
  foreach ($t in $TABELAS) { $r[$t] = [int](Scalar $db "SELECT COUNT(*) FROM $t") }
  return $r
}
function PilotoNoAr {
  if (-not (Test-Path $pidFile)) { return $false }
  $procId = (Get-Content $pidFile -Raw | ConvertFrom-Json).pid
  return [bool](Get-Process -Id $procId -ErrorAction SilentlyContinue)
}

if ([int](Scalar "master" "SELECT IS_SRVROLEMEMBER('sysadmin')") -ne 1) { throw "Exige terminal ELEVADO." }
if ((Scalar "master" "SELECT CAST(SERVERPROPERTY('InstanceName') AS nvarchar(50))") -ne "MVPCERTIDOES") { throw "Instancia inesperada." }

function FazerBackup([string]$rotulo) {
  ExigirPilotoParado $Raiz
  if (-not (Test-Path -LiteralPath $sqlite)) { throw 'SQLite de autenticacao ausente; backup conjunto recusado.' }
  $ts = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssfffZ")
  $bak = Join-Path $BackupDir "$Banco-$rotulo-$ts.bak"
  Exec "master" "BACKUP DATABASE [$Banco] TO DISK = @f WITH COPY_ONLY, CHECKSUM, INIT, FORMAT;" @{ f = $bak }
  Exec "master" "RESTORE VERIFYONLY FROM DISK = @f WITH CHECKSUM;" @{ f = $bak }
  $copia = $null; $shaSqlite = $null
  if (Test-Path $sqlite) {
    $copia = Join-Path $BackupDir "piloto-auth-$rotulo-$ts.sqlite"
    Copy-Item $sqlite $copia -Force
    $shaSqlite = (Get-FileHash -Algorithm SHA256 $copia).Hash.ToLower()
  }
  $reg = [ordered]@{ carimbo = $ts; rotulo = $rotulo; banco = $Banco; bak = $bak; bakSha256 = (Get-FileHash -Algorithm SHA256 $bak).Hash.ToLower();
    bakBytes = (Get-Item $bak).Length; verifyOnly = "OK"; sqlite = $copia; sqliteSha256 = $shaSqlite; contagens = (Contagens $Banco) }
  $reg | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8 (Join-Path $BackupDir "$Banco-$rotulo-$ts.json")
  ValidarBackupPiloto ([pscustomobject]$reg) $Banco $BackupDir
  Info "backup $rotulo ${ts}: $([math]::Round($reg.bakBytes / 1MB, 1)) MB verificado; SQLite $(if ($copia) { 'copiado' } else { 'ausente' })."
  return $reg
}

switch ($Acao) {
  "backup" { $r = FazerBackup "manual"; $r | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8 (Join-Path $evid "backup-piloto-$($r.carimbo).json") }
  "ensaio" {
    $ultimo = Get-ChildItem $BackupDir -Filter "$Banco-*.json" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $ultimo) { throw "Nenhum backup do piloto." }
    $reg = Get-Content $ultimo.FullName -Raw | ConvertFrom-Json
    ValidarBackupPiloto $reg $Banco $BackupDir
    Exec 'master' 'RESTORE VERIFYONLY FROM DISK = @f WITH CHECKSUM;' @{ f = $reg.bak }
    $temp = 'mvp_certidoes_piloto_restore_' + [guid]::NewGuid().ToString('N')
    $dataDir = Scalar "master" "SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS nvarchar(400))"
    $cn = Conexao "master"; $c = $cn.CreateCommand(); $c.CommandText = "RESTORE FILELISTONLY FROM DISK = @f"; [void]$c.Parameters.AddWithValue("@f", $reg.bak)
    $dt = New-Object System.Data.DataTable; $dt.Load($c.ExecuteReader()); $cn.Close()
    $moves = ($dt.Rows | ForEach-Object { $ext = if ($_.Type -eq 'L') { '.ldf' } else { '.mdf' }; $logico = $_.LogicalName.Replace("'", "''"); $fisico = (Join-Path $dataDir ($temp + '_' + $_.FileId + $ext)).Replace("'", "''"); "MOVE N'$logico' TO N'$fisico'" }) -join ', '
    if ([int](Scalar 'master' 'SELECT COUNT(*) FROM sys.databases WHERE name = @n' @{ n = $temp }) -ne 0) { throw 'Banco temporario ja existe; nada sera sobrescrito.' }
    Exec "master" "RESTORE DATABASE [$temp] FROM DISK = @f WITH $moves, CHECKSUM, RECOVERY;" @{ f = $reg.bak }
    try {
      $restaurado = Contagens $temp
      $difs = @()
      foreach ($t in $TABELAS) { if ([int]$restaurado[$t] -ne [int]$reg.contagens.$t) { $difs += "$t $($reg.contagens.$t)->$($restaurado[$t])" } }
      $res = [ordered]@{ backup = $reg.carimbo; bancoTemporario = $temp; tabelas = $TABELAS.Count; divergencias = $difs; identico = ($difs.Count -eq 0) }
      $res | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 (Join-Path $evid "ensaio-restauracao-piloto-$($reg.carimbo).json")
      Info "ensaio de restauracao do backup $($reg.carimbo): $($TABELAS.Count) tabelas, divergencias=$($difs.Count)."
      if ($difs.Count -gt 0) { throw "ENSAIO REPROVADO: $($difs -join '; ')" }
    } finally {
      Exec "master" "ALTER DATABASE [$temp] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [$temp];"
      Info "banco temporario $temp derrubado."
    }
  }
  "restaurar" {
    if ($Confirmo -ne $Banco) { throw "Restaurar SOBRESCREVE o piloto: confirme com -Confirmo $Banco." }
    if (PilotoNoAr) { throw "Pare o piloto antes (node scripts\piloto-real\release\parar.mjs)." }
    if ($Carimbo -eq "") { throw "Informe -Carimbo <yyyyMMddTHHmmssZ> do backup." }
    $json = Get-ChildItem $BackupDir -Filter "$Banco-*-$Carimbo.json" | Select-Object -First 1
    if (-not $json) { throw "Backup $Carimbo nao encontrado." }
    $reg = Get-Content $json.FullName -Raw | ConvertFrom-Json
    # Ambos os arquivos sao verificados ANTES de qualquer restauracao SQL.
    ValidarBackupPiloto $reg $Banco $BackupDir
    Exec 'master' 'RESTORE VERIFYONLY FROM DISK = @f WITH CHECKSUM;' @{ f = $reg.bak }
    $seg = FazerBackup "antes-de-restaurar"
    try {
      Exec "master" "ALTER DATABASE [$Banco] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; RESTORE DATABASE [$Banco] FROM DISK = @f WITH REPLACE, CHECKSUM, RECOVERY;" @{ f = $reg.bak }
    } finally {
      Exec 'master' "ALTER DATABASE [$Banco] SET MULTI_USER;"
    }
    Exec "master" "ALTER AUTHORIZATION ON DATABASE::[$Banco] TO [sa];"
    if ($reg.sqlite) {
      if ((Get-FileHash -Algorithm SHA256 $reg.sqlite).Hash.ToLower() -ne $reg.sqliteSha256) { throw "Copia do SQLite alterada desde o backup." }
      Copy-Item $reg.sqlite $sqlite -Force
      Remove-Item -Force -ErrorAction SilentlyContinue "$sqlite.writelock"
    }
    $depois = Contagens $Banco
    $difs = @(); foreach ($t in $TABELAS) { if ([int]$depois[$t] -ne [int]$reg.contagens.$t) { $difs += $t } }
    $res = [ordered]@{ restauradoDe = $reg.carimbo; backupDeSeguranca = $seg.carimbo; divergencias = $difs; em = (Get-Date).ToUniversalTime().ToString("o") }
    $res | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 (Join-Path $evid "restauracao-piloto-$($reg.carimbo).json")
    Info "piloto restaurado do backup $($reg.carimbo) (seguranca: $($seg.carimbo)); divergencias de contagem=$($difs.Count)."
    if ($difs.Count -gt 0) { throw "RESTAURACAO COM DIVERGENCIA: $($difs -join ', ')" }
  }
  "limpar" {
    $todos = Get-ChildItem $BackupDir -Filter "$Banco-*.json" | Sort-Object LastWriteTime -Descending
    $remover = $todos | Select-Object -Skip $Reter
    foreach ($j in $remover) {
      $reg = Get-Content $j.FullName -Raw | ConvertFrom-Json
      ValidarBackupPiloto $reg $Banco $BackupDir
      foreach ($f in @($reg.bak, $reg.sqlite, $j.FullName)) { if ($f -and (Test-Path -LiteralPath $f)) { $alvo = ExigirCaminhoInterno $f $BackupDir; Remove-Item -Force -LiteralPath $alvo } }
    }
    Info "retencao: $($todos.Count) backups, $(@($remover).Count) removidos, mantidos os $Reter mais recentes."
  }
}
