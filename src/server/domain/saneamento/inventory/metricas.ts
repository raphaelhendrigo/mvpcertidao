/**
 * METRICAS DE AMBIGUIDADE, CLASSIFICACAO E TEMPORALIDADE (Fases 1 e 2).
 *
 * ## Por que este modulo existe
 *
 * A V4 tinha um indicador chamado `registros_ambiguos` que media UMA coisa
 * (classificacoes textuais na categoria `AMBIGUO`) e sugeria OUTRA (ambiguidade
 * do relacionamento por protocolo). Duas fontes de incerteza completamente
 * diferentes sob o mesmo rotulo — e a leitura natural do nome era a errada,
 * porque a ambiguidade do join e a que teria efeito juridico.
 *
 * O mesmo vale para `outliers_temporais`: um unico numero cobria processos fora
 * do escopo declarado, datas futuras implausiveis e datas de transito
 * invertidas. Sao anomalias distintas, com causas distintas e acoes distintas.
 *
 * Aqui cada medida tem NOME PROPRIO, UNIDADE e UNIVERSO declarados. Nenhuma e
 * fixada em codigo: todas sao contadas na execucao.
 */

/** Categorias de anomalia temporal. Cada uma exige acao diferente. */
export const CATEGORIA_TEMPORAL = {
  ANTERIOR_ESCOPO: "OUTLIER_PROCESSO_ANTERIOR_ESCOPO",
  DATA_FUTURA: "OUTLIER_DATA_FUTURA_EXTREMA",
  TRANSITO_INVERTIDO: "DATAS_TRANSITO_INVERTIDAS",
  PENDENTE: "PENDENTE_VALIDACAO_METODOLOGICA"
} as const;

/** Uma medida, com o que e preciso para nao interpreta-la errado. */
export type Medida = {
  nome: string;
  valor: number;
  unidade: string;
  universo: string;
  categoria: string;
  observacao: string;
};

export type EntradaMetricasTemporais = {
  anoInicioDeclarado: number;
  anoAtual: number;
  /** Anos de processo do universo EXPORTADO, uma entrada por linha do grao. */
  anosLinhasProcessuais: readonly (number | null)[];
  /** Anos de processo DISTINTOS no universo exportado. */
  anosProcessosDistintos: ReadonlyMap<string, number | null>;
  /** Anos de processo por linha de julgamento exportada. */
  anosLinhasJulgamento: readonly (number | null)[];
  /** Todas as datas de julgamento exportadas, para detectar futuro extremo. */
  datasJulgamento: readonly (Date | null)[];
  /** Contagem de transitos invertidos, ja apurada pelo agregador. */
  transitosInvertidos: number;
  /** Censo da FONTE: processos anteriores ao inicio declarado (universo total). */
  registrosFonteAnterioresAoEscopo: number;
};

/**
 * Data futura EXTREMA: alem do ano seguinte ao corrente.
 *
 * O limite e generoso de proposito. Uma decisao com data no proximo ano pode ser
 * agendamento legitimo; alem disso, e implausivel e merece conferencia — mas o
 * registro fica, porque implausivel nao e o mesmo que errado.
 */
function ehFuturoExtremo(data: Date, anoAtual: number): boolean {
  return data.getFullYear() > anoAtual + 1;
}

export function medirTemporalidade(e: EntradaMetricasTemporais): Medida[] {
  const anosLinhas = e.anosLinhasProcessuais.filter((a): a is number => a !== null);
  const anosDistintos = [...e.anosProcessosDistintos.values()].filter((a): a is number => a !== null);
  const anosJulg = e.anosLinhasJulgamento.filter((a): a is number => a !== null);

  const datasFuturas = e.datasJulgamento.filter((d): d is Date => d !== null && ehFuturoExtremo(d, e.anoAtual));
  const anosFuturosDistintos = [...new Set(datasFuturas.map((d) => d.getFullYear()))].sort();

  const anteriorEscopo = (a: number) => a < e.anoInicioDeclarado;

  return [
    {
      nome: "registros_fonte_anteriores_1986",
      valor: e.registrosFonteAnterioresAoEscopo,
      unidade: "processos",
      universo: "etce.processo (TODA a fonte, sem filtro de CNPJ)",
      categoria: CATEGORIA_TEMPORAL.ANTERIOR_ESCOPO,
      observacao:
        "Medida na fonte inteira. Nao confundir com o subconjunto que chega ao inventario: " +
        "a maioria pertence a cadastros fora do universo com CNPJ."
    },
    {
      nome: "processos_exportados_anteriores_1986",
      valor: anosDistintos.filter(anteriorEscopo).length,
      unidade: "processos distintos",
      universo: "processos distintos presentes em Processos_Por_CNPJ",
      categoria: CATEGORIA_TEMPORAL.ANTERIOR_ESCOPO,
      observacao: "Processos PRESERVADOS e marcados. Nao se assume erro de digitacao."
    },
    {
      nome: "linhas_processuais_anteriores_1986",
      valor: anosLinhas.filter(anteriorEscopo).length,
      unidade: "linhas do grao",
      universo: "aba Processos_Por_CNPJ",
      categoria: CATEGORIA_TEMPORAL.ANTERIOR_ESCOPO,
      observacao: "Uma linha pode repetir o mesmo processo com papeis diferentes: por isso difere da contagem de processos."
    },
    {
      nome: "linhas_julgamento_anteriores_1986",
      valor: anosJulg.filter(anteriorEscopo).length,
      unidade: "linhas do grao",
      universo: "aba Julgamentos_Por_CNPJ",
      categoria: CATEGORIA_TEMPORAL.ANTERIOR_ESCOPO,
      observacao: "Julgamentos de processos anteriores ao inicio declarado."
    },
    {
      nome: "registros_datas_futuras_extremas",
      valor: datasFuturas.length,
      unidade: "datas",
      universo: "data_decisao, data_inicio_transito e data_fim_transito exportadas",
      categoria: CATEGORIA_TEMPORAL.DATA_FUTURA,
      observacao: `Limite: ano > ${e.anoAtual + 1}. Valores PRESERVADOS e sinalizados.`
    },
    {
      nome: "valores_datas_futuras_extremas",
      valor: anosFuturosDistintos.length,
      unidade: "anos distintos",
      universo: "anos distintos entre as datas futuras extremas",
      categoria: CATEGORIA_TEMPORAL.DATA_FUTURA,
      observacao:
        anosFuturosDistintos.length > 0
          ? `Anos observados: ${anosFuturosDistintos.join(", ")}.`
          : "Nenhuma data futura extrema nesta execucao."
    },
    {
      nome: "datas_transito_invertidas",
      valor: e.transitosInvertidos,
      unidade: "registros de julgamento",
      universo: "aba Julgamentos_Por_CNPJ, linhas com as duas datas preenchidas",
      categoria: CATEGORIA_TEMPORAL.TRANSITO_INVERTIDO,
      observacao:
        "Inicio do transito posterior ao fim, NA FONTE. Registros preservados e marcados DADO CONFLITANTE. " +
        "Corrigir exigiria decidir qual das duas datas esta errada."
    },
    {
      nome: "decisao_metodologica_sobre_anomalias_temporais",
      valor: 0,
      unidade: "decisao",
      universo: "todas as categorias acima",
      categoria: CATEGORIA_TEMPORAL.PENDENTE,
      observacao:
        "PENDENTE_VALIDACAO_METODOLOGICA. Nenhum registro foi descartado, corrigido ou reclassificado por conta propria."
    }
  ];
}

export type EntradaMetricasClassificacao = {
  /** Contagem por categoria da classificacao textual, apurada na execucao. */
  porCategoria: ReadonlyMap<string, number>;
  totalLinhasJulgamento: number;
  /** Ambiguidade do RELACIONAMENTO por protocolo, medida na fonte. */
  itensEmMaisDeUmProcesso: number;
  relacionamentosAmbiguosExportados: number;
};

/**
 * Metricas da classificacao textual.
 *
 * `cobertura_classificacao_textual` responde "de quantos registros o dicionario
 * conseguiu dizer alguma coisa" — e o complemento honesto do numero de alertas,
 * que sozinho sugeriria uma cobertura que nao existe.
 */
export function medirClassificacao(e: EntradaMetricasClassificacao): Medida[] {
  const cat = (nome: string) => e.porCategoria.get(nome) ?? 0;
  const naoAvaliaveis = cat("NAO_AVALIAVEL");
  const semClassificacao = cat("SEM_CLASSIFICACAO");
  const ambiguas = cat("AMBIGUO");
  const alertas = cat("ALERTA_COM_TRANSITO") + cat("ALERTA_SEM_TRANSITO");
  const favoraveis = cat("FAVORAVEL_COM_TRANSITO") + cat("FAVORAVEL_SEM_TRANSITO");
  const reconhecidas = alertas + favoraveis + ambiguas;
  const total = e.totalLinhasJulgamento;
  const cobertura = total === 0 ? 0 : Math.round((reconhecidas / total) * 1000) / 10;

  const universoJulg = "aba Julgamentos_Por_CNPJ";
  const nota = "Rotulo de TRIAGEM sobre texto livre. NAO e decisao juridica.";

  return [
    {
      nome: "classificacoes_nao_avaliaveis",
      valor: naoAvaliaveis,
      unidade: "linhas de julgamento",
      universo: universoJulg,
      categoria: "CLASSIFICACAO_TEXTUAL",
      observacao: "Registro sem resumo nem observacao textual. NUNCA interpretar como regularidade."
    },
    {
      nome: "classificacoes_sem_classificacao",
      valor: semClassificacao,
      unidade: "linhas de julgamento",
      universo: universoJulg,
      categoria: "CLASSIFICACAO_TEXTUAL",
      observacao: "Ha texto, mas nenhum termo do dicionario foi reconhecido. Vocabulario nao coberto, nao ausencia de decisao."
    },
    {
      nome: "classificacoes_textuais_ambiguas",
      valor: ambiguas,
      unidade: "linhas de julgamento",
      universo: universoJulg,
      categoria: "CLASSIFICACAO_TEXTUAL",
      observacao:
        "Categoria AMBIGUO do dicionario textual. NAO confundir com ambiguidade do relacionamento por protocolo — " +
        "sao fontes de incerteza diferentes. " + nota
    },
    {
      nome: "classificacoes_textuais_reconhecidas",
      valor: reconhecidas,
      unidade: "linhas de julgamento",
      universo: universoJulg,
      categoria: "CLASSIFICACAO_TEXTUAL",
      observacao: `Alertas (${alertas}) + favoraveis (${favoraveis}) + ambiguas (${ambiguas}). ${nota}`
    },
    {
      nome: "cobertura_classificacao_textual",
      valor: cobertura,
      unidade: "percentual",
      universo: universoJulg,
      categoria: "CLASSIFICACAO_TEXTUAL",
      observacao:
        `${reconhecidas} de ${total} linhas tiveram algum termo reconhecido. O restante e NAO_AVALIAVEL ou ` +
        "SEM_CLASSIFICACAO. Ler este numero antes de qualquer contagem de alertas."
    },
    {
      nome: "ambiguidades_relacionamento_protocolo",
      valor: e.itensEmMaisDeUmProcesso,
      unidade: "itens de sessao",
      universo: "etce.Resultado_Sessao_Item (TODA a fonte)",
      categoria: "AMBIGUIDADE_RELACIONAMENTO",
      observacao:
        "Itens de sessao que alcancam mais de um processo pelo protocolo. E a ambiguidade com efeito potencial " +
        "sobre atribuicao de julgamento — diferente da ambiguidade TEXTUAL."
    },
    {
      nome: "relacionamentos_ambiguos_exportados",
      valor: e.relacionamentosAmbiguosExportados,
      unidade: "linhas de julgamento",
      universo: universoJulg,
      categoria: "AMBIGUIDADE_RELACIONAMENTO",
      observacao: "Linhas exportadas marcadas DADO CONFLITANTE por atribuicao ambigua."
    }
  ];
}
