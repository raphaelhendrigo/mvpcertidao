import {describe,it,expect} from "vitest";
import {consolidar,normalizarPreview,type RegistroOrigem} from "./motor";
const registro=(n:number,extra:Partial<RegistroOrigem>={}):RegistroOrigem=>({chave:`snapshot:alias:${n}`,runOrigem:"run",chaveBloco:"bloco",
  codPessoa:n,nomeHash:"nome",nomePreview:"Empresa Sintetica LTDA...",origemMatch:"cnpj",temCnpj:true,cnpjValido:true,possivelPfMigrada:false,qualidade:"alta",...extra});
describe("motor conservador de snapshot parcial",()=>{
  it("normaliza Unicode e espacos sem apagar qualificadores nem original",()=>{
    const original="  Jose\u0301\u00a0 LTDA\u200B  ME... ";const r=normalizarPreview(original);
    expect(r.original).toBe(original);expect(r.derivado).toBe("JOSÉ LTDA ME...");expect(r.auxiliar).toBe("JOSE LTDA ME");expect(r.parcial).toBe(true);
  });
  it.each([null,undefined,"","  ","(sem nome)","N/A","-"])("ausencia nao constitui concordancia: %s",valor=>{expect(normalizarPreview(valor).ausente).toBe(true);});
  it("nao funde mesmo hash legado ou nome sem identificador individual",()=>{
    const p=consolidar([registro(1),registro(2)]);expect(p.entidades).toHaveLength(2);expect(p.metricas.gruposAplicados).toBe(0);
    expect(p.metricas.paresCandidatos).toBe(1);expect(p.candidatos.every(c=>!c.aplicado)).toBe(true);
  });
  it("nomes iguais em blocos diferentes, invalidez e ausencia continuam separados",()=>{
    const p=consolidar([registro(1,{chaveBloco:"matriz"}),registro(2,{chaveBloco:"filial"}),registro(3,{cnpjValido:false}),registro(4,{temCnpj:false,origemMatch:"nome"})]);
    expect(p.entidades).toHaveLength(4);expect(p.metricas.conflitos).toBe(2);
  });
  it("ponte nominal A-B-C nao se torna componente aplicado",()=>{
    const p=consolidar([registro(1,{chaveBloco:"AB",nomeHash:"A"}),registro(2,{chaveBloco:"AB",nomeHash:"BC"}),registro(3,{chaveBloco:"C",nomeHash:"BC"})]);
    expect(p.metricas.paresCandidatos).toBe(2);expect(p.entidades.every(e=>e.membros.length===1)).toBe(true);
  });
  it("exclusoes sao explicitas e reconciliam todas as linhas",()=>{
    const p=consolidar([registro(1),registro(2,{possivelPfMigrada:true}),registro(3,{origemMatch:"desconhecido"})]);
    expect(p.metricas.lidos).toBe(p.metricas.elegiveis+p.metricas.excluidos);expect(p.excluidos.map(e=>e.motivo)).toEqual(["POSSIVEL_PF_MIGRADA_FORA_DO_RECORTE_PJ","ORIGEM_MATCH_NAO_CLASSIFICADA"]);
  });
  it("identidade depende de origem imutavel, nao nome ou ordem",()=>{
    const a=consolidar([registro(1),registro(2)]);const b=consolidar([registro(2),registro(1)]);
    expect(a).toEqual(b);expect(consolidar([registro(1,{nomePreview:"OUTRO NOME"})]).entidades[0].chaveEstavel).toBe(a.entidades[0].chaveEstavel);
  });
  it("nao compara ausencias e preserva zero inicial em nome parcial",()=>{
    const p=consolidar([registro(1,{chaveBloco:"",nomeHash:"",nomePreview:"001 EMPRESA"}),registro(2,{chaveBloco:"",nomeHash:""})]);
    expect(p.metricas.paresCandidatos).toBe(0);expect(p.entidades[0].nomeDerivado).toBe("001 EMPRESA");
  });
  it("hash de valor nominal ausente nao cria concordancia positiva",()=>{
    const p=consolidar([registro(1,{chaveBloco:"",nomeHash:"hash-de-vazio",nomePreview:""}),registro(2,{chaveBloco:"",nomeHash:"hash-de-vazio",nomePreview:"(sem nome)"})]);
    expect(p.metricas.paresCandidatos).toBe(0);
  });
  it("nao corta bloco grande silenciosamente nem cria fusao",()=>{
    const p=consolidar(Array.from({length:201},(_,i)=>registro(i+1)));
    expect(p.metricas.blocosGrandes).toBe(2);expect(p.metricas.paresCandidatos).toBe(0);expect(p.metricas.entidades).toBe(201);
    expect(p.candidatos.every(c=>c.motivo==="BLOCO_GRANDE_NAO_COMPARADO")).toBe(true);
  });
  it("recusa chave duplicada e contrato invalido sem reproduzir dado",()=>{
    expect(()=>consolidar([registro(1),registro(1)])).toThrow("CHAVE_ORIGEM_DUPLICADA");expect(()=>consolidar([registro(1,{codPessoa:0})])).toThrow("CONTRATO_ORIGEM_INVALIDO");
  });
});
