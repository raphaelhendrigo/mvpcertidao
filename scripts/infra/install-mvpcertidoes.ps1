#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Instala SQL Server 2022 EXPRESS, instancia nomeada MVPCERTIDOES (auth Windows),
  para a persistencia propria do MVP (AF-13 / ADR-020). NAO toca a base etcm.

.DESCRIPTION
  Executar em PowerShell ELEVADO. Idempotente onde possivel. Sem segredo (auth
  Windows). Requer que o instalador oficial "SQL2022-SSEI-Expr.exe" ja tenha sido
  baixado da pagina oficial da Microsoft para -SetupDir.

.NOTES
  Pagina oficial (baixar SSEI Express manualmente):
  https://www.microsoft.com/sql-server/sql-server-downloads
#>
param(
  [string]$SetupDir = "C:\sqlsetup",
  [string]$IniPath  = "C:\sqlsetup\MVPCERTIDOES.ini",
  [string]$Instance = "MVPCERTIDOES",
  [int]$Port        = 14333
)
$ErrorActionPreference = "Stop"

function Info($m) { Write-Host "[install] $m" -ForegroundColor Cyan }
function Warn($m) { Write-Host "[install] $m" -ForegroundColor Yellow }

# 0) Gates de seguranca -------------------------------------------------------
$cs = Get-CimInstance Win32_ComputerSystem
if ($cs.DomainRole -in 4,5) { throw "Host e controlador de dominio: ABORTAR (nao instalar)." }
$free = (Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'").FreeSpace/1GB
if ($free -lt 15) { throw "Menos de 15 GB livres em C: ($([math]::Round($free,1)) GB). ABORTAR." }
if (Get-Service "MSSQL`$$Instance" -ErrorAction SilentlyContinue) {
  Warn "Instancia $Instance ja existe. Pulando instalacao do engine."
  $engineJaInstalado = $true
} else { $engineJaInstalado = $false }

New-Item -ItemType Directory -Force $SetupDir | Out-Null

# 1) ODBC Driver 18 (auth Windows do app via msnodesqlv8) ---------------------
$odbc = Get-OdbcDriver -ErrorAction SilentlyContinue | Where-Object Name -eq "ODBC Driver 18 for SQL Server"
if (-not $odbc) {
  Info "Instalando ODBC Driver 18 (winget)..."
  winget install --id Microsoft.msodbcsql.18 -e --accept-source-agreements --accept-package-agreements
} else { Info "ODBC Driver 18 ja presente." }

if (-not $engineJaInstalado) {
  # 2) Validar SSEI baixado ----------------------------------------------------
  $ssei = Join-Path $SetupDir "SQL2022-SSEI-Expr.exe"
  if (-not (Test-Path $ssei)) {
    throw "Baixe o instalador oficial 'SQL2022-SSEI-Expr.exe' (pagina Express da Microsoft) para $SetupDir e rode novamente."
  }
  Info "Hash SHA256 do SSEI (registrar no diario):"
  (Get-FileHash $ssei -Algorithm SHA256).Hash

  # 3) Baixar midia Core + extrair --------------------------------------------
  Info "Baixando midia Core do Express (pode demorar)..."
  & $ssei /ACTION=Download /MEDIATYPE=Core /MEDIAPATH=$SetupDir /QUIET
  $expr = Get-ChildItem $SetupDir -Filter "SQLEXPR*_x64_*.exe" | Select-Object -First 1
  if (-not $expr) { throw "Nao encontrei o pacote SQLEXPR extraido em $SetupDir." }
  Info "Extraindo $($expr.Name)..."
  & $expr.FullName /q /x:"$SetupDir\expr"

  # 4) Instalar a instancia com o ConfigurationFile ---------------------------
  if (-not (Test-Path $IniPath)) { throw "ConfigurationFile nao encontrado: $IniPath" }
  Info "Instalando instancia $Instance (Express, auth Windows)..."
  & "$SetupDir\expr\setup.exe" /ConfigurationFile=$IniPath /IACCEPTSQLSERVERLICENSETERMS /QS
}

# 5) Porta TCP estatica + restart --------------------------------------------
$verKey = Get-ChildItem "HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server" |
          Where-Object { $_.PSChildName -match "^MSSQL\d+\.$Instance$" } | Select-Object -First 1
if (-not $verKey) { throw "Nao localizei a chave de rede da instancia $Instance." }
$tcp = "$($verKey.PSPath)\MSSQLServer\SuperSocketNetLib\Tcp\IPAll"
Set-ItemProperty $tcp -Name TcpPort -Value "$Port"
Set-ItemProperty $tcp -Name TcpDynamicPorts -Value ""
Info "Porta estatica $Port configurada. Reiniciando servico..."
Restart-Service "MSSQL`$$Instance"

# 6) Verificacao --------------------------------------------------------------
Get-Service "MSSQL`$$Instance" | Format-Table -AutoSize
$listen = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object LocalPort -eq $Port
if ($listen) { Info "OK: instancia escutando em localhost,$Port." }
else { Warn "Servico no ar, mas porta $Port nao aparece em LISTEN ainda; confira o SQL Server Configuration Manager." }

Info "Concluido. Proximo: provisionar o banco com scripts\sql\appdb-provision.sql"
Info "  sqlcmd -S localhost,$Port -E -b -i scripts\sql\appdb-provision.sql -v AppWindowsLogin=""WKS-RAMON\mvpapp"""
