/**
 * MODELO FORMAL DE MÉTRICA DE QUALIDADE DE DADOS — Fundamentação Teórica §2.3.
 *
 * A FT distingue explicitamente DIMENSÃO ≠ REGRA ≠ MÉTRICA ≠ INDICADOR ≠ LIMIAR
 * e exige que a métrica declare numerador, denominador, unidade de análise,
 * período, filtros, tratamento de exceções e direção de melhoria. O denominador
 * é "parte substantiva da medida": incluir registros aos quais a regra não se
 * aplica sugere baixa qualidade onde há apenas mudança de requisito; excluir os
 * valores desconhecidos produz taxa artificialmente elevada.
 *
 * Por isso este modelo preserva as QUATRO categorias da FT:
 *   CONFORME · NAO_CONFORME · NAO_APLICAVEL · NAO_AVALIAVEL
 * e reporta a COBERTURA (quanto da população aplicável pôde ser avaliada)
 * separadamente da TAXA DE CONFORMIDADE (Qr = nc / avaliáveis). Proporções vêm
 * acompanhadas de intervalo de confiança de Wilson (FT §2.3/§2.15).
 *
 * Módulo PURO (sem I/O, sem banco): a persistência é tarefa AF-04 do plano.
 * Não decide certidão nem repara dados — apenas mede.
 */

/** Categorias de conformidade da FT §2.3 (denominador substantivo). */
export type ConformidadeCategoria =
  | "CONFORME"
  | "NAO_CONFORME"
  | "NAO_APLICAVEL"
  | "NAO_AVALIAVEL";

/** Direção em que "melhor" aponta para a métrica. */
export type DirecaoMelhoria = "MAIOR_MELHOR" | "MENOR_MELHOR";

/** Contagem por categoria (numerador/denominador explícitos). */
export type ContagemConformidade = {
  conforme: number;
  naoConforme: number;
  naoAplicavel: number;
  naoAvaliavel: number;
};

export const ZERO_CONTAGEM: ContagemConformidade = {
  conforme: 0,
  naoConforme: 0,
  naoAplicavel: 0,
  naoAvaliavel: 0
};

/** Intervalo de confiança (proporção), limitado a [0,1]. */
export type IntervaloConfianca = {
  metodo: "wilson";
  z: number;
  low: number;
  high: number;
};

/** Chave de estratificação (FT §2.3: por período, sistema de origem, etc.). */
export type EstratoChave = {
  periodo?: string | null;
  sistemaOrigem?: string | null;
  classe?: string | null;
};

export type VeriditoLimiar = "SUFICIENTE" | "INSUFICIENTE" | "INDETERMINADO";

/** Medida completa de uma regra sobre uma população/estrato. */
export type MedidaQualidade = {
  dimensao: string;
  regra: string;
  versaoRegra: string;
  unidadeAnalise: string;
  estrato: EstratoChave;
  direcaoMelhoria: DirecaoMelhoria;
  contagem: ContagemConformidade;
  /** Denominador da taxa: unidades aplicáveis E avaliáveis (conforme+naoConforme). */
  denominadorAvaliavel: number;
  /** Unidades às quais a regra se aplica (avaliáveis + não avaliáveis). */
  aplicaveis: number;
  /** Qr = conforme / denominadorAvaliavel. null quando não há avaliáveis. */
  taxaConformidade: number | null;
  /** Fração da população aplicável que pôde ser avaliada. null se aplicaveis=0. */
  cobertura: number | null;
  intervaloConfianca: IntervaloConfianca | null;
  limiarInferior: number | null;
  verdito: VeriditoLimiar;
};

/**
 * Classifica uma coleção de itens nas quatro categorias e soma as contagens.
 * `classify` deve devolver exatamente uma categoria por item.
 */
export function computeConformidade<T>(
  itens: readonly T[],
  classify: (item: T) => ConformidadeCategoria
): ContagemConformidade {
  const contagem: ContagemConformidade = { ...ZERO_CONTAGEM };
  for (const item of itens) {
    switch (classify(item)) {
      case "CONFORME":
        contagem.conforme += 1;
        break;
      case "NAO_CONFORME":
        contagem.naoConforme += 1;
        break;
      case "NAO_APLICAVEL":
        contagem.naoAplicavel += 1;
        break;
      case "NAO_AVALIAVEL":
        contagem.naoAvaliavel += 1;
        break;
    }
  }
  return contagem;
}

/** Unidades às quais a regra se aplica (exclui NAO_APLICAVEL). */
export function unidadesAplicaveis(c: ContagemConformidade): number {
  return c.conforme + c.naoConforme + c.naoAvaliavel;
}

/** Unidades aplicáveis E avaliáveis (denominador de Qr). */
export function unidadesAvaliaveis(c: ContagemConformidade): number {
  return c.conforme + c.naoConforme;
}

/**
 * Taxa de conformidade Qr = nc / na (FT Eq. 1), onde na = unidades aplicáveis e
 * avaliáveis. Retorna null quando não há avaliáveis (evita 0/0 e taxa inflada).
 */
export function taxaConformidade(c: ContagemConformidade): number | null {
  const na = unidadesAvaliaveis(c);
  if (na === 0) return null;
  return c.conforme / na;
}

/**
 * Cobertura de avaliação = avaliáveis / aplicáveis. Diferencia "regra atendida"
 * de "regra não pôde ser avaliada" (FT §2.3/§2.4). null se não há aplicáveis.
 */
export function coberturaAvaliacao(c: ContagemConformidade): number | null {
  const aplic = unidadesAplicaveis(c);
  if (aplic === 0) return null;
  return unidadesAvaliaveis(c) / aplic;
}

/**
 * Intervalo de confiança de Wilson (score interval) para uma proporção.
 * Mais adequado que o intervalo normal para n pequeno ou p próximo de 0/1.
 * Retorna null quando n = 0.
 */
export function wilsonInterval(
  sucessos: number,
  n: number,
  z = 1.96
): IntervaloConfianca | null {
  if (n <= 0) return null;
  const phat = sucessos / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (phat + z2 / (2 * n)) / denom;
  const margin =
    (z / denom) * Math.sqrt((phat * (1 - phat)) / n + z2 / (4 * n * n));
  const low = Math.max(0, center - margin);
  const high = Math.min(1, center + margin);
  return { metodo: "wilson", z, low, high };
}

/**
 * Verdito frente ao limiar de aceitação (FT §2.3: o limiar diz por que um valor
 * é ou não aceitável). INDETERMINADO quando não há taxa (sem avaliáveis) ou sem
 * limiar definido. Respeita a direção de melhoria.
 */
export function avaliarLimiar(
  taxa: number | null,
  limiarInferior: number | null,
  direcao: DirecaoMelhoria = "MAIOR_MELHOR"
): VeriditoLimiar {
  if (taxa === null || limiarInferior === null) return "INDETERMINADO";
  if (direcao === "MAIOR_MELHOR") {
    return taxa >= limiarInferior ? "SUFICIENTE" : "INSUFICIENTE";
  }
  return taxa <= limiarInferior ? "SUFICIENTE" : "INSUFICIENTE";
}

/** Chave estável de estrato para agrupar/persistir medidas. */
export function chaveEstrato(estrato: EstratoChave): string {
  const periodo = estrato.periodo ?? "*";
  const origem = estrato.sistemaOrigem ?? "*";
  const classe = estrato.classe ?? "*";
  return `periodo=${periodo}|origem=${origem}|classe=${classe}`;
}

export type MedirEntrada = {
  dimensao: string;
  regra: string;
  versaoRegra: string;
  unidadeAnalise: string;
  estrato?: EstratoChave;
  contagem: ContagemConformidade;
  limiarInferior?: number | null;
  direcaoMelhoria?: DirecaoMelhoria;
  /** Nível de confiança do IC; default 1.96 (~95%). */
  z?: number;
};

/**
 * Monta uma MedidaQualidade completa a partir das contagens e da configuração.
 * Este é o ponto único que combina Qr, cobertura, IC e verdito de limiar,
 * mantendo numerador/denominador explícitos e a semântica das 4 categorias.
 */
export function medir(entrada: MedirEntrada): MedidaQualidade {
  const {
    dimensao,
    regra,
    versaoRegra,
    unidadeAnalise,
    contagem,
    limiarInferior = null,
    direcaoMelhoria = "MAIOR_MELHOR",
    z = 1.96
  } = entrada;

  const estrato = entrada.estrato ?? {};
  const denominadorAvaliavel = unidadesAvaliaveis(contagem);
  const aplicaveis = unidadesAplicaveis(contagem);
  const taxa = taxaConformidade(contagem);
  const cobertura = coberturaAvaliacao(contagem);
  const intervaloConfianca = wilsonInterval(contagem.conforme, denominadorAvaliavel, z);
  const verdito = avaliarLimiar(taxa, limiarInferior, direcaoMelhoria);

  return {
    dimensao,
    regra,
    versaoRegra,
    unidadeAnalise,
    estrato,
    direcaoMelhoria,
    contagem,
    denominadorAvaliavel,
    aplicaveis,
    taxaConformidade: taxa,
    cobertura,
    intervaloConfianca,
    limiarInferior,
    verdito
  };
}
