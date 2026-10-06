import {createHash} from "node:crypto";
import {isValidCnpj,normalizeCnpj} from "../cnpj";
import type {RegistroOrigem} from "./motor";

// Dados pessoais não são selecionados; interseção PJ/PF mantém apenas chave e flag.
export const SQL_FONTE_INTEGRAL=`SELECT pj.cod_pessoa codPessoa,
 CASE WHEN EXISTS(SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa=pj.cod_pessoa) THEN 1 ELSE 0 END conflitoPf,
 CASE WHEN NOT EXISTS(SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa=pj.cod_pessoa) THEN pj.cnpj ELSE NULL END cnpjOriginal,
 CASE WHEN NOT EXISTS(SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa=pj.cod_pessoa) THEN pj.razao_social ELSE NULL END razaoSocial,
 CASE WHEN NOT EXISTS(SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa=pj.cod_pessoa) THEN pe.nome ELSE NULL END nomeRegistrado,
 CONVERT(varchar(33),pe.data_ultima_alteracao,126) atualizadoEm,
 CASE WHEN pe.cod IS NULL THEN 0 ELSE 1 END pessoaEncontrada
 FROM comum.pessoa_juridica pj LEFT JOIN comum.pessoa pe ON pe.cod=pj.cod_pessoa ORDER BY pj.cod_pessoa`;
export type LinhaIntegral={codPessoa:number;conflitoPf:number;cnpjOriginal:string|null;razaoSocial:string|null;
  nomeRegistrado:string|null;atualizadoEm:string|null;pessoaEncontrada:number};
export type SnapshotIntegral={formato:"fonte-integral/1";snapshotId:string;fonte:{host:string;banco:string;tabela:string;chave:string;
  consultaSha256:string};inicioColeta:string;fimColeta:string;natureza:"ESTADO_OBSERVADO_ATUAL";
  classificacao:{pj:number;pf:number;indeterminados:number;total:number};registros:RegistroOrigem[];
  excluidos:Array<{codPessoa:number;motivo:string}>;reclassificacaoAnterior?:Record<string,number>};
export function montarSnapshotIntegral(linhas:LinhaIntegral[],meta:Omit<SnapshotIntegral,"classificacao"|"registros"|"excluidos">):SnapshotIntegral {
  const vistos=new Set<number>();const registros:RegistroOrigem[]=[];const excluidos:SnapshotIntegral["excluidos"]=[];
  for(const l of linhas){
    if(!Number.isInteger(l.codPessoa)||l.codPessoa<1||vistos.has(l.codPessoa))throw new Error("INTEGRAL_CHAVE_NAO_UNICA");vistos.add(l.codPessoa);
    if(l.conflitoPf||!l.pessoaEncontrada){excluidos.push({codPessoa:l.codPessoa,motivo:l.conflitoPf?"PJ_PF_CONFLITANTE":"PESSOA_ORFA"});continue;}
    if((l.cnpjOriginal!==null&&typeof l.cnpjOriginal!=="string")||(l.nomeRegistrado!==null&&typeof l.nomeRegistrado!=="string"))throw new Error("INTEGRAL_CAMPO_AUSENTE");
    const cnpjOriginal=l.cnpjOriginal??"";const nomeRegistrado=l.nomeRegistrado??"";
    const cnpjCanonico=normalizeCnpj(cnpjOriginal);
    registros.push({chave:`${meta.snapshotId}:pessoa:${l.codPessoa}`,runOrigem:meta.snapshotId,chaveBloco:"",codPessoa:l.codPessoa,
      nomeHash:"",nomePreview:"",origemMatch:"cnpj",temCnpj:Boolean(cnpjCanonico),cnpjValido:isValidCnpj(cnpjCanonico),
      possivelPfMigrada:false,qualidade:"ORIGEM_INTEGRAL_PJ",empresarial:{cnpjOriginal,cnpjCanonico,
        razaoSocial:l.razaoSocial,nomeRegistrado,nomeFantasia:null,atualizadoEm:l.atualizadoEm,
        classificacao:"PJ",granularidade:"ESTABELECIMENTO",proveniencia:{banco:meta.fonte.banco,tabela:"comum.pessoa_juridica",
          chave:"cod_pessoa",colunaCnpj:"cnpj",colunaRazaoSocial:"razao_social",colunaNome:"comum.pessoa.nome"}}});
  }
  return {...meta,classificacao:{pj:registros.length,pf:0,indeterminados:excluidos.length,total:linhas.length},registros,excluidos};
}
export const hashConsultaIntegral=createHash("sha256").update(SQL_FONTE_INTEGRAL).digest("hex");
export function validarSnapshotIntegral(s:SnapshotIntegral){
  if(s.formato!=="fonte-integral/1"||!/^INTPJ-\d{8}T\d{6}Z-[a-f0-9]{8}$/.test(s.snapshotId)||s.fonte.banco!=="etcm"||s.fonte.tabela!=="comum.pessoa_juridica"||
    s.fonte.chave!=="cod_pessoa"||s.fonte.consultaSha256!==hashConsultaIntegral||s.natureza!=="ESTADO_OBSERVADO_ATUAL"||
    !Number.isFinite(Date.parse(s.inicioColeta))||!Number.isFinite(Date.parse(s.fimColeta))||s.fimColeta<s.inicioColeta||
    s.classificacao.total!==s.registros.length+s.excluidos.length||s.classificacao.pj!==s.registros.length||
    s.registros.some(r=>r.runOrigem!==s.snapshotId||r.chave!==`${s.snapshotId}:pessoa:${r.codPessoa}`||r.empresarial?.proveniencia.banco!==s.fonte.banco))throw new Error("INTEGRAL_SNAPSHOT_INVALIDO");
}
