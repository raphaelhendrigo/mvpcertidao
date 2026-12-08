/**
 * INDICADORES OPERACIONAIS DA CURADORIA (§11 do prompt de evolução).
 *
 * Módulo PURO. Ele existe separado da consulta por um motivo específico: a
 * parte perigosa dos indicadores não é somar, é **o que se afirma com a soma**.
 *
 * AS TRÊS REGRAS QUE ESTE ARQUIVO FAZ CUMPRIR
 *
 * 1. DENOMINADOR ZERO É "NÃO CALCULÁVEL", NUNCA 100%. Uma tela que mostra
 *    "100% de conferência" porque nenhum caso chegou a exigir conferência é
 *    pior do que uma tela vazia: ela afirma qualidade onde não houve medida.
 *
 * 2. ESCALONAMENTO NÃO É DIVERGÊNCIA. O estado persistido é o mesmo
 *    (`DIVERGENTE`) para revisores que discordaram e para revisores que
 *    concordaram em pedir orientação. Qualquer taxa calculada sobre o estado
 *    contaria pedido de orientação como conflito. A distinção vem da trilha, e
 *    os dois números saem separados.
 *
 * 3. NÃO SE INVENTA ACURÁCIA, PRODUTIVIDADE NEM GANHO DE QUALIDADE. Não há
 *    função aqui que produza esses números, porque não há amostra que os
 *    sustente. "Casos por hora" mede pressa, não qualidade, e a única
 *    interpretação honesta de um aumento é "alguém está decidindo mais rápido".
 *
 * Tempo: a diferença entre ESPERA e TEMPO ATIVO só é calculável quando existe
 * marca de início de trabalho. Onde não existe, o indicador se declara como
 * idade na fila — que é outra coisa, e é dito.
 */

import type { EstadoCaso } from "./estadosCaso";
import type { FilaCuradoria } from "./politicaDuplaRevisao";

/**
 * Valor que pode não ser calculável.
 *
 * `null` com motivo, em vez de `0` ou `100`: um zero silencioso vira "nenhum
 * problema" na leitura de quem olha rápido, e um cem vira "tudo certo".
 */
export type ValorOpcional =
  | { calculavel: true; valor: number }
  | { calculavel: false; motivo: string };

export function naoCalculavel(motivo: string): ValorOpcional {
  return { calculavel: false, motivo };
}

/**
 * Divisão que recusa denominador zero.
 *
 * É o coração da regra 1. Toda razão desta tela passa por aqui.
 */
export function razao(numerador: number, denominador: number, oQueEh: string): ValorOpcional {
  if (denominador === 0) {
    return naoCalculavel(
      `Nao calculavel: nenhum caso entrou no denominador de ${oQueEh}. ` +
        "Sem base de comparacao, qualquer percentual seria inventado."
    );
  }
  if (denominador < 0 || numerador < 0) {
    return naoCalculavel("Nao calculavel: contagem negativa indica erro de agregacao.");
  }
  return { calculavel: true, valor: numerador / denominador };
}

// ---------------------------------------------------------------------------
// Entrada
// ---------------------------------------------------------------------------

export type ContagemPorEstado = { estado: EstadoCaso; total: number };
export type ContagemPorAssunto = { assunto: string; total: number };

export type EntradaIndicadores = {
  fila: FilaCuradoria;
  porEstado: readonly ContagemPorEstado[];
  porAssunto: readonly ContagemPorAssunto[];
  /** Casos reservados pelo próprio usuário, agora. */
  minhaFila: number;
  /** Casos sem reserva, disponíveis para assumir. */
  filaDisponivel: number;
  /**
   * Casos em `DIVERGENTE` por natureza, reconstruída da TRILHA.
   * Ver a regra 2 no cabeçalho.
   */
  divergenciaReal: number;
  escalonamento: number;
  /** Idade em horas do caso aberto mais antigo, por estado. */
  idadeMaximaHorasPorEstado: readonly { estado: EstadoCaso; horas: number | null }[];
  decisoesUltimos7Dias: number;
  reaberturasUltimos7Dias: number;
  publicacoesUltimos7Dias: number;
  /** Casos que chegaram a `VALIDADO` alguma vez, para o denominador. */
  casosQueChegaramAValidado: number;
  casosPublicados: number;
};

// ---------------------------------------------------------------------------
// Saída
// ---------------------------------------------------------------------------

export type Indicador = {
  chave: string;
  rotulo: string;
  /** O que este número é, em uma frase. Vai para a tela, não para o código. */
  significado: string;
  valor: number | null;
  /** Quando é razão: o denominador explícito. */
  denominador: number | null;
  percentual: ValorOpcional | null;
};

export type PainelIndicadores = {
  fila: FilaCuradoria;
  /** `true` quando a fila não é a de operação. A tela avisa em destaque. */
  ehFilaDeTreinamento: boolean;
  avisos: readonly string[];
  indicadores: readonly Indicador[];
  porEstado: readonly ContagemPorEstado[];
  porAssunto: readonly ContagemPorAssunto[];
  idadePorEstado: readonly { estado: EstadoCaso; horas: number | null }[];
};

function contar(porEstado: readonly ContagemPorEstado[], estados: readonly EstadoCaso[]): number {
  return porEstado.filter((e) => estados.includes(e.estado)).reduce((s, e) => s + e.total, 0);
}

/**
 * Monta o painel.
 *
 * Nenhum indicador aqui mede desempenho de pessoa. Isso é deliberado: a §11 e o
 * manual do supervisor dizem que casos por hora não é indicador de qualidade, e
 * um painel que exibisse ranking por revisor mudaria o comportamento medido —
 * as duas pessoas passariam a decidir mais rápido, que é exatamente o oposto do
 * que a dupla revisão existe para conseguir.
 */
export function montarPainel(entrada: EntradaIndicadores): PainelIndicadores {
  const total = entrada.porEstado.reduce((s, e) => s + e.total, 0);
  const emAberto = contar(entrada.porEstado, [
    "NOVO",
    "EM_ANALISE",
    "AGUARDANDO_EVIDENCIA",
    "AGUARDANDO_CONFERENCIA",
    "DIVERGENTE",
    "REABERTO"
  ]);
  const aguardandoConferencia = contar(entrada.porEstado, ["AGUARDANDO_CONFERENCIA"]);
  const aguardandoEvidencia = contar(entrada.porEstado, ["AGUARDANDO_EVIDENCIA"]);
  const validados = contar(entrada.porEstado, ["VALIDADO"]);
  const publicados = contar(entrada.porEstado, ["PUBLICADO_NA_CAMADA_CURADA"]);

  const avisos: string[] = [];
  if (entrada.fila !== "OPERACAO") {
    avisos.push(
      `Estes numeros sao da fila ${entrada.fila}, que NAO e a de operacao. Eles medem treinamento ` +
        "ou investigacao de regra, e nao o trabalho sobre dados reais."
    );
  }
  if (total === 0) {
    avisos.push(
      "A fila esta vazia. Isto NAO significa que nao ha problemas na base: significa que nenhum " +
        "caso foi detectado e colocado aqui."
    );
  }

  const indicadores: Indicador[] = [
    {
      chave: "total",
      rotulo: "Casos na fila",
      significado: "Todos os casos desta fila, em qualquer estado.",
      valor: total,
      denominador: null,
      percentual: null
    },
    {
      chave: "em-aberto",
      rotulo: "Em aberto",
      significado: "Casos que ainda esperam alguma acao humana.",
      valor: emAberto,
      denominador: total,
      percentual: razao(emAberto, total, "casos na fila")
    },
    {
      chave: "minha-fila",
      rotulo: "Reservados por mim",
      significado: "Casos que voce assumiu e ainda nao concluiu.",
      valor: entrada.minhaFila,
      denominador: null,
      percentual: null
    },
    {
      chave: "fila-disponivel",
      rotulo: "Disponiveis para assumir",
      significado: "Casos sem reserva ativa, prontos para alguem assumir.",
      valor: entrada.filaDisponivel,
      denominador: null,
      percentual: null
    },
    {
      chave: "aguardando-conferencia",
      rotulo: "Aguardando conferencia",
      significado: "Ja tem a primeira decisao e esperam a segunda pessoa.",
      valor: aguardandoConferencia,
      denominador: emAberto,
      percentual: razao(aguardandoConferencia, emAberto, "casos em aberto")
    },
    {
      chave: "aguardando-evidencia",
      rotulo: "Aguardando evidencia",
      significado: "Parados porque falta documento ou acesso, e nao porque falta gente.",
      valor: aguardandoEvidencia,
      denominador: emAberto,
      percentual: razao(aguardandoEvidencia, emAberto, "casos em aberto")
    },
    {
      /**
       * DIVERGENCIA REAL e ESCALONAMENTO sao DOIS indicadores, e nao um.
       * Ver a regra 2 no cabecalho deste arquivo.
       */
      chave: "divergencia-real",
      rotulo: "Divergencia entre revisores",
      significado:
        "Os dois revisores decidiram e NAO concordaram. E aqui que mora o risco de fusao indevida.",
      valor: entrada.divergenciaReal,
      denominador: emAberto,
      percentual: razao(entrada.divergenciaReal, emAberto, "casos em aberto")
    },
    {
      chave: "escalonamento",
      rotulo: "Aguardando orientacao da supervisao",
      significado:
        "Os revisores CONCORDARAM em pedir orientacao. Nao e conflito, e pedido de apoio — " +
        "contar isto como divergencia inflaria a taxa de conflito sem que houvesse nenhum.",
      valor: entrada.escalonamento,
      denominador: emAberto,
      percentual: razao(entrada.escalonamento, emAberto, "casos em aberto")
    },
    {
      chave: "validados",
      rotulo: "Validados, aguardando publicacao",
      significado: "Decisao concluida; ainda nao foram publicados na camada curada.",
      valor: validados,
      denominador: null,
      percentual: null
    },
    {
      chave: "publicados",
      rotulo: "Publicados na camada curada",
      significado: "Conteudo aprovado por decisao humana e vigente.",
      valor: publicados,
      denominador: null,
      percentual: null
    },
    {
      chave: "decisoes-7d",
      rotulo: "Decisoes nos ultimos 7 dias",
      significado:
        "Volume de trabalho registrado. NAO e indicador de qualidade: decidir mais rapido nao e " +
        "decidir melhor.",
      valor: entrada.decisoesUltimos7Dias,
      denominador: null,
      percentual: null
    },
    {
      chave: "reaberturas-7d",
      rotulo: "Reaberturas nos ultimos 7 dias",
      significado:
        "Casos publicados que voltaram para reanalise. Uma reabertura nao e erro do revisor: " +
        "pode ser evidencia nova.",
      valor: entrada.reaberturasUltimos7Dias,
      denominador: entrada.publicacoesUltimos7Dias,
      percentual: razao(
        entrada.reaberturasUltimos7Dias,
        entrada.publicacoesUltimos7Dias,
        "publicacoes no mesmo periodo"
      )
    },
    {
      chave: "taxa-publicacao",
      rotulo: "Publicados sobre validados",
      significado:
        "Dos casos que chegaram a VALIDADO, quantos foram efetivamente publicados. Um numero baixo " +
        "costuma indicar fonte sem atualidade confirmada, e nao trabalho parado.",
      valor: entrada.casosPublicados,
      denominador: entrada.casosQueChegaramAValidado,
      percentual: razao(
        entrada.casosPublicados,
        entrada.casosQueChegaramAValidado,
        "casos que chegaram a VALIDADO"
      )
    }
  ];

  return {
    fila: entrada.fila,
    ehFilaDeTreinamento: entrada.fila !== "OPERACAO",
    avisos,
    indicadores,
    porEstado: entrada.porEstado,
    porAssunto: entrada.porAssunto,
    idadePorEstado: entrada.idadeMaximaHorasPorEstado
  };
}

// ---------------------------------------------------------------------------
// Detecção
// ---------------------------------------------------------------------------

export type ResumoDeteccao = {
  /** Execução mais recente, se houver. */
  ultimaExecucao: {
    id: string;
    estado: string;
    escopo: string;
    modoFonte: string;
    encerradaEm: string | null;
    lidos: number;
    detectados: number;
    totalDeclarado: number | null;
  } | null;
  cobertura: ValorOpcional;
  /** A fonte sustenta conclusão negativa? Vem do contrato de fonte. */
  atualidadeSustentaConclusao: boolean;
  atualidadeExplicacao: string;
  avisos: readonly string[];
};

/**
 * Resume a última execução para o painel.
 *
 * `PARCIAL` e `CANCELADO` produzem aviso em texto, e não só uma cor: a §11 pede
 * que a tela funcione para quem não distingue cores, e "amarelo" não diz a
 * ninguém que 40% da base não foi avaliada.
 */
export function resumirDeteccao(entrada: {
  ultimaExecucao: ResumoDeteccao["ultimaExecucao"];
  atualidadeSustentaConclusao: boolean;
  atualidadeExplicacao: string;
}): ResumoDeteccao {
  const avisos: string[] = [];
  const e = entrada.ultimaExecucao;

  if (!e) {
    return {
      ultimaExecucao: null,
      cobertura: naoCalculavel(
        "Nenhuma execucao do detector foi registrada. A fila nao tem procedencia automatica."
      ),
      atualidadeSustentaConclusao: entrada.atualidadeSustentaConclusao,
      atualidadeExplicacao: entrada.atualidadeExplicacao,
      avisos: [
        "O detector nunca rodou nesta instalacao. Uma fila vazia aqui significa 'nada foi " +
          "procurado', e nao 'nada foi encontrado'."
      ]
    };
  }

  if (e.estado === "PARCIAL") {
    avisos.push(
      "A ultima execucao terminou PARCIAL: parte do recorte nao foi avaliada. O que nao aparece na " +
        "fila pode simplesmente nao ter sido lido."
    );
  }
  if (e.estado === "CANCELADO") {
    avisos.push("A ultima execucao foi CANCELADA por um operador antes de cobrir o recorte.");
  }
  if (e.estado === "FALHOU") {
    avisos.push(
      "A ultima execucao FALHOU. O que foi confirmado ate o checkpoint permanece valido, e a " +
        "retomada continua dali."
    );
  }
  if (e.modoFonte === "demo") {
    avisos.push(
      "A ultima execucao rodou em modo DEMO: os casos sao sinteticos e nao sustentam nenhuma " +
        "conclusao sobre a realidade cadastral."
    );
  }
  if (!entrada.atualidadeSustentaConclusao) {
    avisos.push(
      `Atualidade da fonte insuficiente para conclusao negativa: ${entrada.atualidadeExplicacao}`
    );
  }

  return {
    ultimaExecucao: e,
    cobertura:
      e.totalDeclarado === null || e.totalDeclarado === 0
        ? naoCalculavel(
            "A fonte nao declarou o total do recorte. Ter lido tudo o que apareceu nao e o mesmo " +
              "que ter lido tudo o que existe."
          )
        : { calculavel: true, valor: Math.min(1, e.lidos / e.totalDeclarado) },
    atualidadeSustentaConclusao: entrada.atualidadeSustentaConclusao,
    atualidadeExplicacao: entrada.atualidadeExplicacao,
    avisos
  };
}
