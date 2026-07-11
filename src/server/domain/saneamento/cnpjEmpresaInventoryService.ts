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

/**
 * Inventario RESTRITO de CNPJs e empresas da replica eTCM.
 *
 * Excecao de LGPD deliberada e confinada a este modulo: CNPJ completo e nome
 * empresarial podem existir no XLSX restrito. Eles nunca aparecem no console,
 * no relatorio Markdown ou nos logs. CPF nunca e selecionado nem exportado.
 * Todas as consultas ao SQL Server passam pela guarda somente leitura.
 */

export const INVENTORY_EXPORT_DIR = "./data/saneamento/exports";
export const INVENTORY_REPORT_DIR = "./data/saneamento/reports";
export const INVENTORY_SHEET_NAMES = [
  "Resumo",
  "CNPJs",
  "Empresas_por_CNPJ",
  "Empresas_sem_CNPJ",
  "CNPJs_duplicados",
  "Empresas_multiplos_CNPJs",
  "CNPJs_invalidos",
  "Dicionario"
] as const;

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
  "grupoConsolidacao"
]);
const CPF_SCAN_EXEMPT_HEADERS = new Set([
  // Estes campos recebem somente valores previamente normalizados como CNPJ
  // de 14 digitos; formatos legados podem conter um trecho contiguo de 11.
  "cnpj_original",
  "cnpj_formatado",
  "cnpj_normalizado",
  "cnpjs_formatados",
  // Identificadores tecnicos nao sao documentos pessoais.
  "cod_pessoa",
  "cod_pessoas",
  "cod_pessoas_vinculados",
  "cod_pessoa_principal"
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
      throw new Error("A exportacao restrita exige conexao real com a replica SQL Server; modo mock/demo esta ativo.");
    }
    if (!env.SQLSERVER_READONLY) {
      throw new Error("A exportacao restrita foi bloqueada porque SQLSERVER_READONLY nao esta habilitado.");
    }

    await verifyRequiredSchema();
    const consolidation = await loadConsolidationLookup();
    const tables = ["comum.pessoa", "comum.pessoa_juridica", "comum.pessoa_fisica", "comum.tipo_classificacao"];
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
          "Empresa distinta e contabilizada por cod_pessoa; agrupamentos por nome normalizado sao apenas heuristica de revisao.",
          "Campos opcionais da tela legada sem mapeamento fisico homologado permanecem vazios.",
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
        throw new Error("Paginacao do inventario nao avancou; exportacao interrompida para evitar loop ou perda de dados.");
      }
      ultimoCod = novoUltimoCod;
    }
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
    throw new Error(`Esquema obrigatorio do inventario nao confirmado por INFORMATION_SCHEMA: ${missing.join(", ")}.`);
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
    throw new Error("Identificador inseguro detectado na descoberta de consolidacao; exportacao interrompida.");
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
    throw new Error("Estrutura de consolidacao excedeu o limite seguro; exportacao interrompida sem truncar dados.");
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
    throw new Error("Identificador schema.tabela invalido.");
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

export type InventoryTotals = {
  totalRegistrosLidos: number;
  totalEmpresasDistintas: number;
  totalEmpresasComCnpj: number;
  totalEmpresasSemCnpj: number;
  totalEmpresasIndefinidasRevisao: number;
  totalCnpjsDistintos: number;
  totalCnpjsValidos: number;
  totalCnpjsInvalidos: number;
  totalCnpjsVinculadosMultiplasEmpresas: number;
  totalEmpresasVinculadasMultiplosCnpjs: number;
};

export type InventoryExportResult = {
  workbookPath: string;
  reportPath: string;
  totals: InventoryTotals;
  sheetRowCounts: Record<string, number>;
};

export type InventoryExportOptions = {
  source?: InventoryDataSource;
  outputDir?: string;
  reportsDir?: string;
  now?: Date;
  batchSize?: number;
};

type ColumnDefinition = { header: string; key: string; width: number; description: string };

const COLUMNS: Record<(typeof INVENTORY_SHEET_NAMES)[number], ColumnDefinition[]> = {
  Resumo: [
    { header: "campo", key: "campo", width: 48, description: "Nome do indicador ou metadado." },
    { header: "valor", key: "valor", width: 90, description: "Valor do indicador ou metadado." }
  ],
  CNPJs: [
    { header: "cnpj_original", key: "cnpjOriginal", width: 24, description: "Valor original restrito; somente nesta planilha." },
    { header: "cnpj_formatado", key: "cnpjFormatado", width: 22, description: "CNPJ formatado; dado restrito." },
    { header: "cnpj_normalizado", key: "cnpjNormalizado", width: 20, description: "CNPJ com 14 digitos; dado restrito." },
    { header: "cnpj_valido", key: "cnpjValido", width: 14, description: "Validacao dos digitos verificadores." },
    { header: "quantidade_empresas_vinculadas", key: "quantidadeEmpresas", width: 30, description: "Nomes normalizados distintos vinculados." },
    { header: "quantidade_cod_pessoa_vinculados", key: "quantidadeCodPessoa", width: 32, description: "Cadastros cod_pessoa distintos vinculados." },
    { header: "nomes_empresas_vinculadas", key: "nomesEmpresas", width: 70, description: "Nomes empresariais vinculados." },
    { header: "cod_pessoas_vinculados", key: "codPessoas", width: 48, description: "Codigos tecnicos de pessoa vinculados." },
    { header: "situacoes_encontradas", key: "situacoes", width: 35, description: "Situacoes encontradas, quando mapeadas." },
    { header: "origens_encontradas", key: "origens", width: 35, description: "Origens encontradas, quando mapeadas." },
    { header: "data_primeiro_registro", key: "dataPrimeiro", width: 24, description: "Menor data de criacao mapeada." },
    { header: "data_ultimo_registro", key: "dataUltimo", width: 24, description: "Maior data de criacao mapeada." },
    { header: "requer_revisao_manual", key: "requerRevisao", width: 24, description: "Indica necessidade de revisao humana." },
    { header: "motivo_revisao", key: "motivoRevisao", width: 55, description: "Motivo da revisao." }
  ],
  Empresas_por_CNPJ: [
    { header: "cnpj_original", key: "cnpjOriginal", width: 24, description: "Valor original restrito." },
    { header: "cnpj_formatado", key: "cnpjFormatado", width: 22, description: "CNPJ formatado restrito." },
    { header: "cnpj_normalizado", key: "cnpjNormalizado", width: 20, description: "CNPJ normalizado restrito." },
    { header: "cnpj_valido", key: "cnpjValido", width: 14, description: "Validacao do CNPJ." },
    { header: "cod_pessoa", key: "codPessoa", width: 16, description: "Codigo tecnico da pessoa." },
    { header: "nome_empresa", key: "nomeEmpresa", width: 55, description: "Nome empresarial restrito." },
    { header: "nome_empresa_normalizado", key: "nomeNormalizado", width: 55, description: "Nome normalizado para comparacao." },
    { header: "sigla", key: "sigla", width: 18, description: "Sigla, se mapeada." },
    { header: "situacao", key: "situacao", width: 22, description: "Situacao, se mapeada." },
    { header: "tipo_pessoa", key: "tipoPessoa", width: 32, description: "Tipo/classificacao da pessoa." },
    { header: "tipo_classificacao", key: "tipoClassificacao", width: 32, description: "Confianca da classificacao como empresa." },
    { header: "ug", key: "ug", width: 18, description: "Unidade gestora, se mapeada." },
    { header: "origem", key: "origem", width: 22, description: "Origem cadastral, se mapeada." },
    { header: "externo_id", key: "externoId", width: 22, description: "Identificador externo, se mapeado." },
    { header: "data_criacao", key: "dataCriacao", width: 24, description: "Data de criacao, se mapeada." },
    { header: "data_extincao", key: "dataExtincao", width: 24, description: "Data de extincao, se mapeada." },
    { header: "dt_processo_mais_velho", key: "dtProcessoMaisVelho", width: 26, description: "Data do processo mais antigo, se mapeada." },
    { header: "dt_processo_mais_novo", key: "dtProcessoMaisNovo", width: 26, description: "Data do processo mais novo, se mapeada." },
    { header: "cod_pessoa_principal", key: "codPessoaPrincipal", width: 24, description: "Pessoa principal do grupo, se confirmada." },
    { header: "indicador_pessoa_principal", key: "indicadorPrincipal", width: 28, description: "Indica registro principal." },
    { header: "indicador_pessoa_substituida", key: "indicadorSubstituida", width: 30, description: "Indica registro substituido." },
    { header: "grupo_consolidacao", key: "grupoConsolidacao", width: 28, description: "Grupo(s) de consolidacao." },
    { header: "fonte_tabela", key: "fonteTabela", width: 42, description: "Tabelas fisicas usadas." },
    { header: "observacoes", key: "observacoes", width: 65, description: "Observacoes de classificacao/consolidacao." }
  ],
  Empresas_sem_CNPJ: [
    { header: "cod_pessoa", key: "codPessoa", width: 16, description: "Codigo tecnico da pessoa." },
    { header: "nome_empresa", key: "nomeEmpresa", width: 55, description: "Nome empresarial restrito." },
    { header: "nome_empresa_normalizado", key: "nomeNormalizado", width: 55, description: "Nome normalizado." },
    { header: "sigla", key: "sigla", width: 18, description: "Sigla, se mapeada." },
    { header: "situacao", key: "situacao", width: 22, description: "Situacao, se mapeada." },
    { header: "tipo_pessoa", key: "tipoPessoa", width: 32, description: "Tipo cadastral." },
    { header: "tipo_classificacao", key: "tipoClassificacao", width: 32, description: "Confianca da classificacao como empresa." },
    { header: "ug", key: "ug", width: 18, description: "Unidade gestora, se mapeada." },
    { header: "origem", key: "origem", width: 22, description: "Origem cadastral, se mapeada." },
    { header: "externo_id", key: "externoId", width: 22, description: "Identificador externo, se mapeado." },
    { header: "possui_documento_nao_cnpj", key: "possuiDocumentoNaoCnpj", width: 32, description: "Indica documento nao-CNPJ sem revelar valor." },
    { header: "motivo_sem_cnpj", key: "motivoSemCnpj", width: 45, description: "Motivo da ausencia de CNPJ valido." },
    { header: "data_criacao", key: "dataCriacao", width: 24, description: "Data de criacao, se mapeada." },
    { header: "data_extincao", key: "dataExtincao", width: 24, description: "Data de extincao, se mapeada." },
    { header: "dt_processo_mais_velho", key: "dtProcessoMaisVelho", width: 26, description: "Data do processo mais antigo, se mapeada." },
    { header: "dt_processo_mais_novo", key: "dtProcessoMaisNovo", width: 26, description: "Data do processo mais novo, se mapeada." },
    { header: "cod_pessoa_principal", key: "codPessoaPrincipal", width: 24, description: "Pessoa principal, se confirmada." },
    { header: "indicador_pessoa_principal", key: "indicadorPrincipal", width: 28, description: "Indica registro principal." },
    { header: "indicador_pessoa_substituida", key: "indicadorSubstituida", width: 30, description: "Indica registro substituido." },
    { header: "grupo_consolidacao", key: "grupoConsolidacao", width: 28, description: "Grupo(s) de consolidacao." },
    { header: "requer_revisao_manual", key: "requerRevisao", width: 24, description: "Indica revisao humana." },
    { header: "observacoes", key: "observacoes", width: 65, description: "Observacoes." }
  ],
  CNPJs_duplicados: [
    { header: "cnpj_formatado", key: "cnpjFormatado", width: 22, description: "CNPJ formatado restrito." },
    { header: "cnpj_normalizado", key: "cnpjNormalizado", width: 20, description: "CNPJ normalizado restrito." },
    { header: "quantidade_empresas", key: "quantidadeEmpresas", width: 24, description: "Nomes normalizados distintos." },
    { header: "quantidade_cod_pessoa", key: "quantidadeCodPessoa", width: 26, description: "Cadastros distintos." },
    { header: "nomes_empresas", key: "nomesEmpresas", width: 70, description: "Nomes empresariais vinculados." },
    { header: "cod_pessoas", key: "codPessoas", width: 48, description: "Codigos tecnicos vinculados." },
    { header: "situacoes", key: "situacoes", width: 35, description: "Situacoes encontradas." },
    { header: "possivel_consolidacao", key: "possivelConsolidacao", width: 24, description: "Indica possivel consolidacao cadastral." },
    { header: "requer_revisao_manual", key: "requerRevisao", width: 24, description: "Indica revisao humana." },
    { header: "recomendacao_saneamento", key: "recomendacao", width: 65, description: "Recomendacao de saneamento." }
  ],
  Empresas_multiplos_CNPJs: [
    { header: "nome_empresa_normalizado", key: "nomeNormalizado", width: 55, description: "Nome usado no agrupamento heuristico." },
    { header: "quantidade_cnpjs", key: "quantidadeCnpjs", width: 22, description: "CNPJs validos distintos." },
    { header: "cnpjs_formatados", key: "cnpjsFormatados", width: 70, description: "CNPJs associados; dado restrito." },
    { header: "cod_pessoas", key: "codPessoas", width: 48, description: "Cadastros associados." },
    { header: "nomes_originais", key: "nomesOriginais", width: 70, description: "Nomes originais associados." },
    { header: "possivel_duplicidade_cadastral", key: "possivelDuplicidade", width: 32, description: "Sinal heuristico de duplicidade." },
    { header: "requer_revisao_manual", key: "requerRevisao", width: 24, description: "Indica revisao humana." },
    { header: "recomendacao_saneamento", key: "recomendacao", width: 65, description: "Recomendacao de saneamento." }
  ],
  CNPJs_invalidos: [
    { header: "documento_original_mascarado", key: "documentoOriginalMascarado", width: 32, description: "Documento mascarado ou marcador; nunca CPF." },
    { header: "documento_normalizado_mascarado", key: "documentoNormalizadoMascarado", width: 36, description: "Normalizado mascarado ou marcador." },
    { header: "cod_pessoa", key: "codPessoa", width: 16, description: "Codigo tecnico da pessoa." },
    { header: "nome_empresa", key: "nomeEmpresa", width: 55, description: "Nome empresarial restrito." },
    { header: "motivo_invalidade", key: "motivoInvalidade", width: 42, description: "Motivo da invalidade." },
    { header: "fonte_tabela", key: "fonteTabela", width: 38, description: "Fonte do documento." },
    { header: "requer_revisao_manual", key: "requerRevisao", width: 24, description: "Sempre verdadeiro nesta aba." }
  ],
  Dicionario: [
    { header: "aba", key: "aba", width: 32, description: "Aba documentada." },
    { header: "coluna", key: "coluna", width: 42, description: "Nome da coluna." },
    { header: "descricao", key: "descricao", width: 100, description: "Definicao e observacoes de uso." }
  ]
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
  ) as Record<(typeof INVENTORY_SHEET_NAMES)[number], ExcelJS.Worksheet>;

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
          addCommittedRow(sheets.Empresas_por_CNPJ, buildCompanyCnpjRow(company, aggregate));
        }
      } else {
        addCommittedRow(sheets.Empresas_sem_CNPJ, buildCompanyWithoutCnpjRow(company));
      }
    }

    let totalValidCnpjs = 0;
    let totalDuplicatedCnpjs = 0;
    for (const aggregate of [...cnpjs.values()].sort((a, b) => a.normalized.localeCompare(b.normalized))) {
      if (aggregate.valid) totalValidCnpjs += 1;
      const duplicate = aggregate.codPeople.size > 1 || aggregate.normalizedNames.size > 1;
      if (aggregate.valid && duplicate) totalDuplicatedCnpjs += 1;
      addCommittedRow(sheets.CNPJs, buildCnpjRow(aggregate));
      if (aggregate.valid && duplicate) addCommittedRow(sheets.CNPJs_duplicados, buildDuplicatedCnpjRow(aggregate));
    }

    let totalMultiCnpjCompanies = 0;
    for (const group of [...companyNames.values()].sort((a, b) => a.normalizedName.localeCompare(b.normalizedName))) {
      if (group.cnpjs.size <= 1) continue;
      totalMultiCnpjCompanies += 1;
      addCommittedRow(sheets.Empresas_multiplos_CNPJs, {
        nomeNormalizado: group.normalizedName,
        quantidadeCnpjs: group.cnpjs.size,
        cnpjsFormatados: joinForCell([...group.cnpjs].sort().map(formatCnpj)),
        codPessoas: joinForCell([...group.codPeople].sort((a, b) => a - b)),
        nomesOriginais: joinForCell(group.names),
        possivelDuplicidade: "SIM",
        requerRevisao: "SIM",
        recomendacao: "Confirmar se os cadastros representam homonimos, filiais ou duplicidade cadastral antes de consolidar."
      });
    }

    const totals: InventoryTotals = {
      totalRegistrosLidos: totalRecords,
      totalEmpresasDistintas: companies.size,
      totalEmpresasComCnpj: totalCompaniesWithCnpj,
      totalEmpresasSemCnpj: companies.size - totalCompaniesWithCnpj,
      totalEmpresasIndefinidasRevisao: totalIndefinite,
      totalCnpjsDistintos: cnpjs.size,
      totalCnpjsValidos: totalValidCnpjs,
      totalCnpjsInvalidos: invalidDocumentKeys.size,
      totalCnpjsVinculadosMultiplasEmpresas: totalDuplicatedCnpjs,
      totalEmpresasVinculadasMultiplosCnpjs: totalMultiCnpjCompanies
    };

    writeSummary(sheets.Resumo, metadata, now, totals);
    writeDictionary(sheets.Dicionario);
    for (const name of INVENTORY_SHEET_NAMES) sheets[name].commit();
    await workbook.commit();

    const validation = await validateGeneratedWorkbook(temporaryWorkbookPath, totals);
    if (fs.existsSync(workbookPath)) fs.unlinkSync(workbookPath);
    fs.renameSync(temporaryWorkbookPath, workbookPath);
    fs.chmodSync(workbookPath, 0o600);
    writeSafeMarkdownReport(reportPath, workbookPath, metadata, now, totals);
    fs.chmodSync(reportPath, 0o600);
    validateSafeMarkdownReport(reportPath);

    return {
      workbookPath,
      reportPath,
      totals,
      sheetRowCounts: validation.sheetRowCounts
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
  name: (typeof INVENTORY_SHEET_NAMES)[number],
  columns: ColumnDefinition[]
): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(name, {
    views: [{ state: "frozen", ySplit: 1 }],
    properties: { defaultRowHeight: 18 }
  });
  sheet.columns = columns.map(({ header, key, width }) => ({ header, key, width }));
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

function sanitizeCellValue(value: unknown, key?: string): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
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
    quantidadeEmpresas: aggregate.normalizedNames.size,
    quantidadeCodPessoa: aggregate.codPeople.size,
    nomesEmpresas: joinForCell(aggregate.companyNames),
    codPessoas: joinForCell([...aggregate.codPeople].sort((a, b) => a - b)),
    situacoes: joinForCell(aggregate.situations),
    origens: joinForCell(aggregate.origins),
    dataPrimeiro: aggregate.firstDate,
    dataUltimo: aggregate.lastDate,
    requerRevisao: aggregate.valid && !duplicate ? "NAO" : "SIM",
    motivoRevisao: !aggregate.valid
      ? "CNPJ_DIGITO_VERIFICADOR_INVALIDO"
      : duplicate
        ? "MULTIPLOS_COD_PESSOA_OU_NOMES"
        : null
  };
}

function buildDuplicatedCnpjRow(aggregate: CnpjAggregate): Record<string, unknown> {
  return {
    cnpjFormatado: formatCnpj(aggregate.normalized),
    cnpjNormalizado: aggregate.normalized,
    quantidadeEmpresas: aggregate.normalizedNames.size,
    quantidadeCodPessoa: aggregate.codPeople.size,
    nomesEmpresas: joinForCell(aggregate.companyNames),
    codPessoas: joinForCell([...aggregate.codPeople].sort((a, b) => a - b)),
    situacoes: joinForCell(aggregate.situations),
    possivelConsolidacao: aggregate.codPeople.size > 1 ? "SIM" : "INDEFINIDO",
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
  totals: InventoryTotals
): void {
  const rows: Array<[string, unknown]> = [
    ["data_hora_exportacao", now.toISOString()],
    ["ambiente", metadata.ambiente],
    ["modo_execucao", metadata.modoExecucao],
    ["banco_origem", metadata.bancoOrigem],
    ["tabela_origem_principal", metadata.tabelaOrigemPrincipal],
    ["tabelas_consultadas", metadata.tabelasConsultadas.join(", ")],
    ["total_registros_lidos", totals.totalRegistrosLidos],
    ["total_empresas_distintas", totals.totalEmpresasDistintas],
    ["total_empresas_com_cnpj", totals.totalEmpresasComCnpj],
    ["total_empresas_sem_cnpj", totals.totalEmpresasSemCnpj],
    ["total_empresas_indefinidas_revisao", totals.totalEmpresasIndefinidasRevisao],
    ["total_cnpjs_distintos", totals.totalCnpjsDistintos],
    ["total_cnpjs_validos", totals.totalCnpjsValidos],
    ["total_cnpjs_invalidos", totals.totalCnpjsInvalidos],
    ["total_cnpjs_vinculados_a_multiplas_empresas", totals.totalCnpjsVinculadosMultiplasEmpresas],
    ["total_empresas_vinculadas_a_multiplos_cnpjs", totals.totalEmpresasVinculadasMultiplosCnpjs],
    ["observacoes", metadata.observacoes.join(" | ")],
    ["alerta_lgpd", "MATERIAL RESTRITO: CNPJ completo e nome empresarial existem apenas neste XLSX. CPF nao foi selecionado nem exportado."]
  ];
  for (const [campo, valor] of rows) addCommittedRow(sheet, { campo, valor });
}

function writeDictionary(sheet: ExcelJS.Worksheet): void {
  for (const name of INVENTORY_SHEET_NAMES) {
    for (const column of COLUMNS[name]) {
      addCommittedRow(sheet, { aba: name, coluna: column.header, descricao: column.description });
    }
  }
  addCommittedRow(sheet, {
    aba: "Regras gerais",
    coluna: "total_empresas_distintas",
    descricao: "Conta cod_pessoa distintos classificados como empresa confirmada ou possivel PJ legada. Nomes normalizados nao sao usados para fusao automatica."
  });
  addCommittedRow(sheet, {
    aba: "Regras gerais",
    coluna: "total_cnpjs_invalidos",
    descricao: "Conta documentos invalidos distintos por hash efemero; valores nao-CNPJ nunca sao exibidos."
  });
}

async function validateGeneratedWorkbook(
  filePath: string,
  totals: InventoryTotals
): Promise<{ sheetRowCounts: Record<string, number> }> {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
    throw new Error("Validacao falhou: arquivo XLSX nao foi criado ou esta vazio.");
  }

  const names = new Set<string>();
  const sheetRowCounts: Record<string, number> = {};
  const cnpjKeys = new Set<string>();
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
          throw new Error(`Validacao LGPD falhou: padrao de CPF detectado na aba ${sheetName}.`);
        }
      }
      if (sheetName === "CNPJs") {
        const index = headers.indexOf("cnpj_normalizado");
        const key = index >= 0 ? values[index] : "";
        if (!key || cnpjKeys.has(key)) throw new Error("Validacao falhou: aba CNPJs nao possui uma linha unica por CNPJ.");
        cnpjKeys.add(key);
      }
      if (sheetName === "Resumo") {
        const index = headers.indexOf("campo");
        if (index >= 0) summaryFields.add(values[index]);
      }
    }
    sheetRowCounts[sheetName] = dataRows;
  }

  for (const required of INVENTORY_SHEET_NAMES) {
    if (!names.has(required)) throw new Error(`Validacao falhou: aba obrigatoria ausente: ${required}.`);
  }
  for (const field of [
    "total_empresas_distintas",
    "total_empresas_com_cnpj",
    "total_empresas_sem_cnpj",
    "total_cnpjs_distintos",
    "total_cnpjs_validos",
    "total_cnpjs_invalidos"
  ]) {
    if (!summaryFields.has(field)) throw new Error(`Validacao falhou: Resumo sem o campo ${field}.`);
  }
  if (cnpjKeys.size !== totals.totalCnpjsDistintos) {
    throw new Error("Validacao falhou: total da aba CNPJs diverge do Resumo.");
  }
  if ((sheetRowCounts.Empresas_por_CNPJ ?? 0) < totals.totalEmpresasComCnpj) {
    throw new Error("Validacao falhou: aba Empresas_por_CNPJ nao cobre as empresas com CNPJ.");
  }
  if ((sheetRowCounts.Empresas_sem_CNPJ ?? 0) !== totals.totalEmpresasSemCnpj) {
    throw new Error("Validacao falhou: aba Empresas_sem_CNPJ diverge do Resumo.");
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
  totals: InventoryTotals
): void {
  const report = `# Exportacao restrita - inventario de CNPJs e empresas

- Data/hora: ${now.toISOString()}
- Planilha gerada: \`${workbookPath}\`
- Banco de origem: ${metadata.bancoOrigem}
- Modo: ${metadata.modoExecucao}
- Tabelas consultadas: ${metadata.tabelasConsultadas.join(", ")}
- Total de registros lidos: ${totals.totalRegistrosLidos}
- Total de CNPJs distintos: ${totals.totalCnpjsDistintos}
- Total de empresas distintas: ${totals.totalEmpresasDistintas}
- Total de empresas com CNPJ valido: ${totals.totalEmpresasComCnpj}
- Total de empresas sem CNPJ valido: ${totals.totalEmpresasSemCnpj}
- Total de CNPJs/documentos invalidos distintos: ${totals.totalCnpjsInvalidos}
- Total de CNPJs vinculados a multiplas empresas/cadastros: ${totals.totalCnpjsVinculadosMultiplasEmpresas}
- Total de agrupamentos empresariais com multiplos CNPJs: ${totals.totalEmpresasVinculadasMultiplosCnpjs}

## Avisos LGPD e seguranca

- O CNPJ completo e o nome empresarial completo aparecem somente na planilha Excel restrita.
- Este relatorio Markdown nao contem CNPJ completo.
- CPF nao foi selecionado, exibido, registrado ou exportado.
- Nenhuma escrita ocorreu no banco de origem; todas as consultas foram SELECT somente leitura.
- A planilha fica em pasta local ignorada pelo Git e deve circular apenas no fluxo interno autorizado de saneamento.
`;
  fs.writeFileSync(reportPath, report, "utf8");
}

function validateSafeMarkdownReport(reportPath: string): void {
  const content = fs.readFileSync(reportPath, "utf8");
  if (CNPJ_CLEAR_PATTERN.test(content) || CPF_PATTERN.test(content)) {
    fs.unlinkSync(reportPath);
    throw new Error("Relatorio Markdown removido: padrao de CNPJ completo ou CPF detectado.");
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
