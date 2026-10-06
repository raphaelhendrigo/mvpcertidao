import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { estadoPiloto } from "../config/pilotoReal";
import { obterProviderCuradoria } from "../domain/curadoria/curadoriaProvider";
import { carregarSujeito } from "../domain/curadoria/curadoriaService";
import { possuiCapacidade } from "../domain/curadoria/capacidades";
import * as repo from "../domain/consolidacao/repository";
import { AppError } from "../utils/errors";

const idSchema = z.object({ id:z.string().uuid() });
const pedidoSchema = z.object({
  versao:z.number().int().positive(), acao:z.enum(["CONFIRMAR","CORRIGIR","SEPARAR","REJEITAR","DESFAZER"]),
  justificativa:z.string().trim().min(10).max(400), nomeDerivado:z.string().trim().min(1).max(255).optional(),
  membrosSeparar:z.array(z.string().regex(/^[a-f0-9]{32}$/)).min(1).max(100).optional()
}).strict();
function referencia(id:string, versao:number, i:number) {
  return createHash("sha256").update(`${id}:${versao}:${i}`).digest("hex").slice(0,32);
}

export async function consolidacaoRoutes(app:FastifyInstance) {
  const resumo=(e:repo.EntidadeConsolidada)=>({id:e.id,versao:e.versao,estadoTecnico:e.estadoTecnico,
    estadoHumano:e.estadoRevisao,nome:e.nomeDerivado,cnpj:e.empresarial?.cnpjCanonico||null,
    dadosIntegrais:Boolean(e.empresarial),razaoSocial:e.empresarial?.razaoSocial??null,nomeRegistrado:e.empresarial?.nomeRegistrado??null,
    regra:e.regra,membros:e.membros.length,conflitos:e.conflitos});
  async function contexto(request:FastifyRequest, decidir=false) {
    request.auditContext = {action:decidir ? "consolidacao_conferencia" : "consolidacao_consulta"};
    if (!estadoPiloto().ativo) throw new AppError("Consolidacao disponivel somente no piloto.",404,"PILOTO_INATIVO");
    if (!request.user) throw new AppError("Login requerido.",401,"AUTH_REQUIRED");
    if(!request.user.ativo)throw new AppError("Conta desativada.",403,"CONTA_INATIVA");
    // Senha provisoria e conhecida por quem provisionou: dados integrais so depois da troca.
    if(request.user.deveTrocarSenha)throw new AppError("Troque a senha provisoria antes de consultar.",403,"TROCA_SENHA_PENDENTE");
    const d=await obterProviderCuradoria();
    if (!d.disponivel) throw new AppError("Camada de trabalho indisponivel.",503,d.codigo,true);
    if(!decidir)return {p:d.provider,sujeito:null};
    const sujeito=await carregarSujeito(d.provider,{
      usuarioId:request.user.id,username:request.user.username,papelLegado:request.user.role,podeVerCnpjIntegral:request.user.canViewFullCnpj
    });
    if (decidir && (!possuiCapacidade(sujeito,"curadoria.decisao.registrar") || sujeito.usuarioId===null)) {
      throw new AppError("Conferencia exige perfil institucional e principal ativo.",403,"CAPACIDADE_AUSENTE");
    }
    return {p:d.provider,sujeito};
  }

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
    const q=z.object({runId:z.string().uuid(),termo:z.string().trim().max(255).default(""),estado:z.enum(["","NAO_CONFERIDO","CONFIRMADO","CORRIGIDO","REJEITADO"]).default(""),
      limite:z.number().int().min(1).max(100).default(50),offset:z.number().int().min(0).max(100000).default(0)}).strict().parse(request.body);
    const r=await repo.buscarEntidades(p,q.runId,q.termo,q.estado,q.offset,q.limite);
    return {total:r.total,entidades:r.entidades.map(resumo)};
  });
  app.get("/api/piloto/consolidacao/entidades/:id",async request => {
    const {p}=await contexto(request);const {id}=idSchema.parse(request.params);
    const e=await repo.obterEntidade(p,id);
    if(!e)throw new AppError("Entidade inexistente.",404,"ENTIDADE_INEXISTENTE");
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
        temCnpj:m.temCnpj,cnpjValido:m.cnpjValido}))},historico:await repo.listarHistoricoEntidade(p,id)};
  });
  app.post("/api/piloto/consolidacao/entidades/:id/conferencia",async request=>{
    const {p,sujeito}=await contexto(request,true);const {id}=idSchema.parse(request.params);
    const pedido=pedidoSchema.parse(request.body);const e=await repo.obterEntidade(p,id);
    if(!e)throw new AppError("Entidade inexistente.",404,"ENTIDADE_INEXISTENTE");
    if(e.versao!==pedido.versao)throw new AppError("Resultado alterado. Recarregue antes de conferir.",409,"VERSAO_DIVERGENTE");
    const refs=e.membros.map((_,i)=>referencia(e.id,e.versao,i));
    const membrosSeparar=pedido.membrosSeparar?.map(ref=>{
      const i=refs.indexOf(ref);if(i<0)throw new AppError("Membro fora da entidade.",400,"MEMBRO_INVALIDO");return e.membros[i].chave;
    });
    await repo.conferirEntidade(p,{...pedido,id,ator:sujeito!.usuarioId!,membrosSeparar});
    return {ok:true};
  });
}
