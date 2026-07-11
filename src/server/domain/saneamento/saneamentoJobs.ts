import { env, shouldUseDemoMode } from "../../config/env";
import { logger } from "../../utils/logger";
import { fetchProfileAgregado } from "./saneamentoRepository";
import { executarSaneamento, resolverModoExecucao } from "./saneamentoService";
import { exportarSaneamento } from "./saneamentoExportService";
import { gerarRelatorioExecutivo, gerarRelatorioProfile } from "./saneamentoReportService";
import type { SaneamentoRunOptions } from "./saneamentoTypes";

/**
 * Jobs reutilizados pelos scripts CLI (scripts/saneamento-*.ts) e pelas rotas
 * administrativas. Nenhum job escreve no SQL Server.
 */

const PROFILE_MOCK: Record<string, number> = {
  pessoasTotal: 480000,
  pessoasJuridicasTotal: 250000,
  pessoasFisicasTotal: 215000,
  pfComCpfNulo: 180000,
  pjComCnpjAusente: 3200,
  processosTotal: 310000,
  vinculosTotal: 900000,
  julgamentosTotal: 260000,
  julgamentosComTransito: 190000,
  alertasTransitoJanela8Anos: 4200
};

export async function jobProfile(): Promise<{ arquivo: string; origem: "mock" | "real"; perfil: Record<string, number> }> {
  const usarMock = shouldUseDemoMode() || env.SANEAMENTO_SOURCE === "mock";
  const origem: "mock" | "real" = usarMock ? "mock" : "real";
  const perfil = usarMock ? PROFILE_MOCK : await fetchProfileAgregado();
  const { arquivo } = await gerarRelatorioProfile(perfil, origem);
  logger.info(`Profiling de saneamento gerado em ${arquivo} (origem=${origem}).`);
  return { arquivo, origem, perfil };
}

export async function jobRun(options: SaneamentoRunOptions = {}) {
  const modo = resolverModoExecucao();
  if (modo === "real" && !env.SANEAMENTO_ALLOW_REAL_RUN) {
    throw new Error("Execucao real bloqueada: defina SANEAMENTO_ALLOW_REAL_RUN=true (leitura em volume; nunca escreve em etcm).");
  }
  return executarSaneamento(options);
}

export async function jobExport(runId?: string) {
  return exportarSaneamento(runId);
}

export async function jobReport(runId?: string) {
  return gerarRelatorioExecutivo(runId);
}

export async function jobAll(options: SaneamentoRunOptions = {}) {
  const profile = await jobProfile();
  const run = await jobRun(options);
  const exportado = await jobExport(run.run.id);
  const relatorio = await jobReport(run.run.id);
  return { profile, run, export: exportado, report: relatorio };
}
