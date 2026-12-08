import { env, shouldUseDemoMode } from "../../config/env";
import { maskCnpj } from "../cnpj";
import { pseudonimizarCnpj } from "../pseudonimizacaoApp";
import { classifyCnpjRisk } from "../rules/riskRules";
import type { ClassificationResult } from "../rules/riskRules";
import {
  getCnpjAggregate,
  getCnpjCadastro,
  getCnpjProcessContexts,
  getPedidosCertidaoAnteriores,
  MAX_NOMES_BUSCA_AUTOMATICA,
  normalizeNomeBusca
} from "../repositories/cnpjRepository";
import type { AuthUser } from "../../auth/rbac";
import { getPersistenceProvider } from "../../db/appDb/providerResolver";
import type {
  CnpjCriticalEvidence,
  CnpjDecisionFacts,
  CnpjJudgment,
  CnpjProcessContext,
  CnpjProcessLink
} from "../repositories/cnpjRepository";
import { getFinanceiroConsulta } from "../repositories/financeiroRepository";
import type { FinanceiroConsulta } from "../repositories/financeiroRepository";
import { evaluateDataQuality } from "./dataQualityService";
import type { DataQualityResult } from "./dataQualityService";
import { buildInternalReportMarkdown } from "./internalReportService";
import { validarCnpjNaReceita } from "./cnpjReceitaService";

function compact(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter(Boolean).map((item) => String(item)))];
}

function countBy<T>(items: T[], selector: (item: T) => string | number | null | undefined): Array<{ chave: string; total: number }> {
  const map = new Map<string, number>();
  for (const item of items) {
    const key = String(selector(item) ?? "Nao informado");
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return [...map.entries()].map(([chave, total]) => ({ chave, total })).sort((a, b) => b.total - a.total);
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toUpperCase();
}

function containsAny(value: string, tokens: string[]): boolean {
  return tokens.some((token) => value.includes(token));
}

function buildRelatedProcesses(
  links: CnpjProcessLink[],
  judgments: CnpjJudgment[],
  codigosCnpj: Set<number>,
  codigosNome: Set<number>,
  contextos: Map<string, CnpjProcessContext>
) {
  const byProcess = new Map<
    string,
    {
      numeroProcesso: string;
      codProcesso: string;
      codProtocolo: number | null;
      codPessoa: number;
      origemBusca: "CNPJ" | "NOME" | "CONSOLIDACAO";
      requerConferenciaHumana: boolean;
      tipoProcesso: string;
      codSituacao: number | null;
      perfilProcessual: string;
      qualificacao: string;
      julgamentos: string[];
      statusTransito: string[];
      relator: string | null;
      localizacaoAtual: string | null;
      dataUltimaTramitacao: string | null;
    }
  >();

  for (const link of links) {
    const origemDoVinculo: "CNPJ" | "NOME" | "CONSOLIDACAO" = codigosCnpj.has(link.codPessoa)
      ? "CNPJ"
      : codigosNome.has(link.codPessoa)
        ? "NOME"
        : "CONSOLIDACAO";
    const existente = byProcess.get(link.codProcesso);
    if (existente) {
      if (origemDoVinculo === "CNPJ") {
        existente.origemBusca = "CNPJ";
        existente.requerConferenciaHumana = false;
      } else if (origemDoVinculo === "NOME" && existente.origemBusca !== "CNPJ") {
        existente.origemBusca = "NOME";
        existente.requerConferenciaHumana = true;
      }
      continue;
    }
    if (!byProcess.has(link.codProcesso)) {
      const origemBusca = origemDoVinculo;
      const contexto = contextos.get(link.codProcesso);
      byProcess.set(link.codProcesso, {
        numeroProcesso: link.numeroProcesso ?? link.codProcesso,
        codProcesso: link.codProcesso,
        codProtocolo: link.codProtocolo,
        codPessoa: link.codPessoa,
        origemBusca,
        requerConferenciaHumana: origemBusca !== "CNPJ",
        tipoProcesso: link.tipoProcessoNome ?? link.tipoProcessoSigla ?? "Nao informado",
        codSituacao: link.codSituacao,
        perfilProcessual: link.tipoInteressadoDescricao ?? "Nao informado",
        qualificacao: link.tipoQualificacaoDescricao ?? "Nao informado",
        julgamentos: [],
        statusTransito: [],
        relator: contexto?.relator ?? null,
        localizacaoAtual: contexto?.localizacaoAtual ?? null,
        dataUltimaTramitacao: contexto?.dataUltimaTramitacao ?? null
      });
    }
  }

  for (const judgment of judgments) {
    const existing = byProcess.get(judgment.codProcesso);
    if (!existing) continue;
    const julgamento = judgment.julgamentoDescricao ?? "Sem classificacao";
    if (!existing.julgamentos.includes(julgamento)) existing.julgamentos.push(julgamento);
    const status = judgment.dataFimTransitoJulgado ? "com_transito" : "sem_transito";
    if (!existing.statusTransito.includes(status)) existing.statusTransito.push(status);
  }

  return {
    limit: 500,
    totalReturned: byProcess.size,
    truncated: links.length >= 500,
    items: [...byProcess.values()].sort((a, b) => b.numeroProcesso.localeCompare(a.numeroProcesso))
  };
}

type RelatedProcessesResult = ReturnType<typeof buildRelatedProcesses>;

export type ReviewEvidence = {
  severidade: "bloqueante" | "revisao" | "informativa";
  codigo: string;
  processo?: string;
  codProtocolo?: number | null;
  motivo: string;
  julgamento?: string;
  transito?: string;
  acao: string;
};

export type AutomaticFlow = {
  status:
    | "AUTO_PRE_APROVADO"
    | "CANDIDATO_A_LIBERACAO_PRELIMINAR"
    | "SEM_VINCULO_PRELIMINAR_LOCALIZADO"
    | "REVISAO_OBRIGATORIA"
    | "ALERTA_FORTE_REVISAO_PRIORITARIA"
    | "DADOS_INSUFICIENTES";
  titulo: string;
  revisaoManualObrigatoria: boolean;
  podeSeguirAutomaticamente: boolean;
  confiancaAutomacao: number;
  acaoAutomatica: string;
  resumo: string;
  escopoDecisao: string;
  criteriosAutomaticos: string[];
  totalEvidencias: number;
  evidencias: ReviewEvidence[];
};

export type ClassificacaoPreliminar =
  | "NADA_ENCONTRADO"
  | "SEM_EVIDENCIA_RELEVANTE"
  | "POSSIVEL_PENDENCIA"
  | "POSSIVEL_IMPEDIMENTO"
  | "DADOS_INCONSISTENTES"
  | "NECESSITA_VALIDACAO_HUMANA";

export type NivelRisco = "informativo" | "baixo" | "medio" | "alto" | "critico";

export type EvidenciaPadronizada = {
  id: string;
  tipo: "cadastro" | "processual" | "financeira" | "qualidade_dados" | "sistema";
  origem: "sqlserver" | "demo" | "mvp";
  schema: string | null;
  tabela: string | null;
  campo: string | null;
  valorMascarado: string | null;
  descricao: string;
  data: string | null;
  peso: number;
  qualidade: "alta" | "media" | "baixa" | "critica";
  observacoes: string[];
};

export type ResultadoPreliminar = {
  classificacao: ClassificacaoPreliminar;
  nivelRisco: NivelRisco;
  justificativa: string;
  evidenciasUtilizadas: string[];
  limitacoes: string[];
  recomendacaoOperacional: string;
  versaoRegra: string;
  classificacaoInterna: ClassificationResult["classe"];
  statusOperacional: AutomaticFlow["status"];
};

function addUniqueEvidence(evidences: ReviewEvidence[], evidence: ReviewEvidence): void {
  const key = `${evidence.codigo}:${evidence.processo ?? ""}:${evidence.motivo}:${evidence.julgamento ?? ""}`;
  const exists = evidences.some((item) => `${item.codigo}:${item.processo ?? ""}:${item.motivo}:${item.julgamento ?? ""}` === key);
  if (!exists) evidences.push(evidence);
}

function canonicalClassification(input: {
  classification: ClassificationResult;
  automaticFlow: AutomaticFlow;
  dataQuality: DataQualityResult;
  financeiro?: FinanceiroConsulta;
}): ClassificacaoPreliminar {
  if (input.dataQuality.nivel === "critica" || input.automaticFlow.status === "DADOS_INSUFICIENTES") {
    return "DADOS_INCONSISTENTES";
  }

  if (input.financeiro?.statusGeral === "possivel_pendencia") {
    return "POSSIVEL_PENDENCIA";
  }

  switch (input.classification.classe) {
    case "SEM_VINCULO_LOCALIZADO":
      return "NADA_ENCONTRADO";
    case "05_APARENTEMENTE_FAVORAVEL_COM_TRANSITO":
    case "09_BAIXA_RELEVANCIA_OU_RESIDUAL":
      return "SEM_EVIDENCIA_RELEVANTE";
    case "01_ALERTA_FORTE_COM_TRANSITO":
      return "POSSIVEL_IMPEDIMENTO";
    case "02_ALERTA_FORTE_SEM_TRANSITO":
      return "POSSIVEL_PENDENCIA";
    case "03_REVISAO_CLASSIFICACAO_AMBIGUA":
    case "04_REVISAO_SEM_JULGAMENTO_RELEVANTE":
      return "NECESSITA_VALIDACAO_HUMANA";
    case "CNPJ_NAO_LOCALIZADO_NO_CADASTRO":
      return "DADOS_INCONSISTENTES";
    default:
      return "NECESSITA_VALIDACAO_HUMANA";
  }
}

function riskLevel(classificacao: ClassificacaoPreliminar): NivelRisco {
  switch (classificacao) {
    case "POSSIVEL_IMPEDIMENTO":
      return "critico";
    case "POSSIVEL_PENDENCIA":
      return "alto";
    case "DADOS_INCONSISTENTES":
      return "alto";
    case "NECESSITA_VALIDACAO_HUMANA":
      return "medio";
    case "SEM_EVIDENCIA_RELEVANTE":
      return "baixo";
    case "NADA_ENCONTRADO":
      return "informativo";
  }
}

function evidenceWeight(severidade: ReviewEvidence["severidade"]): number {
  if (severidade === "bloqueante") return 100;
  if (severidade === "revisao") return 70;
  return 30;
}

function evidenceQuality(severidade: ReviewEvidence["severidade"]): EvidenciaPadronizada["qualidade"] {
  if (severidade === "bloqueante") return "critica";
  if (severidade === "revisao") return "media";
  return "alta";
}

function dataQualityWeight(severidade: "critica" | "alta" | "media" | "baixa"): number {
  if (severidade === "critica") return 100;
  if (severidade === "alta") return 80;
  if (severidade === "media") return 55;
  return 25;
}

function dataQualityToEvidenceQuality(severidade: "critica" | "alta" | "media" | "baixa"): EvidenciaPadronizada["qualidade"] {
  if (severidade === "critica") return "critica";
  if (severidade === "alta") return "baixa";
  if (severidade === "media") return "media";
  return "alta";
}

function evidenceLocation(code: string): Pick<EvidenciaPadronizada, "tipo" | "schema" | "tabela" | "campo"> {
  if (code.includes("FINANCEIRA")) {
    return { tipo: "financeira", schema: "SIS/etce", tabela: "Divida/multa", campo: "situacao/valor" };
  }
  if (code.includes("CNPJ")) {
    return { tipo: "cadastro", schema: "comum", tabela: "pessoa_juridica", campo: "cnpj/cod_pessoa" };
  }
  if (code.includes("PERFIL")) {
    return { tipo: "processual", schema: "etce", tabela: "interessado_processo", campo: "cod_tipo_interessado/cod_tipo_qualificacao" };
  }
  if (code.includes("JULGAMENTO") || code.includes("ALERTA")) {
    return { tipo: "processual", schema: "etce", tabela: "Resultado_Sessao_Item_Julgamento", campo: "cod_julgamento/data_fim_transito_julgado" };
  }
  return { tipo: "sistema", schema: null, tabela: null, campo: null };
}

export function buildStandardEvidence(input: {
  automaticFlow: AutomaticFlow;
  dataQuality: DataQualityResult;
  source: "sqlserver" | "demo";
  cnpjMasked: string;
}): EvidenciaPadronizada[] {
  const evidencias: EvidenciaPadronizada[] = input.automaticFlow.evidencias.map((evidence, index) => {
    const location = evidenceLocation(evidence.codigo);
    return {
      id: `EV-${String(index + 1).padStart(3, "0")}-${evidence.codigo}`,
      ...location,
      origem: input.source,
      valorMascarado: evidence.processo ?? evidence.julgamento ?? input.cnpjMasked,
      descricao: evidence.motivo,
      data: null,
      peso: evidenceWeight(evidence.severidade),
      qualidade: evidenceQuality(evidence.severidade),
      observacoes: [evidence.acao, evidence.transito ? `Transito: ${evidence.transito}` : null].filter(Boolean) as string[]
    };
  });

  input.dataQuality.issues.forEach((issue, index) => {
    evidencias.push({
      id: `DQ-${String(index + 1).padStart(3, "0")}-${issue.code}`,
      tipo: "qualidade_dados",
      origem: "mvp",
      schema: null,
      tabela: null,
      campo: issue.code,
      valorMascarado: issue.code.includes("CNPJ") ? input.cnpjMasked : issue.code,
      descricao: issue.descricao,
      data: null,
      peso: dataQualityWeight(issue.severidade),
      qualidade: dataQualityToEvidenceQuality(issue.severidade),
      observacoes: [issue.recomendacao]
    });
  });

  return evidencias;
}

export function buildResultadoPreliminar(input: {
  classification: ClassificationResult;
  automaticFlow: AutomaticFlow;
  dataQuality: DataQualityResult;
  financeiro?: FinanceiroConsulta;
  evidenciasPadronizadas: EvidenciaPadronizada[];
}): ResultadoPreliminar {
  const classificacao = canonicalClassification(input);
  const limitacoes = [
    "Resultado preliminar do MVP; nao e certidao oficial.",
    input.automaticFlow.escopoDecisao,
    "Criterios juridicos e semantica das fontes financeiras dependem de validacao humana pela CP/NTI."
  ];
  if (input.dataQuality.issues.length > 0) {
    limitacoes.push(input.dataQuality.resumo);
  }

  return {
    classificacao,
    nivelRisco: riskLevel(classificacao),
    justificativa: [input.automaticFlow.resumo, ...input.classification.motivos].filter(Boolean).join(" "),
    evidenciasUtilizadas: input.evidenciasPadronizadas.map((evidence) => evidence.id),
    limitacoes,
    recomendacaoOperacional: input.automaticFlow.acaoAutomatica || input.classification.acaoRecomendada,
    versaoRegra: input.classification.ruleVersion,
    classificacaoInterna: input.classification.classe,
    statusOperacional: input.automaticFlow.status
  };
}

export function buildAutomaticFlow(input: {
  classification: ClassificationResult;
  relatedProcesses: RelatedProcessesResult;
  decisionFacts?: CnpjDecisionFacts;
  criticalEvidence?: CnpjCriticalEvidence[];
  financeiro?: FinanceiroConsulta;
  cadastroEncontrado: boolean;
  totalCodPessoa: number;
  totalProcessos: number;
  buscaPorNome?: { semNomePesquisavel: boolean; coberturaIncompleta: boolean; processosSomentePorNome: number };
}): AutomaticFlow {
  const evidencias: ReviewEvidence[] = [];
  const facts = input.decisionFacts;
  const criticalEvidence = input.criticalEvidence ?? [];
  const buscaPorNome = input.buscaPorNome;
  const decisaoUsouTodosVinculos = facts?.decisaoUsouTodosVinculos ?? !input.relatedProcesses.truncated;
  const escopoDecisao = decisaoUsouTodosVinculos
    ? "Decisao calculada com agregacoes SQL sobre todos os vinculos estruturados da trilha principal."
    : "Decisao calculada com cobertura parcial; revisar manualmente.";

  for (const evidence of criticalEvidence) {
    addUniqueEvidence(evidencias, {
      severidade: evidence.severidade,
      codigo: evidence.codigo,
      processo: evidence.processo ?? undefined,
      codProtocolo: evidence.codProtocolo,
      motivo: evidence.motivo,
      julgamento: evidence.julgamento ?? undefined,
      transito: evidence.transito ?? undefined,
      acao: evidence.acao
    });
  }

  if (!input.cadastroEncontrado) {
    addUniqueEvidence(evidencias, {
      severidade: "revisao",
      codigo: "CNPJ_NAO_LOCALIZADO",
      motivo: "CNPJ nao localizado no cadastro analisado.",
      acao: "Validar cadastro e trilhas alternativas antes de qualquer conclusao."
    });
  }

  if (buscaPorNome && (buscaPorNome.semNomePesquisavel || buscaPorNome.coberturaIncompleta || buscaPorNome.processosSomentePorNome > 0)) {
    addUniqueEvidence(evidencias, {
      severidade: "revisao",
      codigo: "BUSCA_ADICIONAL_POR_NOME",
      motivo: buscaPorNome.semNomePesquisavel
        ? "Nenhum nome pesquisavel foi encontrado no cadastro associado nem na fonte RFB."
        : buscaPorNome.coberturaIncompleta
          ? "A busca por nomes foi limitada e a cobertura ficou incompleta."
          : `${buscaPorNome.processosSomentePorNome} processo(s) foram localizados apenas por nome.` ,
      acao: "Conferir a identidade dos cadastros e os processos antes de qualquer conclusao."
    });
  }

  if (input.relatedProcesses.truncated && !decisaoUsouTodosVinculos) {
    addUniqueEvidence(evidencias, {
      severidade: "revisao",
      codigo: "LISTA_TRUNCADA",
      motivo: `A consulta retornou o limite tecnico de ${input.relatedProcesses.limit} processos.`,
      acao: "Revisao obrigatoria porque pode haver processos relevantes fora da amostra retornada."
    });
  }

  if (input.relatedProcesses.truncated && decisaoUsouTodosVinculos) {
    addUniqueEvidence(evidencias, {
      severidade: "informativa",
      codigo: "LISTA_VISUAL_LIMITADA",
      motivo: `A lista exibida foi limitada a ${input.relatedProcesses.limit} processos, mas a decisao usou todos os vinculos pela consulta agregada.`,
      acao: "Usar a lista completa apenas se houver necessidade de auditoria detalhada."
    });
  }

  if (input.totalCodPessoa > 1) {
    addUniqueEvidence(evidencias, {
      severidade: "revisao",
      codigo: "CNPJ_MULTIPLOS_COD_PESSOA",
      motivo: `CNPJ associado a ${input.totalCodPessoa} cod_pessoa.`,
      acao: "Validar duplicidade cadastral antes de conclusao automatica."
    });
  }

  if ((facts?.totalAlertasComTransito ?? 0) > 0 && !evidencias.some((item) => item.codigo === "ALERTA_FORTE_COM_TRANSITO")) {
    addUniqueEvidence(evidencias, {
      severidade: "bloqueante",
      codigo: "ALERTA_FORTE_COM_TRANSITO",
      motivo: `${facts?.totalAlertasComTransito} processos tem IRREGULAR ou MULTA com transito localizado.`,
      acao: "Revisao prioritaria obrigatoria."
    });
  }

  if ((facts?.totalAlertasSemTransito ?? 0) > 0 && !evidencias.some((item) => item.codigo === "ALERTA_FORTE_SEM_TRANSITO")) {
    addUniqueEvidence(evidencias, {
      severidade: "revisao",
      codigo: "ALERTA_FORTE_SEM_TRANSITO",
      motivo: `${facts?.totalAlertasSemTransito} processos tem IRREGULAR ou MULTA sem transito localizado.`,
      acao: "Verificar andamento, recurso e transito."
    });
  }

  if ((facts?.totalJulgamentosAmbiguos ?? 0) > 0 && !evidencias.some((item) => item.codigo === "JULGAMENTO_AMBIGUO")) {
    addUniqueEvidence(evidencias, {
      severidade: "revisao",
      codigo: "JULGAMENTO_AMBIGUO",
      motivo: `${facts?.totalJulgamentosAmbiguos} processos tem julgamento ambiguo.`,
      acao: "Revisar manualmente pelo dicionario de julgamentos."
    });
  }

  if ((facts?.totalProcessosSemJulgamento ?? 0) > 0 && input.classification.classe === "04_REVISAO_SEM_JULGAMENTO_RELEVANTE") {
    addUniqueEvidence(evidencias, {
      severidade: "revisao",
      codigo: "SEM_JULGAMENTO_LOCALIZADO",
      motivo: `${facts?.totalProcessosSemJulgamento} processos vinculados nao tem julgamento localizado pela trilha atual.`,
      acao: "Buscar trilha alternativa e validar andamento."
    });
  }

  if ((facts?.totalPerfilInstitucionalOuIndefinido ?? 0) > 0) {
    addUniqueEvidence(evidencias, {
      severidade: "revisao",
      codigo: "PERFIL_INSTITUCIONAL_OU_INDEFINIDO_RESUMO",
      motivo: `${facts?.totalPerfilInstitucionalOuIndefinido} processos tem perfil institucional ou indefinido.`,
      acao: "Validar por amostragem e separar unidade/orgao de empresa privada."
    });
  }

  // Fontes financeiras complementares (SIS.Divida, etce.multa[s]) — hipotese
  // tecnica pendente de homologacao: registro localizado gera REVISAO, nunca
  // bloqueio nem liberacao automatica (deep-research-report.md, regra conservadora).
  const financeiro = input.financeiro;
  if (financeiro?.statusGeral === "possivel_pendencia") {
    const fontesComRegistro = financeiro.fontes
      .filter((item) => item.papel === "pendencia" && item.status === "ok" && item.totalRegistros > 0)
      .map((item) => `${item.fonte} (${item.totalRegistros})`);
    addUniqueEvidence(evidencias, {
      severidade: "revisao",
      codigo: "POSSIVEL_PENDENCIA_FINANCEIRA",
      motivo: `${financeiro.totalPossiveisPendencias} registros em fontes financeiras complementares: ${fontesComRegistro.join(", ")}.`,
      acao: "Validar natureza, valor e situacao do debito/multa com a CP antes de qualquer conclusao."
    });
  }

  if (financeiro?.habilitado && financeiro.statusGeral === "fontes_indisponiveis") {
    addUniqueEvidence(evidencias, {
      severidade: "informativa",
      codigo: "FONTES_FINANCEIRAS_INDISPONIVEIS",
      motivo: "Fontes financeiras complementares indisponiveis ou sem mapeamento na base replicada.",
      acao: "Registrar limitacao de escopo; nao interpretar como ausencia de debito ou multa."
    });
  }

  const priorityByCode: Record<string, number> = {
    ALERTA_FORTE_COM_TRANSITO: 0,
    ALERTA_FORTE_SEM_TRANSITO: 1,
    POSSIVEL_PENDENCIA_FINANCEIRA: 2,
    JULGAMENTO_AMBIGUO: 3,
    SEM_JULGAMENTO_LOCALIZADO: 4,
    LISTA_TRUNCADA: 5,
    CNPJ_MULTIPLOS_COD_PESSOA: 6,
    PERFIL_INSTITUCIONAL_OU_INDEFINIDO_RESUMO: 7,
    PERFIL_INSTITUCIONAL_OU_INDEFINIDO: 8,
    CNPJ_NAO_LOCALIZADO: 9,
    FONTES_FINANCEIRAS_INDISPONIVEIS: 10
  };
  evidencias.sort((a, b) => {
    const severityOrder = { bloqueante: 0, revisao: 1, informativa: 2 };
    const bySeverity = severityOrder[a.severidade] - severityOrder[b.severidade];
    if (bySeverity !== 0) return bySeverity;
    const byCode = (priorityByCode[a.codigo] ?? 99) - (priorityByCode[b.codigo] ?? 99);
    if (byCode !== 0) return byCode;
    return (a.processo ?? "").localeCompare(b.processo ?? "");
  });

  const hasBlocking = evidencias.some((item) => item.severidade === "bloqueante");
  const hasReview = evidencias.some((item) => item.severidade === "revisao");
  const criteriosAutomaticos = [
    "CNPJ localizado ou ausencia de cadastro tratada explicitamente.",
    "Todos os vinculos estruturados da trilha principal foram agregados no SQL Server.",
    "Bloqueadores por IRREGULAR/MULTA sao avaliados antes de qualquer liberacao.",
    "Julgamentos ambiguos, duplicidade cadastral e perfil indefinido bloqueiam automacao final.",
    "Fontes financeiras complementares geram revisao quando ha registro e nunca liberam automaticamente.",
    "A lista visual pode ser limitada sem limitar a decisao automatica."
  ];
  const confidenceBase = decisaoUsouTodosVinculos ? 98 : 70;

  if (input.classification.classe === "CNPJ_NAO_LOCALIZADO_NO_CADASTRO") {
    return {
      status: "DADOS_INSUFICIENTES",
      titulo: "Dados insuficientes",
      revisaoManualObrigatoria: true,
      podeSeguirAutomaticamente: false,
      confiancaAutomacao: confidenceBase,
      acaoAutomatica: "Nao concluir automaticamente.",
      resumo: "O CNPJ nao foi localizado no cadastro analisado.",
      escopoDecisao,
      criteriosAutomaticos,
      totalEvidencias: evidencias.length,
      evidencias
    };
  }

  if (buscaPorNome && (buscaPorNome.semNomePesquisavel || buscaPorNome.coberturaIncompleta || buscaPorNome.processosSomentePorNome > 0)) {
    return {
      status: "REVISAO_OBRIGATORIA",
      titulo: "Revisao obrigatoria",
      revisaoManualObrigatoria: true,
      podeSeguirAutomaticamente: false,
      confiancaAutomacao: confidenceBase,
      acaoAutomatica: "Encaminhar a consulta para conferencia humana.",
      resumo: "A busca adicional por nome encontrou uma limitacao ou um processo que precisa de confirmacao de identidade.",
      escopoDecisao,
      criteriosAutomaticos,
      totalEvidencias: evidencias.length,
      evidencias
    };
  }

  if (input.classification.classe === "SEM_VINCULO_LOCALIZADO") {
    return {
      status: "SEM_VINCULO_PRELIMINAR_LOCALIZADO",
      titulo: "Sem vinculo preliminar localizado",
      revisaoManualObrigatoria: true,
      podeSeguirAutomaticamente: false,
      confiancaAutomacao: decisaoUsouTodosVinculos ? 90 : 70,
      acaoAutomatica: "Encaminhar para conferencia humana antes de concluir.",
      resumo: "Nenhum vinculo foi localizado na trilha analisada; a ausencia deve ser confirmada por uma pessoa.",
      escopoDecisao,
      criteriosAutomaticos,
      totalEvidencias: evidencias.length,
      evidencias
    };
  }

  if (hasBlocking || input.classification.classe === "01_ALERTA_FORTE_COM_TRANSITO") {
    return {
      status: "ALERTA_FORTE_REVISAO_PRIORITARIA",
      titulo: "Alerta forte: revisao prioritaria",
      revisaoManualObrigatoria: true,
      podeSeguirAutomaticamente: false,
      confiancaAutomacao: confidenceBase,
      acaoAutomatica: "Bloquear liberacao automatica e enviar para revisao prioritaria.",
      resumo: "Ha evidencia de julgamento forte com transito ou classe de alerta forte.",
      escopoDecisao,
      criteriosAutomaticos,
      totalEvidencias: evidencias.length,
      evidencias
    };
  }

  if (hasReview || ["02_ALERTA_FORTE_SEM_TRANSITO", "03_REVISAO_CLASSIFICACAO_AMBIGUA", "04_REVISAO_SEM_JULGAMENTO_RELEVANTE"].includes(input.classification.classe)) {
    return {
      status: "REVISAO_OBRIGATORIA",
      titulo: "Revisao obrigatoria",
      revisaoManualObrigatoria: true,
      podeSeguirAutomaticamente: false,
      confiancaAutomacao: confidenceBase,
      acaoAutomatica: "Encaminhar apenas as evidencias abaixo para analise manual.",
      resumo: "A regra automatica encontrou excecoes que impedem conclusao preliminar automatica.",
      escopoDecisao,
      criteriosAutomaticos,
      totalEvidencias: evidencias.length,
      evidencias
    };
  }

  return {
    status: "AUTO_PRE_APROVADO",
    titulo: "Auto pre-aprovado",
    revisaoManualObrigatoria: false,
    podeSeguirAutomaticamente: true,
    confiancaAutomacao: decisaoUsouTodosVinculos ? 98 : 70,
    acaoAutomatica: "Pode seguir automaticamente como pre-aprovado operacional, mantendo auditoria e rastreabilidade.",
    resumo: "Nao foram encontradas evidencias de alerta forte, ambiguidade, duplicidade cadastral ou dados insuficientes na regra atual.",
    escopoDecisao,
    criteriosAutomaticos,
    totalEvidencias: evidencias.length,
    evidencias
  };
}

function buildSyntheticRuleInputFromFacts(facts: CnpjDecisionFacts) {
  const julgamentos: Array<{ descricao: string | null; dataFimTransitoJulgado: string | null }> = [];
  if (facts.totalAlertasComTransito > 0) julgamentos.push({ descricao: "IRREGULAR", dataFimTransitoJulgado: "1900-01-01" });
  if (facts.totalAlertasSemTransito > 0) julgamentos.push({ descricao: "IRREGULAR", dataFimTransitoJulgado: null });
  if (facts.totalJulgamentosAmbiguos > 0) julgamentos.push({ descricao: "SEM CLASSIFICACAO", dataFimTransitoJulgado: null });
  if (facts.totalFavoraveisComTransito > 0) julgamentos.push({ descricao: "APROVADO", dataFimTransitoJulgado: "1900-01-01" });

  const perfis = [
    facts.temContratado ? "Contratado" : null,
    facts.temResponsavel ? "Responsavel" : null,
    facts.temConsorciado ? "Consorciado" : null,
    facts.temUnidadeJurisdicionada ? "Unidade jurisdicionada" : null,
    facts.temOrgaoExterno ? "Orgao externo" : null,
    facts.temIndefinido ? "Nao definido" : null
  ].filter(Boolean) as string[];

  const tiposProcesso = [facts.temPerfilPrevidenciarioOuPessoal ? "PREVIDENCIARIO/PESSOAL" : "PROCESSO"].filter(Boolean);

  return {
    cadastroEncontrado: facts.totalCodPessoa > 0,
    totalCodPessoa: facts.totalCodPessoa,
    totalProcessos: facts.totalProcessos,
    perfis,
    tiposProcesso,
    julgamentos,
    flags: {
      tem_contratado: facts.temContratado,
      tem_responsavel: facts.temResponsavel,
      tem_consorciado: facts.temConsorciado,
      tem_unidade_jurisdicionada: facts.temUnidadeJurisdicionada,
      tem_orgao_externo: facts.temOrgaoExterno,
      tem_indefinido: facts.temIndefinido,
      tem_cnpj_duplicado: facts.totalCodPessoa > 1,
      tem_alerta_forte_com_transito: facts.totalAlertasComTransito > 0,
      tem_alerta_forte_sem_transito: facts.totalAlertasSemTransito > 0,
      tem_julgamento_sem_classificacao: facts.totalJulgamentosAmbiguos > 0,
      tem_sem_julgamento_localizado: facts.totalJulgamentos === 0
    }
  };
}

export async function classifyCnpj(cnpj: string, user?: AuthUser): Promise<Record<string, unknown>> {
  const started = Date.now();
  const cadastroDireto = await getCnpjCadastro({ cnpj, nome: null });
  const nomes = new Map<string, string>();
  let buscaNomeIncompleta = Boolean((cadastroDireto as typeof cadastroDireto & { truncado?: boolean }).truncado);
  for (const valor of cadastroDireto.flatMap((cadastro) => [cadastro.nome, cadastro.razaoSocial])) {
    const nome = (valor ?? "").trim();
    if (!nome || nome.length < 5) continue;
    const limitado = nome.slice(0, 200);
    buscaNomeIncompleta ||= limitado !== nome;
    nomes.set(normalizeNomeBusca(limitado), limitado);
  }
  let validacaoRfb: Awaited<ReturnType<typeof validarCnpjNaReceita>> | null = null;
  if (env.ENABLE_CNPJ_RECEITA_VALIDATION && !shouldUseDemoMode()) {
    validacaoRfb = await validarCnpjNaReceita(cnpj, [...nomes.values()]);
    const nomeReceita = validacaoRfb.razaoSocialReceita?.trim();
    if (nomeReceita && nomeReceita.length >= 5) {
      const limitado = nomeReceita.slice(0, 200);
      buscaNomeIncompleta ||= limitado !== nomeReceita;
      nomes.set(normalizeNomeBusca(limitado), limitado);
    }
  }
  const nomesPesquisados = [...nomes.values()].slice(0, MAX_NOMES_BUSCA_AUTOMATICA);
  buscaNomeIncompleta ||= nomes.size > MAX_NOMES_BUSCA_AUTOMATICA;
  const aggregate = await getCnpjAggregate(cnpj, nomesPesquisados);
  const codigosCnpj = new Set(aggregate.cadastro.filter((item) => item.matchPorCnpj).map((item) => item.codPessoa));
  const codigosNome = new Set(
    aggregate.cadastro
      .filter((item) => item.matchPorNome || item.matchPorNomeExato || item.matchPorNomeVariante)
      .filter((item) => !item.matchPorCnpj)
      .map((item) => item.codPessoa)
  );
  const processosCnpj = new Set(aggregate.links.filter((item) => codigosCnpj.has(item.codPessoa)).map((item) => item.codProcesso));
  const processosNome = new Set(aggregate.links.filter((item) => codigosNome.has(item.codPessoa)).map((item) => item.codProcesso));
  const processosSomentePorNome = [...processosNome].filter((processo) => !processosCnpj.has(processo)).length;
  const contextosProcessos = aggregate.source === "sqlserver"
    ? await getCnpjProcessContexts(aggregate.links.map((item) => item.codProcesso))
    : [];
  const mapaContextos = new Map(contextosProcessos.map((item) => [item.codProcesso, item]));
  const pedidosAnteriores = aggregate.source === "sqlserver"
    ? await getPedidosCertidaoAnteriores(aggregate.cadastro.map((item) => item.codPessoa))
    : { pedidos: [], truncado: false };
  const financeiro = await getFinanceiroConsulta(
    cnpj,
    aggregate.cadastro.map((item) => item.codPessoa)
  );
  const facts = aggregate.decisionFacts;
  const perfis = compact([
    ...aggregate.links.map((item) => item.tipoInteressadoDescricao),
    ...aggregate.links.map((item) => item.tipoQualificacaoDescricao)
  ]);
  const tiposProcesso = compact(aggregate.links.map((item) => item.tipoProcessoNome ?? item.tipoProcessoSigla));
  const result = classifyCnpjRisk(buildSyntheticRuleInputFromFacts(facts));

  const masked = maskCnpj(cnpj);
  const cnpjHash = pseudonimizarCnpj(cnpj);
  const provider = await getPersistenceProvider();
  await provider.run(
    "INSERT INTO app.query_history (user_id, cnpj_hash, cnpj_masked, class_returned) VALUES (?, ?, ?, ?)",
    [user?.id ?? null, cnpjHash, masked, result.classe]
  );

  const relatedProcesses = buildRelatedProcesses(aggregate.links, aggregate.judgments, codigosCnpj, codigosNome, mapaContextos);
  const automaticFlow = buildAutomaticFlow({
    classification: result,
    relatedProcesses,
    decisionFacts: facts,
    criticalEvidence: aggregate.criticalEvidence,
    financeiro,
    cadastroEncontrado: aggregate.cadastro.length > 0,
    totalCodPessoa: facts.totalCodPessoa,
    totalProcessos: facts.totalProcessos,
    buscaPorNome: {
      semNomePesquisavel: nomesPesquisados.length === 0,
      coberturaIncompleta: buscaNomeIncompleta || Boolean(aggregate.truncamentos?.cadastros),
      processosSomentePorNome
    }
  });

  const totalPendenciasSemSituacao = financeiro.fontes
    .filter((fonte) => fonte.papel === "pendencia" && fonte.status === "ok")
    .flatMap((fonte) => fonte.registros)
    .filter((registro) => !registro.situacao || !registro.situacao.trim()).length;

  const dataQuality = evaluateDataQuality({
    cnpjRaw: cnpj,
    cadastroEncontrado: aggregate.cadastro.length > 0,
    totalCodPessoa: aggregate.cadastro.length,
    totalProcessos: facts.totalProcessos,
    totalJulgamentos: facts.totalJulgamentos,
    totalProcessosSemInteressadoClaro: facts.totalPerfilInstitucionalOuIndefinido,
    totalEvidenciasSemDecisaoClara: facts.totalJulgamentosAmbiguos,
    totalJulgamentosSemData: aggregate.judgments.filter((item) => item.julgamentoDescricao && !item.dataDecisao).length,
    totalPendenciasSemSituacao,
    decisaoUsouTodosVinculos: facts.decisaoUsouTodosVinculos
  });

  const summary = {
    totalCodPessoa: aggregate.cadastro.length,
    totalProcessos: facts.totalProcessos,
    processosSomentePorNome,
    totalJulgamentos: facts.totalJulgamentos,
    totalProcessosExibidos: relatedProcesses.totalReturned,
    decisaoUsouTodosVinculos: facts.decisaoUsouTodosVinculos,
    perfis,
    tiposProcesso,
    statusTransito: compact(
      aggregate.judgments.map((item) => (item.dataFimTransitoJulgado ? "com_transito" : "sem_transito"))
    )
  };

  const evidenciasPadronizadas = buildStandardEvidence({
    automaticFlow,
    dataQuality,
    source: aggregate.source,
    cnpjMasked: masked
  });

  const resultadoPreliminar = buildResultadoPreliminar({
    classification: result,
    automaticFlow,
    dataQuality,
    financeiro,
    evidenciasPadronizadas
  });

  const relatorioInternoMarkdown = buildInternalReportMarkdown({
    cnpjMasked: masked,
    cnpjHash,
    source: aggregate.source,
    elapsedMs: Date.now() - started,
    summary,
    classification: result,
    resultadoPreliminar,
    fluxoAutomatico: automaticFlow,
    dataQuality,
    financeiro,
    evidenciasPadronizadas
  });

  return {
    cnpj: masked,
    cnpjMasked: masked,
    cnpjHash,
    source: aggregate.source,
    demoMode: aggregate.source === "demo",
    elapsedMs: Date.now() - started,
    summary,
    classification: result,
    resultadoPreliminar,
    dataQuality,
    financeiro,
    fluxoAutomatico: automaticFlow,
    evidenciasPadronizadas,
    relatorioInternoMarkdown,
    processosRelacionados: relatedProcesses,
    validacaoReceita: validacaoRfb,
    pedidosCertidaoAnteriores: pedidosAnteriores.pedidos.map((pedido) => ({
      ...pedido,
      resultado: "NAO DISPONIVEL NA REPLICA"
    })),
    pedidosCertidaoAnterioresTruncados: pedidosAnteriores.truncado || Boolean(aggregate.truncamentos?.cadastros),
    aggregates: {
      porCodPessoa: countBy(aggregate.cadastro, (item) => item.codPessoa),
      porTipoProcesso: countBy(aggregate.links, (item) => item.tipoProcessoNome ?? item.tipoProcessoSigla),
      porSituacao: countBy(aggregate.links, (item) => item.codSituacao),
      porPerfilProcessual: countBy(aggregate.links, (item) => item.tipoInteressadoDescricao),
      porQualificacao: countBy(aggregate.links, (item) => item.tipoQualificacaoDescricao),
      porJulgamento: countBy(aggregate.judgments, (item) => item.julgamentoDescricao),
      porStatusTransito: countBy(aggregate.judgments, (item) => (item.dataFimTransitoJulgado ? "com_transito" : "sem_transito"))
    }
  };
}
