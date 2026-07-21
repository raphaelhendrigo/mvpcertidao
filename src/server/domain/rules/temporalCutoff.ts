import { env } from "../../config/env";

/**
 * REGRA TEMPORAL da certidao de Pessoa Juridica — DUAS datas com papeis
 * distintos (DECISAO REGISTRADA do autor em 2026-07-15, encerrando o
 * conflito P0 documentado em docs/REGRAS_NEGOCIO.md §2):
 *
 * 1) JANELA MOVEL DE 8 ANOS (criterio da certidao, modalidade 2):
 *    - o texto institucional pede "contas julgadas irregulares em processos
 *      transitados em julgado nos ULTIMOS OITO ANOS";
 *    - "ultimos oito anos" = janela MOVEL: inicio = (data da consulta - 8
 *      anos), fim = data da consulta. A janela SE DESLOCA com a data atual.
 *
 * 2) CORTE DE MIGRACAO — FIXO em 2018-08-19 (19/08/2018), INCLUSIVE:
 *    - data da carga de migracao dos sistemas legados para o eTCM (regra
 *      operacional definida com o DBA; evidencia tecnica formal = pergunta
 *      Q1 do dossie ao DBA);
 *    - NAO e criterio de certidao: e limite de COMPLETUDE dos dados. Antes do
 *      corte, ausencia de registro NAO prova ausencia de fato (ausencia de
 *      evidencia != evidencia de ausencia).
 *
 * TRECHO DESCOBERTO (janela precede o corte): enquanto (agora - 8 anos) <
 * 2018-08-19 — o que ocorre ate 2026-08-19 —, o comeco da janela nao e
 * coberto pela base migrada. Comportamento definido:
 *    - EVIDENCIA POSITIVA encontrada no trecho CONTA normalmente (registro
 *      com transito dentro da janela movel bloqueia a negativa, mesmo
 *      anterior ao corte de migracao — presenca de evidencia vale sempre);
 *    - a NEGATIVA continua sendo emitida como previa, porem com REVISAO
 *      MANUAL OBRIGATORIA do trecho descoberto nos sistemas de origem
 *      (ausencia de registro nesse trecho nao e afirmavel automaticamente).
 *
 * Julgamento com transito anterior ao inicio da janela NAO desaparece: e
 * classificado como FORA_DA_JANELA (ou ANTES_DA_MIGRACAO) e permanece
 * rastreavel.
 *
 * Fonte unica: o corte de migracao vem de CERTIDAO_CNPJ_CUTOFF_DATE (default
 * 2018-08-19). Nao espalhar literais de data por services/queries/UI.
 */

export const TEMPORAL_RULE_VERSION = "2026.07.15-corte-3";

/** Duracao da janela movel, em anos (texto institucional: "ultimos oito anos"). */
export const JANELA_MOVEL_ANOS = 8;

/** Corte de migracao dos sistemas legados, em formato ISO (YYYY-MM-DD). */
export const CORTE_MIGRACAO_DATE_ISO = env.CERTIDAO_CNPJ_CUTOFF_DATE;

/** Corte de migracao para exibicao (DD/MM/YYYY). */
export const CORTE_MIGRACAO_DATE_BR = CORTE_MIGRACAO_DATE_ISO.split("-").reverse().join("/");

/** Campo temporal avaliado (trilha atual de julgamentos). */
export const CAMPO_TEMPORAL_DO_CORTE = "etce.Resultado_Sessao_Item_Julgamento.data_fim_transito_julgado";

/** Timestamp UTC do inicio do dia do corte de migracao (comparacao inclusiva). */
const MIGRACAO_EPOCH = Date.parse(`${CORTE_MIGRACAO_DATE_ISO}T00:00:00`);

/** Inicio da janela movel: data da consulta menos JANELA_MOVEL_ANOS anos. */
export function inicioJanelaMovel(agora: Date): Date {
  const inicio = new Date(agora.getTime());
  inicio.setFullYear(inicio.getFullYear() - JANELA_MOVEL_ANOS);
  return inicio;
}

/** true quando a janela movel inteira e coberta pela base migrada (inicio >= corte). */
export function janelaCobertaPelaBaseMigrada(agora: Date): boolean {
  return inicioJanelaMovel(agora).getTime() >= MIGRACAO_EPOCH;
}

/**
 * Inicio EFETIVO do periodo automatizavel: nunca anterior ao corte de
 * migracao (parametro @corte das queries SQL).
 */
export function inicioEfetivoJanela(agora: Date): Date {
  const inicio = inicioJanelaMovel(agora);
  return inicio.getTime() >= MIGRACAO_EPOCH ? inicio : new Date(MIGRACAO_EPOCH);
}

export type AvaliacaoTemporal =
  | "DENTRO_DA_JANELA"
  | "FORA_DA_JANELA"
  | "ANTES_DA_MIGRACAO"
  | "TRANSITO_FUTURO"
  | "SEM_DATA"
  | "DATA_INVALIDA";

/**
 * Avalia um valor temporal contra a janela movel e o corte de migracao.
 * Datas ausentes/invalidas/futuras NAO sao tratadas como "dentro" nem como
 * "fora": viram categorias proprias, que os chamadores devem encaminhar para
 * revisao manual quando relevante.
 *
 * ORDEM IMPORTA: a janela movel e verificada ANTES do corte de migracao —
 * um registro encontrado com transito dentro da janela CONTA como dentro
 * mesmo se anterior ao corte (trecho descoberto): presenca de evidencia
 * vale sempre; o corte so limita AFIRMACOES de ausencia.
 */
export function avaliarJanelaMovel(dataIso: string | null | undefined, agora: Date): AvaliacaoTemporal {
  if (!dataIso) return "SEM_DATA";
  const epoch = Date.parse(dataIso);
  if (Number.isNaN(epoch)) return "DATA_INVALIDA";
  if (epoch > agora.getTime()) return "TRANSITO_FUTURO";
  if (epoch >= inicioJanelaMovel(agora).getTime()) return "DENTRO_DA_JANELA";
  if (epoch < MIGRACAO_EPOCH) return "ANTES_DA_MIGRACAO";
  return "FORA_DA_JANELA";
}

/**
 * true somente quando ha data valida, nao-futura, dentro da janela movel de
 * 8 anos contada a partir de `agora` (transito consumado dentro do periodo).
 */
export function dentroDaJanelaMovel(dataIso: string | null | undefined, agora: Date): boolean {
  return avaliarJanelaMovel(dataIso, agora) === "DENTRO_DA_JANELA";
}

function formatBr(data: Date): string {
  const dd = String(data.getDate()).padStart(2, "0");
  const mm = String(data.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${data.getFullYear()}`;
}

function formatIso(data: Date): string {
  const mm = String(data.getMonth() + 1).padStart(2, "0");
  const dd = String(data.getDate()).padStart(2, "0");
  return `${data.getFullYear()}-${mm}-${dd}`;
}

/** Inicio da janela movel em DD/MM/YYYY (para mensagens ao usuario). */
export function inicioJanelaMovelBr(agora: Date): string {
  return formatBr(inicioJanelaMovel(agora));
}

/** Bloco de auditoria da regra temporal, anexado a cada analise. */
export type RegraTemporalAplicada = {
  tipo: "JANELA_MOVEL_8_ANOS_COM_CORTE_MIGRACAO";
  janelaAnos: number;
  /** Inicio da janela movel calculado na data da consulta (ISO). */
  inicioJanela: string;
  inicioJanelaExibicao: string;
  /** Corte FIXO de migracao dos legados (limite de completude da base). */
  corteMigracao: string;
  corteMigracaoExibicao: string;
  /** false => parte da janela precede a base migrada; negativa exige revisao. */
  janelaCobertaPelaBaseMigrada: boolean;
  campoTemporalAvaliado: string;
  comparacao: string;
  origem: string;
  ruleVersion: string;
};

export function montarRegraTemporal(agora: Date = new Date()): RegraTemporalAplicada {
  const inicio = inicioJanelaMovel(agora);
  return {
    tipo: "JANELA_MOVEL_8_ANOS_COM_CORTE_MIGRACAO",
    janelaAnos: JANELA_MOVEL_ANOS,
    inicioJanela: formatIso(inicio),
    inicioJanelaExibicao: formatBr(inicio),
    corteMigracao: CORTE_MIGRACAO_DATE_ISO,
    corteMigracaoExibicao: CORTE_MIGRACAO_DATE_BR,
    janelaCobertaPelaBaseMigrada: janelaCobertaPelaBaseMigrada(agora),
    campoTemporalAvaliado: CAMPO_TEMPORAL_DO_CORTE,
    comparacao:
      "data_fim_transito_julgado >= (data da consulta - 8 anos) e <= data da consulta; base migrada completa somente a partir do corte de migracao (inclusive); evidencia positiva anterior ao corte, porem dentro da janela, CONTA",
    origem:
      "DECISAO do autor (2026-07-15): janela movel de 8 anos (texto institucional/MROSC) + corte de migracao dos legados 19/08/2018 (regra operacional definida com o DBA); fundamento normativo pendente de formalizacao",
    ruleVersion: TEMPORAL_RULE_VERSION
  };
}
