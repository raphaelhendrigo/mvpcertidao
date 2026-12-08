/**
 * CONTRATO DE FONTE (§7 do prompt de evolução).
 *
 * O PROBLEMA que este módulo resolve: hoje o projeto diz "réplica" e trata isso
 * como se significasse "cópia atualizada". Não significa. `docs/HANDOFF_AGENTES.md`
 * registra que a réplica **não tem SLA de atualização**, e o prompt é explícito:
 *
 *   "Não confunda uma cópia restaurada pelo DBA com replicação transacional,
 *    Always On, log shipping, CDC ou Change Tracking. Descubra o mecanismo real.
 *    Uma cópia estática não oferece atualização contínua."
 *
 * A consequência prática é séria: uma certidão negativa emitida sobre uma cópia
 * de três meses atrás afirma a inexistência de processos que podem existir hoje.
 *
 * Este módulo torna a ignorância EXPLÍCITA e TIPADA. Não existe um valor padrão
 * que signifique "está atualizada": quem não souber declara `DESCONHECIDA`, e o
 * sistema trata isso como o que é.
 *
 * Módulo PURO: sem I/O, sem conexão. A descoberta do mecanismo real é uma
 * pergunta ao DBA, não uma inferência do código.
 */

/**
 * Os três modos da §7, mais o `snapshot_real` do PILOTO REAL RESTRITO.
 *
 * `snapshot_real` NÃO é uma réplica e não finge ser `production_readonly`: é uma
 * cópia CONGELADA de dados reais já migrados, com identificador, instante de
 * corte e hash de inventário próprios. Ele só alimenta a fila `PILOTO_REAL`, e
 * só é aceito com o piloto habilitado (`PILOTO_REAL_HABILITADO`). Sem essa
 * amarra, um `.env` copiado de outro lugar faria um snapshot congelado ser
 * lido como se fosse a base viva.
 */
export const MODOS_FONTE = ["demo", "replica", "production_readonly", "snapshot_real"] as const;
export type ModoFonte = (typeof MODOS_FONTE)[number];

/**
 * Como a cópia é atualizada. `DESCONHECIDO` é o padrão e NÃO é um problema de
 * preenchimento: é a resposta correta enquanto ninguém tiver perguntado ao DBA.
 */
export const MECANISMOS_DISPONIBILIZACAO = [
  /** Backup restaurado à mão. Estático: não recebe nada depois da restauração. */
  "COPIA_RESTAURADA",
  "REPLICACAO_TRANSACIONAL",
  "ALWAYS_ON_SECUNDARIA",
  "LOG_SHIPPING",
  "CDC",
  "CHANGE_TRACKING",
  /** Ainda não perguntado ou não respondido. */
  "DESCONHECIDO"
] as const;

export type MecanismoDisponibilizacao = (typeof MECANISMOS_DISPONIBILIZACAO)[number];

/** Mecanismos que entregam atualização CONTÍNUA. Cópia restaurada não entrega. */
const MECANISMOS_CONTINUOS: readonly MecanismoDisponibilizacao[] = [
  "REPLICACAO_TRANSACIONAL",
  "ALWAYS_ON_SECUNDARIA",
  "LOG_SHIPPING",
  "CDC",
  "CHANGE_TRACKING"
];

export function ehMecanismoContinuo(m: MecanismoDisponibilizacao): boolean {
  return MECANISMOS_CONTINUOS.includes(m);
}

/**
 * De onde vem a informação de atualidade. A diferença importa: um instante
 * DECLARADO por alguém no `.env` não tem o mesmo peso de um instante MEDIDO no
 * próprio banco.
 */
export const QUALIDADES_ATUALIDADE = ["MEDIDA", "DECLARADA", "DESCONHECIDA"] as const;
export type QualidadeAtualidade = (typeof QUALIDADES_ATUALIDADE)[number];

/**
 * O que toda fonte precisa informar (§7). Campos anuláveis são anuláveis de
 * propósito: `null` significa "não se sabe", e é diferente de um valor padrão.
 */
export type IdentidadeFonte = {
  modo: ModoFonte;
  /** Identidade LÓGICA do ambiente, ex.: "etcm-homologacao". */
  ambiente: string;
  /** Banco verificado APÓS conectar, não o que o `.env` pedia. */
  databaseVerificado: string | null;
  /** Versão/esquema conhecido da fonte. */
  esquemaVersao: string | null;
  mecanismo: MecanismoDisponibilizacao;
  /** Instante conhecido da última atualização da cópia (ISO 8601, UTC). */
  atualizadaEm: string | null;
  qualidadeAtualidade: QualidadeAtualidade;
  /** Início e fim da leitura desta execução. */
  leituraInicio: string | null;
  leituraFim: string | null;
  /** Limitações conhecidas de cobertura, em texto legível. */
  limitacoesCobertura: readonly string[];
};

// ---------------------------------------------------------------------------
// Avaliação de atualidade
// ---------------------------------------------------------------------------

export const SITUACOES_ATUALIDADE = [
  /** Sabe-se a idade e ela está dentro do tolerado. */
  "ATUAL",
  /** Sabe-se a idade e ela ultrapassou o tolerado. */
  "DEFASADA",
  /** Não se sabe a idade. NÃO é o mesmo que defasada. */
  "DESCONHECIDA"
] as const;

export type SituacaoAtualidade = (typeof SITUACOES_ATUALIDADE)[number];

export type AvaliacaoAtualidade = {
  situacao: SituacaoAtualidade;
  idadeHoras: number | null;
  /** Pode sustentar uma conclusão NEGATIVA (ex.: "nada consta")? */
  sustentaConclusaoNegativa: boolean;
  explicacao: string;
};

/**
 * Avalia a atualidade da fonte.
 *
 * A regra central: uma conclusão NEGATIVA — afirmar que algo não existe — só se
 * sustenta sobre fonte cuja idade é conhecida e tolerável. Ausência de
 * informação **nunca** vira presunção de atualidade.
 *
 * Conclusões positivas não dependem disso: se o processo está lá, ele existe,
 * ainda que a cópia seja antiga.
 */
export function avaliarAtualidade(
  fonte: IdentidadeFonte,
  agora: Date,
  toleranciaHoras: number
): AvaliacaoAtualidade {
  if (fonte.modo === "demo") {
    return {
      situacao: "DESCONHECIDA",
      idadeHoras: null,
      sustentaConclusaoNegativa: false,
      explicacao:
        "Modo de demonstracao: os dados sao sinteticos e nao sustentam nenhuma conclusao sobre a " +
        "realidade cadastral."
    };
  }

  if (fonte.atualizadaEm === null || fonte.qualidadeAtualidade === "DESCONHECIDA") {
    return {
      situacao: "DESCONHECIDA",
      idadeHoras: null,
      sustentaConclusaoNegativa: false,
      explicacao:
        "Nao se sabe quando a fonte foi atualizada pela ultima vez. Isso NAO e o mesmo que estar " +
        "defasada: e ausencia de informacao, e uma conclusao negativa nao pode se apoiar nela."
    };
  }

  const instante = Date.parse(fonte.atualizadaEm);
  if (Number.isNaN(instante)) {
    return {
      situacao: "DESCONHECIDA",
      idadeHoras: null,
      sustentaConclusaoNegativa: false,
      explicacao: "O instante de atualizacao declarado nao e uma data valida."
    };
  }

  const idadeHoras = (agora.getTime() - instante) / 3_600_000;

  if (idadeHoras < 0) {
    return {
      situacao: "DESCONHECIDA",
      idadeHoras,
      sustentaConclusaoNegativa: false,
      explicacao:
        "O instante de atualizacao esta no FUTURO. Ha erro de relogio ou de configuracao; " +
        "tratar como desconhecido e mais seguro do que confiar."
    };
  }

  if (idadeHoras > toleranciaHoras) {
    return {
      situacao: "DEFASADA",
      idadeHoras,
      sustentaConclusaoNegativa: false,
      explicacao:
        `A fonte foi atualizada ha ${idadeHoras.toFixed(1)} h, acima da tolerancia de ` +
        `${toleranciaHoras} h. Conclusoes negativas exigem revisao.`
    };
  }

  return {
    situacao: "ATUAL",
    idadeHoras,
    sustentaConclusaoNegativa: true,
    explicacao:
      `Fonte atualizada ha ${idadeHoras.toFixed(1)} h, dentro da tolerancia de ${toleranciaHoras} h ` +
      `(atualidade ${fonte.qualidadeAtualidade.toLowerCase()}).`
  };
}

// ---------------------------------------------------------------------------
// Trava do modo de produção
// ---------------------------------------------------------------------------

export type ResolucaoModo =
  | { permitido: true; modo: ModoFonte; avisos: string[] }
  | { permitido: false; codigo: CodigoRecusaModo; mensagem: string };

export type CodigoRecusaModo =
  | "MODO_DESCONHECIDO"
  | "PRODUCAO_NAO_AUTORIZADA"
  | "SNAPSHOT_REAL_FORA_DO_PILOTO"
  | "PILOTO_EXIGE_SNAPSHOT_REAL";

export type ConfiguracaoFonte = {
  modoBruto: string;
  /**
   * Registro de que a autorização institucional ACONTECEU.
   *
   * O flag não É a autorização — ele apenas registra que ela existe. Quem o liga
   * está afirmando que há decisão formal, e isso fica no histórico do
   * repositório de configuração.
   */
  producaoAutorizada: boolean;
  /** Confirmação de que a conexão de produção é comprovadamente somente leitura. */
  producaoSomenteLeituraConfirmada: boolean;
  /**
   * O piloto real restrito está habilitado nesta instalação? Opcional para não
   * quebrar chamadores antigos: ausente significa `false`, o valor seguro.
   */
  pilotoRealHabilitado?: boolean;
};

/**
 * Resolve o modo da fonte.
 *
 * `production_readonly` é entregue PREPARADO e DESATIVADO (§7). Ativá-lo exige
 * dois reconhecimentos separados — autorização institucional e confirmação de
 * somente leitura — porque são fatos diferentes: ter permissão para ler a
 * produção não é o mesmo que ter certeza de que a conexão não escreve.
 *
 * Default seguro: qualquer valor não reconhecido vira `demo`, nunca `replica`.
 * Um erro de digitação não pode promover o laboratorio a fonte institucional.
 */
export function resolverModoFonte(config: ConfiguracaoFonte): ResolucaoModo {
  const bruto = (config.modoBruto ?? "").trim().toLowerCase();
  const piloto = config.pilotoRealHabilitado === true;

  /**
   * O PILOTO SÓ ACEITA `snapshot_real`, e `snapshot_real` SÓ EXISTE NO PILOTO.
   *
   * As duas direções importam. Um piloto em `demo` mostraria dado sintético sob
   * a faixa "dados reais"; um piloto em `replica` leria a base viva sem a
   * liberação do DBA. E `snapshot_real` fora do piloto faria a cópia congelada
   * alimentar filas e telas que não carregam o aviso de "sem efeito na
   * certidão".
   */
  if (piloto && bruto !== "snapshot_real") {
    return {
      permitido: false,
      codigo: "PILOTO_EXIGE_SNAPSHOT_REAL",
      mensagem:
        `O piloto real restrito so opera com FONTE_MODO=snapshot_real (recebido: "${config.modoBruto}"). ` +
        "Ele nao le a replica nem dados sinteticos."
    };
  }
  if (bruto === "snapshot_real") {
    if (!piloto) {
      return {
        permitido: false,
        codigo: "SNAPSHOT_REAL_FORA_DO_PILOTO",
        mensagem:
          "FONTE_MODO=snapshot_real RECUSADO: o snapshot real so e lido pelo piloto real restrito " +
          "(PILOTO_REAL_HABILITADO), que exibe a faixa de 'sem efeito na certidao oficial'."
      };
    }
    return {
      permitido: true,
      modo: "snapshot_real",
      avisos: [
        "Modo snapshot_real: copia CONGELADA de dados reais. Nao e a replica e nao recebe atualizacao; " +
          "nada daqui alcanca a certidao oficial."
      ]
    };
  }

  if (bruto === "" || bruto === "demo") {
    return { permitido: true, modo: "demo", avisos: [] };
  }

  if (bruto === "replica") {
    return {
      permitido: true,
      modo: "replica",
      avisos: [
        "Modo replica: confirme o mecanismo real de atualizacao com o DBA. Uma copia restaurada " +
          "nao recebe atualizacao continua."
      ]
    };
  }

  if (bruto === "production_readonly") {
    if (!config.producaoAutorizada) {
      return {
        permitido: false,
        codigo: "PRODUCAO_NAO_AUTORIZADA",
        mensagem:
          "Modo production_readonly RECUSADO: nao ha registro de autorizacao institucional. " +
          "O adaptador esta pronto, a ativacao nao. Ver docs/curadoria e o ADR de fontes."
      };
    }
    if (!config.producaoSomenteLeituraConfirmada) {
      return {
        permitido: false,
        codigo: "PRODUCAO_NAO_AUTORIZADA",
        mensagem:
          "Modo production_readonly RECUSADO: falta a confirmacao de que a conexao e comprovadamente " +
          "somente leitura. Autorizacao para LER a producao nao e prova de que a conexao nao ESCREVE."
      };
    }
    return {
      permitido: true,
      modo: "production_readonly",
      avisos: [
        "Modo production_readonly ATIVO. Toda leitura ocorre na base institucional de producao.",
        "Nenhum caminho da aplicacao pode escrever nessa fonte."
      ]
    };
  }

  return {
    permitido: false,
    codigo: "MODO_DESCONHECIDO",
    mensagem:
      `Modo de fonte desconhecido: "${config.modoBruto}". Use demo, replica ou production_readonly ` +
      "(ou snapshot_real, so no piloto real)."
  };
}

/**
 * Descreve a fonte para o operador, sem topologia.
 *
 * Nunca inclui host, instância ou login: a §11.1 manda mostrar procedência ao
 * revisor, e a política de erros proíbe expor infraestrutura na resposta.
 */
export function descreverFonte(fonte: IdentidadeFonte, avaliacao: AvaliacaoAtualidade): string {
  const partes = [`Ambiente: ${fonte.ambiente}`, `Modo: ${fonte.modo}`];

  partes.push(
    fonte.mecanismo === "DESCONHECIDO"
      ? "Mecanismo de atualizacao: NAO CONFIRMADO com o DBA"
      : `Mecanismo: ${fonte.mecanismo}${ehMecanismoContinuo(fonte.mecanismo) ? " (continuo)" : " (estatico)"}`
  );

  partes.push(`Atualidade: ${avaliacao.situacao} — ${avaliacao.explicacao}`);

  if (fonte.limitacoesCobertura.length > 0) {
    partes.push(`Limitacoes de cobertura: ${fonte.limitacoesCobertura.join("; ")}`);
  }

  return partes.join(" | ");
}
