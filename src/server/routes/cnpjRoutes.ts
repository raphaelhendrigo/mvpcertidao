import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireRole } from "../auth/rbac";
import { env } from "../config/env";
import { isValidCnpj, maskCnpj, normalizeCnpj } from "../domain/cnpj";
import { pseudonimizarCnpj } from "../domain/pseudonimizacaoApp";
import { classifyCnpj } from "../domain/services/cnpjClassificationService";
import { consultarCertidaoPj, PJ_CERTIDAO_RULE_VERSION } from "../domain/services/pjCertidaoService";
import { AppError } from "../utils/errors";

const paramsSchema = z.object({
  cnpj: z.string().min(1).max(32)
});
const certidaoBodySchema = z.object({ cnpj: z.string().min(1).max(32) }).strict();

async function handleCnpj(request: FastifyRequest<{ Params: { cnpj: string } }>): Promise<Record<string, unknown>> {
  const params = paramsSchema.parse(request.params);
  const cnpj = normalizeCnpj(params.cnpj);
  if (!isValidCnpj(cnpj)) {
    throw new AppError("CNPJ invalido. Informe um CNPJ com 14 digitos validos.", 400, "INVALID_CNPJ");
  }

  const result = await classifyCnpj(cnpj, request.user);
  const classification = result.classification as { classe: string; ruleVersion: string };
  request.auditContext = {
    action: "consulta_cnpj",
    cnpjHash: pseudonimizarCnpj(cnpj),
    cnpjMasked: maskCnpj(cnpj),
    classReturned: classification.classe,
    ruleVersion: classification.ruleVersion
  };
  return result;
}

export async function cnpjRoutes(app: FastifyInstance): Promise<void> {
  const consultaOptions = { preHandler: [requireRole("analista")] };

  app.post<{ Body: { cnpj: string } }>("/api/certidoes/pj/consulta-interna", consultaOptions, async (request) => {
    const body = certidaoBodySchema.parse(request.body);
    const cnpj = normalizeCnpj(body.cnpj);
    if (!isValidCnpj(cnpj)) {
      throw new AppError("CNPJ invalido. Informe um CNPJ com 14 digitos validos.", 400, "INVALID_CNPJ");
    }
    const result = await consultarCertidaoPj({ cnpj, modalidade: "NAO_HA_PROCESSO_AUTUADO" });
    request.auditContext = {
      action: "consulta_interna_certidao_pj",
      cnpjHash: pseudonimizarCnpj(cnpj),
      cnpjMasked: maskCnpj(cnpj),
      classReturned: result.classe,
      ruleVersion: PJ_CERTIDAO_RULE_VERSION
    };
    return result;
  });

  app.get<{ Params: { cnpj: string } }>("/api/cnpj/:cnpj", consultaOptions, async (request) => {
    return await handleCnpj(request);
  });

  app.get<{ Params: { cnpj: string } }>("/api/certidoes/consulta-cnpj/:cnpj", consultaOptions, async (request) => {
    return await handleCnpj(request);
  });

  app.get<{ Params: { cnpj: string } }>("/api/cnpj/:cnpj/details", consultaOptions, async (request) => {
    const result = await handleCnpj(request);
    return { ...result, detailMode: true };
  });

  // Relatorio interno em Markdown (sem CPF, CNPJ mascarado). Para validacao humana.
  app.get<{ Params: { cnpj: string } }>(
    "/api/cnpj/:cnpj/relatorio.md",
    consultaOptions,
    async (request, reply) => {
      const result = await handleCnpj(request);
      const markdown = String(result.relatorioInternoMarkdown ?? "");
      return reply.type("text/markdown; charset=utf-8").send(markdown);
    }
  );

  app.get<{ Params: { cnpj: string } }>(
    "/api/certidoes/consulta-cnpj/:cnpj/relatorio.md",
    consultaOptions,
    async (request, reply) => {
      const result = await handleCnpj(request);
      const markdown = String(result.relatorioInternoMarkdown ?? "");
      return reply.type("text/markdown; charset=utf-8").send(markdown);
    }
  );
}
