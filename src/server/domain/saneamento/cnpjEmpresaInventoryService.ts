import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import sql from "mssql";
import { env, resolveFromProject, shouldUseDemoMode } from "../../config/env";
import { executeReadOnlyQuery } from "../../db/sqlServer";
import { isValidCnpj, maskCnpj, normalizeCnpj } from "../cnpj";
import { normalizePessoaJuridicaName } from "./pessoaJuridicaNameNormalizer";
import { descobrirEstruturasConsolidacao } from "./pessoaConsolidationRepository";
import { AUSENCIA, DICIONARIO_AUSENCIA } from "./cnpjInventoryMissingValues";
import {
  buscarVinculosProcessuais,
  emLotes,
  DEFAULT_PROCESS_BATCH_SIZE,
  RELACIONAMENTOS_UTILIZADOS,
  type VinculoProcessualRow
} from "./cnpjInventoryRepository";
import {
  COLUMNS,
  INVENTORY_SHEET_NAMES,
  type ColumnDefinition,
  type InventorySheetName
} from "./inventory/inventorySheetCatalog";
import { agregarProcessos, type ResultadoAgregacao } from "./inventory/processos/processosAggregator";
import {
  construirAgregadoProcessual,
  construirLinhaProcesso,
  VERSAO_REGRA_PROCESSOS
} from "./inventory/processos/processosSheetBuilder";
import { validarProcessos, type ResultadoValidacaoProcessual } from "./inventory/processos/processosValidator";

/**
 * Inventario RESTRITO de CNPJs e cadastros de pessoa juridica da replica eTCM.
 *
 * Excecao de LGPD deliberada e confinada a este modulo: CNPJ completo e nome
 * empresarial podem existir no XLSX restrito. Eles nunca aparecem no console,
 * no relatorio Markdown ou nos logs. CPF nunca e selecionado nem exportado.
 * Todas as consultas ao SQL Server passam pela guarda somente leitura.
 *
 * O catalogo de abas/colunas vive em `inventory/inventorySheetCatalog.ts` e o
 * bloco processual em `inventory/processos/*` â€” este arquivo ORQUESTRA: le a
 * fonte, delega agregacao e montagem, valida e grava.
 */

/**
 * Falha de uma REGRA NOSSA (validacao cruzada, cobertura, guarda de escopo).
 *
 * Existe para separar o que pode ser impresso do que nao pode: a mensagem de uma
 * regra propria e escrita por nos e contem apenas contagens e nomes de coluna,
 * enquanto um erro de driver pode carregar host, instancia, banco e login. O
 * comando imprime a primeira e silencia a segunda.
 */
export class InventoryRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InventoryRuleError";
  }
}

export const INVENTORY_EXPORT_DIR = "./data/saneamento/exports";
export const INVENTORY_REPORT_DIR = "./data/saneamento/reports";
export { INVENTORY_SHEET_NAMES };
export type { InventorySheetName };

const INVENTORY_BATCH_SIZE = 1_000;
const CONSOLIDATION_ROW_LIMIT = 100_001;
const EXCEL_CELL_LIMIT = 32_767;
const IDENTIFIER_RE = /^[A-Za-z0-9_]+$/;
const CNPJ_CLEAR_PATTERN = /\b\d{14}\b|\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/;
const CPF_PATTERN = /\b\d{11}\b|\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/;
const CPF_REDACT_PATTERN = /\b(?:\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})\b/g;
const CPF_REDACTION_EXEMPT_KEYS = new Set([
  "cnpjOriginal",
  "cnpjFormatado",
  "cnpjNormalizado",
  "cnpjsFormatados",
  "codPessoa",
  "codPessoas",
  "codPessoaPrincipal",
  "grupoConsolidacao",
  // A aba `Processos_Por_CNPJ` usa a propria chave snake_case como cabecalho.
  "cnpj_normalizado",
  "cnpj_formatado",
  "numero_processo_formatado"
]);
const CPF_SCAN_EXEMPT_HEADERS = new Set([
  // Estes campos recebem somente valores previamente normalizados como CNPJ
  // de 14 digitos; formatos legados podem conter um trecho contiguo de 11.
  "cnpj_original",
  "cnpj_formatado",
  "cnpj_normalizado",
  "cnpjs_formatados",
  // Identificadores tecnicos nao sao documentos pessoais. Sem esta isencao, um
  // cod_protocolo de exatamente 11 digitos abortaria a exportacao inteira como
  // se fosse CPF.
  "cod_pessoa",
  "cod_pessoas",
  "cod_pessoas_vinculados",
  "cod_pessoa_principal",
  "cod_processo",
  "cod_protocolo",
  "cod_tipo_processo",
  "numero_processo",
  "numero_processo_formatado",
  "ano_processo",
  // Colunas TIPADAS como data. A leitura de validacao roda com `styles: "ignore"`
  // e por isso nao sabe que a celula e uma data: recebe o serial do Excel, cuja
  // parte fracionaria pode formar 11 digitos seguidos e disparar falso positivo
  // de CPF. A isencao e derivada do catalogo (toda coluna com `numFmt`), para nao
  // depender de alguem lembrar de inclui-la ao criar a proxima coluna de data.
  ...Object.values(COLUMNS)
    .flat()
    .filter((coluna) => Boolean(coluna.numFmt))
    .map((coluna) => coluna.header)
]);

const LEGACY_PJ_TOKEN_SQL = `(
  UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI LIKE '%FUNDACAO%'
  OR UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI LIKE '%ASSOCIACAO%'
  OR UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI LIKE '%INSTITUTO%'
  OR UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI LIKE '% LTDA%'
  OR UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI LIKE '% S/A%'
  OR UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI LIKE '%EIRELI%'
  OR UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI LIKE '%EMPRESA%'
  OR UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI LIKE '%COMPANHIA%'
  OR UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI LIKE '%COOPERATIVA%'
  OR UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI LIKE '%CONSORCIO%'
  OR UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI LIKE '%SOCIEDADE%'
)`;

/** Consulta principal: colunas explicitas, TOP parametrizado e keyset por cod. */
export const INVENTORY_SELECT_SQL = `
  SELECT TOP (@batch)
    pe.cod AS codPessoa,
    pe.nome AS nomePessoa,
    pe.cod_tipo AS codTipo,
    tc.descricao AS tipoDescricao,
    pj.cnpj AS documentoEmpresa,
    pj.razao_social AS razaoSocial,
    CASE WHEN pj.cod_pessoa IS NOT NULL THEN 1 ELSE 0 END AS temPessoaJuridica,
    CASE WHEN pf.cod_pessoa IS NOT NULL THEN 1 ELSE 0 END AS temPessoaFisica,
    CASE WHEN pf.cod_pessoa IS NOT NULL AND pf.cpf IS NULL THEN 1 ELSE 0 END AS pessoaFisicaCpfNulo
  FROM comum.pessoa pe
  LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa = pe.cod
  LEFT JOIN comum.pessoa_fisica pf ON pf.cod_pessoa = pe.cod
  LEFT JOIN comum.tipo_classificacao tc ON tc.cod = pe.cod_tipo
  WHERE pe.cod > @ultimoCod
    AND (
      pj.cod_pessoa IS NOT NULL
      OR pe.cod_tipo = @tipoJuridica
      OR UPPER(ISNULL(tc.descricao, '')) COLLATE Latin1_General_CI_AI LIKE '%JURIDIC%'
      OR (
        pf.cod_pessoa IS NOT NULL
        AND pf.cpf IS NULL
        AND ${LEGACY_PJ_TOKEN_SQL}
      )
    )
  ORDER BY pe.cod
`;

const INVENTORY_METADATA_SQL = `
  SELECT TOP (200)
    c.TABLE_SCHEMA AS tableSchema,
    c.TABLE_NAME AS tableName,
    c.COLUMN_NAME AS columnName,
    c.DATA_TYPE AS dataType
  FROM INFORMATION_SCHEMA.COLUMNS c
  WHERE (c.TABLE_SCHEMA = @schemaComum AND c.TABLE_NAME = @pessoa)
     OR (c.TABLE_SCHEMA = @schemaComum AND c.TABLE_NAME = @pessoaJuridica)
     OR (c.TABLE_SCHEMA = @schemaComum AND c.TABLE_NAME = @pessoaFisica)
     OR (c.TABLE_SCHEMA = @schemaComum AND c.TABLE_NAME = @tipoClassificacao)
  ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION
`;

type MetadataRow = {
  tableSchema: string;
  tableName: string;
  columnName: string;
  dataType: string;
};

type SqlInventoryRow = {
  codPessoa: number;
  nomePessoa: string | null;
  codTipo: number | null;
  tipoDescricao: string | null;
  documentoEmpresa: string | null;
  razaoSocial: string | null;
  temPessoaJuridica: number | boolean;
  temPessoaFisica: number | boolean;
  pessoaFisicaCpfNulo: number | boolean;
};

export type InventorySourceRow = {
  codPessoa: number;
  nomePessoa: string | null;
  razaoSocial: string | null;
  codTipo: number | null;
  tipoDescricao: string | null;
  documentoEmpresa: string | null;
  temPessoaJuridica: boolean;
  temPessoaFisica: boolean;
  pessoaFisicaCpfNulo: boolean;
  sigla?: string | null;
  situacao?: string | null;
  ug?: string | null;
  origem?: string | null;
  externoId?: string | null;
  dataCriacao?: string | Date | null;
  dataExtincao?: string | Date | null;
  dtProcessoMaisVelho?: string | Date | null;
  dtProcessoMaisNovo?: string | Date | null;
  codPessoaPrincipal?: number | null;
  indicadorPessoaPrincipal?: boolean;
  indicadorPessoaSubstituida?: boolean;
  grupoConsolidacao?: string | null;
  observacaoConsolidacao?: string | null;
};

export type InventorySourceMetadata = {
  ambiente: string;
  modoExecucao: string;
  bancoOrigem: string;
  tabelaOrigemPrincipal: string;
  tabelasConsultadas: string[];
  observacoes: string[];
};

export interface InventoryDataSource {
  prepare(): Promise<InventorySourceMetadata>;
  rows(batchSize: number): AsyncIterable<InventorySourceRow>;
  /**
   * Vinculos processuais dos `cod_pessoa` informados, em LOTES (nunca um por
   * CNPJ). Obrigatorio de proposito: uma fonte que nao respondesse a esta
   * pergunta produziria a aba `Processos_Por_CNPJ` vazia sem que ninguem notasse.
   */
  vinculosProcessuais(codPessoas: readonly number[]): Promise<VinculoProcessualRow[]>;
}

type ConsolidationInfo = {
  codPessoaPrincipal: number | null;
  indicadorPessoaPrincipal: boolean;
  indicadorPessoaSubstituida: boolean;
  grupos: Set<string>;
  statuses: Set<string>;
};

type PreparedSqlState = {
  metadata: InventorySourceMetadata;
  consolidationByPerson: Map<number, ConsolidationInfo>;
};

class SqlInventoryDataSource implements InventoryDataSource {
  private prepared: PreparedSqlState | null = null;

  async prepare(): Promise<InventorySourceMetadata> {
    if (this.prepared) return this.prepared.metadata;
    if (shouldUseDemoMode()) {
      throw new InventoryRuleError("A exportacao restrita exige conexao real com a replica SQL Server; modo mock/demo esta ativo.");
    }
    if (!env.SQLSERVER_READONLY) {
      throw new InventoryRuleError("A exportacao restrita foi bloqueada porque SQLSERVER_READONLY nao esta habilitado.");
    }

    await verifyRequiredSchema();
    const consolidation = await loadConsolidationLookup();
    const tables = [
      "comum.pessoa",
      "comum.pessoa_juridica",
      "comum.pessoa_fisica",
      "comum.tipo_classificacao",
      "etce.interessado_processo",
      "etce.processo",
      "etce.tipo_processo"
    ];
    if (consolidation.tables.length > 0) tables.push(...consolidation.tables);

    this.prepared = {
      consolidationByPerson: consolidation.byPerson,
      metadata: {
        ambiente: env.APP_ENV,
        modoExecucao: "real-readonly",
        bancoOrigem: env.SQLSERVER_DATABASE || "etcm",
        tabelaOrigemPrincipal: "comum.pessoa + comum.pessoa_juridica",
        tabelasConsultadas: [...new Set(tables)],
        observacoes: [
          "CPF nao foi selecionado; a coluna comum.pessoa_fisica.cpf foi usada somente em predicados IS NULL.",
          "cod_pessoa e um CADASTRO, nao uma empresa distinta; agrupamentos por nome normalizado sao apenas heuristica de revisao.",
          "Endereco, municipio, UF, CEP, e-mail e telefone NAO existem em comum.pessoa_juridica no esquema consultado.",
          "Vinculo processual obtido por FK em etce.interessado_processo; a recuperacao VIA CONSOLIDACAO nao foi implementada.",
          consolidation.observation
        ]
      }
    };
    return this.prepared.metadata;
  }

  async *rows(batchSize: number): AsyncIterable<InventorySourceRow> {
    if (!this.prepared) await this.prepare();
    const consolidationByPerson = this.prepared?.consolidationByPerson ?? new Map<number, ConsolidationInfo>();
    let ultimoCod = 0;

    while (true) {
      const page = await executeReadOnlyQuery<SqlInventoryRow>(INVENTORY_SELECT_SQL, (request) =>
        request
          .input("batch", sql.Int, batchSize)
          .input("ultimoCod", sql.Int, ultimoCod)
          .input("tipoJuridica", sql.Int, 28)
      );
      if (page.length === 0) break;

      for (const item of page) {
        const consolidation = consolidationByPerson.get(Number(item.codPessoa));
        yield {
          codPessoa: Number(item.codPessoa),
          nomePessoa: item.nomePessoa ?? null,
          razaoSocial: item.razaoSocial ?? null,
          codTipo: item.codTipo === null ? null : Number(item.codTipo),
          tipoDescricao: item.tipoDescricao ?? null,
          documentoEmpresa: item.documentoEmpresa === null ? null : String(item.documentoEmpresa),
          temPessoaJuridica: Boolean(Number(item.temPessoaJuridica)),
          temPessoaFisica: Boolean(Number(item.temPessoaFisica)),
          pessoaFisicaCpfNulo: Boolean(Number(item.pessoaFisicaCpfNulo)),
          codPessoaPrincipal: consolidation?.codPessoaPrincipal ?? null,
          indicadorPessoaPrincipal: consolidation?.indicadorPessoaPrincipal ?? false,
          indicadorPessoaSubstituida: consolidation?.indicadorPessoaSubstituida ?? false,
          grupoConsolidacao: consolidation ? joinForCell(consolidation.grupos) : null,
          observacaoConsolidacao: consolidation?.statuses.size
            ? `Status: ${joinForCell(consolidation.statuses)}`
            : null
        };
      }

      const novoUltimoCod = Number(page[page.length - 1].codPessoa);
      if (!Number.isFinite(novoUltimoCod) || novoUltimoCod <= ultimoCod) {
        throw new InventoryRuleError("Paginacao do inventario nao avancou; exportacao interrompida para evitar loop ou perda de dados.");
      }
      ultimoCod = novoUltimoCod;
    }
  }

  /**
   * Uma consulta SET-BASED por lote de `cod_pessoa`. Com ~3 mil cadastros, sao
   * poucas idas ao banco em vez de milhares (problema N+1).
   */
  async vinculosProcessuais(codPessoas: readonly number[]): Promise<VinculoProcessualRow[]> {
    if (codPessoas.length === 0) return [];
    const tamanho = Number(process.env.INVENTORY_PROCESS_BATCH_SIZE ?? DEFAULT_PROCESS_BATCH_SIZE);
    const seguro = Number.isFinite(tamanho) && tamanho > 0 ? Math.min(tamanho, 1_000) : DEFAULT_PROCESS_BATCH_SIZE;
    const todos: VinculoProcessualRow[] = [];
    for (const lote of emLotes(codPessoas, seguro)) {
      todos.push(...(await buscarVinculosProcessuais(lote)));
    }
    return todos;
  }
}

export function createSqlInventoryDataSource(): InventoryDataSource {
  return new SqlInventoryDataSource();
}

async function verifyRequiredSchema(): Promise<void> {
  const rows = await executeReadOnlyQuery<MetadataRow>(INVENTORY_METADATA_SQL, (request) =>
    request
      .input("schemaComum", sql.NVarChar(128), "comum")
      .input("pessoa", sql.NVarChar(128), "pessoa")
      .input("pessoaJuridica", sql.NVarChar(128), "pessoa_juridica")
      .input("pessoaFisica", sql.NVarChar(128), "pessoa_fisica")
      .input("tipoClassificacao", sql.NVarChar(128), "tipo_classificacao")
  );

  const found = new Set(rows.map((row) => `${row.tableSchema.toLowerCase()}.${row.tableName.toLowerCase()}.${row.columnName.toLowerCase()}`));
  const required = [
    "comum.pessoa.cod",
    "comum.pessoa.nome",
    "comum.pessoa.cod_tipo",
    "comum.pessoa_juridica.cod_pessoa",
    "comum.pessoa_juridica.cnpj",
    "comum.pessoa_juridica.razao_social",
    "comum.pessoa_fisica.cod_pessoa",
    "comum.pessoa_fisica.cpf",
    "comum.tipo_classificacao.cod",
    "comum.tipo_classificacao.descricao"
  ];
  const missing = required.filter((key) => !found.has(key));
  if (missing.length > 0) {
    throw new InventoryRuleError(`Esquema obrigatorio do inventario nao confirmado por INFORMATION_SCHEMA: ${missing.join(", ")}.`);
  }
}

async function loadConsolidationLookup(): Promise<{
  byPerson: Map<number, ConsolidationInfo>;
  tables: string[];
  observation: string;
}> {
  const discovery = await descobrirEstruturasConsolidacao();
  if (
    !discovery.disponivel ||
    !discovery.tabelaCabecalho ||
    !discovery.tabelaItem ||
    !discovery.colunaItemFk ||
    !discovery.colunaItemPessoa
  ) {
    return {
      byPerson: new Map(),
      tables: [],
      observation: "Estrutura de consolidacao nao confirmada; campos de principal/substituida/grupo permanecem vazios."
    };
  }

  const identifiers = [
    ...discovery.tabelaCabecalho.split("."),
    ...discovery.tabelaItem.split("."),
    discovery.colunaItemFk,
    discovery.colunaItemPessoa,
    ...(discovery.colunaStatus ? [discovery.colunaStatus] : []),
    ...(discovery.tabelaStatus ? discovery.tabelaStatus.split(".") : [])
  ];
  if (identifiers.some((value) => !IDENTIFIER_RE.test(value))) {
    throw new InventoryRuleError("Identificador inseguro detectado na descoberta de consolidacao; exportacao interrompida.");
  }

  const header = quoteSchemaTable(discovery.tabelaCabecalho);
  const item = quoteSchemaTable(discovery.tabelaItem);
  const itemFk = `[${discovery.colunaItemFk}]`;
  const itemPerson = `[${discovery.colunaItemPessoa}]`;
  const useStatusTable = Boolean(
    discovery.colunaStatus?.toLowerCase() === "cod_status" && discovery.tabelaStatus
  );
  const statusJoin = useStatusTable
    ? `LEFT JOIN ${quoteSchemaTable(discovery.tabelaStatus as string)} st ON st.[cod] = h.[${discovery.colunaStatus}]`
    : "";
  const statusExpression = useStatusTable
    ? "CONVERT(varchar(80), st.[descricao])"
    : discovery.colunaStatus
      ? `CONVERT(varchar(80), h.[${discovery.colunaStatus}])`
      : "CAST(NULL AS varchar(80))";

  type ConsolidationRow = {
    codConsolidacao: number;
    codPessoaPrincipal: number;
    codPessoaSubstituida: number | null;
    statusConsolidacao: string | null;
  };

  const rows = await executeReadOnlyQuery<ConsolidationRow>(
    `
      SELECT DISTINCT TOP (@limit)
        h.[cod] AS codConsolidacao,
        h.[cod_pessoa_principal] AS codPessoaPrincipal,
        i.${itemPerson} AS codPessoaSubstituida,
        ${statusExpression} AS statusConsolidacao
      FROM ${header} h
      LEFT JOIN ${item} i ON i.${itemFk} = h.[cod]
      ${statusJoin}
      ORDER BY h.[cod], i.${itemPerson}
    `,
    (request) => request.input("limit", sql.Int, CONSOLIDATION_ROW_LIMIT)
  );
  if (rows.length >= CONSOLIDATION_ROW_LIMIT) {
    throw new InventoryRuleError("Estrutura de consolidacao excedeu o limite seguro; exportacao interrompida sem truncar dados.");
  }

  const byPerson = new Map<number, ConsolidationInfo>();
  for (const row of rows) {
    const group = String(row.codConsolidacao);
    const status = row.statusConsolidacao ? String(row.statusConsolidacao) : "STATUS_NAO_INFORMADO";
    mergeConsolidationInfo(byPerson, Number(row.codPessoaPrincipal), Number(row.codPessoaPrincipal), group, status, true, false);
    if (row.codPessoaSubstituida !== null) {
      mergeConsolidationInfo(
        byPerson,
        Number(row.codPessoaSubstituida),
        Number(row.codPessoaPrincipal),
        group,
        status,
        false,
        true
      );
    }
  }

  return {
    byPerson,
    tables: [discovery.tabelaCabecalho, discovery.tabelaItem, ...(discovery.tabelaStatus ? [discovery.tabelaStatus] : [])],
    observation: rows.length
      ? "Estrutura de consolidacao confirmada por metadados e incorporada ao inventario."
      : "Estrutura de consolidacao confirmada, sem grupos retornados na replica."
  };
}

function quoteSchemaTable(value: string): string {
  const parts = value.split(".");
  if (parts.length !== 2 || parts.some((part) => !IDENTIFIER_RE.test(part))) {
    throw new InventoryRuleError("Identificador schema.tabela invalido.");
  }
  return `[${parts[0]}].[${parts[1]}]`;
}

function mergeConsolidationInfo(
  map: Map<number, ConsolidationInfo>,
  codPessoa: number,
  codPessoaPrincipal: number,
  group: string,
  status: string,
  principal: boolean,
  substituted: boolean
): void {
  const current = map.get(codPessoa) ?? {
    codPessoaPrincipal,
    indicadorPessoaPrincipal: false,
    indicadorPessoaSubstituida: false,
    grupos: new Set<string>(),
    statuses: new Set<string>()
  };
  if (current.codPessoaPrincipal !== codPessoaPrincipal) current.codPessoaPrincipal = null;
  current.indicadorPessoaPrincipal ||= principal;
  current.indicadorPessoaSubstituida ||= substituted;
  current.grupos.add(group);
  current.statuses.add(status);
  map.set(codPessoa, current);
}

type CompanyAggregate = {
  codPessoa: number;
  nomeEmpresa: string;
  nomeNormalizado: string;
  classificacao: "PESSOA_JURIDICA_CONFIRMADA" | "INDEFINIDO_REQUER_REVISAO";
  row: InventorySourceRow;
  validCnpjs: Set<string>;
  invalidReasons: Set<string>;
  hasNonCnpjDocument: boolean;
};

type CnpjAggregate = {
  normalized: string;
  valid: boolean;
  originals: Set<string>;
  codPeople: Set<number>;
  companyNames: Set<string>;
  normalizedNames: Set<string>;
  situations: Set<string>;
  origins: Set<string>;
  firstDate: string | null;
  lastDate: string | null;
};

/**
 * Indicadores do inventario.
 *
 * Os nomes foram corrigidos na Fase 2: `empresas_distintas` afirmava identidade
 * que o esquema nao sustenta. O que se conta e CADASTRO (`cod_pessoa`). A troca
 * de nome nao e cosmetica â€” o indicador antigo levava a leitura errada de que o
 * TCM-SP tem N empresas cadastradas, quando tem N cadastros.
 */
export type InventoryTotals = {
  totalRegistrosLidos: number;
  totalCadastrosPessoa: number;
  totalCadastrosComCnpjValido: number;
  totalCadastrosSemCnpjValido: number;
  totalCadastrosIndefinidosRevisao: number;
  totalCnpjsDistintos: number;
  totalCnpjsValidos: number;
  totalCnpjsInvalidos: number;
  totalCnpjsComMultiplosCadastros: number;
  totalNomesComMultiplosCnpjs: number;
  /** Bloco processual (Fases 5 a 7). */
  totalLinhasProcessuais: number;
  totalVinculosPessoaProcesso: number;
  totalProcessosDistintos: number;
  totalCnpjsComProcessoLocalizado: number;
  totalCnpjsSemProcessoLocalizado: number;
  totalVinculosProcessuaisNaoAvaliaveis: number;
  totalLinhasProcessuaisDuplicadasNoGrao: number;
};

export type InventoryExportResult = {
  workbookPath: string;
  reportPath: string;
  totals: InventoryTotals;
  sheetRowCounts: Record<string, number>;
  /** Checagens cruzadas do bloco processual, para o relatorio e o MANIFESTO. */
  validacaoProcessual: ResultadoValidacaoProcessual;
};

export type InventoryExportOptions = {
  source?: InventoryDataSource;
  outputDir?: string;
  reportsDir?: string;
  now?: Date;
  batchSize?: number;
};


export async function exportCnpjEmpresaInventory(options: InventoryExportOptions = {}): Promise<InventoryExportResult> {
  const source = options.source ?? createSqlInventoryDataSource();
  const metadata = await source.prepare();
  const now = options.now ?? new Date();
  const timestamp = formatSaoPauloTimestamp(now);
  const outputDir = resolveOutputPath(options.outputDir ?? INVENTORY_EXPORT_DIR);
  const reportsDir = resolveOutputPath(options.reportsDir ?? INVENTORY_REPORT_DIR);
  fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(reportsDir, { recursive: true, mode: 0o700 });

  const workbookPath = path.join(outputDir, `inventario_cnpjs_empresas_RESTRITO_${timestamp}.xlsx`);
  const temporaryWorkbookPath = `${workbookPath}.tmp`;
  const reportPath = path.join(reportsDir, `exportacao_cnpjs_empresas_RESTRITO_${timestamp}.md`);
  const batchSize = Math.max(100, Math.min(options.batchSize ?? INVENTORY_BATCH_SIZE, 5_000));

  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    filename: temporaryWorkbookPath,
    useStyles: true,
    useSharedStrings: false
  });
  workbook.creator = "MVP Certidoes eTCM";
  workbook.title = "Inventario restrito de CNPJs e empresas";
  workbook.subject = "Material interno restrito para saneamento cadastral";
  workbook.created = now;

  const sheets = Object.fromEntries(
    INVENTORY_SHEET_NAMES.map((name) => [name, createSheet(workbook, name, COLUMNS[name])])
  ) as Record<InventorySheetName, ExcelJS.Worksheet>;

  const companies = new Map<number, CompanyAggregate>();
  const cnpjs = new Map<string, CnpjAggregate>();
  const invalidDocumentKeys = new Set<string>();
  const invalidRowKeys = new Set<string>();
  let totalRecords = 0;

  try {
    for await (const row of source.rows(batchSize)) {
      totalRecords += 1;
      const company = mergeCompany(companies, row);
      const document = classifyDocument(row.documentoEmpresa);

      if (document.normalized.length === 14) {
        mergeCnpj(cnpjs, document, company, row);
      }
      if (document.valid) company.validCnpjs.add(document.normalized);

      if (document.reason) {
        company.invalidReasons.add(document.reason);
        company.hasNonCnpjDocument ||= document.normalized.length !== 14;
        const documentKey = crypto.createHash("sha256").update(row.documentoEmpresa?.trim() ?? document.reason).digest("hex");
        invalidDocumentKeys.add(documentKey);
        const invalidRowKey = `${row.codPessoa}:${documentKey}`;
        if (!invalidRowKeys.has(invalidRowKey)) {
          invalidRowKeys.add(invalidRowKey);
          addCommittedRow(sheets.CNPJs_invalidos, {
            documentoOriginalMascarado: document.masked,
            documentoNormalizadoMascarado: document.maskedNormalized,
            codPessoa: row.codPessoa,
            nomeEmpresa: company.nomeEmpresa,
            motivoInvalidade: document.reason,
            fonteTabela: "comum.pessoa_juridica.cnpj",
            requerRevisao: "SIM"
          });
        }
      }
    }

    const companyNames = buildCompanyNameGroups(companies);
    let totalCompaniesWithCnpj = 0;
    let totalIndefinite = 0;

    for (const company of companies.values()) {
      if (company.classificacao === "INDEFINIDO_REQUER_REVISAO") totalIndefinite += 1;
      if (company.validCnpjs.size > 0) {
        totalCompaniesWithCnpj += 1;
        for (const cnpj of company.validCnpjs) {
          const aggregate = cnpjs.get(cnpj);
          addCommittedRow(sheets.Cadastros_Por_CNPJ, buildCompanyCnpjRow(company, aggregate));
        }
      } else {
        addCommittedRow(sheets.Cadastros_Sem_CNPJ, buildCompanyWithoutCnpjRow(company));
      }
    }

    // ------------------------------------------------------------------------
    // BLOCO PROCESSUAL. Depende do universo completo de cadastros, por isso vem
    // DEPOIS do streaming: a consulta e set-based sobre lotes de cod_pessoa,
    // nunca um CNPJ por vez.
    // ------------------------------------------------------------------------
    const cnpjPorCodPessoa = new Map<number, ReadonlySet<string>>();
    for (const company of companies.values()) {
      if (company.validCnpjs.size > 0) cnpjPorCodPessoa.set(company.codPessoa, company.validCnpjs);
    }
    const codPessoasConsultados = [...cnpjPorCodPessoa.keys()].sort((a, b) => a - b);
    const vinculosBrutos = await source.vinculosProcessuais(codPessoasConsultados);

    // Numa execucao real contra a replica, zero vinculo para milhares de
    // cadastros contradiz a volumetria censitaria ja medida e indica falha de
    // consulta, nao ausencia de processo. Falhar aqui e melhor que entregar uma
    // aba vazia que sera lida como "nenhuma empresa tem processo".
    if (
      metadata.modoExecucao === "real-readonly" &&
      codPessoasConsultados.length > 0 &&
      vinculosBrutos.length === 0
    ) {
      throw new InventoryRuleError(
        "Bloco processual vazio em execucao real: nenhum vinculo retornado para " +
          `${codPessoasConsultados.length} cadastros com CNPJ valido. Exportacao interrompida ` +
          "para nao publicar a aba Processos_Por_CNPJ vazia."
      );
    }

    const processos = agregarProcessos(vinculosBrutos, cnpjPorCodPessoa);
    for (const linha of processos.linhas) {
      const company = companies.get(linha.codPessoa);
      addCommittedRow(
        sheets.Processos_Por_CNPJ,
        construirLinhaProcesso(linha, company?.nomeEmpresa ?? null, "VALIDO - DIGITO VERIFICADOR CONFERE")
      );
    }

    const validacaoProcessual = validarProcessos({
      linhas: processos.linhas,
      porCnpj: processos.porCnpj,
      cnpjsDaAbaPrincipal: new Set(cnpjs.keys()),
      codPessoasConsultados: new Set(codPessoasConsultados)
    });
    if (validacaoProcessual.bloqueios > 0) {
      const falhas = validacaoProcessual.verificacoes
        .filter((v) => !v.aprovada && v.severidade === "BLOQUEIA")
        .map((v) => `${v.id} (${v.detalhe})`)
        .join("; ");
      throw new InventoryRuleError(`Validacao cruzada do bloco processual reprovada: ${falhas}.`);
    }

    let totalValidCnpjs = 0;
    let totalDuplicatedCnpjs = 0;
    let totalCnpjsComProcesso = 0;
    for (const aggregate of [...cnpjs.values()].sort((a, b) => a.normalized.localeCompare(b.normalized))) {
      if (aggregate.valid) totalValidCnpjs += 1;
      const duplicate = aggregate.codPeople.size > 1 || aggregate.normalizedNames.size > 1;
      if (aggregate.valid && duplicate) totalDuplicatedCnpjs += 1;
      const agregadoProcessual = aggregate.valid ? processos.porCnpj.get(aggregate.normalized) : undefined;
      if (agregadoProcessual) totalCnpjsComProcesso += 1;
      addCommittedRow(sheets.CNPJs_Distintos, {
        ...buildCnpjRow(aggregate),
        // Um documento com DV invalido nao serve como chave de agregacao: a
        // consulta processual nao foi feita para ele, e a planilha diz isso em
        // vez de escrever `0`.
        ...construirAgregadoProcessual(agregadoProcessual, { consultado: aggregate.valid })
      });
      if (aggregate.valid && duplicate) {
        addCommittedRow(sheets.CNPJs_Multiplos_Cadastros, buildDuplicatedCnpjRow(aggregate));
      }
    }

    let totalMultiCnpjCompanies = 0;
    for (const group of [...companyNames.values()].sort((a, b) => a.normalizedName.localeCompare(b.normalizedName))) {
      if (group.cnpjs.size <= 1) continue;
      totalMultiCnpjCompanies += 1;
      addCommittedRow(sheets.Nomes_Multiplos_CNPJs, {
        nomeNormalizado: group.normalizedName,
        quantidadeCnpjs: group.cnpjs.size,
        cnpjsFormatados: joinForCell([...group.cnpjs].sort().map(formatCnpj)),
        codPessoas: joinForCell([...group.codPeople].sort((a, b) => a - b)),
        nomesOriginais: joinForCell(group.names),
        possivelDuplicidade: "SIM - HEURISTICO, EXIGE CONFIRMACAO",
        requerRevisao: "SIM",
        recomendacao: "Confirmar se os cadastros representam homonimos, filiais ou duplicidade cadastral antes de consolidar."
      });
    }

    const totals: InventoryTotals = {
      totalRegistrosLidos: totalRecords,
      totalCadastrosPessoa: companies.size,
      totalCadastrosComCnpjValido: totalCompaniesWithCnpj,
      totalCadastrosSemCnpjValido: companies.size - totalCompaniesWithCnpj,
      totalCadastrosIndefinidosRevisao: totalIndefinite,
      totalCnpjsDistintos: cnpjs.size,
      totalCnpjsValidos: totalValidCnpjs,
      totalCnpjsInvalidos: invalidDocumentKeys.size,
      totalCnpjsComMultiplosCadastros: totalDuplicatedCnpjs,
      totalNomesComMultiplosCnpjs: totalMultiCnpjCompanies,
      totalLinhasProcessuais: processos.totais.linhasNoGrao,
      totalVinculosPessoaProcesso: processos.totais.vinculosPessoaProcesso,
      totalProcessosDistintos: processos.totais.processosDistintos,
      totalCnpjsComProcessoLocalizado: totalCnpjsComProcesso,
      totalCnpjsSemProcessoLocalizado: totalValidCnpjs - totalCnpjsComProcesso,
      totalVinculosProcessuaisNaoAvaliaveis: processos.totais.vinculosNaoAvaliaveis,
      totalLinhasProcessuaisDuplicadasNoGrao: processos.duplicadasNoGrao
    };

    writeSummary(sheets.Resumo, metadata, now, totals, validacaoProcessual, codPessoasConsultados.length);
    writeDictionary(sheets.Dicionario_Dados, processos);
    for (const name of INVENTORY_SHEET_NAMES) sheets[name].commit();
    await workbook.commit();

    const validation = await validateGeneratedWorkbook(temporaryWorkbookPath, totals);
    if (fs.existsSync(workbookPath)) fs.unlinkSync(workbookPath);
    fs.renameSync(temporaryWorkbookPath, workbookPath);
    fs.chmodSync(workbookPath, 0o600);
    writeSafeMarkdownReport(reportPath, workbookPath, metadata, now, totals, validacaoProcessual);
    fs.chmodSync(reportPath, 0o600);
    validateSafeMarkdownReport(reportPath);

    return {
      workbookPath,
      reportPath,
      totals,
      sheetRowCounts: validation.sheetRowCounts,
      validacaoProcessual
    };
  } catch (error) {
    try {
      if (fs.existsSync(temporaryWorkbookPath)) fs.unlinkSync(temporaryWorkbookPath);
    } catch {
      // Melhor esforco: nao mascara o erro original.
    }
    throw error;
  }
}

function resolveOutputPath(value: string): string {
  return path.isAbsolute(value) ? value : resolveFromProject(value);
}

function createSheet(
  workbook: ExcelJS.stream.xlsx.WorkbookWriter,
  name: InventorySheetName,
  columns: ColumnDefinition[]
): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(name, {
    views: [{ state: "frozen", ySplit: 1 }],
    properties: { defaultRowHeight: 18 }
  });
  sheet.columns = columns.map(({ header, key, width, numFmt }) => ({
    header,
    key,
    width,
    ...(numFmt ? { style: { numFmt } } : {})
  }));
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF7F1D1D" } };
  header.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  header.height = 32;
  header.commit();
  return sheet;
}

function addCommittedRow(sheet: ExcelJS.Worksheet, values: Record<string, unknown>): void {
  const safeValues = Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, sanitizeCellValue(value, key)])
  );
  const row = sheet.addRow(safeValues);
  row.alignment = { vertical: "top", wrapText: true };
  row.commit();
}

function sanitizeCellValue(value: unknown, key?: string): string | number | boolean | Date | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  // Data permanece TIPADA: o Excel precisa ordenar e filtrar por data. O motivo
  // da ausencia vive na coluna `_status` correspondente, nao no lugar da data.
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  let text = String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ");
  if (!key || !CPF_REDACTION_EXEMPT_KEYS.has(key)) {
    text = text.replace(CPF_REDACT_PATTERN, "[DOCUMENTO_NAO_EXPORTADO]");
  }
  return text.length <= EXCEL_CELL_LIMIT ? text : `${text.slice(0, EXCEL_CELL_LIMIT - 45)}... [TRUNCADO; CONSULTE A ABA DETALHADA]`;
}

function mergeCompany(companies: Map<number, CompanyAggregate>, row: InventorySourceRow): CompanyAggregate {
  const nomeEmpresa = (row.razaoSocial || row.nomePessoa || "SEM_NOME_CADASTRADO").trim();
  const nomeNormalizado = normalizePessoaJuridicaName(nomeEmpresa);
  const confirmed =
    row.temPessoaJuridica ||
    row.codTipo === 28 ||
    /JURIDIC|EMPRESA/i.test(row.tipoDescricao ?? "");
  const classificacao = confirmed ? "PESSOA_JURIDICA_CONFIRMADA" : "INDEFINIDO_REQUER_REVISAO";
  const current = companies.get(row.codPessoa);
  if (current) {
    if (current.nomeEmpresa === "SEM_NOME_CADASTRADO" && nomeEmpresa !== current.nomeEmpresa) {
      current.nomeEmpresa = nomeEmpresa;
      current.nomeNormalizado = nomeNormalizado;
    }
    if (classificacao === "PESSOA_JURIDICA_CONFIRMADA") current.classificacao = classificacao;
    return current;
  }

  const company: CompanyAggregate = {
    codPessoa: row.codPessoa,
    nomeEmpresa,
    nomeNormalizado,
    classificacao,
    row,
    validCnpjs: new Set(),
    invalidReasons: new Set(),
    hasNonCnpjDocument: false
  };
  companies.set(row.codPessoa, company);
  return company;
}

function classifyDocument(original: string | null): {
  original: string;
  normalized: string;
  valid: boolean;
  reason: string | null;
  masked: string;
  maskedNormalized: string;
} {
  const trimmed = original?.trim() ?? "";
  const normalized = normalizeCnpj(trimmed);
  const valid = normalized.length === 14 && isValidCnpj(normalized);
  let reason: string | null = null;
  if (trimmed && normalized.length === 0) reason = "DOCUMENTO_SEM_DIGITOS";
  else if (normalized.length > 0 && normalized.length !== 14) reason = "DOCUMENTO_NAO_CNPJ_OU_TAMANHO_INVALIDO";
  else if (normalized.length === 14 && !valid) reason = "CNPJ_DIGITO_VERIFICADOR_INVALIDO";
  return {
    original: trimmed,
    normalized,
    valid,
    reason,
    masked: maskDocument(trimmed, normalized),
    maskedNormalized: maskDocument(normalized, normalized)
  };
}

function maskDocument(original: string, normalized: string): string {
  if (!original) return "DOCUMENTO_AUSENTE";
  if (normalized.length === 14) return maskCnpj(normalized);
  return "DOCUMENTO_NAO_CNPJ";
}

function mergeCnpj(
  map: Map<string, CnpjAggregate>,
  document: ReturnType<typeof classifyDocument>,
  company: CompanyAggregate,
  row: InventorySourceRow
): void {
  const current = map.get(document.normalized) ?? {
    normalized: document.normalized,
    valid: document.valid,
    originals: new Set<string>(),
    codPeople: new Set<number>(),
    companyNames: new Set<string>(),
    normalizedNames: new Set<string>(),
    situations: new Set<string>(),
    origins: new Set<string>(),
    firstDate: null,
    lastDate: null
  };
  if (document.original) current.originals.add(document.original);
  current.codPeople.add(company.codPessoa);
  current.companyNames.add(company.nomeEmpresa);
  if (company.nomeNormalizado) current.normalizedNames.add(company.nomeNormalizado);
  if (row.situacao) current.situations.add(row.situacao);
  if (row.origem) current.origins.add(row.origem);
  const date = toDateText(row.dataCriacao);
  if (date && (!current.firstDate || date < current.firstDate)) current.firstDate = date;
  if (date && (!current.lastDate || date > current.lastDate)) current.lastDate = date;
  map.set(document.normalized, current);
}

function buildCompanyCnpjRow(company: CompanyAggregate, aggregate: CnpjAggregate | undefined): Record<string, unknown> {
  const row = company.row;
  const normalized = aggregate?.normalized ?? [...company.validCnpjs][0] ?? "";
  const original = aggregate ? [...aggregate.originals][0] ?? normalized : normalized;
  return {
    cnpjOriginal: original,
    cnpjFormatado: formatCnpj(normalized),
    cnpjNormalizado: normalized,
    cnpjValido: "SIM",
    codPessoa: company.codPessoa,
    nomeEmpresa: company.nomeEmpresa,
    nomeNormalizado: company.nomeNormalizado,
    sigla: row.sigla ?? null,
    situacao: row.situacao ?? null,
    tipoPessoa: row.tipoDescricao ?? (row.codTipo === null ? null : String(row.codTipo)),
    tipoClassificacao: company.classificacao,
    ug: row.ug ?? null,
    origem: row.origem ?? null,
    externoId: row.externoId ?? null,
    dataCriacao: toDateText(row.dataCriacao),
    dataExtincao: toDateText(row.dataExtincao),
    dtProcessoMaisVelho: toDateText(row.dtProcessoMaisVelho),
    dtProcessoMaisNovo: toDateText(row.dtProcessoMaisNovo),
    codPessoaPrincipal: row.codPessoaPrincipal ?? null,
    indicadorPrincipal: yesNo(row.indicadorPessoaPrincipal),
    indicadorSubstituida: yesNo(row.indicadorPessoaSubstituida),
    grupoConsolidacao: row.grupoConsolidacao ?? null,
    fonteTabela: "comum.pessoa + comum.pessoa_juridica + comum.tipo_classificacao",
    observacoes: joinForCell([
      company.classificacao === "INDEFINIDO_REQUER_REVISAO" ? "Classificacao de empresa requer revisao." : "",
      row.observacaoConsolidacao ?? ""
    ].filter(Boolean))
  };
}

function buildCompanyWithoutCnpjRow(company: CompanyAggregate): Record<string, unknown> {
  const row = company.row;
  const reason = company.invalidReasons.size
    ? joinForCell(company.invalidReasons)
    : "CNPJ_AUSENTE";
  return {
    codPessoa: company.codPessoa,
    nomeEmpresa: company.nomeEmpresa,
    nomeNormalizado: company.nomeNormalizado,
    sigla: row.sigla ?? null,
    situacao: row.situacao ?? null,
    tipoPessoa: row.tipoDescricao ?? (row.codTipo === null ? null : String(row.codTipo)),
    tipoClassificacao: company.classificacao,
    ug: row.ug ?? null,
    origem: row.origem ?? null,
    externoId: row.externoId ?? null,
    possuiDocumentoNaoCnpj: yesNo(company.hasNonCnpjDocument),
    motivoSemCnpj: reason,
    dataCriacao: toDateText(row.dataCriacao),
    dataExtincao: toDateText(row.dataExtincao),
    dtProcessoMaisVelho: toDateText(row.dtProcessoMaisVelho),
    dtProcessoMaisNovo: toDateText(row.dtProcessoMaisNovo),
    codPessoaPrincipal: row.codPessoaPrincipal ?? null,
    indicadorPrincipal: yesNo(row.indicadorPessoaPrincipal),
    indicadorSubstituida: yesNo(row.indicadorPessoaSubstituida),
    grupoConsolidacao: row.grupoConsolidacao ?? null,
    requerRevisao: company.classificacao === "INDEFINIDO_REQUER_REVISAO" || company.invalidReasons.size > 0 ? "SIM" : "NAO",
    // Sem CNPJ valido nao ha chave de agregacao processual: dizer isso evita que a
    // ausencia da coluna seja lida como "cadastro sem processo".
    coberturaProcessual:
      "NAO CONSULTADO - a agregacao processual desta versao usa o CNPJ valido como chave; " +
      "este cadastro pode ter processos em etce.interessado_processo.",
    observacoes: joinForCell([
      company.classificacao === "INDEFINIDO_REQUER_REVISAO" ? "Possivel PJ legada; confirmar classificacao." : "",
      row.observacaoConsolidacao ?? ""
    ].filter(Boolean))
  };
}

function buildCnpjRow(aggregate: CnpjAggregate): Record<string, unknown> {
  const duplicate = aggregate.codPeople.size > 1 || aggregate.normalizedNames.size > 1;
  return {
    cnpjOriginal: joinForCell(aggregate.originals),
    cnpjFormatado: formatCnpj(aggregate.normalized),
    cnpjNormalizado: aggregate.normalized,
    cnpjValido: yesNo(aggregate.valid),
    quantidadeNomes: aggregate.normalizedNames.size,
    quantidadeCadastros: aggregate.codPeople.size,
    nomesEmpresas: joinForCell(aggregate.companyNames),
    codPessoas: joinForCell([...aggregate.codPeople].sort((a, b) => a - b)),
    situacoes: joinForCell(aggregate.situations) || AUSENCIA.NAO_MAPEADO,
    origens: joinForCell(aggregate.origins) || AUSENCIA.NAO_MAPEADO,
    dataPrimeiro: aggregate.firstDate ?? AUSENCIA.NAO_MAPEADO,
    dataUltimo: aggregate.lastDate ?? AUSENCIA.NAO_MAPEADO,
    requerRevisao: aggregate.valid && !duplicate ? "NAO" : "SIM",
    motivoRevisao: !aggregate.valid
      ? "CNPJ_DIGITO_VERIFICADOR_INVALIDO"
      : duplicate
        ? "MULTIPLOS_COD_PESSOA_OU_NOMES"
        : AUSENCIA.NAO_APLICAVEL
  };
}

function buildDuplicatedCnpjRow(aggregate: CnpjAggregate): Record<string, unknown> {
  return {
    cnpjFormatado: formatCnpj(aggregate.normalized),
    cnpjNormalizado: aggregate.normalized,
    quantidadeNomes: aggregate.normalizedNames.size,
    quantidadeCadastros: aggregate.codPeople.size,
    nomesEmpresas: joinForCell(aggregate.companyNames),
    codPessoas: joinForCell([...aggregate.codPeople].sort((a, b) => a - b)),
    situacoes: joinForCell(aggregate.situations) || AUSENCIA.NAO_MAPEADO,
    possivelConsolidacao: aggregate.codPeople.size > 1 ? "SIM - INDICIO, EXIGE CONFIRMACAO" : "INDEFINIDO",
    requerRevisao: "SIM",
    recomendacao: "Conferir grupo oficial de consolidacao e validar se os cadastros representam a mesma empresa."
  };
}

function buildCompanyNameGroups(companies: Map<number, CompanyAggregate>): Map<string, {
  normalizedName: string;
  cnpjs: Set<string>;
  codPeople: Set<number>;
  names: Set<string>;
}> {
  const groups = new Map<string, { normalizedName: string; cnpjs: Set<string>; codPeople: Set<number>; names: Set<string> }>();
  for (const company of companies.values()) {
    if (!company.nomeNormalizado || company.validCnpjs.size === 0) continue;
    const group = groups.get(company.nomeNormalizado) ?? {
      normalizedName: company.nomeNormalizado,
      cnpjs: new Set<string>(),
      codPeople: new Set<number>(),
      names: new Set<string>()
    };
    for (const cnpj of company.validCnpjs) group.cnpjs.add(cnpj);
    group.codPeople.add(company.codPessoa);
    group.names.add(company.nomeEmpresa);
    groups.set(company.nomeNormalizado, group);
  }
  return groups;
}

function writeSummary(
  sheet: ExcelJS.Worksheet,
  metadata: InventorySourceMetadata,
  now: Date,
  totals: InventoryTotals,
  validacaoProcessual: ResultadoValidacaoProcessual,
  cadastrosConsultadosNoBlocoProcessual: number
): void {
  const rows: Array<[string, unknown]> = [
    ["data_hora_exportacao", now.toISOString()],
    ["ambiente", metadata.ambiente],
    ["modo_execucao", metadata.modoExecucao],
    ["banco_origem", metadata.bancoOrigem],
    ["tabela_origem_principal", metadata.tabelaOrigemPrincipal],
    ["tabelas_consultadas", metadata.tabelasConsultadas.join(", ")],
    ["versao_regra_processual", VERSAO_REGRA_PROCESSOS],

    ["-- BLOCO CADASTRAL --", "Contagens de cadastro e de documento."],
    ["total_registros_lidos", totals.totalRegistrosLidos],
    ["total_cadastros_pessoa", totals.totalCadastrosPessoa],
    ["total_cadastros_com_cnpj_valido", totals.totalCadastrosComCnpjValido],
    ["total_cadastros_sem_cnpj_valido", totals.totalCadastrosSemCnpjValido],
    ["total_cadastros_indefinidos_revisao", totals.totalCadastrosIndefinidosRevisao],
    ["total_cnpjs_distintos", totals.totalCnpjsDistintos],
    ["total_cnpjs_validos", totals.totalCnpjsValidos],
    ["total_cnpjs_invalidos", totals.totalCnpjsInvalidos],
    ["total_cnpjs_com_multiplos_cadastros", totals.totalCnpjsComMultiplosCadastros],
    ["total_nomes_com_multiplos_cnpjs", totals.totalNomesComMultiplosCnpjs],

    ["-- BLOCO PROCESSUAL --", "Vinculos obtidos por FK em etce.interessado_processo."],
    ["cadastros_consultados_no_bloco_processual", cadastrosConsultadosNoBlocoProcessual],
    ["total_linhas_processuais_no_grao", totals.totalLinhasProcessuais],
    ["total_vinculos_pessoa_processo", totals.totalVinculosPessoaProcesso],
    ["total_processos_distintos", totals.totalProcessosDistintos],
    ["total_cnpjs_com_processo_localizado", totals.totalCnpjsComProcessoLocalizado],
    ["total_cnpjs_sem_processo_localizado", totals.totalCnpjsSemProcessoLocalizado],
    ["total_vinculos_processuais_nao_avaliaveis", totals.totalVinculosProcessuaisNaoAvaliaveis],
    ["total_linhas_descartadas_por_duplicidade_no_grao", totals.totalLinhasProcessuaisDuplicadasNoGrao],
    [
      "grao_da_aba_processos",
      "cnpj_normalizado x cod_pessoa x cod_processo x tipo_interessado x qualificacao_interessado x origem_vinculo"
    ],
    [
      "cobertura_do_bloco_processual",
      "PARCIAL: apenas o caminho DIRETO (FK) foi implementado. A recuperacao VIA CONSOLIDACAO nao foi feita nesta versao."
    ],
    [
      "checagens_cruzadas_processuais",
      `${validacaoProcessual.verificacoes.filter((v) => v.aprovada).length}/${validacaoProcessual.verificacoes.length} aprovadas; ` +
        `bloqueios=${validacaoProcessual.bloqueios}; atencoes=${validacaoProcessual.atencoes}`
    ],

    ["-- PENDENTE DA PROXIMA VERSAO --", "O que esta declarado e NAO foi entregue nesta versao."],
    ["julgamentos_por_cnpj", "PENDENTE DA PROXIMA VERSAO - aba Julgamentos_Por_CNPJ nao gerada."],
    ["consolidacoes_por_cnpj", "PENDENTE DA PROXIMA VERSAO - aba Consolidacoes_Por_CNPJ nao gerada."],
    ["evidencias_criticas", "PENDENTE DA PROXIMA VERSAO."],
    ["fontes_por_cnpj", "PENDENTE DA PROXIMA VERSAO."],
    ["pendencias_qualidade", "PENDENTE DA PROXIMA VERSAO."],
    ["graficos_finais", "PENDENTE DA PROXIMA VERSAO."],
    [
      "campos_nao_mapeados_no_esquema",
      "Endereco, municipio, UF, CEP, e-mail e telefone: NAO MAPEADOS NO ESQUEMA consultado (comum.pessoa_juridica nao possui essas colunas)."
    ],

    ["-- LEITURA OBRIGATORIA --", "Limites que mudam a interpretacao dos numeros acima."],
    [
      "regra_de_leitura_ausencia",
      "Ausencia de vinculo NAO prova inexistencia de processo. Multiplos CNPJs NAO provam duplicidade. Igualdade de nome NAO prova identidade."
    ],
    [
      "amostra_50_menores_cod_pessoa",
      "Usada apenas como TESTE TECNICO de consulta em fase anterior; NAO e representativa e NAO foi extrapolada. Os totais aqui vem do universo lido."
    ],
    ["observacoes", metadata.observacoes.join(" | ")],
    ["alerta_lgpd", "MATERIAL RESTRITO: CNPJ completo e nome empresarial existem apenas neste XLSX. CPF nao foi selecionado nem exportado."]
  ];
  for (const [campo, valor] of rows) addCommittedRow(sheet, { campo, valor });
}

function writeDictionary(sheet: ExcelJS.Worksheet, processos: ResultadoAgregacao): void {
  for (const name of INVENTORY_SHEET_NAMES) {
    for (const column of COLUMNS[name]) {
      addCommittedRow(sheet, { aba: name, coluna: column.header, descricao: column.description });
    }
  }

  // GRAO: a informacao que evita o erro mais comum de leitura desta planilha —
  // somar linhas da aba detalhada como se fossem processos.
  const grao: Array<[string, string]> = [
    [
      "grao_declarado",
      "Uma linha de Processos_Por_CNPJ = cnpj_normalizado x cod_pessoa x cod_processo x tipo_interessado x qualificacao_interessado x origem_vinculo."
    ],
    [
      "por_que_seis_componentes",
      "O mesmo cadastro pode figurar no mesmo processo com papeis e qualificacoes diferentes. Deduplicar por (pessoa, processo) apagaria exatamente a informacao que o saneamento precisa ver."
    ],
    [
      "como_contar_processos",
      "Use quantidade_processos_distintos em CNPJs_Distintos. Contar linhas de Processos_Por_CNPJ SUPERESTIMA, porque um processo pode gerar varias linhas."
    ],
    [
      "linhas_descartadas_no_grao",
      `${processos.duplicadasNoGrao} linha(s) bruta(s) foram descartadas por serem identicas nos seis componentes do grao.`
    ],
    [
      "origem_vinculo",
      "DIRETO_INTERESSADO_PROCESSO: FK confirmada. VIA_CONSOLIDACAO: NAO implementado nesta versao, por isso a contagem correspondente e sempre 0."
    ],
    [
      "codigos_de_dominio",
      "cod_tipo_interessado, cod_tipo_qualificacao e cod_situacao aparecem CRUS, prefixados por 'COD', porque nao ha tabela de dominio homologada para traduzi-los."
    ]
  ];
  for (const [coluna, descricao] of grao) {
    addCommittedRow(sheet, { aba: "Grao e contagem", coluna, descricao });
  }

  // VOCABULARIO DE AUSENCIA: cada codigo responde a uma pergunta diferente.
  for (const item of DICIONARIO_AUSENCIA) {
    addCommittedRow(sheet, {
      aba: "Vocabulario de ausencia",
      coluna: item.codigo,
      descricao: `${item.significado} QUANDO USAR: ${item.quandoUsar} QUANDO NAO USAR: ${item.quandoNaoUsar} EXEMPLO: ${item.exemplo}`
    });
  }

  // FONTES: o caminho por protocolo e mais fraco que uma FK e isso fica escrito.
  for (const relacionamento of RELACIONAMENTOS_UTILIZADOS) {
    addCommittedRow(sheet, {
      aba: "Relacionamentos utilizados",
      coluna: `${relacionamento.origem} -> ${relacionamento.destino}`,
      descricao: `CHAVE: ${relacionamento.chave}. CONFIANCA: ${relacionamento.confianca}. ${relacionamento.observacao}`
    });
  }

  const regras: Array<[string, string]> = [
    [
      "total_cadastros_pessoa",
      "Conta cod_pessoa distintos classificados como pessoa juridica confirmada ou possivel PJ legada. cod_pessoa e CADASTRO, nao empresa: nomes normalizados nao sao usados para fusao automatica."
    ],
    [
      "total_cnpjs_invalidos",
      "Conta documentos invalidos distintos por hash efemero; valores nao-CNPJ nunca sao exibidos na planilha."
    ],
    [
      "total_cnpjs_sem_processo_localizado",
      "CNPJs validos para os quais a consulta foi executada e nao retornou vinculo. NAO significa que a entidade nao tem processo."
    ],
    [
      "renomeacao_de_abas",
      "CNPJs->CNPJs_Distintos, Empresas_por_CNPJ->Cadastros_Por_CNPJ, Empresas_sem_CNPJ->Cadastros_Sem_CNPJ, CNPJs_duplicados->CNPJs_Multiplos_Cadastros, Empresas_multiplos_CNPJs->Nomes_Multiplos_CNPJs. Motivo: os nomes antigos afirmavam identidade e duplicidade que os dados nao sustentam."
    ],
    [
      "campos_nao_mapeados",
      `Endereco, municipio, UF, CEP, e-mail e telefone: ${AUSENCIA.NAO_MAPEADO}. comum.pessoa_juridica possui apenas cod_pessoa, cnpj, razao_social, ins_estadual, ins_municipal e Externo_ID_UNIDADE_GESTORA.`
    ],
    [
      "pendente_desta_versao",
      "Julgamentos_Por_CNPJ, Consolidacoes_Por_CNPJ, Evidencias_Criticas, Fontes_Por_CNPJ, Pendencias_Qualidade e graficos finais NAO fazem parte desta versao. Nenhuma aba vazia foi criada para aparentar conclusao."
    ]
  ];
  for (const [coluna, descricao] of regras) {
    addCommittedRow(sheet, { aba: "Regras gerais", coluna, descricao });
  }
}

/** Cabecalhos que compoem o grao da aba processual, na ordem do `chaveDoGrao`. */
const GRAO_PROCESSOS_HEADERS = [
  "cnpj_normalizado",
  "cod_pessoa",
  "cod_processo",
  "tipo_interessado",
  "qualificacao_interessado",
  "origem_vinculo"
] as const;

async function validateGeneratedWorkbook(
  filePath: string,
  totals: InventoryTotals
): Promise<{ sheetRowCounts: Record<string, number> }> {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
    throw new InventoryRuleError("Validacao falhou: arquivo XLSX nao foi criado ou esta vazio.");
  }

  const names = new Set<string>();
  const sheetRowCounts: Record<string, number> = {};
  const cnpjKeys = new Set<string>();
  const grainKeys = new Set<string>();
  const summaryFields = new Set<string>();
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(filePath, {
    entries: "emit",
    sharedStrings: "cache",
    hyperlinks: "ignore",
    styles: "ignore",
    worksheets: "emit"
  });

  for await (const worksheet of reader) {
    // ExcelJS 4 expoe `name` em runtime no WorksheetReader, embora a tipagem
    // publicada declare apenas o id.
    const sheetName = (worksheet as unknown as { name: string }).name;
    names.add(sheetName);
    let dataRows = 0;
    let headers: string[] = [];
    for await (const row of worksheet) {
      const values = Array.isArray(row.values) ? row.values.slice(1).map(cellText) : [];
      if (row.number === 1) {
        headers = values;
        continue;
      }
      dataRows += 1;
      for (let index = 0; index < values.length; index += 1) {
        const value = values[index];
        if (!CPF_SCAN_EXEMPT_HEADERS.has(headers[index] ?? "") && CPF_PATTERN.test(value)) {
          // Nomeia a COLUNA (nunca o valor): sem isso, o operador nao tem por
          // onde comecar a investigar um bloqueio de LGPD.
          throw new InventoryRuleError(
            `Validacao LGPD falhou: padrao de CPF detectado na aba ${sheetName}, ` +
              `coluna ${headers[index] ?? `#${index + 1}`}.`
          );
        }
      }
      if (sheetName === "CNPJs_Distintos") {
        const index = headers.indexOf("cnpj_normalizado");
        const key = index >= 0 ? values[index] : "";
        if (!key || cnpjKeys.has(key)) {
          throw new InventoryRuleError("Validacao falhou: aba CNPJs_Distintos nao possui uma linha unica por CNPJ.");
        }
        cnpjKeys.add(key);
      }
      if (sheetName === "Processos_Por_CNPJ") {
        // Unicidade do GRAO conferida no artefato final, nao apenas em memoria.
        const chave = GRAO_PROCESSOS_HEADERS.map((header) => {
          const index = headers.indexOf(header);
          return index >= 0 ? values[index] : "";
        }).join("|");
        if (chave.replaceAll("|", "") === "") {
          throw new InventoryRuleError("Validacao falhou: linha de Processos_Por_CNPJ sem nenhum componente do grao.");
        }
        if (grainKeys.has(chave)) {
          throw new InventoryRuleError("Validacao falhou: aba Processos_Por_CNPJ possui linha repetida no grao declarado.");
        }
        grainKeys.add(chave);
      }
      if (sheetName === "Resumo") {
        const index = headers.indexOf("campo");
        if (index >= 0) summaryFields.add(values[index]);
      }
    }
    sheetRowCounts[sheetName] = dataRows;
  }

  for (const required of INVENTORY_SHEET_NAMES) {
    if (!names.has(required)) throw new InventoryRuleError(`Validacao falhou: aba obrigatoria ausente: ${required}.`);
  }
  for (const field of [
    "total_cadastros_pessoa",
    "total_cadastros_com_cnpj_valido",
    "total_cadastros_sem_cnpj_valido",
    "total_cnpjs_distintos",
    "total_cnpjs_validos",
    "total_cnpjs_invalidos",
    "total_linhas_processuais_no_grao",
    "total_processos_distintos",
    "total_cnpjs_com_processo_localizado",
    "total_cnpjs_sem_processo_localizado",
    "grao_da_aba_processos",
    "cobertura_do_bloco_processual"
  ]) {
    if (!summaryFields.has(field)) throw new InventoryRuleError(`Validacao falhou: Resumo sem o campo ${field}.`);
  }
  if (cnpjKeys.size !== totals.totalCnpjsDistintos) {
    throw new InventoryRuleError("Validacao falhou: total da aba CNPJs_Distintos diverge do Resumo.");
  }
  if ((sheetRowCounts.Cadastros_Por_CNPJ ?? 0) < totals.totalCadastrosComCnpjValido) {
    throw new InventoryRuleError("Validacao falhou: aba Cadastros_Por_CNPJ nao cobre os cadastros com CNPJ valido.");
  }
  if ((sheetRowCounts.Cadastros_Sem_CNPJ ?? 0) !== totals.totalCadastrosSemCnpjValido) {
    throw new InventoryRuleError("Validacao falhou: aba Cadastros_Sem_CNPJ diverge do Resumo.");
  }
  // A aba processual e o entregavel desta versao: se o arquivo final nao contiver
  // exatamente as linhas agregadas, o artefato nao sai.
  if ((sheetRowCounts.Processos_Por_CNPJ ?? 0) !== totals.totalLinhasProcessuais) {
    throw new InventoryRuleError(
      `Validacao falhou: aba Processos_Por_CNPJ com ${sheetRowCounts.Processos_Por_CNPJ ?? 0} linha(s) ` +
        `e o Resumo declara ${totals.totalLinhasProcessuais}.`
    );
  }
  if (grainKeys.size !== totals.totalLinhasProcessuais) {
    throw new InventoryRuleError("Validacao falhou: aba Processos_Por_CNPJ com chave de grao repetida no arquivo final.");
  }
  return { sheetRowCounts };
}

function cellText(value: ExcelJS.CellValue | undefined): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if ("text" in value && typeof value.text === "string") return value.text;
    if ("result" in value && value.result !== undefined) return String(value.result ?? "");
    if ("richText" in value && Array.isArray(value.richText)) return value.richText.map((item) => item.text).join("");
  }
  return String(value);
}

function writeSafeMarkdownReport(
  reportPath: string,
  workbookPath: string,
  metadata: InventorySourceMetadata,
  now: Date,
  totals: InventoryTotals,
  validacaoProcessual: ResultadoValidacaoProcessual
): void {
  const checagens = validacaoProcessual.verificacoes
    .map((v) => `| ${v.id} | ${v.aprovada ? "APROVADA" : "REPROVADA"} | ${v.severidade} | ${v.descricao} | ${v.detalhe} |`)
    .join("\n");

  const report = `# Exportacao restrita - inventario de CNPJs e cadastros

- Data/hora: ${now.toISOString()}
- Planilha gerada: \`${workbookPath}\`
- Banco de origem: ${metadata.bancoOrigem}
- Modo: ${metadata.modoExecucao}
- Tabelas consultadas: ${metadata.tabelasConsultadas.join(", ")}
- Versao da regra processual: ${VERSAO_REGRA_PROCESSOS}

## Bloco cadastral

- Total de registros lidos: ${totals.totalRegistrosLidos}
- Total de cadastros (cod_pessoa) distintos: ${totals.totalCadastrosPessoa}
- Total de cadastros com CNPJ valido: ${totals.totalCadastrosComCnpjValido}
- Total de cadastros sem CNPJ valido: ${totals.totalCadastrosSemCnpjValido}
- Total de CNPJs distintos: ${totals.totalCnpjsDistintos}
- Total de CNPJs validos: ${totals.totalCnpjsValidos}
- Total de CNPJs/documentos invalidos distintos: ${totals.totalCnpjsInvalidos}
- Total de CNPJs em multiplos cadastros: ${totals.totalCnpjsComMultiplosCadastros}
- Total de nomes normalizados com multiplos CNPJs: ${totals.totalNomesComMultiplosCnpjs}

## Bloco processual

- Linhas no grao declarado: ${totals.totalLinhasProcessuais}
- Vinculos (cod_pessoa, cod_processo) distintos: ${totals.totalVinculosPessoaProcesso}
- Processos distintos: ${totals.totalProcessosDistintos}
- CNPJs com processo localizado: ${totals.totalCnpjsComProcessoLocalizado}
- CNPJs sem processo localizado na fonte consultada: ${totals.totalCnpjsSemProcessoLocalizado}
- Vinculos nao avaliaveis (sem par em etce.processo): ${totals.totalVinculosProcessuaisNaoAvaliaveis}
- Linhas descartadas por duplicidade no grao: ${totals.totalLinhasProcessuaisDuplicadasNoGrao}

Grao: \`cnpj_normalizado x cod_pessoa x cod_processo x tipo_interessado x qualificacao_interessado x origem_vinculo\`.
Contar linhas da aba detalhada SUPERESTIMA o numero de processos.

### Checagens cruzadas

| id | resultado | severidade | descricao | detalhe |
| --- | --- | --- | --- | --- |
${checagens}

## Escopo desta versao

Entregue: correcao semantica das abas e indicadores, aba \`Processos_Por_CNPJ\` completa,
agregados processuais em \`CNPJs_Distintos\`, indicadores processuais no Resumo e
\`Dicionario_Dados\` atualizado.

NAO entregue nesta versao (e nenhuma aba vazia foi criada para aparentar conclusao):
\`Julgamentos_Por_CNPJ\`, \`Consolidacoes_Por_CNPJ\`, \`Evidencias_Criticas\`,
\`Fontes_Por_CNPJ\`, \`Pendencias_Qualidade\`, graficos finais e a recuperacao de
vinculo VIA CONSOLIDACAO.

## Limites de interpretacao

- Ausencia de vinculo NAO prova inexistencia de processo: a cobertura e parcial.
- Multiplos CNPJs sob o mesmo nome NAO provam duplicidade cadastral.
- Igualdade de nome NAO estabelece identidade entre cadastros.
- \`cod_pessoa\` e um CADASTRO, nunca uma empresa distinta.
- Codigos de tipo, qualificacao e situacao aparecem crus: a semantica esta pendente de homologacao.
- A amostra dos 50 menores \`cod_pessoa\` foi teste tecnico de consulta; nao e representativa e nao foi extrapolada.

## Avisos LGPD e seguranca

- O CNPJ completo e o nome empresarial completo aparecem somente na planilha Excel restrita.
- Este relatorio Markdown nao contem CNPJ completo.
- CPF nao foi selecionado, exibido, registrado ou exportado.
- Nenhuma escrita ocorreu no banco de origem; todas as consultas foram SELECT somente leitura.
- A planilha fica fora da arvore versionada e deve circular apenas no fluxo interno autorizado de saneamento.
`;
  fs.writeFileSync(reportPath, report, "utf8");
}

function validateSafeMarkdownReport(reportPath: string): void {
  const content = fs.readFileSync(reportPath, "utf8");
  if (CNPJ_CLEAR_PATTERN.test(content) || CPF_PATTERN.test(content)) {
    fs.unlinkSync(reportPath);
    throw new InventoryRuleError("Relatorio Markdown removido: padrao de CNPJ completo ou CPF detectado.");
  }
}

function formatCnpj(normalized: string): string {
  return normalized.length === 14
    ? `${normalized.slice(0, 2)}.${normalized.slice(2, 5)}.${normalized.slice(5, 8)}/${normalized.slice(8, 12)}-${normalized.slice(12)}`
    : "";
}

function formatSaoPauloTimestamp(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${get("year")}${get("month")}${get("day")}_${get("hour")}${get("minute")}${get("second")}`;
}

function toDateText(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function yesNo(value: unknown): "SIM" | "NAO" {
  return value ? "SIM" : "NAO";
}

function joinForCell(values: Iterable<unknown>): string {
  const unique = [...new Set([...values].map((value) => String(value).trim()).filter(Boolean))];
  const text = unique.join(" | ").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ");
  return text.length <= EXCEL_CELL_LIMIT
    ? text
    : `${text.slice(0, EXCEL_CELL_LIMIT - 45)}... [TRUNCADO; CONSULTE A ABA DETALHADA]`;
}
