import sql from "mssql";
import { shouldUseDemoMode } from "../../config/env";
import { executeReadOnlyQuery } from "../../db/sqlServer";
import { logger } from "../../utils/logger";

/**
 * Abstracao SOMENTE LEITURA sobre o sistema "Consolidacao de Registros de
 * Pessoas" do eTCM (tela legada Consolidacao_Cod_Pessoa.aspx — analise em
 * docs/saneamento/13_analise_codigo_legado_consolidacao_pessoas.md).
 *
 * Estrutura REAL confirmada por metadados na replica (2026-07-10; oficialidade
 * pendente de confirmacao do DBA):
 *   comum.tConsolidacaoPessoa      (cod, cod_pessoa_principal, cod_status,
 *                                   UsuarioSolicitante, DataHora*, cod_tipo)
 *   comum.tConsolidacaoPessoaItem  (cod, cod_ConsolidacaoPessoa,
 *                                   cod_pessoa_substituido)
 *   comum.tStatusConsolidacaoPessoa (cod, Descricao)
 *
 * Este repositorio NAO assume esses nomes fixos: descobre a estrutura por
 * INFORMATION_SCHEMA aceitando as variacoes conhecidas de nome de coluna,
 * valida todos os identificadores por whitelist (^[A-Za-z0-9_]+$), embute
 * apenas identificadores validados (valores sao sempre parametrizados) e
 * opera com FALLBACK seguro quando a estrutura nao existe: informa a lacuna e
 * a busca ampliada segue por CNPJ + nome normalizado + abreviacoes.
 *
 * Nenhuma escrita ocorre aqui (todas as queries passam por assertReadOnly).
 */

export type ConsolidacaoDescoberta = {
  disponivel: boolean;
  /** "schema.tabela" do cabecalho da consolidacao (identificadores validados). */
  tabelaCabecalho: string | null;
  /** "schema.tabela" dos itens (pessoas substituidas). */
  tabelaItem: string | null;
  /** Coluna do item que referencia o cabecalho (ex.: cod_ConsolidacaoPessoa). */
  colunaItemFk: string | null;
  /** Coluna do item com o cod_pessoa substituido (ex.: cod_pessoa_substituido). */
  colunaItemPessoa: string | null;
  /** Coluna de status no cabecalho (ex.: status ou cod_status). */
  colunaStatus: string | null;
  /** "schema.tabela" de dominio de status (quando cod_status e FK). */
  tabelaStatus: string | null;
  truncado?: boolean;
  observacao: string;
};

export type ConsolidacaoGrupo = {
  codConsolidacao: number;
  codPessoaPrincipal: number;
  codPessoasSubstituidas: number[];
  /** Status do fluxo legado (ex.: Rascunho, Solicitado, Processado). */
  status: string | null;
};

export type ConsolidacaoExpansao = {
  origem: "tabela_oficial" | "fallback_indisponivel" | "demo";
  disponivel: boolean;
  /** cod_pessoa do grupo consolidado que NAO estavam na lista de entrada. */
  codPessoasAdicionais: number[];
  grupos: ConsolidacaoGrupo[];
  aviso: string | null;
  /** Consulta atingiu o limite tecnico e pode nao conter todos os membros. */
  truncado?: boolean;
};

export const MAX_CONSOLIDACAO_ROWS = 500;
export const MAX_CONSOLIDACAO_DISCOVERY_ROWS = 500;

/**
 * Somente estados inequivocamente finais recebem confianca alta. A negacao e
 * verificada antes do termo "PROCESSADO", evitando o bug de classificar
 * "Nao processado" como processado.
 */
export function isConsolidacaoClearlyProcessed(status: string | null | undefined): boolean {
  if (!status) return false;
  const normalized = status
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
  if (!normalized || /\b(NAO|EM|AGUARDANDO|PENDENTE|RASCUNHO|SOLICITADO)\b/.test(normalized)) return false;
  return /\b(PROCESSADO|CONCLUIDO|FINALIZADO)\b/.test(normalized);
}

const IDENTIFIER_RE = /^[A-Za-z0-9_]+$/;

/** Variacoes conhecidas de nomes de coluna (comparadas em caixa baixa). */
const COLUNAS_ITEM_FK = ["cod_consolidacao_pessoa", "cod_consolidacaopessoa"];
const COLUNAS_ITEM_PESSOA = ["cod_pessoa", "cod_pessoa_substituido"];
const COLUNAS_STATUS = ["status", "cod_status"];

type ColumnRow = { tableSchema: string; tableName: string; columnName: string };

let discoveryCache: ConsolidacaoDescoberta | null = null;

/** Limpa o cache de descoberta (uso em testes). */
export function resetConsolidacaoDiscoveryCache(): void {
  discoveryCache = null;
}

function quoteIdentifier(schemaTable: string): string {
  const [schema, table] = schemaTable.split(".");
  return `[${schema}].[${table}]`;
}

function isSafeIdentifier(value: string): boolean {
  return IDENTIFIER_RE.test(value);
}

/**
 * Descobre por metadados as tabelas do sistema de consolidacao. Resultado
 * fica em cache por processo (a estrutura do banco nao muda em runtime).
 */
export async function descobrirEstruturasConsolidacao(): Promise<ConsolidacaoDescoberta> {
  if (discoveryCache) return discoveryCache;

  if (shouldUseDemoMode()) {
    discoveryCache = {
      disponivel: true,
      tabelaCabecalho: "demo.consolidacao_pessoa",
      tabelaItem: "demo.consolidacao_pessoa_item",
      colunaItemFk: "cod_consolidacao_pessoa",
      colunaItemPessoa: "cod_pessoa_substituido",
      colunaStatus: "status",
      tabelaStatus: null,
      truncado: false,
      observacao: "Modo demonstracao: estrutura simulada."
    };
    return discoveryCache;
  }

  try {
    const rows = await executeReadOnlyQuery<ColumnRow>(
      `
        SELECT TOP (${MAX_CONSOLIDACAO_DISCOVERY_ROWS + 1})
          c.TABLE_SCHEMA AS tableSchema,
          c.TABLE_NAME AS tableName,
          c.COLUMN_NAME AS columnName
        FROM INFORMATION_SCHEMA.COLUMNS c
        WHERE LOWER(c.TABLE_NAME) LIKE '%consolida%'
        ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION
      `
    );

    // Mapa tabela -> (coluna em caixa baixa -> nome original), com
    // identificadores fora da whitelist descartados.
    const byTable = new Map<string, Map<string, string>>();
    const descobertaTruncada = rows.length > MAX_CONSOLIDACAO_DISCOVERY_ROWS;
    for (const row of rows.slice(0, MAX_CONSOLIDACAO_DISCOVERY_ROWS)) {
      if (!isSafeIdentifier(row.tableSchema) || !isSafeIdentifier(row.tableName) || !isSafeIdentifier(row.columnName)) {
        continue;
      }
      const key = `${row.tableSchema}.${row.tableName}`;
      if (!byTable.has(key)) byTable.set(key, new Map());
      byTable.get(key)!.set(row.columnName.toLowerCase(), row.columnName);
    }

    let tabelaCabecalho: string | null = null;
    let tabelaItem: string | null = null;
    let colunaItemFk: string | null = null;
    let colunaItemPessoa: string | null = null;
    let colunaStatus: string | null = null;
    let tabelaStatus: string | null = null;

    for (const [table, columns] of byTable) {
      const tableNameLower = table.toLowerCase();
      if (!tabelaCabecalho && columns.has("cod") && columns.has("cod_pessoa_principal")) {
        tabelaCabecalho = table;
        colunaStatus = COLUNAS_STATUS.map((c) => columns.get(c)).find(Boolean) ?? null;
      }
      if (!tabelaItem) {
        const fk = COLUNAS_ITEM_FK.map((c) => columns.get(c)).find(Boolean) ?? null;
        const pessoa = COLUNAS_ITEM_PESSOA.map((c) => columns.get(c)).find(Boolean) ?? null;
        if (fk && pessoa) {
          tabelaItem = table;
          colunaItemFk = fk;
          colunaItemPessoa = pessoa;
        }
      }
      if (!tabelaStatus && /statusconsolida/.test(tableNameLower) && columns.has("cod") && columns.has("descricao")) {
        tabelaStatus = table;
      }
    }

    const disponivel = !descobertaTruncada && Boolean(tabelaCabecalho && tabelaItem);
    const candidatas = [...byTable.keys()].slice(0, 10).join(", ");
    discoveryCache = {
      disponivel,
      tabelaCabecalho,
      tabelaItem,
      colunaItemFk,
      colunaItemPessoa,
      colunaStatus,
      tabelaStatus,
      truncado: descobertaTruncada,
      observacao: disponivel
        ? `Estrutura de consolidacao localizada por metadados (cabecalho ${tabelaCabecalho}, item ${tabelaItem}, coluna de pessoa ${colunaItemPessoa}); confirmar oficialidade com o DBA.`
        : descobertaTruncada
          ? `Descoberta de metadados atingiu o limite de ${MAX_CONSOLIDACAO_DISCOVERY_ROWS} colunas; estrutura parcial nao sera usada.`
          : `Nenhuma tabela com o formato esperado (cod + cod_pessoa_principal / fk de consolidacao + cod_pessoa[_substituido]) foi localizada; ${byTable.size} tabela(s) candidatas inspecionadas${candidatas ? ` (${candidatas})` : ""}. Pergunta aberta para o DBA.`
    };
    return discoveryCache;
  } catch (error) {
    logger.warn("Descoberta de consolidacao de pessoas falhou; busca segue em fallback.", error);
    // Nao cacheia falha transitoria de conexao: tenta de novo na proxima consulta.
    return {
      disponivel: false,
      tabelaCabecalho: null,
      tabelaItem: null,
      colunaItemFk: null,
      colunaItemPessoa: null,
      colunaStatus: null,
      tabelaStatus: null,
      truncado: false,
      observacao: "Falha ao inspecionar metadados de consolidacao (ver logs); fallback por CNPJ + nome + abreviacoes."
    };
  }
}

type ExpansaoRow = {
  codConsolidacao: number;
  codPessoaPrincipal: number;
  statusConsolidacao: string | null;
  codPessoaItem: number | null;
};

/** Demo do caso Fundacao Dorina Nowill: grupo "Solicitado" (ainda nao processado). */
const DEMO_DORINA_GRUPO: ConsolidacaoGrupo = {
  codConsolidacao: 999001,
  codPessoaPrincipal: 900001,
  codPessoasSubstituidas: [900002, 900003, 900004],
  status: "Solicitado"
};

function expansaoDemo(codPessoas: number[]): ConsolidacaoExpansao {
  const doGrupo = new Set([DEMO_DORINA_GRUPO.codPessoaPrincipal, ...DEMO_DORINA_GRUPO.codPessoasSubstituidas]);
  const pertence = codPessoas.some((cod) => doGrupo.has(cod));
  if (!pertence) {
    return { origem: "demo", disponivel: true, codPessoasAdicionais: [], grupos: [], aviso: null };
  }
  const entrada = new Set(codPessoas);
  return {
    origem: "demo",
    disponivel: true,
    codPessoasAdicionais: [...doGrupo].filter((cod) => !entrada.has(cod)),
    grupos: [DEMO_DORINA_GRUPO],
    aviso:
      "Consolidacao simulada (modo demonstracao): grupo com status 'Solicitado' — a consolidacao ainda nao foi processada no eTCM."
  };
}

/**
 * Localiza todos os cod_pessoa vinculados aos grupos de consolidacao que
 * contem qualquer um dos cod_pessoa informados (como principal OU como
 * substituido) e devolve os codigos adicionais + evidencia por grupo.
 */
export async function expandirCodPessoasConsolidados(codPessoas: number[]): Promise<ConsolidacaoExpansao> {
  if (codPessoas.length === 0) {
    return { origem: "fallback_indisponivel", disponivel: false, codPessoasAdicionais: [], grupos: [], aviso: null };
  }

  if (shouldUseDemoMode()) return expansaoDemo(codPessoas);

  const descoberta = await descobrirEstruturasConsolidacao();
  if (
    !descoberta.disponivel ||
    !descoberta.tabelaCabecalho ||
    !descoberta.tabelaItem ||
    !descoberta.colunaItemFk ||
    !descoberta.colunaItemPessoa
  ) {
    return {
      origem: "fallback_indisponivel",
      disponivel: false,
      codPessoasAdicionais: [],
      grupos: [],
      aviso:
        "Tabela oficial de consolidacao de pessoas nao localizada/confirmada na replica; a busca usou apenas CNPJ + nome normalizado + abreviacoes (confianca reduzida). " +
        descoberta.observacao
    };
  }

  const header = quoteIdentifier(descoberta.tabelaCabecalho);
  const item = quoteIdentifier(descoberta.tabelaItem);
  const itemFk = `[${descoberta.colunaItemFk}]`;
  const itemPessoa = `[${descoberta.colunaItemPessoa}]`;

  // Status legivel: coluna texto direta OU FK cod_status -> tabela de dominio.
  const usaDominioStatus = Boolean(
    descoberta.colunaStatus && descoberta.colunaStatus.toLowerCase() === "cod_status" && descoberta.tabelaStatus
  );
  const joinStatus = usaDominioStatus
    ? `LEFT JOIN ${quoteIdentifier(descoberta.tabelaStatus!)} st ON st.[cod] = h.[${descoberta.colunaStatus}]`
    : "";
  const statusExpr = usaDominioStatus
    ? "CONVERT(varchar(80), st.[descricao])"
    : descoberta.colunaStatus
      ? `CONVERT(varchar(80), h.[${descoberta.colunaStatus}])`
      : "CAST(NULL AS varchar(80))";

  const values = codPessoas.map((_, index) => `(@cp${index})`).join(", ");

  try {
    const rows = await executeReadOnlyQuery<ExpansaoRow>(
      `
        WITH pessoa AS (SELECT codPessoa FROM (VALUES ${values}) AS v(codPessoa)),
        grupos AS (
          SELECT DISTINCT
            h.[cod] AS codConsolidacao,
            h.[cod_pessoa_principal] AS codPessoaPrincipal,
            ${statusExpr} AS statusConsolidacao
          FROM ${header} h
          ${joinStatus}
          LEFT JOIN ${item} i
            ON i.${itemFk} = h.[cod]
          WHERE h.[cod_pessoa_principal] IN (SELECT codPessoa FROM pessoa)
             OR i.${itemPessoa} IN (SELECT codPessoa FROM pessoa)
        )
        SELECT DISTINCT TOP (${MAX_CONSOLIDACAO_ROWS + 1})
          g.codConsolidacao,
          g.codPessoaPrincipal,
          g.statusConsolidacao,
          i.${itemPessoa} AS codPessoaItem
        FROM grupos g
        LEFT JOIN ${item} i
          ON i.${itemFk} = g.codConsolidacao
        ORDER BY g.codConsolidacao
      `,
      (request: sql.Request) => {
        codPessoas.forEach((cod, index) => request.input(`cp${index}`, sql.Int, cod));
        return request;
      }
    );

    const truncado = rows.length > MAX_CONSOLIDACAO_ROWS;
    const grupos = new Map<number, ConsolidacaoGrupo>();
    for (const row of rows.slice(0, MAX_CONSOLIDACAO_ROWS)) {
      if (!grupos.has(row.codConsolidacao)) {
        grupos.set(row.codConsolidacao, {
          codConsolidacao: row.codConsolidacao,
          codPessoaPrincipal: row.codPessoaPrincipal,
          codPessoasSubstituidas: [],
          status: row.statusConsolidacao ?? null
        });
      }
      const grupo = grupos.get(row.codConsolidacao)!;
      if (row.codPessoaItem !== null && !grupo.codPessoasSubstituidas.includes(row.codPessoaItem)) {
        grupo.codPessoasSubstituidas.push(row.codPessoaItem);
      }
    }

    const entrada = new Set(codPessoas);
    const adicionais = new Set<number>();
    for (const grupo of grupos.values()) {
      for (const cod of [grupo.codPessoaPrincipal, ...grupo.codPessoasSubstituidas]) {
        if (!entrada.has(cod)) adicionais.add(cod);
      }
    }

    return {
      origem: "tabela_oficial",
      disponivel: true,
      codPessoasAdicionais: [...adicionais],
      grupos: [...grupos.values()],
      truncado,
      aviso:
        truncado
          ? `A consulta de consolidacao atingiu o limite de ${MAX_CONSOLIDACAO_ROWS} linhas; cobertura incompleta e revisao manual obrigatoria.`
          : grupos.size > 0
          ? "Grupos de consolidacao de pessoas foram considerados na busca; conferir status do grupo (rascunho/solicitado ainda nao substituem cadastros)."
          : null
    };
  } catch (error) {
    logger.warn("Consulta de consolidacao de pessoas falhou; busca segue em fallback.", error);
    return {
      origem: "fallback_indisponivel",
      disponivel: false,
      codPessoasAdicionais: [],
      grupos: [],
      truncado: false,
      aviso: "Consulta a consolidacao de pessoas falhou nesta execucao; a busca usou apenas CNPJ + nome + abreviacoes."
    };
  }
}
