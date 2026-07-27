/**
 * ABA `Amostra_Validacao_Candidata` (Fase 9).
 *
 * Amostra ESTRATIFICADA e DETERMINISTICA para revisao humana.
 *
 * ## Por que determinismo importa aqui
 *
 * Uma amostra sorteada com `Math.random()` nao e reproduzivel: dois revisores
 * discutindo "o caso 47" estariam olhando registros diferentes, e o TCC nao
 * poderia declarar como a amostra foi obtida. A semente e FIXA e documentada, e
 * o gerador e um PRNG proprio — `Math.random()` nao aceita semente.
 *
 * ## Por que estratificada
 *
 * Amostra aleatoria simples sobre 3.162 CNPJs quase nao pegaria os casos raros
 * que mais importam: 35 transitos invertidos, 2 processos anteriores ao escopo,
 * 9 grupos de consolidacao. Os estratos garantem presenca desses casos, e os
 * pequenos entram POR CENSO — todos, sem sorteio.
 *
 * ## O que a aba NAO faz
 *
 * Nao preenche decisao de revisor, concordancia nem adjudicacao. Essas colunas
 * existem vazias para o trabalho humano. Preenche-las seria simular validacao.
 */

import { AUSENCIA } from "../../cnpjInventoryMissingValues";
import type { DefinicaoColuna } from "../processos/processosSheetBuilder";

/** Semente FIXA e documentada. Trocar muda a amostra: e uma decisao, nao um detalhe. */
export const SEMENTE_AMOSTRA = 20260726;
export const TAMANHO_MAXIMO_AMOSTRA = 120;
export const VERSAO_AMOSTRA = "amostra-estratificada-1.0.0";

/**
 * PRNG deterministico (mulberry32).
 *
 * Escolhido por ser curto, auditavel em cinco linhas e reproduzivel em qualquer
 * runtime. Nao precisa de qualidade criptografica: precisa ser o MESMO sempre.
 */
function prng(semente: number): () => number {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Sorteio SEM reposicao, deterministico.
 *
 * A lista e ordenada antes de embaralhar: sem isso, a ordem de chegada dos
 * dados mudaria a amostra mesmo com a semente fixa.
 */
function sortear<T>(itens: readonly T[], quantidade: number, chave: (item: T) => string, semente: number): T[] {
  if (itens.length <= quantidade) return [...itens];
  const ordenados = [...itens].sort((a, b) => chave(a).localeCompare(chave(b)));
  const aleatorio = prng(semente);
  for (let i = ordenados.length - 1; i > 0; i -= 1) {
    const j = Math.floor(aleatorio() * (i + 1));
    [ordenados[i], ordenados[j]] = [ordenados[j]!, ordenados[i]!];
  }
  return ordenados.slice(0, quantidade);
}

export type CasoAmostra = {
  estrato: string;
  criterio: string;
  cnpj: string | null;
  codPessoa: number | null;
  processo: string | null;
  julgamento: string | null;
  grupo: number | null;
  evidencia: string;
};

export type UniversosAmostra = {
  cnpjsValidosSemProcesso: CasoAmostra[];
  cnpjsMultiplosCadastros: CasoAmostra[];
  nomesMultiplosCnpjs: CasoAmostra[];
  maiorCardinalidadeProcessual: CasoAmostra[];
  processosSemJulgamento: CasoAmostra[];
  transitosInvertidos: CasoAmostra[];
  processosAnterioresAoEscopo: CasoAmostra[];
  datasFuturasExtremas: CasoAmostra[];
  gruposConsolidacao: CasoAmostra[];
  candidatosNovos: CasoAmostra[];
  sobreposicoesDiretas: CasoAmostra[];
  classificacoesAmbiguas: CasoAmostra[];
};

/** Plano da amostra: quota por estrato e se o estrato entra por censo. */
const PLANO: ReadonlyArray<{ campo: keyof UniversosAmostra; quota: number; censo: boolean; rotulo: string }> = [
  { campo: "cnpjsValidosSemProcesso", quota: 20, censo: false, rotulo: "CNPJ valido sem processo direto" },
  { campo: "cnpjsMultiplosCadastros", quota: 15, censo: false, rotulo: "CNPJ em multiplos cadastros" },
  { campo: "nomesMultiplosCnpjs", quota: 10, censo: false, rotulo: "Nome em multiplos CNPJs" },
  { campo: "maiorCardinalidadeProcessual", quota: 10, censo: false, rotulo: "CNPJ com maior cardinalidade processual" },
  { campo: "processosSemJulgamento", quota: 10, censo: false, rotulo: "Processo sem julgamento localizado" },
  // Os quatro seguintes entram por CENSO quando pequenos: sao os casos raros que
  // uma amostra aleatoria simples quase nunca pegaria.
  { campo: "transitosInvertidos", quota: 15, censo: true, rotulo: "Transito invertido na fonte" },
  { campo: "processosAnterioresAoEscopo", quota: 15, censo: true, rotulo: "Processo anterior ao escopo declarado" },
  { campo: "datasFuturasExtremas", quota: 15, censo: true, rotulo: "Data futura extrema" },
  { campo: "gruposConsolidacao", quota: 15, censo: true, rotulo: "Grupo de consolidacao" },
  { campo: "candidatosNovos", quota: 10, censo: false, rotulo: "Processo candidato novo" },
  { campo: "sobreposicoesDiretas", quota: 5, censo: false, rotulo: "Candidato sobreposto ao direto" },
  { campo: "classificacoesAmbiguas", quota: 10, censo: false, rotulo: "Classificacao textual ambigua" }
];

export type ResultadoAmostra = {
  casos: Array<CasoAmostra & { indice: number }>;
  porEstrato: Map<string, { disponivel: number; selecionado: number; porCenso: boolean }>;
};

export function montarAmostra(universos: UniversosAmostra): ResultadoAmostra {
  const casos: Array<CasoAmostra & { indice: number }> = [];
  const porEstrato = new Map<string, { disponivel: number; selecionado: number; porCenso: boolean }>();
  let restante = TAMANHO_MAXIMO_AMOSTRA;

  for (const [ordem, item] of PLANO.entries()) {
    const disponiveis = universos[item.campo] ?? [];
    if (restante <= 0) {
      porEstrato.set(item.rotulo, { disponivel: disponiveis.length, selecionado: 0, porCenso: false });
      continue;
    }
    // Estrato pequeno marcado como censo entra INTEIRO; os demais sao sorteados.
    const quota = Math.min(item.quota, restante);
    const porCenso = item.censo && disponiveis.length <= quota;
    const escolhidos = porCenso
      ? [...disponiveis]
      : sortear(
          disponiveis,
          quota,
          (c) => `${c.cnpj ?? ""}|${c.codPessoa ?? ""}|${c.processo ?? ""}|${c.julgamento ?? ""}|${c.grupo ?? ""}`,
          SEMENTE_AMOSTRA + ordem
        );

    for (const c of escolhidos) casos.push({ ...c, indice: casos.length });
    restante -= escolhidos.length;
    porEstrato.set(item.rotulo, {
      disponivel: disponiveis.length,
      selecionado: escolhidos.length,
      porCenso
    });
  }

  return { casos, porEstrato };
}

export function construirLinhaAmostra(c: CasoAmostra & { indice: number }): Record<string, string | number | null> {
  return {
    amostra_id: `AM-${String(c.indice + 1).padStart(3, "0")}`,
    estrato: c.estrato,
    criterio_selecao: c.criterio,
    cnpj: c.cnpj ?? AUSENCIA.NAO_APLICAVEL,
    cadastro: c.codPessoa,
    processo: c.processo ?? AUSENCIA.NAO_APLICAVEL,
    julgamento: c.julgamento ?? AUSENCIA.NAO_APLICAVEL,
    grupo: c.grupo,
    evidencia: c.evidencia,
    // As cinco colunas seguintes sao do REVISOR. Preenche-las automaticamente
    // simularia validacao humana — exatamente o que a amostra existe para obter.
    decisao_revisor_1: AUSENCIA.PENDENTE_HOMOLOGACAO,
    decisao_revisor_2: AUSENCIA.PENDENTE_HOMOLOGACAO,
    concordancia: AUSENCIA.PENDENTE_HOMOLOGACAO,
    adjudicacao: AUSENCIA.PENDENTE_HOMOLOGACAO,
    justificativa: AUSENCIA.PENDENTE_HOMOLOGACAO,
    status: "AGUARDANDO REVISAO"
  };
}

export const COLUNAS_AMOSTRA: ReadonlyArray<DefinicaoColuna> = [
  { header: "amostra_id", key: "amostra_id", width: 14, description: "Identificador sequencial. Reproduzivel: mesma semente, mesma amostra." },
  { header: "estrato", key: "estrato", width: 42, description: "Estrato de origem do caso." },
  { header: "criterio_selecao", key: "criterio_selecao", width: 60, description: "Como o caso entrou: censo do estrato ou sorteio deterministico." },
  { header: "cnpj", key: "cnpj", width: 20, description: "CNPJ normalizado. Dado RESTRITO." },
  { header: "cadastro", key: "cadastro", width: 14, description: "cod_pessoa, quando aplicavel." },
  { header: "processo", key: "processo", width: 20, description: "cod_processo (texto), quando aplicavel." },
  { header: "julgamento", key: "julgamento", width: 20, description: "cod_registro_julgamento, quando aplicavel." },
  { header: "grupo", key: "grupo", width: 14, description: "Grupo de consolidacao, quando aplicavel." },
  { header: "evidencia", key: "evidencia", width: 90, description: "O que precisa ser conferido neste caso." },
  { header: "decisao_revisor_1", key: "decisao_revisor_1", width: 40, description: "VAZIA de proposito. Preenchimento do primeiro revisor." },
  { header: "decisao_revisor_2", key: "decisao_revisor_2", width: 40, description: "VAZIA de proposito. Preenchimento do segundo revisor." },
  { header: "concordancia", key: "concordancia", width: 40, description: "VAZIA de proposito. Base para medir concordancia entre revisores." },
  { header: "adjudicacao", key: "adjudicacao", width: 40, description: "VAZIA de proposito. Decisao final em caso de divergencia." },
  { header: "justificativa", key: "justificativa", width: 60, description: "VAZIA de proposito." },
  { header: "status", key: "status", width: 24, description: "AGUARDANDO REVISAO ate que um humano preencha." }
];
