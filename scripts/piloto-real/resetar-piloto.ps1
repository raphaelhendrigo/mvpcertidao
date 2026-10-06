<#
.SYNOPSIS
  RESET do piloto real: recria o banco de trabalho a partir do SNAPSHOT-BASE e
  zera a autenticacao do piloto. O snapshot-base NUNCA e tocado.

.DESCRIPTION
  Uso: depois de um ensaio tecnico, ou quando o banco do piloto precisar voltar ao
  estado inicial. Exige -Executar e -Confirmo com o nome do banco por extenso.
  Sem -Executar, apenas imprime o plano. Nao e idempotente: nao repetir um reset.

    1. para o piloto (so o PID da release);
    2. backup do estado atual (banco + SQLite), retido para auditoria;
    3. recria o banco do piloto do snapshot-base (criar-banco-piloto --recriar);
    4. arquiva o SQLite de autenticacao e os segredos das contas tecnicas;
    5. nova senha inicial do admin (entregue UMA vez) e SESSION_SECRET rotacionado;
    6. planeja e carrega a onda 1 com a MESMA semente (mesma amostra);
    7. sobe a release atual e roda o smoke.

  Terminal ELEVADO (migrador) para o banco; os passos de runtime rodam rebaixados.
#>
param(
  [switch]$Executar,
  [string]$Confirmo = '',
  [string]$Banco = "mvp_certidoes_piloto_real_202609",
  [string]$Snapshot = "mvp_certidoes_snapshot_real_20260923",
  [string]$SnapshotId = "SNAPREAL-20260923-F4002A2B",
  [string]$Raiz = "C:\Users\20386\certidao\piloto-real",
  [string]$Repo = "C:\Users\20386\certidao\mvp-certidoes-etcm",
  [string]$BackupDir = "C:\sqlbackup\MVPCERTIDOES\piloto-real",
  [ValidateRange(1,400)][int]$TamanhoOnda = 24,
  [ValidateRange(1,100)][int]$MinimoPorEstrato = 4
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot 'lib\seguranca.ps1')
if (-not $Executar) { Write-Host '[plano] Reset nao executado. Exige nova decisao explicita, -Executar e -Confirmo com banco exato.'; return }
if ($Confirmo -cne $Banco) { throw "O reset APAGA o estado do piloto: confirme com -Confirmo $Banco." }
# configurar.mjs e o lancador usam estes alvos: nao aceitar override parcial.
if ($Banco -cne 'mvp_certidoes_piloto_real_202609' -or $Snapshot -cne 'mvp_certidoes_snapshot_real_20260923' -or $SnapshotId -cne 'SNAPREAL-20260923-F4002A2B') { throw 'Alvo de reset nao autorizado.' }
if ([IO.Path]::GetFullPath($Raiz) -ine 'C:\Users\20386\certidao\piloto-real' -or [IO.Path]::GetFullPath($Repo) -ine 'C:\Users\20386\certidao\mvp-certidoes-etcm') { throw 'Raiz ou checkout nao autorizado.' }
if ($env:PILOTO_RAIZ -or $env:PILOTO_REPO -or $env:PILOTO_PORTA) { throw 'Remova overrides PILOTO_* antes do reset.' }
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Reset exige terminal elevado.' }
$null = ExigirCaminhoInterno (Join-Path $Raiz 'runtime\dados\piloto-auth.sqlite') $Raiz
$null = ExigirCaminhoInterno (Join-Path $BackupDir 'validacao') $BackupDir
if ($TamanhoOnda -lt 4 * $MinimoPorEstrato) { throw 'Onda menor que o minimo dos quatro estratos.' }
function Info($m) { Write-Host "[reset-piloto] $m" -ForegroundColor Cyan }
function ExigirSucesso([string]$Etapa) { if ($LASTEXITCODE -ne 0) { throw "Falha em $Etapa (exit=$LASTEXITCODE). Piloto nao sera reiniciado automaticamente." } }
Set-Location $Repo
$ev = Join-Path $Raiz "evidencias"
$carimbo = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
New-Item -ItemType Directory -Force -Path $ev | Out-Null
$snap = Get-Content -LiteralPath (Join-Path $Raiz 'runtime\config\snapshot.json') -Raw | ConvertFrom-Json
if ($snap.snapshotId -cne $SnapshotId -or $snap.snapshotBanco -cne $Snapshot) { throw 'Manifesto do snapshot divergente.' }

node scripts/piloto-real/release/parar.mjs
ExigirSucesso 'parada'
ExigirPilotoParado $Raiz
& .\scripts\piloto-real\backup-restaurar-piloto.ps1 -Acao backup -Banco $Banco -Raiz $Raiz -BackupDir $BackupDir
Info "estado anterior salvo em backup."

npx tsx scripts/piloto-real/criar-banco-piloto.ts --piloto $Banco --snapshot $Snapshot --snapshot-id $SnapshotId --recriar --confirmo $Banco 2>&1 |
  Where-Object { $_ -notmatch '^\[banco-piloto\]   \[' } | Tee-Object -FilePath (Join-Path $ev "reset-banco-piloto-$carimbo.txt") | Out-Host
if ($LASTEXITCODE -ne 0) { throw "recriacao do banco falhou." }

$sqlite = Join-Path $Raiz "runtime\dados\piloto-auth.sqlite"
if (Test-Path $sqlite) {
  $origem = ExigirCaminhoInterno $sqlite $Raiz
  $destino = ExigirCaminhoInterno (Join-Path $BackupDir "piloto-auth-ANTES-DO-RESET-$carimbo.sqlite") $BackupDir
  Move-Item -LiteralPath $origem -Destination $destino
  Remove-Item -Force -ErrorAction SilentlyContinue "$sqlite.writelock"
}
$arquivoSegredos = Join-Path $Raiz "runtime\segredos\antes-reset-$carimbo"
$null = ExigirCaminhoInterno $arquivoSegredos $Raiz
New-Item -ItemType Directory -Path $arquivoSegredos | Out-Null
foreach ($f in @("admin-inicial.segredo", "admin-atual.segredo", "tecnicos.json", "reinicio.json", "restauracao.json")) {
  $p = Join-Path $Raiz "runtime\segredos\$f"
  if (Test-Path $p) {
    $a = Get-Acl $p; $a.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule("$env:USERDOMAIN\$env:USERNAME", "FullControl", "Allow"))); Set-Acl $p $a
    $origem = ExigirCaminhoInterno $p $Raiz
    $destino = ExigirCaminhoInterno (Join-Path $arquivoSegredos $f) $Raiz
    Move-Item -LiteralPath $origem -Destination $destino
  }
}
Info "autenticacao do piloto zerada (SQLite e segredos anteriores arquivados em diretorios restritos)."

node scripts/piloto-real/release/configurar.mjs --renovar-admin --rotacionar-sessao
ExigirSucesso 'configuracao'
$rebaixado = Join-Path $Repo "scripts\piloto-real\rebaixado.ps1"
& powershell.exe -NoProfile -NonInteractive -File $rebaixado -Comando "npx tsx scripts/piloto-real/detectar-onda.ts --planejar --onda 1 --tamanho $TamanhoOnda --minimo $MinimoPorEstrato --semente ${SnapshotId}:onda-1 --justificativa `"Primeira onda controlada do piloto real (reset para uso humano): amostra estratificada por classe de qualidade.`" --confirmo-onda 1" -Saida (Join-Path $ev "reset-onda1-planejar-$carimbo.txt") -TimeoutSeg 600
if ($LASTEXITCODE -ne 0) { throw "planejamento da onda falhou." }
& powershell.exe -NoProfile -NonInteractive -File $rebaixado -Comando "npx tsx scripts/piloto-real/detectar-onda.ts --executar --onda 1 --lote 6" -Saida (Join-Path $ev "reset-onda1-carregar-$carimbo.txt") -TimeoutSeg 600
if ($LASTEXITCODE -ne 0) { throw "carga da onda falhou." }
Info "onda 1 replanejada (mesma semente) e carregada."

& powershell.exe -NoProfile -NonInteractive -File .\scripts\piloto-real\release\iniciar.ps1
ExigirSucesso 'partida'
node scripts/piloto-real/release/smoke.mjs
ExigirSucesso 'smoke'
Info "reset concluido. Senha inicial do admin: runtime\segredos\admin-inicial.segredo (entregar UMA vez; troca obrigatoria)."
