# Funcoes puras de validacao; dot-source nao abre banco nem altera arquivos.
function ExigirCaminhoInterno([string]$Caminho, [string]$Diretorio) {
  $base = [IO.Path]::GetFullPath($Diretorio).TrimEnd('\')
  $alvo = [IO.Path]::GetFullPath($Caminho)
  if (-not $alvo.StartsWith($base + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Caminho fora do diretorio autorizado.' }
  $atual = $alvo
  while ($atual) {
    if (Test-Path -LiteralPath $atual) {
      if ((Get-Item -LiteralPath $atual -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse point recusado no caminho.' }
    }
    $atual = [IO.Path]::GetDirectoryName($atual)
  }
  return $alvo
}

function ValidarBackupPiloto($Registro, [string]$BancoEsperado, [string]$Diretorio) {
  if ($Registro.banco -cne $BancoEsperado -or $Registro.verifyOnly -ne 'OK') { throw 'Backup de outro banco ou sem VERIFYONLY.' }
  foreach ($par in @(@('bak', 'bakSha256'), @('sqlite', 'sqliteSha256'))) {
    $arquivo = $Registro.($par[0]); $hash = $Registro.($par[1])
    if (-not $arquivo -or $hash -notmatch '^[a-f0-9]{64}$') { throw 'Backup incompleto: SQL e autenticacao sao obrigatorios.' }
    $alvo = ExigirCaminhoInterno $arquivo $Diretorio
    if ((Get-FileHash -LiteralPath $alvo -Algorithm SHA256).Hash -ine $hash) { throw 'Hash de backup divergente.' }
  }
  if (-not $Registro.contagens) { throw 'Backup sem contagens de reconciliacao.' }
}

function ExigirPilotoParado([string]$Raiz) {
  if (Get-NetTCPConnection -State Listen -LocalPort 8099 -ErrorAction SilentlyContinue) { throw 'Piloto na porta 8099: pare-o antes da operacao.' }
  $arquivo = Join-Path $Raiz 'runtime\piloto.pid.json'
  if (Test-Path -LiteralPath $arquivo) {
    $registro = Get-Content -LiteralPath $arquivo -Raw | ConvertFrom-Json
    if ($registro.pid -and (Get-Process -Id $registro.pid -ErrorAction SilentlyContinue)) { throw 'PID do piloto ainda ativo.' }
  }
}
