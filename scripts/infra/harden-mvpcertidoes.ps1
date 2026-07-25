#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Endurecimento da instancia MVPCERTIDOES (AF-13 / ADR-020, Fase 6): separa a
  identidade ADMINISTRADOR/MIGRATOR da identidade da APLICACAO.

.DESCRIPTION
  ACHADO que motiva este script: o SQL Server Setup provisionou a conta que
  executou a instalacao (TCM\20386) como membro DIRETO de `sysadmin`, alem do
  grupo BUILTIN\Administradores. Com isso, a aplicacao — que roda NAO elevada sob
  a mesma conta Windows — recebia sysadmin, violando o menor privilegio.

  A separacao pretendida so funciona pelo GRUPO: o token de um processo NAO
  elevado carrega BUILTIN\Administradores como SID "DENY ONLY" (filtro da UAC),
  logo NAO recebe sysadmin; um processo ELEVADO carrega o grupo habilitado e
  recebe sysadmin. Este script remove a associacao DIRETA e deixa apenas a do
  grupo, com verificacao ANTES e DEPOIS e ROLLBACK automatico.

  Tambem: tira a propriedade do banco da identidade da aplicacao (passa para
  `sa`, que fica DESABILITADO), cria o usuario da aplicacao com menor privilegio
  e fecha o acesso `guest`.

  Idempotente. SEM SEGREDO.
#>
param(
  [string]$Server   = "localhost,14333",
  [string]$Database = "mvp_certidoes_lab",
  [string]$AppLogin = "$env:USERDOMAIN\$env:USERNAME",
  [string]$LogPath  = "$env:USERPROFILE\sqlsetup\harden-mvpcertidoes.log"
)
$ErrorActionPreference = "Stop"
Start-Transcript -Path $LogPath -Append | Out-Null

function Info($m) { Write-Host "[harden] $m" -ForegroundColor Cyan }
function Warn($m) { Write-Host "[harden] $m" -ForegroundColor Yellow }

function New-Cn([string]$db) {
  $cn = New-Object System.Data.SqlClient.SqlConnection(
    "Server=$Server;Database=$db;Integrated Security=SSPI;Encrypt=False;Connect Timeout=30;Application Name=mvp-af13-harden")
  $cn.Open(); return $cn
}
function Exec([string]$db, [string]$sql) {
  $cn = New-Cn $db
  try {
    foreach ($b in ($sql -split '(?im)^\s*GO\s*$')) {
      $t = $b.Trim(); if ($t -eq "") { continue }
      $c = $cn.CreateCommand(); $c.CommandText = $t; $c.CommandTimeout = 120; [void]$c.ExecuteNonQuery()
    }
  } finally { $cn.Close() }
}
function Scalar([string]$db, [string]$sql) {
  $cn = New-Cn $db
  try { $c = $cn.CreateCommand(); $c.CommandText = $sql; return $c.ExecuteScalar() } finally { $cn.Close() }
}

try {
  Info "Alvo: $Server / $Database  |  identidade da aplicacao: $AppLogin"

  # 0) Guarda: jamais rodar contra a base institucional.
  $dbAtual = Scalar $Database "SELECT DB_NAME()"
  if ($dbAtual -eq 'etcm') { throw "BLOQUEADO: alvo e a base institucional etcm." }
  $inst = Scalar 'master' "SELECT CAST(SERVERPROPERTY('InstanceName') AS nvarchar(50))"
  if ($inst -ne 'MVPCERTIDOES') { throw "BLOQUEADO: instancia '$inst' nao e MVPCERTIDOES." }

  # 1) Confirmar que ESTA sessao elevada e sysadmin PELO GRUPO (nao so pelo login direto).
  $viaGrupo = Scalar 'master' @"
SELECT CASE WHEN EXISTS (
  SELECT 1 FROM sys.login_token
  WHERE name = 'BUILTIN\Administradores' AND usage = 'GRANT OR DENY'
) OR EXISTS (
  SELECT 1 FROM sys.login_token
  WHERE name = 'BUILTIN\Administrators' AND usage = 'GRANT OR DENY'
) THEN 1 ELSE 0 END
"@
  if ([int]$viaGrupo -ne 1) {
    throw "ABORTADO: esta sessao NAO tem o grupo Administradores habilitado no token. " +
          "Rode em PowerShell ELEVADO; sem isso, remover o sysadmin direto deixaria a instancia sem administrador."
  }
  Info "OK: sessao elevada tem sysadmin pelo grupo BUILTIN\Administradores."

  # 2) Dono do banco deixa de ser a identidade da aplicacao (vai para sa, desabilitado).
  $dono = Scalar 'master' "SELECT SUSER_SNAME(owner_sid) FROM sys.databases WHERE name = '$Database'"
  if ($dono -ne 'sa') {
    Info "Transferindo a propriedade de $Database de '$dono' para 'sa' (login desabilitado)..."
    Exec 'master' "ALTER AUTHORIZATION ON DATABASE::[$Database] TO [sa];"
  } else { Info "Propriedade do banco ja e de 'sa'." }

  # 3) Usuario da aplicacao com MENOR PRIVILEGIO.
  Info "Provisionando usuario da aplicacao com menor privilegio..."
  Exec $Database @"
IF SUSER_ID(N'$AppLogin') IS NULL CREATE LOGIN [$AppLogin] FROM WINDOWS;
GO
IF DATABASE_PRINCIPAL_ID(N'$AppLogin') IS NULL CREATE USER [$AppLogin] FOR LOGIN [$AppLogin];
GO
GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::app     TO [$AppLogin];
GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::dq      TO [$AppLogin];
GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::stage   TO [$AppLogin];
GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::curated TO [$AppLogin];
GRANT SELECT, INSERT                 ON SCHEMA::audit   TO [$AppLogin];
GO
-- Auditoria e APPEND-ONLY para a aplicacao: sem UPDATE/DELETE.
DENY UPDATE, DELETE ON SCHEMA::audit TO [$AppLogin];
-- A aplicacao nao administra o banco nem cria objetos.
DENY ALTER ANY SCHEMA, CREATE TABLE, CREATE VIEW, CREATE PROCEDURE, CREATE FUNCTION TO [$AppLogin];
DENY BACKUP DATABASE, BACKUP LOG TO [$AppLogin];
GO
-- Fecha o acesso anonimo ao banco.
IF EXISTS (SELECT 1 FROM sys.database_principals WHERE name = 'guest' AND has_dbaccess(name) = 1)
    REVOKE CONNECT FROM guest;
GO
"@

  # 4) Revisar acesso generico BUILTIN\Users (reversivel: REVOKE, nao DROP).
  foreach ($g in 'BUILTIN\Usuários', 'BUILTIN\Users') {
    $existe = Scalar 'master' "SELECT COUNT(*) FROM sys.server_principals WHERE name = N'$g'"
    if ([int]$existe -gt 0) {
      Info "Revogando CONNECT SQL de $g (acesso generico desnecessario)."
      Exec 'master' "REVOKE CONNECT SQL FROM [$g];"
    }
  }

  # 5) Remover a associacao DIRETA de sysadmin da identidade da aplicacao.
  $direto = Scalar 'master' @"
SELECT COUNT(*) FROM sys.server_role_members m
JOIN sys.server_principals p ON p.principal_id = m.member_principal_id
JOIN sys.server_principals r ON r.principal_id = m.role_principal_id
WHERE r.name = 'sysadmin' AND p.name = N'$AppLogin'
"@
  if ([int]$direto -gt 0) {
    Info "Removendo [$AppLogin] da role sysadmin (associacao DIRETA)..."
    Exec 'master' "ALTER SERVER ROLE sysadmin DROP MEMBER [$AppLogin];"

    # 6) Verificacao pos-mudanca EM NOVA CONEXAO elevada; rollback se perdemos o controle.
    $aindaSysadmin = Scalar 'master' "SELECT IS_SRVROLEMEMBER('sysadmin')"
    if ([int]$aindaSysadmin -ne 1) {
      Warn "PERDA DE ACESSO detectada: reassociando [$AppLogin] a sysadmin (ROLLBACK)."
      Exec 'master' "ALTER SERVER ROLE sysadmin ADD MEMBER [$AppLogin];"
      throw "ABORTADO com rollback: sem o membro direto, a sessao elevada perderia sysadmin."
    }
    Info "OK: sessao elevada continua sysadmin pelo grupo; associacao direta removida."
  } else { Info "Associacao direta de sysadmin ja estava removida." }

  # 7) Relatorio final (sem segredo).
  Info "--- estado final ---"
  Info "membros de sysadmin:"
  $cn = New-Cn 'master'
  $c = $cn.CreateCommand()
  $c.CommandText = @"
SELECT p.name FROM sys.server_role_members m
JOIN sys.server_principals p ON p.principal_id = m.member_principal_id
JOIN sys.server_principals r ON r.principal_id = m.role_principal_id
WHERE r.name = 'sysadmin' ORDER BY p.name
"@
  $r = $c.ExecuteReader(); while ($r.Read()) { Write-Host "   - $($r.GetValue(0))" }
  $r.Close(); $cn.Close()
  Info "dono de ${Database}: $(Scalar 'master' "SELECT SUSER_SNAME(owner_sid) FROM sys.databases WHERE name='$Database'")"
  Info "Fim: $(Get-Date -Format s)"
}
catch {
  Write-Host "[harden] ERRO: $($_.Exception.Message)" -ForegroundColor Red
  Stop-Transcript | Out-Null
  exit 1
}
Stop-Transcript | Out-Null
exit 0
