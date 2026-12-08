import sql from "mssql";
import { shouldUseDemoMode } from "../../config/env";
import { executeReadOnlyQuery } from "../../db/sqlServer";
import {
  expandirCodPessoasConsolidados,
  type ConsolidacaoExpansao
} from "../saneamento/pessoaConsolidationRepository";
import {
  expandCommonAbbreviations,
  normalizePessoaJuridicaName
} from "../saneamento/pessoaJuridicaNameNormalizer";
import {
  normalizarOpcoesBuscaPessoaJuridica,
  type PessoaJuridicaSearchOptions,
  type PessoaJuridicaSearchOptionsApplied
} from "../saneamento/pessoaJuridicaSearchTerms";
import { getDemoDorinaAggregate, isDemoDorinaChaves } from "./demoDorina";
import {
  alertaForteTermos,
  ambiguoTermos,
  favoravelTermos,
  matchesAnyTermo,
  previdenciarioPessoalTermos,
  sqlLikeAnyTermo
} from "../rules/julgamentoDicionario";

// Fragmentos LIKE gerados do dicionario versionado de julgamentos
// (deep-research-report.md, rec. 4): fonte unica dos termos usados aqui,
// no riskRules.ts e no modo demo.
const sqlAlertaJulgamento = sqlLikeAnyTermo("julgamento", alertaForteTermos);
const sqlAmbiguoJulgamento = sqlLikeAnyTermo("julgamento", ambiguoTermos);
const sqlFavoravelJulgamento = sqlLikeAnyTermo("julgamento", favoravelTermos);
const sqlPrevidenciarioTipoProcesso = sqlLikeAnyTermo("tipoProcesso", previdenciarioPessoalTermos);
const sqlAlertaJulgamentoNorm = sqlLikeAnyTermo("julgamentoNorm", alertaForteTermos);
const sqlAmbiguoJulgamentoNorm = sqlLikeAnyTermo("julgamentoNorm", ambiguoTermos);

/**
 * Chaves de busca da pessoa juridica. Regra validada com Marcelo/UTPA
 * (expediente 006520/2026, caso Fundacao Dorina Nowill): cadastros antigos
 * ("nao validados") podem nao ter o CNPJ preenchido, entao a busca somente
 * por CNPJ perde processos. O eTCM contorna buscando tambem por nome; este
 * repositorio aceita CNPJ, nome ou ambos (uniao dos dois conjuntos).
 *
 * Busca ampliada (caso 36 x 37, 2026-07-10): alem do nome literal, aceita
 * variantes controladas de grafia geradas pelo dicionario de abreviacoes
 * ("PARA" <-> "P/", "LTDA" <-> "LIMITADA"...); cada variante vira um LIKE
 * parametrizado adicional e o match e sinalizado em matchPorNomeVariante.
 */
export type PjBuscaChaves = {
  cnpj: string | null;
  nome: string | null;
  /** Nomes adicionais usados quando a consulta começa somente por CNPJ. */
  nomesAlternativos?: string[];
  /** Variantes normalizadas do nome (abreviacoes controladas), alem do literal. */
  nomeVariantes?: string[];
  opcoesBusca?: PessoaJuridicaSearchOptions;
};

export type CnpjCadastro = {
  codPessoa: number;
  cnpj: string | null;
  nome: string | null;
  razaoSocial?: string | null;
  matchPorCnpj: boolean;
  matchPorNome: boolean;
  /** Igualdade de nome solicitada explicitamente pelo modo Exato. */
  matchPorNomeExato?: boolean;
  /** Match obtido apenas por variante de grafia/abreviacao controlada. */
  matchPorNomeVariante: boolean;
  matchPorTermosE?: boolean;
  matchPorTermosOu?: boolean;
  /** Cadastro alcancado via grupo de consolidacao de pessoas (nao pelas chaves diretas). */
  viaConsolidacao: boolean;
  papeisConsolidacao?: Array<"PESSOA_PRINCIPAL" | "PESSOA_SUBSTITUIDA">;
  statusConsolidacao?: Array<string | null>;
};

export type CnpjProcessLink = {
  codPessoa: number;
  codProcesso: string;
  numeroProcesso: string;
  processoNumero: number | null;
  processoAno: number | null;
  codProtocolo: number | null;
  codTipoProcesso: number | null;
  tipoProcessoSigla: string | null;
  tipoProcessoNome: string | null;
  codCompetencia?: number | null;
  competenciaDescricao?: string | null;
  codNivelSigilo?: number | null;
  codSituacao: number | null;
  codTipoInteressado: number | null;
  tipoInteressadoDescricao: string | null;
  codTipoQualificacao: number | null;
  tipoQualificacaoDescricao: string | null;
};

export type CnpjProcessContext = {
  codProcesso: string;
  relator: string | null;
  localizacaoAtual: string | null;
  dataUltimaTramitacao: string | null;
};

export type PedidoCertidaoAnterior = {
  codPessoa: number;
  codProtocolo: number;
  expediente: string | null;
  dataEntrada: string | null;
  tipoDocumento: string | null;
};

export type CnpjJudgment = {
  codProcesso: string;
  codProtocolo: number | null;
  codSessaoItem: number | null;
  codJulgamento: number | null;
  julgamentoDescricao: string | null;
  dataDecisao: string | null;
  dataInicioTransitoJulgado: string | null;
  dataFimTransitoJulgado: string | null;
};

export type CnpjAggregateData = {
  cadastro: CnpjCadastro[];
  links: CnpjProcessLink[];
  judgments: CnpjJudgment[];
  decisionFacts: CnpjDecisionFacts;
  criticalEvidence: CnpjCriticalEvidence[];
  source: "sqlserver" | "demo";
  /** Resultado da camada de consolidacao de pessoas (null quando nao consultada). */
  consolidacao?: ConsolidacaoExpansao | null;
  truncamentos?: PjAggregateTruncamentos;
  chavesBuscaDivergentes?: boolean;
  possivelHomonimo?: boolean;
  opcoesBuscaAplicadas?: PessoaJuridicaSearchOptionsApplied;
};

export type PjAggregateTruncamentos = {
  cadastros: boolean;
  cadastrosConsolidados: boolean;
  consolidacao: boolean;
  processos: boolean;
  julgamentos: boolean;
};

export const MAX_CADASTROS_BUSCA = 200;
export const MAX_PROCESS_LINKS = 500;
export const MAX_JUDGMENTS = 500;
export const MAX_NOMES_BUSCA_AUTOMATICA = 50;

type TrackedArray<T> = T[] & { truncado?: boolean };

function withTruncation<T>(items: T[], truncado: boolean): TrackedArray<T> {
  Object.defineProperty(items, "truncado", { value: truncado, enumerable: false });
  return items as TrackedArray<T>;
}

function wasTruncated<T>(items: T[]): boolean {
  return Boolean((items as TrackedArray<T>).truncado);
}

export type CnpjDecisionFacts = {
  totalCodPessoa: number;
  totalProcessos: number;
  totalJulgamentos: number;
  totalAlertasComTransito: number;
  totalAlertasSemTransito: number;
  totalJulgamentosAmbiguos: number;
  totalFavoraveisComTransito: number;
  totalProcessosSemJulgamento: number;
  totalPerfilInstitucionalOuIndefinido: number;
  temContratado: boolean;
  temResponsavel: boolean;
  temConsorciado: boolean;
  temUnidadeJurisdicionada: boolean;
  temOrgaoExterno: boolean;
  temIndefinido: boolean;
  temPerfilPrevidenciarioOuPessoal: boolean;
  decisaoUsouTodosVinculos: boolean;
};

export type CnpjCriticalEvidence = {
  severidade: "bloqueante" | "revisao" | "informativa";
  codigo: string;
  processo: string | null;
  codProtocolo: number | null;
  motivo: string;
  julgamento: string | null;
  transito: string | null;
  acao: string;
};

/**
 * Normalizacao da chave de nome: espacos colapsados e caixa alta. Acentos
 * ficam por conta do COLLATE Latin1_General_CI_AI aplicado no lado SQL.
 */
export function normalizeNomeBusca(nome: string): string {
  return nome.replace(/\s+/g, " ").trim().toUpperCase();
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_\[]/g, (ch) => `\\${ch}`);
}

/**
 * Variantes de nome efetivamente usadas na consulta: normalizadas, unicas,
 * diferentes da forma literal e limitadas (uma variante = um parametro LIKE).
 */
function variantesDaBusca(chaves: PjBuscaChaves): string[] {
  if (!chaves.nome || !chaves.nomeVariantes || chaves.nomeVariantes.length === 0) return [];
  const base = normalizePessoaJuridicaName(chaves.nome);
  return [...new Set(chaves.nomeVariantes.map(normalizePessoaJuridicaName))]
    .filter((variante) => variante.length > 0 && variante !== base)
    .slice(0, 16);
}

function bindBusca(chaves: PjBuscaChaves, opcoes: PessoaJuridicaSearchOptionsApplied) {
  const nomeNormalizado = chaves.nome ? normalizePessoaJuridicaName(chaves.nome) : "";
  const nomeLike = nomeNormalizado ? `%${escapeLikePattern(nomeNormalizado)}%` : "";
  const nomeExato = chaves.nome ? normalizeNomeBusca(chaves.nome) : "";
  const variantes = variantesDaBusca(chaves);
  return (request: sql.Request) => {
    request
      .input("cnpj", sql.VarChar(14), chaves.cnpj ?? "")
      .input("cnpjRaiz", sql.VarChar(8), (chaves.cnpj ?? "").slice(0, 8))
      .input("nomeLike", sql.VarChar(300), nomeLike)
      .input("nomeExato", sql.VarChar(300), nomeExato);
    (chaves.nomesAlternativos ?? []).forEach((nome, index) => {
      const normalizado = normalizePessoaJuridicaName(nome);
      request
        .input(`nomeAltLike${index}`, sql.VarChar(300), `%${escapeLikePattern(normalizado)}%`)
        .input(`nomeAltExato${index}`, sql.VarChar(300), normalizeNomeBusca(nome));
    });
    variantes.forEach((variante, index) =>
      request.input(`nvl${index}`, sql.VarChar(300), `%${escapeLikePattern(variante)}%`)
    );
    opcoes.termos.forEach((termo, index) =>
      request.input(`termo${index}`, sql.VarChar(100), `%${escapeLikePattern(termo)}%`)
    );
    opcoes.exceto.forEach((termo, index) =>
      request.input(`exceto${index}`, sql.VarChar(100), `%${escapeLikePattern(termo)}%`)
    );
    return request;
  };
}

// Cadastros antigos podem existir so em comum.pessoa (sem linha em
// comum.pessoa_juridica), por isso a raiz da busca e comum.pessoa com LEFT
// JOIN. Verificado na base real (2026-07-06, caso Dorina Nowill): os
// cadastros legados de PJ "nao validados" foram migrados com cod_tipo 27
// ("Fisica") e linha em comum.pessoa_fisica com cpf NULO — por isso a
// exclusao de homonimos pessoa fisica so descarta quem tem CPF preenchido.
const SQL_CNPJ_NORMALIZADO =
  "REPLACE(REPLACE(REPLACE(REPLACE(UPPER(CONVERT(varchar(30), pj.cnpj)), '.', ''), '/', ''), '-', ''), ' ', '')";
// A Coordenadoria Processual definiu a raiz do CNPJ como unidade de
// identificacao: matriz, filiais e todos os cod_pessoa da mesma raiz sao
// pesquisados em conjunto. @cnpj continua vinculado para compatibilidade e
// auditoria, mas a correspondencia decisoria usa as oito primeiras posicoes.
const SQL_PESSOA_MATCH_CNPJ =
  `(@cnpj <> '' AND LEFT(${SQL_CNPJ_NORMALIZADO}, 8) = @cnpjRaiz)`;
const SQL_PESSOA_MATCH_NOME =
  "(@nomeLike <> '' AND (UPPER(pe.nome COLLATE Latin1_General_CI_AI) LIKE @nomeLike ESCAPE '\\' " +
  "OR UPPER(pj.razao_social COLLATE Latin1_General_CI_AI) LIKE @nomeLike ESCAPE '\\') " +
  "AND NOT EXISTS (SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa = pe.cod AND pf.cpf IS NOT NULL))";
const SQL_PESSOA_MATCH_NOME_EXATO =
  "(@nomeExato <> '' AND (UPPER(LTRIM(RTRIM(pe.nome)) COLLATE Latin1_General_CI_AI) = @nomeExato " +
  "OR UPPER(LTRIM(RTRIM(pj.razao_social)) COLLATE Latin1_General_CI_AI) = @nomeExato) " +
  "AND NOT EXISTS (SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa = pe.cod AND pf.cpf IS NOT NULL))";

function sqlPessoaCampoLike(parametro: string): string {
  return (
    `(UPPER(pe.nome COLLATE Latin1_General_CI_AI) LIKE @${parametro} ESCAPE '\\' ` +
    `OR UPPER(pj.razao_social COLLATE Latin1_General_CI_AI) LIKE @${parametro} ESCAPE '\\')`
  );
}

function sqlPessoaMatchTermos(opcoes: PessoaJuridicaSearchOptionsApplied): string | null {
  if (opcoes.termos.length === 0) return null;
  const junction = opcoes.operadorTermos === "E" ? " AND " : " OR ";
  const inclusoes = opcoes.termos.map((_, index) => sqlPessoaCampoLike(`termo${index}`)).join(junction);
  const exclusoes = opcoes.exceto.length
    ? ` AND NOT (${opcoes.exceto.map((_, index) => sqlPessoaCampoLike(`exceto${index}`)).join(" OR ")})`
    : "";
  return (
    `((${inclusoes})${exclusoes} ` +
    "AND NOT EXISTS (SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa = pe.cod AND pf.cpf IS NOT NULL))"
  );
}

function sqlPessoaSemExcluidos(opcoes: PessoaJuridicaSearchOptionsApplied): string {
  return opcoes.exceto.length
    ? `NOT (${opcoes.exceto.map((_, index) => sqlPessoaCampoLike(`exceto${index}`)).join(" OR ")})`
    : "1 = 1";
}

// Variantes controladas de grafia (dicionario de abreviacoes): cada variante
// vira um parametro @nvlN proprio, com o mesmo COLLATE/escape e a mesma
// exclusao de homonimos PF da busca por nome literal.
function sqlPessoaMatchNomeVariantes(totalVariantes: number): string {
  const likes = Array.from(
    { length: totalVariantes },
    (_, index) =>
      `UPPER(pe.nome COLLATE Latin1_General_CI_AI) LIKE @nvl${index} ESCAPE '\\' ` +
      `OR UPPER(pj.razao_social COLLATE Latin1_General_CI_AI) LIKE @nvl${index} ESCAPE '\\'`
  ).join(" OR ");
  return (
    `((${likes}) ` +
    "AND NOT EXISTS (SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa = pe.cod AND pf.cpf IS NOT NULL))"
  );
}

// A resolucao da busca (varredura por CNPJ/nome) acontece UMA vez, em
// getCnpjCadastro. As demais consultas recebem a lista de cod_pessoa ja
// resolvida via VALUES parametrizado — sem repetir a varredura em cada CTE
// (a versao anterior estourava o timeout de 30s na base real).
// Prefixo "cp" evita colisao com os nomes @p1, @p2... gerados internamente
// pelo driver msnodesqlv8 ao converter parametros nomeados em posicionais.
function pessoaCteFromCodPessoas(codPessoas: number[]): string {
  const values = codPessoas.map((_, index) => `(@cp${index})`).join(", ");
  return `pessoa AS (SELECT codPessoa FROM (VALUES ${values}) AS v(codPessoa))`;
}

function bindCodPessoas(codPessoas: number[]) {
  return (request: sql.Request) => {
    codPessoas.forEach((cod, index) => request.input(`cp${index}`, sql.Int, cod));
    return request;
  };
}

export function demoCnpjFromNome(nome: string): string {
  const soma = [...normalizeNomeBusca(nome)].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return String(soma % 100).padStart(14, "0");
}

function demoKeyFromChaves(chaves: PjBuscaChaves): string {
  return chaves.cnpj ?? demoCnpjFromNome(chaves.nome ?? "");
}

export async function getCnpjCadastro(chaves: PjBuscaChaves): Promise<CnpjCadastro[]> {
  if (shouldUseDemoMode()) {
    if (isDemoDorinaChaves(chaves)) return getDemoDorinaAggregate(chaves).cadastro;
    return getDemoAggregate(demoKeyFromChaves(chaves)).cadastro;
  }

  // WHERE montado so com as chaves realmente informadas para nao forcar a
  // varredura por nome quando a consulta e apenas por CNPJ (e vice-versa).
  const opcoes = normalizarOpcoesBuscaPessoaJuridica(chaves.nome, chaves.opcoesBusca);
  const variantes = opcoes.modoExato ? [] : variantesDaBusca(chaves);
  const sqlMatchVariantes = variantes.length > 0 ? sqlPessoaMatchNomeVariantes(variantes.length) : null;
  const sqlMatchTermos = opcoes.modoExato ? null : sqlPessoaMatchTermos(opcoes);
  const semExcluidos = sqlPessoaSemExcluidos(opcoes);
  const sqlMatchNome = `((${opcoes.modoExato ? SQL_PESSOA_MATCH_NOME_EXATO : SQL_PESSOA_MATCH_NOME}) AND ${semExcluidos})`;
  const nomeAlternativoLikes = (chaves.nomesAlternativos ?? []).map((_, index) =>
    `((@nomeAltLike${index} <> '%%' AND (UPPER(pe.nome COLLATE Latin1_General_CI_AI) LIKE @nomeAltLike${index} ESCAPE '\\' ` +
    `OR UPPER(pj.razao_social COLLATE Latin1_General_CI_AI) LIKE @nomeAltLike${index} ESCAPE '\\')) ` +
    `AND NOT EXISTS (SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa = pe.cod AND pf.cpf IS NOT NULL))`
  );
  const nomeAlternativoExatos = (chaves.nomesAlternativos ?? []).map((_, index) =>
    `((@nomeAltExato${index} <> '' AND (UPPER(LTRIM(RTRIM(pe.nome)) COLLATE Latin1_General_CI_AI) = @nomeAltExato${index} ` +
    `OR UPPER(LTRIM(RTRIM(pj.razao_social)) COLLATE Latin1_General_CI_AI) = @nomeAltExato${index})) ` +
    `AND NOT EXISTS (SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa = pe.cod AND pf.cpf IS NOT NULL))`
  );
  const sqlMatchNomeAlternativo = nomeAlternativoLikes.length > 0 ? `(${nomeAlternativoLikes.join(" OR ")})` : null;
  const sqlMatchNomeAlternativoExato = nomeAlternativoExatos.length > 0 ? `(${nomeAlternativoExatos.join(" OR ")})` : null;
  const sqlMatchNomeTodas = [chaves.nome ? sqlMatchNome : null, sqlMatchNomeAlternativo].filter(Boolean).join(" OR ") || "1 = 0";
  const sqlMatchNomeExatoTodas = [
    opcoes.modoExato && chaves.nome ? sqlMatchNome : null,
    sqlMatchNomeAlternativoExato
  ].filter(Boolean).join(" OR ") || "1 = 0";
  const sqlMatchVariantesFiltrado = sqlMatchVariantes ? `((${sqlMatchVariantes}) AND ${semExcluidos})` : null;
  const matchClauses: string[] = [];
  if (chaves.cnpj) matchClauses.push(SQL_PESSOA_MATCH_CNPJ);
  if (chaves.nome) matchClauses.push(sqlMatchNome);
  if (sqlMatchNomeAlternativo) matchClauses.push(sqlMatchNomeAlternativo);
  if (sqlMatchVariantesFiltrado) matchClauses.push(sqlMatchVariantesFiltrado);
  if (sqlMatchTermos) matchClauses.push(sqlMatchTermos);
  if (matchClauses.length === 0) return [];

  const rows = await executeReadOnlyQuery<CnpjCadastro>(
    `
      SELECT DISTINCT TOP (${MAX_CADASTROS_BUSCA + 1})
        pe.cod AS codPessoa,
        CONVERT(varchar(20), pj.cnpj) AS cnpj,
        pe.nome AS nome,
        pj.razao_social AS razaoSocial,
        CASE WHEN ${SQL_PESSOA_MATCH_CNPJ} THEN 1 ELSE 0 END AS matchPorCnpj,
        CASE WHEN ${sqlMatchNomeTodas} THEN 1 ELSE 0 END AS matchPorNome,
        CASE WHEN ${sqlMatchNomeExatoTodas} THEN 1 ELSE 0 END AS matchPorNomeExato,
        CASE WHEN ${sqlMatchVariantesFiltrado ?? "1 = 0"} THEN 1 ELSE 0 END AS matchPorNomeVariante,
        CASE WHEN ${opcoes.operadorTermos === "E" ? (sqlMatchTermos ?? "1 = 0") : "1 = 0"} THEN 1 ELSE 0 END AS matchPorTermosE,
        CASE WHEN ${opcoes.operadorTermos === "OU" ? (sqlMatchTermos ?? "1 = 0") : "1 = 0"} THEN 1 ELSE 0 END AS matchPorTermosOu
      FROM comum.pessoa pe
      LEFT JOIN comum.pessoa_juridica pj
        ON pj.cod_pessoa = pe.cod
      WHERE ${matchClauses.join("\n         OR ")}
      ORDER BY pe.cod
    `,
    bindBusca(chaves, opcoes)
  );
  const truncado = rows.length > MAX_CADASTROS_BUSCA;
  const result = rows.slice(0, MAX_CADASTROS_BUSCA).map((row) => ({
    ...row,
    cnpj: row.cnpj ?? null,
    nome: row.nome ?? null,
    matchPorCnpj: Boolean(Number(row.matchPorCnpj)),
    matchPorNome: Boolean(Number(row.matchPorNome)),
    matchPorNomeExato: Boolean(Number(row.matchPorNomeExato)),
    matchPorNomeVariante: Boolean(Number(row.matchPorNomeVariante)),
    matchPorTermosE: Boolean(Number(row.matchPorTermosE)),
    matchPorTermosOu: Boolean(Number(row.matchPorTermosOu)),
    viaConsolidacao: false,
    papeisConsolidacao: [],
    statusConsolidacao: []
  }));
  return withTruncation(result, truncado);
}

/**
 * Carrega os cadastros de uma lista de cod_pessoa ja conhecida (usada para os
 * codigos adicionais vindos da consolidacao de pessoas). Marcados com
 * viaConsolidacao para a trilha de explicabilidade.
 */
export async function getCadastroByCodPessoas(codPessoas: number[]): Promise<CnpjCadastro[]> {
  if (codPessoas.length === 0) return [];

  const rows = await executeReadOnlyQuery<Pick<CnpjCadastro, "codPessoa" | "cnpj" | "nome">>(
    `
      WITH ${pessoaCteFromCodPessoas(codPessoas)}
      SELECT DISTINCT TOP (${MAX_CADASTROS_BUSCA + 1})
        pe.cod AS codPessoa,
        CONVERT(varchar(20), pj.cnpj) AS cnpj,
        pe.nome AS nome,
        pj.razao_social AS razaoSocial
      FROM pessoa p
      INNER JOIN comum.pessoa pe
        ON pe.cod = p.codPessoa
      LEFT JOIN comum.pessoa_juridica pj
        ON pj.cod_pessoa = pe.cod
      ORDER BY pe.cod
    `,
    bindCodPessoas(codPessoas)
  );
  const truncado = rows.length > MAX_CADASTROS_BUSCA;
  const result = rows.slice(0, MAX_CADASTROS_BUSCA).map((row) => ({
    codPessoa: row.codPessoa,
    cnpj: row.cnpj ?? null,
    nome: row.nome ?? null,
    matchPorCnpj: false,
    matchPorNome: false,
    matchPorNomeExato: false,
    matchPorNomeVariante: false,
    matchPorTermosE: false,
    matchPorTermosOu: false,
    viaConsolidacao: true,
    papeisConsolidacao: [],
    statusConsolidacao: []
  }));
  return withTruncation(result, truncado);
}

// As funcoes abaixo recebem a lista de cod_pessoa ja resolvida por
// getCnpjCadastro; o modo demo e tratado em getPjAggregate.
export async function getCnpjProcessLinks(codPessoas: number[]): Promise<CnpjProcessLink[]> {
  if (codPessoas.length === 0) return [];

  const rows = await executeReadOnlyQuery<CnpjProcessLink>(
    `
      WITH ${pessoaCteFromCodPessoas(codPessoas)}
      SELECT DISTINCT TOP (${MAX_PROCESS_LINKS + 1})
        pe.codPessoa AS codPessoa,
        p.cod AS codProcesso,
        p.cod AS numeroProcesso,
        p.numero AS processoNumero,
        p.ano AS processoAno,
        p.cod_protocolo AS codProtocolo,
        p.cod_tipo_processo AS codTipoProcesso,
        tp.sigla AS tipoProcessoSigla,
        tp.nome AS tipoProcessoNome,
        p.cod_competencia AS codCompetencia,
        competencia.descricao AS competenciaDescricao,
        p.cod_nivel_sigilo AS codNivelSigilo,
        p.cod_situacao AS codSituacao,
        ip.cod_tipo_interessado AS codTipoInteressado,
        ti.descricao AS tipoInteressadoDescricao,
        ip.cod_tipo_qualificacao AS codTipoQualificacao,
        tq.descricao AS tipoQualificacaoDescricao
      FROM pessoa pe
      INNER JOIN etce.interessado_processo ip
        ON ip.cod_pessoa = pe.codPessoa
      INNER JOIN etce.processo p
        ON p.cod = ip.cod_processo
      LEFT JOIN etce.tipo_processo tp
        ON tp.cod = p.cod_tipo_processo
      LEFT JOIN comum.tipo_classificacao competencia
        ON competencia.cod = p.cod_competencia
      LEFT JOIN comum.tipo_classificacao ti
        ON ti.cod = ip.cod_tipo_interessado
      LEFT JOIN comum.tipo_classificacao tq
        ON tq.cod = ip.cod_tipo_qualificacao
      ORDER BY p.cod DESC
    `,
    bindCodPessoas(codPessoas)
  );
  return withTruncation(rows.slice(0, MAX_PROCESS_LINKS), rows.length > MAX_PROCESS_LINKS);
}

/** Contexto de conferência para processos já encontrados; sem nova varredura de pessoa. */
export async function getCnpjProcessContexts(codProcessos: string[]): Promise<CnpjProcessContext[]> {
  const codigos = [...new Set(codProcessos)].slice(0, MAX_PROCESS_LINKS);
  if (codigos.length === 0) return [];
  const values = codigos.map((_, index) => `(@proc${index})`).join(", ");
  const rows = await executeReadOnlyQuery<CnpjProcessContext>(
    `
      WITH processos AS (SELECT codProcesso FROM (VALUES ${values}) AS v(codProcesso))
      SELECT p.codProcesso,
        relator.nome AS relator,
        localizacao.dsUnidadeTramitacao AS localizacaoAtual,
        CONVERT(varchar(30), tramitacao.DtEntrada, 126) AS dataUltimaTramitacao
      FROM processos p
      OUTER APPLY (
        SELECT TOP (1) r.nome
        FROM dmzInternet.vwProcesso_relator r
        WHERE r.cod_processo = p.codProcesso
        ORDER BY r.sequencia DESC, r.data_distribuicao DESC
      ) relator
      OUTER APPLY (
        SELECT TOP (1) l.dsUnidadeTramitacao
        FROM dmzInternet.vwLocalizacaoAtualProcesso l
        WHERE l.cod_processo = p.codProcesso
        ORDER BY l.data_entrada DESC
      ) localizacao
      OUTER APPLY (
        SELECT TOP (1) t.DtEntrada
        FROM dmzInternet.vwTramitacao t
        WHERE t.cod_processo = p.codProcesso
        ORDER BY t.DtEntrada DESC, t.nuSequencialTramitacao DESC
      ) tramitacao
    `,
    (request) => {
      codigos.forEach((codigo, index) => request.input(`proc${index}`, sql.VarChar(20), codigo));
      return request;
    }
  );
  return rows;
}

/** Protocolos anteriores classificados pelo próprio nome do tipo documental. */
export async function getPedidosCertidaoAnteriores(codPessoas: number[]): Promise<{ pedidos: PedidoCertidaoAnterior[]; truncado: boolean }> {
  const codigos = [...new Set(codPessoas)].slice(0, MAX_CADASTROS_BUSCA);
  if (codigos.length === 0) return { pedidos: [], truncado: false };
  const cte = pessoaCteFromCodPessoas(codigos);
  const rows = await executeReadOnlyQuery<PedidoCertidaoAnterior>(
    `
      WITH ${cte}
      SELECT TOP (101)
        idc.cod_pessoa AS codPessoa,
        pr.cod AS codProtocolo,
        pr.cod_TCE AS expediente,
        CONVERT(varchar(30), pr.data_entrada, 126) AS dataEntrada,
        td.nome AS tipoDocumento
      FROM pessoa p
      INNER JOIN etce.interessado_documento idc ON idc.cod_pessoa = p.codPessoa
      INNER JOIN etce.protocolo pr ON pr.cod = idc.cod_protocolo
      LEFT JOIN etce.tipo_documento td ON td.cod = pr.cod_tipo_documento
      WHERE UPPER(td.nome COLLATE Latin1_General_CI_AI) LIKE '%CERTID%'
      ORDER BY pr.data_entrada DESC, pr.cod DESC
    `,
    bindCodPessoas(codigos)
  );
  return { pedidos: rows.slice(0, 100), truncado: rows.length > 100 };
}

export async function getCnpjJudgments(codPessoas: number[]): Promise<CnpjJudgment[]> {
  if (codPessoas.length === 0) return [];

  const rows = await executeReadOnlyQuery<CnpjJudgment>(
    `
      WITH ${pessoaCteFromCodPessoas(codPessoas)}
      SELECT DISTINCT TOP (${MAX_JUDGMENTS + 1})
        p.cod AS codProcesso,
        p.cod_protocolo AS codProtocolo,
        rsi.cod AS codSessaoItem,
        rsij.cod_julgamento AS codJulgamento,
        tc.descricao AS julgamentoDescricao,
        CONVERT(varchar(30), rsij.data_decisao, 126) AS dataDecisao,
        CONVERT(varchar(30), rsij.data_inicio_transito_julgado, 126) AS dataInicioTransitoJulgado,
        CONVERT(varchar(30), rsij.data_fim_transito_julgado, 126) AS dataFimTransitoJulgado
      FROM pessoa pe
      INNER JOIN etce.interessado_processo ip
        ON ip.cod_pessoa = pe.codPessoa
      INNER JOIN etce.processo p
        ON p.cod = ip.cod_processo
      LEFT JOIN etce.Resultado_Sessao_Item rsi
        ON rsi.cod_protocolo = p.cod_protocolo
      LEFT JOIN etce.Resultado_Sessao_Item_Julgamento rsij
        ON rsij.cod_sessao_item = rsi.cod
      LEFT JOIN comum.tipo_classificacao tc
        ON tc.cod = rsij.cod_julgamento
      WHERE rsij.cod IS NOT NULL OR tc.cod IS NOT NULL
      ORDER BY p.cod DESC
    `,
    bindCodPessoas(codPessoas)
  );
  return withTruncation(rows.slice(0, MAX_JUDGMENTS), rows.length > MAX_JUDGMENTS);
}

export async function getCnpjDecisionFacts(codPessoas: number[]): Promise<CnpjDecisionFacts> {
  if (codPessoas.length === 0) return normalizeDecisionFacts(undefined);

  const rows = await executeReadOnlyQuery<CnpjDecisionFacts>(
    `
      WITH ${pessoaCteFromCodPessoas(codPessoas)},
      links AS (
        SELECT DISTINCT
          pe.codPessoa,
          p.cod AS codProcesso,
          p.cod_protocolo AS codProtocolo,
          UPPER(ISNULL(tp.nome, '') COLLATE Latin1_General_CI_AI) AS tipoProcesso,
          UPPER(ISNULL(ti.descricao, '') COLLATE Latin1_General_CI_AI) AS tipoInteressado,
          UPPER(ISNULL(tq.descricao, '') COLLATE Latin1_General_CI_AI) AS tipoQualificacao
        FROM pessoa pe
        INNER JOIN etce.interessado_processo ip
          ON ip.cod_pessoa = pe.codPessoa
        INNER JOIN etce.processo p
          ON p.cod = ip.cod_processo
        LEFT JOIN etce.tipo_processo tp
          ON tp.cod = p.cod_tipo_processo
        LEFT JOIN comum.tipo_classificacao ti
          ON ti.cod = ip.cod_tipo_interessado
        LEFT JOIN comum.tipo_classificacao tq
          ON tq.cod = ip.cod_tipo_qualificacao
      ),
      julgamentos AS (
        SELECT DISTINCT
          l.codProcesso,
          UPPER(ISNULL(tc.descricao, '') COLLATE Latin1_General_CI_AI) AS julgamento,
          rsij.data_fim_transito_julgado AS dataFimTransitoJulgado
        FROM links l
        LEFT JOIN etce.Resultado_Sessao_Item rsi
          ON rsi.cod_protocolo = l.codProtocolo
        LEFT JOIN etce.Resultado_Sessao_Item_Julgamento rsij
          ON rsij.cod_sessao_item = rsi.cod
        LEFT JOIN comum.tipo_classificacao tc
          ON tc.cod = rsij.cod_julgamento
        WHERE rsij.cod IS NOT NULL OR tc.cod IS NOT NULL
      ),
      julgamento_por_processo AS (
        SELECT codProcesso, COUNT(*) AS totalJulgamentos
        FROM julgamentos
        GROUP BY codProcesso
      )
      SELECT
        (SELECT COUNT(DISTINCT codPessoa) FROM pessoa) AS totalCodPessoa,
        (SELECT COUNT(DISTINCT codProcesso) FROM links) AS totalProcessos,
        (SELECT COUNT(*) FROM julgamentos WHERE julgamento <> '') AS totalJulgamentos,
        (SELECT COUNT(DISTINCT codProcesso) FROM julgamentos WHERE ${sqlAlertaJulgamento} AND dataFimTransitoJulgado IS NOT NULL) AS totalAlertasComTransito,
        (SELECT COUNT(DISTINCT codProcesso) FROM julgamentos WHERE ${sqlAlertaJulgamento} AND dataFimTransitoJulgado IS NULL) AS totalAlertasSemTransito,
        (SELECT COUNT(DISTINCT codProcesso) FROM julgamentos WHERE ${sqlAmbiguoJulgamento}) AS totalJulgamentosAmbiguos,
        (SELECT COUNT(DISTINCT codProcesso) FROM julgamentos WHERE dataFimTransitoJulgado IS NOT NULL AND ${sqlFavoravelJulgamento}) AS totalFavoraveisComTransito,
        (SELECT COUNT(DISTINCT l.codProcesso) FROM links l LEFT JOIN julgamento_por_processo jp ON jp.codProcesso = l.codProcesso WHERE jp.codProcesso IS NULL) AS totalProcessosSemJulgamento,
        (SELECT COUNT(DISTINCT codProcesso) FROM links WHERE tipoInteressado LIKE '%UNIDADE%' OR tipoInteressado LIKE '%JURISDICION%' OR tipoInteressado LIKE '%ORGAO%' OR tipoInteressado LIKE '%EXTERNO%' OR tipoInteressado LIKE '%NAO HA%' OR tipoInteressado LIKE '%NAO DEFINIDO%' OR tipoInteressado LIKE '%INDEFINIDO%' OR tipoQualificacao LIKE '%NAO HA%' OR tipoQualificacao LIKE '%NAO DEFINIDO%' OR tipoQualificacao LIKE '%INDEFINIDO%') AS totalPerfilInstitucionalOuIndefinido,
        CAST(CASE WHEN EXISTS (SELECT 1 FROM links WHERE tipoInteressado LIKE '%CONTRAT%' OR tipoQualificacao LIKE '%CONTRAT%') THEN 1 ELSE 0 END AS bit) AS temContratado,
        CAST(CASE WHEN EXISTS (SELECT 1 FROM links WHERE tipoInteressado LIKE '%RESPONS%' OR tipoQualificacao LIKE '%RESPONS%') THEN 1 ELSE 0 END AS bit) AS temResponsavel,
        CAST(CASE WHEN EXISTS (SELECT 1 FROM links WHERE tipoInteressado LIKE '%CONSORCI%' OR tipoQualificacao LIKE '%CONSORCI%') THEN 1 ELSE 0 END AS bit) AS temConsorciado,
        CAST(CASE WHEN EXISTS (SELECT 1 FROM links WHERE tipoInteressado LIKE '%UNIDADE%' OR tipoInteressado LIKE '%JURISDICION%') THEN 1 ELSE 0 END AS bit) AS temUnidadeJurisdicionada,
        CAST(CASE WHEN EXISTS (SELECT 1 FROM links WHERE tipoInteressado LIKE '%ORGAO%' OR tipoInteressado LIKE '%EXTERNO%') THEN 1 ELSE 0 END AS bit) AS temOrgaoExterno,
        CAST(CASE WHEN EXISTS (SELECT 1 FROM links WHERE tipoInteressado LIKE '%INDEFINIDO%' OR tipoInteressado LIKE '%NAO HA%' OR tipoInteressado LIKE '%NAO DEFINIDO%' OR tipoQualificacao LIKE '%INDEFINIDO%' OR tipoQualificacao LIKE '%NAO HA%' OR tipoQualificacao LIKE '%NAO DEFINIDO%') THEN 1 ELSE 0 END AS bit) AS temIndefinido,
        CAST(CASE WHEN EXISTS (SELECT 1 FROM links WHERE ${sqlPrevidenciarioTipoProcesso}) THEN 1 ELSE 0 END AS bit) AS temPerfilPrevidenciarioOuPessoal,
        CAST(1 AS bit) AS decisaoUsouTodosVinculos
    `,
    bindCodPessoas(codPessoas)
  );

  return normalizeDecisionFacts(rows[0]);
}

export async function getCnpjCriticalEvidence(codPessoas: number[]): Promise<CnpjCriticalEvidence[]> {
  if (codPessoas.length === 0) return [];

  return executeReadOnlyQuery<CnpjCriticalEvidence>(
    `
      WITH ${pessoaCteFromCodPessoas(codPessoas)},
      links AS (
        SELECT DISTINCT
          pe.codPessoa,
          p.cod AS codProcesso,
          p.cod AS numeroProcesso,
          p.cod_protocolo AS codProtocolo,
          UPPER(ISNULL(tp.nome, '') COLLATE Latin1_General_CI_AI) AS tipoProcesso,
          ISNULL(ti.descricao, 'Nao informado') AS tipoInteressadoOriginal,
          ISNULL(tq.descricao, 'Nao informado') AS tipoQualificacaoOriginal,
          UPPER(ISNULL(ti.descricao, '') COLLATE Latin1_General_CI_AI) AS tipoInteressado,
          UPPER(ISNULL(tq.descricao, '') COLLATE Latin1_General_CI_AI) AS tipoQualificacao
        FROM pessoa pe
        INNER JOIN etce.interessado_processo ip
          ON ip.cod_pessoa = pe.codPessoa
        INNER JOIN etce.processo p
          ON p.cod = ip.cod_processo
        LEFT JOIN etce.tipo_processo tp
          ON tp.cod = p.cod_tipo_processo
        LEFT JOIN comum.tipo_classificacao ti
          ON ti.cod = ip.cod_tipo_interessado
        LEFT JOIN comum.tipo_classificacao tq
          ON tq.cod = ip.cod_tipo_qualificacao
      ),
      julgamentos_base AS (
        SELECT DISTINCT
          l.codProcesso,
          l.numeroProcesso,
          l.codProtocolo,
          UPPER(ISNULL(tc.descricao, '') COLLATE Latin1_General_CI_AI) AS julgamentoNorm,
          ISNULL(tc.descricao, 'Sem classificacao') AS julgamentoOriginal,
          rsij.data_fim_transito_julgado AS dataFimTransitoJulgado
        FROM links l
        LEFT JOIN etce.Resultado_Sessao_Item rsi
          ON rsi.cod_protocolo = l.codProtocolo
        LEFT JOIN etce.Resultado_Sessao_Item_Julgamento rsij
          ON rsij.cod_sessao_item = rsi.cod
        LEFT JOIN comum.tipo_classificacao tc
          ON tc.cod = rsij.cod_julgamento
        WHERE rsij.cod IS NOT NULL OR tc.cod IS NOT NULL
      ),
      alertas AS (
        SELECT DISTINCT TOP (100)
          CASE WHEN dataFimTransitoJulgado IS NOT NULL THEN 'bloqueante' ELSE 'revisao' END AS severidade,
          CASE WHEN dataFimTransitoJulgado IS NOT NULL THEN 'ALERTA_FORTE_COM_TRANSITO' ELSE 'ALERTA_FORTE_SEM_TRANSITO' END AS codigo,
          numeroProcesso AS processo,
          codProtocolo,
          CASE WHEN dataFimTransitoJulgado IS NOT NULL
            THEN 'Julgamento contem IRREGULAR ou MULTA com transito localizado.'
            ELSE 'Julgamento contem IRREGULAR ou MULTA sem transito localizado.'
          END AS motivo,
          julgamentoOriginal AS julgamento,
          CASE WHEN dataFimTransitoJulgado IS NOT NULL THEN 'com_transito' ELSE 'sem_transito' END AS transito,
          CASE WHEN dataFimTransitoJulgado IS NOT NULL
            THEN 'Revisao prioritaria obrigatoria.'
            ELSE 'Verificar andamento, recurso e transito.'
          END AS acao,
          CASE WHEN dataFimTransitoJulgado IS NOT NULL THEN 0 ELSE 1 END AS ordem
        FROM julgamentos_base
        WHERE ${sqlAlertaJulgamentoNorm}
        ORDER BY ordem, numeroProcesso
      ),
      ambiguos AS (
        SELECT DISTINCT TOP (50)
          'revisao' AS severidade,
          'JULGAMENTO_AMBIGUO' AS codigo,
          numeroProcesso AS processo,
          codProtocolo,
          'Julgamento em categoria ambigua para decisao automatica.' AS motivo,
          julgamentoOriginal AS julgamento,
          CASE WHEN dataFimTransitoJulgado IS NOT NULL THEN 'com_transito' ELSE 'sem_transito' END AS transito,
          'Revisar manualmente pelo dicionario de julgamentos.' AS acao,
          2 AS ordem
        FROM julgamentos_base
        WHERE ${sqlAmbiguoJulgamentoNorm}
        ORDER BY numeroProcesso
      ),
      perfis AS (
        SELECT DISTINCT TOP (10)
          'revisao' AS severidade,
          'PERFIL_INSTITUCIONAL_OU_INDEFINIDO' AS codigo,
          numeroProcesso AS processo,
          codProtocolo,
          CONCAT('Perfil processual nao empresarial ou indefinido: ', tipoInteressadoOriginal, ' / ', tipoQualificacaoOriginal, '.') AS motivo,
          CAST(NULL AS varchar(max)) AS julgamento,
          CAST(NULL AS varchar(30)) AS transito,
          'Separar unidade/orgao de empresa privada e validar o vinculo.' AS acao,
          7 AS ordem
        FROM links
        WHERE tipoInteressado LIKE '%UNIDADE%' OR tipoInteressado LIKE '%JURISDICION%' OR tipoInteressado LIKE '%ORGAO%' OR tipoInteressado LIKE '%EXTERNO%' OR tipoInteressado LIKE '%NAO HA%' OR tipoInteressado LIKE '%NAO DEFINIDO%' OR tipoInteressado LIKE '%INDEFINIDO%' OR tipoQualificacao LIKE '%NAO HA%' OR tipoQualificacao LIKE '%NAO DEFINIDO%' OR tipoQualificacao LIKE '%INDEFINIDO%'
        ORDER BY numeroProcesso
      )
      SELECT severidade, codigo, processo, codProtocolo, motivo, julgamento, transito, acao
      FROM (
        SELECT severidade, codigo, processo, codProtocolo, motivo, julgamento, transito, acao, ordem FROM alertas
        UNION ALL
        SELECT severidade, codigo, processo, codProtocolo, motivo, julgamento, transito, acao, ordem FROM ambiguos
        UNION ALL
        SELECT severidade, codigo, processo, codProtocolo, motivo, julgamento, transito, acao, ordem FROM perfis
      ) e
      ORDER BY ordem, processo
    `,
    bindCodPessoas(codPessoas)
  );
}

export async function getCnpjAggregate(cnpj: string, nomesAlternativos: string[] = []): Promise<CnpjAggregateData> {
  return getPjAggregate({ cnpj, nome: null, nomesAlternativos });
}

function annotateConsolidacao(cadastro: CnpjCadastro[], consolidacao: ConsolidacaoExpansao | null | undefined): CnpjCadastro[] {
  if (!consolidacao) return cadastro;
  const roles = new Map<number, Set<"PESSOA_PRINCIPAL" | "PESSOA_SUBSTITUIDA">>();
  const statuses = new Map<number, Set<string | null>>();
  const add = (cod: number, role: "PESSOA_PRINCIPAL" | "PESSOA_SUBSTITUIDA", status: string | null) => {
    if (!roles.has(cod)) roles.set(cod, new Set());
    if (!statuses.has(cod)) statuses.set(cod, new Set());
    roles.get(cod)!.add(role);
    statuses.get(cod)!.add(status);
  };
  for (const grupo of consolidacao.grupos) {
    add(grupo.codPessoaPrincipal, "PESSOA_PRINCIPAL", grupo.status);
    for (const cod of grupo.codPessoasSubstituidas) add(cod, "PESSOA_SUBSTITUIDA", grupo.status);
  }
  return cadastro.map((item) => ({
    ...item,
    papeisConsolidacao: [...(roles.get(item.codPessoa) ?? [])],
    statusConsolidacao: [...(statuses.get(item.codPessoa) ?? [])]
  }));
}

function metadataBuscaDireta(chaves: PjBuscaChaves, cadastro: CnpjCadastro[]) {
  const porCnpj = new Set(cadastro.filter((item) => item.matchPorCnpj).map((item) => item.codPessoa));
  const porNome = new Set(
    cadastro
      .filter(
        (item) =>
          item.matchPorNome ||
          item.matchPorNomeExato ||
          item.matchPorNomeVariante ||
          item.matchPorTermosE ||
          item.matchPorTermosOu
      )
      .map((item) => item.codPessoa)
  );
  const chavesBuscaDivergentes = Boolean(
    chaves.cnpj &&
      (chaves.nome || (chaves.nomesAlternativos?.length ?? 0) > 0) &&
      (porCnpj.size === 0 || porNome.size === 0 || ![...porCnpj].some((cod) => porNome.has(cod)))
  );
  const nomesCanonicos = new Set(
    cadastro
      .filter((item) => porNome.has(item.codPessoa) && item.nome)
      .map((item) => expandCommonAbbreviations(normalizePessoaJuridicaName(item.nome!)))
  );
  return { chavesBuscaDivergentes, possivelHomonimo: nomesCanonicos.size > 1 };
}

export async function getPjAggregate(chaves: PjBuscaChaves): Promise<CnpjAggregateData> {
  if (shouldUseDemoMode()) {
    // Caso de validacao Fundacao Dorina Nowill (36 x 37) reproduzido no demo.
    if (isDemoDorinaChaves(chaves)) {
      const demo = getDemoDorinaAggregate(chaves);
      const cadastro = annotateConsolidacao(demo.cadastro, demo.consolidacao);
      return {
        ...demo,
        cadastro,
        ...metadataBuscaDireta(chaves, cadastro),
        opcoesBuscaAplicadas: normalizarOpcoesBuscaPessoaJuridica(chaves.nome, chaves.opcoesBusca),
        truncamentos: {
          cadastros: false,
          cadastrosConsolidados: false,
          consolidacao: false,
          processos: false,
          julgamentos: false
        }
      };
    }
    const demo = getDemoAggregate(demoKeyFromChaves(chaves));
    if (chaves.nomesAlternativos?.length) {
      const nomes = chaves.nomesAlternativos.map(normalizePessoaJuridicaName).filter(Boolean);
      const cadastro = demo.cadastro.map((item) => {
        const nome = normalizePessoaJuridicaName(item.nome ?? "");
        const exato = nomes.some((alternativo) => alternativo === nome);
        const parcial = nomes.some((alternativo) => nome.includes(alternativo) || alternativo.includes(nome));
        return {
          ...item,
          matchPorNome: item.matchPorNome || (!exato && parcial),
          matchPorNomeExato: item.matchPorNomeExato || exato
        };
      });
      return {
        ...demo,
        cadastro,
        ...metadataBuscaDireta(chaves, cadastro),
        opcoesBuscaAplicadas: normalizarOpcoesBuscaPessoaJuridica(chaves.nome, chaves.opcoesBusca),
        truncamentos: {
          cadastros: false,
          cadastrosConsolidados: false,
          consolidacao: false,
          processos: false,
          julgamentos: false
        }
      };
    }
    if (!chaves.cnpj && chaves.nome) {
      // Busca por nome no demo: simula cadastro antigo sem CNPJ preenchido.
      const opcoes = normalizarOpcoesBuscaPessoaJuridica(chaves.nome, chaves.opcoesBusca);
      const aggregate = {
        ...demo,
        cadastro: demo.cadastro.map((item) => ({
          ...item,
          cnpj: null,
          matchPorCnpj: false,
          matchPorNome: !opcoes.modoExato,
          matchPorNomeExato: opcoes.modoExato,
          matchPorTermosE: !opcoes.modoExato && opcoes.operadorTermos === "E" && opcoes.termos.length > 0,
          matchPorTermosOu: !opcoes.modoExato && opcoes.operadorTermos === "OU" && opcoes.termos.length > 0
        }))
      };
      return {
        ...aggregate,
        ...metadataBuscaDireta(chaves, aggregate.cadastro),
        opcoesBuscaAplicadas: opcoes,
        truncamentos: {
          cadastros: false,
          cadastrosConsolidados: false,
          consolidacao: false,
          processos: false,
          julgamentos: false
        }
      };
    }
    return {
      ...demo,
      ...metadataBuscaDireta(chaves, demo.cadastro),
      opcoesBuscaAplicadas: normalizarOpcoesBuscaPessoaJuridica(chaves.nome, chaves.opcoesBusca),
      truncamentos: {
        cadastros: false,
        cadastrosConsolidados: false,
        consolidacao: false,
        processos: false,
        julgamentos: false
      }
    };
  }

  // Fase 1: resolve os cod_pessoa (unica varredura por CNPJ/nome/variantes).
  const cadastroDireto = await getCnpjCadastro(chaves);
  const cadastrosTruncados = wasTruncated(cadastroDireto);

  // Fase 1b: consolidacao de pessoas (camada 2 da busca ampliada). Somente
  // leitura; com fallback seguro quando a tabela oficial nao existe.
  const consolidacao = await expandirCodPessoasConsolidados(cadastroDireto.map((item) => item.codPessoa));
  const cadastroConsolidado =
    consolidacao.codPessoasAdicionais.length > 0
      ? await getCadastroByCodPessoas(consolidacao.codPessoasAdicionais)
      : [];
  const cadastrosConsolidadosTruncados = wasTruncated(cadastroConsolidado);
  const cadastro = annotateConsolidacao([...cadastroDireto, ...cadastroConsolidado], consolidacao);
  const codPessoas = cadastro.map((item) => item.codPessoa);

  // Fase 2: agregacoes parametrizadas pela lista resolvida (uniao das camadas).
  const [links, judgments, decisionFacts, criticalEvidence] = await Promise.all([
    getCnpjProcessLinks(codPessoas),
    getCnpjJudgments(codPessoas),
    getCnpjDecisionFacts(codPessoas),
    getCnpjCriticalEvidence(codPessoas)
  ]);
  return {
    cadastro,
    links,
    judgments,
    decisionFacts,
    criticalEvidence,
    source: "sqlserver",
    consolidacao,
    ...metadataBuscaDireta(chaves, cadastroDireto),
    opcoesBuscaAplicadas: normalizarOpcoesBuscaPessoaJuridica(chaves.nome, chaves.opcoesBusca),
    truncamentos: {
      cadastros: cadastrosTruncados,
      cadastrosConsolidados: cadastrosConsolidadosTruncados,
      consolidacao: Boolean(consolidacao.truncado),
      processos: wasTruncated(links),
      julgamentos: wasTruncated(judgments)
    }
  };
}

function normalizeDecisionFacts(row: CnpjDecisionFacts | undefined): CnpjDecisionFacts {
  const value = row ?? ({} as Partial<CnpjDecisionFacts>);
  return {
    totalCodPessoa: Number(value.totalCodPessoa ?? 0),
    totalProcessos: Number(value.totalProcessos ?? 0),
    totalJulgamentos: Number(value.totalJulgamentos ?? 0),
    totalAlertasComTransito: Number(value.totalAlertasComTransito ?? 0),
    totalAlertasSemTransito: Number(value.totalAlertasSemTransito ?? 0),
    totalJulgamentosAmbiguos: Number(value.totalJulgamentosAmbiguos ?? 0),
    totalFavoraveisComTransito: Number(value.totalFavoraveisComTransito ?? 0),
    totalProcessosSemJulgamento: Number(value.totalProcessosSemJulgamento ?? 0),
    totalPerfilInstitucionalOuIndefinido: Number(value.totalPerfilInstitucionalOuIndefinido ?? 0),
    temContratado: Boolean(value.temContratado),
    temResponsavel: Boolean(value.temResponsavel),
    temConsorciado: Boolean(value.temConsorciado),
    temUnidadeJurisdicionada: Boolean(value.temUnidadeJurisdicionada),
    temOrgaoExterno: Boolean(value.temOrgaoExterno),
    temIndefinido: Boolean(value.temIndefinido),
    temPerfilPrevidenciarioOuPessoal: Boolean(value.temPerfilPrevidenciarioOuPessoal),
    decisaoUsouTodosVinculos: Boolean(value.decisaoUsouTodosVinculos)
  };
}

function getDemoDecisionFacts(cnpj: string): CnpjDecisionFacts {
  const aggregate = getDemoAggregate(cnpj);
  return getDemoDecisionFactsFromAggregate(aggregate);
}

function getDemoDecisionFactsFromAggregate(aggregate: Pick<CnpjAggregateData, "cadastro" | "links" | "judgments">): CnpjDecisionFacts {
  const hasCadastro = aggregate.cadastro.length > 0;
  const hasProcess = aggregate.links.length > 0;
  const hasJudgment = aggregate.judgments.length > 0;
  const judgmentText = aggregate.judgments.map((item) => item.julgamentoDescricao ?? "").join(" ");
  const hasTransit = aggregate.judgments.some((item) => item.dataFimTransitoJulgado);
  return {
    totalCodPessoa: aggregate.cadastro.length,
    totalProcessos: hasProcess ? 1 : 0,
    totalJulgamentos: aggregate.judgments.length,
    totalAlertasComTransito: hasCadastro && matchesAnyTermo(judgmentText, alertaForteTermos) && hasTransit ? 1 : 0,
    totalAlertasSemTransito: hasCadastro && matchesAnyTermo(judgmentText, alertaForteTermos) && !hasTransit ? 1 : 0,
    totalJulgamentosAmbiguos: matchesAnyTermo(judgmentText, ambiguoTermos) ? 1 : 0,
    totalFavoraveisComTransito: matchesAnyTermo(judgmentText, favoravelTermos) && hasTransit ? 1 : 0,
    totalProcessosSemJulgamento: hasProcess && !hasJudgment ? 1 : 0,
    totalPerfilInstitucionalOuIndefinido: aggregate.links.some((item) => `${item.tipoInteressadoDescricao} ${item.tipoQualificacaoDescricao}`.match(/Unidade|Indefinido/)) ? 1 : 0,
    temContratado: aggregate.links.some((item) => item.tipoInteressadoDescricao?.includes("Contratado")),
    temResponsavel: aggregate.links.some((item) => item.tipoQualificacaoDescricao?.includes("Responsavel")),
    temConsorciado: false,
    temUnidadeJurisdicionada: aggregate.links.some((item) => item.tipoInteressadoDescricao?.includes("Unidade")),
    temOrgaoExterno: false,
    temIndefinido: aggregate.links.some((item) => item.tipoQualificacaoDescricao?.includes("Indefinido")),
    temPerfilPrevidenciarioOuPessoal: false,
    decisaoUsouTodosVinculos: true
  };
}

function getDemoCriticalEvidence(cnpj: string): CnpjCriticalEvidence[] {
  const facts = getDemoDecisionFactsFromAggregate(getDemoAggregate(cnpj));
  if (facts.totalAlertasComTransito > 0) {
    return [
      {
        severidade: "bloqueante",
        codigo: "ALERTA_FORTE_COM_TRANSITO",
        processo: `TC/${cnpj.slice(-6)}/2025`,
        codProtocolo: 80000 + Number(cnpj.slice(-2)),
        motivo: "Julgamento contem IRREGULAR ou MULTA com transito localizado.",
        julgamento: "Contas julgadas irregulares com multa",
        transito: "com_transito",
        acao: "Revisao prioritaria obrigatoria."
      }
    ];
  }
  return [];
}

export function getDemoAggregate(cnpj: string): CnpjAggregateData {
  const suffix = Number(cnpj.slice(-2));
  const cadastro: CnpjCadastro[] =
    suffix === 0
      ? []
      : [
          {
            codPessoa: 1000 + suffix,
            cnpj,
            nome: `Empresa Demonstracao ${suffix}`,
            matchPorCnpj: true,
            matchPorNome: false,
            matchPorNomeVariante: false,
            viaConsolidacao: false
          }
        ];

  if (cadastro.length === 0) {
    const empty = { cadastro, links: [], judgments: [] };
    return {
      ...empty,
      decisionFacts: getDemoDecisionFactsFromAggregate(empty),
      criticalEvidence: [],
      source: "demo"
    };
  }

  if (suffix % 7 === 0) {
    const withoutLinks = { cadastro, links: [], judgments: [] };
    return {
      ...withoutLinks,
      decisionFacts: getDemoDecisionFactsFromAggregate(withoutLinks),
      criticalEvidence: [],
      source: "demo"
    };
  }

  const linkBase: CnpjProcessLink = {
    codPessoa: cadastro[0].codPessoa,
    codProcesso: `TC/${String(90000 + suffix).padStart(6, "0")}/2025`,
    numeroProcesso: `TC/${String(90000 + suffix).padStart(6, "0")}/2025`,
    processoNumero: 90000 + suffix,
    processoAno: 2025,
    codProtocolo: 80000 + suffix,
    codTipoProcesso: 12,
    tipoProcessoSigla: "TC",
    tipoProcessoNome: "Contrato",
    codCompetencia: 1,
    competenciaDescricao: "Controle Externo",
    codNivelSigilo: null,
    codSituacao: 4,
    codTipoInteressado: 1,
    tipoInteressadoDescricao: suffix % 5 === 0 ? "Unidade jurisdicionada" : "Contratado",
    codTipoQualificacao: 2,
    tipoQualificacaoDescricao: suffix % 3 === 0 ? "Indefinido" : "Responsavel"
  };

  const judgments: CnpjJudgment[] =
    suffix % 6 === 0
      ? []
      : [
          {
            codProcesso: linkBase.codProcesso,
            codProtocolo: linkBase.codProtocolo,
            codSessaoItem: 70000 + suffix,
            codJulgamento: 501,
            julgamentoDescricao:
              suffix % 4 === 0
                ? "Aplicada multa"
                : suffix % 3 === 0
                  ? "Prescricao reconhecida"
                  : suffix % 2 === 0
                    ? "Contas julgadas irregulares com multa"
                    : "Aprovado com transito em julgado",
            dataDecisao: "2025-06-10T00:00:00",
            dataInicioTransitoJulgado: suffix % 4 === 0 ? null : "2025-07-01T00:00:00",
            dataFimTransitoJulgado: suffix % 4 === 0 ? null : "2025-08-01T00:00:00"
          }
        ];

  const demoPartial = { cadastro, links: [linkBase], judgments };
  const decisionFacts = getDemoDecisionFactsFromAggregate(demoPartial);
  const criticalEvidence =
    decisionFacts.totalAlertasComTransito > 0
      ? [
          {
            severidade: "bloqueante" as const,
            codigo: "ALERTA_FORTE_COM_TRANSITO",
            processo: linkBase.numeroProcesso,
            codProtocolo: linkBase.codProtocolo,
            motivo: "Julgamento contem IRREGULAR ou MULTA com transito localizado.",
            julgamento: "Contas julgadas irregulares com multa",
            transito: "com_transito",
            acao: "Revisao prioritaria obrigatoria."
          }
        ]
      : [];

  return { cadastro, links: [linkBase], judgments, decisionFacts, criticalEvidence, source: "demo" };
}
