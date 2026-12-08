import { shouldUseDemoMode } from "../../config/env";
import type { CnpjAggregateData, CnpjCadastro, CnpjProcessLink } from "../repositories/cnpjRepository";
import { getPjAggregate } from "../repositories/cnpjRepository";
import type { ConsolidacaoExpansao } from "../saneamento/pessoaConsolidationRepository";
import { isConsolidacaoClearlyProcessed } from "../saneamento/pessoaConsolidationRepository";
import {
  classifyNameMatch,
  generateNameVariants,
  NAME_ABBREVIATION_DICTIONARY_VERSION,
  PJ_NAME_NORMALIZER_VERSION
} from "../saneamento/pessoaJuridicaNameNormalizer";
import {
  normalizarOpcoesBuscaPessoaJuridica,
  type PessoaJuridicaSearchOptions,
  type PessoaJuridicaSearchOptionsApplied
} from "../saneamento/pessoaJuridicaSearchTerms";
import { redactSensitiveDocuments } from "../../utils/logger";
import {
  aplicarEscopoCertidaoNaoConsta,
  type ResultadoEscopoProcessual
} from "../rules/certidaoNaoConstaScope";

/**
 * Busca ampliada de processos de Pessoa Juridica em camadas, com evidencia e
 * explicabilidade por processo (caso Fundacao Dorina Nowill, 36 x 37):
 *
 *   Camada 1 — CNPJ exato normalizado;
 *   Camada 2 — consolidacao de pessoas (grupos principal + substituidas);
 *   Camada 3 — nome normalizado (LIKE CI_AI, homonimos PF excluidos);
 *   Camada 4 — abreviacoes controladas ("PARA" <-> "P/", dicionario versionado);
 *   Camada 5 — fuzzy: NAO implementada (nao ha biblioteca segura no projeto);
 *              casos incertos vao para revisao manual (decisao registrada em
 *              docs/saneamento/12_descoberta_consolidacao_pessoas_e_abreviacoes.md).
 *
 * O resultado consolida processos UNICOS, atribui a cada um a origem de match
 * de maior confianca, conta totais por origem e sinaliza revisao manual para
 * matches heuristicos (abreviacao) — a abreviacao nunca decide sozinha.
 */

export const PJ_BUSCA_AMPLIADA_RULE_VERSION = "2026.12.08-busca-1";
export { NAME_ABBREVIATION_DICTIONARY_VERSION, PJ_NAME_NORMALIZER_VERSION };

/** Limite de processos detalhados devolvidos na resposta (evita payload gigante). */
export const MAX_PROCESSOS_DETALHADOS = 100;

export type PjOrigemMatch =
  | "CNPJ"
  | "PESSOA_PRINCIPAL"
  | "PESSOA_SUBSTITUIDA"
  | "NOME_EXATO"
  | "NOME_NORMALIZADO"
  | "ABREVIACAO"
  | "TERMOS_E"
  | "TERMOS_OU"
  /** Compatibilidade para agregados antigos sem papel detalhado. */
  | "CONSOLIDACAO";

/** Prioridade de atribuicao da origem principal de cada processo. */
const PRIORIDADE_ORIGEM: PjOrigemMatch[] = [
  "CNPJ",
  "PESSOA_PRINCIPAL",
  "PESSOA_SUBSTITUIDA",
  "NOME_EXATO",
  "NOME_NORMALIZADO",
  "ABREVIACAO",
  "TERMOS_E",
  "TERMOS_OU",
  "CONSOLIDACAO"
];

export type PjConfiancaMatch = "alta" | "media" | "baixa";

export type PjProcessoMatch = {
  processo: string;
  sigiloso: boolean;
  origemMatch: PjOrigemMatch;
  confiancaMatch: PjConfiancaMatch;
  codPessoaOrigem: number | null;
  /** Trecho do nome do cadastro que originou o match (truncado; sem CNPJ/CPF). */
  nomeMatchPreview: string | null;
  motivoMatch: string;
  requerRevisaoManual: boolean;
  fontesMatch: PjOrigemMatch[];
  evidencias: PjEvidenciaMatch[];
};

export type PjEvidenciaMatch = {
  codigo:
    | "MATCH_CNPJ"
    | "MATCH_PESSOA_PRINCIPAL"
    | "MATCH_PESSOA_SUBSTITUIDA"
    | "MATCH_NOME_EXATO"
    | "MATCH_NOME_NORMALIZADO"
    | "MATCH_ABREVIACAO"
    | "MATCH_TERMOS_E"
    | "MATCH_TERMOS_OU"
    | "MATCH_CONSOLIDACAO";
  origem: PjOrigemMatch;
  confianca: PjConfiancaMatch;
  codPessoaOrigem: number | null;
  nomeMatchPreview: string | null;
  motivo: string;
  requerRevisaoManual: boolean;
  statusConsolidacao: string | null;
};

export type PjFontesMatch = {
  porCnpj: number;
  porConsolidacao: number;
  porPessoaPrincipal: number;
  porPessoaSubstituida: number;
  porNomeExato: number;
  porNomeNormalizado: number;
  porAbreviacao: number;
  porTermosE: number;
  porTermosOu: number;
};

export type PjBuscaTruncamentos = {
  cadastros: boolean;
  cadastrosConsolidados: boolean;
  consolidacao: boolean;
  processos: boolean;
  julgamentos: boolean;
};

export type PjBuscaAmpliada = {
  versaoRegraBusca: string;
  versaoDicionarioAbreviacoes: string;
  origemBusca: "mock" | "real-readonly";
  /** Soma dos totais por origem (um processo pode contar em mais de uma origem). */
  totalProcessosEncontrados: number;
  /** Processos unicos apos remocao de duplicidade entre camadas. */
  totalProcessosUnicos: number;
  /** Processos alcancados so pelas chaves diretas (CNPJ + nome exato/normalizado). */
  totalProcessosBuscaSimples: number;
  fontesMatch: PjFontesMatch;
  usouConsolidacaoPessoas: boolean;
  usouPessoaPrincipal: boolean;
  usouPessoasSubstituidas: boolean;
  consolidacaoDisponivel: boolean;
  usouNormalizacaoNome: boolean;
  usouAbreviacoes: boolean;
  usouBuscaTermos: boolean;
  usouBuscaExata: boolean;
  chavesBuscaDivergentes: boolean;
  coberturaCompleta: boolean;
  truncamentos: PjBuscaTruncamentos;
  opcoesBuscaAplicadas: PessoaJuridicaSearchOptionsApplied;
  requerRevisaoManual: boolean;
  variantesNomeGeradas: string[];
  avisos: string[];
  processos: PjProcessoMatch[];
  processosTruncados: boolean;
};

export type BuscaAmpliadaInsumos = {
  nomeBusca: string | null;
  variantesGeradas: string[];
  cadastro: CnpjCadastro[];
  links: CnpjProcessLink[];
  consolidacao: ConsolidacaoExpansao | null;
  ambiente: "mock" | "real";
  truncamentos?: PjBuscaTruncamentos;
  chavesBuscaDivergentes?: boolean;
  possivelHomonimo?: boolean;
  opcoesBuscaAplicadas?: PessoaJuridicaSearchOptionsApplied;
};

/**
 * Classifica a origem de match de UM cadastro, na ordem de confianca:
 * CNPJ > nome exato > nome normalizado > abreviacao > consolidacao.
 * A distincao exato/normalizado/abreviacao e recalculada em TS com o
 * normalizador (explicavel e testavel), nao apenas pelas flags do SQL.
 */
export function classificarFontesCadastro(cadastro: CnpjCadastro, nomeBusca: string | null): PjOrigemMatch[] {
  const fontes = new Set<PjOrigemMatch>();
  if (cadastro.matchPorCnpj) fontes.add("CNPJ");
  for (const papel of cadastro.papeisConsolidacao ?? []) fontes.add(papel);

  if (cadastro.matchPorNomeExato) fontes.add("NOME_EXATO");
  if (cadastro.matchPorNome) {
    const criterio = nomeBusca ? classifyNameMatch(cadastro.nome, nomeBusca) : null;
    fontes.add(criterio === "exato" ? "NOME_EXATO" : criterio === "abreviacao" ? "ABREVIACAO" : "NOME_NORMALIZADO");
  }
  if (cadastro.matchPorNomeVariante) fontes.add("ABREVIACAO");
  if (cadastro.matchPorTermosE) fontes.add("TERMOS_E");
  if (cadastro.matchPorTermosOu) fontes.add("TERMOS_OU");
  if (fontes.size === 0 && cadastro.viaConsolidacao) fontes.add("CONSOLIDACAO");
  return PRIORIDADE_ORIGEM.filter((origem) => fontes.has(origem));
}

export function classificarOrigemCadastro(cadastro: CnpjCadastro, nomeBusca: string | null): PjOrigemMatch | null {
  return classificarFontesCadastro(cadastro, nomeBusca)[0] ?? null;
}

function confiancaDaOrigem(origem: PjOrigemMatch, statuses: Array<string | null> = []): PjConfiancaMatch {
  switch (origem) {
    case "CNPJ":
    case "NOME_EXATO":
      return "alta";
    case "PESSOA_PRINCIPAL":
    case "PESSOA_SUBSTITUIDA":
    case "CONSOLIDACAO":
      // A CP ainda nao homologou o significado dos grupos/status de
      // consolidacao como prova de identidade empresarial (respostas 25-27).
      return "media";
    case "NOME_NORMALIZADO":
    case "ABREVIACAO":
    case "TERMOS_E":
      return "media";
    case "TERMOS_OU":
      return "baixa";
  }
}

function motivoDaOrigem(origem: PjOrigemMatch): string {
  switch (origem) {
    case "CNPJ":
      return "Vinculo localizado pela raiz do CNPJ (matriz e filiais pesquisadas em conjunto).";
    case "PESSOA_PRINCIPAL":
      return "Vinculo associado ao registro principal de um grupo de consolidacao de pessoas.";
    case "PESSOA_SUBSTITUIDA":
      return "Vinculo associado a um registro substituido de um grupo de consolidacao de pessoas.";
    case "NOME_EXATO":
      return "Vinculo localizado por igualdade de nome/razao social.";
    case "NOME_NORMALIZADO":
      return "Vinculo localizado por nome normalizado (acentos/caixa/pontuacao equivalentes).";
    case "ABREVIACAO":
      return "Vinculo localizado por variante de abreviacao controlada (ex.: 'PARA' <-> 'P/').";
    case "TERMOS_E":
      return "Vinculo localizado porque todos os termos discriminantes foram encontrados.";
    case "TERMOS_OU":
      return "Vinculo localizado porque ao menos um termo discriminante foi encontrado.";
    case "CONSOLIDACAO":
      return "Vinculo localizado via grupo de consolidacao sem papel detalhado disponivel.";
  }
}

function codigoDaOrigem(origem: PjOrigemMatch): PjEvidenciaMatch["codigo"] {
  return {
    CNPJ: "MATCH_CNPJ",
    PESSOA_PRINCIPAL: "MATCH_PESSOA_PRINCIPAL",
    PESSOA_SUBSTITUIDA: "MATCH_PESSOA_SUBSTITUIDA",
    NOME_EXATO: "MATCH_NOME_EXATO",
    NOME_NORMALIZADO: "MATCH_NOME_NORMALIZADO",
    ABREVIACAO: "MATCH_ABREVIACAO",
    TERMOS_E: "MATCH_TERMOS_E",
    TERMOS_OU: "MATCH_TERMOS_OU",
    CONSOLIDACAO: "MATCH_CONSOLIDACAO"
  }[origem] as PjEvidenciaMatch["codigo"];
}

function nomePreview(nome: string | null): string | null {
  if (!nome) return null;
  const compacto = redactSensitiveDocuments(nome.replace(/\s+/g, " ").trim());
  return compacto.length > 60 ? `${compacto.slice(0, 57)}...` : compacto;
}

function origemRequerRevisao(origem: PjOrigemMatch, confianca: PjConfiancaMatch): boolean {
  return (
    origem === "NOME_EXATO" ||
    origem === "NOME_NORMALIZADO" ||
    origem === "ABREVIACAO" ||
    origem === "TERMOS_E" ||
    origem === "TERMOS_OU" ||
    ((origem === "PESSOA_PRINCIPAL" || origem === "PESSOA_SUBSTITUIDA" || origem === "CONSOLIDACAO") &&
      confianca !== "alta") ||
    confianca === "baixa"
  );
}

/**
 * Regra PURA de consolidacao/explicabilidade (testavel sem banco): recebe os
 * cadastros com flags de match, os vinculos processuais e o resultado da
 * consolidacao, e monta a visao por origem com processos unicos.
 */
export function montarBuscaAmpliada(input: BuscaAmpliadaInsumos): PjBuscaAmpliada {
  type PessoaInfo = {
    fontes: PjOrigemMatch[];
    nome: string | null;
    statuses: Array<string | null>;
  };
  const pessoaInfo = new Map<number, PessoaInfo>();
  for (const cadastro of input.cadastro) {
    const fontes = classificarFontesCadastro(cadastro, input.nomeBusca);
    if (fontes.length === 0) continue;
    pessoaInfo.set(cadastro.codPessoa, {
      fontes,
      nome: cadastro.nome,
      statuses: cadastro.statusConsolidacao ?? []
    });
  }

  type InfoProcesso = { evidencias: Map<string, PjEvidenciaMatch> };
  const porProcesso = new Map<string, InfoProcesso & { sigiloso: boolean }>();
  for (const link of input.links) {
    const cadastro = pessoaInfo.get(link.codPessoa);
    if (!cadastro) continue;
    if (!porProcesso.has(link.codProcesso)) {
      porProcesso.set(link.codProcesso, { evidencias: new Map(), sigiloso: link.codNivelSigilo != null });
    } else if (link.codNivelSigilo != null) {
      porProcesso.get(link.codProcesso)!.sigiloso = true;
    }
    for (const origem of cadastro.fontes) {
      const confianca = confiancaDaOrigem(origem, cadastro.statuses);
      const statusConsolidacao =
        origem === "PESSOA_PRINCIPAL" || origem === "PESSOA_SUBSTITUIDA" || origem === "CONSOLIDACAO"
          ? (cadastro.statuses.find((status) => !isConsolidacaoClearlyProcessed(status)) ?? cadastro.statuses[0] ?? null)
          : null;
      const evidencia: PjEvidenciaMatch = {
        codigo: codigoDaOrigem(origem),
        origem,
        confianca,
        codPessoaOrigem: link.codPessoa,
        nomeMatchPreview: nomePreview(cadastro.nome),
        motivo: motivoDaOrigem(origem),
        requerRevisaoManual: origemRequerRevisao(origem, confianca),
        statusConsolidacao
      };
      porProcesso.get(link.codProcesso)!.evidencias.set(`${origem}:${link.codPessoa}`, evidencia);
    }
  }

  const fontesMatch: PjFontesMatch = {
    porCnpj: 0,
    porConsolidacao: 0,
    porPessoaPrincipal: 0,
    porPessoaSubstituida: 0,
    porNomeExato: 0,
    porNomeNormalizado: 0,
    porAbreviacao: 0,
    porTermosE: 0,
    porTermosOu: 0
  };
  const processos: PjProcessoMatch[] = [];
  let totalBuscaSimples = 0;
  let ordinalSigiloso = 0;

  for (const [processo, info] of porProcesso) {
    const evidencias = [...info.evidencias.values()];
    const fontes = PRIORIDADE_ORIGEM.filter((origem) => evidencias.some((item) => item.origem === origem));
    if (fontes.includes("CNPJ")) fontesMatch.porCnpj += 1;
    if (fontes.includes("PESSOA_PRINCIPAL")) fontesMatch.porPessoaPrincipal += 1;
    if (fontes.includes("PESSOA_SUBSTITUIDA")) fontesMatch.porPessoaSubstituida += 1;
    if (fontes.includes("NOME_EXATO")) fontesMatch.porNomeExato += 1;
    if (fontes.includes("NOME_NORMALIZADO")) fontesMatch.porNomeNormalizado += 1;
    if (fontes.includes("ABREVIACAO")) fontesMatch.porAbreviacao += 1;
    if (fontes.includes("TERMOS_E")) fontesMatch.porTermosE += 1;
    if (fontes.includes("TERMOS_OU")) fontesMatch.porTermosOu += 1;
    if (fontes.some((origem) => origem === "PESSOA_PRINCIPAL" || origem === "PESSOA_SUBSTITUIDA" || origem === "CONSOLIDACAO")) {
      fontesMatch.porConsolidacao += 1;
    }
    if (fontes.some((origem) => origem === "CNPJ" || origem === "NOME_EXATO" || origem === "NOME_NORMALIZADO")) {
      totalBuscaSimples += 1;
    }
    const origemPrincipal = fontes[0];
    const evidenciaPrincipal = evidencias.find((item) => item.origem === origemPrincipal)!;
    const temMatchCnpjRaiz = evidencias.some((item) => item.origem === "CNPJ");
    if (info.sigiloso) ordinalSigiloso += 1;
    processos.push({
      processo: info.sigiloso ? `Processo sigiloso ${ordinalSigiloso} (identificador nao exibido)` : processo,
      sigiloso: info.sigiloso,
      origemMatch: origemPrincipal,
      confiancaMatch: evidenciaPrincipal.confianca,
      codPessoaOrigem: evidenciaPrincipal.codPessoaOrigem,
      nomeMatchPreview: evidenciaPrincipal.nomeMatchPreview,
      motivoMatch: evidenciaPrincipal.motivo,
      // Nome e consolidacao sao alertas para revisao somente quando constituem
      // a unica ponte ate o processo. Um match direto pela raiz do CNPJ e
      // estrutural e basta para impedir a certidao.
      requerRevisaoManual: !temMatchCnpjRaiz && evidencias.some((item) => item.requerRevisaoManual),
      fontesMatch: fontes,
      evidencias
    });
  }
  processos.sort((a, b) => a.processo.localeCompare(b.processo));

  const opcoes =
    input.opcoesBuscaAplicadas ?? normalizarOpcoesBuscaPessoaJuridica(input.nomeBusca, undefined);
  const truncamentos: PjBuscaTruncamentos = input.truncamentos ?? {
    cadastros: false,
    cadastrosConsolidados: false,
    consolidacao: Boolean(input.consolidacao?.truncado),
    processos: false,
    julgamentos: false
  };
  const houveTruncamento = Object.values(truncamentos).some(Boolean);
  const consolidacaoIndisponivel = Boolean(input.consolidacao && !input.consolidacao.disponivel);
  // Os grupos nao sao prova automatica de identidade, mas a indisponibilidade
  // da camada revela cobertura incompleta sobre cadastros historicos sem CNPJ.
  const coberturaCompleta = !houveTruncamento && !consolidacaoIndisponivel;
  const usouPessoaPrincipal = input.cadastro.some((item) => item.papeisConsolidacao?.includes("PESSOA_PRINCIPAL"));
  const usouPessoasSubstituidas = input.cadastro.some((item) => item.papeisConsolidacao?.includes("PESSOA_SUBSTITUIDA"));
  const usouConsolidacao = usouPessoaPrincipal || usouPessoasSubstituidas || Boolean(input.consolidacao?.grupos.length);
  // O uso heuristico e contabilizado no cadastro, mesmo quando ele nao possui
  // processo, pois ainda assim influencia uma conclusao negativa.
  const usouAbreviacoes = input.cadastro.some((item) => item.matchPorNomeVariante) || fontesMatch.porAbreviacao > 0;
  const usouBuscaTermos = input.cadastro.some((item) => item.matchPorTermosE || item.matchPorTermosOu) ||
    fontesMatch.porTermosE > 0 || fontesMatch.porTermosOu > 0;
  const riscoHeuristico = usouAbreviacoes || usouBuscaTermos || Boolean(input.possivelHomonimo);
  const requerRevisaoManual =
    processos.some((item) => item.requerRevisaoManual) ||
    riscoHeuristico ||
    !coberturaCompleta ||
    Boolean(input.chavesBuscaDivergentes);

  const avisos: string[] = [];
  if (usouAbreviacoes) {
    avisos.push(
      "Parte dos processos foi localizada por variante de abreviacao controlada (ex.: 'PARA' <-> 'P/'); esses matches exigem conferencia manual."
    );
  }
  if (usouConsolidacao) {
    avisos.push(
      "A busca considerou grupo(s) de consolidacao de pessoas do eTCM (cadastro principal + substituidos)."
    );
  }
  if (usouBuscaTermos) avisos.push("A busca por termos ampliou o alcance; os candidatos exigem conferencia manual.");
  if (input.possivelHomonimo) avisos.push("Foram localizados nomes distintos pelas chaves de nome/termos; possivel homonimo.");
  if (input.chavesBuscaDivergentes) avisos.push("Os conjuntos encontrados por CNPJ e por nome sao disjuntos; validar a identidade informada.");
  const statusNaoProcessado = input.consolidacao?.grupos.find((grupo) => !isConsolidacaoClearlyProcessed(grupo.status));
  if (statusNaoProcessado) {
    avisos.push(
      `Grupo de consolidacao com status '${statusNaoProcessado.status ?? "desconhecido"}': confianca limitada e revisao manual obrigatoria.`
    );
  }
  if (input.consolidacao?.aviso) avisos.push(input.consolidacao.aviso);
  if (input.consolidacao && !input.consolidacao.disponivel) {
    avisos.push(
      "Camada de consolidacao de pessoas indisponivel nesta execucao; risco residual de processos nao localizados (falso negativo)."
    );
  }
  if (houveTruncamento) avisos.push("Um ou mais limites tecnicos foram atingidos; cobertura incompleta e revisao manual obrigatoria.");
  if (processos.length > 0 && totalBuscaSimples < processos.length) {
    avisos.push(
      `Busca simples (CNPJ + nome) localizaria ${totalBuscaSimples} processo(s); a busca ampliada localizou ${processos.length}.`
    );
  }

  const totalProcessosEncontrados =
    fontesMatch.porCnpj +
    fontesMatch.porPessoaPrincipal +
    fontesMatch.porPessoaSubstituida +
    fontesMatch.porNomeExato +
    fontesMatch.porNomeNormalizado +
    fontesMatch.porAbreviacao +
    fontesMatch.porTermosE +
    fontesMatch.porTermosOu;

  return {
    versaoRegraBusca: PJ_BUSCA_AMPLIADA_RULE_VERSION,
    versaoDicionarioAbreviacoes: NAME_ABBREVIATION_DICTIONARY_VERSION,
    origemBusca: input.ambiente === "mock" ? "mock" : "real-readonly",
    totalProcessosEncontrados,
    totalProcessosUnicos: processos.length,
    totalProcessosBuscaSimples: totalBuscaSimples,
    fontesMatch,
    usouConsolidacaoPessoas: usouConsolidacao,
    usouPessoaPrincipal,
    usouPessoasSubstituidas,
    consolidacaoDisponivel: Boolean(input.consolidacao?.disponivel),
    usouNormalizacaoNome: Boolean(input.nomeBusca),
    usouAbreviacoes,
    usouBuscaTermos,
    usouBuscaExata: opcoes.modoExato,
    chavesBuscaDivergentes: Boolean(input.chavesBuscaDivergentes),
    coberturaCompleta,
    truncamentos,
    opcoesBuscaAplicadas: opcoes,
    requerRevisaoManual,
    variantesNomeGeradas: input.variantesGeradas,
    avisos,
    processos: processos.slice(0, MAX_PROCESSOS_DETALHADOS),
    processosTruncados: processos.length > MAX_PROCESSOS_DETALHADOS
  };
}

export type BuscaAmpliadaExecucao = {
  aggregate: CnpjAggregateData;
  busca: PjBuscaAmpliada;
  variantes: string[];
  escopoProcessual: ResultadoEscopoProcessual;
};

/**
 * Executa a busca ampliada completa (camadas 1-4) e devolve o agregado usado
 * pela certidao MAIS a visao de explicabilidade. Toda a leitura e somente
 * leitura (mock ou replica); nada e escrito em etcm.
 */
export async function executarBuscaAmpliadaPj(chaves: {
  cnpj: string | null;
  nome: string | null;
  nomesAlternativos?: string[];
  opcoesBusca?: PessoaJuridicaSearchOptions;
}): Promise<BuscaAmpliadaExecucao> {
  const opcoes = normalizarOpcoesBuscaPessoaJuridica(chaves.nome, chaves.opcoesBusca);
  const variantes = chaves.nome && !opcoes.modoExato ? generateNameVariants(chaves.nome) : [];
  const aggregate = await getPjAggregate({
    cnpj: chaves.cnpj,
    nome: chaves.nome,
    nomesAlternativos: chaves.nomesAlternativos,
    nomeVariantes: variantes,
    opcoesBusca: chaves.opcoesBusca
  });
  const escopoProcessual = aplicarEscopoCertidaoNaoConsta(aggregate.links);
  const processosIncluidos = new Set(escopoProcessual.linksIncluidos.map((link) => link.codProcesso));
  const julgamentosIncluidos = aggregate.judgments.filter((item) => processosIncluidos.has(item.codProcesso));
  const aggregateEscopo: CnpjAggregateData = {
    ...aggregate,
    links: escopoProcessual.linksIncluidos,
    judgments: julgamentosIncluidos,
    criticalEvidence: aggregate.criticalEvidence.filter(
      (item) => item.processo == null || processosIncluidos.has(item.processo)
    ),
    decisionFacts: {
      ...aggregate.decisionFacts,
      totalProcessos: escopoProcessual.totalProcessosIncluidos,
      totalJulgamentos: julgamentosIncluidos.length
    }
  };
  const busca = montarBuscaAmpliada({
    nomeBusca: chaves.nome,
    variantesGeradas: variantes,
    cadastro: aggregateEscopo.cadastro,
    links: aggregateEscopo.links,
    consolidacao: aggregateEscopo.consolidacao ?? null,
    ambiente: shouldUseDemoMode() ? "mock" : "real",
    truncamentos: aggregateEscopo.truncamentos,
    chavesBuscaDivergentes: aggregateEscopo.chavesBuscaDivergentes,
    possivelHomonimo: aggregateEscopo.possivelHomonimo,
    opcoesBuscaAplicadas: aggregateEscopo.opcoesBuscaAplicadas ?? opcoes
  });
  return { aggregate: aggregateEscopo, busca, variantes, escopoProcessual };
}
