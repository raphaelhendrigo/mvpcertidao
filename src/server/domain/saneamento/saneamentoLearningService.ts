import fs from "node:fs";
import path from "node:path";
import { resolveFromProject } from "../../config/env";
import { julgamentoDicionario, normalizeJulgamentoText } from "../rules/julgamentoDicionario";
import { SANEAMENTO_RULE_VERSION } from "./saneamentoRules";
import { contemDadoSensivel } from "./saneamentoExportService";
import {
  gravarFeedbackValidacao,
  listarEvidencias,
  listarFeedback,
  listarRevisaoManual,
  obterUltimoRun
} from "./saneamentoRepository";
import { REPORTS_DIR } from "./saneamentoReportService";

/**
 * Aprendizado LOCAL do saneamento: consolida feedback humano de validacao,
 * mede falso positivo/negativo e SUGERE ajustes de regra/termos.
 * REGRAS: tudo local (SQLite + arquivos), sem IA externa, sem dado sensivel.
 * Nenhuma sugestao vira regra automaticamente — exige revisao humana e bump
 * de SANEAMENTO_RULE_VERSION.
 */

export type FeedbackValidacaoInput = {
  runId: string;
  cnpjHash: string;
  classeSistema: string;
  classeValidada: string;
  falsoPositivo: boolean;
  falsoNegativo: boolean;
  observacao?: string;
  usuario: string;
};

export async function registrarFeedbackValidacao(input: FeedbackValidacaoInput): Promise<void> {
  if (!input.runId || !input.cnpjHash || !input.usuario) {
    throw new Error("Feedback invalido: runId, cnpjHash e usuario sao obrigatorios.");
  }
  await gravarFeedbackValidacao({
    runId: input.runId,
    cnpjHash: input.cnpjHash,
    classeSistema: input.classeSistema,
    classeValidada: input.classeValidada,
    falsoPositivo: input.falsoPositivo,
    falsoNegativo: input.falsoNegativo,
    observacao: input.observacao ?? null,
    usuario: input.usuario
  });
}

export type TaxaPorClasse = { classe: string; total: number; marcados: number; taxa: number };

function taxasPorClasse(
  feedbacks: Array<Record<string, unknown>>,
  campo: "falsoPositivo" | "falsoNegativo"
): TaxaPorClasse[] {
  const porClasse = new Map<string, { total: number; marcados: number }>();
  for (const item of feedbacks) {
    const classe = String(item.classeSistema ?? "(sem classe)");
    const atual = porClasse.get(classe) ?? { total: 0, marcados: 0 };
    atual.total += 1;
    if (Number(item[campo]) === 1 || item[campo] === true) atual.marcados += 1;
    porClasse.set(classe, atual);
  }
  return [...porClasse.entries()]
    .map(([classe, { total, marcados }]) => ({ classe, total, marcados, taxa: total > 0 ? marcados / total : 0 }))
    .sort((a, b) => b.taxa - a.taxa);
}

export async function calcularFalsosPositivos(runId?: string): Promise<TaxaPorClasse[]> {
  return taxasPorClasse(await listarFeedback(runId), "falsoPositivo");
}

export async function calcularFalsosNegativos(runId?: string): Promise<TaxaPorClasse[]> {
  return taxasPorClasse(await listarFeedback(runId), "falsoNegativo");
}

/**
 * Sugere termos de julgamento candidatos ao dicionario: varre os payloads das
 * evidencias do run (campo agregado `categoria`/descricoes de dominio, nunca
 * dados pessoais) e conta termos de julgamento que cairam como "ambiguo" por
 * nao constarem no dicionario.
 */
export async function sugerirNovosTermosJulgamento(runId?: string): Promise<Array<{ termo: string; ocorrencias: number }>> {
  const alvo = runId ?? (await obterUltimoRun())?.id;
  if (!alvo) return [];
  const evidencias = await listarEvidencias(alvo);
  const conhecidos = new Set(
    Object.values(julgamentoDicionario.categorias).flatMap((categoria) => categoria.termos.map((t) => normalizeJulgamentoText(t)))
  );
  const contagem = new Map<string, number>();
  for (const evidencia of evidencias) {
    const payload = safeParse(evidencia.payloadJson);
    const termo = typeof payload?.julgamentoDescricaoNorm === "string" ? normalizeJulgamentoText(payload.julgamentoDescricaoNorm) : null;
    if (!termo || termo.length < 4) continue;
    if ([...conhecidos].some((conhecido) => termo.includes(conhecido))) continue;
    contagem.set(termo, (contagem.get(termo) ?? 0) + 1);
  }
  return [...contagem.entries()]
    .map(([termo, ocorrencias]) => ({ termo, ocorrencias }))
    .sort((a, b) => b.ocorrencias - a.ocorrencias)
    .slice(0, 30);
}

/**
 * Sugere ajustes de regra de revisao manual a partir das taxas de FP/FN:
 * - classe com FP alto => candidata a criterio mais especifico (reduz fila);
 * - classe com FN > 0  => regra DEVE ficar mais conservadora (bloqueio).
 */
export async function sugerirRegrasRevisaoManual(runId?: string): Promise<string[]> {
  const [fps, fns] = await Promise.all([calcularFalsosPositivos(runId), calcularFalsosNegativos(runId)]);
  const sugestoes: string[] = [];
  for (const fn of fns) {
    if (fn.marcados > 0) {
      sugestoes.push(
        `URGENTE: classe ${fn.classe} teve ${fn.marcados} falso(s) negativo(s) em ${fn.total} validacoes — endurecer regra (nunca liberar automaticamente) e revisar consolidacao de aliases.`
      );
    }
  }
  for (const fp of fps) {
    if (fp.total >= 5 && fp.taxa > 0.5) {
      sugestoes.push(
        `Classe ${fp.classe} com ${(fp.taxa * 100).toFixed(0)}% de falso positivo (${fp.marcados}/${fp.total}) — detalhar criterio para reduzir fila de revisao sem liberar automaticamente.`
      );
    }
  }
  if (sugestoes.length === 0) {
    sugestoes.push("Sem feedback suficiente para sugerir ajustes. Registrar validacoes da amostra (doc 07).");
  }
  return sugestoes;
}

export async function gerarRelatorioAprendizado(runId?: string): Promise<{ arquivo: string; runId: string | null }> {
  const alvo = runId ?? (await obterUltimoRun())?.id ?? null;
  const feedbacks = alvo ? await listarFeedback(alvo) : [];
  const fps = await calcularFalsosPositivos(alvo ?? undefined);
  const fns = await calcularFalsosNegativos(alvo ?? undefined);
  const termos = await sugerirNovosTermosJulgamento(alvo ?? undefined);
  const regras = await sugerirRegrasRevisaoManual(alvo ?? undefined);
  const revisao = alvo ? await listarRevisaoManual(alvo, 1) : [];
  void revisao;

  const tabela = (linhas: TaxaPorClasse[]) =>
    linhas.map((l) => `| ${l.classe} | ${l.total} | ${l.marcados} | ${(l.taxa * 100).toFixed(1)}% |`).join("\n") ||
    "| (sem dados) | 0 | 0 | 0% |";

  const conteudo = `# Relatorio de aprendizado do saneamento

> Sugestoes geradas LOCALMENTE a partir de feedback humano. Nenhuma vira regra sem revisao humana e bump de versao.

- Run analisado: \`${alvo ?? "(nenhum)"}\`
- Regra vigente: \`${SANEAMENTO_RULE_VERSION}\`
- Feedbacks registrados: ${feedbacks.length}

## Falsos positivos por classe

| Classe | Validacoes | FP | Taxa |
|---|---|---|---|
${tabela(fps)}

## Falsos negativos por classe

| Classe | Validacoes | FN | Taxa |
|---|---|---|---|
${tabela(fns)}

## Termos de julgamento candidatos ao dicionario

${termos.map((t) => `- \`${t.termo}\` (${t.ocorrencias} ocorrencias fora do dicionario)`).join("\n") || "- (nenhum candidato)"}

## Sugestoes de regra

${regras.map((r) => `- ${r}`).join("\n")}

## Processo de promocao de sugestao a regra

1. Discutir com CP (Ramon) e registrar decisao;
2. Editar \`julgamentoDicionario.ts\` e/ou \`saneamentoRules.ts\`;
3. Bump de versao (\`JULGAMENTO_DICT_VERSION\` / \`SANEAMENTO_RULE_VERSION\`);
4. Rodar novo run e comparar metricas com o anterior.
`;

  if (contemDadoSensivel(conteudo)) {
    throw new Error("Relatorio de aprendizado abortado: padrao de dado sensivel detectado.");
  }
  const dir = resolveFromProject(REPORTS_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const arquivo = path.join(dir, `aprendizado_${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.md`);
  fs.writeFileSync(arquivo, conteudo, "utf8");
  return { arquivo, runId: alvo };
}

function safeParse(valor: unknown): Record<string, unknown> | null {
  if (typeof valor !== "string") return null;
  try {
    return JSON.parse(valor) as Record<string, unknown>;
  } catch {
    return null;
  }
}
