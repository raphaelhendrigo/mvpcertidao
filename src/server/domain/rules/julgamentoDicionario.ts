/**
 * Dicionario versionado de termos de julgamento do MVP de certidoes eTCM.
 *
 * APRENDIZADO DO deep-research-report.md (recomendacao 4):
 * `resumo_julgamento` nao tem qualidade pratica e a semantica dos julgamentos
 * varia; o caminho robusto e manter um dicionario versionado de termos e
 * classes (o TCU mantem tesauro e reorganizou a linguagem das certidoes na
 * plataforma unificada de 2026).
 *
 * Antes deste modulo, os mesmos termos estavam duplicados em tres lugares:
 * riskRules.ts, as clausulas LIKE do cnpjRepository.ts e o modo demo.
 * Este arquivo passa a ser a FONTE UNICA. Qualquer calibracao com Ramon/CP
 * deve alterar somente este dicionario e registrar nova versao.
 *
 * REGRA DE NEGOCIO PENDENTE DE VALIDACAO: os termos abaixo sao hipotese
 * tecnica inicial extraida da base replicada; nao foram homologados pela
 * Coordenadoria Processual.
 */

export const JULGAMENTO_DICT_VERSION = "2026.07.02-dic-1";

export type JulgamentoCategoria = "alerta_forte" | "ambiguo" | "favoravel" | "previdenciario_pessoal";

export type JulgamentoDicionario = {
  version: string;
  categorias: Record<JulgamentoCategoria, { descricao: string; termos: string[] }>;
};

export const julgamentoDicionario: JulgamentoDicionario = {
  version: JULGAMENTO_DICT_VERSION,
  categorias: {
    alerta_forte: {
      descricao: "Julgamentos que indicam possivel pendencia ou impedimento (IRREGULAR/MULTA).",
      termos: ["IRREGULAR", "MULTA"]
    },
    ambiguo: {
      descricao: "Julgamentos sem semantica suficiente para decisao automatica; exigem revisao humana.",
      termos: ["SEM CLASSIFICACAO", "OUTROS", "DETERMINACAO", "PRESCRICAO", "RECURSO NEGADO"]
    },
    favoravel: {
      descricao: "Julgamentos aparentemente favoraveis; candidatos a automacao futura apos validacao.",
      termos: ["APROVAD", "ACOLHID", "IMPROCEDENTE", "/IMPROC", "PREJUDICADA"]
    },
    previdenciario_pessoal: {
      descricao: "Tipos de processo previdenciarios/de pessoal, separados da analise de empresa privada.",
      termos: ["PREVID", "PESSOAL", "APOSENT", "PENSAO", "ADMI"]
    }
  }
};

export const alertaForteTermos = julgamentoDicionario.categorias.alerta_forte.termos;
export const ambiguoTermos = julgamentoDicionario.categorias.ambiguo.termos;
export const favoravelTermos = julgamentoDicionario.categorias.favoravel.termos;
export const previdenciarioPessoalTermos = julgamentoDicionario.categorias.previdenciario_pessoal.termos;

/** Normaliza texto para comparacao: remove acentos e sobe para maiusculas. */
export function normalizeJulgamentoText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toUpperCase();
}

/** Verifica se o texto (ja normalizado ou nao) contem algum termo da lista. */
export function matchesAnyTermo(value: string | null | undefined, termos: string[]): boolean {
  const normalized = normalizeJulgamentoText(value);
  return termos.some((termo) => normalized.includes(termo));
}

const SAFE_SQL_TOKEN = /^[A-Z0-9 /]+$/;
const SAFE_SQL_COLUMN = /^[A-Za-z_][A-Za-z0-9_.]*$/;

/**
 * Gera fragmento SQL `(coluna LIKE '%T1%' OR coluna LIKE '%T2%')` a partir do
 * dicionario. Os termos sao constantes internas (nunca entrada de usuario) e
 * ainda assim passam por whitelist de caracteres para impedir qualquer
 * injecao caso o dicionario seja editado no futuro.
 */
export function sqlLikeAnyTermo(column: string, termos: string[]): string {
  if (!SAFE_SQL_COLUMN.test(column)) {
    throw new Error(`Coluna invalida para clausula LIKE do dicionario: ${column}`);
  }
  const invalid = termos.filter((termo) => !SAFE_SQL_TOKEN.test(termo));
  if (invalid.length > 0 || termos.length === 0) {
    throw new Error(`Termos invalidos no dicionario de julgamento: ${invalid.join(", ") || "(vazio)"}`);
  }
  return `(${termos.map((termo) => `${column} LIKE '%${termo}%'`).join(" OR ")})`;
}
