import { isValidCnpj, normalizeCnpj } from "../cnpj";

/**
 * Data quality do MVP de certidoes eTCM.
 *
 * FATO OBSERVADO NO CODIGO: a trilha CNPJ -> cod_pessoa -> interessado_processo
 * ja consolida cadastros por CNPJ normalizado (ver cnpjRepository.ts).
 *
 * HIPOTESE TECNICA / APRENDIZADO DO deep-research-report.md:
 * o proprio diagnostico revelou duplicidade de cod_pessoa para o mesmo CNPJ e
 * baixa cobertura de julgamento. O TCU (benchmark 2026) tratou justamente esse
 * tipo de fragmentacao cadastral como risco operacional. Por isso este modulo
 * classifica a QUALIDADE CADASTRAL antes de qualquer conclusao, de forma
 * explicavel e versionada.
 *
 * Este modulo NAO decide certidao. Ele apenas qualifica a confiabilidade do dado
 * de entrada da triagem, para exibicao e para a fila de revisao humana.
 */

export const DATA_QUALITY_VERSION = "2026.07.02-dq-1";

export type DataQualityLevel = "alta" | "media" | "baixa" | "critica";

export type DataQualityIssueCode =
  | "CNPJ_AUSENTE"
  | "CNPJ_INVALIDO"
  | "CNPJ_NAO_LOCALIZADO"
  | "MULTIPLOS_COD_PESSOA"
  | "MULTIPLOS_NOMES"
  | "PROCESSO_SEM_INTERESSADO_CLARO"
  | "INTERESSADO_SEM_CNPJ"
  | "EVIDENCIA_PROCESSUAL_SEM_DECISAO_CLARA"
  | "JULGAMENTO_SEM_DATA"
  | "PENDENCIA_SEM_SITUACAO_DEFINIDA"
  | "SEM_JULGAMENTO_LOCALIZADO"
  | "COBERTURA_PARCIAL";

export type DataQualityIssue = {
  code: DataQualityIssueCode;
  severidade: "critica" | "alta" | "media" | "baixa";
  descricao: string;
  recomendacao: string;
};

export type DataQualityInput = {
  /** CNPJ como informado pelo usuario (pode vir mascarado/sujo). */
  cnpjRaw: string;
  cadastroEncontrado: boolean;
  totalCodPessoa: number;
  totalNomesDistintos?: number;
  totalProcessos: number;
  totalJulgamentos: number;
  totalProcessosSemInteressadoClaro?: number;
  totalInteressadosSemCnpj?: number;
  totalEvidenciasSemDecisaoClara?: number;
  totalJulgamentosSemData?: number;
  totalPendenciasSemSituacao?: number;
  decisaoUsouTodosVinculos: boolean;
};

export type DataQualityResult = {
  nivel: DataQualityLevel;
  score: number;
  version: string;
  issues: DataQualityIssue[];
  resumo: string;
};

const severityWeight: Record<DataQualityIssue["severidade"], number> = {
  critica: 45,
  alta: 25,
  media: 12,
  baixa: 5
};

/**
 * Avalia a qualidade cadastral de forma deterministica e explicavel.
 * Score comeca em 100 e cada issue subtrai um peso; o nivel deriva do score
 * e da presenca de issue critica.
 */
export function evaluateDataQuality(input: DataQualityInput): DataQualityResult {
  const issues: DataQualityIssue[] = [];
  const normalized = normalizeCnpj(input.cnpjRaw);

  if (!normalized) {
    issues.push({
      code: "CNPJ_AUSENTE",
      severidade: "critica",
      descricao: "CNPJ ausente ou sem digitos apos normalizacao.",
      recomendacao: "Solicitar novo CNPJ ao requisitante antes de qualquer triagem."
    });
  } else if (!isValidCnpj(normalized)) {
    issues.push({
      code: "CNPJ_INVALIDO",
      severidade: "critica",
      descricao: "CNPJ nao passou na validacao de digitos verificadores.",
      recomendacao: "Confirmar o numero com a fonte; nao concluir triagem com CNPJ invalido."
    });
  }

  if (normalized && isValidCnpj(normalized) && !input.cadastroEncontrado) {
    issues.push({
      code: "CNPJ_NAO_LOCALIZADO",
      severidade: "media",
      descricao: "CNPJ valido, porem sem cadastro localizado na base analisada.",
      recomendacao: "Registrar como sem vinculo localizado e validar trilhas alternativas."
    });
  }

  if (input.totalCodPessoa > 1) {
    issues.push({
      code: "MULTIPLOS_COD_PESSOA",
      severidade: "alta",
      descricao: `CNPJ associado a ${input.totalCodPessoa} registros de cod_pessoa (duplicidade cadastral).`,
      recomendacao: "Consolidar identidade da PJ (entity resolution) antes de conclusao automatica."
    });
  }

  if ((input.totalNomesDistintos ?? 0) > 1) {
    issues.push({
      code: "MULTIPLOS_NOMES",
      severidade: "media",
      descricao: `PJ apresenta ${input.totalNomesDistintos} razoes sociais/nomes distintos.`,
      recomendacao: "Confirmar variacao cadastral (fusao, alteracao contratual, erro de digitacao)."
    });
  }

  if ((input.totalProcessosSemInteressadoClaro ?? 0) > 0) {
    issues.push({
      code: "PROCESSO_SEM_INTERESSADO_CLARO",
      severidade: "media",
      descricao: `${input.totalProcessosSemInteressadoClaro} processo(s) com perfil de interessado institucional, indefinido ou pouco claro.`,
      recomendacao: "Revisar o papel processual antes de tratar o CNPJ como empresa privada interessada."
    });
  }

  if ((input.totalInteressadosSemCnpj ?? 0) > 0) {
    issues.push({
      code: "INTERESSADO_SEM_CNPJ",
      severidade: "media",
      descricao: `${input.totalInteressadosSemCnpj} interessado(s) sem CNPJ estruturado na trilha analisada.`,
      recomendacao: "Validar a identidade do interessado com a CP/NTI antes de concluir."
    });
  }

  if ((input.totalEvidenciasSemDecisaoClara ?? 0) > 0) {
    issues.push({
      code: "EVIDENCIA_PROCESSUAL_SEM_DECISAO_CLARA",
      severidade: "media",
      descricao: `${input.totalEvidenciasSemDecisaoClara} evidencia(s) processual(is) com julgamento ambiguo ou sem classificacao decisoria clara.`,
      recomendacao: "Enviar para validacao humana e calibrar o dicionario de julgamento se necessario."
    });
  }

  if ((input.totalJulgamentosSemData ?? 0) > 0) {
    issues.push({
      code: "JULGAMENTO_SEM_DATA",
      severidade: "media",
      descricao: `${input.totalJulgamentosSemData} julgamento(s) sem data de decisao localizada.`,
      recomendacao: "Conferir a sessao/julgamento na trilha processual antes de usar a evidencia."
    });
  }

  if ((input.totalPendenciasSemSituacao ?? 0) > 0) {
    issues.push({
      code: "PENDENCIA_SEM_SITUACAO_DEFINIDA",
      severidade: "alta",
      descricao: `${input.totalPendenciasSemSituacao} pendencia(s) financeira(s) sem situacao definida.`,
      recomendacao: "Tratar como pendencia de validacao humana; nao interpretar como quitada nem em aberto sem conferencia."
    });
  }

  if (input.cadastroEncontrado && input.totalProcessos > 0 && input.totalJulgamentos === 0) {
    issues.push({
      code: "SEM_JULGAMENTO_LOCALIZADO",
      severidade: "media",
      descricao: "Processos vinculados sem julgamento localizado pela trilha atual.",
      recomendacao: "Buscar trilha alternativa e enviar para revisao humana."
    });
  }

  if (!input.decisaoUsouTodosVinculos) {
    issues.push({
      code: "COBERTURA_PARCIAL",
      severidade: "alta",
      descricao: "A decisao usou cobertura parcial dos vinculos (lista truncada ou consulta incompleta).",
      recomendacao: "Revisao obrigatoria: pode haver processos relevantes fora da amostra."
    });
  }

  const penalty = issues.reduce((acc, issue) => acc + severityWeight[issue.severidade], 0);
  const score = Math.max(0, 100 - penalty);
  const hasCritica = issues.some((issue) => issue.severidade === "critica");

  let nivel: DataQualityLevel;
  if (hasCritica) nivel = "critica";
  else if (score >= 85) nivel = "alta";
  else if (score >= 60) nivel = "media";
  else nivel = "baixa";

  const resumo = issues.length === 0
    ? "Qualidade cadastral alta: CNPJ valido, sem duplicidade e cobertura completa."
    : `Qualidade ${nivel}: ${issues.length} apontamento(s) de qualidade cadastral.`;

  return { nivel, score, version: DATA_QUALITY_VERSION, issues, resumo };
}
