/**
 * LAYOUT OFICIAL dos dados abertos do CNPJ (Receita Federal do Brasil).
 *
 * Fonte: "Metadados/Layout dos Dados Abertos do CNPJ" publicado pela RFB junto
 * aos arquivos (Dados/Cadastros/CNPJ/AAAA-MM no compartilhamento público
 * arquivos.receitafederal.gov.br). Arquivos CSV sem cabeçalho, separador `;`,
 * campos entre aspas, codificação ISO-8859-1, um arquivo por ZIP.
 *
 * MINIMIZAÇÃO (LGPD): só entram as colunas que a emissão usa. Sócios/QSA e
 * Simples/MEI NÃO são importados (contêm dados de pessoas físicas). Endereço,
 * telefone e e-mail dos estabelecimentos também não. A razão social do
 * empresário individual traz o CPF do titular no fim do nome: o importador
 * remove esse sufixo (ver `razaoSocialSemCpf`).
 *
 * Módulo PURO.
 */

export const VERSAO_LAYOUT_RFB = "rfb-cnpj-dados-abertos-layout-2023";

/** Colunas oficiais (posição 0-based) de EMPRESAS. */
export const EMPRESAS = {
  colunas: 7,
  cnpjBasico: 0,
  razaoSocial: 1,
  naturezaJuridica: 2,
  // 3 qualificação do responsável, 4 capital social, 5 porte, 6 ente federativo: não importados.
} as const;

/** Colunas oficiais (posição 0-based) de ESTABELECIMENTOS. */
export const ESTABELECIMENTOS = {
  colunas: 30,
  cnpjBasico: 0,
  cnpjOrdem: 1,
  cnpjDv: 2,
  matrizFilial: 3,
  nomeFantasia: 4,
  situacaoCadastral: 5,
  dataSituacaoCadastral: 6,
  motivoSituacaoCadastral: 7,
  // 8 cidade no exterior, 9 país: não importados.
  dataInicioAtividade: 10,
  // 11-18 CNAE e endereço; 19 UF; 20 município; 21-27 contato e e-mail; 28-29 situação especial.
  uf: 19,
  municipio: 20
} as const;

/** Tabelas de domínio: código;descrição. */
export const DOMINIO = { colunas: 2, codigo: 0, descricao: 1 } as const;

export type TipoArquivoRfb = "EMPRESAS" | "ESTABELECIMENTOS" | "NATUREZAS" | "MOTIVOS" | "MUNICIPIOS";

/** Arquivos que a emissão usa. Os demais são listados no manifesto como IGNORADOS. */
export function tipoDoArquivo(nome: string): TipoArquivoRfb | null {
  const n = nome.toLowerCase();
  if (/^empresas\d+\.zip$/.test(n)) return "EMPRESAS";
  if (/^estabelecimentos\d+\.zip$/.test(n)) return "ESTABELECIMENTOS";
  if (n === "naturezas.zip") return "NATUREZAS";
  if (n === "motivos.zip") return "MOTIVOS";
  if (n === "municipios.zip") return "MUNICIPIOS";
  return null;
}

/** Motivo explícito de não importar, para o manifesto. */
export function motivoIgnorado(nome: string): string {
  const n = nome.toLowerCase();
  if (n.startsWith("socios")) return "QSA contem dados de pessoas fisicas; fora do escopo (LGPD, minimizacao).";
  if (n.startsWith("simples")) return "Simples/MEI contem dados de pessoas fisicas; fora do escopo (LGPD, minimizacao).";
  return "Nao usado pela emissao.";
}

/** Situação cadastral oficial (código RFB). */
export const SITUACOES_RFB: Record<string, "NULA" | "ATIVA" | "SUSPENSA" | "INAPTA" | "BAIXADA"> = {
  "01": "NULA",
  "1": "NULA",
  "02": "ATIVA",
  "2": "ATIVA",
  "03": "SUSPENSA",
  "3": "SUSPENSA",
  "04": "INAPTA",
  "4": "INAPTA",
  "08": "BAIXADA",
  "8": "BAIXADA"
};

/** Natureza jurídica 213-5 (Empresário Individual): razão social termina com o CPF do titular. */
export const NATUREZA_EMPRESARIO_INDIVIDUAL = "2135";

/**
 * Remove o CPF que a RFB anexa ao nome empresarial do empresário individual.
 * Só age na natureza 213-5 e só sobre um sufixo de exatamente 11 dígitos.
 */
export function razaoSocialSemCpf(razao: string, natureza: string): { razao: string; removido: boolean } {
  if (natureza.trim() !== NATUREZA_EMPRESARIO_INDIVIDUAL) return { razao: razao.trim(), removido: false };
  const m = /^(.*\S)\s+\d{11}$/.exec(razao.trim());
  return m ? { razao: m[1], removido: true } : { razao: razao.trim(), removido: false };
}

/** Data AAAAMMDD da RFB -> AAAA-MM-DD; "0", "00000000" e inválidas -> null. */
export function dataRfb(valor: string): string | null {
  const v = valor.trim();
  if (!/^\d{8}$/.test(v) || v === "00000000") return null;
  const ano = Number(v.slice(0, 4));
  const mes = Number(v.slice(4, 6));
  const dia = Number(v.slice(6, 8));
  if (ano < 1800 || mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  if (d.getUTCMonth() !== mes - 1) return null;
  return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
}
