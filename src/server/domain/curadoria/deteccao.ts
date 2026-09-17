/**
 * DETECÇÃO E PRIORIZAÇÃO DE CASOS (§9 e §9.2 do prompt de evolução).
 *
 * Transforma um ACHADO do robô num CASO de revisão. Duas regras de projeto
 * dominam este módulo, e as duas existem para proteger o revisor:
 *
 * 1. NEM TODO ACHADO VIRA CASO.
 *    A §9.2 é explícita: "Não despeje os 22.039 cadastros históricos em uma fila
 *    indistinta de 'erro confirmado'." Uma fila com 22 mil itens não é uma fila
 *    de trabalho: é uma forma de garantir que ninguém revise nada. `deveVirarCaso`
 *    recusa as classes de volume alto e valor baixo enquanto não houver um fator
 *    agravante concreto.
 *
 * 2. A PRIORIDADE É EXPLICÁVEL.
 *    Cada ponto do score vem de um fator nomeado, e o motivo sai em texto legível
 *    para aparecer na tela. Um número sozinho não ajuda ninguém a decidir o que
 *    fazer primeiro, e não pode ser contestado.
 *
 * Módulo PURO: sem I/O. Quem lê a fonte e grava é o job.
 */

import { createHash } from "node:crypto";
import type { CasoDetectado } from "./curadoriaRepository";
import type { FilaCuradoria } from "./politicaDuplaRevisao";

/** Categorias mínimas da §9. */
export const CATEGORIAS_ACHADO = [
  "CNPJ_AUSENTE",
  "CNPJ_INVALIDO",
  "CNPJ_FORMATO_DIVERGENTE",
  "MESMO_CNPJ_VARIOS_CADASTROS",
  "NOME_SEMELHANTE_CNPJS_DIFERENTES",
  "ALIAS_OU_RAZAO_HISTORICA",
  "POSSIVEL_PJ_EM_CLASSIFICACAO_INADEQUADA",
  "VINCULO_ORFAO_OU_AMBIGUO",
  "CONSOLIDACAO_SEM_HOMOLOGACAO",
  "CONFLITO_TEMPORAL",
  "DIFERENCA_DE_COBERTURA",
  "FONTE_NAO_COBERTA_OU_TRUNCADA"
] as const;

export type CategoriaAchado = (typeof CATEGORIAS_ACHADO)[number];

/**
 * Achado bruto produzido pelo robô.
 *
 * NÃO carrega CNPJ completo nem razão social completa: apenas hash, máscara e
 * preview, como o resto do projeto (`docs/lgpd-e-seguranca.md`).
 */
export type Achado = {
  categoria: CategoriaAchado;
  /** Chaves de origem afetadas (strings opacas — nunca convertidas a número). */
  chavesOrigem: readonly string[];
  /** Quantos cadastros o achado alcança. */
  alcanceCadastros: number;
  /** Quantos processos podem ser afetados na recuperação. */
  processosPotencialmenteAfetados: number;
  /** Evidências já disponíveis para o revisor conferir. */
  evidenciasDisponiveis: number;
  /** Dias desde a detecção original, quando reencontrado. */
  diasPendente: number;
  /** Score de incerteza do robô, 0 (certo) a 1 (sem ideia). */
  incerteza: number;
  /** Há indício de que a conclusão da certidão mudaria? */
  podeAfetarCertidao: boolean;
  runId: string | null;
  snapshotId: string | null;
  /** Texto curto do robô, sem identificadores completos. */
  observacao: string | null;
};

// ---------------------------------------------------------------------------
// Triagem: o que vira caso
// ---------------------------------------------------------------------------

/**
 * Categorias de VOLUME ALTO e valor baixo por item.
 *
 * `CNPJ_AUSENTE` é o caso emblemático: 22.039 dos 25.542 cadastros históricos
 * não têm CNPJ válido. Cada um isoladamente é um dado faltando, não um problema
 * acionável — e a §3.2 alerta que isso "não equivale automaticamente a 22.039
 * erros confirmados".
 */
const CATEGORIAS_DE_VOLUME: readonly CategoriaAchado[] = [
  "CNPJ_AUSENTE",
  "CNPJ_FORMATO_DIVERGENTE",
  "DIFERENCA_DE_COBERTURA"
];

export type TriagemAchado =
  | { viraCaso: true; motivo: string }
  | { viraCaso: false; motivo: string; sugestao: string };

/**
 * Decide se o achado entra na fila de revisão.
 *
 * Um achado de categoria volumosa só vira caso quando há um fator AGRAVANTE
 * concreto: pode mudar a certidão, alcança vários cadastros, ou já tem evidência
 * para o revisor trabalhar. Sem isso, ele continua registrado como métrica de
 * qualidade — mas não ocupa o tempo de duas pessoas.
 */
export function triarAchado(achado: Achado): TriagemAchado {
  if (!CATEGORIAS_DE_VOLUME.includes(achado.categoria)) {
    return { viraCaso: true, motivo: `Categoria ${achado.categoria} exige analise caso a caso.` };
  }

  if (achado.podeAfetarCertidao) {
    return {
      viraCaso: true,
      motivo: "Categoria volumosa, mas este achado pode mudar o resultado de uma certidao."
    };
  }
  if (achado.processosPotencialmenteAfetados > 0) {
    return {
      viraCaso: true,
      motivo: `Categoria volumosa, mas ha ${achado.processosPotencialmenteAfetados} processo(s) em jogo.`
    };
  }
  if (achado.alcanceCadastros > 1) {
    return {
      viraCaso: true,
      motivo: `Categoria volumosa, mas o achado alcanca ${achado.alcanceCadastros} cadastros.`
    };
  }

  return {
    viraCaso: false,
    motivo:
      `${achado.categoria} isolado, sem processo afetado e sem alcance: nao vira caso. ` +
      "Uma fila com milhares de itens indistintos garante que ninguem revise nada.",
    sugestao:
      "Mantenha como metrica de qualidade e trate por amostra ou por enriquecimento institucional, " +
      "nao por revisao item a item."
  };
}

// ---------------------------------------------------------------------------
// Prioridade explicável
// ---------------------------------------------------------------------------

export type FatorPrioridade = { nome: string; pontos: number; motivo: string };

export type Prioridade = {
  valor: number;
  fatores: FatorPrioridade[];
  /** Texto pronto para a tela: por que este caso está onde está. */
  explicacao: string;
};

export const PRIORIDADE_MINIMA = 0;
export const PRIORIDADE_MAXIMA = 100;

/**
 * Calcula a prioridade a partir dos fatores da §9.2.
 *
 * A INCERTEZA soma pontos, não subtrai: um caso em que o robô não sabe decidir é
 * exatamente o que mais precisa de um humano. Tratar incerteza como "deixa para
 * depois" faria a fila priorizar o que já está quase resolvido.
 */
export function calcularPrioridade(achado: Achado): Prioridade {
  const fatores: FatorPrioridade[] = [];

  if (achado.podeAfetarCertidao) {
    fatores.push({
      nome: "afeta-certidao",
      pontos: 40,
      motivo: "Pode mudar o resultado de uma certidao."
    });
  }

  if (achado.processosPotencialmenteAfetados > 0) {
    const pontos = Math.min(25, 5 + achado.processosPotencialmenteAfetados);
    fatores.push({
      nome: "processos-em-jogo",
      pontos,
      motivo: `${achado.processosPotencialmenteAfetados} processo(s) podem deixar de ser recuperados.`
    });
  }

  if (achado.alcanceCadastros > 1) {
    const pontos = Math.min(15, achado.alcanceCadastros * 2);
    fatores.push({
      nome: "alcance",
      pontos,
      motivo: `O achado alcanca ${achado.alcanceCadastros} cadastros.`
    });
  }

  if (achado.evidenciasDisponiveis > 0) {
    fatores.push({
      nome: "evidencia-pronta",
      pontos: 10,
      motivo: `Ha ${achado.evidenciasDisponiveis} evidencia(s) ja disponivel(is): da para decidir hoje.`
    });
  } else {
    fatores.push({
      nome: "sem-evidencia",
      pontos: -10,
      motivo: "Sem evidencia disponivel: o revisor provavelmente nao conseguira concluir."
    });
  }

  if (achado.incerteza >= 0.5) {
    fatores.push({
      nome: "incerteza-alta",
      pontos: 15,
      motivo: "O robo nao conseguiu decidir; e justamente o tipo de caso que precisa de humano."
    });
  }

  if (achado.diasPendente >= 30) {
    fatores.push({
      nome: "antiguidade",
      pontos: 10,
      motivo: `Pendente ha ${achado.diasPendente} dias.`
    });
  }

  const bruto = fatores.reduce((soma, f) => soma + f.pontos, 0);
  const valor = Math.max(PRIORIDADE_MINIMA, Math.min(PRIORIDADE_MAXIMA, bruto));

  return {
    valor,
    fatores,
    explicacao: fatores.map((f) => `${f.motivo} (${f.pontos >= 0 ? "+" : ""}${f.pontos})`).join(" ")
  };
}

// ---------------------------------------------------------------------------
// Fingerprint — idempotência da detecção
// ---------------------------------------------------------------------------

/**
 * Impressão digital ESTÁVEL do achado (§8: "Dois achados iguais em execuções
 * sucessivas devem reencontrar o caso existente").
 *
 * Inclui categoria e chaves de origem ORDENADAS; NÃO inclui `runId`, prioridade
 * nem contagens. Incluir o run faria cada execução gerar um caso novo — que é
 * exatamente a fila duplicada que se quer evitar. Incluir a prioridade faria o
 * caso se duplicar quando o score mudasse.
 */
export function fingerprintAchado(achado: Achado): string {
  const chaves = [...achado.chavesOrigem].map((c) => c.trim()).sort();
  const base = `${achado.categoria}|${chaves.join(",")}`;
  return createHash("sha256").update(base, "utf8").digest("hex").slice(0, 64);
}

/** Código público legível, derivado do fingerprint (estável entre execuções). */
export function codigoPublico(achado: Achado, ano: number): string {
  return `CUR-${ano}-${fingerprintAchado(achado).slice(0, 10).toUpperCase()}`;
}

// ---------------------------------------------------------------------------
// Montagem do caso
// ---------------------------------------------------------------------------

/**
 * Converte o achado triado num caso pronto para `registrarCasoDetectado`.
 *
 * `exigeDoisUsuarios` sai `true` por padrão e só cai quando a categoria é
 * comprovadamente de baixo impacto E o achado não toca a certidão. Errar para o
 * lado de pedir revisão a mais é barato.
 */
const CATEGORIAS_DE_BAIXO_IMPACTO: readonly CategoriaAchado[] = [
  "CNPJ_FORMATO_DIVERGENTE",
  "DIFERENCA_DE_COBERTURA",
  "FONTE_NAO_COBERTA_OU_TRUNCADA"
];

export function montarCaso(achado: Achado, fila: FilaCuradoria, ano: number): CasoDetectado {
  const prioridade = calcularPrioridade(achado);
  const baixoImpacto = CATEGORIAS_DE_BAIXO_IMPACTO.includes(achado.categoria) && !achado.podeAfetarCertidao;

  return {
    codigoPublico: codigoPublico(achado, ano),
    assunto: achado.categoria,
    fila,
    prioridade: prioridade.valor,
    motivoPrioridade: prioridade.explicacao,
    exigeDoisUsuarios: !baixoImpacto,
    afetaCertidao: achado.podeAfetarCertidao,
    runId: achado.runId,
    snapshotId: achado.snapshotId,
    fingerprint: fingerprintAchado(achado),
    observacoesRobo: achado.observacao
  };
}

/**
 * Limite de casos criados por execução.
 *
 * §9.2: "Comece com lotes pequenos de alto valor." Um teto explícito impede que
 * um ajuste de regra produza, sem querer, uma fila impossível de trabalhar.
 */
export const TETO_CASOS_POR_EXECUCAO = 200;

export type ResultadoTriagemLote = {
  casos: CasoDetectado[];
  descartados: Array<{ fingerprint: string; motivo: string }>;
  /** O teto foi atingido e sobrou achado sem virar caso? */
  truncado: boolean;
  totalAvaliados: number;
};

/**
 * Tria um lote inteiro, do mais prioritário para o menos.
 *
 * `truncado` é devolvido de propósito: a §9.3 exige declarar limites alcançados
 * em vez de apresentar uma execução parcial como concluída.
 */
export function triarLote(
  achados: readonly Achado[],
  fila: FilaCuradoria,
  ano: number,
  teto: number = TETO_CASOS_POR_EXECUCAO
): ResultadoTriagemLote {
  const casos: CasoDetectado[] = [];
  const descartados: Array<{ fingerprint: string; motivo: string }> = [];

  const ordenados = [...achados].sort(
    (a, b) => calcularPrioridade(b).valor - calcularPrioridade(a).valor
  );

  let truncado = false;
  for (const achado of ordenados) {
    const triagem = triarAchado(achado);
    if (!triagem.viraCaso) {
      descartados.push({ fingerprint: fingerprintAchado(achado), motivo: triagem.motivo });
      continue;
    }
    if (casos.length >= teto) {
      truncado = true;
      break;
    }
    casos.push(montarCaso(achado, fila, ano));
  }

  return { casos, descartados, truncado, totalAvaliados: achados.length };
}
