<#
.SYNOPSIS
  Executa um comando com o token REBAIXADO (runas /trustlevel:0x20000) e espera o fim.

.DESCRIPTION
  O terminal do operador e elevado (identidade de MIGRACAO, sysadmin por heranca do grupo
  Administradores). O runtime do piloto NAO pode ser sysadmin: a guarda recusa. Este
  utilitario roda o comando com o grupo Administradores marcado como "somente negar",
  que e exatamente a identidade de runtime (TCM\<usuario> sem privilegio de servidor).

  Com /trustlevel, o processo filho HERDA o ambiente deste processo (verificado em
  06/10/2026 com variavel inocua; com /env o runas falha). -Variaveis grava valores DENTRO
  do .cmd temporario, por isso e recusado para nomes de segredo: segredo efemero vai como
  variavel de ambiente do chamador ($env:X='...'; ...; Remove-Item Env:X), nunca no .cmd.

.EXAMPLE
  .\rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/provar-isolamento.ts" -Saida C:\...\saida.txt
#>
param(
  [Parameter(Mandatory = $true)][string]$Comando,
  [Parameter(Mandatory = $true)][string]$Saida,
  [hashtable]$Variaveis = @{},
  [string]$Diretorio = "C:\Users\20386\certidao\mvp-certidoes-etcm",
  [int]$TimeoutSeg = 900,
  [switch]$SemEsperar
)
$ErrorActionPreference = "Stop"
$tmp = Join-Path ([System.IO.Path]::GetDirectoryName($Saida)) ("rebaixado-" + [guid]::NewGuid().ToString("N").Substring(0, 8) + ".cmd")
$fim = "$Saida.exit"
Remove-Item -Force -ErrorAction SilentlyContinue $fim
$linhas = @("@echo off", "cd /d `"$Diretorio`"")
foreach ($k in $Variaveis.Keys) {
  if ($k -notmatch '^[A-Z0-9_]+$') { throw "Nome de variavel invalido: $k" }
  if ($k -match 'SENHA|SECRET|PASSWORD|TOKEN') { throw "Segredo nao pode ir em -Variaveis (seria gravado no .cmd): $k" }
  $linhas += "set `"$k=$($Variaveis[$k])`""
}
$linhas += "call $Comando > `"$Saida`" 2>&1"
$linhas += "echo %ERRORLEVEL% > `"$fim`""
Set-Content -Path $tmp -Value $linhas -Encoding ascii
runas /trustlevel:0x20000 "`"$tmp`"" | Out-Null
if ($SemEsperar) { return }
$limite = (Get-Date).AddSeconds($TimeoutSeg)
while (-not (Test-Path $fim)) {
  if ((Get-Date) -gt $limite) { Remove-Item -Force -ErrorAction SilentlyContinue $tmp; throw "Tempo esgotado esperando o comando rebaixado." }
  Start-Sleep -Milliseconds 500
}
Start-Sleep -Milliseconds 300
Remove-Item -Force -ErrorAction SilentlyContinue $tmp
$codigo = [int]((Get-Content $fim -Raw).Trim())
Get-Content $Saida
exit $codigo
