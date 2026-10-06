/** Somente metadados e agregados; nunca imprime identificadores ou nomes. */
import {executeReadOnlyQuery,closeSqlPool,getSqlServerDiagnostic} from "../../src/server/db/sqlServer";

async function main() {
  const diagnostico=getSqlServerDiagnostic();
  console.log(JSON.stringify({fonte:{host:diagnostico.host,port:diagnostico.port,database:diagnostico.database,authMode:diagnostico.authMode,readonly:diagnostico.readonly}}));
  try {
    const identidade=await executeReadOnlyQuery(`SELECT DB_NAME() banco,IS_SRVROLEMEMBER('sysadmin') sysadmin,IS_ROLEMEMBER('db_owner') dbOwner`);
    const colunas=await executeReadOnlyQuery(`SELECT TABLE_SCHEMA esquema,TABLE_NAME tabela,COLUMN_NAME coluna,DATA_TYPE tipo,CHARACTER_MAXIMUM_LENGTH comprimento FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA=N'comum' AND TABLE_NAME IN(N'pessoa',N'pessoa_juridica',N'pessoa_fisica') ORDER BY TABLE_NAME,ORDINAL_POSITION`);
    console.log(JSON.stringify({conectado:true,identidade,colunas}));
    const agregados=await executeReadOnlyQuery(`SELECT COUNT_BIG(*) linhas,COUNT_BIG(DISTINCT pj.cod_pessoa) chaves,
      SUM(CASE WHEN pj.cnpj IS NOT NULL AND LEN(LTRIM(RTRIM(CONVERT(nvarchar(100),pj.cnpj))))>0 THEN 1 ELSE 0 END) cnpjPreenchido,
      SUM(CASE WHEN pe.cod IS NOT NULL THEN 1 ELSE 0 END) ligadosPessoa,
      MAX(LEN(pe.nome)) maxComprimentoNome
      FROM comum.pessoa_juridica pj LEFT JOIN comum.pessoa pe ON pe.cod=pj.cod_pessoa`);
    console.log(JSON.stringify({agregados}));
  } catch {
    console.log(JSON.stringify({fonteIntegralAcessivel:false,erro:"CONEXAO_OU_CONTRATO_INDISPONIVEL",semValoresCadastrais:true}));
    process.exitCode=2;
  } finally {await closeSqlPool();}
}
void main();
