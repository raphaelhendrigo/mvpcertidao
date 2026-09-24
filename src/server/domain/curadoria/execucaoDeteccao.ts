/**
 * ESTADO E COBERTURA DE UMA EXECUÇÃO DO DETECTOR (§9.3 do prompt de evolução).
 *
 * Módulo PURO. Aqui moram as regras que decidem **como uma execução termina** —
 * e a razão de existirem separadas do job é que elas são o ponto em que se
 * mente ou não se mente sobre o resultado.
 *
 * A regra central: uma execução só é `CONCLUIDO` quando a leitura chegou ao fim
 * declarado da fonte, sem truncamento, sem lote perdido e sem erro pendente.
 * Qualquer outra coisa é `PARCIAL` — e `PARCIAL` não é uma conclusão pior, é uma
 * afirmação diferente. "Não encontrei nada em 40% da base" não sustenta
 * "não há nada".
 *
 * Nenhuma função deste arquivo faz I/O.
 */

import type { FilaCuradoria } from "./politicaDuplaRevisao";
import type { ModoFonte } from "../fonte/contratoFonte";

export const ESTADOS_EXECUCAO = [
  /** Registrada, ainda sem ler o primeiro lote. */
  "CRIADO",
  "EM_EXECUCAO",
  /** Terminou sem cobrir tudo, e sabe disso. */
  "PARCIAL",
  "CANCELADO",
  "FALHOU",
  /** Cobriu o que a fonte declarou, sem truncar e sem lote perdido. */
  "CONCLUIDO"
] as const;

export type EstadoExecucao = (typeof ESTADOS_EXECUCAO)[number];

/** Estados em que a execução ainda detém o escopo. */
export const ESTADOS_ATIVOS: readonly EstadoExecucao[] = ["CRIADO", "EM_EXECUCAO"];

export function execucaoEstaAtiva(estado: EstadoExecucao): boolean {
  return ESTADOS_ATIVOS.includes(estado);
}

// ---------------------------------------------------------------------------
// Contagens
// ---------------------------------------------------------------------------

/**
 * As seis contagens de um lote.
 *
 * Separadas porque um único "total" não reconcilia nada. Com estas seis, duas
 * identidades ficam verificáveis:
 *
 *   lidos      = elegiveis + rejeitados + comErro
 *   elegiveis  = detectados + duplicados
 *
 * "Rejeitado" é o achado que a triagem recusou (categoria volumosa sem fator
 * agravante); "com erro" é o item que não pôde ser avaliado. Confundir os dois
 * transformaria falha de leitura em decisão de triagem.
 */
export type Contagens = {
  lidos: number;
  elegiveis: number;
  detectados: number;
  duplicados: number;
  rejeitados: number;
  comErro: number;
};

export const CONTAGENS_ZERO: Contagens = {
  lidos: 0,
  elegiveis: 0,
  detectados: 0,
  duplicados: 0,
  rejeitados: 0,
  comErro: 0
};

export function somarContagens(a: Contagens, b: Contagens): Contagens {
  return {
    lidos: a.lidos + b.lidos,
    elegiveis: a.elegiveis + b.elegiveis,
    detectados: a.detectados + b.detectados,
    duplicados: a.duplicados + b.duplicados,
    rejeitados: a.rejeitados + b.rejeitados,
    comErro: a.comErro + b.comErro
  };
}

export type ProblemaDeConsistencia = { codigo: string; mensagem: string };

/**
 * As contagens fecham?
 *
 * Devolve a lista de problemas, vazia quando tudo bate. Não lança: uma execução
 * com contagem inconsistente precisa ser REGISTRADA como inconsistente, não
 * desaparecer numa exceção.
 */
export function conferirContagens(c: Contagens): ProblemaDeConsistencia[] {
  const problemas: ProblemaDeConsistencia[] = [];

  const somaDeLidos = c.elegiveis + c.rejeitados + c.comErro;
  if (somaDeLidos !== c.lidos) {
    problemas.push({
      codigo: "LIDOS_NAO_FECHAM",
      mensagem:
        `lidos=${c.lidos} difere de elegiveis+rejeitados+comErro=${somaDeLidos}. ` +
        "Algum item foi lido e nao classificado, ou classificado duas vezes."
    });
  }

  const somaDeElegiveis = c.detectados + c.duplicados;
  if (somaDeElegiveis !== c.elegiveis) {
    problemas.push({
      codigo: "ELEGIVEIS_NAO_FECHAM",
      mensagem:
        `elegiveis=${c.elegiveis} difere de detectados+duplicados=${somaDeElegiveis}. ` +
        "Um achado elegivel ou vira caso novo ou reencontra um existente."
    });
  }

  for (const [nome, valor] of Object.entries(c)) {
    if (valor < 0) {
      problemas.push({ codigo: "CONTAGEM_NEGATIVA", mensagem: `${nome} negativo (${valor}).` });
    }
  }

  return problemas;
}

// ---------------------------------------------------------------------------
// Cobertura
// ---------------------------------------------------------------------------

export type Cobertura = {
  /** Quantos a fonte declarou existir no recorte. `null` = não se sabe. */
  totalDeclarado: number | null;
  lidos: number;
  /** Fração coberta, 0 a 1. `null` quando o denominador não é conhecido. */
  fracao: number | null;
  /** A execução alcançou o fim do recorte declarado? */
  completa: boolean;
  explicacao: string;
};

/**
 * Avalia a cobertura.
 *
 * DENOMINADOR DESCONHECIDO NÃO VIRA 100%. Quando a fonte não declara o total,
 * `fracao` é `null` e `completa` é `false`: ter lido tudo o que apareceu não é
 * o mesmo que ter lido tudo o que existe, e essa distinção é o que separa
 * "não consta" de "não coberto".
 */
export function avaliarCobertura(totalDeclarado: number | null, lidos: number, truncado: boolean): Cobertura {
  if (truncado) {
    return {
      totalDeclarado,
      lidos,
      fracao: totalDeclarado && totalDeclarado > 0 ? Math.min(1, lidos / totalDeclarado) : null,
      completa: false,
      explicacao:
        "A execucao atingiu um limite (teto de casos ou de lotes) e parou antes do fim do recorte. " +
        "O que ficou de fora nao foi avaliado."
    };
  }

  if (totalDeclarado === null) {
    return {
      totalDeclarado: null,
      lidos,
      fracao: null,
      completa: false,
      explicacao:
        "A fonte nao declarou quantos registros existem no recorte. Ter lido tudo o que apareceu " +
        "NAO e o mesmo que ter lido tudo o que existe: a cobertura fica desconhecida."
    };
  }

  if (totalDeclarado === 0) {
    return {
      totalDeclarado: 0,
      lidos,
      // Denominador zero e "nao calculavel", nunca 100%.
      fracao: null,
      completa: true,
      explicacao: "O recorte declarado esta vazio: nao ha o que cobrir, e nao ha percentual a calcular."
    };
  }

  const fracao = Math.min(1, lidos / totalDeclarado);
  if (lidos >= totalDeclarado) {
    return {
      totalDeclarado,
      lidos,
      fracao,
      completa: true,
      explicacao: `Cobertura completa do recorte declarado (${lidos}/${totalDeclarado}).`
    };
  }

  return {
    totalDeclarado,
    lidos,
    fracao,
    completa: false,
    explicacao:
      `Cobertura PARCIAL: ${lidos} de ${totalDeclarado} registros declarados ` +
      `(${(fracao * 100).toFixed(1)}%). O restante nao foi avaliado.`
  };
}

// ---------------------------------------------------------------------------
// Desfecho
// ---------------------------------------------------------------------------

export type ContextoDesfechoExecucao = {
  contagens: Contagens;
  totalDeclarado: number | null;
  truncado: boolean;
  cancelamentoSolicitado: boolean;
  /** Erro fatal que interrompeu a execução, se houve. */
  erroFatal: string | null;
  /** Sequências de lote confirmadas, em ordem de chegada. */
  lotesConfirmados: readonly number[];
};

export type DesfechoExecucao = {
  estado: EstadoExecucao;
  cobertura: Cobertura;
  problemas: readonly ProblemaDeConsistencia[];
  motivo: string;
};

/**
 * Há salto na sequência de lotes?
 *
 * Um lote perdido significa que um pedaço da fonte foi lido e não confirmado. A
 * execução pode até ter "terminado", mas não cobriu o que diz ter coberto.
 */
export function detectarLotePerdido(lotes: readonly number[]): ProblemaDeConsistencia | null {
  if (lotes.length === 0) return null;
  const ordenados = [...lotes].sort((a, b) => a - b);
  for (let i = 0; i < ordenados.length; i += 1) {
    if (ordenados[i] !== i + 1) {
      return {
        codigo: "LOTE_PERDIDO",
        mensagem:
          `A sequencia de lotes salta em ${i + 1} (encontrado ${ordenados[i]}). ` +
          "Um lote foi lido e nao confirmado: parte do recorte nao esta avaliada."
      };
    }
  }
  return null;
}

/**
 * Decide como a execução termina.
 *
 * A ordem das checagens importa: erro e cancelamento vêm antes da cobertura,
 * porque uma execução cancelada no último lote ainda é cancelada, mesmo que
 * tenha lido tudo. Chamar isso de concluída apagaria a informação de que alguém
 * mandou parar.
 */
export function decidirDesfecho(ctx: ContextoDesfechoExecucao): DesfechoExecucao {
  const cobertura = avaliarCobertura(ctx.totalDeclarado, ctx.contagens.lidos, ctx.truncado);
  const problemas = [...conferirContagens(ctx.contagens)];

  const lotePerdido = detectarLotePerdido(ctx.lotesConfirmados);
  if (lotePerdido) problemas.push(lotePerdido);

  if (ctx.erroFatal !== null) {
    return {
      estado: "FALHOU",
      cobertura,
      problemas,
      motivo:
        `A execucao parou por erro: ${ctx.erroFatal}. O que foi confirmado ate o ultimo checkpoint ` +
        "permanece valido e a retomada continua dali."
    };
  }

  if (ctx.cancelamentoSolicitado) {
    return {
      estado: "CANCELADO",
      cobertura,
      problemas,
      motivo:
        "Cancelamento pedido por um operador. A execucao parou no limite de lote seguinte, com " +
        "checkpoint gravado — nenhum lote ficou pela metade."
    };
  }

  if (problemas.length > 0) {
    return {
      estado: "PARCIAL",
      cobertura,
      problemas,
      motivo:
        "A execucao terminou com inconsistencia de contagem ou lote perdido. Nao pode ser " +
        `apresentada como concluida: ${problemas.map((p) => p.codigo).join(", ")}.`
    };
  }

  if (!cobertura.completa) {
    return { estado: "PARCIAL", cobertura, problemas, motivo: cobertura.explicacao };
  }

  return {
    estado: "CONCLUIDO",
    cobertura,
    problemas,
    motivo: `Execucao concluida. ${cobertura.explicacao}`
  };
}

// ---------------------------------------------------------------------------
// Procedência
// ---------------------------------------------------------------------------

/**
 * Procedência copiada da fonte no início da execução.
 *
 * Copiada, e não referenciada: o `.env` muda entre execuções, e "a fonte estava
 * atualizada?" precisa ser uma pergunta sobre aquele momento, não sobre a
 * configuração de hoje.
 */
export type ProcedenciaExecucao = {
  modoFonte: ModoFonte;
  snapshotId: string | null;
  ambiente: string;
  databaseVerificado: string | null;
  esquemaVersao: string | null;
  mecanismo: string;
  atualizadaEm: string | null;
  qualidadeAtualidade: string;
  limitacoes: readonly string[];
  versaoRegras: string;
};

export type PedidoExecucao = {
  escopo: string;
  fila: FilaCuradoria;
  procedencia: ProcedenciaExecucao;
  executor: string;
};

export const CODIGOS_RECUSA_EXECUCAO = [
  "MODO_NAO_PRODUZ_OPERACAO",
  "SNAPSHOT_AUSENTE",
  "ESCOPO_INVALIDO",
  "SNAPSHOT_REAL_SO_PRODUZ_PILOTO",
  "PILOTO_REAL_EXIGE_SNAPSHOT_REAL"
] as const;

export type CodigoRecusaExecucao = (typeof CODIGOS_RECUSA_EXECUCAO)[number];

export type AvaliacaoPedidoExecucao =
  | { permitido: true; avisos: readonly string[] }
  | { permitido: false; codigo: CodigoRecusaExecucao; mensagem: string };

const PADRAO_ESCOPO = /^[a-z0-9][a-z0-9:._-]{2,79}$/;

/**
 * Um pedido de execução é aceitável?
 *
 * A regra que mais importa: **a fila `OPERACAO` só recebe caso quando o modo é
 * a réplica autorizada.** Produzir caso de operação a partir de `demo` faria
 * dado sintético entrar na fila onde os revisores decidem para valer — e a
 * decisão sairia com a mesma aparência de uma decisão sobre dado real.
 */
export function avaliarPedidoExecucao(pedido: PedidoExecucao): AvaliacaoPedidoExecucao {
  if (!PADRAO_ESCOPO.test(pedido.escopo)) {
    return {
      permitido: false,
      codigo: "ESCOPO_INVALIDO",
      mensagem:
        "O escopo aceita letras minusculas, digitos, dois-pontos, ponto, hifen e sublinhado, " +
        "com 3 a 80 caracteres. Ele e a unidade de exclusividade: um escopo mal formado faria " +
        "duas execucoes do mesmo recorte rodarem juntas."
    };
  }

  /**
   * SNAPSHOT REAL e PILOTO REAL andam juntos, nas duas direções.
   *
   * Um caso do snapshot congelado na fila `OPERACAO` seria decidido e contado
   * como operação sobre a base viva; um caso da fila `PILOTO_REAL` vindo de
   * outra fonte levaria a faixa "dados reais em snapshot" para um dado que não
   * é esse. A recusa vem antes de qualquer outra regra.
   */
  if (pedido.procedencia.modoFonte === "snapshot_real" && pedido.fila !== "PILOTO_REAL") {
    return {
      permitido: false,
      codigo: "SNAPSHOT_REAL_SO_PRODUZ_PILOTO",
      mensagem:
        `O modo snapshot_real so alimenta a fila PILOTO_REAL (pedido: ${pedido.fila}). ` +
        "Um caso do snapshot congelado nunca e rotulado como OPERACAO."
    };
  }
  if (pedido.fila === "PILOTO_REAL" && pedido.procedencia.modoFonte !== "snapshot_real") {
    return {
      permitido: false,
      codigo: "PILOTO_REAL_EXIGE_SNAPSHOT_REAL",
      mensagem: `A fila PILOTO_REAL so recebe caso do modo snapshot_real (recebido: ${pedido.procedencia.modoFonte}).`
    };
  }
  if (pedido.fila === "PILOTO_REAL" && !pedido.procedencia.snapshotId) {
    return {
      permitido: false,
      codigo: "SNAPSHOT_AUSENTE",
      mensagem: "A fila PILOTO_REAL exige snapshot identificado: sem ele nao ha procedencia para o caso."
    };
  }

  if (pedido.fila === "OPERACAO" && pedido.procedencia.modoFonte === "demo") {
    return {
      permitido: false,
      codigo: "MODO_NAO_PRODUZ_OPERACAO",
      mensagem:
        "A fila OPERACAO so recebe caso produzido a partir da replica autorizada. Em modo demo os " +
        "dados sao sinteticos, e um caso sintetico na fila de operacao seria decidido como se fosse " +
        "real. Use a fila INVESTIGACAO_REGRA para treinamento."
    };
  }

  if (pedido.fila === "OPERACAO" && !pedido.procedencia.snapshotId) {
    return {
      permitido: false,
      codigo: "SNAPSHOT_AUSENTE",
      mensagem:
        "A fila OPERACAO exige snapshot identificado. Sem ele nao ha como dizer DE QUAL versao da " +
        "fonte o caso nasceu, e a publicacao futura ficaria sem procedencia."
    };
  }

  const avisos: string[] = [];
  if (pedido.procedencia.mecanismo === "DESCONHECIDO") {
    avisos.push(
      "O mecanismo de atualizacao da fonte nao foi confirmado com o DBA. Os casos nascem com " +
        "atualidade DESCONHECIDA, e isso bloqueia a publicacao — corretamente."
    );
  }
  if (pedido.procedencia.limitacoes.length > 0) {
    avisos.push(`Limitacoes de cobertura declaradas: ${pedido.procedencia.limitacoes.join("; ")}`);
  }

  return { permitido: true, avisos };
}
