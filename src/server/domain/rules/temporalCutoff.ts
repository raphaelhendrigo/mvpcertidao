import { env } from "../../config/env";

/**
 * CORTE TEMPORAL FIXO da certidao de Pessoa Juridica.
 *
 * REGRA_OPERACIONAL_MVP (origem: definicao realizada com o DBA para esta fase
 * do MVP, 2026-07). NAO ha fundamento normativo inventado aqui; o alinhamento
 * institucional do texto/fundamento e pendencia registrada em
 * docs/pendencias-regra-negocio.md.
 *
 * Semantica:
 * - data de corte: 2018-08-19 (19/08/2018), INCLUSIVE;
 *   - 2018-08-18 -> ANTERIOR ao corte (fora);
 *   - 2018-08-19 -> DENTRO do corte;
 *   - 2018-08-20 -> DENTRO do corte.
 * - o corte NAO depende da data atual: NUNCA calcular como "hoje - 8 anos"
 *   (ha teste garantindo a independencia da data corrente);
 * - campo temporal avaliado: data de FIM do transito em julgado
 *   (etce.Resultado_Sessao_Item_Julgamento.data_fim_transito_julgado) —
 *   evidencia em docs/analise-fontes-certidoes.md;
 * - processo/julgamento anterior ao corte NAO desaparece: e classificado como
 *   FORA_DO_CORTE_TEMPORAL e permanece rastreavel (ausencia de evidencia no
 *   periodo != evidencia de ausencia).
 *
 * Fonte unica: a data vem de CERTIDAO_CNPJ_CUTOFF_DATE (default 2018-08-19).
 * Nao espalhar o literal '2018-08-19' por services/queries/UI.
 */

export const TEMPORAL_RULE_VERSION = "2026.07.14-corte-1";

/** Data de corte em formato ISO (YYYY-MM-DD). */
export const CERTIDAO_CUTOFF_DATE_ISO = env.CERTIDAO_CNPJ_CUTOFF_DATE;

/** Data de corte para exibicao (DD/MM/YYYY). */
export const CERTIDAO_CUTOFF_DATE_BR = CERTIDAO_CUTOFF_DATE_ISO.split("-").reverse().join("/");

/** Campo temporal comparado com o corte (trilha atual de julgamentos). */
export const CAMPO_TEMPORAL_DO_CORTE = "etce.Resultado_Sessao_Item_Julgamento.data_fim_transito_julgado";

export type AvaliacaoCorte = "DENTRO_DO_CORTE" | "FORA_DO_CORTE" | "SEM_DATA" | "DATA_INVALIDA";

/** Timestamp UTC do inicio do dia de corte (comparacao inclusiva). */
const CUTOFF_EPOCH = Date.parse(`${CERTIDAO_CUTOFF_DATE_ISO}T00:00:00`);

/**
 * Avalia um valor temporal contra o corte fixo. Datas ausentes/invalidas NAO
 * sao tratadas como "dentro" nem como "fora": viram categorias proprias, que
 * os chamadores devem encaminhar para revisao manual quando relevante.
 */
export function avaliarCorteFixo(dataIso: string | null | undefined): AvaliacaoCorte {
  if (!dataIso) return "SEM_DATA";
  const epoch = Date.parse(dataIso);
  if (Number.isNaN(epoch)) return "DATA_INVALIDA";
  return epoch >= CUTOFF_EPOCH ? "DENTRO_DO_CORTE" : "FORA_DO_CORTE";
}

/** true somente quando ha data valida e ela e >= 2018-08-19 (inclusive). */
export function dentroDoCorteFixo(dataIso: string | null | undefined): boolean {
  return avaliarCorteFixo(dataIso) === "DENTRO_DO_CORTE";
}

/** Bloco de auditoria da regra temporal, anexado a cada analise. */
export type RegraTemporalAplicada = {
  tipo: "CORTE_FIXO";
  cutoffDate: string;
  cutoffDateExibicao: string;
  campoTemporalAvaliado: string;
  comparacao: "data_fim_transito_julgado >= cutoffDate (inclusive)";
  origem: "REGRA_OPERACIONAL_MVP definida com o DBA (2026-07); fundamento institucional pendente de formalizacao";
  ruleVersion: string;
};

export function montarRegraTemporal(): RegraTemporalAplicada {
  return {
    tipo: "CORTE_FIXO",
    cutoffDate: CERTIDAO_CUTOFF_DATE_ISO,
    cutoffDateExibicao: CERTIDAO_CUTOFF_DATE_BR,
    campoTemporalAvaliado: CAMPO_TEMPORAL_DO_CORTE,
    comparacao: "data_fim_transito_julgado >= cutoffDate (inclusive)",
    origem: "REGRA_OPERACIONAL_MVP definida com o DBA (2026-07); fundamento institucional pendente de formalizacao",
    ruleVersion: TEMPORAL_RULE_VERSION
  };
}
