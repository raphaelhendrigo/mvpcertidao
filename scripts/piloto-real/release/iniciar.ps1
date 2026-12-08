<#
.SYNOPSIS
  Inicia o piloto real (release atual ou -Release <sha12>) com o token REBAIXADO.

.DESCRIPTION
  Processo do usuario, sem servico Windows, sem tarefa agendada, sem mudar firewall.
  O lancador da PROPRIA release (codigo revisado daquele commit) sobe o servidor
  destacado; a saida do lancador vai para runtime\logs\iniciar-<data>.txt.
  Idempotente: com o piloto ja no ar, o lancador recusa e nada muda.
#>
param(
  [string]$Release = "",
  [string]$Raiz = "C:\Users\20386\certidao\piloto-real"
)
$ErrorActionPreference = "Stop"
$releases = Get-Content (Join-Path $Raiz "runtime\config\releases.json") -Raw | ConvertFrom-Json
$sha = if ($Release -ne "") { $Release } else { $releases.atual }
if (-not $sha) { throw "Nenhuma release instalada." }
$dir = Join-Path $Raiz "releases\$sha"
$lancador = Join-Path $dir "scripts\piloto-real\release\lancador.mjs"
if (-not (Test-Path $lancador)) { throw "Release $sha sem lancador." }
$saida = Join-Path $Raiz ("runtime\logs\iniciar-" + (Get-Date).ToString("yyyyMMdd-HHmmss") + ".txt")
$rebaixado = Join-Path $dir "scripts\piloto-real\rebaixado.ps1"
& $rebaixado -Comando "node `"$lancador`" --release $sha" -Saida $saida -Diretorio $dir -TimeoutSeg 180
exit $LASTEXITCODE
