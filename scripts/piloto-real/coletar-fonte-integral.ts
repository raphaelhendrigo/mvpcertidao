/** Coleta empresarial mínima em transação SERIALIZABLE somente leitura. Arquivo fora do Git. */
import fs from "node:fs";
import path from "node:path";
import {randomUUID,createHash} from "node:crypto";
import sql from "mssql";
import {getSqlPool,closeSqlPool,assertReadOnly} from "../../src/server/db/sqlServer";
import {env} from "../../src/server/config/env";
import {SQL_FONTE_INTEGRAL,hashConsultaIntegral,montarSnapshotIntegral,type LinhaIntegral} from "../../src/server/domain/consolidacao/fonteIntegral";

const argumento=(n:string)=>{const i=process.argv.indexOf(`--${n}`);return i>=0?process.argv[i+1]:undefined;};
async function main(){
  if(env.SQLSERVER_DATABASE!=="etcm"||!env.SQLSERVER_READONLY)throw new Error("INTEGRAL_FONTE_INDEVIDA");
  const raiz=path.resolve("../piloto-real/evidencias");const saida=path.resolve(argumento("saida")??"");
  const relativo=path.relative(raiz,saida);
  if(!relativo||relativo.startsWith("..")||path.isAbsolute(relativo)||fs.existsSync(saida))throw new Error("INTEGRAL_DESTINO_RESTRITO_NOVO_EXIGIDO");
  const pool=await getSqlPool();const tx=pool.transaction();let aberta=false;
  try{
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);aberta=true;
    const identidade=(await tx.request().query(`SELECT DB_NAME() banco,IS_SRVROLEMEMBER('sysadmin') sysadmin,IS_ROLEMEMBER('db_owner') dbOwner`)).recordset[0];
    if(identidade.banco!=="etcm"||identidade.sysadmin!==0||identidade.dbOwner!==0)throw new Error("INTEGRAL_IDENTIDADE_INDEVIDA");
    const inicioColeta=new Date().toISOString();assertReadOnly(SQL_FONTE_INTEGRAL);
    const linhas=(await tx.request().query<LinhaIntegral>(SQL_FONTE_INTEGRAL)).recordset;
    const total=Number((await tx.request().query(`SELECT COUNT_BIG(*) total FROM comum.pessoa_juridica`)).recordset[0].total);
    if(total!==linhas.length)throw new Error("INTEGRAL_CONTAGEM_DIVERGENTE");
    // Reavalia as suspeitas históricas apenas por cod_pessoa, sem selecionar CPF/nome de PF.
    let reclassificacaoAnterior:Record<string,number>|undefined;
    const chaves=argumento("chaves-anteriores");
    if(chaves){
      const arquivo=path.resolve(chaves);const rel=path.relative(raiz,arquivo);
      if(rel.startsWith("..")||path.isAbsolute(rel))throw new Error("INTEGRAL_CHAVES_FORA_EVIDENCIAS");
      const ids=JSON.parse(fs.readFileSync(arquivo,"utf8")) as number[];
      if(!Array.isArray(ids)||ids.some(n=>!Number.isInteger(n)||n<1)||new Set(ids).size!==ids.length)throw new Error("INTEGRAL_CHAVES_INVALIDAS");
      const q=tx.request().input("ids",sql.NVarChar(sql.MAX),JSON.stringify(ids));
      const classificacoes=(await q.query(`SELECT j.[value] chave,
        CASE WHEN pj.cod_pessoa IS NOT NULL AND pf.cod_pessoa IS NULL THEN 'PJ'
        WHEN pj.cod_pessoa IS NULL AND pf.cod_pessoa IS NOT NULL THEN 'PF'
        ELSE 'INDETERMINADO' END classe
        FROM OPENJSON(@ids) j LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa=TRY_CONVERT(int,j.[value])
        LEFT JOIN comum.pessoa_fisica pf ON pf.cod_pessoa=TRY_CONVERT(int,j.[value])`)).recordset;
      if(classificacoes.length!==ids.length)throw new Error("INTEGRAL_CARDINALIDADE_ANTERIOR_INVALIDA");
      reclassificacaoAnterior={total:ids.length,PJ:0,PF:0,INDETERMINADO:0};
      for(const r of classificacoes)reclassificacaoAnterior[r.classe]++;
    }
    const fimColeta=new Date().toISOString();await tx.commit();aberta=false;
    const snapshotId=`INTPJ-${fimColeta.replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z")}-${randomUUID().slice(0,8)}`;
    const snapshot=montarSnapshotIntegral(linhas,{formato:"fonte-integral/1",snapshotId,
      fonte:{host:env.SQLSERVER_HOST,banco:env.SQLSERVER_DATABASE,tabela:"comum.pessoa_juridica",chave:"cod_pessoa",consultaSha256:hashConsultaIntegral},
      inicioColeta,fimColeta,natureza:"ESTADO_OBSERVADO_ATUAL",...(reclassificacaoAnterior?{reclassificacaoAnterior}:{})});
    const conteudo=JSON.stringify(snapshot);const inventarioSha256=createHash("sha256").update(conteudo).digest("hex");
    fs.mkdirSync(raiz,{recursive:true});fs.writeFileSync(saida,conteudo,{flag:"wx"});
    fs.writeFileSync(`${saida}.manifesto.json`,JSON.stringify({snapshotId,fonte:snapshot.fonte,inicioColeta,fimColeta,natureza:snapshot.natureza,
      isolamento:"SERIALIZABLE",inventarioSha256,classificacao:snapshot.classificacao,reclassificacaoAnterior},null,2),{flag:"wx"});
    console.log(JSON.stringify({snapshotId,linhas:total,classificacao:snapshot.classificacao,reclassificacaoAnterior,inventarioSha256,semValoresCadastrais:true}));
  }finally{if(aberta)await tx.rollback();await closeSqlPool();}
}
main().catch(()=>{console.error("INTEGRAL_COLETA_FALHOU_SEM_DADOS_NO_LOG");process.exitCode=1;});
