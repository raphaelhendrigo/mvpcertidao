<#
.SYNOPSIS
  Entrada PowerShell para "mvp-start-homolog" (Fase 2 - controle operacional).
.DESCRIPTION
  A logica vive em mvp-start-homolog.mjs para haver UMA fonte de verdade e para que as
  funcoes de identificacao de processo sejam testadas por unidade.
  Este arquivo e apenas o atalho para quem trabalha no PowerShell.
  Equivalente: npm run homolog:start
.NOTES
  NAO encerra processos node genericos: apenas os deste repositorio.
#>
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Args)
$raiz = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
& node (Join-Path $PSScriptRoot "mvp-start-homolog.mjs") @Args
exit $LASTEXITCODE
