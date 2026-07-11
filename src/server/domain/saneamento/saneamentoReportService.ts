import fs from "node:fs";
import path from "node:path";
import { env, resolveFromProject } from "../../config/env";
import { SANEAMENTO_RULE_VERSION } from "./saneamentoRules";
import { listarRevisaoManual, obterMetricas, obterUltimoRun } from "./saneamentoRepository";
import { contemDadoSensivel } from "./saneamentoExportService";
import type { SaneamentoRun } from "./saneamentoTypes";

/**
 * Relatorios executivos em Markdown gravados em data/saneamento/reports.
 * Conteudo 100% agregado/mascarado (mesma guarda anti-dado-sensivel do export).
 */

export const REPORTS_DIR = "./data/saneamento/reports";

function garantirDiretorio(): string {
  const dir = resolveFromProject(REPORTS_DIR);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function gravarRelatorio(nomeBase: string, conteudo: string): string {
  if (contemDadoSensivel(conteudo)) {
    throw new Error("Relatorio abortado: padrao de CNPJ/CPF em claro detectado.");
  }
  const dir = garantirDiretorio();
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const arquivo = path.join(dir, `${nomeBase}_${timestamp}.md`);
  fs.writeFileSync(arquivo, conteudo, "utf8");
  return arquivo;
}

export async function gerarRelatorioExecutivo(runId?: string): Promise<{ arquivo: string; runId: string }> {
  const run: SaneamentoRun | null = await obterUltimoRun();
  const alvo = runId ?? run?.id;
  if (!alvo || !run) {
    throw new Error("Nenhum run de saneamento encontrado. Rode `npm run saneamento:run` antes do relatorio.");
  }
  const metricas = await obterMetricas(alvo);
  const revisao = await listarRevisaoManual(alvo, 500);

  const porMotivo = new Map<string, number>();
  for (const item of revisao) {
    const chave = String(item.motivo ?? "(sem motivo)");
    porMotivo.set(chave, (porMotivo.get(chave) ?? 0) + 1);
  }

  const linhasMetricas = metricas
    .map((m) => `| ${m.metricGroup} | ${m.metricKey} | ${m.metricValue} | ${m.description} |`)
    .join("\n");
  const linhasMotivos = [...porMotivo.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([motivo, total]) => `| ${motivo} | ${total} |`)
    .join("\n");

  const conteudo = `# Relatorio executivo de saneamento

> Camada de saneamento em validacao. NAO usar como certidao oficial.

- Run: \`${alvo}\`
- Modo: **${run.mode}** · Fonte: \`${run.sourceDatabase}\` · Regra: \`${run.ruleVersion}\` (atual: \`${SANEAMENTO_RULE_VERSION}\`)
- Inicio: ${run.startedAt} · Fim: ${run.finishedAt ?? "(em andamento)"} · Status: **${run.status}**
- Entidades processadas: **${run.totalRecords}** · Erros: ${run.totalErrors}
- Ambiente: ${env.APP_ENV}

## Metricas

| Grupo | Indicador | Valor | Descricao |
|---|---|---|---|
${linhasMetricas || "| - | (sem metricas) | 0 | - |"}

## Fila de revisao manual — principais motivos

| Motivo | Casos |
|---|---|
${linhasMotivos || "| (vazia) | 0 |"}

## Riscos e limitacoes desta execucao

1. Trilha processual e termos de julgamento sao hipotese tecnica pendente de homologacao com DBA/CP (docs 02/06/10 de saneamento).
2. Cobertura limitada a ${run.mode === "dry_run" ? "amostra capada de dry-run" : run.mode === "mock" ? "dados sinteticos (mock)" : "SANEAMENTO_MAX_ROWS"}; nao representa a base inteira.
3. Equivalencia por nome usa igualdade normalizada (acentos ignorados); abreviacoes (ex.: "P/") NAO sao capturadas — subestimacao conhecida de aliases.
4. Nenhuma escrita ocorreu na base etcm (somente leitura, garantida por guarda de codigo).
5. Toda ambiguidade foi encaminhada a revisao manual; nada foi decidido automaticamente.

## Pendencias

- Validacao humana da amostra (doc 07) e registro de feedback (falso positivo/negativo).
- Reuniao com DBA (doc 10) para homologar trilha, codigos de julgamento e schema paralelo.
- Decisao institucional sobre correcao cadastral em lote (PJ cadastrada como PF; cadastros sem CNPJ).

Gerado automaticamente pelo MVP de certidoes (frente de saneamento).
`;

  return { arquivo: gravarRelatorio("relatorio_executivo", conteudo), runId: alvo };
}

export async function gerarRelatorioProfile(perfil: Record<string, number>, origem: "mock" | "real"): Promise<{ arquivo: string }> {
  const linhas = Object.entries(perfil)
    .map(([chave, valor]) => `| ${chave} | ${valor.toLocaleString("pt-BR")} |`)
    .join("\n");

  const conteudo = `# Relatorio de profiling da base (somente leitura)

> Diagnostico agregado. Nenhum dado identificavel. Nenhuma escrita no SQL Server.

- Gerado em: ${new Date().toISOString()}
- Origem: **${origem === "mock" ? "mock (dados sinteticos)" : `base clonada (${env.SQLSERVER_DATABASE || "etcm"})`}**
- Regra de saneamento vigente: \`${SANEAMENTO_RULE_VERSION}\`

## Indicadores

| Indicador | Valor |
|---|---|
${linhas}

## Leitura recomendada

- \`pfComCpfNulo\` alto sugere migracao legada com PJs cadastradas como PF (verificado no caso Dorina Nowill).
- \`pjComCnpjAusente\` e a lacuna direta de chave para certidao por CNPJ.
- \`alertasTransitoJanela8Anos\` dimensiona o universo de bloqueio do modelo 2.
- Scripts SQL detalhados por tema: \`scripts/saneamento/01..15\`.

Gerado automaticamente pelo MVP de certidoes (frente de saneamento).
`;
  return { arquivo: gravarRelatorio("profiling_base", conteudo) };
}
