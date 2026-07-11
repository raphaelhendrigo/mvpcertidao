import {
  expandCommonAbbreviations,
  normalizePessoaJuridicaName
} from "./pessoaJuridicaNameNormalizer";

export const PJ_SEARCH_TERMS_VERSION = "2026.07.10-termos-1";
export const MAX_SEARCH_TERMS = 8;
export const MAX_EXCLUDED_TERMS = 5;
export const MAX_SEARCH_TERM_LENGTH = 40;
export const MIN_SEARCH_TERM_LENGTH = 3;

export type PessoaJuridicaTermsOperator = "E" | "OU";

export type PessoaJuridicaSearchOptions = {
  modoExato?: boolean;
  operadorTermos?: PessoaJuridicaTermsOperator;
  /** Quando ausente, os termos sao derivados automaticamente do nome. */
  termos?: string[];
  exceto?: string[];
};

export type PessoaJuridicaSearchOptionsApplied = {
  modoExato: boolean;
  operadorTermos: PessoaJuridicaTermsOperator;
  termos: string[];
  exceto: string[];
  termosAutomaticos: boolean;
};

// Conectores nao discriminam uma PJ e tornam a busca fragil a grafias legadas
// como PARA <-> P/. A lista e deliberadamente curta e versionada.
const CONNECTORS = new Set([
  "A",
  "AS",
  "COM",
  "DA",
  "DAS",
  "DE",
  "DO",
  "DOS",
  "E",
  "EM",
  "NA",
  "NAS",
  "NO",
  "NOS",
  "O",
  "OS",
  "PARA",
  "P/"
]);

function canonicalTerm(value: string): string {
  return expandCommonAbbreviations(normalizePessoaJuridicaName(value));
}

function isSensitiveDocumentLike(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return digits.length === 11 || digits.length === 14;
}

function removeSensitiveDocumentLiterals(value: string): string {
  return value
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, " ")
    .replace(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, " ")
    .replace(/\b\d{11}\b/g, " ")
    .replace(/\b\d{14}\b/g, " ");
}

function isUsefulTerm(value: string): boolean {
  return (
    value.length >= MIN_SEARCH_TERM_LENGTH &&
    value.length <= MAX_SEARCH_TERM_LENGTH &&
    !CONNECTORS.has(value) &&
    !/^\d+$/.test(value) &&
    !isSensitiveDocumentLike(value)
  );
}

function uniqueLimited(values: string[], limit: number): string[] {
  return [...new Set(values)].slice(0, limit);
}

export function gerarTermosAutomaticos(nome: string): string[] {
  const canonical = canonicalTerm(removeSensitiveDocumentLiterals(nome));
  if (!canonical) return [];
  return uniqueLimited(canonical.split(" ").filter(isUsefulTerm), MAX_SEARCH_TERMS);
}

function normalizeExplicitTerms(values: string[] | undefined, limit: number): string[] {
  if (!values) return [];
  if (values.length > limit) {
    throw new RangeError(`Quantidade de termos excede o limite seguro de ${limit}.`);
  }
  const normalized = values.map(canonicalTerm).filter(isUsefulTerm);
  return uniqueLimited(normalized, limit);
}

export function normalizarOpcoesBuscaPessoaJuridica(
  nome: string | null,
  options?: PessoaJuridicaSearchOptions
): PessoaJuridicaSearchOptionsApplied {
  const modoExato = Boolean(options?.modoExato && nome?.trim());
  const termosAutomaticos = options?.termos === undefined;
  const termos = modoExato
    ? []
    : termosAutomaticos
      ? gerarTermosAutomaticos(nome ?? "")
      : normalizeExplicitTerms(options.termos, MAX_SEARCH_TERMS);
  const exceto = normalizeExplicitTerms(options?.exceto, MAX_EXCLUDED_TERMS);

  return {
    modoExato,
    operadorTermos: options?.operadorTermos ?? "E",
    termos,
    exceto,
    termosAutomaticos
  };
}
