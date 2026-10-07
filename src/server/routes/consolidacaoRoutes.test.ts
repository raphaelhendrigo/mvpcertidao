import Fastify from "fastify";
import {describe,it,expect,vi,beforeEach} from "vitest";
const mocks=vi.hoisted(()=>({ativo:true,decidir:true,principal:7,caps:new Set<string>(),entidade:vi.fn(),conferir:vi.fn(),listar:vi.fn(),historico:vi.fn(),sujeito:vi.fn(),buscar:vi.fn(),
  unir:vi.fn(),excluir:vi.fn(),restaurar:vi.fn(),desfazer:vi.fn(),refazer:vi.fn(),reverter:vi.fn(),execucao:vi.fn()}));
vi.mock("../config/pilotoReal",()=>({estadoPiloto:()=>({ativo:mocks.ativo})}));
vi.mock("../domain/curadoria/curadoriaProvider",()=>({obterProviderCuradoria:async()=>({disponivel:true,provider:{}})}));
vi.mock("../domain/curadoria/curadoriaService",()=>({carregarSujeito:mocks.sujeito}));
vi.mock("../domain/curadoria/capacidades",()=>({possuiCapacidade:(_s:unknown,c:string)=>mocks.decidir&&mocks.caps.has(c)}));
vi.mock("../domain/consolidacao/repository",()=>({obterEntidade:mocks.entidade,conferirEntidade:mocks.conferir,
  listarEntidades:mocks.listar,listarExecucoes:async()=>[],listarHistoricoEntidade:mocks.historico,contarEntidades:async()=>1,buscarEntidades:mocks.buscar,
  proximasDecisoes:async()=>({desfazer:null,refazer:null}),unirEntidades:mocks.unir,excluirEntidade:mocks.excluir,restaurarEntidade:mocks.restaurar,
  desfazerDecisao:mocks.desfazer,refazerDecisao:mocks.refazer,reverterExecucao:mocks.reverter,obterExecucao:mocks.execucao,
  JUSTIFICATIVA_MINIMA:10,JUSTIFICATIVA_MINIMA_DESTRUTIVA:20}));
import {consolidacaoRoutes} from "./consolidacaoRoutes";
const ID="641479bb-ae71-4a2d-a0b8-133c688124f1";
async function app(login=true){
  const a=Fastify();a.addHook("preHandler",async r=>{if(login)r.user={id:3,username:"fixture",role:"analista",canViewFullCnpj:false,ativo:true,deveTrocarSenha:false};});
  a.setErrorHandler((e,_r,reply)=>reply.code((e as Error).name==="ZodError"?400:Number((e as {statusCode?:number}).statusCode??500)).send({error:"tratado"}));
  await a.register(consolidacaoRoutes);return a;
}
const TODAS=["consolidacao.entidade.ler","consolidacao.decisao.registrar","consolidacao.entidade.unir","consolidacao.entidade.excluir","consolidacao.entidade.restaurar",
  "consolidacao.decisao.desfazer","consolidacao.decisao.refazer","consolidacao.execucao.reverter","consolidacao.execucao.reverterComDecisoes"];
const desfechoFixture={id:ID,versao:3,estadoTecnico:"ATIVO",estadoRevisao:"CONFIRMADO",membros:[]};
beforeEach(()=>{vi.clearAllMocks();mocks.ativo=true;mocks.decidir=true;mocks.principal=7;mocks.caps=new Set(TODAS);mocks.historico.mockResolvedValue([]);
  for(const f of [mocks.conferir,mocks.unir,mocks.excluir,mocks.restaurar,mocks.desfazer,mocks.refazer])f.mockResolvedValue(desfechoFixture);
  mocks.reverter.mockResolvedValue({id:ID,estado:"REVERTIDA"});mocks.execucao.mockResolvedValue({id:ID,estado:"CONCLUIDA"});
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
      db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,password_hash TEXT,role TEXT,can_view_full_cnpj INTEGER,failed_attempts INTEGER DEFAULT 0,locked_until TEXT,ativo INTEGER,deve_trocar_senha INTEGER,senha_provisoria_expira_em TEXT,updated_at TEXT);
        CREATE TABLE sessions(id INTEGER PRIMARY KEY,user_id INTEGER,token_hash TEXT,expires_at TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);`);
      const provider=createSqlJsProvider(db);const auth=new AuthService(provider);
      await provider.run("INSERT INTO app.users(id,username,password_hash,role,can_view_full_cnpj,ativo,deve_trocar_senha) VALUES(1,?,?,?,?,1,0)",["fixture-leitura",await hashPassword("senha-apenas-fixture"),"visualizador",0]);
      const cookie=await import("@fastify/cookie");await a.register(cookie.default);
      a.addHook("onRequest",async r=>{r.user=(await auth.getUserBySessionToken(r.cookies.session))??undefined;});
      a.post("/fixture-login",async(_r,reply)=>{const l=await auth.login("fixture-leitura","senha-apenas-fixture");reply.setCookie("session",l.token);return {ok:true};});
      a.setErrorHandler((e,_r,reply)=>reply.code((e as Error).name==="ZodError"?400:Number((e as {statusCode?:number}).statusCode??500)).send({error:"tratado"}));
      await a.register(consolidacaoRoutes);
      mocks.principal=0;mocks.decidir=false;
      const registros=montarSnapshotIntegral([1,2].map(codPessoa=>({codPessoa,conflitoPf:0,cnpjOriginal:"99970008000148",razaoSocial:"EMPRESA SINTETICA LTDA",nomeRegistrado:"EMPRESA SINTETICA LTDA",atualizadoEm:null,pessoaEncontrada:1})),
        {formato:"fonte-integral/1",snapshotId:"INTPJ-20261006T180000Z-99970013",fonte:{host:"fixture",banco:"etcm",tabela:"comum.pessoa_juridica",chave:"cod_pessoa",consultaSha256:hashConsultaIntegral},inicioColeta:"2026-10-06T18:00:00Z",fimColeta:"2026-10-06T18:00:00Z",natureza:"ESTADO_OBSERVADO_ATUAL"}).registros;
      const entidade={...consolidarIntegral(registros).entidades[0],id:ID,versao:1,estadoTecnico:"ATIVO",estadoRevisao:"NAO_CONFERIDO"};
      mocks.entidade.mockResolvedValue(entidade);mocks.listar.mockResolvedValue([entidade]);
      mocks.buscar.mockResolvedValue({total:1,entidades:[entidade]});
      const login=await a.inject({method:"POST",url:"/fixture-login"});expect(login.statusCode).toBe(200);
      const headers={cookie:`session=${login.cookies[0].value}`};
      const ficha=await a.inject({url:`/api/piloto/consolidacao/entidades/${ID}`,headers});
      expect(ficha.statusCode).toBe(200);expect(ficha.json().entidade.cnpj).toBe("99970008000148");
      expect(ficha.json().entidade.razaoSocial).toBe("EMPRESA SINTETICA LTDA");expect(mocks.sujeito).not.toHaveBeenCalled();
      const lista=await a.inject({url:`/api/piloto/consolidacao/entidades?runId=${ID}`,headers});
      expect(lista.statusCode).toBe(200);expect(lista.json().entidades[0].cnpj).toBe("99970008000148");
      const busca=await a.inject({method:"POST",url:"/api/piloto/consolidacao/buscar",headers,payload:{runId:ID,termo:"99970008000148"}});
      expect(busca.statusCode).toBe(200);expect(busca.json().entidades[0].cnpj).toBe("99970008000148");
      expect(mocks.buscar.mock.calls[0][2]).toBe("99970008000148");
      for(const acao of ["CONFIRMAR","CORRIGIR","SEPARAR","REJEITAR","DESFAZER"]){
        expect((await a.inject({method:"POST",url:`/api/piloto/consolidacao/entidades/${ID}/conferencia`,headers,payload:{versao:1,acao,justificativa:"Tentativa de fixture"}})).statusCode).toBe(403);
      }
      expect(mocks.conferir).not.toHaveBeenCalled();
      await provider.run("UPDATE app.users SET ativo=0 WHERE id=1");
      expect((await a.inject({url:`/api/piloto/consolidacao/entidades/${ID}`,headers})).statusCode).toBe(401);
    }finally{await a.close();db.close();if(fs.existsSync(arquivo))fs.unlinkSync(arquivo);}
  });
  describe("atos de curador pleno (ADR-024)",()=>{
    const chave="11111111-2222-4333-8444-555555555555";
    const OUTRO="641479bb-ae71-4a2d-a0b8-133c688124f2";
    const rotas=()=>[
      {url:`/api/piloto/consolidacao/entidades/${ID}/excluir`,payload:{versao:2,justificativa:"Exclusao logica sintetica justificada",confirmacao:"EXCLUIR",chaveIdempotencia:chave},cap:"consolidacao.entidade.excluir",fn:mocks.excluir},
      {url:`/api/piloto/consolidacao/entidades/${ID}/restaurar`,payload:{versao:2,justificativa:"Restauracao sintetica",chaveIdempotencia:chave},cap:"consolidacao.entidade.restaurar",fn:mocks.restaurar},
      {url:`/api/piloto/consolidacao/entidades/${ID}/desfazer`,payload:{versao:2,justificativa:"Desfazer sintetico",chaveIdempotencia:chave},cap:"consolidacao.decisao.desfazer",fn:mocks.desfazer},
      {url:`/api/piloto/consolidacao/entidades/${ID}/refazer`,payload:{versao:2,justificativa:"Refazer sintetico",chaveIdempotencia:chave},cap:"consolidacao.decisao.refazer",fn:mocks.refazer},
      {url:"/api/piloto/consolidacao/unir",payload:{entidades:[{id:ID,versao:2},{id:OUTRO,versao:1}],justificativa:"Uniao sintetica",chaveIdempotencia:chave},cap:"consolidacao.entidade.unir",fn:mocks.unir},
      {url:`/api/piloto/consolidacao/execucoes/${ID}/reverter`,payload:{justificativa:"Reversao sintetica de execucao inteira",confirmacao:"REVERTER"},cap:"consolidacao.execucao.reverter",fn:mocks.reverter}
    ];
    const atorDe=(chamada:unknown[])=>chamada.length>=4?(chamada[3] as {ator:number}).ator:(chamada[1] as {ator:number}).ator;
    it("cada ato exige capacidade propria e usa o principal da sessao como autor",async()=>{
      const a=await app();
      for(const r of rotas()){
        mocks.caps=new Set(TODAS.filter(c=>c!==r.cap));
        const negado=await a.inject({method:"POST",url:r.url,payload:r.payload});
        expect(negado.statusCode,r.url).toBe(403);expect(r.fn).not.toHaveBeenCalled();
        mocks.caps=new Set([r.cap]);
        expect((await a.inject({method:"POST",url:r.url,payload:{...r.payload,ator:999}})).statusCode,r.url).toBe(400);
        const aceito=await a.inject({method:"POST",url:r.url,payload:r.payload});
        expect(aceito.statusCode,r.url).toBe(200);
        expect(atorDe(r.fn.mock.calls.at(-1)!),r.url).toBe(7);
        expect(aceito.body).not.toMatch(/EMPRESA|99970008000148/);
      }
      await a.close();
    });
    it("sem principal projetado nenhum ato e aceito, mesmo com a capacidade",async()=>{
      const a=await app();mocks.sujeito.mockImplementation(async()=>({usuarioId:null}));
      for(const r of rotas())expect((await a.inject({method:"POST",url:r.url,payload:r.payload})).statusCode,r.url).toBe(403);
      await a.close();
    });
    it("justificativa curta, confirmacao errada e chave ausente sao 400 antes de qualquer escrita",async()=>{
      const a=await app();
      const casos=[
        {url:`/api/piloto/consolidacao/entidades/${ID}/excluir`,payload:{versao:2,justificativa:"Exclusao logica sintetica justificada",confirmacao:"excluir",chaveIdempotencia:chave}},
        {url:`/api/piloto/consolidacao/entidades/${ID}/excluir`,payload:{versao:2,justificativa:"so dezenove letras",confirmacao:"EXCLUIR",chaveIdempotencia:chave}},
        {url:`/api/piloto/consolidacao/entidades/${ID}/desfazer`,payload:{versao:2,justificativa:"curta",chaveIdempotencia:chave}},
        {url:`/api/piloto/consolidacao/entidades/${ID}/refazer`,payload:{versao:2,justificativa:"Refazer sintetico"}},
        {url:"/api/piloto/consolidacao/unir",payload:{entidades:[{id:ID,versao:2}],justificativa:"Uniao sintetica",chaveIdempotencia:chave}},
        {url:"/api/piloto/consolidacao/unir",payload:{entidades:[{id:ID,versao:2},{id:OUTRO,versao:1}],justificativa:"Uniao forcada curta",forcarSobreRecusa:true,chaveIdempotencia:chave}},
        {url:`/api/piloto/consolidacao/execucoes/${ID}/reverter`,payload:{justificativa:"Reversao sintetica de execucao inteira",confirmacao:"SIM"}}
      ];
      for(const c of casos)expect((await a.inject({method:"POST",url:c.url,payload:c.payload})).statusCode,JSON.stringify(c.payload)).toBe(400);
      for(const f of [mocks.excluir,mocks.desfazer,mocks.refazer,mocks.unir,mocks.reverter])expect(f).not.toHaveBeenCalled();
      await a.close();
    });
    it("reverter com decisoes humanas exige a capacidade especifica e a flag chega ao repositorio",async()=>{
      const a=await app();const url=`/api/piloto/consolidacao/execucoes/${ID}/reverter`;
      const payload={justificativa:"Reversao sintetica com decisoes humanas",confirmacao:"REVERTER",comDecisoes:true};
      mocks.caps=new Set(["consolidacao.execucao.reverter"]);
      expect((await a.inject({method:"POST",url,payload})).statusCode).toBe(403);
      mocks.caps=new Set(["consolidacao.execucao.reverterComDecisoes"]);
      expect((await a.inject({method:"POST",url,payload})).statusCode).toBe(200);
      expect(mocks.reverter.mock.calls[0][3]).toEqual({comDecisoes:true,ator:7});
      await a.close();
    });
    it("senha provisoria e visitante sem sessao nao alcancam nenhum ato novo",async()=>{
      const anon=await app(false);
      for(const r of rotas())expect((await anon.inject({method:"POST",url:r.url,payload:r.payload})).statusCode,r.url).toBe(401);
      await anon.close();
      const a=Fastify();a.addHook("preHandler",async r=>{r.user={id:3,username:"fixture",role:"analista",canViewFullCnpj:true,ativo:true,deveTrocarSenha:true};});
      a.setErrorHandler((e,_r,reply)=>reply.code(Number((e as {statusCode?:number}).statusCode??500)).send({error:(e as {code?:string}).code}));
      await a.register(consolidacaoRoutes);
      for(const r of rotas()){const x=await a.inject({method:"POST",url:r.url,payload:r.payload});expect(x.statusCode).toBe(403);expect(x.json().error).toBe("TROCA_SENHA_PENDENTE");}
      for(const f of [mocks.excluir,mocks.restaurar,mocks.desfazer,mocks.refazer,mocks.unir,mocks.reverter])expect(f).not.toHaveBeenCalled();
      await a.close();
    });
  });
  it("cadeia com sessao real de curador sintetico: provisoria bloqueia tudo; liberada le integral e executa todos os atos",async()=>{
    const fs=await import("node:fs");const os=await import("node:os");const path=await import("node:path");
    const {LocalSqlite}=await import("../db/sqlite");const {createSqlJsProvider}=await import("../db/appDb/sqljsProvider");
    const {AuthService}=await import("../auth/authService");const {hashPassword}=await import("../auth/password");
    const {registrarGuardaTrocaSenha}=await import("../security/trocaSenhaPendente");
    const arquivo=path.join(os.tmpdir(),`curador-cadeia-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);
    const db=await LocalSqlite.open(arquivo,{writeLock:false,label:"fixture-curador"});
    const a=Fastify();const senha=["fixture","curador","provisoria"].join("-");
    try{
      db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,password_hash TEXT,role TEXT,can_view_full_cnpj INTEGER,failed_attempts INTEGER DEFAULT 0,locked_until TEXT,ativo INTEGER,deve_trocar_senha INTEGER,senha_provisoria_expira_em TEXT,updated_at TEXT);
        CREATE TABLE sessions(id INTEGER PRIMARY KEY,user_id INTEGER,token_hash TEXT,expires_at TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);`);
      const provider=createSqlJsProvider(db);const auth=new AuthService(provider);
      await provider.run("INSERT INTO app.users(id,username,password_hash,role,can_view_full_cnpj,ativo,deve_trocar_senha) VALUES(1,?,?,?,?,1,1)",["fixture-curador",await hashPassword(senha),"analista",1]);
      const cookie=await import("@fastify/cookie");await a.register(cookie.default);
      a.addHook("onRequest",async r=>{r.user=(await auth.getUserBySessionToken(r.cookies.session))??undefined;});
      registrarGuardaTrocaSenha(a);
      a.post("/api/auth/login",async(_r,reply)=>{const l=await auth.login("fixture-curador",senha);reply.setCookie("session",l.token);return {ok:true};});
      a.setErrorHandler((e,_r,reply)=>reply.code((e as Error).name==="ZodError"?400:Number((e as {statusCode?:number}).statusCode??500)).send({error:(e as {code?:string}).code}));
      await a.register(consolidacaoRoutes);
      const entrar=async()=>({cookie:`session=${(await a.inject({method:"POST",url:"/api/auth/login"})).cookies[0].value}`});
      const atos=[
        {url:`/api/piloto/consolidacao/entidades/${ID}/conferencia`,payload:{versao:2,acao:"CONFIRMAR",justificativa:"Conferencia sintetica"}},
        {url:`/api/piloto/consolidacao/entidades/${ID}/excluir`,payload:{versao:2,justificativa:"Exclusao logica sintetica justificada",confirmacao:"EXCLUIR",chaveIdempotencia:"aaaaaaaa-1111-4111-8111-111111111111"}},
        {url:`/api/piloto/consolidacao/entidades/${ID}/restaurar`,payload:{versao:2,justificativa:"Restauracao sintetica",chaveIdempotencia:"aaaaaaaa-2222-4111-8111-111111111111"}},
        {url:`/api/piloto/consolidacao/entidades/${ID}/desfazer`,payload:{versao:2,justificativa:"Desfazer sintetico",chaveIdempotencia:"aaaaaaaa-3333-4111-8111-111111111111"}},
        {url:`/api/piloto/consolidacao/entidades/${ID}/refazer`,payload:{versao:2,justificativa:"Refazer sintetico",chaveIdempotencia:"aaaaaaaa-4444-4111-8111-111111111111"}},
        {url:"/api/piloto/consolidacao/unir",payload:{entidades:[{id:ID,versao:2},{id:"641479bb-ae71-4a2d-a0b8-133c688124f2",versao:1}],justificativa:"Uniao sintetica",chaveIdempotencia:"aaaaaaaa-5555-4111-8111-111111111111"}},
        {url:`/api/piloto/consolidacao/execucoes/${ID}/reverter`,payload:{justificativa:"Reversao sintetica com decisoes humanas",confirmacao:"REVERTER",comDecisoes:true}}
      ];
      mocks.entidade.mockResolvedValue({id:ID,versao:2,estadoTecnico:"ATIVO",estadoRevisao:"NAO_CONFERIDO",nomeDerivado:"EMPRESA SINTETICA LTDA",regra:"CNPJ_COMPLETO_VALIDO_IGUAL_NOME_COMPATIVEL",motivos:[],conflitos:[],
        empresarial:{cnpjOriginal:"99970008000148",cnpjCanonico:"99970008000148",razaoSocial:"EMPRESA SINTETICA LTDA",nomeRegistrado:"EMPRESA SINTETICA LTDA",nomeFantasia:null,nomesAlternativos:[],proveniencia:{banco:"fixture"},origemSobrevivente:"fixture:1",politicaSobrevivencia:"x"},
        membros:[{chave:"fixture:1",nomePreview:"",codPessoa:1,nomeHash:"",origemMatch:"cnpj",qualidade:"fixture",empresarial:{cnpjCanonico:"99970008000148",cnpjOriginal:"99970008000148",razaoSocial:"EMPRESA SINTETICA LTDA",nomeRegistrado:"EMPRESA SINTETICA LTDA"}}]});
      // 1) provisoria: leitura e todos os atos recusados pela guarda global
      const pendente=await entrar();
      expect((await a.inject({url:`/api/piloto/consolidacao/entidades/${ID}`,headers:pendente})).statusCode).toBe(403);
      for(const x of atos)expect((await a.inject({method:"POST",url:x.url,headers:pendente,payload:x.payload})).json().error.code,x.url).toBe("TROCA_SENHA_PENDENTE");
      // 2) troca concluida (a troca real e provada em trocaSenhaPendente.test contra o app inteiro)
      await provider.run("UPDATE app.users SET deve_trocar_senha=0 WHERE id=1");await provider.run("DELETE FROM app.sessions WHERE user_id=1");
      const liberada=await entrar();
      const ficha=await a.inject({url:`/api/piloto/consolidacao/entidades/${ID}`,headers:liberada});
      expect(ficha.statusCode).toBe(200);expect(ficha.json().entidade.cnpj).toBe("99970008000148");expect(ficha.json().entidade.razaoSocial).toBe("EMPRESA SINTETICA LTDA");
      // 3) todos os atos do curador pleno, com autoria do principal da sessao
      for(const x of atos){const r=await a.inject({method:"POST",url:x.url,headers:liberada,payload:x.payload});expect(r.statusCode,x.url).toBe(200);}
      for(const f of [mocks.conferir,mocks.excluir,mocks.restaurar,mocks.desfazer,mocks.refazer,mocks.unir,mocks.reverter])expect(f).toHaveBeenCalledTimes(1);
      expect(mocks.unir.mock.calls[0][1].ator).toBe(7);expect(mocks.reverter.mock.calls[0][3]).toEqual({comDecisoes:true,ator:7});
    }finally{await a.close();db.close();if(fs.existsSync(arquivo))fs.unlinkSync(arquivo);}
  });
});
