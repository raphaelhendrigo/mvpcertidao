/**
 * ROTAS DO PILOTO REAL (`/api/piloto/*`). Registradas SÓ com o piloto ativo.
 *
 * Nenhuma rota aqui aceita identificador de entidade, CNPJ, nome ou processo do
 * cliente: tudo parte do `casoId` (UUID sem relação com o dado) e do que o
 * banco do piloto já sabe sobre ele. Não há rota de listagem de entidades nem
 * de exportação.
 *
 * `/api/piloto/banner` é a única pública: a faixa "dados reais em snapshot —
 * sem efeito na certidão" precisa aparecer inclusive na tela de login e na de
 * emissão. Ela devolve só o que está no manifesto (identificador e data do
 * snapshot), nada do banco.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AuthUser } from "../auth/rbac";
import { estadoPiloto } from "../config/pilotoReal";
import { obterProviderCuradoria } from "../domain/curadoria/curadoriaProvider";
import { carregarSujeito } from "../domain/curadoria/curadoriaService";
import {
  acessosDoCaso,
  dataBr,
  ehFalha,
  fichaAmpliada,
  fichaDoCaso,
  legadoDoCaso,
  simulacaoDoCaso,
  situacaoDoPiloto,
  type Falha
} from "../domain/pilotoReal/pilotoService";
import { novoCorrelationId } from "../utils/errors";
import { AppError } from "../utils/errors";

export const TEXTO_FAIXA_PILOTO = "PILOTO COM DADOS REAIS EM SNAPSHOT — SEM EFEITO NA CERTIDÃO OFICIAL";

const casoIdSchema = z.object({ casoId: z.string().uuid() });
const ampliarSchema = z.object({ justificativa: z.string().min(1).max(400) });

function exigirLogin(request: FastifyRequest): AuthUser {
  if (!request.user) throw new AppError("Login requerido.", 401, "AUTH_REQUIRED");
  return request.user;
}

function responderFalha(reply: FastifyReply, f: Falha): FastifyReply {
  return reply.code(f.status).send({ error: { code: f.codigo, message: f.mensagem } });
}

export async function pilotoRoutes(app: FastifyInstance): Promise<void> {
  // Fora do piloto, so a faixa responde (com `ativo:false`). O resto nem existe:
  // o schema `piloto` so esta garantido no banco de trabalho do piloto.
  app.addHook("preHandler", async (request, reply) => {
    if (request.url.startsWith("/api/piloto/banner")) return;
    if (!estadoPiloto().ativo) {
      return reply.code(404).send({ error: { code: "PILOTO_INATIVO", message: "Piloto real nao esta ativo nesta instalacao." } });
    }
  });

  async function contexto(request: FastifyRequest, reply: FastifyReply) {
    const user = exigirLogin(request);
    const d = await obterProviderCuradoria();
    if (!d.disponivel) {
      await reply.code(503).send({ error: { code: d.codigo, message: d.mensagem } });
      return null;
    }
    const sujeito = await carregarSujeito(d.provider, {
      usuarioId: user.id,
      username: user.username,
      papelLegado: user.role,
      podeVerCnpjIntegral: user.canViewFullCnpj
    });
    return { provider: d.provider, sujeito };
  }

  app.get("/api/piloto/banner", async () => {
    const { ativo, manifesto } = estadoPiloto();
    if (!ativo || !manifesto) return { ativo: false };
    return {
      ativo: true,
      texto: TEXTO_FAIXA_PILOTO,
      snapshotId: manifesto.snapshotId,
      dataSnapshot: dataBr(manifesto.snapshotDataCorte),
      ambiente: manifesto.ambiente,
      commit: manifesto.commit.slice(0, 12)
    };
  });

  app.get("/api/piloto/situacao", async (request, reply) => {
    request.auditContext = { action: "piloto_situacao" };
    const ctx = await contexto(request, reply);
    if (!ctx) return reply;
    const r = await situacaoDoPiloto(ctx.provider);
    if (ehFalha(r)) return responderFalha(reply, r);
    const { manifesto } = estadoPiloto();
    return { ...r, release: manifesto ? { commit: manifesto.commit.slice(0, 12), porta: manifesto.porta } : null };
  });

  app.get("/api/piloto/casos/:casoId/ficha", async (request, reply) => {
    request.auditContext = { action: "piloto_ficha_caso" };
    const ctx = await contexto(request, reply);
    if (!ctx) return reply;
    const { casoId } = casoIdSchema.parse(request.params);
    const r = await fichaDoCaso(ctx.provider, ctx.sujeito, casoId, novoCorrelationId());
    if (ehFalha(r)) return responderFalha(reply, r);
    return r;
  });

  app.post("/api/piloto/casos/:casoId/ampliar", async (request, reply) => {
    request.auditContext = { action: "piloto_ficha_ampliada" };
    const ctx = await contexto(request, reply);
    if (!ctx) return reply;
    const { casoId } = casoIdSchema.parse(request.params);
    const { justificativa } = ampliarSchema.parse(request.body ?? {});
    const r = await fichaAmpliada(ctx.provider, ctx.sujeito, casoId, justificativa, novoCorrelationId());
    if (ehFalha(r)) return responderFalha(reply, r);
    return r;
  });

  app.get("/api/piloto/casos/:casoId/legado", async (request, reply) => {
    request.auditContext = { action: "piloto_legado_caso" };
    const ctx = await contexto(request, reply);
    if (!ctx) return reply;
    const { casoId } = casoIdSchema.parse(request.params);
    const r = await legadoDoCaso(ctx.provider, ctx.sujeito, casoId, novoCorrelationId());
    if (ehFalha(r)) return responderFalha(reply, r);
    return r;
  });

  app.get("/api/piloto/casos/:casoId/simulacao", async (request, reply) => {
    request.auditContext = { action: "piloto_simulacao_certidao" };
    const ctx = await contexto(request, reply);
    if (!ctx) return reply;
    const { casoId } = casoIdSchema.parse(request.params);
    const r = await simulacaoDoCaso(ctx.provider, ctx.sujeito, casoId, novoCorrelationId());
    if (ehFalha(r)) return responderFalha(reply, r);
    return r.simulacao;
  });

  app.get("/api/piloto/casos/:casoId/acessos", async (request, reply) => {
    request.auditContext = { action: "piloto_acessos_caso" };
    const ctx = await contexto(request, reply);
    if (!ctx) return reply;
    const { casoId } = casoIdSchema.parse(request.params);
    const r = await acessosDoCaso(ctx.provider, ctx.sujeito, casoId);
    if (ehFalha(r)) return responderFalha(reply, r);
    return r;
  });
}
