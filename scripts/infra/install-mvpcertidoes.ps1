#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Instala e provisiona o SQL Server 2022 EXPRESS, instancia nomeada MVPCERTIDOES
  (autenticacao Windows), para a persistencia PROPRIA do MVP (AF-13 / ADR-020).
  NAO toca a base institucional `etcm` (remota, SOMENTE LEITURA).

.DESCRIPTION
  Executar em PowerShell ELEVADO. Idempotente. SEM SEGREDO (auth Windows).
  Trabalha OFFLINE: espera que a midia oficial ja tenha sido baixada e verificada
  para -SetupDir (SQL2022-SSEI-Expr.exe -> SQLEXPR_x64_*.exe -> pasta expr\).

  Etapas: gates -> ODBC Driver -> engine -> porta TCP fixa -> restart ->
          max server memory -> provisionamento (banco + schemas + login do app).

  Separacao de identidades por UAC (ver ADR-020): sysadmin = BUILTIN\Administrators.
  O app roda NAO elevado => o SID de Administrators vira deny-only => sem sysadmin.

.NOTES
  Origem oficial da midia (registrar hash no diario tecnico):
  https://www.microsoft.com/en-us/download/details.aspx?id=104781
#>
param(
  [string]$SetupDir  = "$env:USERPROFILE\sqlsetup",
  [string]$IniPath   = "$env:USERPROFILE\sqlsetup\MVPCERTIDOES.ini",
  [string]$Instance  = "MVPCERTIDOES",
  [int]   $Port      = 14333,
  [int]   $MaxMemMb  = 4096,
  # Identidade Windows sob a qual a APLICACAO roda (NAO elevada, menor privilegio).
  [string]$AppWindowsLogin = "$env:USERDOMAIN\$env:USERNAME",
  [string]$ProvisionSql = "",
  [string]$LogPath   = "$env:USERPROFILE\sqlsetup\install-mvpcertidoes.log"
)
$ErrorActionPreference = "Stop"
Start-Transcript -Path $LogPath -Append | Out-Null

function Info($m) { Write-Host "[install] $m" -ForegroundColor Cyan }
function Warn($m) { Write-Host "[install] $m" -ForegroundColor Yellow }

try {
  Info "Inicio: $(Get-Date -Format s)  host=$env:COMPUTERNAME  instancia=$Instance"

  # 0) Gates de seguranca -----------------------------------------------------
  $cs = Get-CimInstance Win32_ComputerSystem
  if ($cs.DomainRole -in 4,5) { throw "Host e CONTROLADOR DE DOMINIO: ABORTAR (nao instalar)." }
  $free = (Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'").FreeSpace/1GB
  if ($free -lt 15) { throw "Menos de 15 GB livres em C: ($([math]::Round($free,1)) GB). ABORTAR." }
  Info "Gates OK (nao e DC; $([math]::Round($free,1)) GB livres)."

  $svcName = "MSSQL`$$Instance"
  $engineJaInstalado = [bool](Get-Service $svcName -ErrorAction SilentlyContinue)
  if ($engineJaInstalado) { Warn "Instancia $Instance ja existe - pulando instalacao do engine." }

  # 1) ODBC Driver (necessario ao msnodesqlv8 com auth Windows) ---------------
  $odbc18 = Get-OdbcDriver -ErrorAction SilentlyContinue | Where-Object Name -like "ODBC Driver 1[89] for SQL Server"
  if (-not $odbc18) {
    $msi = Join-Path $SetupDir "msodbcsql.msi"
    if (Test-Path $msi) {
      Info "Instalando ODBC Driver a partir de $msi ..."
      $p = Start-Process msiexec.exe -Wait -PassThru -ArgumentList @(
        "/i", "`"$msi`"", "/qn", "IACCEPTMSODBCSQLLICENSETERMS=YES", "ADDLOCAL=ALL"
      )
      if ($p.ExitCode -ne 0) { Warn "msiexec retornou $($p.ExitCode) - seguindo (driver legado 'SQL Server' e fallback)." }
    } else { Warn "msodbcsql.msi ausente em $SetupDir - seguindo com o driver legado 'SQL Server'." }
  } else { Info "ODBC Driver ja presente: $($odbc18.Name -join ', ')" }

  # 2) Engine -----------------------------------------------------------------
  if (-not $engineJaInstalado) {
    $setup = Join-Path $SetupDir "expr\setup.exe"
    if (-not (Test-Path $setup))   { throw "Midia nao extraida: $setup ausente. Extraia SQLEXPR_x64_*.exe com /q /x:$SetupDir\expr" }
    if (-not (Test-Path $IniPath)) { throw "ConfigurationFile nao encontrado: $IniPath" }
    Info "Instalando engine (pode levar varios minutos)..."
    $p = Start-Process $setup -Wait -PassThru -ArgumentList @("/ConfigurationFile=$IniPath","/IACCEPTSQLSERVERLICENSETERMS")
    Info "setup.exe ExitCode=$($p.ExitCode)"
    # 3010 = sucesso exigindo reboot
    if ($p.ExitCode -notin 0,3010) { throw "Instalacao falhou (ExitCode=$($p.ExitCode)). Ver logs em 'C:\Program Files\Microsoft SQL Server\160\Setup Bootstrap\Log'." }
    if ($p.ExitCode -eq 3010) { Warn "Instalacao pede REINICIO. Registrar e reiniciar em janela combinada." }
  }

  # 3) Porta TCP estatica + Named Pipes off -----------------------------------
  $verKey = Get-ChildItem "HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server" |
            Where-Object { $_.PSChildName -match "^MSSQL\d+\.$Instance$" } | Select-Object -First 1
  if (-not $verKey) { throw "Nao localizei a chave de rede da instancia $Instance." }
  $tcpAll = Join-Path $verKey.PSPath "MSSQLServer\SuperSocketNetLib\Tcp\IPAll"
  Set-ItemProperty $tcpAll -Name TcpPort -Value "$Port"
  Set-ItemProperty $tcpAll -Name TcpDynamicPorts -Value ""
  Set-ItemProperty (Join-Path $verKey.PSPath "MSSQLServer\SuperSocketNetLib\Tcp") -Name Enabled -Value 1
  try { Set-ItemProperty (Join-Path $verKey.PSPath "MSSQLServer\SuperSocketNetLib\Np") -Name Enabled -Value 0 } catch { Warn "Named Pipes: $($_.Exception.Message)" }
  Info "Porta estatica $Port aplicada (portas dinamicas desligadas; Named Pipes off)."

  # SQL Browser permanece desabilitado (conectar sempre por localhost,$Port).
  $browser = Get-Service SQLBrowser -ErrorAction SilentlyContinue
  if ($browser -and $browser.Status -eq 'Running') { Warn "SQLBrowser esta rodando - o plano preve DESABILITADO." }

  Info "Reiniciando servico $svcName ..."
  Restart-Service $svcName -Force
  (Get-Service $svcName) | Format-Table Name,Status,StartType -AutoSize | Out-String | Write-Host

  # 4) Configuracao da instancia + provisionamento ----------------------------
  $server = "localhost,$Port"
  function Invoke-Sql([string]$sql, [string]$database = "master") {
    $cn = New-Object System.Data.SqlClient.SqlConnection(
      "Server=$server;Database=$database;Integrated Security=SSPI;Encrypt=False;Connect Timeout=30;Application Name=mvp-af13-install")
    $cn.Open()
    try {
      foreach ($batch in ($sql -split '(?im)^\s*GO\s*$')) {
        $t = $batch.Trim(); if ($t -eq "") { continue }
        $cmd = $cn.CreateCommand(); $cmd.CommandText = $t; $cmd.CommandTimeout = 120
        [void]$cmd.ExecuteNonQuery()
      }
    } finally { $cn.Close() }
  }

  $ver = New-Object System.Data.SqlClient.SqlConnection(
    "Server=$server;Database=master;Integrated Security=SSPI;Encrypt=False;Connect Timeout=30")
  $ver.Open()
  $c = $ver.CreateCommand()
  $c.CommandText = "SELECT CONCAT(CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(50)),' | ',CAST(SERVERPROPERTY('Edition') AS nvarchar(80)),' | ',CAST(SERVERPROPERTY('Collation') AS nvarchar(80)))"
  Info "Instancia no ar: $($c.ExecuteScalar())"
  $ver.Close()

  Info "Aplicando max server memory = $MaxMemMb MB ..."
  Invoke-Sql @"
EXEC sp_configure 'show advanced options', 1; RECONFIGURE;
EXEC sp_configure 'max server memory (MB)', $MaxMemMb; RECONFIGURE;
EXEC sp_configure 'show advanced options', 0; RECONFIGURE;
"@

  if ($ProvisionSql -eq "") {
    $ProvisionSql = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) "scripts\sql\appdb-provision.sql"
  }
  if (Test-Path $ProvisionSql) {
    Info "Provisionando banco/schemas/login do app ($AppWindowsLogin) ..."
    $sql = (Get-Content $ProvisionSql -Raw) -replace '\$\(AppWindowsLogin\)', $AppWindowsLogin
    # remover diretivas exclusivas do sqlcmd (":on error exit" etc.)
    $sql = ($sql -split "`r?`n" | Where-Object { $_ -notmatch '^\s*:' }) -join "`n"
    Invoke-Sql $sql
    Info "Provisionamento concluido."
  } else { Warn "Script de provisionamento nao encontrado: $ProvisionSql" }

  # 5) Verificacao final ------------------------------------------------------
  $listen = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object LocalPort -eq $Port
  if ($listen) { Info "OK: instancia escutando em $server." } else { Warn "Porta $Port ainda nao aparece em LISTEN." }
  Info "Nenhuma regra de firewall criada (acesso SOMENTE LOCAL), conforme o plano."
  Info "Fim: $(Get-Date -Format s)"
}
catch {
  Write-Host "[install] ERRO: $($_.Exception.Message)" -ForegroundColor Red
  Stop-Transcript | Out-Null
  exit 1
}
Stop-Transcript | Out-Null
exit 0
