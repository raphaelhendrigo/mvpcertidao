/**
 * Normalizacao de nomes de pessoas juridicas/interessados para a busca
 * ampliada de processos (caso Fundacao Dorina Nowill, 36 x 37 processos).
 *
 * Objetivos:
 * - tratar acentuacao, caixa, espacos duplicados, pontuacao e barras;
 * - reconhecer abreviacoes controladas ("PARA" <-> "P/", "LTDA" <-> "LIMITADA"...)
 *   via dicionario versionado (nameAbbreviationDictionary.ts);
 * - gerar variantes de grafia para a varredura LIKE no SQL Server (limitadas,
 *   parametrizadas e com escape — nunca SQL livre);
 * - comparar/classificar nomes com criterio explicavel (exato | normalizado |
 *   abreviacao), alimentando a evidencia de origem de cada match.
 *
 * IMPORTANTE: a normalizacao serve APENAS para busca/comparacao. O nome
 * original do cadastro nunca e alterado (a base etcm e somente leitura) e
 * nomes completos nao sao registrados em logs tecnicos.
 */

import {
  entriesForContraction,
  entriesForExpansion,
  NAME_ABBREVIATION_DICTIONARY_VERSION
} from "./nameAbbreviationDictionary";

export const PJ_NAME_NORMALIZER_VERSION = "2026.07.10-nome-2";
export { NAME_ABBREVIATION_DICTIONARY_VERSION };

/** Limite de variantes geradas por consulta (limita parametros do LIKE no SQL). */
export const MAX_NAME_VARIANTS = 16;

/** Remove acentos/diacriticos preservando o restante do texto. */
export function removeAccents(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** Colapsa espacos consecutivos e apara as bordas. */
export function normalizeSpaces(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Converte pontuacao em espaco, PRESERVANDO a barra "/" (significativa em
 * abreviacoes como "P/" e em termos societarios como "S/A", tratados antes
 * por normalizeCorporateTerms).
 */
export function normalizePunctuation(value: string): string {
  return value.replace(/[.,;:!?'"`´^~()[\]{}\-–—_ºª°§*+&#@\\|]/g, " ");
}

/**
 * Canonicaliza termos societarios com grafia instavel ANTES da remocao de
 * pontuacao: "S.A.", "S/A", "S. A." -> "SA". Nao remove informacao essencial;
 * apenas unifica a grafia para comparacao.
 */
export function normalizeCorporateTerms(value: string): string {
  return value.replace(/(^|\s)S\s*[./]\s*A\.?(?=\s|$|[.,;)])/g, "$1SA");
}

/**
 * Forma normalizada canonica do nome: caixa alta, sem acento, termos
 * societarios canonicalizados, pontuacao (exceto "/") convertida em espaco e
 * espacos colapsados. Ex.: "Fundação  Dorina Nowill Para Cegos." ->
 * "FUNDACAO DORINA NOWILL PARA CEGOS".
 */
export function normalizePessoaJuridicaName(value: string): string {
  const upper = removeAccents(value.toUpperCase());
  const corporate = normalizeCorporateTerms(upper);
  return normalizeSpaces(normalizePunctuation(corporate));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

/** Regex de token por extenso ("PARA" isolado por espacos/bordas). */
function extensoTokenRegex(extenso: string): RegExp {
  return new RegExp(`(^|\\s)${escapeRegExp(extenso)}(?=\\s|$)`, "g");
}

/**
 * Regex de token abreviado. Abreviacoes com "/" consomem espaco opcional em
 * seguida ("P/ CEGOS" e "P/CEGOS" viram o mesmo token expandido).
 */
function abreviacaoTokenRegex(abreviacao: string): RegExp {
  if (abreviacao.endsWith("/")) {
    return new RegExp(`(^|\\s)${escapeRegExp(abreviacao)}\\s*`, "g");
  }
  return new RegExp(`(^|\\s)${escapeRegExp(abreviacao)}(?=\\s|$)`, "g");
}

/**
 * Expande abreviacoes controladas para a forma por extenso sobre um nome JA
 * normalizado (normalizePessoaJuridicaName). Ex.: "FUNDACAO DORINA NOWILL
 * P/ CEGOS" -> "FUNDACAO DORINA NOWILL PARA CEGOS". Usada para gerar a forma
 * canonica de comparacao; um match que so existe apos a expansao e
 * classificado como MATCH_ABREVIACAO (confianca media, conferencia humana).
 */
export function expandCommonAbbreviations(normalizedName: string): string {
  let result = normalizedName;
  for (const entry of entriesForExpansion()) {
    for (const abreviacao of entry.abreviacoes) {
      result = result.replace(abreviacaoTokenRegex(abreviacao), `$1${entry.extenso} `);
    }
  }
  return normalizeSpaces(result);
}

/**
 * Gera variantes de grafia do nome para a varredura LIKE (parametrizada) no
 * SQL Server. Inclui a forma base normalizada e substituicoes do dicionario
 * nas duas direcoes (extenso -> abreviacao e abreviacao -> extenso), com
 * formas com e sem espaco apos "/" ("P/ CEGOS" e "P/CEGOS"). Limitado a
 * MAX_NAME_VARIANTS para nao inflar a consulta.
 */
export function generateNameVariants(nome: string): string[] {
  // A forma enviada ao SQL precisa usar a mesma normalizacao canonica usada
  // na comparacao local. Caso contrario, pontuacao como "-"/"." e grafias
  // societarias S.A./S/A impedem que o candidato seja sequer recuperado para
  // a classificacao posterior.
  const base = normalizePessoaJuridicaName(nome);
  if (!base) return [];
  const variants = new Set<string>([base]);

  const addVariant = (value: string) => {
    const cleaned = normalizeSpaces(value);
    if (cleaned && variants.size < MAX_NAME_VARIANTS) variants.add(cleaned);
  };

  for (const entry of entriesForContraction()) {
    for (const current of [...variants]) {
      if (!extensoTokenRegex(entry.extenso).test(current)) continue;
      for (const abreviacao of entry.abreviacoes) {
        // extenso -> abreviacao (forma com espaco: "PARA CEGOS" -> "P/ CEGOS")
        addVariant(current.replace(extensoTokenRegex(entry.extenso), `$1${abreviacao}`));
        if (abreviacao.endsWith("/")) {
          // forma "colada": "PARA CEGOS" -> "P/CEGOS" (grafia comum em cadastros legados)
          addVariant(current.replace(new RegExp(`(^|\\s)${escapeRegExp(entry.extenso)}\\s+`, "g"), `$1${abreviacao}`));
        }
      }
    }
  }

  for (const entry of entriesForExpansion()) {
    for (const current of [...variants]) {
      for (const abreviacao of entry.abreviacoes) {
        if (!abreviacaoTokenRegex(abreviacao).test(current)) continue;
        // abreviacao -> extenso ("P/ CEGOS" -> "PARA CEGOS")
        addVariant(current.replace(abreviacaoTokenRegex(abreviacao), `$1${entry.extenso} `));
      }
    }
  }

  return [...variants];
}

export type NameMatchCriterio = "exato" | "normalizado" | "abreviacao";

export type NameEquivalence = {
  equivalente: boolean;
  criterio: NameMatchCriterio | null;
};

/**
 * Compara dois nomes completos e informa o criterio de equivalencia:
 * - "exato": iguais apos caixa alta + colapso de espacos (grafia identica);
 * - "normalizado": iguais apos normalizacao (acentos/pontuacao);
 * - "abreviacao": iguais apenas apos expandir abreviacoes controladas.
 */
export function compareNormalizedNames(a: string, b: string): NameEquivalence {
  const rawA = normalizeSpaces(a).toUpperCase();
  const rawB = normalizeSpaces(b).toUpperCase();
  if (rawA.length === 0 || rawB.length === 0) return { equivalente: false, criterio: null };
  if (rawA === rawB) return { equivalente: true, criterio: "exato" };

  const normA = normalizePessoaJuridicaName(a);
  const normB = normalizePessoaJuridicaName(b);
  if (normA === normB) return { equivalente: true, criterio: "normalizado" };

  if (expandCommonAbbreviations(normA) === expandCommonAbbreviations(normB)) {
    return { equivalente: true, criterio: "abreviacao" };
  }
  return { equivalente: false, criterio: null };
}

/**
 * Classifica o match de um nome de cadastro contra o termo consultado com a
 * mesma semantica de contencao do LIKE '%termo%' usado no SQL:
 * - "exato": o cadastro e exatamente o termo consultado;
 * - "normalizado": o cadastro contem o termo apos normalizacao;
 * - "abreviacao": o cadastro so contem o termo apos expandir abreviacoes;
 * - null: nao ha match explicavel por nome.
 */
export function classifyNameMatch(nomeCadastro: string | null, termoConsulta: string): NameMatchCriterio | null {
  if (!nomeCadastro || !termoConsulta.trim()) return null;

  const equivalencia = compareNormalizedNames(nomeCadastro, termoConsulta);
  if (equivalencia.criterio === "exato" || equivalencia.criterio === "normalizado") return equivalencia.criterio;

  const normCadastro = normalizePessoaJuridicaName(nomeCadastro);
  const normConsulta = normalizePessoaJuridicaName(termoConsulta);
  if (normConsulta && normCadastro.includes(normConsulta)) return "normalizado";

  const expandedCadastro = expandCommonAbbreviations(normCadastro);
  const expandedConsulta = expandCommonAbbreviations(normConsulta);
  if (equivalencia.criterio === "abreviacao") return "abreviacao";
  if (expandedConsulta && expandedCadastro.includes(expandedConsulta)) return "abreviacao";
  return null;
}
