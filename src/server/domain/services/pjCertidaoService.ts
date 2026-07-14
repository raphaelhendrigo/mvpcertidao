import crypto from "node:crypto";
import { env, shouldUseDemoMode } from "../../config/env";
import { logger } from "../../utils/logger";
import { hashCnpj, isValidCnpj, maskCnpj, normalizeCnpj } from "../cnpj";
import { normalizeNomeBusca } from "../repositories/cnpjRepository";
import type { CnpjJudgment } from "../repositories/cnpjRepository";
import { alertaForteTermos, ambiguoTermos, matchesAnyTermo } from "../rules/julgamentoDicionario";
import {
  avaliarCorteFixo,
  CERTIDAO_CUTOFF_DATE_BR,
  dentroDoCorteFixo,
  montarRegraTemporal,
  type RegraTemporalAplicada
} from "../rules/temporalCutoff";
import { executarBuscaAmpliadaPj } from "./pjBuscaAmpliadaService";
import type { PjBuscaAmpliada } from "./pjBuscaAmpliadaService";
import { consultarCamadaSaneada } from "../saneamento/saneamentoService";
import type { CanonicaLookup } from "../saneamento/saneamentoRepository";
import type { PessoaJuridicaSearchOptions } from "../saneamento/pessoaJuridicaSearchTerms";

/**
 * Certidao preliminar de Pessoa Juridica — regras validadas com Ramon
 * (Coordenadoria Processual, 2026-07):
 *
 * MODALIDADE 1 (70-80% dos pedidos de OS/PJ):
 *   "nao ha processo autuado tendo como interessada a requerente"
 * MODALIDADE 2 (foco real para OSs):
 *   "nao constam contas julgadas irregulares em processos transitados em
 *    julgado nos ultimos oito anos"
 *
 * REGRA ABSOLUTA: este servico NUNCA emite certidao oficial. Toda saida e
 * "previa para validacao"; casos com vinculo, irregularidade, ambiguidade ou
 * dado insuficiente vao para revisao manual.
 *
 * REGRA VALIDADA (autor/CP, 2026-07-02): na modalidade 1, cadastro nao
 * localizado TAMBEM gera a previa — sem cadastro nao ha vinculo processual
 * possivel, logo "nao ha processo autuado" e afirmavel. A ausencia de
 * cadastro segue registrada como aviso. Na modalidade 2 (janela de 8 anos)
 * o nao localizado continua indo para revisao manual.
 *
 * REGRA NOVA (Marcelo/UTPA, expediente 006520/2026, 2026-07-06): cadastros
 * antigos ("nao validados") podem nao ter CNPJ preenchido, entao a busca
 * somente por CNPJ perde processos (caso Fundacao Dorina Nowill: 6 por CNPJ
 * vs 14+ por nome). A consulta passa a aceitar CNPJ, nome/razao social ou
 * ambos (uniao). Nome NAO e chave confiavel (homonimos, variacoes de grafia),
 * por isso toda busca que usa nome carrega aviso explicito de conferencia.
 *
 * REGRA NOVA (2026-07-10, caso 36 x 37 da Fundacao Dorina Nowill): a busca
 * passou a ser AMPLIADA em camadas (CNPJ -> consolidacao de pessoas -> nome
 * normalizado -> abreviacoes controladas como "PARA" <-> "P/") com
 * explicabilidade por processo (pjBuscaAmpliadaService). A resposta carrega
 * `buscaAmpliada` com totais por origem de match, avisos e nivel de
 * confianca; matches por abreviacao sempre exigem conferencia manual.
 */

/*
 * REGRA NOVA (2026-07-14, definida com o DBA — DECISAO 2 da retomada): o
 * criterio temporal da modalidade 2 deixou de ser janela movel de "ultimos 8
 * anos" e passou a ser CORTE TEMPORAL FIXO em 19/08/2018 (inclusive), com
 * fonte unica em domain/rules/temporalCutoff.ts (env CERTIDAO_CNPJ_CUTOFF_DATE).
 * O corte NAO depende da data atual; julgamentos anteriores ao corte
 * permanecem rastreaveis (FORA_DO_CORTE_TEMPORAL), nunca tratados como
 * inexistentes. O codigo da modalidade "IRREGULAR_TRANSITO_8_ANOS" e o texto
 * institucional da minuta ("ultimos oito anos") foram MANTIDOS por
 * estabilidade de API e fidelidade ao modelo oficial da UTPA — o alinhamento
 * do texto ao corte fixo e pendencia registrada com Ramon
 * (docs/pendencias-regra-negocio.md).
 */

export const PJ_CERTIDAO_RULE_VERSION = "2026.07.14-pj-6";
export const NOME_BUSCA_MIN_CARACTERES = 5;

export const AVISO_MVP = "Previa gerada para validacao. Este MVP nao emite certidao oficial.";
export const AVISO_BUSCA_NOME =
  "A busca por nome/razao social e sensivel a variacoes de grafia (abreviacoes, acentos) e pode alcancar homonimos; confira os resultados manualmente.";

export type PjCertidaoModalidade = "NAO_HA_PROCESSO_AUTUADO" | "IRREGULAR_TRANSITO_8_ANOS";

export type PjCertidaoCriterioBusca = "CNPJ" | "NOME" | "CNPJ_NOME";

export type PjCertidaoClasse =
  | "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA"
  | "PJ_CONSTA_PROCESSO_INTERESSADA"
  | "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS"
  | "PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS"
  | "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES"
  | "PJ_CADASTRO_NAO_LOCALIZADO"
  | "PJ_CNPJ_INVALIDO"
  | "PJ_PARAMETRO_BUSCA_INVALIDO";

export type PjCertidaoEvidenciasAgregadas = {
  totalCodPessoa: number;
  totalCadastrosSemCnpj: number;
  totalProcessos: number;
  totalJulgamentos: number;
  /** Processos com transito em julgado DENTRO do corte fixo (>= 19/08/2018). */
  totalProcessosComTransitoDesdeCorte: number;
  /** Processos com registro irregular transitado DENTRO do corte fixo. */
  totalIrregularesComTransitoDesdeCorte: number;
  /**
   * Julgamentos com transito ANTERIOR ao corte fixo: rastreaveis e exibidos
   * como FORA_DO_CORTE_TEMPORAL — nunca confundidos com inexistencia.
   */
  totalJulgamentosTransitoForaDoCorte: number;
};

export type PjCertidaoResponse = {
  success: boolean;
  codigoConsulta: string;
  dataHora: string;
  ambiente: "mock" | "real";
  modalidade: PjCertidaoModalidade;
  criterioBusca: PjCertidaoCriterioBusca | null;
  cnpjMascarado: string | null;
  nomeBuscado: string | null;
  classe: PjCertidaoClasse;
  tituloResultado: string;
  mensagemUsuario: string;
  textoCertidaoPreliminar: string | null;
  podeGerarPrevia: boolean;
  requerValidacaoManual: boolean;
  evidenciasAgregadas: PjCertidaoEvidenciasAgregadas;
  avisos: string[];
  versaoRegra: string;
  /** Origem efetiva da resposta quando ENABLE_SANEAMENTO_LAYER esta ativa. */
  origemConsulta: "saneamento" | "direta" | "mock";
  saneamentoRunId: string | null;
  saneamentoVersao: string | null;
  /**
   * Explicabilidade da busca ampliada (totais por origem de match, uso de
   * consolidacao/normalizacao/abreviacoes, processos com motivo e confianca).
   * Null quando a consulta e invalida ou respondida pela camada saneada.
   */
  buscaAmpliada: PjBuscaAmpliada | null;
  /**
   * Auditoria da regra temporal aplicada (corte fixo 19/08/2018): data de
   * corte, campo temporal avaliado, comparacao e versao — permite reconstruir
   * a analise. Null apenas em consultas invalidas.
   */
  regraTemporal: RegraTemporalAplicada | null;
};

export type PjCertidaoClassifyInput = {
  modalidade: PjCertidaoModalidade;
  criterio: PjCertidaoCriterioBusca;
  cadastroEncontrado: boolean;
  totalCodPessoa: number;
  totalCadastrosSemCnpj?: number;
  totalProcessos: number;
  julgamentos: Array<Pick<CnpjJudgment, "codProcesso" | "julgamentoDescricao" | "dataFimTransitoJulgado">>;
  totalProcessosSemJulgamento?: number;
  dadosTruncados?: boolean;
  coberturaBuscaIncompleta?: boolean;
  agora?: Date;
};

export type PjCertidaoClassifyResult = {
  classe: PjCertidaoClasse;
  podeGerarPrevia: boolean;
  requerValidacaoManual: boolean;
  motivos: string[];
  evidenciasAgregadas: PjCertidaoEvidenciasAgregadas;
};

function formatCnpj(cnpj: string): string {
  return `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12, 14)}`;
}

/**
 * Regra pura de classificacao (testavel sem banco). Versao PJ_CERTIDAO_RULE_VERSION.
 *
 * IMPORTANTE (DECISAO 2): o criterio temporal e o CORTE FIXO de
 * temporalCutoff.ts. O parametro `agora` e aceito por compatibilidade e usado
 * SOMENTE para detectar transito com data futura (inconsistencia de dado);
 * ele NAO desloca o corte — ha teste garantindo que o resultado independe da
 * data corrente.
 */
export function classifyPessoaJuridicaCertidao(input: PjCertidaoClassifyInput): PjCertidaoClassifyResult {
  const agora = input.agora ?? new Date();
  const motivos: string[] = [];

  const julgamentosValidos = input.julgamentos.filter(
    (item) => item.julgamentoDescricao || item.dataFimTransitoJulgado
  );
  // Transito consumado dentro do corte fixo: >= 19/08/2018 E nao-futuro.
  // A comparacao com `agora` NAO desloca o corte — apenas impede que uma data
  // de transito FUTURA (inconsistencia de dado) seja tratada como transito
  // consumado; esses casos caem em revisao manual (temAlertaSemTransito).
  const transitoConsumadoDentroDoCorte = (dataIso: string | null): boolean =>
    dentroDoCorteFixo(dataIso) && new Date(dataIso as string) <= agora;
  const processosComTransitoDesdeCorte = new Set(
    julgamentosValidos
      .filter((item) => transitoConsumadoDentroDoCorte(item.dataFimTransitoJulgado))
      .map((item) => item.codProcesso)
  );
  const irregularesComTransitoDesdeCorte = new Set(
    julgamentosValidos
      .filter(
        (item) =>
          matchesAnyTermo(item.julgamentoDescricao, alertaForteTermos) &&
          transitoConsumadoDentroDoCorte(item.dataFimTransitoJulgado)
      )
      .map((item) => item.codProcesso)
  );
  const julgamentosTransitoForaDoCorte = julgamentosValidos.filter(
    (item) => avaliarCorteFixo(item.dataFimTransitoJulgado) === "FORA_DO_CORTE"
  );

  const evidenciasAgregadas: PjCertidaoEvidenciasAgregadas = {
    totalCodPessoa: input.totalCodPessoa,
    totalCadastrosSemCnpj: input.totalCadastrosSemCnpj ?? 0,
    totalProcessos: input.totalProcessos,
    totalJulgamentos: julgamentosValidos.length,
    totalProcessosComTransitoDesdeCorte: processosComTransitoDesdeCorte.size,
    totalIrregularesComTransitoDesdeCorte: irregularesComTransitoDesdeCorte.size,
    totalJulgamentosTransitoForaDoCorte: julgamentosTransitoForaDoCorte.length
  };

  const revisao = (classe: PjCertidaoClasse, motivo: string): PjCertidaoClassifyResult => {
    motivos.push(motivo);
    return { classe, podeGerarPrevia: false, requerValidacaoManual: true, motivos, evidenciasAgregadas };
  };

  const chaveDescricao =
    input.criterio === "CNPJ"
      ? "CNPJ nao localizado no cadastro de pessoa juridica"
      : input.criterio === "NOME"
        ? "Nome/razao social nao localizado no cadastro de pessoas"
        : "CNPJ e nome/razao social nao localizados no cadastro de pessoas";

  if (!input.cadastroEncontrado) {
    if (input.modalidade === "NAO_HA_PROCESSO_AUTUADO") {
      // Regra validada em 2026-07-02: sem cadastro nao ha vinculo possivel.
      motivos.push(
        `${chaveDescricao}; por consequencia, nao ha processo autuado tendo como interessada a requerente.`
      );
      return {
        classe: "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA",
        podeGerarPrevia: true,
        requerValidacaoManual: false,
        motivos,
        evidenciasAgregadas
      };
    }
    return revisao(
      "PJ_CADASTRO_NAO_LOCALIZADO",
      `${chaveDescricao}; o periodo desde o corte de ${CERTIDAO_CUTOFF_DATE_BR} nao pode ser verificado automaticamente.`
    );
  }

  if (input.modalidade === "NAO_HA_PROCESSO_AUTUADO") {
    if (input.totalProcessos === 0) {
      motivos.push("Cadastro localizado sem vinculo em interessado_processo.");
      return {
        classe: "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA",
        podeGerarPrevia: true,
        requerValidacaoManual: false,
        motivos,
        evidenciasAgregadas
      };
    }
    return revisao(
      "PJ_CONSTA_PROCESSO_INTERESSADA",
      `Foram localizados ${input.totalProcessos} processos em que a requerente consta como interessada.`
    );
  }

  // MODALIDADE 2 — contas julgadas irregulares transitadas DESDE O CORTE FIXO
  // (>= 19/08/2018, inclusive). NAO e janela movel de 8 anos.
  if (input.dadosTruncados || input.coberturaBuscaIncompleta) {
    return revisao(
      "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
      "A cobertura da busca esta incompleta (falha de camada ou limite tecnico); a negativa nao pode ser gerada automaticamente."
    );
  }
  if (input.totalProcessos === 0) {
    motivos.push(
      `Sem vinculo processual; por consequencia, sem contas julgadas irregulares desde o corte de ${CERTIDAO_CUTOFF_DATE_BR}.`
    );
    return {
      classe: "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS",
      podeGerarPrevia: true,
      requerValidacaoManual: false,
      motivos,
      evidenciasAgregadas
    };
  }

  if (irregularesComTransitoDesdeCorte.size > 0) {
    return revisao(
      "PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS",
      `${irregularesComTransitoDesdeCorte.size} processo(s) com registro compativel com conta julgada irregular transitada em julgado desde o corte de ${CERTIDAO_CUTOFF_DATE_BR}.`
    );
  }

  const processosComJulgamento = new Set(julgamentosValidos.map((item) => item.codProcesso));
  if (
    (input.totalProcessosSemJulgamento ?? 0) > 0 ||
    processosComJulgamento.size < input.totalProcessos
  ) {
    return revisao(
      "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
      "Nem todos os processos vinculados possuem julgamento coberto pela trilha consultada; exige validacao manual."
    );
  }

  // Dados insuficientes/ambiguos: nao se pode AFIRMAR a negativa.
  if (julgamentosValidos.length === 0) {
    return revisao(
      "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
      "Ha processos vinculados, mas nenhum julgamento foi localizado pela trilha atual; cobertura insuficiente para afirmar a negativa."
    );
  }

  const temAmbiguo = julgamentosValidos.some(
    (item) => !item.julgamentoDescricao || matchesAnyTermo(item.julgamentoDescricao, ambiguoTermos)
  );
  if (temAmbiguo) {
    return revisao(
      "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
      "Ha julgamento sem classificacao ou em categoria ambigua; exige validacao manual."
    );
  }

  const temAlertaSemTransito = julgamentosValidos.some((item) => {
    if (!matchesAnyTermo(item.julgamentoDescricao, alertaForteTermos)) return false;
    if (!item.dataFimTransitoJulgado) return true;
    const data = new Date(item.dataFimTransitoJulgado);
    return Number.isNaN(data.getTime()) || data > agora;
  });
  if (temAlertaSemTransito) {
    return revisao(
      "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
      "Ha julgamento com termo de irregularidade sem data de transito localizada; nao e possivel afirmar a negativa no periodo do corte."
    );
  }

  // Rastreabilidade: julgamentos anteriores ao corte NAO bloqueiam a negativa,
  // mas ficam registrados — fora do corte != inexistente.
  if (julgamentosTransitoForaDoCorte.length > 0) {
    motivos.push(
      `${julgamentosTransitoForaDoCorte.length} julgamento(s) com transito ANTERIOR ao corte de ${CERTIDAO_CUTOFF_DATE_BR} (FORA_DO_CORTE_TEMPORAL): localizados e rastreaveis, porem fora do periodo analisado.`
    );
  }

  motivos.push(
    `Nenhum registro compativel com conta julgada irregular transitada em julgado desde o corte de ${CERTIDAO_CUTOFF_DATE_BR}.`
  );
  return {
    classe: "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS",
    podeGerarPrevia: true,
    requerValidacaoManual: false,
    motivos,
    evidenciasAgregadas
  };
}

function tituloPorClasse(classe: PjCertidaoClasse): string {
  switch (classe) {
    case "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA":
      return "Resultado preliminar: nao ha processo autuado";
    case "PJ_CONSTA_PROCESSO_INTERESSADA":
      return "Atencao: constam processos em que a requerente figura como interessada";
    case "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS":
      return "Resultado preliminar: nao constam contas julgadas irregulares nos ultimos oito anos";
    case "PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS":
      return "Atencao: registro compativel com conta julgada irregular na janela de oito anos";
    case "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES":
      return "Nao foi possivel concluir automaticamente";
    case "PJ_CADASTRO_NAO_LOCALIZADO":
      return "Cadastro nao localizado na base analisada";
    case "PJ_CNPJ_INVALIDO":
      return "CNPJ invalido";
    case "PJ_PARAMETRO_BUSCA_INVALIDO":
      return "Parametros de busca insuficientes";
  }
}

function mensagemPorClasse(classe: PjCertidaoClasse): string {
  switch (classe) {
    case "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA":
      return "Nao foi localizado processo autuado neste Tribunal tendo como interessada a requerente. Foi gerada uma previa de certidao para validacao humana.";
    case "PJ_CONSTA_PROCESSO_INTERESSADA":
      return "Atencao! Nao foi possivel a emissao automatica desta certidao para o CNPJ informado, tendo em vista que foram localizados processos neste Tribunal em que a requerente consta como interessada. Solicitar analise manual ou verificar a modalidade de contas julgadas irregulares nos ultimos oito anos.";
    case "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS":
      return "Nao foi localizado registro compativel com contas julgadas irregulares em processos transitados em julgado nos ultimos oito anos. Foi gerada uma previa de certidao para validacao humana.";
    case "PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS":
      return "Atencao! Nao foi possivel a emissao automatica desta certidao para o CNPJ informado, tendo em vista a existencia de registro compativel com conta julgada irregular em processo transitado em julgado nos ultimos oito anos. Encaminhar para analise manual.";
    case "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES":
      return "Nao foi possivel concluir automaticamente. Existem dados insuficientes, incompletos ou ambiguos que exigem validacao manual.";
    case "PJ_CADASTRO_NAO_LOCALIZADO":
      return "Os dados informados nao foram localizados no cadastro de pessoas da base analisada. Encaminhar para analise manual antes de qualquer conclusao.";
    case "PJ_CNPJ_INVALIDO":
      return "O CNPJ informado nao e valido. Confira os 14 digitos e tente novamente.";
    case "PJ_PARAMETRO_BUSCA_INVALIDO":
      return `Informe um CNPJ valido e/ou um nome/razao social com pelo menos ${NOME_BUSCA_MIN_CARACTERES} caracteres para realizar a consulta.`;
  }
}

function textoCertidao(classe: PjCertidaoClasse, razaoSocial: string, cnpjFormatado: string | null): string | null {
  const requerente = razaoSocial.trim() || "a requerente";
  const identificacao = cnpjFormatado ? `${requerente}, inscrita no CNPJ ${cnpjFormatado},` : `${requerente},`;
  if (classe === "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA") {
    return (
      `CERTIFICO, a pedido de ${identificacao} que nao ha processo autuado ` +
      `neste Tribunal, ate a data da solicitacao, tendo como interessada a requerente. ` +
      `${AVISO_MVP}`
    );
  }
  if (classe === "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS") {
    return (
      `CERTIFICO, a pedido de ${identificacao} que, ate a data da solicitacao, ` +
      `nao constam processos que atendam as condicoes solicitadas, consistentes em contas julgadas irregulares em ` +
      `processos transitados em julgado nos ultimos oito anos, no ambito deste Tribunal. ` +
      `${AVISO_MVP}`
    );
  }
  return null;
}

export type PjCertidaoConsultaInput = {
  cnpj?: string;
  nome?: string;
  razaoSocial?: string;
  modalidade: PjCertidaoModalidade;
  opcoesBusca?: PessoaJuridicaSearchOptions;
};

const EVIDENCIAS_VAZIAS: PjCertidaoEvidenciasAgregadas = {
  totalCodPessoa: 0,
  totalCadastrosSemCnpj: 0,
  totalProcessos: 0,
  totalJulgamentos: 0,
  totalProcessosComTransitoDesdeCorte: 0,
  totalIrregularesComTransitoDesdeCorte: 0,
  totalJulgamentosTransitoForaDoCorte: 0
};

/**
 * Traduz a visao canonica da camada saneada para a resposta publica de
 * certidao. Mesmas classes/textos do fluxo direto; acrescenta origem, run e
 * aviso de validacao da camada.
 */
function montarRespostaDaCamadaSaneada(
  base: Omit<PjCertidaoResponse, "success" | "classe" | "tituloResultado" | "mensagemUsuario" | "textoCertidaoPreliminar" | "podeGerarPrevia" | "requerValidacaoManual" | "evidenciasAgregadas" | "avisos">,
  modalidade: PjCertidaoModalidade,
  razaoSocial: string,
  cnpj: string,
  saneada: CanonicaLookup
): PjCertidaoResponse {
  let classe: PjCertidaoClasse;
  if (modalidade === "NAO_HA_PROCESSO_AUTUADO") {
    classe =
      saneada.classeCertidao1 === "CANDIDATO_AUTOMACAO_CERTIDAO_1"
        ? "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA"
        : saneada.classeCertidao1 === "CONSTA_PROCESSO"
          ? "PJ_CONSTA_PROCESSO_INTERESSADA"
          : "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES";
  } else {
    classe =
      saneada.classeCertidao2 === "SEM_IRREGULAR_TRANSITO_8_ANOS"
        ? "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS"
        : saneada.classeCertidao2 === "IRREGULAR_TRANSITO_8_ANOS"
          ? "PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS"
          : "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES";
  }
  const podeGerarPrevia =
    classe === "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA" || classe === "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS";
  const avisos = [
    AVISO_MVP,
    "Camada de saneamento em validacao. Nao usar como certidao oficial.",
    `Resposta obtida da camada saneada (run ${saneada.runId.slice(0, 8)}, regra ${saneada.ruleVersion}, gerada em ${saneada.createdAt}). Agregados detalhados disponiveis na consulta direta.`,
    "A camada saneada nao detalha a origem de cada match (busca ampliada); para explicabilidade por processo, repita a consulta com a camada desligada."
  ];
  if (saneada.ruleVersion < "2026.07.14-san-2") {
    avisos.push(
      `ATENCAO: este run da camada saneada foi gerado com regra anterior ao corte temporal fixo de ${CERTIDAO_CUTOFF_DATE_BR} (janela movel de 8 anos); re-executar o saneamento antes de confiar no criterio temporal.`
    );
  }
  if (env.APP_ENV !== "production") {
    avisos.push("Instancia de desenvolvimento/homologacao do MVP.");
  }
  return {
    ...base,
    origemConsulta: "saneamento",
    saneamentoRunId: saneada.runId,
    saneamentoVersao: saneada.ruleVersion,
    success: true,
    classe,
    tituloResultado: tituloPorClasse(classe),
    mensagemUsuario: mensagemPorClasse(classe),
    textoCertidaoPreliminar: podeGerarPrevia ? textoCertidao(classe, razaoSocial, formatCnpj(cnpj)) : null,
    podeGerarPrevia,
    requerValidacaoManual: !podeGerarPrevia || saneada.requerRevisaoManual,
    evidenciasAgregadas: {
      totalCodPessoa: saneada.totalCodPessoa,
      totalCadastrosSemCnpj: 0,
      totalProcessos: saneada.totalProcessos,
      totalJulgamentos: saneada.totalJulgamentos,
      totalProcessosComTransitoDesdeCorte: 0,
      totalIrregularesComTransitoDesdeCorte: saneada.totalIrregular8Anos,
      totalJulgamentosTransitoForaDoCorte: 0
    },
    avisos
  };
}

/**
 * Orquestra a consulta publica: valida as chaves de busca (CNPJ e/ou nome),
 * agrega dados (demo ou SQL Server somente leitura), classifica e monta a
 * resposta. Nunca persiste razao social/nome nem CNPJ em claro; a auditoria e
 * responsabilidade da rota (hash + mascara do CNPJ; nome jamais e logado).
 */
export async function consultarCertidaoPj(input: PjCertidaoConsultaInput): Promise<PjCertidaoResponse> {
  const codigoConsulta = crypto.randomUUID();
  const dataHora = new Date().toISOString();
  const ambiente: "mock" | "real" = shouldUseDemoMode() ? "mock" : "real";
  const cnpj = normalizeCnpj(input.cnpj ?? "");
  const nomeBusca = normalizeNomeBusca(input.nome ?? "");
  const razaoSocial = (input.razaoSocial ?? input.nome ?? "").slice(0, 200);

  const usaCnpj = cnpj.length > 0;
  const usaNome = nomeBusca.length > 0;
  const criterioBusca: PjCertidaoCriterioBusca | null =
    usaCnpj && usaNome ? "CNPJ_NOME" : usaCnpj ? "CNPJ" : usaNome ? "NOME" : null;

  const base = {
    codigoConsulta,
    dataHora,
    ambiente,
    modalidade: input.modalidade,
    criterioBusca,
    cnpjMascarado: usaCnpj ? maskCnpj(cnpj) : null,
    nomeBuscado: usaNome ? nomeBusca : null,
    versaoRegra: PJ_CERTIDAO_RULE_VERSION,
    origemConsulta: (ambiente === "mock" ? "mock" : "direta") as "saneamento" | "direta" | "mock",
    saneamentoRunId: null as string | null,
    saneamentoVersao: null as string | null,
    buscaAmpliada: null as PjBuscaAmpliada | null,
    // Auditoria da regra temporal (corte fixo): presente em toda analise valida.
    regraTemporal: montarRegraTemporal() as RegraTemporalAplicada | null
  };

  const respostaInvalida = (classe: PjCertidaoClasse): PjCertidaoResponse => ({
    ...base,
    regraTemporal: null,
    success: false,
    classe,
    tituloResultado: tituloPorClasse(classe),
    mensagemUsuario: mensagemPorClasse(classe),
    textoCertidaoPreliminar: null,
    podeGerarPrevia: false,
    requerValidacaoManual: false,
    evidenciasAgregadas: EVIDENCIAS_VAZIAS,
    avisos: [AVISO_MVP],
    versaoRegra: PJ_CERTIDAO_RULE_VERSION
  });

  if (!criterioBusca || (usaNome && nomeBusca.length < NOME_BUSCA_MIN_CARACTERES)) {
    return respostaInvalida("PJ_PARAMETRO_BUSCA_INVALIDO");
  }
  if (usaCnpj && !isValidCnpj(cnpj)) {
    return respostaInvalida("PJ_CNPJ_INVALIDO");
  }

  // Camada saneada (feature flag): responde primeiro pela visao consolidada
  // do ultimo run concluido; sem hit, cai para a consulta direta e registra
  // o fallback. Buscas que incluem NOME sempre vao direto (a camada e
  // indexada por hash de CNPJ).
  let avisoFallbackSaneamento: string | null = null;
  if (env.ENABLE_SANEAMENTO_LAYER && usaCnpj) {
    const saneada = await consultarCamadaSaneada(hashCnpj(cnpj, env.AUDIT_HASH_SALT));
    if (saneada && !usaNome) {
      return montarRespostaDaCamadaSaneada(base, input.modalidade, razaoSocial, cnpj, saneada);
    }
    if (!saneada) {
      avisoFallbackSaneamento =
        "Camada saneada nao continha este CNPJ; a consulta foi respondida pela base direta (fallback registrado).";
      logger.info("Saneamento fallback: CNPJ (hash) ausente da camada saneada; consulta direta executada.");
    }
  }

  // Busca ampliada em camadas: CNPJ -> consolidacao de pessoas -> nome
  // normalizado -> abreviacoes controladas, com explicabilidade por processo.
  const { aggregate, busca } = await executarBuscaAmpliadaPj({
    cnpj: usaCnpj ? cnpj : null,
    nome: usaNome ? nomeBusca : null,
    opcoesBusca: input.opcoesBusca
  });
  const totalCadastrosSemCnpj = aggregate.cadastro.filter((item) => !item.cnpj).length;
  const result = classifyPessoaJuridicaCertidao({
    modalidade: input.modalidade,
    criterio: criterioBusca,
    cadastroEncontrado: aggregate.cadastro.length > 0,
    totalCodPessoa: aggregate.decisionFacts.totalCodPessoa || aggregate.cadastro.length,
    totalCadastrosSemCnpj,
    totalProcessos: aggregate.decisionFacts.totalProcessos,
    totalProcessosSemJulgamento: aggregate.decisionFacts.totalProcessosSemJulgamento,
    dadosTruncados: Boolean(aggregate.truncamentos && Object.values(aggregate.truncamentos).some(Boolean)),
    coberturaBuscaIncompleta: !busca.coberturaCompleta,
    julgamentos: aggregate.judgments
  });

  const avisos: string[] = [AVISO_MVP];
  if (input.modalidade === "IRREGULAR_TRANSITO_8_ANOS") {
    avisos.push(
      `Criterio temporal aplicado: CORTE FIXO em ${CERTIDAO_CUTOFF_DATE_BR} (inclusive), sobre a data de fim do transito em julgado — regra operacional definida com o DBA; NAO e janela movel de 8 anos. O texto institucional da minuta ainda referencia "ultimos oito anos" (alinhamento pendente com a Coordenadoria Processual).`
    );
    if (result.evidenciasAgregadas.totalJulgamentosTransitoForaDoCorte > 0) {
      avisos.push(
        `${result.evidenciasAgregadas.totalJulgamentosTransitoForaDoCorte} julgamento(s) com transito anterior a ${CERTIDAO_CUTOFF_DATE_BR}: fora do corte temporal, porem localizados e rastreaveis (nao significam ausencia de processo).`
      );
    }
  }
  if (ambiente === "mock") {
    avisos.push("Ambiente de demonstracao: os dados exibidos sao ficticios.");
  }
  if (usaNome) {
    avisos.push(AVISO_BUSCA_NOME);
  }
  if (criterioBusca === "NOME") {
    avisos.push("Consulta realizada somente por nome, sem CNPJ; recomenda-se repetir a consulta informando o CNPJ.");
  }
  if (criterioBusca === "CNPJ") {
    avisos.push(
      "Cadastros antigos podem nao ter o CNPJ preenchido; recomenda-se repetir a consulta incluindo o nome/razao social."
    );
  }
  if (result.evidenciasAgregadas.totalCodPessoa > 1) {
    avisos.push(
      `Busca associada a ${result.evidenciasAgregadas.totalCodPessoa} registros cadastrais (cod_pessoa); a consulta consolidou todos.`
    );
  }
  if (totalCadastrosSemCnpj > 0) {
    avisos.push(
      `${totalCadastrosSemCnpj} cadastro(s) localizado(s) por nome sem CNPJ preenchido; conferir se pertencem a requerente.`
    );
  }
  if (aggregate.truncamentos && Object.values(aggregate.truncamentos).some(Boolean)) {
    avisos.push("Um limite tecnico foi atingido; a cobertura e incompleta e a previa foi bloqueada.");
  }
  if (avisoFallbackSaneamento) {
    avisos.push(avisoFallbackSaneamento);
  }
  // Avisos de explicabilidade da busca ampliada (abreviacoes, consolidacao,
  // indisponibilidade da tabela oficial, diferenca busca simples x ampliada).
  avisos.push(...busca.avisos);
  if (env.APP_ENV !== "production") {
    avisos.push("Instancia de desenvolvimento/homologacao do MVP.");
  }

  const podeGerarPrevia = result.podeGerarPrevia && !busca.requerRevisaoManual;
  const bloqueadaPelaBusca = result.podeGerarPrevia && busca.requerRevisaoManual;
  return {
    ...base,
    success: true,
    classe: result.classe,
    tituloResultado: bloqueadaPelaBusca ? "Nao foi possivel concluir automaticamente" : tituloPorClasse(result.classe),
    mensagemUsuario: bloqueadaPelaBusca
      ? "A busca encontrou risco de cobertura, ambiguidade ou camada heuristica. Nenhuma previa foi disponibilizada; encaminhe para validacao manual."
      : mensagemPorClasse(result.classe),
    textoCertidaoPreliminar: podeGerarPrevia
      ? textoCertidao(result.classe, razaoSocial, usaCnpj ? formatCnpj(cnpj) : null)
      : null,
    podeGerarPrevia,
    requerValidacaoManual: result.requerValidacaoManual || busca.requerRevisaoManual,
    evidenciasAgregadas: result.evidenciasAgregadas,
    avisos: [...avisos, ...result.motivos],
    versaoRegra: PJ_CERTIDAO_RULE_VERSION,
    buscaAmpliada: busca
  };
}
