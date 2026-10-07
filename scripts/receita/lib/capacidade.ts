/**
 * PREFLIGHT DE CAPACIDADE da base mensal da RFB. Módulo PURO (testado em
 * capacidade.test.ts); quem mede disco e banco são os scripts.
 *
 * Números medidos na carga de 2026-09 (07/10/2026, SQL Server 2022 Express):
 *   6,76 GB de ZIPs → 7,30 GB de dados (fator 1,08) e log de 0,97 GB (SIMPLE).
 * A estimativa usa os valores MEDIDOS (fator 1,08 e log de 1,0 GB) e soma 20% de
 * margem sobre o total, como pedido; a margem cobre o crescimento mensal da base.
 *
 * Recusa quando:
 *   - o disco não comporta o que falta crescer (dados + log + ZIPs que ainda
 *     ficarão no disco) com a margem; ou
 *   - o banco estimado passa de 95% dos 10 GB por banco do Express.
 * A mensagem diz quanto falta e o que pode ser liberado.
 */

export const GB = 1024 ** 3;
export const LIMITE_EXPRESS_BYTES = 10 * GB;
export const FRACAO_LIMITE_EXPRESS = 0.95;
export const FATOR_DADOS_POR_ZIP = 1.08;
export const LOG_ESTIMADO_BYTES = 1.0 * GB;
export const MARGEM = 0.2;

export type ModoCarga =
  /** Só baixar: os ZIPs ficam na pasta. */
  | "SO_DOWNLOAD"
  /** ZIPs já na pasta; importar. */
  | "PASTA_LOCAL"
  /** Baixar todos, importar e manter os ZIPs. */
  | "BAIXA_E_IMPORTA"
  /** Por arquivo: baixa, confere, importa, reconcilia e apaga o ZIP. */
  | "BAIXA_IMPORTA_DESCARTA";

export type EntradaPreflight = {
  modo: ModoCarga;
  /** Soma dos ZIPs do mês que serão usados. */
  bytesZips: number;
  /** ZIPs que ainda não estão na pasta (a baixar). */
  bytesZipsAusentes: number;
  bytesMaiorZip: number;
  /** Dados já carregados no banco destino (retomada); 0 em banco novo. */
  bytesDadosBancoDestino: number;
  /** Log atual do banco destino (já ocupado no disco). */
  bytesLogBancoDestino: number;
  livreDiscoDados: number;
  livreDiscoPasta: number;
  mesmoDisco: boolean;
  express: boolean;
};

export type Liberavel = { descricao: string; bytes: number; comando: string };

export type ResultadoPreflight = {
  ok: boolean;
  bancoEstimadoBytes: number;
  necessarioDiscoDados: number;
  necessarioDiscoPasta: number;
  faltaBytes: number;
  excedeExpress: boolean;
  motivos: string[];
};

const gb = (b: number) => `${(b / GB).toFixed(2)} GB`;

export function avaliarPreflight(e: EntradaPreflight): ResultadoPreflight {
  const bancoEstimado = Math.max(e.bytesDadosBancoDestino, e.bytesZips * FATOR_DADOS_POR_ZIP);
  const crescimentoBanco = e.modo === "SO_DOWNLOAD" ? 0 : Math.max(0, bancoEstimado - e.bytesDadosBancoDestino) + Math.max(0, LOG_ESTIMADO_BYTES - e.bytesLogBancoDestino);
  const zipsNoDisco =
    e.modo === "SO_DOWNLOAD" || e.modo === "BAIXA_E_IMPORTA" ? e.bytesZipsAusentes : e.modo === "BAIXA_IMPORTA_DESCARTA" ? Math.min(e.bytesMaiorZip, e.bytesZipsAusentes) : 0;
  const comMargem = (b: number) => Math.ceil(b * (1 + MARGEM));
  let necessarioDados: number;
  let necessarioPasta: number;
  if (e.mesmoDisco) {
    necessarioDados = comMargem(crescimentoBanco + zipsNoDisco);
    necessarioPasta = 0;
  } else {
    necessarioDados = comMargem(crescimentoBanco);
    necessarioPasta = comMargem(zipsNoDisco);
  }
  const faltaDados = Math.max(0, necessarioDados - e.livreDiscoDados);
  const faltaPasta = Math.max(0, necessarioPasta - e.livreDiscoPasta);
  const excedeExpress = e.express && e.modo !== "SO_DOWNLOAD" && bancoEstimado > LIMITE_EXPRESS_BYTES * FRACAO_LIMITE_EXPRESS;
  const motivos: string[] = [];
  if (faltaDados > 0) motivos.push(`Espaço insuficiente no disco do banco: precisa de ${gb(necessarioDados)} (dados + log + ZIPs + 20%), há ${gb(e.livreDiscoDados)}; faltam ${gb(faltaDados)}.`);
  if (faltaPasta > 0) motivos.push(`Espaço insuficiente no disco dos ZIPs: precisa de ${gb(necessarioPasta)}, há ${gb(e.livreDiscoPasta)}; faltam ${gb(faltaPasta)}.`);
  if (excedeExpress) motivos.push(`O banco estimado (${gb(bancoEstimado)}) passa de ${Math.round(FRACAO_LIMITE_EXPRESS * 100)}% do limite de 10 GB por banco do SQL Server Express.`);
  return {
    ok: motivos.length === 0,
    bancoEstimadoBytes: Math.round(bancoEstimado),
    necessarioDiscoDados: necessarioDados,
    necessarioDiscoPasta: necessarioPasta,
    faltaBytes: faltaDados + faltaPasta,
    excedeExpress,
    motivos
  };
}

/** Texto da recusa: o que falta e o que pode ser liberado (maior primeiro). */
export function mensagemRecusa(r: ResultadoPreflight, liberaveis: Liberavel[]): string {
  const opcoes = [...liberaveis].sort((a, b) => b.bytes - a.bytes);
  const total = opcoes.reduce((s, l) => s + l.bytes, 0);
  return [
    "PREFLIGHT_RECUSOU:",
    ...r.motivos.map((m) => `  - ${m}`),
    opcoes.length ? `  Pode ser liberado (${gb(total)} no total):` : "  Nada liberável foi encontrado automaticamente.",
    ...opcoes.map((l) => `    * ${l.descricao}: ${gb(l.bytes)} -> ${l.comando}`),
    "  Alternativa: --descartar-zip-apos-importar com --baixar (pico = maior ZIP + banco)."
  ].join("\n");
}

/** Ordem de carga: dimensões primeiro, depois a ordem de chave observada no mês anterior; novos por nome. */
export function ordemDeCarga(nomes: string[], ordemAnterior: string[]): string[] {
  const dim = (n: string) => /^(Naturezas|Motivos|Municipios)/i.test(n);
  const pos = new Map(ordemAnterior.map((n, i) => [n, i]));
  return [...nomes].sort((a, b) => {
    if (dim(a) !== dim(b)) return dim(a) ? -1 : 1;
    const pa = pos.get(a);
    const pb = pos.get(b);
    if (pa !== undefined && pb !== undefined) return pa - pb;
    if (pa !== undefined) return -1;
    if (pb !== undefined) return 1;
    return a.localeCompare(b);
  });
}
