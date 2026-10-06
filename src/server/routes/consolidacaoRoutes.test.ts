import Fastify from "fastify";
import {describe,it,expect,vi,beforeEach} from "vitest";
const mocks=vi.hoisted(()=>({ativo:true,decidir:true,principal:7,entidade:vi.fn(),conferir:vi.fn(),listar:vi.fn(),historico:vi.fn(),sujeito:vi.fn(),buscar:vi.fn()}));
vi.mock("../config/pilotoReal",()=>({estadoPiloto:()=>({ativo:mocks.ativo})}));
vi.mock("../domain/curadoria/curadoriaProvider",()=>({obterProviderCuradoria:async()=>({disponivel:true,provider:{}})}));
vi.mock("../domain/curadoria/curadoriaService",()=>({carregarSujeito:mocks.sujeito}));
vi.mock("../domain/curadoria/capacidades",()=>({possuiCapacidade:(_s:unknown,c:string)=>c!=="curadoria.decisao.registrar"||mocks.decidir}));
vi.mock("../domain/consolidacao/repository",()=>({obterEntidade:mocks.entidade,conferirEntidade:mocks.conferir,
  listarEntidades:mocks.listar,listarExecucoes:async()=>[],listarHistoricoEntidade:mocks.historico,contarEntidades:async()=>1,buscarEntidades:mocks.buscar}));
import {consolidacaoRoutes} from "./consolidacaoRoutes";
const ID="641479bb-ae71-4a2d-a0b8-133c688124f1";
async function app(login=true){
  const a=Fastify();a.addHook("preHandler",async r=>{if(login)r.user={id:3,username:"fixture",role:"analista",canViewFullCnpj:false,ativo:true,deveTrocarSenha:false};});
  a.setErrorHandler((e,_r,reply)=>reply.code(Number((e as {statusCode?:number}).statusCode??500)).send({error:"tratado"}));
  await a.register(consolidacaoRoutes);return a;
}
beforeEach(()=>{vi.clearAllMocks();mocks.ativo=true;mocks.decidir=true;mocks.principal=7;mocks.historico.mockResolvedValue([]);
  mocks.sujeito.mockImplementation(async()=>({usuarioId:mocks.principal}));
  mocks.entidade.mockResolvedValue({id:ID,versao:2,estadoTecnico:"ATIVO",estadoRevisao:"NAO_CONFERIDO",nomeDerivado:"EMPRESA SINTETICA",
    regra:"INDIVIDUAL",motivos:[],conflitos:[],membros:[{chave:"snapshot:alias:1",nomePreview:"EMPRESA SINTETICA",codPessoa:999,nomeHash:"hash-nao-expor",origemMatch:"nome",qualidade:"baixa"}]});});
describe("consolidacao HTTP",()=>{
  it("recusa fora do piloto e sem login",async()=>{
    const a=await app(false);expect((await a.inject(`/api/piloto/consolidacao/entidades/${ID}`)).statusCode).toBe(401);
    mocks.ativo=false;expect((await a.inject(`/api/piloto/consolidacao/entidades/${ID}`)).statusCode).toBe(404);await a.close();
  });
  it("senha provisoria pendente nao le dados integrais nem confere, mesmo chamando a API direto",async()=>{
    const a=Fastify();a.addHook("preHandler",async r=>{r.user={id:3,username:"fixture",role:"visualizador",canViewFullCnpj:false,ativo:true,deveTrocarSenha:true};});
    a.setErrorHandler((e,_r,reply)=>reply.code(Number((e as {statusCode?:number}).statusCode??500)).send({error:(e as {code?:string}).code}));
    await a.register(consolidacaoRoutes);
    const ficha=await a.inject(`/api/piloto/consolidacao/entidades/${ID}`);
    expect(ficha.statusCode).toBe(403);expect(ficha.json().error).toBe("TROCA_SENHA_PENDENTE");expect(ficha.body).not.toContain("EMPRESA");
    expect((await a.inject({method:"POST",url:"/api/piloto/consolidacao/buscar",payload:{runId:ID,termo:"EMPRESA"}})).statusCode).toBe(403);
    expect((await a.inject({method:"POST",url:`/api/piloto/consolidacao/entidades/${ID}/conferencia`,payload:{versao:2,acao:"CONFIRMAR",justificativa:"Conferencia sintetica"}})).statusCode).toBe(403);
    expect(mocks.entidade).not.toHaveBeenCalled();expect(mocks.buscar).not.toHaveBeenCalled();await a.close();
  });
  it("ficha oferece previa rotulada parcial sem inventar CNPJ ou expor chave/hash",async()=>{
    const a=await app();const r=await a.inject(`/api/piloto/consolidacao/entidades/${ID}`);
    expect(r.statusCode).toBe(200);expect(r.body).not.toMatch(/snapshot:alias|hash-nao-expor|999/);
    expect(r.json().entidade.membros[0].nome).toBe("EMPRESA SINTETICA");expect(r.json().entidade.cnpj).toBeNull();
    expect(r.json().entidade.dadosIntegrais).toBe(false);expect(mocks.sujeito).not.toHaveBeenCalled();await a.close();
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
  it("endpoint antigo de ampliacao nao amplia mais codigo de origem",async()=>{
    const a=await app();const r=await a.inject({method:"POST",url:`/api/piloto/consolidacao/entidades/${ID}/ampliar`,payload:{justificativa:"Verificacao sintetica da origem"}});
    expect(r.statusCode).toBe(404);expect(r.body).not.toContain("EMPRESA SINTETICA");await a.close();
  });
  it("sessao real de visualizador ativo sem principal le dados integrais mas nao decide",async()=>{
    const fs=await import("node:fs");const os=await import("node:os");const path=await import("node:path");
    const {LocalSqlite}=await import("../db/sqlite");const {createSqlJsProvider}=await import("../db/appDb/sqljsProvider");
    const {AuthService}=await import("../auth/authService");const {hashPassword}=await import("../auth/password");
    const {montarSnapshotIntegral,hashConsultaIntegral}=await import("../domain/consolidacao/fonteIntegral");
    const {consolidarIntegral}=await import("../domain/consolidacao/integral");
    const arquivo=path.join(os.tmpdir(),`leitura-integral-fixture-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);
    const db=await LocalSqlite.open(arquivo,{writeLock:false,label:"fixture-leitura"});
    const a=Fastify();
    try{
      db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,password_hash TEXT,role TEXT,can_view_full_cnpj INTEGER,failed_attempts INTEGER DEFAULT 0,locked_until TEXT,ativo INTEGER,deve_trocar_senha INTEGER,updated_at TEXT);
        CREATE TABLE sessions(id INTEGER PRIMARY KEY,user_id INTEGER,token_hash TEXT,expires_at TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);`);
      const provider=createSqlJsProvider(db);const auth=new AuthService(provider);
      await provider.run("INSERT INTO app.users(id,username,password_hash,role,can_view_full_cnpj,ativo,deve_trocar_senha) VALUES(1,?,?,?,?,1,0)",["fixture-leitura",await hashPassword("senha-apenas-fixture"),"visualizador",0]);
      const cookie=await import("@fastify/cookie");await a.register(cookie.default);
      a.addHook("onRequest",async r=>{r.user=(await auth.getUserBySessionToken(r.cookies.session))??undefined;});
      a.post("/fixture-login",async(_r,reply)=>{const l=await auth.login("fixture-leitura","senha-apenas-fixture");reply.setCookie("session",l.token);return {ok:true};});
      a.setErrorHandler((e,_r,reply)=>reply.code(Number((e as {statusCode?:number}).statusCode??500)).send({error:"tratado"}));
      await a.register(consolidacaoRoutes);
      mocks.principal=0;mocks.decidir=false;
      const registros=montarSnapshotIntegral([1,2].map(codPessoa=>({codPessoa,conflitoPf:0,cnpjOriginal:"04252011000110",razaoSocial:"EMPRESA SINTETICA LTDA",nomeRegistrado:"EMPRESA SINTETICA LTDA",atualizadoEm:null,pessoaEncontrada:1})),
        {formato:"fonte-integral/1",snapshotId:"INTPJ-20261006T180000Z-12345678",fonte:{host:"fixture",banco:"etcm",tabela:"comum.pessoa_juridica",chave:"cod_pessoa",consultaSha256:hashConsultaIntegral},inicioColeta:"2026-10-06T18:00:00Z",fimColeta:"2026-10-06T18:00:00Z",natureza:"ESTADO_OBSERVADO_ATUAL"}).registros;
      const entidade={...consolidarIntegral(registros).entidades[0],id:ID,versao:1,estadoTecnico:"ATIVO",estadoRevisao:"NAO_CONFERIDO"};
      mocks.entidade.mockResolvedValue(entidade);mocks.listar.mockResolvedValue([entidade]);
      mocks.buscar.mockResolvedValue({total:1,entidades:[entidade]});
      const login=await a.inject({method:"POST",url:"/fixture-login"});expect(login.statusCode).toBe(200);
      const headers={cookie:`session=${login.cookies[0].value}`};
      const ficha=await a.inject({url:`/api/piloto/consolidacao/entidades/${ID}`,headers});
      expect(ficha.statusCode).toBe(200);expect(ficha.json().entidade.cnpj).toBe("04252011000110");
      expect(ficha.json().entidade.razaoSocial).toBe("EMPRESA SINTETICA LTDA");expect(mocks.sujeito).not.toHaveBeenCalled();
      const lista=await a.inject({url:`/api/piloto/consolidacao/entidades?runId=${ID}`,headers});
      expect(lista.statusCode).toBe(200);expect(lista.json().entidades[0].cnpj).toBe("04252011000110");
      const busca=await a.inject({method:"POST",url:"/api/piloto/consolidacao/buscar",headers,payload:{runId:ID,termo:"04252011000110"}});
      expect(busca.statusCode).toBe(200);expect(busca.json().entidades[0].cnpj).toBe("04252011000110");
      expect(mocks.buscar.mock.calls[0][2]).toBe("04252011000110");
      for(const acao of ["CONFIRMAR","CORRIGIR","SEPARAR","REJEITAR","DESFAZER"]){
        expect((await a.inject({method:"POST",url:`/api/piloto/consolidacao/entidades/${ID}/conferencia`,headers,payload:{versao:1,acao,justificativa:"Tentativa de fixture"}})).statusCode).toBe(403);
      }
      expect(mocks.conferir).not.toHaveBeenCalled();
      await provider.run("UPDATE app.users SET ativo=0 WHERE id=1");
      expect((await a.inject({url:`/api/piloto/consolidacao/entidades/${ID}`,headers})).statusCode).toBe(401);
    }finally{await a.close();db.close();if(fs.existsSync(arquivo))fs.unlinkSync(arquivo);}
  });
});
