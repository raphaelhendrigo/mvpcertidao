import {createHash} from "node:crypto";

export const VERSAO_REGRAS="2026.10.06-pj-snapshot-conservador-1";
export type EmpresarialIntegral={cnpjOriginal:string;cnpjCanonico:string;razaoSocial:string|null;nomeRegistrado:string;
  nomeFantasia:null;atualizadoEm:string|null;classificacao:"PJ";granularidade:"ESTABELECIMENTO";
  proveniencia:{banco:string;tabela:string;chave:string;colunaCnpj:string;colunaRazaoSocial:string;colunaNome:string}};
export type RegistroOrigem={chave:string;runOrigem:string;chaveBloco:string;codPessoa:number;nomeHash:string;
  nomePreview:string;origemMatch:string;temCnpj:boolean;cnpjValido:boolean;possivelPfMigrada:boolean;qualidade:string;
  empresarial?:EmpresarialIntegral};
export type CandidatoConsolidacao={regra:string;membros:string[];aplicado:false;motivo:string};
export type EntidadeConsolidacaoPlano={chaveEstavel:string;membros:RegistroOrigem[];nomeDerivado:string;
  regra:string;motivos:string[];conflitos:string[];candidatos:CandidatoConsolidacao[]};
export type PlanoConsolidacao={entidades:EntidadeConsolidacaoPlano[];excluidos:Array<{chave:string;motivo:string}>;
  candidatos:CandidatoConsolidacao[];metricas:{
    lidos:number;elegiveis:number;excluidos:number;excluidosPorMotivo:Record<string,number>;
    cadastrosDistintos:number;entidades:number;individuais:number;gruposAplicados:number;membrosAplicados:number;
    abstencoesFusao:number;paresPossiveis:number;paresCandidatos:number;blocosGrandes:number;
    ocorrenciasParesEmBlocosGrandes:number;nomesDerivadosAlterados:number;previasAusentes:number;
    conflitos:number;distribuicaoTamanho:Record<string,number>;normalizacaoVersao:string;
  }};

export function normalizarPreview(valor:string|null|undefined) {
  const original=valor??"";
  const normalizado=original.normalize("NFC").replace(/[\s\u200B\uFEFF]+/gu," ").trim().toLocaleUpperCase("pt-BR");
  const ausente=!normalizado||["(SEM NOME)","SEM NOME","NAO INFORMADO","NÃO INFORMADO","N/A","NULL","-"].includes(normalizado);
  return {original,derivado:ausente?"":normalizado,
    auxiliar:ausente?"":normalizado.normalize("NFD").replace(/\p{M}/gu,"").replace(/[^\p{L}\p{N}]+/gu," ").trim(),
    ausente,parcial:true as const,passos:["UNICODE_NFC","ESPACOS","CAIXA_PT_BR","PLACEHOLDER"],versao:VERSAO_REGRAS};
}
const ordenar=(a:string,b:string)=>a<b?-1:a>b?1:0;
export function consolidar(registros:RegistroOrigem[]):PlanoConsolidacao {
  const chaves=new Set<string>();
  for(const r of registros){
    if(!r.chave||!r.runOrigem||!Number.isInteger(r.codPessoa)||r.codPessoa<1||typeof r.nomePreview!=="string"||
      typeof r.nomeHash!=="string"||typeof r.chaveBloco!=="string"||typeof r.origemMatch!=="string"||
      typeof r.temCnpj!=="boolean"||typeof r.cnpjValido!=="boolean"||typeof r.possivelPfMigrada!=="boolean")throw new Error("CONSOLIDACAO_CONTRATO_ORIGEM_INVALIDO");
    if(chaves.has(r.chave))throw new Error("CONSOLIDACAO_CHAVE_ORIGEM_DUPLICADA");chaves.add(r.chave);
  }
  const excluidos:PlanoConsolidacao["excluidos"]=[];
  const elegiveis:RegistroOrigem[]=[];
  for(const r of [...registros].sort((a,b)=>ordenar(a.chave,b.chave))){
    if(r.possivelPfMigrada)excluidos.push({chave:r.chave,motivo:"POSSIVEL_PF_MIGRADA_FORA_DO_RECORTE_PJ"});
    else if(!["cnpj","cnpj+nome","nome"].includes(r.origemMatch))excluidos.push({chave:r.chave,motivo:"ORIGEM_MATCH_NAO_CLASSIFICADA"});
    else elegiveis.push(r);
  }
  const blocos=new Map<string,RegistroOrigem[]>();
  for(const r of elegiveis){
    for(const [tipo,valor] of [["BLOCO_LEGADO",r.chaveBloco],["NOME_HASH",r.nomeHash]]){
      if(!valor.trim())continue;
      if(tipo==="NOME_HASH"&&normalizarPreview(r.nomePreview).ausente)continue;
      const chave=JSON.stringify([tipo,valor]);const bloco=blocos.get(chave)??[];bloco.push(r);blocos.set(chave,bloco);
    }
  }
  const candidatos:CandidatoConsolidacao[]=[];const pares=new Set<string>();
  let blocosGrandes=0;let ocorrenciasParesEmBlocosGrandes=0;
  const porOrigem=new Map<string,CandidatoConsolidacao[]>();
  for(const [chave,bloco] of blocos){
    if(bloco.length<2)continue;
    const grande=bloco.length>200;
    if(grande){blocosGrandes++;ocorrenciasParesEmBlocosGrandes+=bloco.length*(bloco.length-1)/2;}
    const candidato:CandidatoConsolidacao={regra:String(JSON.parse(chave)[0]),membros:bloco.map(r=>r.chave),aplicado:false,
      motivo:grande?"BLOCO_GRANDE_NAO_COMPARADO":"SEM_IDENTIFICADOR_COMPLETO_INDIVIDUAL_PARA_FUSAO"};
    candidatos.push(candidato);
    for(const r of bloco){const itens=porOrigem.get(r.chave)??[];itens.push(candidato);porOrigem.set(r.chave,itens);}
    if(!grande)for(let i=0;i<bloco.length;i++)for(let j=i+1;j<bloco.length;j++)pares.add(JSON.stringify([bloco[i].chave,bloco[j].chave]));
  }
  let nomesDerivadosAlterados=0;let previasAusentes=0;
  const entidades=elegiveis.map(r=>{
    const nome=normalizarPreview(r.nomePreview);
    if(nome.derivado!==r.nomePreview)nomesDerivadosAlterados++;if(nome.ausente)previasAusentes++;
    const conflitos:string[]=[];
    if(nome.ausente)conflitos.push("PREVIA_NOMINAL_AUSENTE");
    if(!r.temCnpj)conflitos.push("IDENTIFICADOR_NAO_INFORMADO");
    if(!r.cnpjValido)conflitos.push("BLOCO_LEGADO_SEM_MARCA_DE_CNPJ_VALIDO");
    if(r.temCnpj&&r.origemMatch==="nome")conflitos.push("IDENTIFICADOR_INFORMADO_MAS_VINCULO_NOMINAL");
    return {chaveEstavel:createHash("sha256").update(`origem:${r.chave}`).digest("hex"),membros:[{...r}],
      nomeDerivado:nome.derivado,regra:"INDIVIDUAL_COM_ABSTENCAO_DE_FUSAO",
      motivos:["NOME_PARCIAL_DA_FONTE","ORIGINAL_PRESERVADO","SEM_IDENTIFICADOR_COMPLETO_INDIVIDUAL_PARA_FUSAO"],
      conflitos,candidatos:porOrigem.get(r.chave)??[]};
  });
  const excluidosPorMotivo:Record<string,number>={};for(const e of excluidos)excluidosPorMotivo[e.motivo]=(excluidosPorMotivo[e.motivo]??0)+1;
  return {entidades,excluidos,candidatos,metricas:{lidos:registros.length,elegiveis:elegiveis.length,excluidos:excluidos.length,excluidosPorMotivo,
    cadastrosDistintos:new Set(registros.map(r=>r.codPessoa)).size,entidades:entidades.length,individuais:entidades.length,
    gruposAplicados:0,membrosAplicados:elegiveis.length,abstencoesFusao:elegiveis.length,
    paresPossiveis:elegiveis.length*(elegiveis.length-1)/2,paresCandidatos:pares.size,blocosGrandes,ocorrenciasParesEmBlocosGrandes,
    nomesDerivadosAlterados,previasAusentes,conflitos:entidades.filter(e=>e.conflitos.length>0).length,
    distribuicaoTamanho:{"1":entidades.length},normalizacaoVersao:VERSAO_REGRAS}};
}
