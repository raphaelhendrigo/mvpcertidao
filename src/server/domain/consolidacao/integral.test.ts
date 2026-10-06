import {describe,it,expect} from "vitest";
import {consolidarIntegral,escolherAtributos} from "./integral";
import {montarSnapshotIntegral,validarSnapshotIntegral,hashConsultaIntegral} from "./fonteIntegral";
import type {RegistroOrigem} from "./motor";
import {paresRecusadosPorPessoas} from "./repository";

const meta={formato:"fonte-integral/1" as const,snapshotId:"INTPJ-20261006T180000Z-12345678",
  fonte:{host:"fixture",banco:"etcm",tabela:"comum.pessoa_juridica",chave:"cod_pessoa",consultaSha256:hashConsultaIntegral},
  inicioColeta:"2026-10-06T17:59:00Z",fimColeta:"2026-10-06T18:00:00Z",natureza:"ESTADO_OBSERVADO_ATUAL" as const};
export function registroIntegral(n:number,cnpj="04252011000110",nome="EMPRESA SINTETICA LTDA"):RegistroOrigem {
  return montarSnapshotIntegral([{codPessoa:n,conflitoPf:0,cnpjOriginal:cnpj,razaoSocial:nome,nomeRegistrado:nome,
    atualizadoEm:"2026-01-01T00:00:00",pessoaEncontrada:1}],meta).registros[0];
}
describe("fonte integral e identidade por estabelecimento",()=>{
  it("preserva valores integrais, zero inicial, aliases e proveniencia",()=>{
    const a=registroIntegral(1,"04.252.011/0001-10", "Árvore "+"X".repeat(180)+" LTDA");
    expect(a.empresarial!.cnpjCanonico).toBe("04252011000110");expect(a.empresarial!.cnpjOriginal).toBe("04.252.011/0001-10");
    expect(a.empresarial!.nomeRegistrado.length).toBeGreaterThan(120);expect(a.empresarial!.proveniencia.colunaNome).toBe("comum.pessoa.nome");
  });
  it("mesmo CNPJ valido e variacao nominal admissivel fundem sem humano",()=>{
    const p=consolidarIntegral([registroIntegral(1),registroIntegral(2,"04252011000110","empresa sintética limitada")]);
    expect(p.metricas.gruposAplicados).toBe(1);expect(p.entidades[0].membros).toHaveLength(2);
    expect(p.entidades[0].empresarial!.nomesAlternativos).toHaveLength(2);
  });
  it("CNPJs distintos, filial de mesma raiz e nomes iguais nao fundem",()=>{
    const p=consolidarIntegral([registroIntegral(1),registroIntegral(2,"04252011000209"),registroIntegral(3,"11222333000181")]);
    expect(p.entidades).toHaveLength(3);expect(p.metricas.gruposAplicados).toBe(0);
  });
  it("invalidos iguais nao sao chave forte; mesma mascara e recusada",()=>{
    expect(consolidarIntegral([registroIntegral(1,"00000000000000"),registroIntegral(2,"00000000000000")]).entidades).toHaveLength(2);
    expect(()=>consolidarIntegral([registroIntegral(1,"04.***.***/****-10")])).toThrow("CONTRATO_INVALIDO");
  });
  it("grupo inteiro conflitante nao aplica subconjunto oportunista",()=>{
    const p=consolidarIntegral([registroIntegral(1),registroIntegral(2),registroIntegral(3,"04252011000110","OUTRA ORGANIZACAO")]);
    expect(p.metricas.gruposAplicados).toBe(0);expect(p.metricas.abstencoesFusao).toBe(3);
  });
  it("letras discriminativas no nome nao sao removidas como sufixo societario",()=>{
    expect(consolidarIntegral([registroIntegral(1,"04252011000110","EMPRESA A LTDA"),registroIntegral(2,"04252011000110","EMPRESA S LTDA")]).metricas.gruposAplicados).toBe(0);
  });
  it("ausencia nominal nao constitui concordancia",()=>{
    expect(consolidarIntegral([registroIntegral(1,"04252011000110",""),registroIntegral(2,"04252011000110","")]).metricas.gruposAplicados).toBe(0);
  });
  it("CNPJ e nome ausentes nao sao inventados nem fundidos",()=>{
    const s=montarSnapshotIntegral([1,2].map(codPessoa=>({codPessoa,conflitoPf:0,cnpjOriginal:null,razaoSocial:null,nomeRegistrado:null,atualizadoEm:null,pessoaEncontrada:1})),meta);
    const p=consolidarIntegral(s.registros);expect(p.entidades).toHaveLength(2);
    expect(p.entidades[0].empresarial!.cnpjCanonico).toBe("");expect(p.metricas.gruposAplicados).toBe(0);
  });
  it("plano global agrupa membros separados na ordem de leitura e lotes",()=>{
    const registros=[registroIntegral(1),registroIntegral(2,"11222333000181","OUTRA EMPRESA"),registroIntegral(3)];
    const a=consolidarIntegral(registros);expect(a).toEqual(consolidarIntegral([...registros].reverse()));
    expect(a.entidades.find(e=>e.membros.length===2)!.membros.map(m=>m.codPessoa)).toEqual([1,3]);
  });
  it("sobrevivencia por data preserva originais e reconstroi atributos apos separacao",()=>{
    const a=registroIntegral(1),b=registroIntegral(2,"04252011000110","EMPRESA SINTETICA LIMITADA");b.empresarial!.atualizadoEm="2026-09-01T00:00:00";
    expect(escolherAtributos([a,b])!.origemSobrevivente).toBe(b.chave);
    expect(escolherAtributos([a])!.razaoSocial).toBe(a.empresarial!.razaoSocial);
  });
  it("PF conflituosa nao importa nomes ou documentos e chaves duplicadas falham",()=>{
    const l={codPessoa:1,conflitoPf:1,cnpjOriginal:null,razaoSocial:null,nomeRegistrado:null,atualizadoEm:null,pessoaEncontrada:1};
    const s=montarSnapshotIntegral([l],meta);expect(s.registros).toEqual([]);expect(s.classificacao.indeterminados).toBe(1);
    expect(()=>montarSnapshotIntegral([l,l],meta)).toThrow("CHAVE_NAO_UNICA");
  });
  it("separacao/rejeicao humana vigente vira par recusado; desfazer devolve a possibilidade",()=>{
    const separar={entidadeId:"g",acao:"SEPARAR",particoes:[[1],[2,3]]};
    expect([...paresRecusadosPorPessoas([separar])].sort()).toEqual(["1:2","1:3"]);
    expect(paresRecusadosPorPessoas([separar,{entidadeId:"g",acao:"DESFAZER",particoes:[]}]).size).toBe(0);
    // desfazer de outra entidade nao anula a decisao; confirmar posterior nao a apaga
    expect(paresRecusadosPorPessoas([separar,{entidadeId:"h",acao:"DESFAZER",particoes:[]}]).size).toBe(2);
    expect(paresRecusadosPorPessoas([{entidadeId:"g",acao:"REJEITAR",particoes:[[3],[1],[2]]},{entidadeId:"x",acao:"CONFIRMAR",particoes:[]}]).size).toBe(3);
    // desfazer anula so a decisao imediatamente anterior; separacao posterior continua vigente
    expect(paresRecusadosPorPessoas([{entidadeId:"g",acao:"CONFIRMAR",particoes:[]},{entidadeId:"g",acao:"DESFAZER",particoes:[]},separar]).size).toBe(2);
    expect(paresRecusadosPorPessoas([{entidadeId:"u",acao:"REJEITAR",particoes:[[9]]}]).size).toBe(0);
  });
  it("recusa snapshot adulterado, fonte indevida, outra consulta e contagens divergentes",()=>{
    const s=montarSnapshotIntegral([],meta);expect(()=>validarSnapshotIntegral(s)).not.toThrow();
    expect(()=>validarSnapshotIntegral({...s,classificacao:{...s.classificacao,total:1}})).toThrow("SNAPSHOT_INVALIDO");
    expect(()=>validarSnapshotIntegral({...s,fonte:{...s.fonte,banco:"outro"}})).toThrow("SNAPSHOT_INVALIDO");
    expect(()=>validarSnapshotIntegral({...s,fonte:{...s.fonte,consultaSha256:"outro"}})).toThrow("SNAPSHOT_INVALIDO");
  });
});
