/**
 * TAXONOMIA DE DECISÃO HUMANA (§10.1 do prompt de evolução).
 *
 * O PROBLEMA: um botão "Corrigir tudo" — ou um par "confirmar/rejeitar" — força
 * o servidor a mentir. Ele não tem onde dizer "o dado é legítimo", "falta
 * evidência" ou "isto não se aplica"; então escolhe a opção menos errada e o
 * histórico registra uma certeza que ninguém teve.
 *
 * Aqui as decisões são um conjunto FECHADO, e a validação recusa combinações que
 * representariam um raciocínio inválido. Três recusas merecem destaque, porque
 * correspondem a invariantes da §6 e não a preferências de modelagem:
 *
 *   1. `CONFIRMAR_PROBLEMA` não pode vir com valor proposto.
 *      Confirmar que um CNPJ está ausente não autoriza inventar qual é.
 *   2. `EVIDENCIA_INSUFICIENTE` não pode vir com valor proposto.
 *      Abstenção é abstenção; propor valor é o contrário de se abster.
 *   3. Alteração de identidade exige evidência registrada.
 *      Semelhança de nome não é evidência de identidade.
 *
 * Módulo PURO: sem I/O. O autor da decisão NÃO aparece neste módulo de
 * propósito — ele vem da sessão autenticada (§6), nunca do corpo da requisição,
 * e é responsabilidade da rota.
 */

/** O que o revisor concluiu. Conjunto fechado: a UI não inventa um oitavo. */
export const RESULTADOS_DECISAO = [
  /** Existe um problema, confirmado. Não implica saber o valor correto. */
  "CONFIRMAR_PROBLEMA",
  /** A suspeita do robô é improcedente: o dado é legítimo como está. */
  "REJEITAR_SUSPEITA",
  /** A correção proposta pelo robô está certa e há evidência que a sustenta. */
  "CONFIRMAR_CORRECAO_PROPOSTA",
  /** O problema existe, mas a correção certa é outra. Exige a proposta. */
  "PROPOR_OUTRA_CORRECAO",
  /** Não é decidível com o que existe hoje. Abstenção explícita. */
  "EVIDENCIA_INSUFICIENTE",
  /** A regra não se aplica a este registro (ex.: campo não exigido à época). */
  "NAO_APLICAVEL",
  /** Dúvida que excede a alçada do revisor. */
  "ENCAMINHAR_SUPERVISAO",
  /** Nova evidência derruba uma decisão anterior. */
  "REABRIR"
] as const;

export type ResultadoDecisao = (typeof RESULTADOS_DECISAO)[number];

/**
 * Relação entre dois cadastros. §9.1: "Registros com a mesma raiz podem ser
 * estabelecimentos diferentes. Use relação tipada, não fusão destrutiva."
 *
 * Forçar essas seis situações a um booleano "duplicado sim/não" foi justamente o
 * que produziu o risco que este projeto tenta remover.
 */
export const RELACOES_CADASTRAIS = [
  /** O mesmo estabelecimento, cadastrado duas vezes. */
  "MESMO_ESTABELECIMENTO",
  /** Estabelecimentos distintos da mesma raiz (matriz e filial). NÃO é duplicidade. */
  "ESTABELECIMENTOS_MESMA_RAIZ",
  /** Mesma entidade sob denominação histórica ou abreviação. */
  "ALIAS_DENOMINACAO_HISTORICA",
  /** Entidades juridicamente distintas. Restrição cannot-link. */
  "ENTIDADES_DISTINTAS",
  /** Indício de sucessão/incorporação/cisão que exige análise temporal. */
  "POSSIVEL_SUCESSAO_A_ANALISAR",
  /** Não foi possível concluir a relação. */
  "INCONCLUSIVO"
] as const;

export type RelacaoCadastral = (typeof RELACOES_CADASTRAIS)[number];

/** Rodada em que a decisão foi tomada. */
export type RodadaDecisao = "PRIMEIRA" | "CONFERENCIA" | "ADJUDICACAO";

/**
 * Resultados que alteram a identidade de uma entidade. São os que mais
 * importam: um erro aqui pode ocultar um vínculo processual de uma certidão.
 */
const RESULTADOS_QUE_ALTERAM_IDENTIDADE: readonly ResultadoDecisao[] = [
  "CONFIRMAR_CORRECAO_PROPOSTA",
  "PROPOR_OUTRA_CORRECAO"
];

/** Relações que afirmam identidade (fusão) ou a negam (separação). */
const RELACOES_QUE_AFIRMAM_IDENTIDADE: readonly RelacaoCadastral[] = [
  "MESMO_ESTABELECIMENTO",
  "ALIAS_DENOMINACAO_HISTORICA",
  "ENTIDADES_DISTINTAS"
];

/** Resultados que NÃO admitem valor proposto junto. Ver cabeçalho. */
const RESULTADOS_SEM_PROPOSTA: readonly ResultadoDecisao[] = [
  "CONFIRMAR_PROBLEMA",
  "EVIDENCIA_INSUFICIENTE",
  "NAO_APLICAVEL",
  "ENCAMINHAR_SUPERVISAO",
  "REJEITAR_SUSPEITA"
];

/** Resultados que EXIGEM valor proposto. */
const RESULTADOS_COM_PROPOSTA_OBRIGATORIA: readonly ResultadoDecisao[] = ["PROPOR_OUTRA_CORRECAO"];

export type EntradaDecisao = {
  resultado: ResultadoDecisao;
  /** Só se aplica a casos de correspondência entre cadastros. */
  relacao?: RelacaoCadastral | null;
  justificativa?: string | null;
  /** Identificadores das evidências efetivamente abertas pelo revisor. */
  evidenciasVistas: readonly string[];
  /** A decisão carrega um valor a gravar? (o valor em si não trafega aqui). */
  propoeValor: boolean;
  /** Existe evidência registrada que CONTRADIZ esta conclusão? */
  contradizEvidencia?: boolean;
  rodada: RodadaDecisao;
};

export type NivelJustificativa = "OBRIGATORIA" | "OPCIONAL";

/** Tamanho mínimo para uma justificativa contar como justificativa. */
export const TAMANHO_MINIMO_JUSTIFICATIVA = 15;

/**
 * §10.1: "Exija justificativa textual proporcional ao risco (...). Evite
 * burocracia textual desnecessária para mera classificação de baixo impacto."
 *
 * Obrigatória quando: altera identidade, rejeita evidência conflitante,
 * adjudica, reabre, encaminha, ou afirma/nega identidade entre cadastros.
 */
export function nivelJustificativa(entrada: EntradaDecisao): NivelJustificativa {
  if (entrada.rodada === "ADJUDICACAO") return "OBRIGATORIA";
  if (entrada.resultado === "REABRIR") return "OBRIGATORIA";
  if (entrada.resultado === "ENCAMINHAR_SUPERVISAO") return "OBRIGATORIA";
  if (entrada.contradizEvidencia === true) return "OBRIGATORIA";
  if (RESULTADOS_QUE_ALTERAM_IDENTIDADE.includes(entrada.resultado)) return "OBRIGATORIA";
  if (entrada.relacao && RELACOES_QUE_AFIRMAM_IDENTIDADE.includes(entrada.relacao)) return "OBRIGATORIA";
  return "OPCIONAL";
}

export type CodigoRecusaDecisao =
  | "PROPOSTA_NAO_ADMITIDA"
  | "PROPOSTA_OBRIGATORIA"
  | "JUSTIFICATIVA_OBRIGATORIA"
  | "JUSTIFICATIVA_CURTA"
  | "EVIDENCIA_OBRIGATORIA"
  | "RELACAO_INCONCLUSIVA_COM_PROPOSTA";

export type ResultadoValidacaoDecisao =
  | { valida: true; justificativaExigida: NivelJustificativa }
  | { valida: false; codigo: CodigoRecusaDecisao; mensagem: string };

/**
 * Valida a coerência interna da decisão. Não decide autorização (isso é
 * `capacidades.ts`) nem transição (isso é `estadosCaso.ts`).
 */
export function validarDecisao(entrada: EntradaDecisao): ResultadoValidacaoDecisao {
  if (entrada.propoeValor && RESULTADOS_SEM_PROPOSTA.includes(entrada.resultado)) {
    return {
      valida: false,
      codigo: "PROPOSTA_NAO_ADMITIDA",
      mensagem:
        `O resultado ${entrada.resultado} nao admite valor proposto. Confirmar um problema ou ` +
        "declarar evidencia insuficiente nao autoriza preencher o valor ausente."
    };
  }

  if (!entrada.propoeValor && RESULTADOS_COM_PROPOSTA_OBRIGATORIA.includes(entrada.resultado)) {
    return {
      valida: false,
      codigo: "PROPOSTA_OBRIGATORIA",
      mensagem: `O resultado ${entrada.resultado} exige a correcao alternativa que o revisor propoe.`
    };
  }

  // Uma relação inconclusiva não pode vir acompanhada de valor a gravar: seria
  // afirmar, na prática, a identidade que o revisor acabou de dizer não saber.
  if (entrada.relacao === "INCONCLUSIVO" && entrada.propoeValor) {
    return {
      valida: false,
      codigo: "RELACAO_INCONCLUSIVA_COM_PROPOSTA",
      mensagem:
        "Relacao INCONCLUSIVO com valor proposto e contraditorio: a proposta afirmaria a " +
        "identidade que o revisor declarou nao ter concluido."
    };
  }

  const exigeEvidencia =
    RESULTADOS_QUE_ALTERAM_IDENTIDADE.includes(entrada.resultado) ||
    (entrada.relacao !== null &&
      entrada.relacao !== undefined &&
      RELACOES_QUE_AFIRMAM_IDENTIDADE.includes(entrada.relacao));

  if (exigeEvidencia && entrada.evidenciasVistas.length === 0) {
    return {
      valida: false,
      codigo: "EVIDENCIA_OBRIGATORIA",
      mensagem:
        "Alteracao ou afirmacao de identidade exige ao menos uma evidencia registrada. " +
        "Semelhanca de nome nao e evidencia de identidade."
    };
  }

  const nivel = nivelJustificativa(entrada);
  const texto = (entrada.justificativa ?? "").trim();

  if (nivel === "OBRIGATORIA" && texto.length === 0) {
    return {
      valida: false,
      codigo: "JUSTIFICATIVA_OBRIGATORIA",
      mensagem: `O resultado ${entrada.resultado} na rodada ${entrada.rodada} exige justificativa escrita.`
    };
  }

  if (nivel === "OBRIGATORIA" && texto.length < TAMANHO_MINIMO_JUSTIFICATIVA) {
    return {
      valida: false,
      codigo: "JUSTIFICATIVA_CURTA",
      mensagem:
        `Justificativa com ${texto.length} caractere(s); o minimo e ${TAMANHO_MINIMO_JUSTIFICATIVA}. ` +
        "O texto precisa permitir que outra pessoa reconstrua o raciocinio."
    };
  }

  return { valida: true, justificativaExigida: nivel };
}

/**
 * Duas decisões CONCORDAM? Usado pela conferência.
 *
 * Concordância exige mesmo resultado E mesma relação. Dois revisores que
 * confirmam o problema mas discordam se os cadastros são o mesmo
 * estabelecimento ou estabelecimentos da mesma raiz NÃO concordam — e a
 * diferença entre esses dois casos é exatamente o que decide se uma fusão
 * indevida vai acontecer.
 */
export function decisoesConcordam(a: EntradaDecisao, b: EntradaDecisao): boolean {
  if (a.resultado !== b.resultado) return false;
  return (a.relacao ?? null) === (b.relacao ?? null);
}
