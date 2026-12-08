import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { estadoPiloto } from "../config/pilotoReal";
import { obterProviderCuradoria } from "../domain/curadoria/curadoriaProvider";
import { carregarSujeito } from "../domain/curadoria/curadoriaService";
import { possuiCapacidade, type CapacidadeCuradoria } from "../domain/curadoria/capacidades";
import * as repo from "../domain/consolidacao/repository";
import type { PersistenceProvider } from "../db/appDb/persistenceProvider";
import { AppError } from "../utils/errors";

const idSchema = z.object({ id:z.string().uuid() });
const ref = z.string().regex(/^[a-f0-9]{32}$/);
const chave = z.string().regex(/^[A-Za-z0-9-]{8,80}$/);
const justificativa = z.string().trim().min(repo.JUSTIFICATIVA_MINIMA).max(400);
const destrutiva = z.string().trim().min(repo.JUSTIFICATIVA_MINIMA_DESTRUTIVA).max(400);
const pedidoSchema = z.object({
  versao:z.number().int().positive(), acao:z.enum(["CONFIRMAR","CORRIGIR","SEPARAR","REJEITAR","DESFAZER"]),
  justificativa, nomeDerivado:z.string().trim().min(1).max(255).optional(),
  membrosSeparar:z.array(ref).min(1).max(100).optional(), sobrevivente:ref.optional(), chaveIdempotencia:chave.optional()
}).strict();
const atoSchema = z.object({ versao:z.number().int().positive(), justificativa, chaveIdempotencia:chave }).strict();
const excluirSchema = z.object({ versao:z.number().int().positive(), justificativa:destrutiva, confirmacao:z.literal("EXCLUIR"), chaveIdempotencia:chave }).strict();
const unirSchema = z.object({
  entidades:z.array(z.object({id:z.string().uuid(),versao:z.number().int().positive()}).strict()).min(2).max(50),
  justificativa, forcarSobreRecusa:z.boolean().default(false), chaveIdempotencia:chave
}).strict();
const reverterSchema = z.object({ justificativa:destrutiva, confirmacao:z.literal("REVERTER"), comDecisoes:z.boolean().default(false) }).strict();
const ESTADOS_FILTRO = ["","NAO_CONFERIDO","CONFIRMADO","CORRIGIDO","REJEITADO","SEPARADO","UNIDO","EXCLUIDO"] as const;
const CAPACIDADE_DA_ACAO: Record<string,CapacidadeCuradoria> = {
  CONFIRMAR:"consolidacao.decisao.registrar", CORRIGIR:"consolidacao.decisao.registrar", SEPARAR:"consolidacao.decisao.registrar",
  REJEITAR:"consolidacao.decisao.registrar", DESFAZER:"consolidacao.decisao.desfazer"
};
function referencia(id:string, versao:number, i:number) {
  return createHash("sha256").update(`${id}:${versao}:${i}`).digest("hex").slice(0,32);
}

export async function consolidacaoRoutes(app:FastifyInstance) {
  const resumo=(e:repo.EntidadeConsolidada)=>({id:e.id,versao:e.versao,estadoTecnico:e.estadoTecnico,
    estadoHumano:e.estadoRevisao,nome:e.nomeDerivado,cnpj:e.empresarial?.cnpjCanonico||null,
    dadosIntegrais:Boolean(e.empresarial),razaoSocial:e.empresarial?.razaoSocial??null,nomeRegistrado:e.empresarial?.nomeRegistrado??null,
    regra:e.regra,membros:e.membros.length,conflitos:e.conflitos});
  // Resposta de mutacao: estado minimo, sem nomes nem documentos (a tela recarrega a ficha).
  const desfecho=(e:repo.ResultadoAto)=>({ok:true,id:e.id,versao:e.versao,estadoTecnico:e.estadoTecnico,estadoHumano:e.estadoRevisao,
    repetida:Boolean(e.repetida),alertas:e.alertas??[]});
  async function contexto(request:FastifyRequest, capacidade?:CapacidadeCuradoria):Promise<{p:PersistenceProvider;ator:number}> {
    request.auditContext = {action:"consolidacao_consulta"};
    if (!estadoPiloto().ativo) throw new AppError("Consolidacao disponivel somente no piloto.",404,"PILOTO_INATIVO");
    if (!request.user) throw new AppError("Login requerido.",401,"AUTH_REQUIRED");
    if(!request.user.ativo)throw new AppError("Conta desativada.",403,"CONTA_INATIVA");
    // Senha provisoria e conhecida por quem provisionou: dados integrais so depois da troca.
    if(request.user.deveTrocarSenha)throw new AppError("Troque a senha provisoria antes de consultar.",403,"TROCA_SENHA_PENDENTE");
    const d=await obterProviderCuradoria();
    if (!d.disponivel) throw new AppError("Camada de trabalho indisponivel.",503,d.codigo,true);
    if(!capacidade)return {p:d.provider,ator:0};
    return {p:d.provider,ator:await autorizar(request,d.provider,capacidade)};
  }
  async function autorizar(request:FastifyRequest,provider:PersistenceProvider,capacidade:CapacidadeCuradoria):Promise<number>{
    request.auditContext = {action:`consolidacao_${capacidade.split(".").slice(1).join("_")}`};
    const user=request.user!;
    const sujeito=await carregarSujeito(provider,{
      usuarioId:user.id,username:user.username,papelLegado:user.role,podeVerCnpjIntegral:user.canViewFullCnpj
    });
    // Autoria vem do principal projetado da sessao, nunca do corpo.
    if (!possuiCapacidade(sujeito,capacidade) || sujeito.usuarioId===null) {
      throw new AppError("Acao exige perfil institucional com esta capacidade e principal ativo.",403,"CAPACIDADE_AUSENTE");
    }
    return sujeito.usuarioId;
  }
  async function entidadeOu404(p:PersistenceProvider,id:string){
    const e=await repo.obterEntidade(p,id);if(!e)throw new AppError("Entidade inexistente.",404,"ENTIDADE_INEXISTENTE");return e;
  }
  const membroPorRef=(e:repo.EntidadeConsolidada,r:string)=>{
    const i=e.membros.findIndex((_,k)=>referencia(e.id,e.versao,k)===r);
    if(i<0)throw new AppError("Membro fora da entidade.",400,"MEMBRO_INVALIDO");return e.membros[i].chave;
  };

  app.get("/api/piloto/consolidacao/execucoes",async request => {
    const {p}=await contexto(request);return {execucoes:await repo.listarExecucoes(p)};
  });
  app.get("/api/piloto/consolidacao/entidades",async request => {
    const {p}=await contexto(request);
    const q=z.object({runId:z.string().uuid(),limite:z.coerce.number().int().min(1).max(100).default(50),offset:z.coerce.number().int().min(0).max(100000).default(0)}).parse(request.query);
    const entidades=await repo.listarEntidades(p,q.runId,q.limite,q.offset);
    return {total:await repo.contarEntidades(p,q.runId),entidades:entidades.map(resumo)};
  });
  app.post("/api/piloto/consolidacao/buscar",async request=>{
    const {p}=await contexto(request);
    const q=z.object({runId:z.string().uuid(),termo:z.string().trim().max(255).default(""),estado:z.enum(ESTADOS_FILTRO).default(""),
      limite:z.number().int().min(1).max(100).default(50),offset:z.number().int().min(0).max(100000).default(0)}).strict().parse(request.body);
    const r=await repo.buscarEntidades(p,q.runId,q.termo,q.estado,q.offset,q.limite);
    return {total:r.total,entidades:r.entidades.map(resumo)};
  });
  app.get("/api/piloto/consolidacao/entidades/:id",async request => {
    const {p}=await contexto(request);const {id}=idSchema.parse(request.params);
    const e=await entidadeOu404(p,id);
    return {entidade:{id:e.id,versao:e.versao,estadoTecnico:e.estadoTecnico,estadoHumano:e.estadoRevisao,
      nome:e.nomeDerivado,cnpj:e.empresarial?.cnpjCanonico||null,dadosIntegrais:Boolean(e.empresarial),
      razaoSocial:e.empresarial?.razaoSocial??null,nomeRegistrado:e.empresarial?.nomeRegistrado??null,
      nomeFantasia:e.empresarial?.nomeFantasia??null,cnpjOriginal:e.empresarial?.cnpjOriginal??null,
      nomesAlternativos:e.empresarial?.nomesAlternativos??[],proveniencia:e.empresarial?.proveniencia??null,
      politicaSobrevivencia:e.empresarial?.politicaSobrevivencia??null,
      regra:e.regra,motivos:e.motivos,conflitos:e.conflitos,
      membros:e.membros.map((m,i)=>({chave:referencia(e.id,e.versao,i),rotulo:`C${i+1}`,
        nome:m.empresarial?.nomeRegistrado??m.nomePreview,razaoSocial:m.empresarial?.razaoSocial??null,
        cnpj:m.empresarial?.cnpjCanonico||null,cnpjOriginal:m.empresarial?.cnpjOriginal??null,
        dadosIntegrais:Boolean(m.empresarial),origemMatch:m.origemMatch,qualidade:m.qualidade,
        temCnpj:m.temCnpj,cnpjValido:m.cnpjValido,sobrevivente:Boolean(e.empresarial)&&e.empresarial?.origemSobrevivente===m.chave}))},
      proximas:await repo.proximasDecisoes(p,id),historico:await repo.listarHistoricoEntidade(p,id)};
  });
  app.post("/api/piloto/consolidacao/entidades/:id/conferencia",async request=>{
    const {p}=await contexto(request);const pedido=pedidoSchema.parse(request.body);
    const ator=await autorizar(request,p,CAPACIDADE_DA_ACAO[pedido.acao]);const {id}=idSchema.parse(request.params);
    const e=await entidadeOu404(p,id);
    if(e.versao!==pedido.versao)throw new AppError("Resultado alterado. Recarregue antes de conferir.",409,"VERSAO_DIVERGENTE");
    const membrosSeparar=pedido.membrosSeparar?.map(r=>membroPorRef(e,r));
    const sobrevivente=pedido.sobrevivente?membroPorRef(e,pedido.sobrevivente):undefined;
    return desfecho(await repo.conferirEntidade(p,{...pedido,id,ator,membrosSeparar,sobrevivente}));
  });
  for(const [rota,capacidade,executar] of [
    ["desfazer","consolidacao.decisao.desfazer",repo.desfazerDecisao],
    ["refazer","consolidacao.decisao.refazer",repo.refazerDecisao],
    ["restaurar","consolidacao.entidade.restaurar",repo.restaurarEntidade]
  ] as const){
    app.post(`/api/piloto/consolidacao/entidades/:id/${rota}`,async request=>{
      const {p}=await contexto(request);const corpo=atoSchema.parse(request.body);
      const ator=await autorizar(request,p,capacidade);const {id}=idSchema.parse(request.params);
      await entidadeOu404(p,id);
      return desfecho(await executar(p,{...corpo,id,ator}));
    });
  }
  app.post("/api/piloto/consolidacao/entidades/:id/excluir",async request=>{
    const {p}=await contexto(request);const {confirmacao:_c,...corpo}=excluirSchema.parse(request.body);
    const ator=await autorizar(request,p,"consolidacao.entidade.excluir");const {id}=idSchema.parse(request.params);
    await entidadeOu404(p,id);
    return desfecho(await repo.excluirEntidade(p,{...corpo,id,ator}));
  });
  app.post("/api/piloto/consolidacao/unir",async request=>{
    const {p}=await contexto(request);const corpo=unirSchema.parse(request.body);
    if(corpo.forcarSobreRecusa&&corpo.justificativa.length<repo.JUSTIFICATIVA_MINIMA_DESTRUTIVA)
      throw new AppError(`Uniao sobre recusa exige justificativa com ${repo.JUSTIFICATIVA_MINIMA_DESTRUTIVA} caracteres.`,400,"JUSTIFICATIVA_CURTA");
    const ator=await autorizar(request,p,"consolidacao.entidade.unir");
    return desfecho(await repo.unirEntidades(p,{ids:corpo.entidades.map(e=>e.id),versoes:corpo.entidades.map(e=>e.versao),
      justificativa:corpo.justificativa,forcarSobreRecusa:corpo.forcarSobreRecusa,chaveIdempotencia:corpo.chaveIdempotencia,ator}));
  });
  app.post("/api/piloto/consolidacao/execucoes/:id/reverter",async request=>{
    const {p}=await contexto(request);const corpo=reverterSchema.parse(request.body);
    const ator=await autorizar(request,p,corpo.comDecisoes?"consolidacao.execucao.reverterComDecisoes":"consolidacao.execucao.reverter");
    const {id}=idSchema.parse(request.params);
    if(!(await repo.obterExecucao(p,id)))throw new AppError("Execucao inexistente.",404,"EXECUCAO_INEXISTENTE");
    const r=await repo.reverterExecucao(p,id,corpo.justificativa,{comDecisoes:corpo.comDecisoes,ator});
    return {ok:true,id:r.id,estado:r.estado};
  });
}
