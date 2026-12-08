/**
 * POLÍTICA DE DUPLA REVISÃO (§10.3 do prompt de evolução).
 *
 * >>> PROPOSTA OPERACIONAL, SUJEITA À HOMOLOGAÇÃO DA COORDENADORIA PROCESSUAL.
 * >>> Os valores aqui são a configuração inicial CONSERVADORA do piloto. Não são
 * >>> regra homologada e não devem ser apresentados como tal.
 *
 * O PROBLEMA que a política resolve: sem ela, "duas revisões" viraria uma
 * convenção que alguém desliga sob pressão de fila. Aqui a exigência é uma
 * função pura e testada — e reduzi-la exige alterar código revisado, não mudar
 * um hábito.
 *
 * O ponto mais importante: a §10.3 proíbe reduzir a exigência de revisão com
 * base em produtividade. Por isso `exigeDoisUsuarios` NÃO recebe nenhum
 * parâmetro de volume, prazo ou tamanho de fila. A informação sequer chega aqui.
 *
 * Módulo PURO: sem I/O.
 */

import { decisoesConcordam, type EntradaDecisao, type RodadaDecisao } from "./decisoes";
import type { EstadoCaso, MotivoTransicao } from "./estadosCaso";

/** Natureza da alteração que a decisão produziria. */
export const ACOES_SEMANTICAS = [
  /** Afirmar que dois cadastros são a mesma entidade. */
  "FUSAO_IDENTIDADE",
  /** Afirmar que cadastros tratados como um são entidades distintas. */
  "SEPARACAO_IDENTIDADE",
  /** Associar um CNPJ a um cadastro que estava sem identificador. */
  "ASSOCIACAO_CNPJ_AUSENTE",
  /** Trocar um identificador existente por outro. */
  "TROCA_IDENTIFICADOR",
  /** Incluir vínculo entre entidade e processo. */
  "INCLUSAO_VINCULO",
  /** Remover vínculo entre entidade e processo. */
  "REMOCAO_VINCULO",
  /** Gerar representação normalizada derivada, preservando o original. */
  "NORMALIZACAO_REPRESENTACIONAL",
  /** Classificação sem efeito sobre identidade ou vínculo. */
  "CLASSIFICACAO_BAIXO_IMPACTO"
] as const;

export type AcaoSemantica = (typeof ACOES_SEMANTICAS)[number];

/**
 * Filas separadas (§9.2). Amostra-ouro não se mistura com operação.
 *
 * `PILOTO_REAL` recebe casos do SNAPSHOT real congelado (modo `snapshot_real`)
 * e existe só no banco isolado do piloto. Não é `OPERACAO`: decidir ali não
 * alcança a certidão oficial, e a separação impede que um caso do piloto seja
 * contado, exibido ou publicado como se fosse da operação.
 */
export const FILAS_CURADORIA = ["OPERACAO", "AMOSTRA_OURO", "INVESTIGACAO_REGRA", "PILOTO_REAL"] as const;
export type FilaCuradoria = (typeof FILAS_CURADORIA)[number];

/**
 * Ações que sempre exigem dois usuários distintos, conforme §10.3.
 * `NORMALIZACAO_REPRESENTACIONAL` e `CLASSIFICACAO_BAIXO_IMPACTO` ficam de fora.
 */
const ACOES_COM_DUPLA_REVISAO_OBRIGATORIA: readonly AcaoSemantica[] = [
  "FUSAO_IDENTIDADE",
  "SEPARACAO_IDENTIDADE",
  "ASSOCIACAO_CNPJ_AUSENTE",
  "TROCA_IDENTIFICADOR",
  "INCLUSAO_VINCULO",
  "REMOCAO_VINCULO"
];

export type ContextoExigencia = {
  acao: AcaoSemantica;
  /**
   * A alteração é capaz de mudar o resultado da pesquisa da certidão?
   * Cláusula final da §10.3: qualquer alteração assim exige dois usuários,
   * mesmo que a ação em si pareça de baixo impacto.
   */
  afetaResultadoDaCertidao: boolean;
  fila: FilaCuradoria;
};

export type ExigenciaRevisao = {
  exigeDoisUsuarios: boolean;
  motivo: string;
};

export function exigeDoisUsuarios(contexto: ContextoExigencia): ExigenciaRevisao {
  if (ACOES_COM_DUPLA_REVISAO_OBRIGATORIA.includes(contexto.acao)) {
    return {
      exigeDoisUsuarios: true,
      motivo: `A acao ${contexto.acao} altera identidade ou vinculo e exige dois usuarios distintos.`
    };
  }

  if (contexto.afetaResultadoDaCertidao) {
    return {
      exigeDoisUsuarios: true,
      motivo:
        "A alteracao e capaz de mudar o resultado da pesquisa da certidao; exige dois usuarios " +
        "distintos ainda que a acao em si seja de baixo impacto."
    };
  }

  if (contexto.fila === "AMOSTRA_OURO") {
    return {
      exigeDoisUsuarios: true,
      motivo: "Casos da amostra-ouro recebem revisao independente por definicao do protocolo."
    };
  }

  /**
   * PILOTO REAL: TODA decisão passa por dupla revisão.
   *
   * O piloto existe para medir a dupla revisão sobre caso real. Deixar uma
   * classificação "de baixo impacto" sair com uma pessoa só faria o piloto
   * medir menos do que diz — e as 714 revisões legadas, sem revisor nem
   * aprovador identificados, mostram exatamente o que se perde assim.
   */
  if (contexto.fila === "PILOTO_REAL") {
    return {
      exigeDoisUsuarios: true,
      motivo: "Piloto real: toda decisao exige conferencia independente por outra pessoa."
    };
  }

  return {
    exigeDoisUsuarios: false,
    motivo: `A acao ${contexto.acao} nao altera identidade nem vinculo e nao afeta a certidao.`
  };
}

/**
 * §10.3: na amostra-ouro, ocultar o voto do primeiro revisor até o segundo
 * concluir; na validação científica, ocultar o score/rótulo do robô para reduzir
 * viés de automação. Quem registra QUANDO foi revelado é a camada de auditoria.
 */
export function deveOcultarPrimeiroVoto(fila: FilaCuradoria): boolean {
  // No piloto real a conferência é INDEPENDENTE: quem confere não vê o voto do
  // primeiro revisor antes de registrar o seu. Mostrar antes transformaria a
  // conferência em "concordo", e a taxa de concordância mediria ancoragem.
  return fila === "AMOSTRA_OURO" || fila === "PILOTO_REAL";
}

export function deveOcultarSinalDoRobo(fila: FilaCuradoria): boolean {
  return fila === "AMOSTRA_OURO";
}

/**
 * POR QUE UM CASO ESTA EM `DIVERGENTE`.
 *
 * `DIVERGENTE` acumula duas situacoes que NAO sao a mesma coisa:
 *
 *   - DIVERGENCIA: os revisores chegaram a conclusoes incompativeis;
 *   - ESCALONAMENTO: os dois concordaram que a decisao excede a alcada deles e
 *     pediram orientacao. Nao houve discordancia nenhuma.
 *
 * `avaliarConferencia` ja distingue os dois NO MOMENTO da conferencia, mas essa
 * informacao morria ali: o estado persistido e `DIVERGENTE` nos dois casos.
 * Quem abrisse a fila depois via "divergencia" onde havia um pedido de
 * orientacao — e uma taxa de divergencia calculada sobre esse estado contaria
 * escalonamentos como conflito entre os revisores.
 *
 * A classificacao e RECONSTRUIDA a partir das decisoes registradas, e nao
 * guardada num campo proprio, porque a trilha e append-only: o que ela diz e a
 * fonte, e um campo paralelo poderia divergir dela.
 */
export type NaturezaPendencia = "ESCALONAMENTO" | "DIVERGENCIA";

export function naturezaDaPendencia(
  decisoes: readonly { rodada: RodadaDecisao; resultado: EntradaDecisao["resultado"] }[]
): NaturezaPendencia | null {
  const deRevisao = decisoes.filter((d) => d.rodada === "PRIMEIRA" || d.rodada === "CONFERENCIA");
  if (deRevisao.length === 0) return null;
  return deRevisao.every((d) => d.resultado === "ENCAMINHAR_SUPERVISAO") ? "ESCALONAMENTO" : "DIVERGENCIA";
}

export type CodigoRecusaConferencia = "MESMO_USUARIO" | "PRIMEIRA_DECISAO_AUSENTE";

export type ResultadoConferencia =
  | {
      tipo: "CONCORDANCIA" | "DIVERGENCIA" | "ESCALONAMENTO" | "EVIDENCIA_PENDENTE";
      estadoAlvo: EstadoCaso;
      motivoTransicao: MotivoTransicao;
      explicacao: string;
    }
  | { tipo: "RECUSADA"; codigo: CodigoRecusaConferencia; mensagem: string };

export type DecisaoComAutor = {
  autorUsuarioId: number;
  decisao: EntradaDecisao;
};

/**
 * Avalia a segunda revisão e devolve o estado alvo, pronto para ser submetido à
 * máquina de estados. Não persiste nada e não decide autorização — a segregação
 * de funções é checada em `capacidades.autorizarNoCaso`. A checagem de mesmo
 * usuário é repetida aqui de propósito: é barata, e uma falha de autorização a
 * montante não deve conseguir produzir uma conferência inválida.
 */
export function avaliarConferencia(
  primeira: DecisaoComAutor | null,
  segunda: DecisaoComAutor
): ResultadoConferencia {
  if (!primeira) {
    return {
      tipo: "RECUSADA",
      codigo: "PRIMEIRA_DECISAO_AUSENTE",
      mensagem: "Nao ha primeira decisao para conferir."
    };
  }

  if (primeira.autorUsuarioId === segunda.autorUsuarioId) {
    return {
      tipo: "RECUSADA",
      codigo: "MESMO_USUARIO",
      mensagem:
        "A conferencia exige usuario distinto do autor da primeira decisao. " +
        "Ninguem confere a propria decisao."
    };
  }

  // Ambos se abstêm: o caso não é decidível hoje. Não é divergência.
  if (
    primeira.decisao.resultado === "EVIDENCIA_INSUFICIENTE" &&
    segunda.decisao.resultado === "EVIDENCIA_INSUFICIENTE"
  ) {
    return {
      tipo: "EVIDENCIA_PENDENTE",
      estadoAlvo: "AGUARDANDO_EVIDENCIA",
      motivoTransicao: "SOLICITAR_EVIDENCIA",
      explicacao: "Os dois revisores declararam evidencia insuficiente; o caso aguarda evidencia."
    };
  }

  // Ambos escalam: concordam que a decisão excede a alçada deles.
  //
  // NOTA DE MODELAGEM: a §10.2 não prevê um estado próprio de "aguardando
  // supervisão", e não inventamos um 11º estado. `DIVERGENTE` é, na prática, a
  // fila de adjudicação — e um escalonamento concordante precisa exatamente
  // dela. O tipo `ESCALONAMENTO` preserva a informação de que NÃO houve
  // discordância, para que a tela não acuse um conflito inexistente.
  // Ponto a submeter à homologação da CP.
  if (
    primeira.decisao.resultado === "ENCAMINHAR_SUPERVISAO" &&
    segunda.decisao.resultado === "ENCAMINHAR_SUPERVISAO"
  ) {
    return {
      tipo: "ESCALONAMENTO",
      estadoAlvo: "DIVERGENTE",
      motivoTransicao: "REGISTRAR_CONFERENCIA",
      explicacao:
        "Os dois revisores encaminharam a supervisao. Nao houve discordancia: o caso entra na " +
        "fila de adjudicacao por exceder a alcada dos revisores."
    };
  }

  if (!decisoesConcordam(primeira.decisao, segunda.decisao)) {
    return {
      tipo: "DIVERGENCIA",
      estadoAlvo: "DIVERGENTE",
      motivoTransicao: "REGISTRAR_CONFERENCIA",
      explicacao:
        "Os revisores divergiram no resultado ou na relacao entre cadastros. " +
        "A pendencia permanece ate adjudicacao por responsavel autorizado."
    };
  }

  const estadoAlvo: EstadoCaso = primeira.decisao.resultado === "REJEITAR_SUSPEITA" ? "REJEITADO" : "VALIDADO";

  return {
    tipo: "CONCORDANCIA",
    estadoAlvo,
    motivoTransicao: "REGISTRAR_CONFERENCIA",
    explicacao: `Os dois revisores concluiram ${primeira.decisao.resultado}.`
  };
}
