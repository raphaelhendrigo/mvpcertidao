import Fastify from "fastify";
import {describe,it,expect,vi,beforeEach} from "vitest";
const mocks=vi.hoisted(()=>({ativo:true,decidir:true,principal:7,entidade:vi.fn(),conferir:vi.fn(),listar:vi.fn(),historico:vi.fn()}));
vi.mock("../config/pilotoReal",()=>({estadoPiloto:()=>({ativo:mocks.ativo})}));
vi.mock("../domain/curadoria/curadoriaProvider",()=>({obterProviderCuradoria:async()=>({disponivel:true,provider:{}})}));
vi.mock("../domain/curadoria/curadoriaService",()=>({carregarSujeito:async()=>({usuarioId:mocks.principal})}));
vi.mock("../domain/curadoria/capacidades",()=>({possuiCapacidade:(_s:unknown,c:string)=>c!=="curadoria.decisao.registrar"||mocks.decidir}));
vi.mock("../domain/consolidacao/repository",()=>({obterEntidade:mocks.entidade,conferirEntidade:mocks.conferir,
  listarEntidades:mocks.listar,listarExecucoes:async()=>[],listarHistoricoEntidade:mocks.historico}));
import {consolidacaoRoutes} from "./consolidacaoRoutes";
const ID="641479bb-ae71-4a2d-a0b8-133c688124f1";
async function app(login=true){
  const a=Fastify();a.addHook("preHandler",async r=>{if(login)r.user={id:3,username:"fixture",role:"analista",canViewFullCnpj:false} as typeof r.user;});
  a.setErrorHandler((e,_r,reply)=>reply.code(Number((e as {statusCode?:number}).statusCode??500)).send({error:"tratado"}));
  await a.register(consolidacaoRoutes);return a;
}
beforeEach(()=>{vi.clearAllMocks();mocks.ativo=true;mocks.decidir=true;mocks.principal=7;mocks.historico.mockResolvedValue([]);
  mocks.entidade.mockResolvedValue({id:ID,versao:2,estadoTecnico:"ATIVO",estadoRevisao:"NAO_CONFERIDO",nomeDerivado:"EMPRESA SINTETICA",
    regra:"INDIVIDUAL",motivos:[],conflitos:[],membros:[{chave:"snapshot:alias:1",nomePreview:"EMPRESA SINTETICA",codPessoa:999,nomeHash:"hash-nao-expor",origemMatch:"nome",qualidade:"baixa"}]});});
describe("consolidacao HTTP",()=>{
  it("recusa fora do piloto e sem login",async()=>{
    const a=await app(false);expect((await a.inject(`/api/piloto/consolidacao/entidades/${ID}`)).statusCode).toBe(401);
    mocks.ativo=false;expect((await a.inject(`/api/piloto/consolidacao/entidades/${ID}`)).statusCode).toBe(404);await a.close();
  });
  it("ficha padrao nao revela nome, chave de origem, hash ou codigo cadastral",async()=>{
    const a=await app();const r=await a.inject(`/api/piloto/consolidacao/entidades/${ID}`);
    expect(r.statusCode).toBe(200);expect(r.body).not.toMatch(/EMPRESA SINTETICA|snapshot:alias|hash-nao-expor|999/);
    expect(r.json().entidade.membros[0].nome).toBe("E. S.");await a.close();
  });
  it("admin tecnico e auditor nao ganham conferencia; autor vem da sessao",async()=>{
    const a=await app();mocks.decidir=false;
    const pedido={versao:2,acao:"CONFIRMAR",justificativa:"Conferencia sintetica"};
    expect((await a.inject({method:"POST",url:`/api/piloto/consolidacao/entidades/${ID}/conferencia`,payload:pedido})).statusCode).toBe(403);
    mocks.decidir=true;expect((await a.inject({method:"POST",url:`/api/piloto/consolidacao/entidades/${ID}/conferencia`,payload:pedido})).statusCode).toBe(200);
    expect(mocks.conferir.mock.calls[0][1].ator).toBe(7);await a.close();
  });
  it("versao alterada impede confirmar conteudo diferente",async()=>{
    const a=await app();const r=await a.inject({method:"POST",url:`/api/piloto/consolidacao/entidades/${ID}/conferencia`,payload:{versao:1,acao:"CONFIRMAR",justificativa:"Conferencia sintetica"}});
    expect(r.statusCode).toBe(409);expect(mocks.conferir).not.toHaveBeenCalled();await a.close();
  });
  it("previas parciais exigem permissao individual alem do perfil",async()=>{
    const a=await app();const r=await a.inject({method:"POST",url:`/api/piloto/consolidacao/entidades/${ID}/ampliar`,payload:{justificativa:"Verificacao sintetica da origem"}});
    expect(r.statusCode).toBe(403);expect(r.body).not.toContain("EMPRESA SINTETICA");await a.close();
  });
});
