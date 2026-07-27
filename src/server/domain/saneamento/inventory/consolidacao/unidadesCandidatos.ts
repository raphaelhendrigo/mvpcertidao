/**
 * UNIDADES DE MEDIDA do cenario exploratorio (Fases 2 e 3).
 *
 * ## O erro que este modulo existe para impedir
 *
 * A V5 escreveu `56.827 + 5.104` no Resumo. Os dois numeros sao reais, e a soma
 * nao significa nada: 56.827 sao PROCESSOS distintos e 5.104 sao PARES
 * (CNPJ, processo). Somar unidades diferentes produz um numero com aparencia de
 * resultado e sem referente — o tipo de erro que sobrevive a revisao porque
 * "os dois numeros estao certos".
 *
 * Aqui cada universo e medido separadamente e nunca cruza com outro:
 *
 *   PROCESSO           unidade: processo distinto (`cod_processo`)
 *   PAR CNPJ-PROCESSO  unidade: par (cnpj, cod_processo)
 *   LINHA DO GRAO      unidade: linha exportada
 *
 * O incremento tambem e por universo. No V5: 8,84% em processos e 7,25% em
 * pares — numeros diferentes para a mesma realidade, porque medem coisas
 * diferentes. Reportar um so deles como "o incremento" ja seria impreciso.
 *
 * ## Vocabulario
 *
 * `cobertura_ampliada_experimental` foi substituido por
 * `cenario_exploratorio_relacoes_nao_homologadas`. "Cobertura" e um termo com
 * peso operacional: sugere alcance efetivo da busca. O que existe aqui e um
 * CENARIO construido sobre relacoes que ninguem homologou.
 */

/** Rotulo unico do cenario, usado em todo artefato. */
export const NOME_CENARIO = "cenario_exploratorio_relacoes_nao_homologadas";

export const AVISO_CENARIO =
  "CENARIO EXPLORATORIO sobre relacoes NAO homologadas. Nao e cobertura confirmada, " +
  "nao e aplicavel a certidao, nao altera regra de negocio e nao substitui vinculo direto.";

export type MedidaUnidade = {
  nome: string;
  valor: number;
  unidade: string;
  universo: string;
  observacao: string;
};

export type EntradaUniversos = {
  /** Processos distintos alcancados por vinculo DIRETO. */
  processosDiretos: ReadonlySet<string>;
  /** Processos distintos alcancados por candidato. */
  processosCandidatos: ReadonlySet<string>;
  /** Pares (cnpj, processo) DIRETOS. */
  paresDiretos: ReadonlySet<string>;
  /** Pares (cnpj, processo) candidatos. */
  paresCandidatos: ReadonlySet<string>;
  /** Pares candidatos ausentes do bloco direto. */
  paresNovos: ReadonlySet<string>;
  /** Pares candidatos ja presentes no bloco direto. */
  paresSobrepostos: ReadonlySet<string>;
  /** Linhas exportadas na aba de candidatos, por marcacao. */
  linhasCandidatas: number;
  linhasMarcadasNovas: number;
  linhasMarcadasSobrepostas: number;
};

export type ResultadoUniversos = {
  medidas: MedidaUnidade[];
  /** Valores usados pelas checagens; nenhum deles fixado em codigo. */
  valores: {
    processosDiretos: number;
    processosCandidatos: number;
    processosCandidatosAusentes: number;
    processosNoCenario: number;
    incrementoProcessosPercentual: number;
    paresDiretos: number;
    paresCandidatos: number;
    paresNovos: number;
    paresSobrepostos: number;
    paresNoCenario: number;
    incrementoParesPercentual: number;
    linhasCandidatas: number;
    linhasNovas: number;
    linhasSobrepostas: number;
  };
};

const pct = (parte: number, total: number): number =>
  total === 0 ? 0 : Math.round((parte / total) * 10_000) / 100;

export function medirUniversos(e: EntradaUniversos): ResultadoUniversos {
  const ausentes = [...e.processosCandidatos].filter((p) => !e.processosDiretos.has(p));
  const processosNoCenario = new Set([...e.processosDiretos, ...e.processosCandidatos]).size;
  const paresNoCenario = new Set([...e.paresDiretos, ...e.paresCandidatos]).size;

  const v = {
    processosDiretos: e.processosDiretos.size,
    processosCandidatos: e.processosCandidatos.size,
    processosCandidatosAusentes: ausentes.length,
    processosNoCenario,
    incrementoProcessosPercentual: pct(ausentes.length, e.processosDiretos.size),
    paresDiretos: e.paresDiretos.size,
    paresCandidatos: e.paresCandidatos.size,
    paresNovos: e.paresNovos.size,
    paresSobrepostos: e.paresSobrepostos.size,
    paresNoCenario,
    incrementoParesPercentual: pct(e.paresNovos.size, e.paresDiretos.size),
    linhasCandidatas: e.linhasCandidatas,
    linhasNovas: e.linhasMarcadasNovas,
    linhasSobrepostas: e.linhasMarcadasSobrepostas
  };

  const U_PROC = "processo distinto (cod_processo)";
  const U_PAR = "par (cnpj_normalizado, cod_processo)";
  const U_LINHA = "linha exportada no grao";
  const UNIV_PROC = "universo de PROCESSOS";
  const UNIV_PAR = "universo de PARES CNPJ-PROCESSO";
  const UNIV_LINHA = "universo de LINHAS da aba de candidatos";

  const medidas: MedidaUnidade[] = [
    { nome: "processos_diretos_distintos", valor: v.processosDiretos, unidade: U_PROC, universo: UNIV_PROC,
      observacao: "Alcancados por vinculo direto. E a unica cobertura confirmada." },
    { nome: "processos_candidatos_distintos", valor: v.processosCandidatos, unidade: U_PROC, universo: UNIV_PROC,
      observacao: "Alcancados por consolidacao NAO homologada. Inclui processos que tambem sao diretos." },
    { nome: "processos_candidatos_ausentes_do_universo_direto", valor: v.processosCandidatosAusentes, unidade: U_PROC, universo: UNIV_PROC,
      observacao: "Processos que o vinculo direto nao alcanca. E o acrescimo REAL neste universo." },
    { nome: "processos_distintos_no_cenario_exploratorio", valor: v.processosNoCenario, unidade: U_PROC, universo: UNIV_PROC,
      observacao: `UNIAO de diretos e candidatos, nao soma. ${AVISO_CENARIO}` },
    { nome: "incremento_percentual_processos_exploratorio", valor: v.incrementoProcessosPercentual, unidade: "percentual", universo: UNIV_PROC,
      observacao: "ausentes / diretos. Vale SO para o universo de processos." },

    { nome: "pares_diretos_cnpj_processo", valor: v.paresDiretos, unidade: U_PAR, universo: UNIV_PAR,
      observacao: "Um processo com dois CNPJs conta duas vezes aqui, e uma vez no universo de processos." },
    { nome: "pares_candidatos_cnpj_processo", valor: v.paresCandidatos, unidade: U_PAR, universo: UNIV_PAR,
      observacao: "Pares alcancados por consolidacao." },
    { nome: "pares_candidatos_novos", valor: v.paresNovos, unidade: U_PAR, universo: UNIV_PAR,
      observacao: "Pares ausentes do bloco direto." },
    { nome: "pares_candidatos_sobrepostos", valor: v.paresSobrepostos, unidade: U_PAR, universo: UNIV_PAR,
      observacao: "Pares que ja existiam no bloco direto. Registrados para impedir dupla contagem." },
    { nome: "pares_cnpj_processo_no_cenario_exploratorio", valor: v.paresNoCenario, unidade: U_PAR, universo: UNIV_PAR,
      observacao: `UNIAO, nao soma. ${AVISO_CENARIO}` },
    { nome: "incremento_percentual_pares_exploratorio", valor: v.incrementoParesPercentual, unidade: "percentual", universo: UNIV_PAR,
      observacao: "novos / diretos. DIFERENTE do incremento em processos: sao universos distintos." },

    { nome: "linhas_candidatas", valor: v.linhasCandidatas, unidade: U_LINHA, universo: UNIV_LINHA,
      observacao: "Uma linha por caminho percorrido. Contar linhas SUPERESTIMA processos e pares." },
    { nome: "linhas_candidatas_novas", valor: v.linhasNovas, unidade: U_LINHA, universo: UNIV_LINHA,
      observacao: "Linhas cujo par ainda nao existe no bloco direto." },
    { nome: "linhas_candidatas_sobrepostas", valor: v.linhasSobrepostas, unidade: U_LINHA, universo: UNIV_LINHA,
      observacao: "Linhas cujo par ja existe no bloco direto." },

    { nome: "aviso_de_unidade", valor: 0, unidade: "regra", universo: "todos os universos acima",
      observacao:
        "NUNCA somar medidas de universos diferentes. 'processos + pares' nao tem referente. " +
        "O cenario exploratorio e UNIAO dentro de um mesmo universo." }
  ];

  return { medidas, valores: v };
}

// ---------------------------------------------------------------------------
// RECONCILIACAO EXATA (Fase 3)
// ---------------------------------------------------------------------------

export type ReconciliacaoCandidatos = {
  censoBruto: number;
  exclusoesDocumentais: number;
  exclusoesEstruturais: number;
  duplicidades: number;
  linhasExportadas: number;
  detalhe: {
    semPessoaOrigemNoUniverso: number;
    semPessoaRelacionada: number;
    processoInexistente: number;
    processoVazio: number;
  };
};

/**
 * Fecha a equacao entre o censo bruto da fonte e a linha exportada.
 *
 *   censo_bruto = exclusoes_documentais + exclusoes_estruturais
 *               + duplicidades + linhas_exportadas
 *
 * `linhas_exportadas <= censo_bruto` nao basta: essa desigualdade e verdadeira
 * mesmo quando linhas somem por defeito. A igualdade obriga a explicar CADA
 * linha que nao chegou ao artefato.
 */
export function conferirReconciliacao(r: ReconciliacaoCandidatos): {
  fecha: boolean;
  soma: number;
  descricao: string;
} {
  const soma = r.exclusoesDocumentais + r.exclusoesEstruturais + r.duplicidades + r.linhasExportadas;
  return {
    fecha: soma === r.censoBruto,
    soma,
    descricao:
      `${r.censoBruto} bruto = ${r.exclusoesDocumentais} documentais + ${r.exclusoesEstruturais} estruturais + ` +
      `${r.duplicidades} duplicidades + ${r.linhasExportadas} exportadas (soma=${soma})`
  };
}
