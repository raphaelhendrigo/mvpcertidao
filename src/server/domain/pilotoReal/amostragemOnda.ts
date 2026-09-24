/**
 * AMOSTRAGEM DA ONDA — quais casos reais entram na fila humana, e por quê.
 *
 * Carregar as 400 entidades do snapshot (ou as 1.718 evidências) na fila faria
 * duas pessoas encararem uma pilha que ninguém revisa. A primeira onda é
 * PEQUENA e REPRESENTATIVA, e cada item precisa responder "por que eu?".
 *
 * O DESENHO, e o que cada escolha garante:
 *
 *   - ESTRATOS pela classe de qualidade que o robô atribuiu à entidade
 *     (`classe_qualidade`). É a variável que muda a natureza da decisão:
 *     "mesmo CNPJ em vários cadastros" pede uma resposta diferente de
 *     "cadastro sem CNPJ". Um estrato por classe dá ao piloto ao menos alguns
 *     casos de cada tipo de decisão.
 *   - ALOCAÇÃO proporcional ao tamanho do estrato, com MÍNIMO por estrato.
 *     O mínimo sobreamostra classes raras (4 CNPJs inválidos em 400) — sem ele
 *     a proporcional daria zero, e o piloto não veria esse tipo de caso. A
 *     sobreamostragem é declarada: a onda NÃO estima prevalência.
 *   - SORTEIO DETERMINÍSTICO: dentro do estrato, ordena por
 *     SHA-256(semente:chave) e pega os primeiros. Mesma semente, mesmo
 *     universo → mesma onda, reproduzível por qualquer auditor, sem um
 *     `Math.random` que ninguém consegue refazer.
 *   - EXCLUSÃO do que já foi sorteado em onda anterior: ampliar a fila nunca
 *     repete caso.
 *
 * Módulo PURO.
 */

import { createHash } from "node:crypto";

export type EntidadeUniverso = {
  /** Pseudônimo da entidade no snapshot (cnpj_hash). */
  chave: string;
  runId: string;
  classeQualidade: string;
  requerRevisao: boolean;
  totalProcessos: number;
  cadastros: number;
  suspeitosPf: number;
  evidencias: number;
  revisoesLegado: number;
};

export type OpcoesOnda = {
  tamanho: number;
  semente: string;
  minimoPorEstrato: number;
  /** Chaves já sorteadas em ondas anteriores do mesmo snapshot. */
  jaSelecionadas?: ReadonlySet<string>;
};

export type AlocacaoEstrato = { estrato: string; populacao: number; alvoProporcional: number; selecionados: number };

export type ItemPlanejado = {
  chaveEntidade: string;
  runId: string;
  estrato: string;
  ordem: number;
  motivoSelecao: string;
};

export type PlanoOnda = {
  itens: ItemPlanejado[];
  alocacao: AlocacaoEstrato[];
  criterio: string;
  semente: string;
  universoElegivel: number;
  excluidosPorOndaAnterior: number;
};

export function estratoDe(e: EntidadeUniverso): string {
  return e.classeQualidade;
}

export function pesoSorteio(semente: string, chave: string): string {
  return createHash("sha256").update(`${semente}:${chave}`, "utf8").digest("hex");
}

/**
 * Aloca `tamanho` itens entre os estratos.
 *
 * Começa do alvo proporcional (piso), impõe o mínimo (limitado à população) e
 * corrige a soma pelo maior resíduo: sobra vai para quem ficou mais abaixo do
 * alvo; excesso sai de quem ficou mais acima, sem nunca descer do mínimo.
 */
export function alocar(populacoes: ReadonlyArray<{ estrato: string; populacao: number }>, tamanho: number, minimo: number): AlocacaoEstrato[] {
  const total = populacoes.reduce((s, p) => s + p.populacao, 0);
  if (total === 0) return [];
  const alvo = Math.min(tamanho, total);
  const a = populacoes
    .filter((p) => p.populacao > 0)
    .map((p) => {
      const prop = (alvo * p.populacao) / total;
      const piso = Math.min(p.populacao, minimo);
      return { estrato: p.estrato, populacao: p.populacao, alvoProporcional: prop, selecionados: Math.min(p.populacao, Math.max(piso, Math.floor(prop))), piso };
    });

  let soma = a.reduce((s, x) => s + x.selecionados, 0);
  while (soma < alvo) {
    const candidatos = a.filter((x) => x.selecionados < x.populacao);
    if (candidatos.length === 0) break;
    candidatos.sort((x, y) => y.alvoProporcional - y.selecionados - (x.alvoProporcional - x.selecionados) || x.estrato.localeCompare(y.estrato));
    candidatos[0].selecionados += 1;
    soma += 1;
  }
  while (soma > alvo) {
    const candidatos = a.filter((x) => x.selecionados > x.piso);
    if (candidatos.length === 0) break;
    candidatos.sort((x, y) => y.selecionados - y.alvoProporcional - (x.selecionados - x.alvoProporcional) || x.estrato.localeCompare(y.estrato));
    candidatos[0].selecionados -= 1;
    soma -= 1;
  }
  return a
    .map(({ estrato, populacao, alvoProporcional, selecionados }) => ({
      estrato,
      populacao,
      alvoProporcional: Math.round(alvoProporcional * 100) / 100,
      selecionados
    }))
    .sort((x, y) => x.estrato.localeCompare(y.estrato));
}

export function planejarOnda(universo: readonly EntidadeUniverso[], opcoes: OpcoesOnda): PlanoOnda {
  if (!Number.isInteger(opcoes.tamanho) || opcoes.tamanho < 1 || opcoes.tamanho > 60) {
    throw new Error("Tamanho de onda deve ser inteiro entre 1 e 60: uma onda maior deixa de ser controlada.");
  }
  if (opcoes.semente.trim().length < 6) throw new Error("Semente de sorteio ausente ou curta demais.");

  const ja = opcoes.jaSelecionadas ?? new Set<string>();
  const elegiveis = universo.filter((e) => !ja.has(e.chave));
  const porEstrato = new Map<string, EntidadeUniverso[]>();
  for (const e of elegiveis) {
    const k = estratoDe(e);
    if (!porEstrato.has(k)) porEstrato.set(k, []);
    porEstrato.get(k)!.push(e);
  }

  const alocacao = alocar(
    [...porEstrato.entries()].map(([estrato, lista]) => ({ estrato, populacao: lista.length })),
    opcoes.tamanho,
    opcoes.minimoPorEstrato
  );

  const itens: ItemPlanejado[] = [];
  for (const al of alocacao) {
    const sorteados = [...(porEstrato.get(al.estrato) ?? [])]
      .map((e) => ({ e, peso: pesoSorteio(opcoes.semente, e.chave) }))
      .sort((x, y) => (x.peso < y.peso ? -1 : x.peso > y.peso ? 1 : 0))
      .slice(0, al.selecionados);
    sorteados.forEach(({ e }, i) => {
      itens.push({
        chaveEntidade: e.chave,
        runId: e.runId,
        estrato: al.estrato,
        ordem: i + 1,
        motivoSelecao:
          `Estrato ${al.estrato}: ${i + 1}o de ${al.selecionados} sorteados entre ${al.populacao} ` +
          `(alvo proporcional ${al.alvoProporcional}, minimo ${opcoes.minimoPorEstrato}); ` +
          "ordem por SHA-256(semente:chave)."
      });
    });
  }

  return {
    itens,
    alocacao,
    criterio:
      `Amostra estratificada por classe_qualidade do run mais recente; ${opcoes.tamanho} itens; alocacao proporcional ` +
      `com minimo de ${opcoes.minimoPorEstrato} por estrato (sobreamostra classes raras: a onda NAO estima prevalencia); ` +
      "sorteio deterministico por SHA-256(semente:chave); exclui entidades ja sorteadas em ondas anteriores.",
    semente: opcoes.semente,
    universoElegivel: elegiveis.length,
    excluidosPorOndaAnterior: universo.length - elegiveis.length
  };
}
