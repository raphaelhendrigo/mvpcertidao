/**
 * Dicionario CONTROLADO e VERSIONADO de abreviacoes de nomes de pessoas
 * juridicas/interessados, motivado pelo caso Fundacao Dorina Nowill
 * (36 x 37 processos): um cadastro legado usa "P/" no lugar de "PARA"
 * ("FUNDACAO DORINA NOWILL P/ CEGOS"), e a busca LIKE pelo nome completo
 * com "PARA" nao o alcanca.
 *
 * Regras do dicionario (docs/saneamento/12_descoberta_consolidacao_pessoas_e_abreviacoes.md):
 * - cada entrada tem direcao explicita (equivalencia | expansao | contracao);
 * - todo match obtido por abreviacao gera evidencia MATCH_ABREVIACAO com
 *   confianca "media" e vai destacado para conferencia humana;
 * - a abreviacao NUNCA decide sozinha em caso ambiguo: multiplos candidatos
 *   semelhantes sao enviados para revisao manual (pjBuscaAmpliadaService).
 *
 * Os termos sao armazenados JA normalizados (caixa alta, sem acento), pois a
 * substituicao acontece sobre a forma normalizada do nome
 * (pessoaJuridicaNameNormalizer.ts).
 */

export const NAME_ABBREVIATION_DICTIONARY_VERSION = "2026.07.10-abrev-1";

export type AbbreviationDirection = "equivalencia" | "expansao" | "contracao";

export type AbbreviationEntry = {
  /** Termo por extenso, normalizado (caixa alta, sem acento). */
  extenso: string;
  /** Formas abreviadas reconhecidas, normalizadas (o "." ja e removido pela normalizacao; formas com "/" sao preservadas). */
  abreviacoes: string[];
  /** Direcao de aplicacao: equivalencia = vale nos dois sentidos. */
  direcao: AbbreviationDirection;
  /** Contexto/observacao para auditoria da regra. */
  observacao?: string;
};

export const nameAbbreviationEntries: readonly AbbreviationEntry[] = [
  {
    extenso: "PARA",
    abreviacoes: ["P/"],
    direcao: "equivalencia",
    observacao: "Caso Fundacao Dorina Nowill (36 x 37 processos): cadastro legado 'FUNDACAO DORINA NOWILL P/ CEGOS'."
  },
  { extenso: "PROFESSOR", abreviacoes: ["PROF"], direcao: "equivalencia" },
  { extenso: "PROFESSORA", abreviacoes: ["PROFA"], direcao: "equivalencia" },
  { extenso: "DOUTOR", abreviacoes: ["DR"], direcao: "equivalencia" },
  { extenso: "DOUTORA", abreviacoes: ["DRA"], direcao: "equivalencia" },
  { extenso: "COMPANHIA", abreviacoes: ["CIA"], direcao: "equivalencia" },
  { extenso: "LIMITADA", abreviacoes: ["LTDA"], direcao: "equivalencia" },
  { extenso: "SOCIEDADE", abreviacoes: ["SOC"], direcao: "equivalencia" },
  { extenso: "ASSOCIACAO", abreviacoes: ["ASSOC"], direcao: "equivalencia" },
  { extenso: "FUNDACAO", abreviacoes: ["FUND"], direcao: "equivalencia" },
  { extenso: "MUNICIPAL", abreviacoes: ["MUN"], direcao: "equivalencia" },
  { extenso: "SECRETARIA", abreviacoes: ["SEC"], direcao: "equivalencia" }
] as const;

/** Entradas aplicaveis na direcao extenso -> abreviacao. */
export function entriesForContraction(): AbbreviationEntry[] {
  return nameAbbreviationEntries.filter((entry) => entry.direcao !== "expansao");
}

/** Entradas aplicaveis na direcao abreviacao -> extenso. */
export function entriesForExpansion(): AbbreviationEntry[] {
  return nameAbbreviationEntries.filter((entry) => entry.direcao !== "contracao");
}
