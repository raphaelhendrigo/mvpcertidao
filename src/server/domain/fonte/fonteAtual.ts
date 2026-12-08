/**
 * A FONTE CONFIGURADA nesta instalação.
 *
 * Traduz o ambiente para o contrato de `contratoFonte.ts`, sem inventar nada:
 * um valor ausente ou irreconhecível vira `DESCONHECIDO`/`null`, jamais um
 * padrão otimista. É o ponto em que a configuração encontra a política.
 */

import { env } from "../../config/env";
import {
  avaliarAtualidade,
  MECANISMOS_DISPONIBILIZACAO,
  QUALIDADES_ATUALIDADE,
  resolverModoFonte,
  type AvaliacaoAtualidade,
  type IdentidadeFonte,
  type MecanismoDisponibilizacao,
  type ModoFonte,
  type QualidadeAtualidade,
  type ResolucaoModo
} from "./contratoFonte";

function normalizarMecanismo(bruto: string): MecanismoDisponibilizacao {
  const valor = (bruto ?? "").trim().toUpperCase();
  return (MECANISMOS_DISPONIBILIZACAO as readonly string[]).includes(valor)
    ? (valor as MecanismoDisponibilizacao)
    : "DESCONHECIDO";
}

function normalizarQualidade(bruto: string): QualidadeAtualidade {
  const valor = (bruto ?? "").trim().toUpperCase();
  return (QUALIDADES_ATUALIDADE as readonly string[]).includes(valor)
    ? (valor as QualidadeAtualidade)
    : "DESCONHECIDA";
}

/** Resolução do modo configurado. Recusa `production_readonly` não autorizado. */
export function resolverModoConfigurado(): ResolucaoModo {
  return resolverModoFonte({
    modoBruto: env.FONTE_MODO,
    producaoAutorizada: env.FONTE_PRODUCAO_AUTORIZADA,
    producaoSomenteLeituraConfirmada: env.FONTE_PRODUCAO_SOMENTE_LEITURA_CONFIRMADA,
    pilotoRealHabilitado: env.PILOTO_REAL_HABILITADO
  });
}

/**
 * Identidade da fonte configurada.
 *
 * `databaseVerificado` fica `null` aqui de propósito: a §7 exige o banco
 * verificado **após conectar**, e este módulo não conecta. Quem conecta
 * preenche.
 */
export function identidadeFonteConfigurada(modo: ModoFonte): IdentidadeFonte {
  const declarado = (env.FONTE_ATUALIZADA_EM ?? "").trim();
  return {
    modo,
    ambiente: env.FONTE_AMBIENTE,
    databaseVerificado: null,
    esquemaVersao: null,
    mecanismo: normalizarMecanismo(env.FONTE_MECANISMO),
    atualizadaEm: declarado === "" ? null : declarado,
    qualidadeAtualidade: normalizarQualidade(env.FONTE_QUALIDADE_ATUALIDADE),
    leituraInicio: null,
    leituraFim: null,
    limitacoesCobertura: limitacoesConhecidas()
  };
}

/**
 * Limitações de cobertura já registradas no repositório.
 *
 * Ficam aqui, e não num comentário, porque a §11.1 manda mostrar ao revisor o
 * que a pesquisa NÃO alcança. Um revisor que não sabe da lacuna conclui
 * "não consta" quando o correto seria "não coberto".
 */
export function limitacoesConhecidas(): string[] {
  return [
    "Busca em documentos ('Texto no Arquivo') depende de definicao e acesso: a cobertura documental NAO e completa.",
    "A replica nao possui SLA de atualizacao declarado (docs/HANDOFF_AGENTES.md)."
  ];
}

/** Avaliação de atualidade da fonte configurada, agora. */
export function avaliarFonteAgora(modo: ModoFonte, agora: Date = new Date()): AvaliacaoAtualidade {
  return avaliarAtualidade(identidadeFonteConfigurada(modo), agora, env.FONTE_TOLERANCIA_HORAS);
}

/**
 * A fonte sustenta publicar uma decisão na camada curada?
 *
 * Usada por `curadoriaService.avaliarPublicacao`. Enquanto o mecanismo e a
 * atualidade não forem confirmados com o DBA, isto devolve `false` — e essa é a
 * resposta correta, não uma limitação a contornar.
 */
export function fonteSustentaPublicacao(agora: Date = new Date()): { sustenta: boolean; motivo: string } {
  const resolucao = resolverModoConfigurado();
  if (!resolucao.permitido) {
    return { sustenta: false, motivo: resolucao.mensagem };
  }
  const avaliacao = avaliarFonteAgora(resolucao.modo, agora);
  return { sustenta: avaliacao.sustentaConclusaoNegativa, motivo: avaliacao.explicacao };
}
