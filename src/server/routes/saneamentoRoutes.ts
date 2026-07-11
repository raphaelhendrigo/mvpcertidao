import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../auth/rbac";
import { jobExport, jobReport, jobRun } from "../domain/saneamento/saneamentoJobs";
import {
  listarRevisaoManualSaneamento,
  listarRunsSaneamento,
  obterMetricasSaneamento,
  obterStatusSaneamento,
  resolverModoExecucao
} from "../domain/saneamento/saneamentoService";

/**
 * Rotas ADMINISTRATIVAS da frente de saneamento.
 * - Todas exigem perfil admin (RBAC) e passam pela auditoria global;
 * - Nenhuma expoe CNPJ completo, CPF ou nome completo (dados ja mascarados
 *   na camada local);
 * - Nao ha SQL livre: parametros sao validados por schema e as consultas sao
 *   fixas/parametrizadas;
 * - POST /run dispara execucao em mock/dry-run (execucao real em volume exige
 *   SANEAMENTO_ALLOW_REAL_RUN=true no ambiente; nunca escreve em etcm).
 */

const runBodySchema = z
  .object({
    maxRows: z.coerce.number().int().positive().max(100000).optional(),
    batchSize: z.coerce.number().int().positive().max(500).optional(),
    notas: z.string().max(300).optional()
  })
  .default({});

const runIdQuerySchema = z.object({ runId: z.string().uuid().optional() });

export async function saneamentoRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/admin/saneamento/status", { preHandler: [requireRole("admin")] }, async (request) => {
    request.auditContext = { action: "admin_saneamento_status" };
    return obterStatusSaneamento();
  });

  app.get("/api/admin/saneamento/metrics", { preHandler: [requireRole("admin")] }, async (request) => {
    request.auditContext = { action: "admin_saneamento_metrics" };
    const { runId } = runIdQuerySchema.parse(request.query ?? {});
    return obterMetricasSaneamento(runId);
  });

  app.get("/api/admin/saneamento/runs", { preHandler: [requireRole("admin")] }, async (request) => {
    request.auditContext = { action: "admin_saneamento_runs" };
    return { runs: await listarRunsSaneamento() };
  });

  app.get("/api/admin/saneamento/revisao-manual", { preHandler: [requireRole("admin")] }, async (request) => {
    request.auditContext = { action: "admin_saneamento_revisao_manual" };
    const { runId } = runIdQuerySchema.parse(request.query ?? {});
    return listarRevisaoManualSaneamento(runId);
  });

  app.get("/api/admin/saneamento/export", { preHandler: [requireRole("admin")] }, async (request) => {
    request.auditContext = { action: "admin_saneamento_export" };
    const { runId } = runIdQuerySchema.parse(request.query ?? {});
    const resultado = await jobExport(runId);
    return {
      ...resultado,
      aviso: "Arquivos mascarados gravados em data/saneamento/exports (sem CNPJ completo, sem CPF)."
    };
  });

  app.post("/api/admin/saneamento/run", { preHandler: [requireRole("admin")] }, async (request) => {
    const body = runBodySchema.parse(request.body ?? {});
    const modo = resolverModoExecucao();
    request.auditContext = { action: `admin_saneamento_run:${modo}` };
    const resultado = await jobRun({
      maxRows: body.maxRows,
      batchSize: body.batchSize,
      notas: body.notas,
      disparadoPor: request.user?.username ?? "admin"
    });
    const relatorio = await jobReport(resultado.run.id);
    return {
      run: resultado.run,
      metricas: resultado.metricas,
      relatorio: relatorio.arquivo,
      aviso: "Camada de saneamento em validacao. Nao usar como certidao oficial. Nenhuma escrita ocorreu na base etcm."
    };
  });
}
