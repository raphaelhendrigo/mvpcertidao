import {describe,it,expect} from "vitest";
import {pilhaDecisoes,paresRecusadosPorPessoas} from "./repository";
import {capacidadesDe,CAPACIDADES_CURADORIA,type SujeitoCuradoria,type PerfilCuradoria} from "../curadoria/capacidades";
import {ehPerfilDeCompetenciaNegocial,avaliarPedidoProvisionamento} from "../curadoria/provisionamento";

const l=(acao:string,seq:number)=>({acao,seq});
const seqs=(x:{seq:number}[])=>x.map(i=>i.seq);
describe("pilha de decisoes por entidade (ADR-024)",()=>{
  it("desfazer e refazer em pilha, varios niveis",()=>{
    const p=pilhaDecisoes([l("CONFIRMAR",1),l("CORRIGIR",2),l("DESFAZER",3),l("DESFAZER",4)]);
    expect(seqs(p.feitas)).toEqual([]);expect(seqs(p.desfeitas)).toEqual([2,1]);
    const r=pilhaDecisoes([l("CONFIRMAR",1),l("CORRIGIR",2),l("DESFAZER",3),l("DESFAZER",4),l("REFAZER",5)]);
    expect(seqs(r.feitas)).toEqual([1]);expect(seqs(r.desfeitas)).toEqual([2]);
  });
  it("decisao nova invalida a pilha de refazer",()=>{
    const p=pilhaDecisoes([l("CORRIGIR",1),l("DESFAZER",2),l("CONFIRMAR",3)]);
    expect(seqs(p.feitas)).toEqual([3]);expect(p.desfeitas).toEqual([]);
  });
  it("desfazer ou refazer sem item nao altera a pilha",()=>{
    expect(pilhaDecisoes([l("DESFAZER",1),l("REFAZER",2)])).toEqual({feitas:[],desfeitas:[]});
  });
  it("memoria negativa segue a pilha vigente: refazer separacao devolve a recusa",()=>{
    const separar={entidadeId:"g",acao:"SEPARAR",particoes:[[1],[2]]};
    const desfazer={entidadeId:"g",acao:"DESFAZER",particoes:[]};const refazer={entidadeId:"g",acao:"REFAZER",particoes:[]};
    expect(paresRecusadosPorPessoas([separar,desfazer]).size).toBe(0);
    expect([...paresRecusadosPorPessoas([separar,desfazer,refazer])]).toEqual(["1:2"]);
    // uniao manual nao apaga recusa anterior de outra entidade
    expect([...paresRecusadosPorPessoas([separar,{entidadeId:"u",acao:"UNIR",particoes:[]}])]).toEqual(["1:2"]);
  });
});

const sujeito=(perfis:PerfilCuradoria[],cnpj=false):SujeitoCuradoria=>({usuarioId:5,origemUsuarioId:5,papelLegado:"analista",perfisCuradoria:perfis,podeVerCnpjIntegral:cnpj});
describe("perfil curador_pleno e capacidades da consolidacao",()=>{
  it("curador_pleno recebe todas, inclusive visao integral, adjudicacao e publicacao",()=>{
    expect([...capacidadesDe(sujeito(["curador_pleno"]))].sort()).toEqual([...CAPACIDADES_CURADORIA].sort());
  });
  it("admin tecnico e auditor so leem; conferentes nao unem, excluem nem revertem",()=>{
    const mutacoes=CAPACIDADES_CURADORIA.filter(c=>c.startsWith("consolidacao.")&&c!=="consolidacao.entidade.ler");
    for(const p of ["admin_tecnico","auditor","robo"] as PerfilCuradoria[])expect(capacidadesDe(sujeito([p])).filter(c=>mutacoes.includes(c))).toEqual([]);
    const rev=capacidadesDe(sujeito(["revisor_cp","conferente_cp","supervisor_cp"]));
    for(const c of ["consolidacao.entidade.unir","consolidacao.entidade.excluir","consolidacao.execucao.reverter","consolidacao.execucao.reverterComDecisoes"])expect(rev).not.toContain(c);
  });
  it("curador_pleno e competencia negocial: ninguem o concede a si mesmo pelo fluxo HTTP",()=>{
    expect(ehPerfilDeCompetenciaNegocial("curador_pleno")).toBe(true);
    const r=avaliarPedidoProvisionamento({username:"raphael",papelLegado:"analista",perfisCuradoria:["curador_pleno"],podeVerCnpjIntegral:true,vincularUsuarioExistente:true},
      {atorOrigemUserId:3,atorUsername:"raphael",usuarioExistenteId:3});
    expect(r).toMatchObject({permitido:false,codigo:"AUTOCONCESSAO_VEDADA"});
  });
});
