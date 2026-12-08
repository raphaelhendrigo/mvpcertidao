import {createHash} from "node:crypto";
import {isValidCnpj,normalizeCnpj} from "../cnpj";
import {normalizarPreview,type RegistroOrigem,type EmpresarialIntegral} from "./motor";
import type {EntidadePlano} from "./repository";

export const VERSAO_INTEGRAL="2026.10.06-cnpj-integral-estabelecimento-1";
export type AtributosEmpresariais=EmpresarialIntegral & {nomesAlternativos:string[];origemSobrevivente:string;politicaSobrevivencia:string};
const nome=(m:RegistroOrigem)=>m.empresarial?.razaoSocial?.trim()||m.empresarial?.nomeRegistrado.trim()||m.nomePreview;
/** `preferida`: chave de origem escolhida por pessoa como sobrevivente (correcao humana). */
export function escolherAtributos(membros:RegistroOrigem[],preferida?:string):AtributosEmpresariais|undefined {
  if(!membros.length||membros.some(m=>!m.empresarial))return undefined;
  const ordem=[...membros].sort((a,b)=>(b.empresarial!.atualizadoEm??"").localeCompare(a.empresarial!.atualizadoEm??"")||a.chave.localeCompare(b.chave));
  const sobrevivente=membros.find(m=>m.chave===preferida)??ordem[0];
  return {...sobrevivente.empresarial!,nomesAlternativos:[...new Set(membros.flatMap(m=>[m.empresarial!.nomeRegistrado,m.empresarial!.razaoSocial??""]).filter(Boolean))].sort(),
    origemSobrevivente:sobrevivente.chave,politicaSobrevivencia:preferida&&sobrevivente.chave===preferida?"ESCOLHA_HUMANA;ALTERNATIVOS_PRESERVADOS":"MAIOR_DATA_ALTERACAO_DEPOIS_CHAVE;ALTERNATIVOS_PRESERVADOS"};
}
export function chaveNome(s:string) {
  // Variação admitida: acentos, pontuação, caixa e sufixo societário. Nenhum score probabilístico.
  const tokens=normalizarPreview(s).auxiliar.split(" ").filter(Boolean);
  for(;;){
    if(tokens.length>=2&&tokens.at(-2)==="S"&&tokens.at(-1)==="A"){tokens.splice(-2);continue;}
    if(tokens.length&&['LTDA','LIMITADA','SA','ME','EPP','EIRELI'].includes(tokens.at(-1)!)){tokens.pop();continue;}
    break;
  }
  return tokens.join(" ");
}
function consistentes(grupo:RegistroOrigem[]) {
  const nomes=grupo.map(m=>chaveNome(nome(m)));
  return nomes.every(n=>n.length>=5)&&new Set(nomes).size===1;
}
export function consolidarIntegral(registros:RegistroOrigem[]) {
  const vistos=new Set<string>();
  for(const r of registros){
    const e=r.empresarial;
    if(!e||e.classificacao!=="PJ"||e.granularidade!=="ESTABELECIMENTO"||r.possivelPfMigrada||!r.chave||!Number.isInteger(r.codPessoa)||r.codPessoa<1||vistos.has(r.chave)||
      normalizeCnpj(e.cnpjOriginal)!==e.cnpjCanonico||!/^[0-9A-Za-z.\/-\s]*$/.test(e.cnpjOriginal)||
      !e.proveniencia.banco||!e.proveniencia.tabela||!e.proveniencia.chave)throw new Error("INTEGRAL_CONTRATO_INVALIDO");
    vistos.add(r.chave);
  }
  const blocos=new Map<string,RegistroOrigem[]>();
  for(const r of [...registros].sort((a,b)=>a.chave.localeCompare(b.chave))){
    const c=r.empresarial!.cnpjCanonico;
    const chave=isValidCnpj(c)?`cnpj:${c}`:`individual:${r.chave}`;
    const bloco=blocos.get(chave)??[];bloco.push(r);blocos.set(chave,bloco);
  }
  const entidades:EntidadePlano[]=[];
  let gruposAplicados=0,membrosFundidos=0,abstencoesFusao=0,paresCandidatos=0;
  for(const grupo of blocos.values()){
    const valido=isValidCnpj(grupo[0].empresarial!.cnpjCanonico);
    if(grupo.length>1)paresCandidatos+=grupo.length*(grupo.length-1)/2;
    const fundir=valido&&grupo.length>1&&consistentes(grupo);
    if(fundir){gruposAplicados++;membrosFundidos+=grupo.length;}
    else if(grupo.length>1)abstencoesFusao+=grupo.length;
    for(const membros of fundir?[grupo]:grupo.map(m=>[m])){
      const empresarial=escolherAtributos(membros)!;
      entidades.push({chaveEstavel:createHash("sha256").update(`integral:${membros.map(m=>m.chave).sort().join("\n")}`).digest("hex"),membros,
        nomeDerivado:empresarial.razaoSocial||empresarial.nomeRegistrado,empresarial,
        regra:fundir?"CNPJ_COMPLETO_VALIDO_IGUAL_NOME_COMPATIVEL":"INDIVIDUAL_INTEGRAL",
        motivos:["ORIGEM_CADASTRAL_PJ_IDENTIFICADA","GRANULARIDADE_ESTABELECIMENTO","ORIGINAIS_E_ALTERNATIVOS_PRESERVADOS"],
        conflitos:[...(!valido?["CNPJ_INVALIDO_SEM_CHAVE_FORTE"]:[]),...(!fundir&&grupo.length>1?["MESMO_CNPJ_NOMES_INCOMPATIVEIS_OU_AUSENTES"]:[]),...(!nome(membros[0]).trim()?["NOME_AUSENTE"]:[])],
        candidatos:[]});
    }
  }
  entidades.sort((a,b)=>a.chaveEstavel.localeCompare(b.chaveEstavel));
  return {entidades,metricas:{lidos:registros.length,elegiveis:registros.length,entidades:entidades.length,
    individuais:entidades.filter(e=>e.membros.length===1).length,gruposAplicados,membrosFundidos,membrosAplicados:registros.length,
    abstencoesFusao,paresCandidatos,paresPossiveis:registros.length*(registros.length-1)/2,
    conflitos:entidades.filter(e=>e.conflitos.length>0).length,
    distribuicaoTamanho:entidades.reduce((d,e)=>{d[e.membros.length]=(d[e.membros.length]??0)+1;return d;},{} as Record<string,number>)}};
}
