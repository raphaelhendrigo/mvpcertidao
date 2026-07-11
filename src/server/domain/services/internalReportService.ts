import type { ClassificationResult } from "../rules/riskRules";
import type { FinanceiroConsulta } from "../repositories/financeiroRepository";
import type { AutomaticFlow, EvidenciaPadronizada, ResultadoPreliminar, ReviewEvidence } from "./cnpjClassificationService";
import type { DataQualityResult } from "./dataQualityService";

/**
 * Gera o RELATORIO INTERNO da consulta em Markdown.
 *
 * REGRA ABSOLUTA (deep-research-report.md, secao LGPD e risco reputacional):
 * - sempre CNPJ mascarado, nunca CPF, nunca dado pessoal completo;
 * - separacao ostensiva entre "resultado preliminar do MVP" e "certidao oficial";
 * - explicabilidade obrigatoria: classe, versao da regra, evidencias e escopo.
 *
 * Este relatorio e para validacao humana interna (Coordenadoria Processual / Ramon),
 * NAO e certidao. O texto do rodape deixa isso explicito.
 */

export type InternalReportInput = {
  cnpjMasked: string;
  cnpjHash: string;
  source: "sqlserver" | "demo";
  elapsedMs: number;
  geradoEm?: Date;
  summary: {
    totalCodPessoa: number;
    totalProcessos: number;
    totalJulgamentos: number;
    decisaoUsouTodosVinculos: boolean;
    perfis: string[];
    tiposProcesso: string[];
  };
  classification: ClassificationResult;
  resultadoPreliminar?: ResultadoPreliminar;
  fluxoAutomatico: AutomaticFlow;
  dataQuality?: DataQualityResult;
  financeiro?: FinanceiroConsulta;
  evidenciasPadronizadas?: EvidenciaPadronizada[];
};

function formatEvidence(evidence: ReviewEvidence): string {
  const partes = [
    `**[${evidence.severidade.toUpperCase()}]** ${evidence.codigo}`,
    evidence.processo ? `processo \`${evidence.processo}\`` : null,
    evidence.julgamento ? `julgamento: ${evidence.julgamento}` : null,
    evidence.transito ? `transito: ${evidence.transito}` : null
  ].filter(Boolean);
  return `- ${partes.join(" — ")}\n  - Motivo: ${evidence.motivo}\n  - Acao: ${evidence.acao}`;
}

function list(values: string[]): string {
  return values.length ? values.map((item) => `\`${item}\``).join(", ") : "_nenhum_";
}

export function buildInternalReportMarkdown(input: InternalReportInput): string {
  const geradoEm = (input.geradoEm ?? new Date()).toISOString();
  const dq = input.dataQuality;
  const evidencias = input.fluxoAutomatico.evidencias ?? [];
  const resultado = input.resultadoPreliminar;
  const evidenciasPadronizadas = input.evidenciasPadronizadas ?? [];

  const dqSection = dq
    ? [
        `## Qualidade dos dados`,
        ``,
        `- Nivel: **${dq.nivel.toUpperCase()}** (score ${dq.score}/100)`,
        `- Versao data quality: \`${dq.version}\``,
        `- ${dq.resumo}`,
        ...(dq.issues.length
          ? ["", "| Codigo | Severidade | Descricao | Recomendacao |", "|---|---|---|---|",
             ...dq.issues.map((i) => `| ${i.code} | ${i.severidade} | ${i.descricao} | ${i.recomendacao} |`)]
          : []),
        ``
      ].join("\n")
    : "";

  const resultadoSection = resultado
    ? [
        `## Resultado preliminar padronizado`,
        ``,
        `- Classificacao: **${resultado.classificacao}**`,
        `- Nivel de risco: **${resultado.nivelRisco.toUpperCase()}**`,
        `- Justificativa: ${resultado.justificativa}`,
        `- Recomendacao operacional: ${resultado.recomendacaoOperacional}`,
        `- Versao da regra: \`${resultado.versaoRegra}\``,
        `- Evidencias utilizadas: ${resultado.evidenciasUtilizadas.length ? resultado.evidenciasUtilizadas.map((id) => `\`${id}\``).join(", ") : "_nenhuma_"}`,
        ``,
        `### Limitacoes`,
        ``,
        ...resultado.limitacoes.map((item) => `- ${item}`),
        ``
      ].join("\n")
    : "";

  const evidenciasPadronizadasSection = evidenciasPadronizadas.length
    ? [
        `## Evidencias padronizadas`,
        ``,
        `| ID | Tipo | Origem | Schema | Tabela | Campo | Valor | Peso | Qualidade | Descricao |`,
        `|---|---|---|---|---|---|---|---:|---|---|`,
        ...evidenciasPadronizadas.map(
          (e) =>
            `| ${e.id} | ${e.tipo} | ${e.origem} | ${e.schema ?? "-"} | ${e.tabela ?? "-"} | ${e.campo ?? "-"} | ${e.valorMascarado ?? "-"} | ${e.peso} | ${e.qualidade} | ${e.descricao} |`
        ),
        ``
      ].join("\n")
    : "";

  const fin = input.financeiro;
  const finSection = fin
    ? [
        `## Fontes financeiras complementares`,
        ``,
        `- Status geral: **${fin.statusGeral.toUpperCase()}** (versao \`${fin.version}\`)`,
        `- Possiveis pendencias localizadas: ${fin.totalPossiveisPendencias}`,
        `- Semantica das fontes e HIPOTESE TECNICA pendente de homologacao com NTI/CP; registro localizado exige revisao humana e nunca conclui sozinho.`,
        ``,
        `| Fonte | Papel | Status | Registros | Observacao |`,
        `|---|---|---|---:|---|`,
        ...fin.fontes.map(
          (f) => `| ${f.fonte} | ${f.papel} | ${f.status} | ${f.totalRegistros} | ${f.observacao} |`
        ),
        ``
      ].join("\n")
    : "";

  return [
    `# Relatorio interno de triagem preliminar — MVP Certidoes eTCM`,
    ``,
    `> **RESULTADO PRELIMINAR DO MVP — NAO E CERTIDAO OFICIAL.**`,
    `> Documento de apoio interno a analise humana da Coordenadoria Processual do TCM-SP.`,
    `> Requer validacao humana antes de qualquer decisao ou emissao.`,
    ``,
    `## Identificacao da consulta`,
    ``,
    `- CNPJ (mascarado): \`${input.cnpjMasked}\``,
    `- Hash do CNPJ normalizado: \`${input.cnpjHash}\``,
    `- Fonte de dados: \`${input.source}\`${input.source === "demo" ? " (MODO DEMONSTRACAO — dados ficticios)" : ""}`,
    `- Gerado em: ${geradoEm}`,
    `- Tempo de execucao: ${input.elapsedMs} ms`,
    ``,
    `## Classificacao preliminar`,
    ``,
    `- Classe: **${input.classification.classe}**`,
    `- Prioridade: ${input.classification.prioridade}`,
    `- Fila: ${input.classification.fila ?? "n/a"}`,
    `- Acao recomendada: ${input.classification.acaoRecomendada}`,
    `- Versao das regras: \`${input.classification.ruleVersion}\``,
    `- Motivos:`,
    ...input.classification.motivos.map((m) => `  - ${m}`),
    ``,
    resultadoSection,
    `## Fluxo automatico (triagem)`,
    ``,
    `- Status: **${input.fluxoAutomatico.status}** — ${input.fluxoAutomatico.titulo}`,
    `- Revisao manual obrigatoria: ${input.fluxoAutomatico.revisaoManualObrigatoria ? "SIM" : "nao"}`,
    `- Confianca da automacao: ${input.fluxoAutomatico.confiancaAutomacao}%`,
    `- Escopo da decisao: ${input.fluxoAutomatico.escopoDecisao}`,
    ``,
    `## Resumo dos vinculos`,
    ``,
    `- Registros cod_pessoa: ${input.summary.totalCodPessoa}`,
    `- Processos vinculados: ${input.summary.totalProcessos}`,
    `- Julgamentos localizados: ${input.summary.totalJulgamentos}`,
    `- Decisao usou todos os vinculos: ${input.summary.decisaoUsouTodosVinculos ? "sim" : "nao"}`,
    `- Perfis processuais: ${list(input.summary.perfis)}`,
    `- Tipos de processo: ${list(input.summary.tiposProcesso)}`,
    ``,
    dqSection,
    finSection,
    evidenciasPadronizadasSection,
    `## Evidencias (${evidencias.length})`,
    ``,
    evidencias.length ? evidencias.map(formatEvidence).join("\n") : "_Nenhuma evidencia estruturada retornada._",
    ``,
    `## Limitacoes e escopo`,
    ``,
    `- Escopo consultado: cadastro de PJ, vinculos em interessado_processo, processos e julgamentos pela trilha \`cod_protocolo\`${fin ? ", alem de fontes financeiras complementares quando disponiveis" : ""}.`,
    `- NAO cobre: qualquer regularidade fora do universo acima; certidao oficial; decisao juridica final.`,
    `- A trilha de julgamento para PJ tem cobertura conhecida como parcial (ver deep-research-report.md).`,
    ``,
    `## Recomendacao`,
    ``,
    `Encaminhar para validacao humana. Este relatorio nao substitui certidao oficial do TCM-SP.`,
    ``,
    `---`,
    `_MVP interno de triagem — TCC MBA USP Ciencia de Dados. Regras \`${input.classification.ruleVersion}\`._`
  ].filter((line) => line !== undefined).join("\n");
}
