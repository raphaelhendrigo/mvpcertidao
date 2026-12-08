/**
 * MÁQUINA DE ESTADOS DO CASO DE REVISÃO (§10.2 do prompt de evolução).
 *
 * O PROBLEMA: `saneamento_revisao_manual` guarda um campo `status` livre. Um
 * texto livre não impede nada. Nada hoje impede que um caso salte de "detectado
 * pelo robô" direto para "publicado na camada curada" — que é exatamente o
 * caminho que transformaria sugestão de máquina em dado curado sem decisão
 * humana.
 *
 * Esta máquina existe para tornar esse salto IMPOSSÍVEL no domínio, e não apenas
 * desaconselhado na documentação. A regra que mais importa está em
 * `PUBLICACAO_EXIGE_ESTADO`: só `VALIDADO` publica.
 *
 * Módulo PURO: sem I/O, sem banco, sem relógio. O backend valida a transição
 * aqui antes de persistir; a persistência não inventa transição própria.
 */

export const ESTADOS_CASO = [
  /** Detectado pelo robô, ainda não assumido por ninguém. */
  "NOVO",
  /** Reserva válida por um revisor autorizado. */
  "EM_ANALISE",
  /** Não decidível com o que existe; aguarda evidência. Pode voltar à análise. */
  "AGUARDANDO_EVIDENCIA",
  /** Primeira decisão registrada; a política exige segunda revisão. */
  "AGUARDANDO_CONFERENCIA",
  /** Revisores discordam; aguarda adjudicação por responsável autorizado. */
  "DIVERGENTE",
  /** A decisão atende à política de aprovação vigente. */
  "VALIDADO",
  /** Suspeita rejeitada; o motivo é preservado. */
  "REJEITADO",
  /** Decisão validada aplicada atomicamente à versão curada. */
  "PUBLICADO_NA_CAMADA_CURADA",
  /** Nova evidência ou mudança da fonte exige nova rodada. */
  "REABERTO",
  /** Outra versão substituiu o caso, com referência explícita. */
  "SUPERADO"
] as const;

export type EstadoCaso = (typeof ESTADOS_CASO)[number];

/**
 * Motivo declarado da transição. É exigido: uma transição sem motivo produz
 * um histórico que ninguém consegue auditar seis meses depois.
 */
export const MOTIVOS_TRANSICAO = [
  "ASSUMIR_CASO",
  "LIBERAR_RESERVA",
  "REGISTRAR_DECISAO",
  "SOLICITAR_EVIDENCIA",
  "EVIDENCIA_RECEBIDA",
  "REGISTRAR_CONFERENCIA",
  "ADJUDICAR",
  "PUBLICAR",
  "REABRIR",
  "SUPERAR"
] as const;

export type MotivoTransicao = (typeof MOTIVOS_TRANSICAO)[number];

/** Estados a partir dos quais nada mais acontece. */
export const ESTADOS_TERMINAIS: readonly EstadoCaso[] = ["SUPERADO"];

/**
 * ÚNICO estado que pode publicar. Escrito como constante própria porque é o
 * invariante mais caro de violar: publicar a partir de `DIVERGENTE` ou de
 * `EM_ANALISE` colocaria na camada curada algo que nenhum humano aprovou.
 */
export const PUBLICACAO_EXIGE_ESTADO: EstadoCaso = "VALIDADO";

type Transicao = { para: EstadoCaso; motivo: MotivoTransicao };

/**
 * Grafo de transições permitidas. Tudo que não está aqui é proibido — a máquina
 * é de lista branca, nunca de lista negra.
 *
 * `SUPERAR` é admitido a partir de quase todo estado porque uma nova extração da
 * fonte pode tornar um caso obsoleto a qualquer momento. Superar NÃO apaga a
 * decisão anterior: aponta para a versão que substituiu.
 */
const TRANSICOES: Record<EstadoCaso, readonly Transicao[]> = {
  NOVO: [
    { para: "EM_ANALISE", motivo: "ASSUMIR_CASO" },
    { para: "SUPERADO", motivo: "SUPERAR" }
  ],
  EM_ANALISE: [
    { para: "NOVO", motivo: "LIBERAR_RESERVA" },
    { para: "AGUARDANDO_EVIDENCIA", motivo: "SOLICITAR_EVIDENCIA" },
    { para: "AGUARDANDO_CONFERENCIA", motivo: "REGISTRAR_DECISAO" },
    // Só alcançável quando a política NÃO exige dois usuários para a ação.
    // Quem decide isso é `politicaDuplaRevisao`, não esta máquina.
    { para: "VALIDADO", motivo: "REGISTRAR_DECISAO" },
    { para: "REJEITADO", motivo: "REGISTRAR_DECISAO" },
    { para: "SUPERADO", motivo: "SUPERAR" }
  ],
  AGUARDANDO_EVIDENCIA: [
    { para: "EM_ANALISE", motivo: "EVIDENCIA_RECEBIDA" },
    { para: "SUPERADO", motivo: "SUPERAR" }
  ],
  AGUARDANDO_CONFERENCIA: [
    { para: "VALIDADO", motivo: "REGISTRAR_CONFERENCIA" },
    { para: "REJEITADO", motivo: "REGISTRAR_CONFERENCIA" },
    { para: "DIVERGENTE", motivo: "REGISTRAR_CONFERENCIA" },
    { para: "AGUARDANDO_EVIDENCIA", motivo: "SOLICITAR_EVIDENCIA" },
    { para: "SUPERADO", motivo: "SUPERAR" }
  ],
  DIVERGENTE: [
    { para: "VALIDADO", motivo: "ADJUDICAR" },
    { para: "REJEITADO", motivo: "ADJUDICAR" },
    { para: "AGUARDANDO_EVIDENCIA", motivo: "SOLICITAR_EVIDENCIA" },
    { para: "SUPERADO", motivo: "SUPERAR" }
  ],
  VALIDADO: [
    { para: "PUBLICADO_NA_CAMADA_CURADA", motivo: "PUBLICAR" },
    { para: "REABERTO", motivo: "REABRIR" },
    { para: "SUPERADO", motivo: "SUPERAR" }
  ],
  REJEITADO: [
    { para: "REABERTO", motivo: "REABRIR" },
    { para: "SUPERADO", motivo: "SUPERAR" }
  ],
  PUBLICADO_NA_CAMADA_CURADA: [
    { para: "REABERTO", motivo: "REABRIR" },
    { para: "SUPERADO", motivo: "SUPERAR" }
  ],
  REABERTO: [
    { para: "EM_ANALISE", motivo: "ASSUMIR_CASO" },
    { para: "SUPERADO", motivo: "SUPERAR" }
  ],
  SUPERADO: []
};

export type ResultadoTransicao =
  | { permitida: true; de: EstadoCaso; para: EstadoCaso; motivo: MotivoTransicao }
  | { permitida: false; codigo: CodigoRecusaTransicao; mensagem: string };

export type CodigoRecusaTransicao =
  | "ESTADO_TERMINAL"
  | "TRANSICAO_NAO_PERMITIDA"
  | "MOTIVO_INCOMPATIVEL"
  | "PUBLICACAO_FORA_DE_VALIDADO"
  | "PUBLICACAO_SEM_PROPOSTA_ELEGIVEL";

/** Transições declaradas a partir de um estado (para montar a UI sem duplicar a regra). */
export function transicoesPermitidas(de: EstadoCaso): readonly Transicao[] {
  return TRANSICOES[de];
}

export function ehTerminal(estado: EstadoCaso): boolean {
  return ESTADOS_TERMINAIS.includes(estado);
}

/**
 * Contexto que a máquina precisa para decidir uma PUBLICAÇÃO.
 *
 * Estado correto não basta para publicar. Um caso pode estar `VALIDADO` porque
 * a suspeita foi confirmada — sem que exista qualquer valor aprovado para
 * escrever na camada curada. É a diferença, registrada na §10.2, entre
 * "encerramento da tarefa" e "completude do cadastro".
 */
export type ContextoPublicacao = {
  /** Existe proposta aprovada e elegível para publicação? */
  possuiPropostaElegivel: boolean;
};

/**
 * Avalia uma transição. Função total: devolve recusa tipada em vez de lançar,
 * para que a rota possa transformar o código em resposta HTTP sem `try/catch`
 * espalhado.
 */
export function avaliarTransicao(
  de: EstadoCaso,
  para: EstadoCaso,
  motivo: MotivoTransicao,
  contexto?: ContextoPublicacao
): ResultadoTransicao {
  if (ehTerminal(de)) {
    return {
      permitida: false,
      codigo: "ESTADO_TERMINAL",
      mensagem: `O caso esta em ${de}, que e terminal. Trate a versao que o substituiu.`
    };
  }

  // A guarda de publicação vem ANTES da busca no grafo para produzir uma
  // mensagem específica: "voce nao pode publicar daqui" é mais útil ao operador
  // do que "transicao nao permitida".
  if (para === "PUBLICADO_NA_CAMADA_CURADA") {
    if (de !== PUBLICACAO_EXIGE_ESTADO) {
      return {
        permitida: false,
        codigo: "PUBLICACAO_FORA_DE_VALIDADO",
        mensagem:
          `Publicacao exige o estado ${PUBLICACAO_EXIGE_ESTADO}; o caso esta em ${de}. ` +
          "Somente decisao humana aprovada alimenta a camada curada."
      };
    }
    if (!contexto?.possuiPropostaElegivel) {
      return {
        permitida: false,
        codigo: "PUBLICACAO_SEM_PROPOSTA_ELEGIVEL",
        mensagem:
          "Caso validado sem proposta elegivel para publicacao. Confirmar que existe um " +
          "problema nao produz, por si so, um valor aprovado para escrever na camada curada."
      };
    }
  }

  const candidatas = TRANSICOES[de].filter((t) => t.para === para);
  if (candidatas.length === 0) {
    return {
      permitida: false,
      codigo: "TRANSICAO_NAO_PERMITIDA",
      mensagem: `Transicao ${de} -> ${para} nao existe na maquina de estados.`
    };
  }

  if (!candidatas.some((t) => t.motivo === motivo)) {
    const aceitos = candidatas.map((t) => t.motivo).join(", ");
    return {
      permitida: false,
      codigo: "MOTIVO_INCOMPATIVEL",
      mensagem: `Transicao ${de} -> ${para} exige um destes motivos: ${aceitos}. Recebido: ${motivo}.`
    };
  }

  return { permitida: true, de, para, motivo };
}

/** Açúcar booleano para uso em listagens e na montagem de UI. */
export function podeTransitar(de: EstadoCaso, para: EstadoCaso, motivo: MotivoTransicao): boolean {
  return avaliarTransicao(de, para, motivo, { possuiPropostaElegivel: true }).permitida;
}
