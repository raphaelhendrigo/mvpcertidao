/**
 * CLASSIFICACAO TEXTUAL de julgamentos (Fase 10).
 *
 * ## O que esta classificacao NAO e
 *
 * Nao e decisao juridica. Nao substitui leitura do acordao. Nao autoriza emissao
 * de certidao. E um ROTULO DE TRIAGEM derivado de texto livre — `resumo_julgamento`
 * e `observacao` — cuja qualidade o proprio projeto ja documentou como baixa.
 *
 * Duas consequencias praticas, embutidas no tipo de retorno:
 *
 *  1. toda classificacao carrega regra, versao, evidencia e confianca, para que o
 *     analista possa discordar olhando o mesmo material;
 *  2. `homologacao` e sempre PENDENTE. Enquanto a Coordenadoria Processual nao
 *     homologar o vocabulario, nenhuma categoria daqui pode virar conclusao.
 *
 * ## Por que o transito entra na categoria
 *
 * "Irregular" sem transito em julgado e situacao processual em curso; com
 * transito, e definitiva. Separar os dois casos evita o erro mais caro possivel:
 * tratar decisao recorrivel como definitiva. A ausencia de transito NUNCA vira
 * "favoravel" — vira `ALERTA_SEM_TRANSITO`, que continua sendo alerta.
 *
 * ## O que a ausencia de julgamento significa
 *
 * Nada sobre regularidade. Processo autuado e ainda nao julgado nao e processo
 * favoravel. Por isso nao existe categoria "REGULAR" neste modulo.
 */

import {
  JULGAMENTO_DICT_VERSION,
  alertaForteTermos,
  ambiguoTermos,
  favoravelTermos,
  matchesAnyTermo,
  normalizeJulgamentoText
} from "../../../rules/julgamentoDicionario";

/** Versao da REGRA de composicao (texto + transito). */
export const VERSAO_CLASSIFICACAO_JULGAMENTO = "julgamento-textual-1.0.0";

/**
 * Versao efetiva: composicao + vocabulario. Se qualquer um dos dois mudar, o
 * rotulo impresso na planilha muda junto, e uma planilha antiga nunca e
 * confundida com uma nova.
 */
export const VERSAO_EFETIVA_CLASSIFICACAO = `${VERSAO_CLASSIFICACAO_JULGAMENTO}+${JULGAMENTO_DICT_VERSION}`;

export type CategoriaJulgamento =
  | "ALERTA_COM_TRANSITO"
  | "ALERTA_SEM_TRANSITO"
  | "FAVORAVEL_COM_TRANSITO"
  | "FAVORAVEL_SEM_TRANSITO"
  | "AMBIGUO"
  | "SEM_CLASSIFICACAO"
  | "NAO_AVALIAVEL";

export type Confianca = "BAIXA" | "MEDIA" | "NAO_APLICAVEL";

export type ClassificacaoJulgamento = {
  categoria: CategoriaJulgamento;
  /** Regra que produziu o rotulo, citavel no relatorio e no TCC. */
  regra: string;
  versao: string;
  /** Trecho normalizado que sustentou a decisao, truncado e sem identificador. */
  evidencia: string;
  confianca: Confianca;
  /** Sempre PENDENTE nesta versao. Existe para nao deixar isso implicito. */
  homologacao: "PENDENTE DE HOMOLOGACAO INSTITUCIONAL";
};

const LIMITE_EVIDENCIA = 160;

/** Recorta a evidencia sem revelar identificador de processo embutido no texto. */
function evidenciaSegura(texto: string): string {
  const limpo = texto
    // Numeros de processo citados dentro do resumo ("TC Nº 833.08-38") sao
    // identificadores: viram marcador, nao vao para a celula de evidencia.
    .replace(/\bTC\s*N?[ºO°]?\s*[\d./-]{4,}/gi, "[PROCESSO CITADO]")
    .replace(/\b\d{2,}[./-]\d{2,}[./-]?\d*/g, "[REFERENCIA]")
    .replace(/\s+/g, " ")
    .trim();
  return limpo.length <= LIMITE_EVIDENCIA ? limpo : `${limpo.slice(0, LIMITE_EVIDENCIA - 3)}...`;
}

/**
 * Classifica um julgamento.
 *
 * @param descricao texto livre (`resumo_julgamento` ou `observacao`)
 * @param possuiTransito true quando ha `data_fim_transito_julgado`
 */
export function classificarJulgamento(
  descricao: string | null | undefined,
  possuiTransito: boolean
): ClassificacaoJulgamento {
  const base = {
    versao: VERSAO_EFETIVA_CLASSIFICACAO,
    homologacao: "PENDENTE DE HOMOLOGACAO INSTITUCIONAL" as const
  };
  const bruto = (descricao ?? "").trim();

  if (bruto === "") {
    return {
      ...base,
      categoria: "NAO_AVALIAVEL",
      regra: "texto-ausente",
      // 79 de 300 registros amostrados tinham texto: a ausencia e o caso COMUM,
      // e precisa ficar visivel em vez de virar silencio.
      evidencia: "Registro de julgamento sem resumo nem observacao textual.",
      confianca: "NAO_APLICAVEL"
    };
  }

  const normalizado = normalizeJulgamentoText(bruto);
  const evidencia = evidenciaSegura(bruto);
  const alerta = matchesAnyTermo(normalizado, alertaForteTermos);
  const favoravel = matchesAnyTermo(normalizado, favoravelTermos);
  const ambiguo = matchesAnyTermo(normalizado, ambiguoTermos);

  // PRECEDENCIA: alerta vence favoravel. Um texto que diz "irregular" e tambem
  // "aprovado" nao pode sair como favoravel — na duvida, o risco prevalece.
  if (alerta) {
    return {
      ...base,
      categoria: possuiTransito ? "ALERTA_COM_TRANSITO" : "ALERTA_SEM_TRANSITO",
      regra: favoravel
        ? "termo-de-alerta-presente (precedencia sobre termo favoravel no mesmo texto)"
        : "termo-de-alerta-presente",
      evidencia,
      confianca: "MEDIA"
    };
  }

  if (favoravel && !ambiguo) {
    return {
      ...base,
      // Favoravel SEM transito continua sem ser definitivo: a distincao e
      // preservada em vez de arredondada para o caso otimista.
      categoria: possuiTransito ? "FAVORAVEL_COM_TRANSITO" : "FAVORAVEL_SEM_TRANSITO",
      regra: "termo-favoravel-presente",
      evidencia,
      confianca: "BAIXA"
    };
  }

  if (ambiguo || favoravel) {
    return {
      ...base,
      categoria: "AMBIGUO",
      regra: ambiguo ? "termo-ambiguo-presente" : "termo-favoravel-com-ambiguidade",
      evidencia,
      confianca: "BAIXA"
    };
  }

  return {
    ...base,
    categoria: "SEM_CLASSIFICACAO",
    regra: "nenhum-termo-do-dicionario-reconhecido",
    evidencia,
    confianca: "NAO_APLICAVEL"
  };
}

/** Documentacao das categorias, exportada para o `Dicionario_Dados`. */
export const DICIONARIO_CATEGORIAS: ReadonlyArray<{
  categoria: CategoriaJulgamento;
  significado: string;
  cuidado: string;
}> = [
  {
    categoria: "ALERTA_COM_TRANSITO",
    significado: "Texto contem termo de alerta (IRREGULAR/MULTA) e ha data de fim de transito em julgado.",
    cuidado: "E o caso mais proximo de decisao definitiva desfavoravel, mas ainda assim exige leitura do acordao."
  },
  {
    categoria: "ALERTA_SEM_TRANSITO",
    significado: "Texto contem termo de alerta, sem data de fim de transito mapeada.",
    cuidado: "NAO tratar como definitivo: pode haver recurso pendente. Tambem NAO tratar como favoravel."
  },
  {
    categoria: "FAVORAVEL_COM_TRANSITO",
    significado: "Texto contem termo favoravel, sem termo de alerta, com transito mapeado.",
    cuidado: "Confianca BAIXA: o vocabulario nao foi homologado e o texto e livre."
  },
  {
    categoria: "FAVORAVEL_SEM_TRANSITO",
    significado: "Texto contem termo favoravel, sem transito mapeado.",
    cuidado: "Nao e decisao definitiva. Nunca sustenta negativa isoladamente."
  },
  {
    categoria: "AMBIGUO",
    significado: "Termos ambiguos (PRESCRICAO, DETERMINACAO, RECURSO NEGADO, OUTROS) ou sinais conflitantes.",
    cuidado: "Exige revisao humana. A ambiguidade e do dado, nao da leitura."
  },
  {
    categoria: "SEM_CLASSIFICACAO",
    significado: "Ha texto, mas nenhum termo do dicionario foi reconhecido.",
    cuidado: "Nao significa ausencia de decisao; significa vocabulario nao coberto."
  },
  {
    categoria: "NAO_AVALIAVEL",
    significado: "O registro de julgamento nao tem resumo nem observacao textual.",
    cuidado: "Caso frequente na base. NUNCA interpretar como regularidade."
  }
];
