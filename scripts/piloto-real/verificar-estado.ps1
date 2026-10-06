<#
.SYNOPSIS
  Diagnostico SOMENTE LEITURA, sem .env, senha, linhas pessoais ou login em claro.
  Padrao: agregados sob piloto_runtime. -Reconciliar: exige leitura do snapshot
  e compara as sete tabelas por EXCEPT bidirecional, sem imprimir linhas.
#>
param([switch]$Reconciliar, [string]$Saida = '')
$ErrorActionPreference = 'Stop'
$banco = 'mvp_certidoes_piloto_real_202609'
$snapshot = 'mvp_certidoes_snapshot_real_20260923'
$cn = New-Object System.Data.SqlClient.SqlConnection("Server=localhost,14333;Database=$banco;Integrated Security=SSPI;Encrypt=False;Connect Timeout=10;Application Name=MVP piloto somente leitura")
function Linhas([string]$Sql) {
  $cmd = $cn.CreateCommand(); $cmd.CommandText = $Sql; $cmd.CommandTimeout = 60
  $dt = New-Object System.Data.DataTable
  $dt.Load($cmd.ExecuteReader())
  foreach ($row in $dt.Rows) {
    $r = [ordered]@{}
    foreach ($col in $dt.Columns) { $v = $row[$col.ColumnName]; $r[$col.ColumnName] = if ($v -is [DBNull]) { $null } elseif ($v -is [DateTime]) { $v.ToString('yyyy-MM-ddTHH:mm:ss.fff') + 'Z' } else { $v } }
    [pscustomobject]$r
  }
}
try {
  $cn.Open()
  $alvo = @(Linhas "SELECT DB_NAME() banco,CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)) instancia")[0]
  if ($alvo.banco -cne $banco -or $alvo.instancia -cne 'MVPCERTIDOES') { throw 'Alvo inesperado.' }
  $res = [ordered]@{ verificadoEm = (Get-Date).ToUniversalTime().ToString('o'); banco = $banco }
  $res.conexao = @(Linhas "SELECT IS_SRVROLEMEMBER('sysadmin') sysadmin,IS_ROLEMEMBER('db_owner') dbOwner")[0]
  try { $null = Linhas 'SELECT COUNT_BIG(*) n FROM mvp_certidoes_lab.dq.curadoria_casos'; $res.conexaoLeLab = $true } catch { $res.conexaoLeLab = $false }
  if ($Reconciliar) {
    $res.snapshot = @(Linhas "SELECT state_desc estado,is_read_only somenteLeitura FROM sys.databases WHERE name=N'$snapshot'")[0]
    $tabelas = @('dq.saneamento_runs','dq.saneamento_metrics','dq.saneamento_evidencias','dq.saneamento_revisao_manual','dq.saneamento_feedback_validacao','curated.saneamento_pj_canonica','curated.saneamento_pj_alias')
    $res.reconciliacao = @(
      foreach ($t in $tabelas) {
        $colunas = @(Linhas "SELECT QUOTENAME(name) nome FROM sys.columns WHERE object_id=OBJECT_ID(N'$t') AND is_computed=0 ORDER BY column_id")
        $lista = ($colunas | ForEach-Object { $_.nome }) -join ','
        if (-not $lista) { throw 'Tabela de reconciliacao ausente.' }
        Linhas "SELECT N'$t' tabela,(SELECT COUNT_BIG(*) FROM [$snapshot].$t) origem,(SELECT COUNT_BIG(*) FROM $t) destino,(SELECT COUNT_BIG(*) FROM (SELECT $lista FROM [$snapshot].$t EXCEPT SELECT $lista FROM $t) a) somenteOrigem,(SELECT COUNT_BIG(*) FROM (SELECT $lista FROM $t EXCEPT SELECT $lista FROM [$snapshot].$t) b) somenteDestino"
      }
    )
    if ($res.reconciliacao | Where-Object { $_.origem -ne $_.destino -or $_.somenteOrigem -ne 0 -or $_.somenteDestino -ne 0 }) { throw 'Reconciliacao divergente.' }
  }
  $null = Linhas "EXECUTE AS USER=N'piloto_runtime'; SELECT 1 ok"
  $res.efetiva = @(Linhas "SELECT USER_NAME() usuario,IS_ROLEMEMBER('db_owner') dbOwner,HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CONTROL') controle")[0]
  try { $null = Linhas 'SELECT COUNT_BIG(*) n FROM mvp_certidoes_lab.dq.curadoria_casos'; $res.efetivaLeLab = $true } catch { $res.efetivaLeLab = $false }
  $res.casos = @(Linhas 'SELECT fila,estado,COUNT(*) total FROM dq.curadoria_casos GROUP BY fila,estado')
  $res.contagens = @(Linhas 'SELECT (SELECT COUNT(*) FROM dq.curadoria_decisoes) decisoes,(SELECT COUNT(*) FROM curated.publicacao) publicacoes,(SELECT COUNT(*) FROM dq.curadoria_propostas) propostas,(SELECT COUNT(*) FROM app.curadoria_principal) principais,(SELECT COUNT(*) FROM audit.piloto_acesso_caso) acessos')[0]
  $res.estratos = @(Linhas 'SELECT estrato,COUNT(*) total FROM piloto.onda_item GROUP BY estrato ORDER BY estrato')
  $res.proveniencia = @(Linhas 'SELECT snapshot_id,data_corte_dados,coletado_em,estado,JSON_VALUE(cobertura_json,''$.entidadesUltimoRun'') entidades FROM piloto.snapshot_registro')
  $res.migracao = @(Linhas "SELECT migration_id FROM audit.schema_migrations WHERE migration_id=N'0010_piloto_real'")
  $json = $res | ConvertTo-Json -Depth 8
  if ($Saida) { $json | Set-Content -LiteralPath $Saida -Encoding UTF8 }
  $json
} finally { $cn.Close() }
