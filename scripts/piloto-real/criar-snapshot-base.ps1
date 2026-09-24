#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Cria o SNAPSHOT-BASE REAL IMUTAVEL do piloto a partir do banco de ensaio que
  recebeu o snapshot de data/app.sqlite (PRD-03, carga de laboratorio 2026-09-23).

.DESCRIPTION
  Identidade: MIGRADOR (terminal ELEVADO). Nao toca a base institucional etcm,
  nao toca mvp_certidoes_lab, nao altera configuracao da instancia.

  Passos (cada um idempotente; o script para no primeiro erro):
    1. guardas: instancia MVPCERTIDOES, nomes validos, nenhuma sessao escrevendo na origem;
    2. inventario da ORIGEM (contagem + hash por tabela) conferido contra o livro da migracao;
    3. BACKUP COPY_ONLY + CHECKSUM da origem, RESTORE VERIFYONLY e SHA-256 do arquivo;
    4. ENSAIO de restauracao em nome temporario, inventario identico, e o temporario e derrubado;
    5. RESTORE do snapshot-base (so se ainda nao existir: o snapshot-base NUNCA e recriado por cima);
    6. identidades do snapshot-base: usuario do runtime SEM leitura (so CONNECT, com DENY explicito)
       e usuario SEM LOGIN do leitor (IMPERSONATE) com SELECT nas 7 tabelas e mais nada;
    7. propriedades estendidas (snapshotId, hash do inventario, classificacao);
    8. inventario do snapshot-base identico ao da origem;
    9. READ_ONLY (imutabilidade por configuracao, alem da permissao).

  A instancia aceita so autenticacao Windows (sem login SQL dedicado sem mudar o modo de
  autenticacao, o que e proibido). O leitor e um USUARIO SEM LOGIN impersonado pelo
  processo rebaixado; nao ha segredo de banco a guardar.
  Nenhum valor de linha e impresso: so contagens e hashes de tabela.

.PARAMETER Acao
  tudo (padrao) | seguranca | verificar
    seguranca: reaplica as identidades num snapshot-base ja congelado (READ_WRITE curto,
               inventario conferido antes e depois, volta a READ_ONLY).
#>
param(
  [ValidateSet("tudo", "seguranca", "verificar")]
  [string]$Acao = "tudo",
  [string]$Server = "localhost,14333",
  [string]$Origem = "mvp_certidoes_ensaio_vazio",
  [string]$SnapshotBase = "mvp_certidoes_snapshot_real_20260923",
  [string]$SnapshotId = "SNAPREAL-20260923-F4002A2B",
  [string]$BackupDir = "C:\sqlbackup\MVPCERTIDOES\piloto-real",
  [string]$Raiz = "C:\Users\20386\certidao\piloto-real",
  [string]$RuntimeLogin = "TCM\20386",
  [string]$Repo = "C:\Users\20386\certidao\mvp-certidoes-etcm"
)
$ErrorActionPreference = "Stop"
$carimbo = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
$evid = Join-Path $Raiz "evidencias"
$segredos = Join-Path $Raiz "runtime\segredos"
New-Item -ItemType Directory -Force $evid, $segredos | Out-Null

function Info($m) { Write-Host "[snapshot-base] $m" -ForegroundColor Cyan }

function Conexao([string]$db) {
  $cn = New-Object System.Data.SqlClient.SqlConnection(
    "Server=$Server;Database=$db;Integrated Security=SSPI;Encrypt=False;Connect Timeout=30;Application Name=MVP piloto-real snapshot-base")
  $cn.Open()
  return $cn
}
function Exec([string]$db, [string]$sql, [hashtable]$params = @{}, [int]$timeout = 900) {
  $cn = Conexao $db
  try {
    $c = $cn.CreateCommand(); $c.CommandText = $sql; $c.CommandTimeout = $timeout
    foreach ($k in $params.Keys) { [void]$c.Parameters.AddWithValue("@$k", $params[$k]) }
    [void]$c.ExecuteNonQuery()
  } finally { $cn.Close() }
}
function Scalar([string]$db, [string]$sql, [hashtable]$params = @{}) {
  $cn = Conexao $db
  try {
    $c = $cn.CreateCommand(); $c.CommandText = $sql; $c.CommandTimeout = 300
    foreach ($k in $params.Keys) { [void]$c.Parameters.AddWithValue("@$k", $params[$k]) }
    return $c.ExecuteScalar()
  } finally { $cn.Close() }
}
function Tabela([string]$db, [string]$sql) {
  $cn = Conexao $db
  try {
    $c = $cn.CreateCommand(); $c.CommandText = $sql; $c.CommandTimeout = 300
    $dt = New-Object System.Data.DataTable; $dt.Load($c.ExecuteReader()); return ,$dt
  } finally { $cn.Close() }
}
function Inventario([string]$db, [string]$arquivo) {
  Push-Location $Repo
  try {
    $saida = & npx tsx scripts/piloto-real/inventariar-snapshot.ts --banco $db --escopo completo --comparar-livro --saida $arquivo 2>&1
    if ($LASTEXITCODE -ne 0) { throw "inventario de $db falhou (exit $LASTEXITCODE): $($saida -join ' | ')" }
    $h = ($saida | Select-String "INVENTARIO_HASH=(\w+)").Matches[0].Groups[1].Value
    $l = ($saida | Select-String "LIVRO .*divergencias=(\d+)").Matches[0].Groups[1].Value
    $t = ($saida | Select-String "TOTAL_LINHAS=(\d+)").Matches[0].Groups[1].Value
    return @{ hash = $h; divergenciasLivro = [int]$l; linhas = [int]$t }
  } finally { Pop-Location }
}

# IDENTIDADES DO SNAPSHOT-BASE (instancia so aceita autenticacao Windows: nao ha login SQL
# dedicado). O processo REBAIXADO entra como [TCM\<usuario>] e so pode duas coisas aqui:
# conectar e IMPERSONAR o leitor. O leitor e um usuario SEM LOGIN: nao autentica sozinho,
# so existe dentro deste banco (EXECUTE AS USER e restrito ao banco: nao sai para outro)
# e so tem SELECT nas 7 tabelas aplicaveis.
function AplicarSeguranca {
  $sql = @"
IF DATABASE_PRINCIPAL_ID(N'piloto_leitor_snapshot') IS NOT NULL
   AND (SELECT type FROM sys.database_principals WHERE name = N'piloto_leitor_snapshot') = 'A'
  DROP APPLICATION ROLE [piloto_leitor_snapshot];
IF DATABASE_PRINCIPAL_ID(N'piloto_leitor_snapshot') IS NULL
  CREATE USER [piloto_leitor_snapshot] WITHOUT LOGIN WITH DEFAULT_SCHEMA = [dq];
IF DATABASE_PRINCIPAL_ID(N'$RuntimeLogin') IS NULL CREATE USER [$RuntimeLogin] FOR LOGIN [$RuntimeLogin] WITH DEFAULT_SCHEMA = [dq];
DENY SELECT, INSERT, UPDATE, DELETE, ALTER, EXECUTE, REFERENCES, CONTROL, TAKE OWNERSHIP ON SCHEMA::[app] TO [$RuntimeLogin];
DENY SELECT, INSERT, UPDATE, DELETE, ALTER, EXECUTE, REFERENCES, CONTROL, TAKE OWNERSHIP ON SCHEMA::[audit] TO [$RuntimeLogin];
DENY SELECT, INSERT, UPDATE, DELETE, ALTER, EXECUTE, REFERENCES, CONTROL, TAKE OWNERSHIP ON SCHEMA::[dq] TO [$RuntimeLogin];
DENY SELECT, INSERT, UPDATE, DELETE, ALTER, EXECUTE, REFERENCES, CONTROL, TAKE OWNERSHIP ON SCHEMA::[curated] TO [$RuntimeLogin];
DENY SELECT, INSERT, UPDATE, DELETE, ALTER, EXECUTE, REFERENCES, CONTROL, TAKE OWNERSHIP ON SCHEMA::[stage] TO [$RuntimeLogin];
DENY CREATE TABLE, CREATE VIEW, CREATE PROCEDURE, CREATE FUNCTION, CREATE SCHEMA, CREATE TYPE, BACKUP DATABASE, BACKUP LOG, SHOWPLAN TO [$RuntimeLogin];
GRANT IMPERSONATE ON USER::[piloto_leitor_snapshot] TO [$RuntimeLogin];
GRANT SELECT ON [dq].[saneamento_runs] TO [piloto_leitor_snapshot];
GRANT SELECT ON [dq].[saneamento_metrics] TO [piloto_leitor_snapshot];
GRANT SELECT ON [dq].[saneamento_evidencias] TO [piloto_leitor_snapshot];
GRANT SELECT ON [dq].[saneamento_revisao_manual] TO [piloto_leitor_snapshot];
GRANT SELECT ON [dq].[saneamento_feedback_validacao] TO [piloto_leitor_snapshot];
GRANT SELECT ON [curated].[saneamento_pj_canonica] TO [piloto_leitor_snapshot];
GRANT SELECT ON [curated].[saneamento_pj_alias] TO [piloto_leitor_snapshot];
DENY SELECT, INSERT, UPDATE, DELETE, ALTER, EXECUTE, CONTROL, TAKE OWNERSHIP ON SCHEMA::[app] TO [piloto_leitor_snapshot];
DENY SELECT, INSERT, UPDATE, DELETE, ALTER, EXECUTE, CONTROL, TAKE OWNERSHIP ON SCHEMA::[audit] TO [piloto_leitor_snapshot];
-- CONTROL nao entra aqui: negar CONTROL no schema nega tambem o SELECT concedido acima.
REVOKE CONTROL ON SCHEMA::[dq] FROM [piloto_leitor_snapshot];
DENY INSERT, UPDATE, DELETE, ALTER, EXECUTE, TAKE OWNERSHIP ON SCHEMA::[dq] TO [piloto_leitor_snapshot];
REVOKE CONTROL ON SCHEMA::[curated] FROM [piloto_leitor_snapshot];
DENY INSERT, UPDATE, DELETE, ALTER, EXECUTE, TAKE OWNERSHIP ON SCHEMA::[curated] TO [piloto_leitor_snapshot];
DENY SELECT, INSERT, UPDATE, DELETE, ALTER, EXECUTE, CONTROL, TAKE OWNERSHIP ON SCHEMA::[stage] TO [piloto_leitor_snapshot];
DENY CREATE TABLE, CREATE VIEW, CREATE PROCEDURE, CREATE FUNCTION, CREATE SCHEMA, CREATE TYPE, BACKUP DATABASE, BACKUP LOG TO [piloto_leitor_snapshot];
"@
  Exec $SnapshotBase $sql
}

# ---------------------------------------------------------------- 1. guardas
foreach ($n in @($Origem, $SnapshotBase)) {
  if ($n -ieq "etcm") { throw "BLOQUEADO: etcm nao e objeto deste script." }
  if ($n -notmatch '^mvp_certidoes_[a-z0-9_]+$') { throw "BLOQUEADO: nome de banco fora do padrao: $n" }
}
if ($SnapshotBase -notmatch '^mvp_certidoes_snapshot_real_\d{8}$') { throw "BLOQUEADO: snapshot-base deve seguir mvp_certidoes_snapshot_real_AAAAMMDD." }
if ($SnapshotId -notmatch '^SNAPREAL-\d{8}-[0-9A-F]{8}$') { throw "BLOQUEADO: snapshotId fora do padrao." }
$inst = Scalar "master" "SELECT CAST(SERVERPROPERTY('InstanceName') AS nvarchar(50))"
if ($inst -ne "MVPCERTIDOES") { throw "BLOQUEADO: instancia '$inst' nao e MVPCERTIDOES." }
if ([int](Scalar "master" "SELECT IS_SRVROLEMEMBER('sysadmin')") -ne 1) { throw "Exige terminal ELEVADO (identidade de migracao)." }
if ([int](Scalar "master" "SELECT COUNT(*) FROM sys.databases WHERE name = @n" @{ n = $Origem }) -ne 1) { throw "Origem $Origem nao existe." }
$existeBase = [int](Scalar "master" "SELECT COUNT(*) FROM sys.databases WHERE name = @n" @{ n = $SnapshotBase }) -eq 1

$registro = [ordered]@{
  snapshotId = $SnapshotId; snapshotBase = $SnapshotBase; origem = $Origem; instancia = $inst
  executadoEm = (Get-Date).ToUniversalTime().ToString("o"); executadoPor = "$env:USERDOMAIN\$env:USERNAME"
}

if ($Acao -eq "tudo" -and -not $existeBase) {
  $sessoes = [int](Scalar "master" "SELECT COUNT(*) FROM sys.dm_exec_sessions WHERE database_id = DB_ID(@n) AND session_id <> @@SPID" @{ n = $Origem })
  if ($sessoes -gt 0) { throw "BLOQUEADO: ha $sessoes sessao(oes) conectadas a origem. Nenhuma aplicacao pode estar usando o banco durante a copia." }
  Info "origem sem sessoes conectadas."

  # -------------------------------------------------- 2. inventario da origem
  $invOrigem = Inventario $Origem (Join-Path $evid "inventario-origem-$carimbo.json")
  if ($invOrigem.divergenciasLivro -ne 0) { throw "BLOQUEADO: a origem diverge do livro da migracao." }
  Info "origem: $($invOrigem.linhas) linhas, inventario $($invOrigem.hash.Substring(0,16))..., livro 14/14."
  $registro.inventarioOrigem = $invOrigem

  # ----------------------------------------------------------- 3. backup
  $bak = Join-Path $BackupDir "$Origem-COPYONLY-$carimbo.bak"
  Exec "master" "BACKUP DATABASE [$Origem] TO DISK = @f WITH COPY_ONLY, CHECKSUM, INIT, FORMAT, NAME = N'piloto-real snapshot-base';" @{ f = $bak }
  Exec "master" "RESTORE VERIFYONLY FROM DISK = @f WITH CHECKSUM;" @{ f = $bak }
  $shaBak = (Get-FileHash -Algorithm SHA256 $bak).Hash.ToLower()
  Info "backup COPY_ONLY verificado: $([math]::Round((Get-Item $bak).Length / 1MB, 1)) MB, sha256 $($shaBak.Substring(0,16))..."
  $registro.backup = @{ arquivo = $bak; sha256 = $shaBak; bytes = (Get-Item $bak).Length; tipo = "COPY_ONLY+CHECKSUM"; verifyOnly = "OK" }

  $arquivos = Tabela "master" "RESTORE FILELISTONLY FROM DISK = N'$bak'"
  $dataDir = Scalar "master" "SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS nvarchar(400))"
  function Moves([string]$alvo) {
    ($arquivos.Rows | ForEach-Object {
      $ext = if ($_.Type -eq "L") { "_log.ldf" } else { ".mdf" }
      "MOVE N'$($_.LogicalName)' TO N'$(Join-Path $dataDir ($alvo + $ext))'"
    }) -join ", "
  }

  # ---------------------------------------------- 4. ensaio de restauracao
  $temp = "mvp_certidoes_snaptest_$((Get-Date).ToString('yyyyMMddHHmmss'))"
  Exec "master" "RESTORE DATABASE [$temp] FROM DISK = @f WITH $(Moves $temp), CHECKSUM, RECOVERY;" @{ f = $bak }
  try {
    $invTemp = Inventario $temp (Join-Path $evid "inventario-ensaio-restauracao-$carimbo.json")
    if ($invTemp.hash -ne $invOrigem.hash) { throw "ENSAIO DE RESTAURACAO DIVERGIU: $($invTemp.hash) x $($invOrigem.hash)" }
    Info "ensaio de restauracao em '$temp': inventario identico."
    $registro.ensaioRestauracao = @{ banco = $temp; inventarioHash = $invTemp.hash; identico = $true }
  } finally {
    Exec "master" "ALTER DATABASE [$temp] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [$temp];"
    Info "banco temporario '$temp' derrubado."
  }

  # --------------------------------------------- 5. restore do snapshot-base
  Exec "master" "RESTORE DATABASE [$SnapshotBase] FROM DISK = @f WITH $(Moves $SnapshotBase), CHECKSUM, RECOVERY;" @{ f = $bak }
  Info "snapshot-base '$SnapshotBase' restaurado."
  $existeBase = $true
}

$roAtual = if ($existeBase) { [int](Scalar "master" "SELECT CAST(is_read_only AS int) FROM sys.databases WHERE name = @n" @{ n = $SnapshotBase }) } else { 0 }
if ($Acao -eq "tudo" -and $existeBase -and $roAtual -eq 0) {
  if (-not $invOrigem) {
    $invOrigem = Inventario $Origem (Join-Path $evid "inventario-origem-$carimbo.json")
    if ($invOrigem.divergenciasLivro -ne 0) { throw "BLOQUEADO: a origem diverge do livro da migracao." }
    $registro.inventarioOrigem = $invOrigem
  }

  # POSSE: quem restaura vira DONO do banco, e o dono e mapeado para dbo -- inclusive
  # quando conecta REBAIXADO. Sem esta troca o runtime seria db_owner do snapshot.
  # `sa` esta desabilitado: ninguem entra como dono.
  Exec "master" "ALTER AUTHORIZATION ON DATABASE::[$SnapshotBase] TO [sa];"
  Info "posse do snapshot-base transferida para sa (login desabilitado)."

  # ------------------------------------------------------ 6. identidades
  AplicarSeguranca
  Info "identidades do snapshot-base: runtime so CONNECT + IMPERSONATE do leitor; leitor = usuario sem login com SELECT em 7 tabelas."

  # ----------------------------------------------- 7. propriedades estendidas
  $props = @{
    mvp_snapshot_id = $SnapshotId
    mvp_inventario_hash = $invOrigem.hash
    mvp_classificacao = "FONTE RESTRITA E IMUTAVEL - dados reais em snapshot - piloto sem efeito na certidao oficial"
    mvp_origem = "$Origem (carga laboratorio 2026-09-23 de data/app.sqlite, servico :8081 commit a4a27f7)"
  }
  foreach ($k in $props.Keys) {
    Exec $SnapshotBase "IF EXISTS (SELECT 1 FROM sys.extended_properties WHERE class = 0 AND name = @k) EXEC sp_updateextendedproperty @name = @k, @value = @v; ELSE EXEC sp_addextendedproperty @name = @k, @value = @v;" @{ k = $k; v = $props[$k] }
  }

  # ------------------------------------------------ 8. inventario do snapshot-base
  $invBase = Inventario $SnapshotBase (Join-Path $evid "inventario-snapshot-base-$carimbo.json")
  if ($invBase.hash -ne $invOrigem.hash) { throw "SNAPSHOT-BASE DIVERGE DA ORIGEM: $($invBase.hash) x $($invOrigem.hash)" }
  Info "snapshot-base: inventario identico a origem."

  # ---------------------------------------------------------- 9. READ_ONLY
  Exec "master" "ALTER DATABASE [$SnapshotBase] SET READ_ONLY WITH ROLLBACK IMMEDIATE;"
  Info "snapshot-base em READ_ONLY."
}

if ($Acao -eq "seguranca") {
  if (-not $existeBase) { throw "Snapshot-base inexistente." }
  $invAntes = Inventario $SnapshotBase (Join-Path $evid "inventario-snapshot-base-antes-seguranca-$carimbo.json")
  Exec "master" "ALTER DATABASE [$SnapshotBase] SET READ_WRITE WITH ROLLBACK IMMEDIATE;"
  try {
    AplicarSeguranca
    Info "identidades reaplicadas."
  } finally {
    Exec "master" "ALTER DATABASE [$SnapshotBase] SET READ_ONLY WITH ROLLBACK IMMEDIATE;"
  }
  $invDepois = Inventario $SnapshotBase (Join-Path $evid "inventario-snapshot-base-depois-seguranca-$carimbo.json")
  if ($invDepois.hash -ne $invAntes.hash) { throw "DADOS MUDARAM durante a reaplicacao de seguranca." }
  Info "dados inalterados pela reaplicacao (inventario identico)."
  $arqAntigo = Join-Path $segredos "leitor-snapshot.segredo"
  if (Test-Path $arqAntigo) {
    $a = Get-Acl $arqAntigo
    $a.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule((New-Object System.Security.Principal.NTAccount($RuntimeLogin)), "FullControl", "Allow")))
    Set-Acl $arqAntigo $a; Remove-Item -Force $arqAntigo
    Info "segredo do papel de aplicacao anterior removido (papel descontinuado)."
  }
}

# ------------------------------------------------------------- verificacao
$ro = [int](Scalar "master" "SELECT CAST(is_read_only AS int) FROM sys.databases WHERE name = @n" @{ n = $SnapshotBase })
$invFinal = Inventario $SnapshotBase (Join-Path $evid "inventario-snapshot-base-verificacao-$carimbo.json")
$idProp = Scalar $SnapshotBase "SELECT CAST(value AS nvarchar(200)) FROM sys.extended_properties WHERE class = 0 AND name = N'mvp_snapshot_id'"
$hashProp = Scalar $SnapshotBase "SELECT CAST(value AS nvarchar(200)) FROM sys.extended_properties WHERE class = 0 AND name = N'mvp_inventario_hash'"
$registro.verificacao = @{
  readOnly = ($ro -eq 1); inventarioHash = $invFinal.hash; linhas = $invFinal.linhas
  divergenciasLivro = $invFinal.divergenciasLivro; snapshotIdPropriedade = $idProp
  inventarioConfereComPropriedade = ($invFinal.hash -eq $hashProp)
}
$registro | ConvertTo-Json -Depth 6 | Set-Content -Encoding utf8 (Join-Path $evid "snapshot-base-registro-$carimbo.json")
Info "VERIFICACAO: read_only=$($ro -eq 1) linhas=$($invFinal.linhas) livro_divergencias=$($invFinal.divergenciasLivro) propriedade_confere=$($invFinal.hash -eq $hashProp) snapshotId=$idProp"
if ($ro -ne 1 -or $invFinal.hash -ne $hashProp -or $invFinal.divergenciasLivro -ne 0) { throw "VERIFICACAO REPROVADA." }
