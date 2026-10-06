import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { estadoPiloto } from "../config/pilotoReal";
import { obterProviderCuradoria } from "../domain/curadoria/curadoriaProvider";
import { carregarSujeito } from "../domain/curadoria/curadoriaService";
import { possuiCapacidade } from "../domain/curadoria/capacidades";
import { mascararNome } from "../domain/pilotoReal/mascaramento";
import * as repo from "../domain/consolidacao/repository";
import { AppError } from "../utils/errors";

const idSchema = z.object({ id:z.string().uuid() });
const pedidoSchema = z.object({
  versao:z.number().int().positive(), acao:z.enum(["CONFIRMAR","CORRIGIR","SEPARAR","REJEITAR","DESFAZER"]),
  justificativa:z.string().trim().min(10).max(400), nomeDerivado:z.string().trim().min(1).max(120).optional(),
  membrosSeparar:z.array(z.string().regex(/^[a-f0-9]{32}$/)).min(1).max(100).optional()
}).strict();
function referencia(id:string, versao:number, i:number) {
  return createHash("sha256").update(`${id}:${versao}:${i}`).digest("hex").slice(0,32);
}

export async function consolidacaoRoutes(app:FastifyInstance) {
  async function contexto(request:FastifyRequest, decidir=false) {
    request.auditContext = {action:decidir ? "consolidacao_conferencia" : "consolidacao_consulta"};
    if (!estadoPiloto().ativo) throw new AppError("Consolidacao disponivel somente no piloto.",404,"PILOTO_INATIVO");
    if (!request.user) throw new AppError("Login requerido.",401,"AUTH_REQUIRED");
    const d=await obterProviderCuradoria();
    if (!d.disponivel) throw new AppError("Camada de trabalho indisponivel.",503,d.codigo,true);
    const sujeito=await carregarSujeito(d.provider,{
      usuarioId:request.user.id,username:request.user.username,papelLegado:request.user.role,podeVerCnpjIntegral:request.user.canViewFullCnpj
    });
    if (!possuiCapacidade(sujeito,"curadoria.caso.ler")) throw new AppError("Perfil sem acesso.",403,"CAPACIDADE_AUSENTE");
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
    return {total:await repo.contarEntidades(p,q.runId),entidades:entidades.map(e=>({id:e.id,versao:e.versao,estadoTecnico:e.estadoTecnico,
      estadoHumano:e.estadoRevisao,nome:mascararNome(e.nomeDerivado),regra:e.regra,membros:e.membros.length,conflitos:e.conflitos}))};
  });
  app.get("/api/piloto/consolidacao/entidades/:id",async request => {
    const {p}=await contexto(request);const {id}=idSchema.parse(request.params);
    const e=await repo.obterEntidade(p,id);
    if(!e)throw new AppError("Entidade inexistente.",404,"ENTIDADE_INEXISTENTE");
    return {entidade:{id:e.id,versao:e.versao,estadoTecnico:e.estadoTecnico,estadoHumano:e.estadoRevisao,
      nome:mascararNome(e.nomeDerivado),regra:e.regra,motivos:e.motivos,conflitos:e.conflitos,
      membros:e.membros.map((m,i)=>({chave:referencia(e.id,e.versao,i),rotulo:`C${i+1}`,
        nome:mascararNome(m.nomePreview),origemMatch:m.origemMatch,qualidade:m.qualidade,
        temCnpj:m.temCnpj,cnpjValido:m.cnpjValido}))},historico:await repo.listarHistoricoEntidade(p,id)};
  });
  app.post("/api/piloto/consolidacao/entidades/:id/ampliar",async request=>{
    const {p,sujeito}=await contexto(request,true);const {id}=idSchema.parse(request.params);
    const {justificativa}=z.object({justificativa:z.string().trim().min(10).max(400)}).strict().parse(request.body);
    if(!sujeito.podeVerCnpjIntegral)throw new AppError("Visao ampliada exige permissao individual.",403,"VISAO_AMPLIADA_NEGADA");
    const e=await repo.obterEntidade(p,id);if(!e)throw new AppError("Entidade inexistente.",404,"ENTIDADE_INEXISTENTE");
    await p.run(`INSERT INTO curated.consolidacao_historico(entidade_id,execucao_id,acao,ator,justificativa,antes_json,depois_json)
      VALUES(?,?,'VER_AMPLIADO',?,?,NULL,?)`,[id,e.execucaoId,sujeito.usuarioId,justificativa,JSON.stringify({versao:e.versao})]);
    request.auditContext={action:"consolidacao_visao_ampliada"};
    return {parcial:true,nomeDerivado:e.nomeDerivado,membros:e.membros.map((m,i)=>({
      chave:referencia(e.id,e.versao,i),rotulo:`C${i+1}`,nomeOriginalParcial:m.nomePreview,
      codPessoa:m.codPessoa,origemMatch:m.origemMatch,temCnpj:m.temCnpj,cnpjValido:m.cnpjValido
    })),aviso:"A fonte fornece somente previas parciais; nao ha razao social nem CNPJ completos."};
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
    await repo.conferirEntidade(p,{...pedido,id,ator:sujeito.usuarioId!,membrosSeparar});
    return {ok:true};
  });
}
