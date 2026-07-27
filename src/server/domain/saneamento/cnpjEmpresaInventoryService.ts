import { execFileSync } from "node:child_process";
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
import { AUSENCIA } from "./cnpjInventoryMissingValues";
import {
  buscarJulgamentos,
  buscarVinculosProcessuais,
  emLotes,
  DEFAULT_PROCESS_BATCH_SIZE,
  type JulgamentoRow,
  type VinculoProcessualRow
} from "./cnpjInventoryRepository";
import {
  COLUMNS,
  INVENTORY_SHEET_NAMES,
  type ColumnDefinition,
  type InventorySheetName
} from "./inventory/inventorySheetCatalog";
import { construirDicionarioDados } from "./inventory/inventoryDictionaryBuilder";
import { construirLeiaMe } from "./inventory/leiaMeBuilder";
import { construirMetadadosExecucao } from "./inventory/metadadosExecucaoBuilder";
import { agregarProcessos } from "./inventory/processos/processosAggregator";
import {
  construirAgregadoProcessual,
  construirLinhaProcesso,
  VERSAO_REGRA_PROCESSOS
} from "./inventory/processos/processosSheetBuilder";
import { validarProcessos, type ResultadoValidacaoProcessual } from "./inventory/processos/processosValidator";
import { agregarJulgamentos } from "./inventory/julgamentos/julgamentosAggregator";
import {
  construirAgregadoJulgamentos,
  construirLinhaJulgamento
} from "./inventory/julgamentos/julgamentosSheetBuilder";
import { VERSAO_EFETIVA_CLASSIFICACAO } from "./inventory/julgamentos/julgamentosClassifier";
import { validarJulgamentos, type ResultadoValidacaoJulgamentos } from "./inventory/julgamentos/julgamentosValidator";
import { identificadorIntegro } from "./inventory/identificadores";
import { medirClassificacao, medirTemporalidade, type Medida } from "./inventory/metricas";
import {
  buscarProcessosCandidatos,
  buscarVinculosConsolidacao,
  distribuicaoDeGrupos,
  medirCensoConsolidacao,
  contarProcessosInexistentes,
  type CensoConsolidacao,
  type ProcessoCandidatoRow,
  type VinculoConsolidacaoRow
} from "./inventory/consolidacao/consolidacaoRepository";
import {
  agregarCandidatos,
  agregarConsolidacao
} from "./inventory/consolidacao/consolidacaoAggregator";
import {
  construirAgregadoCandidatos,
  construirLinhaCandidato,
  construirLinhaConsolidacao,
  VERSAO_REGRA_CONSOLIDACAO,
  type ContextoEstrutural
} from "./inventory/consolidacao/consolidacaoSheetBuilder";
import {
  validarConsolidacao,
  type ResultadoValidacaoConsolidacao
} from "./inventory/consolidacao/consolidacaoValidator";
import {
  conferirReconciliacao,
  medirUniversos,
  NOME_CENARIO,
  type MedidaUnidade
} from "./inventory/consolidacao/unidadesCandidatos";
import { paraAsciiSeguro, verificarArtefatos } from "./inventory/textoSeguro";
import {
  ESCOPO_ENTREGUE,
  ESCOPO_ENTREGUE_MD,
  ESCOPO_PENDENTE,
  ESCOPO_PENDENTE_MD
} from "./inventory/escopoVersao";
import { construirLinhaGrupo, type LinhaGrupo } from "./inventory/diagnostico/gruposBuilder";
import { construirLinhaEvidencia } from "./inventory/diagnostico/evidenciasBuilder";
import {
  construirLinhaPendencia,
  construirLinhasFonte
} from "./inventory/diagnostico/fontesPendenciasBuilder";
import { construirLinhaMatriz, construirQuestoes } from "./inventory/diagnostico/homologacaoBuilder";
import {
  construirLinhaAmostra,
  montarAmostra,
  SEMENTE_AMOSTRA,
  TAMANHO_MAXIMO_AMOSTRA
} from "./inventory/diagnostico/amostraBuilder";
import { construirGraficos, construirLinhasGrafico } from "./inventory/diagnostico/graficosBuilder";
import {
  construirEvidencias,
  construirPendencias,
  construirResumosPorCnpj,
  montarUniversosAmostra
} from "./inventory/diagnostico/diagnosticoOrquestrador";
import { listarGrupos, medirReconciliacaoCandidatos } from "./inventory/consolidacao/consolidacaoRepository";
import {
  CONFIANCA_RELACIONAMENTO_JULGAMENTO,
  METODO_RELACIONAMENTO_JULGAMENTO,
  inventariarJoinProtocolo,
  medirCensoElegivel,
  medirCensoJulgamentos,
  medirCensoJulgamentosElegiveis,
  medirCensoProcessual,
  type CensoJulgamentos,
  type CensoProcessual,
  type InventarioJoinProtocolo
} from "./inventory/censo/censoRepository";

/**
 * Inventario RESTRITO de CNPJs e cadastros de pessoa juridica da replica eTCM.
 *
 * Excecao de LGPD deliberada e confinada a este modulo: CNPJ completo e nome
 * empresarial podem existir no XLSX restrito. Eles nunca aparecem no console,
 * no relatorio Markdown ou nos logs. CPF nunca e selecionado nem exportado.
 * Todas as consultas ao SQL Server passam pela guarda somente leitura.
 *
 * O catalogo de abas/colunas vive em `inventory/inventorySheetCatalog.ts` e o
 * bloco processual em `inventory/processos/*` - este arquivo ORQUESTRA: le a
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
  /** Julgamentos dos `cod_pessoa` informados, em LOTES. */
  julgamentos(codPessoas: readonly number[]): Promise<JulgamentoRow[]>;
  /** Vinculos de consolidacao dos `cod_pessoa` informados, em LOTES. */
  consolidacoes(codPessoas: readonly number[]): Promise<VinculoConsolidacaoRow[]>;
  /** Processos dos cadastros RELACIONADOS por consolidacao — candidatos. */
  processosCandidatos(codPessoas: readonly number[]): Promise<ProcessoCandidatoRow[]>;
  /** Censo estrutural da consolidacao e distribuicao de grupos. */
  censoConsolidacao(): Promise<ReferenciaConsolidacao>;
  /** Um registro por grupo, INCLUSIVE os sem item (Fase 4). */
  gruposDeConsolidacao(): Promise<Awaited<ReturnType<typeof listarGrupos>>>;
  /** Reconciliacao exata do bloco de candidatos (Fase 3). */
  reconciliacaoCandidatos(
    codPessoasElegiveis: readonly number[]
  ): Promise<Awaited<ReturnType<typeof medirReconciliacaoCandidatos>>>;
  /**
   * Nome dos cadastros informados. Necessario porque os cadastros RELACIONADOS
   * por consolidacao podem estar fora do universo com CNPJ — e portanto fora do
   * mapa montado pelo streaming principal.
   */
  nomesDeCadastro(codPessoas: readonly number[]): Promise<Map<number, string>>;
  /** Processos da FONTE INTEIRA com ano anterior ao informado (universo total). */
  contarProcessosAnterioresAo(ano: number): Promise<number>;
  /**
   * Processos candidatos AUSENTES de `etce.processo` (CONS-09).
   *
   * Passa pela fonte, e nao pelo repositorio direto, porque uma checagem que
   * consulta o banco por fora da abstracao deixa de ser testavel — e uma
   * checagem que so roda em producao nao protege o desenvolvimento.
   */
  contarProcessosInexistentes(codProcessos: readonly string[]): Promise<number>;
  /**
   * Censos e inventario do join, medidos por caminho de consulta DIFERENTE do
   * que monta as linhas. Sem esta referencia externa, a validacao seria o
   * pipeline aprovando a si mesmo - exatamente o que deixou passar a chave
   * textual destruida na V3.
   */
  censos(codPessoasElegiveis: readonly number[]): Promise<ReferenciaExterna>;
}

/** Censo estrutural da consolidacao, medido por consulta propria. */
export type ReferenciaConsolidacao = {
  censo: CensoConsolidacao;
  porStatus: Array<{ cod: number; descricao: string; grupos: number }>;
  porTipo: Array<{ cod: number; descricao: string; grupos: number }>;
  gruposDaFonte: number[];
  cadastrosInexistentes: number[];
  gruposSemPrincipal: number[];
  gruposComMultiplasPrincipais: number[];
  relacoesDuplicadas: string[];
};

/** Medidas independentes usadas na reconciliacao. */
export type ReferenciaExterna = {
  processual: CensoProcessual;
  processualElegivel: { vinculosElegiveis: number; processosDistintos: number; cadastrosComVinculo: number };
  julgamentos: CensoJulgamentos;
  julgamentosElegiveis: { julgamentosElegiveis: number; registrosDistintos: number };
  joinProtocolo: InventarioJoinProtocolo;
  tiposSql: ReadonlyArray<{ chave: string; tipo: string; tamanho: number | null; anulavel: boolean }>;
};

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
    const todos: VinculoProcessualRow[] = [];
    for (const lote of emLotes(codPessoas, tamanhoDeLote())) {
      todos.push(...(await buscarVinculosProcessuais(lote)));
    }
    return todos;
  }

  async julgamentos(codPessoas: readonly number[]): Promise<JulgamentoRow[]> {
    if (codPessoas.length === 0) return [];
    const todos: JulgamentoRow[] = [];
    for (const lote of emLotes(codPessoas, tamanhoDeLote())) {
      todos.push(...(await buscarJulgamentos(lote)));
    }
    return todos;
  }

  async consolidacoes(codPessoas: readonly number[]): Promise<VinculoConsolidacaoRow[]> {
    if (codPessoas.length === 0) return [];
    const todos: VinculoConsolidacaoRow[] = [];
    for (const lote of emLotes(codPessoas, tamanhoDeLote())) {
      todos.push(...(await buscarVinculosConsolidacao(lote)));
    }
    return todos;
  }

  async processosCandidatos(codPessoas: readonly number[]): Promise<ProcessoCandidatoRow[]> {
    if (codPessoas.length === 0) return [];
    const todos: ProcessoCandidatoRow[] = [];
    for (const lote of emLotes(codPessoas, tamanhoDeLote())) {
      todos.push(...(await buscarProcessosCandidatos(lote)));
    }
    return todos;
  }

  async nomesDeCadastro(codPessoas: readonly number[]): Promise<Map<number, string>> {
    const mapa = new Map<number, string>();
    if (codPessoas.length === 0) return mapa;
    for (const lote of emLotes(codPessoas, tamanhoDeLote())) {
      const fragmento = lote.map((_, i) => `(@nome${i})`).join(", ");
      const linhas = await executeReadOnlyQuery<{ cod: number; nome: string | null }>(
        // CPF jamais e selecionado; somente `pessoa.nome` e a razao social.
        `SELECT pe.cod AS cod, ISNULL(NULLIF(LTRIM(RTRIM(pj.razao_social)), ''), pe.nome) AS nome
           FROM (VALUES ${fragmento}) AS alvo(cod_pessoa)
           JOIN comum.pessoa pe ON pe.cod = alvo.cod_pessoa
           LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa = pe.cod`,
        (request) => {
          lote.forEach((c, i) =>
            (request as unknown as { input: (n: string, v: unknown) => void }).input(`nome${i}`, c)
          );
          return request;
        }
      );
      for (const l of linhas) if (l.nome) mapa.set(Number(l.cod), String(l.nome).trim());
    }
    return mapa;
  }

  async contarProcessosInexistentes(codProcessos: readonly string[]): Promise<number> {
    let total = 0;
    for (const lote of emLotes(codProcessos, tamanhoDeLote())) {
      total += await contarProcessosInexistentes(lote);
    }
    return total;
  }

  async contarProcessosAnterioresAo(ano: number): Promise<number> {
    const [linha] = await executeReadOnlyQuery<{ total: number }>(
      `SELECT COUNT_BIG(*) AS total FROM etce.processo pr WHERE pr.ano IS NOT NULL AND pr.ano < @anoLimite`,
      (request) => request.input("anoLimite", sql.Int, ano)
    );
    return Number(linha.total);
  }

  async gruposDeConsolidacao(): Promise<Awaited<ReturnType<typeof listarGrupos>>> {
    return listarGrupos();
  }

  async reconciliacaoCandidatos(
    codPessoasElegiveis: readonly number[]
  ): Promise<Awaited<ReturnType<typeof medirReconciliacaoCandidatos>>> {
    return medirReconciliacaoCandidatos(codPessoasElegiveis);
  }

  async censoConsolidacao(): Promise<ReferenciaConsolidacao> {
    const [censo, distribuicao] = await Promise.all([medirCensoConsolidacao(), distribuicaoDeGrupos()]);
    const anomalias = await executeReadOnlyQuery<{
      codGrupo: number | null;
      codPessoa: number | null;
      tipo: string;
      chave: string | null;
    }>(
      // Uma unica ida ao banco para as quatro listas de anomalia. Cada linha diz
      // a QUAL anomalia pertence, para que o codigo nao precise adivinhar.
      `SELECT TOP (5000) cp.cod AS codGrupo, CAST(NULL AS int) AS codPessoa, 'GRUPO' AS tipo, CAST(NULL AS varchar(64)) AS chave
         FROM comum.tConsolidacaoPessoa cp
       UNION ALL
       SELECT cp.cod, NULL, 'GRUPO_SEM_PRINCIPAL', NULL
         FROM comum.tConsolidacaoPessoa cp WHERE cp.cod_pessoa_principal IS NULL
       UNION ALL
       SELECT x.cod, NULL, 'GRUPO_MULTIPLAS_PRINCIPAIS', NULL
         FROM (SELECT cp.cod FROM comum.tConsolidacaoPessoa cp
                GROUP BY cp.cod HAVING COUNT(DISTINCT cp.cod_pessoa_principal) > 1) x
       UNION ALL
       SELECT NULL, i.cod_pessoa_substituido, 'CADASTRO_INEXISTENTE', NULL
         FROM comum.tConsolidacaoPessoaItem i
         LEFT JOIN comum.pessoa p ON p.cod = i.cod_pessoa_substituido
        WHERE p.cod IS NULL
       UNION ALL
       SELECT NULL, NULL, 'RELACAO_DUPLICADA',
              CONCAT(CAST(d.cod_ConsolidacaoPessoa AS varchar(20)), '|', CAST(d.cod_pessoa_substituido AS varchar(20)))
         FROM (SELECT i.cod_ConsolidacaoPessoa, i.cod_pessoa_substituido
                 FROM comum.tConsolidacaoPessoaItem i
                GROUP BY i.cod_ConsolidacaoPessoa, i.cod_pessoa_substituido HAVING COUNT(*) > 1) d`,
      (request) => request
    );

    const de = (tipo: string) => anomalias.filter((a) => a.tipo === tipo);
    return {
      censo,
      porStatus: distribuicao.porStatus,
      porTipo: distribuicao.porTipo,
      gruposDaFonte: de("GRUPO").map((a) => Number(a.codGrupo)),
      cadastrosInexistentes: de("CADASTRO_INEXISTENTE").map((a) => Number(a.codPessoa)),
      gruposSemPrincipal: de("GRUPO_SEM_PRINCIPAL").map((a) => Number(a.codGrupo)),
      gruposComMultiplasPrincipais: de("GRUPO_MULTIPLAS_PRINCIPAIS").map((a) => Number(a.codGrupo)),
      relacoesDuplicadas: de("RELACAO_DUPLICADA").map((a) => String(a.chave))
    };
  }

  async censos(codPessoasElegiveis: readonly number[]): Promise<ReferenciaExterna> {
    // Os censos elegiveis usam `VALUES` parametrizado: com milhares de cadastros,
    // um unico lote estouraria o limite de parametros do SQL Server, entao a
    // medida e somada por lote - soma de COUNT_BIG disjuntos por cod_pessoa.
    const lotes = emLotes(codPessoasElegiveis, tamanhoDeLote());
    let vinculosElegiveis = 0;
    let cadastrosComVinculo = 0;
    let julgamentosElegiveis = 0;
    for (const lote of lotes) {
      const p = await medirCensoElegivel(lote);
      vinculosElegiveis += p.vinculosElegiveis;
      cadastrosComVinculo += p.cadastrosComVinculo;
      const j = await medirCensoJulgamentosElegiveis(lote);
      julgamentosElegiveis += j.julgamentosElegiveis;
    }

    const [processual, julgamentos, joinProtocolo, tiposSql] = await Promise.all([
      medirCensoProcessual(),
      medirCensoJulgamentos(),
      inventariarJoinProtocolo(),
      lerTiposSqlDosIdentificadores()
    ]);

    return {
      processual,
      // `processosDistintos` por lote nao pode ser somado (um processo pode
      // aparecer em dois lotes): fica fora, e a contagem distinta vem do detalhe.
      processualElegivel: { vinculosElegiveis, processosDistintos: -1, cadastrosComVinculo },
      julgamentos,
      julgamentosElegiveis: { julgamentosElegiveis, registrosDistintos: -1 },
      joinProtocolo,
      tiposSql
    };
  }
}

/** Tamanho do lote de `cod_pessoa`, configuravel e sempre limitado. */
function tamanhoDeLote(): number {
  const bruto = Number(process.env.INVENTORY_PROCESS_BATCH_SIZE ?? DEFAULT_PROCESS_BATCH_SIZE);
  return Number.isFinite(bruto) && bruto > 0 ? Math.min(bruto, 1_000) : DEFAULT_PROCESS_BATCH_SIZE;
}

/** Tipos SQL reais dos identificadores, lidos do catalogo (PROC-15). */
async function lerTiposSqlDosIdentificadores(): Promise<
  Array<{ chave: string; tipo: string; tamanho: number | null; anulavel: boolean }>
> {
  const linhas = await executeReadOnlyQuery<{
    tabela: string;
    coluna: string;
    tipo: string;
    tamanho: number | null;
    anulavel: string;
  }>(
    `SELECT TOP (100)
            CONCAT(c.TABLE_SCHEMA, '.', c.TABLE_NAME) AS tabela,
            c.COLUMN_NAME              AS coluna,
            c.DATA_TYPE                AS tipo,
            c.CHARACTER_MAXIMUM_LENGTH AS tamanho,
            c.IS_NULLABLE              AS anulavel
       FROM INFORMATION_SCHEMA.COLUMNS c
      WHERE c.TABLE_SCHEMA = @schemaEtce
        AND c.TABLE_NAME IN (@interessado, @processo, @item, @julgamento)
        AND c.COLUMN_NAME IN (@cod, @codProcesso, @codProtocolo, @codSessaoItem, @codJulgamento, @codTipoProcesso)
      ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`,
    (request) =>
      request
        .input("schemaEtce", sql.NVarChar(128), "etce")
        .input("interessado", sql.NVarChar(128), "interessado_processo")
        .input("processo", sql.NVarChar(128), "processo")
        .input("item", sql.NVarChar(128), "Resultado_Sessao_Item")
        .input("julgamento", sql.NVarChar(128), "Resultado_Sessao_Item_Julgamento")
        .input("cod", sql.NVarChar(128), "cod")
        .input("codProcesso", sql.NVarChar(128), "cod_processo")
        .input("codProtocolo", sql.NVarChar(128), "cod_protocolo")
        .input("codSessaoItem", sql.NVarChar(128), "cod_sessao_item")
        .input("codJulgamento", sql.NVarChar(128), "cod_julgamento")
        .input("codTipoProcesso", sql.NVarChar(128), "cod_tipo_processo")
  );
  return linhas.map((l) => ({
    chave: `${l.tabela}.${l.coluna}`,
    tipo: String(l.tipo),
    tamanho: l.tamanho === null ? null : Number(l.tamanho),
    anulavel: String(l.anulavel).toUpperCase() === "YES"
  }));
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
 * de nome nao e cosmetica - o indicador antigo levava a leitura errada de que o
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
  /** Bloco de julgamentos (Fases 9 a 13). */
  censoBrutoJulgamentos: number;
  totalLinhasJulgamentosElegiveis: number;
  totalLinhasJulgamentosDuplicadasNoGrao: number;
  totalLinhasJulgamentos: number;
  totalJulgamentosDistintos: number;
  totalItensSessaoDistintos: number;
  totalProcessosComJulgamento: number;
  totalProcessosSemJulgamentoLocalizado: number;
  totalCnpjsComJulgamento: number;
  totalCnpjsSemJulgamentoLocalizado: number;
  totalJulgamentosComTransito: number;
  totalJulgamentosAmbiguos: number;
  totalRelacionamentosAmbiguos: number;
  totalTransitosInvertidos: number;
  /**
   * @deprecated Substituido pelas medidas nomeadas em `medidasTemporais`.
   * Mantido apenas para nao quebrar consumidores antigos; a V5 nao o exibe.
   */
  totalOutliersTemporais: number;
  /** Bloco de consolidacao e candidatos (Fases 4 a 8). */
  totalGruposConsolidacao: number;
  totalItensConsolidacao: number;
  totalPessoasPrincipais: number;
  totalPessoasRelacionadas: number;
  totalGruposSemPrincipal: number;
  totalGruposComMultiplasPrincipais: number;
  totalGruposSemItem: number;
  totalPessoasEmMultiplosGrupos: number;
  totalRelacoesAutorreferentes: number;
  totalLinhasConsolidacao: number;
  totalCnpjsComGrupo: number;
  totalLinhasCandidatos: number;
  totalProcessosCandidatosDistintos: number;
  totalParesCandidatos: number;
  totalCandidatosNovos: number;
  totalSobreposicoesDiretas: number;
  totalCnpjsComCandidato: number;
  totalCnpjsComCandidatoNovo: number;
  totalCnpjsSemDiretoComCandidato: number;
};

export type InventoryExportResult = {
  workbookPath: string;
  reportPath: string;
  totals: InventoryTotals;
  sheetRowCounts: Record<string, number>;
  /** Checagens cruzadas do bloco processual, para o relatorio e o MANIFESTO. */
  validacaoProcessual: ResultadoValidacaoProcessual;
  /** Checagens cruzadas do bloco de julgamentos. */
  validacaoJulgamentos: ResultadoValidacaoJulgamentos;
  /** Checagens da consolidacao e dos candidatos. */
  validacaoConsolidacao: ResultadoValidacaoConsolidacao;
  /** Medidas nomeadas de temporalidade e classificacao (Fases 1 e 2). */
  medidas: Medida[];
  /**
   * Unidades do cenario exploratorio, cada uma com valor, unidade e universo.
   * O manifesto consome esta lista em vez de montar o proprio texto: foi assim
   * que a soma entre universos da V5 sobreviveu no manifesto depois de ja ter
   * sido corrigida no Resumo.
   */
  unidades: readonly MedidaUnidade[];
  /**
   * Duracoes SEPARADAS. `total` inclui a gravacao e a validacao do XLSX;
   * `pipelineDados` cobre so a leitura e a agregacao. Misturar as duas
   * atribuiria ao banco um custo que e do ExcelJS.
   */
  duracaoTotalSegundos: number;
  duracaoPipelineDadosSegundos: number;
  memoriaMb: number;
  intervaloAnos: string;
};

export type InventoryExportOptions = {
  source?: InventoryDataSource;
  outputDir?: string;
  reportsDir?: string;
  now?: Date;
  batchSize?: number;
};


/**
 * Inicio temporal DECLARADO do inventario.
 *
 * 1986 e o ano a partir do qual o acervo tem volume regular (6.824 processos em
 * 1986 contra 18 em 1985 e 1 em 1975). Anos anteriores nao sao descartados: sao
 * marcados como OUTLIER_TEMPORAL e preservados, porque a planilha nao tem como
 * decidir se sao acervo migrado legitimo ou erro de digitacao.
 */
const ANO_INICIO_DECLARADO = 1986;

/**
 * Versao do EXPORTADOR como um todo.
 *
 * Sobe para 4.0.0 porque a V5 acrescenta duas abas e um bloco de agregados novo
 * a `CNPJs_Distintos`: quem consumia a planilha por posicao de coluna precisa
 * saber que a estrutura mudou.
 */
const VERSAO_EXPORTADOR = "inventario-cnpjs-4.0.1";

/** Conta anos abaixo do inicio declarado. Nao remove nada. */
function contarOutliersTemporais(anos: ReadonlyArray<number | null>): number {
  return anos.filter((a): a is number => a !== null && a < ANO_INICIO_DECLARADO).length;
}

/** Itens de sessao que alcancam mais de um processo dentro do lote lido. */
function identificarItensAmbiguos(julgamentos: readonly JulgamentoRow[]): Set<string> {
  const processosPorItem = new Map<string, Set<string>>();
  for (const j of julgamentos) {
    const s = processosPorItem.get(j.codSessaoItem) ?? new Set<string>();
    s.add(j.codProcesso);
    processosPorItem.set(j.codSessaoItem, s);
  }
  const ambiguos = new Set<string>();
  for (const [item, processos] of processosPorItem) if (processos.size > 1) ambiguos.add(item);
  return ambiguos;
}

/**
 * Documentos com DV invalido que MESMO ASSIM tem vinculo processual.
 *
 * E o termo que falta na equacao PROC-18. Sem ele, a diferenca entre o censo
 * bruto e o exportado ficaria "explicada" por hipotese em vez de por medida.
 */
async function contarDocumentosInvalidosComVinculo(
  source: InventoryDataSource,
  companies: Map<number, CompanyAggregate>,
  cnpjs: Map<string, CnpjAggregate>
): Promise<number> {
  const invalidos = new Set<string>();
  for (const [normalizado, agregado] of cnpjs) if (!agregado.valid) invalidos.add(normalizado);
  if (invalidos.size === 0) return 0;

  const codPessoasSomenteInvalidos: number[] = [];
  for (const company of companies.values()) {
    if (company.validCnpjs.size > 0) continue;
    const temDocumentoInvalido = [...cnpjs.values()].some(
      (a) => !a.valid && a.codPeople.has(company.codPessoa)
    );
    if (temDocumentoInvalido) codPessoasSomenteInvalidos.push(company.codPessoa);
  }
  if (codPessoasSomenteInvalidos.length === 0) return 0;

  const vinculos = await source.vinculosProcessuais(codPessoasSomenteInvalidos.sort((a, b) => a - b));
  const documentos = new Set<string>();
  for (const v of vinculos) {
    for (const [normalizado, agregado] of cnpjs) {
      if (!agregado.valid && agregado.codPeople.has(Number(v.codPessoa))) documentos.add(normalizado);
    }
  }
  return documentos.size;
}

/** Cadastros que aparecem em mais de um grupo de consolidacao. */
function pessoasEmMaisDeUmGrupo(
  linhas: ReadonlyArray<{ codPessoa: number; codGrupo: number }>
): Set<number> {
  const gruposPorPessoa = new Map<number, Set<number>>();
  for (const l of linhas) {
    const s = gruposPorPessoa.get(l.codPessoa) ?? new Set<number>();
    s.add(l.codGrupo);
    gruposPorPessoa.set(l.codPessoa, s);
  }
  const resultado = new Set<number>();
  for (const [pessoa, grupos] of gruposPorPessoa) if (grupos.size > 1) resultado.add(pessoa);
  return resultado;
}

/** Commit e branch, para procedencia dentro do proprio arquivo. */
function resolverCommit(): { hash: string; branch: string } {
  try {
    const hash = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
    const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim();
    return { hash, branch };
  } catch {
    return { hash: AUSENCIA.NAO_LOCALIZADO, branch: AUSENCIA.NAO_LOCALIZADO };
  }
}

export async function exportCnpjEmpresaInventory(options: InventoryExportOptions = {}): Promise<InventoryExportResult> {
  const inicio = Date.now();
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
    // Sem linha nenhuma, "coluna vazia" nao significa nada: a checagem so faz
    // sentido quando ha conteudo para julgar.
    const colunasVazias = processos.linhas.length > 0
      ? new Set(COLUMNS.Processos_Por_CNPJ.map((c) => c.header))
      : new Set<string>();
    for (const linha of processos.linhas) {
      const company = companies.get(linha.codPessoa);
      const montada = construirLinhaProcesso(linha, company?.nomeEmpresa ?? null, "VALIDO - DIGITO VERIFICADOR CONFERE");
      // PROC-19 e apurado AQUI, sobre os valores reais: uma coluna que nunca
      // recebe conteudo em nenhuma linha e sintoma de campo nao projetado.
      for (const [chave, valor] of Object.entries(montada)) {
        if (valor !== null && valor !== "") colunasVazias.delete(chave);
      }
      addCommittedRow(sheets.Processos_Por_CNPJ, montada);
    }

    // ------------------------------------------------------------------------
    // REFERENCIA EXTERNA: censos por caminho de consulta diferente. Sem isso a
    // validacao seria o pipeline conferindo a si mesmo.
    // ------------------------------------------------------------------------
    const referencia = await source.censos(codPessoasConsultados);
    const documentosInvalidosComVinculo = await contarDocumentosInvalidosComVinculo(source, companies, cnpjs);

    const tipoCodProcesso = referencia.tiposSql.find((t) => t.chave === "etce.interessado_processo.cod_processo");
    const anoMinimoDeclarado = referencia.processual.anoMinimo ?? 1986;

    const validacaoProcessual = validarProcessos({
      linhas: processos.linhas,
      porCnpj: processos.porCnpj,
      cnpjsDaAbaPrincipal: new Set(cnpjs.keys()),
      codPessoasConsultados: new Set(codPessoasConsultados),
      censoVinculosProcessuais: referencia.processual.vinculosBrutos,
      reconciliacao: {
        censoBruto: referencia.processual.vinculosBrutos,
        censoElegivel: referencia.processualElegivel.vinculosElegiveis,
        duplicadasNoGrao: processos.duplicadasNoGrao,
        documentosComProcessoBruto: referencia.processual.documentosComProcesso,
        documentosInvalidosComVinculo
      },
      tipoSqlCodProcesso: tipoCodProcesso ? { tipo: tipoCodProcesso.tipo, tamanho: tipoCodProcesso.tamanho } : undefined,
      colunasTotalmenteVazias: [...colunasVazias],
      anoMinimoDeclarado: ANO_INICIO_DECLARADO
    });
    if (validacaoProcessual.bloqueios > 0) {
      const falhas = validacaoProcessual.verificacoes
        .filter((v) => !v.aprovada && v.severidade === "BLOQUEIA")
        .map((v) => `${v.id} (${v.detalhe})`)
        .join("; ");
      throw new InventoryRuleError(`Validacao cruzada do bloco processual reprovada: ${falhas}.`);
    }

    // ------------------------------------------------------------------------
    // BLOCO DE JULGAMENTOS.
    // ------------------------------------------------------------------------
    const julgamentosBrutos = await source.julgamentos(codPessoasConsultados);
    if (
      metadata.modoExecucao === "real-readonly" &&
      referencia.julgamentos.julgamentosBrutos > 0 &&
      julgamentosBrutos.length === 0
    ) {
      throw new InventoryRuleError(
        `Bloco de julgamentos vazio em execucao real: o censo mediu ${referencia.julgamentos.julgamentosBrutos} ` +
          "registro(s) e a leitura detalhada retornou zero. Exportacao interrompida para nao publicar a aba " +
          "Julgamentos_Por_CNPJ vazia."
      );
    }

    // Itens de sessao que alcancam mais de um processo: a atribuicao fica
    // marcada DADO CONFLITANTE em vez de aceita em silencio.
    const itensAmbiguos = identificarItensAmbiguos(julgamentosBrutos);
    const julgamentos = agregarJulgamentos(julgamentosBrutos, cnpjPorCodPessoa, itensAmbiguos);

    const colunasVaziasJulg = julgamentos.linhas.length > 0
      ? new Set(COLUMNS.Julgamentos_Por_CNPJ.map((c) => c.header))
      : new Set<string>();
    for (const linha of julgamentos.linhas) {
      const company = companies.get(linha.codPessoa);
      const montada = construirLinhaJulgamento(linha, company?.nomeEmpresa ?? null);
      for (const [chave, valor] of Object.entries(montada)) {
        if (valor !== null && valor !== "") colunasVaziasJulg.delete(chave);
      }
      addCommittedRow(sheets.Julgamentos_Por_CNPJ, montada);
    }

    const cnpjsComProcesso = new Set(processos.porCnpj.keys());
    const validacaoJulgamentos = validarJulgamentos({
      linhas: julgamentos.linhas,
      porCnpj: julgamentos.porCnpj,
      duplicadasNoGrao: julgamentos.duplicadasNoGrao,
      processosDoInventario: new Set(processos.linhas.map((l) => l.codProcesso)),
      cnpjsDaAbaPrincipal: new Set(cnpjs.keys()),
      cnpjsComProcesso,
      censoBruto: referencia.julgamentos.julgamentosBrutos,
      censoElegivel: referencia.julgamentosElegiveis.julgamentosElegiveis,
      julgamentosSemItemSessao: referencia.joinProtocolo.julgamentosSemItemSessao,
      itensSemProcesso: referencia.joinProtocolo.itensSemProcesso,
      anoMinimoDeclarado: ANO_INICIO_DECLARADO
    });
    if (validacaoJulgamentos.bloqueios > 0) {
      const falhas = validacaoJulgamentos.verificacoes
        .filter((v) => !v.aprovada && v.severidade === "BLOQUEIA")
        .map((v) => `${v.id} (${v.detalhe})`)
        .join("; ");
      throw new InventoryRuleError(`Validacao cruzada do bloco de julgamentos reprovada: ${falhas}.`);
    }
    if (colunasVaziasJulg.size > 0) {
      throw new InventoryRuleError(
        `Aba Julgamentos_Por_CNPJ com coluna(s) 100% vazia(s): ${[...colunasVaziasJulg].join(", ")}.`
      );
    }

    // ------------------------------------------------------------------------
    // BLOCO DE CONSOLIDACAO E CANDIDATOS.
    //
    // Os totais DIRETOS sao fotografados ANTES de qualquer coisa acontecer aqui,
    // e reconferidos depois (CONS-12). E a prova de que candidato nao contamina
    // vinculo — a garantia central desta rodada.
    // ------------------------------------------------------------------------
    const totaisDiretosAntes = {
      linhasProcessuais: processos.totais.linhasNoGrao,
      processosDistintos: processos.totais.processosDistintos,
      vinculos: processos.totais.vinculosPessoaProcesso
    };

    const refConsolidacao = await source.censoConsolidacao();
    const vinculosConsolidacao = await source.consolidacoes(codPessoasConsultados);
    const consolidacao = agregarConsolidacao(vinculosConsolidacao, cnpjPorCodPessoa);

    // Pares (CNPJ, processo) ja cobertos pelo bloco DIRETO. Sem este conjunto,
    // um candidato que ja existe viraria "novo" e inflaria o impacto.
    const paresDiretos = new Set<string>();
    for (const linha of processos.linhas) paresDiretos.add(`${linha.cnpjNormalizado}|${linha.codProcesso}`);
    const cnpjsComVinculoDireto = new Set(processos.porCnpj.keys());

    const candidatosBrutos = await source.processosCandidatos(codPessoasConsultados);
    const candidatos = agregarCandidatos(candidatosBrutos, cnpjPorCodPessoa, paresDiretos, cnpjsComVinculoDireto);

    // Nomes dos cadastros relacionados: eles podem estar FORA do universo com
    // CNPJ, entao o mapa de `companies` nao basta.
    const nomePorCodPessoa = new Map<number, string>();
    for (const company of companies.values()) nomePorCodPessoa.set(company.codPessoa, company.nomeEmpresa);
    const faltantes = new Set<number>();
    for (const l of consolidacao.linhas) {
      if (!nomePorCodPessoa.has(l.codPessoaPrincipal)) faltantes.add(l.codPessoaPrincipal);
      if (!nomePorCodPessoa.has(l.codPessoaRelacionada)) faltantes.add(l.codPessoaRelacionada);
    }
    for (const c of candidatos.linhas) {
      if (!nomePorCodPessoa.has(c.codPessoaRelacionada)) faltantes.add(c.codPessoaRelacionada);
    }
    for (const [cod, nome] of await source.nomesDeCadastro([...faltantes])) nomePorCodPessoa.set(cod, nome);

    const contextoEstrutural: ContextoEstrutural = {
      gruposSemPrincipal: new Set(refConsolidacao.gruposSemPrincipal),
      gruposComMultiplasPrincipais: new Set(refConsolidacao.gruposComMultiplasPrincipais),
      pessoasEmMultiplosGrupos: pessoasEmMaisDeUmGrupo(consolidacao.linhas),
      cadastrosInexistentes: new Set(refConsolidacao.cadastrosInexistentes),
      relacoesDuplicadasNaFonte: new Set(refConsolidacao.relacoesDuplicadas),
      nomePorCodPessoa
    };

    for (const linha of consolidacao.linhas) {
      const company = companies.get(linha.codPessoa);
      addCommittedRow(
        sheets.Consolidacoes_Por_CNPJ,
        construirLinhaConsolidacao(linha, company?.nomeEmpresa ?? null, contextoEstrutural)
      );
    }

    // Contexto do grupo por codigo, para a aba de candidatos.
    const contextoGrupo = new Map<number, { descricaoStatus: string | null; descricaoTipo: string | null }>();
    for (const l of consolidacao.linhas) {
      contextoGrupo.set(l.codGrupo, { descricaoStatus: l.descricaoStatus, descricaoTipo: l.descricaoTipo });
    }
    for (const c of candidatos.linhas) {
      const company = companies.get(c.codPessoaOrigem);
      addCommittedRow(
        sheets.Candidatos_Via_Consolidacao,
        construirLinhaCandidato(
          c,
          company?.nomeEmpresa ?? null,
          contextoEstrutural,
          contextoGrupo.get(c.codGrupo) ?? { descricaoStatus: null, descricaoTipo: null }
        )
      );
    }

    const processosInexistentes = await source.contarProcessosInexistentes([
      ...new Set(candidatos.linhas.map((c) => c.codProcesso))
    ]);

    // ------------------------------------------------------------------------
    // UNIDADES E RECONCILIACAO DOS CANDIDATOS (Fases 2 e 3).
    // ------------------------------------------------------------------------
    const paresDiretosSet = new Set(processos.linhas.map((l) => `${l.cnpjNormalizado}|${l.codProcesso}`));
    const paresCandidatosSet = new Set(candidatos.linhas.map((c) => `${c.cnpjNormalizado}|${c.codProcesso}`));
    const paresNovosSet = new Set(
      candidatos.linhas.filter((c) => !c.jaLocalizadoDiretamente).map((c) => `${c.cnpjNormalizado}|${c.codProcesso}`)
    );
    const paresSobrepostosSet = new Set(
      candidatos.linhas.filter((c) => c.jaLocalizadoDiretamente).map((c) => `${c.cnpjNormalizado}|${c.codProcesso}`)
    );
    const universos = medirUniversos({
      processosDiretos: new Set(processos.linhas.map((l) => l.codProcesso)),
      processosCandidatos: new Set(candidatos.linhas.map((c) => c.codProcesso)),
      paresDiretos: paresDiretosSet,
      paresCandidatos: paresCandidatosSet,
      paresNovos: paresNovosSet,
      paresSobrepostos: paresSobrepostosSet,
      linhasCandidatas: candidatos.linhas.length,
      linhasMarcadasNovas: candidatos.linhas.filter((c) => !c.jaLocalizadoDiretamente).length,
      linhasMarcadasSobrepostas: candidatos.linhas.filter((c) => c.jaLocalizadoDiretamente).length
    });

    const rec = await source.reconciliacaoCandidatos(codPessoasConsultados);
    const reconciliacao = {
      censoBruto: rec.censoBruto,
      // Documentais: linhas de cadastros cujo documento reprova no DV.
      exclusoesDocumentais: rec.censoBruto - rec.linhasDoUniversoElegivel,
      // Estruturais: processo ou cadastro relacionado inexistente no lote elegivel.
      exclusoesEstruturais:
        rec.linhasDoUniversoElegivel - candidatos.duplicadasNoGrao - candidatos.linhas.length,
      duplicidades: candidatos.duplicadasNoGrao,
      linhasExportadas: candidatos.linhas.length,
      detalhe: {
        semPessoaOrigemNoUniverso: 0,
        semPessoaRelacionada: rec.linhasComRelacionadaInexistente,
        processoInexistente: rec.linhasComProcessoInexistente,
        processoVazio: 0
      }
    };
    const fechamento = conferirReconciliacao(reconciliacao);
    if (!fechamento.fecha) {
      throw new InventoryRuleError(
        `Reconciliacao dos candidatos NAO fecha (CONS-15): ${fechamento.descricao}. ` +
          "Cada linha que nao chega ao artefato precisa ser explicada."
      );
    }


    const validacaoConsolidacao = validarConsolidacao({
      linhasConsolidacao: consolidacao.linhas,
      linhasCandidatos: candidatos.linhas,
      porCnpjCandidatos: candidatos.porCnpj,
      duplicadasConsolidacao: consolidacao.duplicadasNoGrao,
      duplicadasCandidatos: candidatos.duplicadasNoGrao,
      gruposDaFonte: new Set(refConsolidacao.gruposDaFonte),
      cadastrosInexistentes: new Set(refConsolidacao.cadastrosInexistentes),
      processosCandidatosInexistentes: processosInexistentes,
      cnpjsDaAbaPrincipal: new Set(cnpjs.keys()),
      totaisDiretosAntes,
      totaisDiretosDepois: {
        linhasProcessuais: processos.totais.linhasNoGrao,
        processosDistintos: processos.totais.processosDistintos,
        vinculos: processos.totais.vinculosPessoaProcesso
      },
      reconciliacao: {
        censoBruto: reconciliacao.censoBruto,
        exclusoesDocumentais: reconciliacao.exclusoesDocumentais,
        exclusoesEstruturais: reconciliacao.exclusoesEstruturais,
        duplicidades: reconciliacao.duplicidades,
        linhasExportadas: reconciliacao.linhasExportadas
      },
      unidades: universos.valores,
      anomalias: {
        gruposSemPrincipal: refConsolidacao.censo.gruposSemPrincipal,
        gruposComMultiplasPrincipais: refConsolidacao.censo.gruposComMultiplasPrincipais,
        relacoesAutorreferentes: refConsolidacao.censo.relacoesAutorreferentes,
        pessoasEmMultiplosGrupos: refConsolidacao.censo.pessoasEmMultiplosGrupos,
        gruposSemItem: refConsolidacao.censo.gruposSemItem
      }
    });
    if (validacaoConsolidacao.bloqueios > 0) {
      const falhas = validacaoConsolidacao.verificacoes
        .filter((v) => !v.aprovada && v.severidade === "BLOQUEIA")
        .map((v) => `${v.id} (${v.detalhe})`)
        .join("; ");
      throw new InventoryRuleError(`Validacao cruzada da consolidacao reprovada: ${falhas}.`);
    }

    let totalValidCnpjs = 0;
    let totalDuplicatedCnpjs = 0;
    let totalCnpjsComProcesso = 0;
    let totalCnpjsComJulgamento = 0;
    for (const aggregate of [...cnpjs.values()].sort((a, b) => a.normalized.localeCompare(b.normalized))) {
      if (aggregate.valid) totalValidCnpjs += 1;
      const duplicate = aggregate.codPeople.size > 1 || aggregate.normalizedNames.size > 1;
      if (aggregate.valid && duplicate) totalDuplicatedCnpjs += 1;
      const agregadoProcessual = aggregate.valid ? processos.porCnpj.get(aggregate.normalized) : undefined;
      const agregadoJulgamentos = aggregate.valid ? julgamentos.porCnpj.get(aggregate.normalized) : undefined;
      if (agregadoProcessual) totalCnpjsComProcesso += 1;
      if (agregadoJulgamentos) totalCnpjsComJulgamento += 1;
      addCommittedRow(sheets.CNPJs_Distintos, {
        ...buildCnpjRow(aggregate),
        // Um documento com DV invalido nao serve como chave de agregacao: a
        // consulta processual nao foi feita para ele, e a planilha diz isso em
        // vez de escrever `0`.
        ...construirAgregadoProcessual(agregadoProcessual, { consultado: aggregate.valid }),
        ...construirAgregadoJulgamentos(agregadoJulgamentos, {
          consultado: aggregate.valid,
          processosDoCnpj: agregadoProcessual?.processosDistintos ?? 0
        }),
        // Bloco EXPERIMENTAL, sempre depois dos diretos e nunca somado a eles.
        ...construirAgregadoCandidatos(
          aggregate.valid ? candidatos.porCnpj.get(aggregate.normalized) : undefined,
          {
            consultado: aggregate.valid,
            gruposRelacionados: consolidacao.porCnpj.get(aggregate.normalized)?.gruposRelacionados ?? 0,
            cadastrosRelacionados: consolidacao.porCnpj.get(aggregate.normalized)?.cadastrosRelacionados ?? 0,
            processosDiretos: agregadoProcessual?.processosDistintos ?? 0,
            statusGrupos: consolidacao.porCnpj.get(aggregate.normalized)?.statusDistintos ?? new Set<string>(),
            temGrupo: consolidacao.porCnpj.has(aggregate.normalized)
          }
        )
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
      totalLinhasProcessuaisDuplicadasNoGrao: processos.duplicadasNoGrao,
      censoBrutoJulgamentos: referencia.julgamentos.julgamentosBrutos,
      totalLinhasJulgamentosElegiveis: referencia.julgamentosElegiveis.julgamentosElegiveis,
      totalLinhasJulgamentosDuplicadasNoGrao: julgamentos.duplicadasNoGrao,
      totalLinhasJulgamentos: julgamentos.totais.linhasNoGrao,
      totalJulgamentosDistintos: julgamentos.totais.julgamentosDistintos,
      totalItensSessaoDistintos: julgamentos.totais.itensSessaoDistintos,
      totalProcessosComJulgamento: julgamentos.totais.processosComJulgamento,
      totalProcessosSemJulgamentoLocalizado:
        processos.totais.processosDistintos - julgamentos.totais.processosComJulgamento,
      totalCnpjsComJulgamento: totalCnpjsComJulgamento,
      totalCnpjsSemJulgamentoLocalizado: totalCnpjsComProcesso - totalCnpjsComJulgamento,
      totalJulgamentosComTransito: julgamentos.totais.comTransitoMapeado,
      totalJulgamentosAmbiguos: julgamentos.totais.porCategoria.get("AMBIGUO") ?? 0,
      totalRelacionamentosAmbiguos: julgamentos.totais.relacionamentosAmbiguos,
      totalTransitosInvertidos: julgamentos.totais.transitosInvertidos,
      totalOutliersTemporais: contarOutliersTemporais(processos.linhas.map((l) => l.anoProcesso)),
      totalGruposConsolidacao: refConsolidacao.censo.grupos,
      totalItensConsolidacao: refConsolidacao.censo.itens,
      totalPessoasPrincipais: refConsolidacao.censo.principaisDistintas,
      totalPessoasRelacionadas: refConsolidacao.censo.substituidasDistintas,
      totalGruposSemPrincipal: refConsolidacao.censo.gruposSemPrincipal,
      totalGruposComMultiplasPrincipais: refConsolidacao.censo.gruposComMultiplasPrincipais,
      totalGruposSemItem: refConsolidacao.censo.gruposSemItem,
      totalPessoasEmMultiplosGrupos: refConsolidacao.censo.pessoasEmMultiplosGrupos,
      totalRelacoesAutorreferentes: refConsolidacao.censo.relacoesAutorreferentes,
      totalLinhasConsolidacao: consolidacao.totais.linhasNoGrao,
      totalCnpjsComGrupo: consolidacao.totais.cnpjsComGrupo,
      totalLinhasCandidatos: candidatos.totais.linhasNoGrao,
      totalProcessosCandidatosDistintos: candidatos.totais.processosCandidatosDistintos,
      totalParesCandidatos: candidatos.totais.paresCnpjProcessoCandidato,
      totalCandidatosNovos: candidatos.totais.paresNovos,
      totalSobreposicoesDiretas: candidatos.totais.paresJaCobertos,
      totalCnpjsComCandidato: candidatos.totais.cnpjsComCandidato,
      totalCnpjsComCandidatoNovo: candidatos.totais.cnpjsComCandidatoNovo,
      totalCnpjsSemDiretoComCandidato: candidatos.totais.cnpjsSemDiretoComCandidato
    };

    // ------------------------------------------------------------------------
    // MEDIDAS NOMEADAS (Fases 1 e 2). Nenhuma hardcoded: tudo contado agora.
    // ------------------------------------------------------------------------
    const anosProcessosDistintos = new Map<string, number | null>();
    for (const l of processos.linhas) {
      if (!anosProcessosDistintos.has(l.codProcesso)) anosProcessosDistintos.set(l.codProcesso, l.anoProcesso);
    }
    const datasJulgamento: Array<Date | null> = [];
    for (const j of julgamentos.linhas) {
      datasJulgamento.push(j.dataDecisao, j.dataInicioTransito, j.dataFimTransito);
    }
    const medidas: Medida[] = [
      ...medirTemporalidade({
        anoInicioDeclarado: ANO_INICIO_DECLARADO,
        anoAtual: now.getFullYear(),
        anosLinhasProcessuais: processos.linhas.map((l) => l.anoProcesso),
        anosProcessosDistintos,
        anosLinhasJulgamento: julgamentos.linhas.map((j) => j.anoProcesso),
        datasJulgamento,
        transitosInvertidos: julgamentos.totais.transitosInvertidos,
        registrosFonteAnterioresAoEscopo: await source.contarProcessosAnterioresAo(ANO_INICIO_DECLARADO)
      }),
      ...medirClassificacao({
        porCategoria: julgamentos.totais.porCategoria as ReadonlyMap<string, number>,
        totalLinhasJulgamento: julgamentos.totais.linhasNoGrao,
        itensEmMaisDeUmProcesso: referencia.joinProtocolo.itensEmMaisDeUmProcesso,
        relacionamentosAmbiguosExportados: julgamentos.totais.relacionamentosAmbiguos
      })
    ];

    // ------------------------------------------------------------------------
    // ABAS DE DIAGNOSTICO (Fases 4 a 10).
    // ------------------------------------------------------------------------
    const gruposDaFonte = await source.gruposDeConsolidacao();
    const pessoasEmOutroGrupo = pessoasEmMaisDeUmGrupo(consolidacao.linhas);
    const linhasGrupo: LinhaGrupo[] = gruposDaFonte.map((g) =>
      construirLinhaGrupo(g, {
        pessoasEmOutroGrupo,
        gruposComMultiplasPrincipais: new Set(refConsolidacao.gruposComMultiplasPrincipais)
      })
    );
    for (const l of linhasGrupo) addCommittedRow(sheets.Grupos_Consolidacao, l);

    const cnpjsParaDiagnostico = new Map<string, { valido: boolean; cadastros: ReadonlySet<number>; nomes: ReadonlySet<string> }>();
    for (const [normalizado, agregado] of cnpjs) {
      cnpjsParaDiagnostico.set(normalizado, {
        valido: agregado.valid, cadastros: agregado.codPeople, nomes: agregado.normalizedNames
      });
    }
    const nomesComMultiplos = new Map<string, ReadonlySet<string>>();
    for (const grupo of companyNames.values()) {
      if (grupo.cnpjs.size > 1) nomesComMultiplos.set(grupo.normalizedName, grupo.cnpjs);
    }
    const processosComJulgamentoSet = new Set(julgamentos.linhas.map((j) => j.codProcesso));

    const entradaDiagnostico = {
      anoInicioDeclarado: ANO_INICIO_DECLARADO,
      cnpjs: cnpjsParaDiagnostico,
      nomesComMultiplosCnpjs: nomesComMultiplos,
      cadastrosIndefinidos: [...companies.values()]
        .filter((c) => c.classificacao === "INDEFINIDO_REQUER_REVISAO")
        .map((c) => ({ codPessoa: c.codPessoa, cnpj: [...c.validCnpjs][0] ?? null })),
      processos: processos.linhas,
      julgamentos: julgamentos.linhas,
      consolidacoes: consolidacao.linhas,
      candidatos: candidatos.linhas,
      grupos: gruposDaFonte.map((g) => ({
        codGrupo: Number(g.codGrupo), descricaoStatus: g.descricaoStatus,
        descricaoTipo: g.descricaoTipo, quantidadeItens: Number(g.quantidadeItens)
      })),
      cnpjsComProcesso: new Set(processos.porCnpj.keys()),
      processosComJulgamento: processosComJulgamentoSet,
      joinProtocolo: {
        itensSemProcesso: referencia.joinProtocolo.itensSemProcesso,
        itensSemJulgamento: referencia.joinProtocolo.itensSemJulgamento,
        itensEmMaisDeUmProcesso: referencia.joinProtocolo.itensEmMaisDeUmProcesso
      },
      documentosInvalidos: invalidDocumentKeys.size,
      cadastrosSemCnpj: companies.size - totalCompaniesWithCnpj
    };

    const evidencias = construirEvidencias(entradaDiagnostico);
    for (const [i, ev] of evidencias.entries()) {
      addCommittedRow(sheets.Evidencias_Criticas, construirLinhaEvidencia(ev, i));
    }

    const resumosPorCnpj = construirResumosPorCnpj(entradaDiagnostico);
    for (const r of resumosPorCnpj) {
      for (const linha of construirLinhasFonte(r)) addCommittedRow(sheets.Fontes_Por_CNPJ, linha);
    }

    const catContagem = (nome: string) => julgamentos.totais.porCategoria.get(nome as never) ?? 0;
    const processosAnteriores = new Set(
      processos.linhas.filter((l) => l.anoProcesso !== null && l.anoProcesso < ANO_INICIO_DECLARADO)
        .map((l) => l.codProcesso)
    ).size;
    const datasFuturas = julgamentos.linhas.filter((j) =>
      [j.dataDecisao, j.dataInicioTransito, j.dataFimTransito]
        .filter((d): d is Date => d !== null)
        .some((d) => d.getFullYear() > now.getFullYear() + 1)
    ).length;

    const pendencias = construirPendencias({
      cadastrosSemCnpj: companies.size - totalCompaniesWithCnpj,
      documentosInvalidos: invalidDocumentKeys.size,
      cnpjsMultiplosCadastros: totalDuplicatedCnpjs,
      nomesMultiplosCnpjs: totalMultiCnpjCompanies,
      cnpjsSemProcesso: totalValidCnpjs - totalCnpjsComProcesso,
      processosSemJulgamento: processos.totais.processosDistintos - julgamentos.totais.processosComJulgamento,
      transitosInvertidos: julgamentos.totais.transitosInvertidos,
      datasFuturas,
      processosAnterioresAoEscopo: processosAnteriores,
      itensSemProcesso: referencia.joinProtocolo.itensSemProcesso,
      itensSemJulgamento: referencia.joinProtocolo.itensSemJulgamento,
      classificacoesNaoAvaliaveis: catContagem("NAO_AVALIAVEL"),
      classificacoesAmbiguas: catContagem("AMBIGUO"),
      gruposSemItem: refConsolidacao.censo.gruposSemItem,
      gruposRascunho: refConsolidacao.porStatus.find((s) => s.descricao === "Rascunho")?.grupos ?? 0,
      gruposNaoEmpresariais: refConsolidacao.porTipo.filter((t) => t.descricao !== "Empresa")
        .reduce((total, t) => total + t.grupos, 0),
      candidatosNovos: universos.valores.paresNovos,
      camposNaoMapeados: 6
    });
    for (const [i, p] of pendencias.entries()) {
      addCommittedRow(sheets.Pendencias_Qualidade, construirLinhaPendencia(p, i));
    }

    const coberturaClassificacao = julgamentos.totais.linhasNoGrao === 0
      ? 0
      : Math.round(
          ((catContagem("ALERTA_COM_TRANSITO") + catContagem("ALERTA_SEM_TRANSITO") +
            catContagem("FAVORAVEL_COM_TRANSITO") + catContagem("FAVORAVEL_SEM_TRANSITO") +
            catContagem("AMBIGUO")) / julgamentos.totais.linhasNoGrao) * 1000
        ) / 10;

    const questoes = construirQuestoes({
      grupos: refConsolidacao.censo.grupos,
      gruposRascunho: refConsolidacao.porStatus.find((s) => s.descricao === "Rascunho")?.grupos ?? 0,
      gruposUnidadeGestora: refConsolidacao.porTipo.find((t) => t.descricao === "Unidade Gestora")?.grupos ?? 0,
      gruposEmpresa: refConsolidacao.porTipo.find((t) => t.descricao === "Empresa")?.grupos ?? 0,
      gruposSemItem: refConsolidacao.censo.gruposSemItem,
      paresCandidatosNovos: universos.valores.paresNovos,
      processosCandidatosAusentes: universos.valores.processosCandidatosAusentes,
      cnpjsComCandidatoNovo: candidatos.totais.cnpjsComCandidatoNovo,
      cnpjsValidos: totalValidCnpjs,
      cnpjsSemProcessoDireto: totalValidCnpjs - totalCnpjsComProcesso,
      cadastrosSemCnpj: companies.size - totalCompaniesWithCnpj,
      transitosInvertidos: julgamentos.totais.transitosInvertidos,
      processosAnterioresAoEscopo: processosAnteriores,
      datasFuturasExtremas: datasFuturas,
      itensEmMaisDeUmProcesso: referencia.joinProtocolo.itensEmMaisDeUmProcesso,
      classificacoesNaoAvaliaveis: catContagem("NAO_AVALIAVEL"),
      linhasJulgamento: julgamentos.totais.linhasNoGrao,
      coberturaClassificacao
    });
    for (const [i, q] of questoes.entries()) {
      addCommittedRow(sheets.Matriz_Homologacao_Negocial, construirLinhaMatriz(q, i));
    }

    const amostra = montarAmostra(montarUniversosAmostra(entradaDiagnostico, resumosPorCnpj));
    for (const c of amostra.casos) addCommittedRow(sheets.Amostra_Validacao_Candidata, construirLinhaAmostra(c));

    const pendenciasPorDimensao = new Map<string, number>();
    for (const p of pendencias) {
      pendenciasPorDimensao.set(p.dimensao, (pendenciasPorDimensao.get(p.dimensao) ?? 0) + 1);
    }
    const graficos = construirLinhasGrafico(
      construirGraficos({
        cnpjsValidos: totalValidCnpjs,
        cnpjsInvalidos: cnpjs.size - totalValidCnpjs,
        cnpjsComProcesso: totalCnpjsComProcesso,
        cnpjsSemProcesso: totalValidCnpjs - totalCnpjsComProcesso,
        cnpjsUmCadastro: totalValidCnpjs - totalDuplicatedCnpjs,
        cnpjsMultiplosCadastros: totalDuplicatedCnpjs,
        classificacaoReconhecida:
          catContagem("ALERTA_COM_TRANSITO") + catContagem("ALERTA_SEM_TRANSITO") +
          catContagem("FAVORAVEL_COM_TRANSITO") + catContagem("FAVORAVEL_SEM_TRANSITO") + catContagem("AMBIGUO"),
        classificacaoNaoAvaliavel: catContagem("NAO_AVALIAVEL"),
        classificacaoSemClassificacao: catContagem("SEM_CLASSIFICACAO"),
        pendenciasPorDimensao: [...pendenciasPorDimensao].map(([dimensao, quantidade]) => ({ dimensao, quantidade })),
        paresDiretos: universos.valores.paresDiretos,
        paresNoCenario: universos.valores.paresNoCenario,
        gruposPorStatus: refConsolidacao.porStatus,
        gruposPorTipo: refConsolidacao.porTipo
      })
    );
    for (const g of graficos) {
      // A cor semantica vai na propria celula da barra: sem objeto de grafico
      // nativo, e o que torna a leitura imediata.
      const linha = sheets.Graficos_Diagnosticos.addRow(
        Object.fromEntries(Object.entries(g.linha).map(([k, v]) => [k, sanitizeCellValue(v, k)]))
      );
      linha.alignment = { vertical: "top", wrapText: true };
      const celulaBarra = linha.getCell("barra");
      celulaBarra.font = { color: { argb: "FFFFFFFF" }, bold: true };
      celulaBarra.fill = { type: "pattern", pattern: "solid", fgColor: { argb: g.cor } };
      linha.commit();
    }

    const anos = processos.linhas.map((l) => l.anoProcesso).filter((a): a is number => a !== null);
    const intervaloAnos = anos.length ? `${Math.min(...anos)}..${Math.max(...anos)}` : "sem ano mapeado";
    // O pipeline de DADOS termina aqui: dali para frente e ExcelJS e validacao.
    const duracaoPipelineDadosSegundos = Math.round((Date.now() - inicio) / 100) / 10;
    const memoriaMb = Math.round((process.memoryUsage().heapUsed / 1024 / 1024) * 10) / 10;

    const commit = resolverCommit();
    addCommittedRows(
      sheets.LEIA_ME,
      construirLeiaMe({
        commit: commit.hash,
        branch: commit.branch,
        geradoEm: now,
        versaoExportador: VERSAO_EXPORTADOR,
        bancoOrigem: metadata.bancoOrigem,
        modoExecucao: metadata.modoExecucao,
        totalCadastros: totals.totalCadastrosPessoa,
        totalCnpjsDistintos: totals.totalCnpjsDistintos,
        totalLinhasProcessuais: totals.totalLinhasProcessuais,
        totalLinhasJulgamentos: totals.totalLinhasJulgamentos,
        totalLinhasConsolidacao: totals.totalLinhasConsolidacao,
        totalLinhasCandidatos: totals.totalLinhasCandidatos,
        candidatosNovos: totals.totalCandidatosNovos,
        intervaloAnos
      })
    );

    writeSummary(sheets.Resumo, metadata, now, totals, validacaoProcessual, validacaoJulgamentos, validacaoConsolidacao, {
      cadastrosConsultados: codPessoasConsultados.length,
      referencia,
      refConsolidacao,
      medidas,
      unidades: universos.medidas,
      reconciliacao,
      amostra: { casos: amostra.casos.length, estratos: amostra.porEstrato.size, semente: SEMENTE_AMOSTRA },
      diagnostico: {
        evidencias: evidencias.length,
        fontes: resumosPorCnpj.length * 4,
        pendencias: pendencias.length,
        questoes: questoes.length,
        graficos: graficos.length
      },
      intervaloAnos
    });

    addCommittedRows(
      sheets.Metadados_Execucao,
      construirMetadadosExecucao({
        commit: commit.hash,
        branch: commit.branch,
        versaoExportador: VERSAO_EXPORTADOR,
        versaoRegraProcessual: VERSAO_REGRA_PROCESSOS,
        versaoClassificacaoJulgamento: VERSAO_EFETIVA_CLASSIFICACAO,
        versaoRegraConsolidacao: VERSAO_REGRA_CONSOLIDACAO,
        geradoEm: now,
        duracaoPipelineDadosSegundos,
        memoriaMb,
        bancoOrigem: metadata.bancoOrigem,
        modoExecucao: metadata.modoExecucao,
        tabelasConsultadas: metadata.tabelasConsultadas,
        censoProcessual: referencia.processual,
        censoElegivel: referencia.processualElegivel,
        censoJulgamentos: referencia.julgamentos,
        censoJulgamentosElegiveis: referencia.julgamentosElegiveis,
        joinProtocolo: referencia.joinProtocolo,
        exportado: {
          linhasProcessuais: totals.totalLinhasProcessuais,
          duplicadasProcessuais: processos.duplicadasNoGrao,
          processosDistintos: totals.totalProcessosDistintos,
          linhasJulgamentos: totals.totalLinhasJulgamentos,
          duplicadasJulgamentos: julgamentos.duplicadasNoGrao,
          julgamentosDistintos: totals.totalJulgamentosDistintos,
          itensSessaoDistintos: totals.totalItensSessaoDistintos,
          cnpjsComProcesso: totalCnpjsComProcesso,
          cnpjsComJulgamento: totalCnpjsComJulgamento,
          documentosInvalidosComVinculo
        },
        medidas,
        consolidacao: refConsolidacao,
        exportadoConsolidacao: {
          linhasConsolidacao: totals.totalLinhasConsolidacao,
          linhasCandidatos: totals.totalLinhasCandidatos,
          duplicadasConsolidacao: consolidacao.duplicadasNoGrao,
          duplicadasCandidatos: candidatos.duplicadasNoGrao,
          candidatosNovos: totals.totalCandidatosNovos,
          sobreposicoes: totals.totalSobreposicoesDiretas
        },
        verificacoes: [
          ...validacaoProcessual.verificacoes,
          ...validacaoJulgamentos.verificacoes,
          ...validacaoConsolidacao.verificacoes
        ],
        tiposSql: referencia.tiposSql
      })
    );

    addCommittedRows(sheets.Dicionario_Dados, construirDicionarioDados());
    for (const name of INVENTORY_SHEET_NAMES) sheets[name].commit();
    await workbook.commit();

    const validation = await validateGeneratedWorkbook(temporaryWorkbookPath, totals);
    if (fs.existsSync(workbookPath)) fs.unlinkSync(workbookPath);
    fs.renameSync(temporaryWorkbookPath, workbookPath);
    fs.chmodSync(workbookPath, 0o600);
    const duracaoTotalSegundos = Math.round((Date.now() - inicio) / 100) / 10;
    writeSafeMarkdownReport(
      reportPath, workbookPath, metadata, now, totals,
      validacaoProcessual, validacaoJulgamentos, validacaoConsolidacao,
      {
        referencia,
        refConsolidacao,
        medidas,
        unidades: universos.medidas,
        intervaloAnos,
        duracaoTotalSegundos,
        duracaoPipelineDadosSegundos,
        memoriaMb
      }
    );
    fs.chmodSync(reportPath, 0o600);
    validateSafeMarkdownReport(reportPath);

    return {
      workbookPath,
      reportPath,
      totals,
      sheetRowCounts: validation.sheetRowCounts,
      validacaoProcessual,
      validacaoJulgamentos,
      validacaoConsolidacao,
      medidas,
      // O manifesto precisa das unidades para NAO repetir a soma entre universos
      // que a V5 imprimiu ("processos + pares"). Sem isto, o texto do manifesto
      // volta a inventar um numero sem referente no dominio.
      unidades: universos.medidas as readonly MedidaUnidade[],
      duracaoTotalSegundos,
      duracaoPipelineDadosSegundos,
      memoriaMb,
      intervaloAnos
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

function addCommittedRows(sheet: ExcelJS.Worksheet, linhas: ReadonlyArray<Record<string, unknown>>): void {
  for (const linha of linhas) addCommittedRow(sheet, linha);
}

function sanitizeCellValue(value: unknown, key?: string): string | number | boolean | Date | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  // Data permanece TIPADA: o Excel precisa ordenar e filtrar por data. O motivo
  // da ausencia vive na coluna `_status` correspondente, nao no lugar da data.
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  // ASCII SEGURO: o em-dash escrito no codigo chegou ao XLSX da V5 como mojibake.
  // A resposta nao e consertar a leitura: e nao depender de codificacao.
  let text = paraAsciiSeguro(String(value)).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ");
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

/**
 * Campos da tela legada que NAO existem em `comum.pessoa_juridica`.
 *
 * A auditoria independente da V4 apontou nove colunas 100% vazias nas abas de
 * cadastro: sigla, situacao, ug, origem, externo_id e as quatro datas. Elas
 * vinham de campos OPCIONAIS do tipo da fonte que a consulta real nunca
 * preenche, porque as colunas nao existem no esquema consultado.
 *
 * Coluna vazia e ambigua: o leitor nao sabe se o cadastro nao informou ou se o
 * campo nao existe. Aqui a resposta e escrita.
 */
function ouNaoMapeado(valor: unknown): string {
  const texto = valor === null || valor === undefined ? "" : String(valor).trim();
  return texto === "" ? AUSENCIA.NAO_MAPEADO : texto;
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
    sigla: ouNaoMapeado(row.sigla),
    situacao: ouNaoMapeado(row.situacao),
    tipoPessoa: row.tipoDescricao ?? (row.codTipo === null ? null : String(row.codTipo)),
    tipoClassificacao: company.classificacao,
    ug: ouNaoMapeado(row.ug),
    origem: ouNaoMapeado(row.origem),
    externoId: ouNaoMapeado(row.externoId),
    dataCriacao: ouNaoMapeado(toDateText(row.dataCriacao)),
    dataExtincao: ouNaoMapeado(toDateText(row.dataExtincao)),
    dtProcessoMaisVelho: ouNaoMapeado(toDateText(row.dtProcessoMaisVelho)),
    dtProcessoMaisNovo: ouNaoMapeado(toDateText(row.dtProcessoMaisNovo)),
    codPessoaPrincipal: ouNaoMapeado(row.codPessoaPrincipal),
    indicadorPrincipal: yesNo(row.indicadorPessoaPrincipal),
    indicadorSubstituida: yesNo(row.indicadorPessoaSubstituida),
    grupoConsolidacao: ouNaoMapeado(row.grupoConsolidacao),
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
    sigla: ouNaoMapeado(row.sigla),
    situacao: ouNaoMapeado(row.situacao),
    tipoPessoa: row.tipoDescricao ?? (row.codTipo === null ? null : String(row.codTipo)),
    tipoClassificacao: company.classificacao,
    ug: ouNaoMapeado(row.ug),
    origem: ouNaoMapeado(row.origem),
    externoId: ouNaoMapeado(row.externoId),
    possuiDocumentoNaoCnpj: yesNo(company.hasNonCnpjDocument),
    motivoSemCnpj: reason,
    dataCriacao: ouNaoMapeado(toDateText(row.dataCriacao)),
    dataExtincao: ouNaoMapeado(toDateText(row.dataExtincao)),
    dtProcessoMaisVelho: ouNaoMapeado(toDateText(row.dtProcessoMaisVelho)),
    dtProcessoMaisNovo: ouNaoMapeado(toDateText(row.dtProcessoMaisNovo)),
    codPessoaPrincipal: ouNaoMapeado(row.codPessoaPrincipal),
    indicadorPrincipal: yesNo(row.indicadorPessoaPrincipal),
    indicadorSubstituida: yesNo(row.indicadorPessoaSubstituida),
    grupoConsolidacao: ouNaoMapeado(row.grupoConsolidacao),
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

type ContextoResumo = {
  cadastrosConsultados: number;
  referencia: ReferenciaExterna;
  refConsolidacao: ReferenciaConsolidacao;
  medidas: readonly Medida[];
  unidades: readonly MedidaUnidade[];
  reconciliacao: {
    censoBruto: number;
    exclusoesDocumentais: number;
    exclusoesEstruturais: number;
    duplicidades: number;
    linhasExportadas: number;
  };
  amostra: { casos: number; estratos: number; semente: number };
  diagnostico: { evidencias: number; fontes: number; pendencias: number; questoes: number; graficos: number };
  intervaloAnos: string;
};

function writeSummary(
  sheet: ExcelJS.Worksheet,
  metadata: InventorySourceMetadata,
  now: Date,
  totals: InventoryTotals,
  validacaoProcessual: ResultadoValidacaoProcessual,
  validacaoJulgamentos: ResultadoValidacaoJulgamentos,
  validacaoConsolidacao: ResultadoValidacaoConsolidacao,
  ctx: ContextoResumo
): void {
  const todas = [
    ...validacaoProcessual.verificacoes,
    ...validacaoJulgamentos.verificacoes,
    ...validacaoConsolidacao.verificacoes
  ];
  const aprovadas = todas.filter((v) => v.aprovada).length;
  const bloqueios = validacaoProcessual.bloqueios + validacaoJulgamentos.bloqueios + validacaoConsolidacao.bloqueios;
  const atencoes = validacaoProcessual.atencoes + validacaoJulgamentos.atencoes + validacaoConsolidacao.atencoes;
  const ref = ctx.referencia;
  const excluidasProc = ref.processual.vinculosBrutos - ref.processualElegivel.vinculosElegiveis;
  const excluidasJulg = ref.julgamentos.julgamentosBrutos - ref.julgamentosElegiveis.julgamentosElegiveis;

  const rows: Array<[string, unknown]> = [
    ["data_hora_exportacao", now.toISOString()],
    ["ambiente", metadata.ambiente],
    ["modo_execucao", metadata.modoExecucao],
    ["banco_origem", metadata.bancoOrigem],
    ["tabela_origem_principal", metadata.tabelaOrigemPrincipal],
    ["tabelas_consultadas", metadata.tabelasConsultadas.join(", ")],
    ["versao_regra_processual", VERSAO_REGRA_PROCESSOS],
    ["versao_classificacao_julgamento", VERSAO_EFETIVA_CLASSIFICACAO],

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
    ["cadastros_consultados_no_bloco_processual", ctx.cadastrosConsultados],
    ["censo_bruto_vinculos_processuais", ref.processual.vinculosBrutos],
    ["linhas_processuais_excluidas_documento_invalido", excluidasProc],
    ["linhas_processuais_elegiveis", ref.processualElegivel.vinculosElegiveis],
    ["total_linhas_processuais_duplicadas_no_grao", totals.totalLinhasProcessuaisDuplicadasNoGrao],
    ["total_linhas_processuais_no_grao", totals.totalLinhasProcessuais],
    ["total_vinculos_pessoa_processo", totals.totalVinculosPessoaProcesso],
    ["total_processos_distintos", totals.totalProcessosDistintos],
    ["total_cnpjs_com_processo_localizado", totals.totalCnpjsComProcessoLocalizado],
    ["total_cnpjs_sem_processo_localizado", totals.totalCnpjsSemProcessoLocalizado],
    ["total_vinculos_processuais_nao_avaliaveis", totals.totalVinculosProcessuaisNaoAvaliaveis],
    [
      "grao_da_aba_processos",
      "cnpj_normalizado x cod_pessoa x cod_processo x tipo_interessado x qualificacao_interessado x origem_vinculo"
    ],
    [
      "cobertura_do_bloco_processual",
      "Cobertura direta implementada e validada. Relacoes de consolidacao foram usadas somente para construir " +
        "um cenario exploratorio de candidatos, sem homologacao semantica e sem incorporacao aos totais diretos."
    ],

    ["-- BLOCO DE JULGAMENTOS --", "Caminho por PROTOCOLO. NAO existe FK entre processo e julgamento."],
    ["censo_bruto_julgamentos", totals.censoBrutoJulgamentos],
    ["linhas_julgamento_excluidas_documento_invalido", excluidasJulg],
    ["linhas_julgamento_elegiveis", totals.totalLinhasJulgamentosElegiveis],
    ["total_linhas_julgamentos_duplicadas_no_grao", totals.totalLinhasJulgamentosDuplicadasNoGrao],
    ["total_linhas_julgamentos", totals.totalLinhasJulgamentos],
    ["total_julgamentos_distintos", totals.totalJulgamentosDistintos],
    ["total_itens_sessao_distintos", totals.totalItensSessaoDistintos],
    ["total_processos_com_julgamento", totals.totalProcessosComJulgamento],
    ["total_processos_sem_julgamento_localizado", totals.totalProcessosSemJulgamentoLocalizado],
    ["total_cnpjs_com_julgamento", totals.totalCnpjsComJulgamento],
    ["total_cnpjs_sem_julgamento_localizado", totals.totalCnpjsSemJulgamentoLocalizado],
    ["total_julgamentos_com_transito_mapeado", totals.totalJulgamentosComTransito],
    ["total_julgamentos_ambiguos", totals.totalJulgamentosAmbiguos],
    ["total_relacionamentos_ambiguos_por_protocolo", totals.totalRelacionamentosAmbiguos],
    ["total_transitos_invertidos_na_fonte", totals.totalTransitosInvertidos],
    [
      "decisao_sobre_transitos_invertidos",
      "Registros com data de inicio POSTERIOR a de fim sao PRESERVADOS e marcados DADO CONFLITANTE. " +
        "E inconsistencia da FONTE, pendente de correcao institucional: descartar exigiria decidir qual das duas datas esta errada."
    ],
    [
      "grao_da_aba_julgamentos",
      "cnpj_normalizado x cod_pessoa x cod_processo x cod_sessao_item x cod_registro_julgamento"
    ],
    [
      "relacionamento_julgamento",
      `${METODO_RELACIONAMENTO_JULGAMENTO} / ${CONFIANCA_RELACIONAMENTO_JULGAMENTO} - NAO existe FK entre processo e julgamento.`
    ],
    ["protocolos_em_mais_de_um_processo", ref.joinProtocolo.protocolosEmMaisDeUmProcesso],
    ["itens_de_sessao_em_mais_de_um_processo", ref.joinProtocolo.itensEmMaisDeUmProcesso],
    ["processos_com_multiplos_itens_de_sessao", ref.joinProtocolo.processosComMultiplosItens],
    ["itens_de_sessao_sem_processo", ref.joinProtocolo.itensSemProcesso],
    ["itens_de_sessao_sem_julgamento", ref.joinProtocolo.itensSemJulgamento],
    [
      "cobertura_do_bloco_de_julgamentos",
      "PARCIAL. Ausencia de julgamento NAO significa regularidade: pode ser processo nao julgado ou julgamento fora do caminho do protocolo."
    ],

    ["-- BLOCO DE CONSOLIDACAO (EVIDENCIA, NAO IDENTIDADE) --", "Grupos declarados no eTCM."],
    ["total_grupos_consolidacao", totals.totalGruposConsolidacao],
    ["total_itens_consolidacao", totals.totalItensConsolidacao],
    ["total_pessoas_principais", totals.totalPessoasPrincipais],
    ["total_pessoas_relacionadas", totals.totalPessoasRelacionadas],
    ["total_grupos_sem_principal", totals.totalGruposSemPrincipal],
    ["total_grupos_com_multiplas_principais", totals.totalGruposComMultiplasPrincipais],
    ["total_grupos_sem_item", totals.totalGruposSemItem],
    ["total_pessoas_em_multiplos_grupos", totals.totalPessoasEmMultiplosGrupos],
    ["total_relacoes_autorreferentes", totals.totalRelacoesAutorreferentes],
    ["total_linhas_consolidacao_exportadas", totals.totalLinhasConsolidacao],
    ["total_cnpjs_com_grupo_de_consolidacao", totals.totalCnpjsComGrupo],
    [
      "grao_da_aba_consolidacoes",
      "cnpj x cod_pessoa x cod_grupo x papel_no_grupo x cod_pessoa_principal x cod_pessoa_relacionada"
    ],
    [
      "grupos_por_status",
      ctx.refConsolidacao.porStatus.map((s) => `${s.descricao}=${s.grupos}`).join(" | ")
    ],
    [
      "grupos_por_tipo",
      ctx.refConsolidacao.porTipo.map((t) => `${t.descricao}=${t.grupos}`).join(" | ")
    ],
    [
      "semantica_do_status",
      "SEMANTICA_STATUS_PENDENTE_HOMOLOGACAO. O significado operacional e juridico de cada status NAO foi inferido pelo nome."
    ],

    ["-- CANDIDATOS EXPERIMENTAIS (NAO SOMAR AOS DIRETOS) --", "Processos alcancados por consolidacao."],
    ["total_linhas_candidatos_exportadas", totals.totalLinhasCandidatos],
    ["total_processos_candidatos_distintos", totals.totalProcessosCandidatosDistintos],
    ["total_pares_cnpj_processo_candidatos", totals.totalParesCandidatos],
    ["total_candidatos_novos", totals.totalCandidatosNovos],
    ["total_sobreposicoes_com_bloco_direto", totals.totalSobreposicoesDiretas],
    ["total_cnpjs_com_candidato", totals.totalCnpjsComCandidato],
    ["total_cnpjs_com_candidato_novo", totals.totalCnpjsComCandidatoNovo],
    ["total_cnpjs_sem_vinculo_direto_com_candidato", totals.totalCnpjsSemDiretoComCandidato],
    [
      "grao_da_aba_candidatos",
      "cnpj x cod_pessoa_origem x cod_grupo x cod_pessoa_relacionada x cod_processo x tipo_interessado x qualificacao_interessado x caminho_consolidacao"
    ],
    [
      "cobertura_direta_confirmada",
      `${totals.totalProcessosDistintos} processos distintos por vinculo DIRETO. E a UNICA cobertura valida.`
    ],
    // A V5 escrevia aqui "diretos + pares novos": processos somados com pares,
    // numero sem referente. O campo passa a apontar para o bloco de unidades,
    // onde cada universo tem valor, unidade e universo proprios.
    [
      NOME_CENARIO,
      "HIPOTESE nao homologada. Os valores estao no bloco UNIDADES DO CENARIO EXPLORATORIO, " +
        "medidos por universo SEPARADO (processo, par, linha). Somar entre universos produz numero sem referente. " +
        "NAO substitui a cobertura direta e NAO sustenta certidao."
    ],
    [
      "impacto_experimental_de_cobertura",
      `${totals.totalCnpjsComCandidatoNovo} de ${totals.totalCnpjsValidos} CNPJs validos teriam cobertura ampliada ` +
        `(${totals.totalCnpjsSemDiretoComCandidato} deles nao tem nenhum vinculo direto). ` +
        "Depende de homologacao institucional dos grupos."
    ],
    [
      "restricao_dos_candidatos",
      "Candidato NUNCA entra em quantidade_processos_distintos nem em quantidade_vinculos_pessoa_processo (CONS-12). " +
        "Nenhuma fusao de cadastro foi realizada (CONS-13)."
    ],

    ["-- UNIDADES DO CENARIO EXPLORATORIO --", "Universos SEPARADOS. NUNCA somar medidas de universos diferentes."],
    ...ctx.unidades.map(
      (m) => [m.nome, `${m.valor} ${m.unidade} | universo: ${m.universo} | ${m.observacao}`] as [string, unknown]
    ),
    [
      "reconciliacao_dos_candidatos",
      `${ctx.reconciliacao.censoBruto} bruto = ${ctx.reconciliacao.exclusoesDocumentais} documentais + ` +
        `${ctx.reconciliacao.exclusoesEstruturais} estruturais + ${ctx.reconciliacao.duplicidades} duplicidades + ` +
        `${ctx.reconciliacao.linhasExportadas} exportadas (CONS-15, bloqueante)`
    ],

    ["-- MEDIDAS NOMEADAS (TEMPORALIDADE E CLASSIFICACAO) --", "Cada medida com unidade e universo proprios."],
    ...ctx.medidas.map(
      (m) => [m.nome, `${m.valor} ${m.unidade} · universo: ${m.universo} · ${m.categoria} · ${m.observacao}`] as [string, unknown]
    ),
    ["intervalo_temporal_observado", ctx.intervaloAnos],
    ["intervalo_temporal_declarado", `${ANO_INICIO_DECLARADO}..${new Date().getFullYear()}`],

    ["-- DIAGNOSTICO E VALIDACAO NEGOCIAL --", "Abas voltadas a revisao humana."],
    ["total_evidencias_criticas", ctx.diagnostico.evidencias],
    ["total_linhas_fontes_por_cnpj", ctx.diagnostico.fontes],
    ["total_pendencias_qualidade", ctx.diagnostico.pendencias],
    ["total_questoes_de_homologacao", ctx.diagnostico.questoes],
    ["total_series_de_grafico", ctx.diagnostico.graficos],
    ["amostra_de_validacao", `${ctx.amostra.casos} caso(s) em ${ctx.amostra.estratos} estrato(s); semente fixa ${ctx.amostra.semente} (reproduzivel)`],
    [
      "decisoes_preenchidas_automaticamente",
      "NENHUMA. As colunas de decisao da matriz de homologacao e da amostra saem vazias de proposito."
    ],

    ["-- CHECAGENS --", "Validacao interna + reconciliacao contra censo medido nesta execucao."],
    ["checagens_aprovadas", `${aprovadas}/${todas.length}`],
    ["checagens_bloqueantes_reprovadas", bloqueios],
    ["checagens_de_atencao_reprovadas", atencoes],
    [
      "auditoria_independente",
      "OBRIGATORIA: `npm run inventario:auditar:v6 -- --arquivo <xlsx>`. Le o XLSX e consulta o censo sem importar nenhum modulo do exportador."
    ],

    // Escopo vem do modulo unico. Era escrito tres vezes - Resumo, manifesto e
    // relatorio - e as copias divergiram: o relatorio da V6 seguia declarando
    // como pendentes quatro abas que estavam dentro do proprio arquivo.
    ["-- ESCOPO DESTA VERSAO --", "Lista unica, renderizada igual nos cinco artefatos do pacote."],
    ["escopo_entregue", ESCOPO_ENTREGUE.join("; ")],
    ["escopo_pendente", ESCOPO_PENDENTE.join("; ")],
    [
      "campos_nao_mapeados_no_esquema",
      "Endereco, municipio, UF, CEP, e-mail e telefone: NAO MAPEADOS NO ESQUEMA consultado (comum.pessoa_juridica nao possui essas colunas)."
    ],

    ["-- LEITURA OBRIGATORIA --", "Limites que mudam a interpretacao dos numeros acima."],
    [
      "regra_de_leitura_ausencia",
      "Ausencia de vinculo NAO prova inexistencia de processo. Ausencia de julgamento NAO significa regularidade. " +
        "Multiplos CNPJs NAO provam duplicidade. Igualdade de nome NAO estabelece identidade."
    ],
    [
      "classificacao_textual",
      "As categorias de julgamento sao rotulos de TRIAGEM sobre texto livre, com confianca BAIXA/MEDIA e semantica PENDENTE DE HOMOLOGACAO. Nunca sao decisao juridica."
    ],
    [
      "identificadores_opacos",
      "cod_processo e varchar(20); cod_protocolo, cod_sessao_item e cod_registro_julgamento sao tratados como texto opaco. Converter para numero destroi a cardinalidade."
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

/** Cabecalhos que compoem o grao da aba processual, na ordem do `chaveDoGrao`. */
const GRAO_PROCESSOS_HEADERS = [
  "cnpj_normalizado",
  "cod_pessoa",
  "cod_processo",
  "tipo_interessado",
  "qualificacao_interessado",
  "origem_vinculo"
] as const;

/** Cabecalhos do grao da aba de julgamentos. */
const GRAO_JULGAMENTOS_HEADERS = [
  "cnpj_normalizado",
  "cod_pessoa",
  "cod_processo",
  "cod_sessao_item",
  "cod_registro_julgamento"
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
  const grainKeysJulgamentos = new Set<string>();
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
      const suspeitos = verificarTextoDasAbas(sheetName, values);
      if (suspeitos.length > 0) {
        throw new InventoryRuleError(`Validacao falhou: caractere suspeito no XLSX. ${suspeitos.join("; ")}`);
      }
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
      if (sheetName === "Processos_Por_CNPJ" || sheetName === "Julgamentos_Por_CNPJ") {
        // Unicidade do GRAO conferida no artefato final, nao apenas em memoria.
        const cabecalhosDoGrao =
          sheetName === "Processos_Por_CNPJ" ? GRAO_PROCESSOS_HEADERS : GRAO_JULGAMENTOS_HEADERS;
        const chave = cabecalhosDoGrao
          .map((header) => {
            const index = headers.indexOf(header);
            return index >= 0 ? values[index] : "";
          })
          .join("|");
        if (chave.replaceAll("|", "") === "") {
          throw new InventoryRuleError(`Validacao falhou: linha de ${sheetName} sem nenhum componente do grao.`);
        }
        const destino = sheetName === "Processos_Por_CNPJ" ? grainKeys : grainKeysJulgamentos;
        if (destino.has(chave)) {
          throw new InventoryRuleError(`Validacao falhou: aba ${sheetName} possui linha repetida no grao declarado.`);
        }
        destino.add(chave);

        // Identificador destruido por conversao nao pode chegar ao artefato.
        for (const coluna of ["cod_processo", "cod_sessao_item", "cod_registro_julgamento"]) {
          const index = headers.indexOf(coluna);
          if (index < 0) continue;
          if (!identificadorIntegro(values[index])) {
            throw new InventoryRuleError(
              `Validacao falhou: identificador invalido na aba ${sheetName}, coluna ${coluna}.`
            );
          }
        }
      }
      if (sheetName === "Resumo") {
        const index = headers.indexOf("campo");
        if (index >= 0) summaryFields.add(values[index]);
        // Le de volta o VALOR e recusa a soma entre universos. A V5 imprimiu
        // "processos + pares"; a V6 quase repetiu, porque a checagem externa
        // exigia os numeros adjacentes e o texto tinha palavras no meio. Aqui a
        // recusa nao depende de redacao: e o par de numeros que nao pode
        // aparecer somado, com ou sem texto entre eles.
        const iValor = headers.indexOf("valor");
        const campo = index >= 0 ? values[index] : "";
        // `reconciliacao_dos_candidatos` fica de fora: ela e uma igualdade DENTRO
        // do universo de linhas (bruto = exclusoes + duplicidades + exportadas),
        // exatamente a soma que CONS-15 exige. E com fonte sintetica zerada os
        // dois totais valem 0 e o padrao casaria com qualquer "0 + 0".
        const aplicavel =
          iValor >= 0 &&
          campo !== "reconciliacao_dos_candidatos" &&
          totals.totalProcessosDistintos > 0 &&
          totals.totalCandidatosNovos > 0 &&
          totals.totalProcessosDistintos !== totals.totalCandidatosNovos;
        if (aplicavel) {
          const valor = values[iValor] ?? "";
          // Sem DIGITO entre os operandos: as igualdades legitimas dentro de um
          // universo ("56827 diretos + 5026 ausentes = 61853") nao sao a soma
          // proibida, e CONS-18 exige que elas existam.
          const proibido = new RegExp(
            `\\b${totals.totalProcessosDistintos}\\b[^\\n+0-9]{0,40}\\+[^\\n+0-9]{0,40}\\b${totals.totalCandidatosNovos}\\b`
          );
          if (proibido.test(valor)) {
            throw new InventoryRuleError(
              `Validacao falhou: o Resumo soma universos diferentes no campo ${campo || "(sem nome)"} ` +
                `(${totals.totalProcessosDistintos} processos + ${totals.totalCandidatosNovos} pares). ` +
                "Processos e pares nao se somam: o resultado nao tem referente no dominio."
            );
          }
        }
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
    "cobertura_do_bloco_processual",
    "censo_bruto_julgamentos",
    "total_linhas_julgamentos",
    "total_julgamentos_distintos",
    "total_itens_sessao_distintos",
    "total_cnpjs_com_julgamento",
    "grao_da_aba_julgamentos",
    "relacionamento_julgamento",
    "intervalo_temporal_observado",
    "total_grupos_consolidacao",
    "total_linhas_consolidacao_exportadas",
    "total_candidatos_novos",
    "total_sobreposicoes_com_bloco_direto",
    "cobertura_direta_confirmada",
    NOME_CENARIO,
    "impacto_experimental_de_cobertura",
    "classificacoes_textuais_ambiguas",
    "ambiguidades_relacionamento_protocolo",
    "datas_transito_invertidas",
    "registros_fonte_anteriores_1986"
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
  // A aba de julgamentos e o entregavel desta versao: sem ela completa, nao ha V4.
  if ((sheetRowCounts.Julgamentos_Por_CNPJ ?? 0) !== totals.totalLinhasJulgamentos) {
    throw new InventoryRuleError(
      `Validacao falhou: aba Julgamentos_Por_CNPJ com ${sheetRowCounts.Julgamentos_Por_CNPJ ?? 0} linha(s) ` +
        `e o Resumo declara ${totals.totalLinhasJulgamentos}.`
    );
  }
  if (grainKeysJulgamentos.size !== totals.totalLinhasJulgamentos) {
    throw new InventoryRuleError("Validacao falhou: aba Julgamentos_Por_CNPJ com chave de grao repetida no arquivo final.");
  }
  // As duas abas de consolidacao sao o entregavel desta versao: sem elas
  // completas, nao ha V5 (invariante 14).
  if ((sheetRowCounts.Consolidacoes_Por_CNPJ ?? 0) !== totals.totalLinhasConsolidacao) {
    throw new InventoryRuleError(
      `Validacao falhou: aba Consolidacoes_Por_CNPJ com ${sheetRowCounts.Consolidacoes_Por_CNPJ ?? 0} linha(s) ` +
        `e o Resumo declara ${totals.totalLinhasConsolidacao}.`
    );
  }
  if ((sheetRowCounts.Candidatos_Via_Consolidacao ?? 0) !== totals.totalLinhasCandidatos) {
    throw new InventoryRuleError(
      `Validacao falhou: aba Candidatos_Via_Consolidacao com ` +
        `${sheetRowCounts.Candidatos_Via_Consolidacao ?? 0} linha(s) e o Resumo declara ${totals.totalLinhasCandidatos}.`
    );
  }
  if (totals.totalGruposConsolidacao > 0 && (sheetRowCounts.Consolidacoes_Por_CNPJ ?? 0) === 0) {
    throw new InventoryRuleError(
      `Validacao falhou: existem ${totals.totalGruposConsolidacao} grupos na fonte e a aba de consolidacao saiu vazia.`
    );
  }
  if ((sheetRowCounts.LEIA_ME ?? 0) === 0) {
    throw new InventoryRuleError("Validacao falhou: aba LEIA_ME vazia.");
  }
  if ((sheetRowCounts.Metadados_Execucao ?? 0) === 0) {
    throw new InventoryRuleError("Validacao falhou: aba Metadados_Execucao vazia.");
  }
  // As abas de diagnostico sao o entregavel desta versao. As que derivam de
  // catalogo interno (pendencias, matriz, graficos) nunca podem sair vazias; as
  // que derivam da fonte so sao exigidas quando a fonte tem o que mostrar —
  // exigir grupo onde nao ha grupo transformaria a guarda em falso positivo.
  for (const aba of [
    "Evidencias_Criticas", "Fontes_Por_CNPJ", "Pendencias_Qualidade",
    "Matriz_Homologacao_Negocial", "Graficos_Diagnosticos"
  ] as const) {
    if ((sheetRowCounts[aba] ?? 0) === 0) {
      throw new InventoryRuleError(`Validacao falhou: aba ${aba} vazia.`);
    }
  }
  if (totals.totalGruposConsolidacao > 0 && (sheetRowCounts.Grupos_Consolidacao ?? 0) === 0) {
    throw new InventoryRuleError(
      `Validacao falhou: a fonte tem ${totals.totalGruposConsolidacao} grupo(s) e a aba Grupos_Consolidacao saiu vazia.`
    );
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

type ContextoRelatorio = {
  referencia: ReferenciaExterna;
  refConsolidacao: ReferenciaConsolidacao;
  medidas: readonly Medida[];
  /**
   * Unidades do cenario exploratorio. O relatorio LE daqui em vez de repetir os
   * totais: foi ao montar o proprio texto que o relatorio manteve a soma entre
   * universos depois de ela ja ter sido removida do Resumo e do manifesto.
   */
  unidades: readonly MedidaUnidade[];
  intervaloAnos: string;
  duracaoTotalSegundos: number;
  duracaoPipelineDadosSegundos: number;
  memoriaMb: number;
};

function writeSafeMarkdownReport(
  reportPath: string,
  workbookPath: string,
  metadata: InventorySourceMetadata,
  now: Date,
  totals: InventoryTotals,
  validacaoProcessual: ResultadoValidacaoProcessual,
  validacaoJulgamentos: ResultadoValidacaoJulgamentos,
  validacaoConsolidacao: ResultadoValidacaoConsolidacao,
  ctx: ContextoRelatorio
): void {
  const tabela = (vs: ReadonlyArray<{ id: string; aprovada: boolean; severidade: string; descricao: string; detalhe: string }>) =>
    vs
      .map((v) => `| ${v.id} | ${v.aprovada ? "APROVADA" : "REPROVADA"} | ${v.severidade} | ${v.descricao} | ${v.detalhe} |`)
      .join("\n");

  /**
   * Le uma unidade pelo nome. Falha ALTO se o nome nao existir: um indicador
   * silenciosamente vazio no relatorio e pior que a exportacao recusada, porque
   * quem le nao distingue "medida ausente" de "medida igual a zero".
   */
  const u = (nome: string): number => {
    const m = ctx.unidades.find((x) => x.nome === nome);
    if (!m) throw new InventoryRuleError(`Relatorio: unidade '${nome}' nao existe nas medidas desta execucao.`);
    return m.valor;
  };

  const ref = ctx.referencia;
  const excluidasProc = ref.processual.vinculosBrutos - ref.processualElegivel.vinculosElegiveis;
  const excluidasJulg = ref.julgamentos.julgamentosBrutos - ref.julgamentosElegiveis.julgamentosElegiveis;

  const report = `# Exportacao restrita - inventario de CNPJs, processos e julgamentos

- Data/hora: ${now.toISOString()}
- Planilha gerada: \`${workbookPath}\`
- Banco de origem: ${metadata.bancoOrigem}
- Modo: ${metadata.modoExecucao}
- Tabelas consultadas: ${metadata.tabelasConsultadas.join(", ")}
- Versao da regra processual: ${VERSAO_REGRA_PROCESSOS}
- Versao da classificacao de julgamento: ${VERSAO_EFETIVA_CLASSIFICACAO}
- Versao do exportador: ${VERSAO_EXPORTADOR}
- Versao da regra de consolidacao: ${VERSAO_REGRA_CONSOLIDACAO}
- Duracao TOTAL: ${ctx.duracaoTotalSegundos}s (pipeline de dados: ${ctx.duracaoPipelineDadosSegundos}s; o restante e gravacao e validacao do XLSX)
- Memoria (heap): ${ctx.memoriaMb} MB

## Bloco cadastral

- Registros lidos: ${totals.totalRegistrosLidos}
- Cadastros (cod_pessoa) distintos: ${totals.totalCadastrosPessoa}
- Cadastros com CNPJ valido: ${totals.totalCadastrosComCnpjValido}
- Cadastros sem CNPJ valido: ${totals.totalCadastrosSemCnpjValido}
- CNPJs distintos: ${totals.totalCnpjsDistintos} (validos: ${totals.totalCnpjsValidos})
- Documentos invalidos distintos: ${totals.totalCnpjsInvalidos}
- CNPJs em multiplos cadastros: ${totals.totalCnpjsComMultiplosCadastros}
- Nomes normalizados com multiplos CNPJs: ${totals.totalNomesComMultiplosCnpjs}

## Reconciliacao — bloco processual

Os numeros abaixo sao medidos em CADA execucao, por caminho de consulta diferente
do que monta as linhas. Nenhum valor e fixado em codigo.

\`\`\`
censo bruto                      ${ref.processual.vinculosBrutos}
- documentos com DV invalido     ${excluidasProc}
= elegiveis                      ${ref.processualElegivel.vinculosElegiveis}
- duplicidades exatas no grao    ${totals.totalLinhasProcessuaisDuplicadasNoGrao}
= linhas exportadas              ${totals.totalLinhasProcessuais}
\`\`\`

- Processos distintos: ${totals.totalProcessosDistintos}
- CNPJs com processo localizado: ${totals.totalCnpjsComProcessoLocalizado}
- CNPJs sem processo localizado: ${totals.totalCnpjsSemProcessoLocalizado}
- Vinculos nao avaliaveis: ${totals.totalVinculosProcessuaisNaoAvaliaveis}

Grao: \`cnpj x cod_pessoa x cod_processo x tipo_interessado x qualificacao_interessado x origem_vinculo\`.

## Reconciliacao — bloco de julgamentos

\`\`\`
censo bruto                      ${totals.censoBrutoJulgamentos}
- documentos com DV invalido     ${excluidasJulg}
= elegiveis                      ${totals.totalLinhasJulgamentosElegiveis}
- duplicidades exatas no grao    ${totals.totalLinhasJulgamentosDuplicadasNoGrao}
= linhas exportadas              ${totals.totalLinhasJulgamentos}
\`\`\`

- Julgamentos distintos: ${totals.totalJulgamentosDistintos}
- Itens de sessao distintos: ${totals.totalItensSessaoDistintos}
- Processos com julgamento: ${totals.totalProcessosComJulgamento}
- Processos sem julgamento localizado: ${totals.totalProcessosSemJulgamentoLocalizado}
- CNPJs com julgamento: ${totals.totalCnpjsComJulgamento}
- CNPJs sem julgamento localizado: ${totals.totalCnpjsSemJulgamentoLocalizado}
- Registros com transito mapeado: ${totals.totalJulgamentosComTransito}
- Registros de leitura ambigua: ${totals.totalJulgamentosAmbiguos}
- Atribuicoes conflitantes por protocolo: ${totals.totalRelacionamentosAmbiguos}
- Datas de transito invertidas NA FONTE: ${totals.totalTransitosInvertidos} (registros PRESERVADOS, marcados DADO CONFLITANTE)

Grao: \`cnpj x cod_pessoa x cod_processo x cod_sessao_item x cod_registro_julgamento\`.

### Inventario do join por protocolo

Nao existe FK entre processo e julgamento. O caminho e o protocolo, e o risco
disso e medido a cada execucao:

| medida | valor |
| --- | --- |
| processos com protocolo nulo | ${ref.joinProtocolo.processosComProtocoloNulo} |
| protocolos em mais de um processo | ${ref.joinProtocolo.protocolosEmMaisDeUmProcesso} |
| itens de sessao em mais de um processo (ambiguidade real) | ${ref.joinProtocolo.itensEmMaisDeUmProcesso} |
| processos com multiplos itens de sessao | ${ref.joinProtocolo.processosComMultiplosItens} |
| itens de sessao sem processo | ${ref.joinProtocolo.itensSemProcesso} |
| julgamentos sem item de sessao | ${ref.joinProtocolo.julgamentosSemItemSessao} |
| itens de sessao sem julgamento | ${ref.joinProtocolo.itensSemJulgamento} |

Classificacao: \`${METODO_RELACIONAMENTO_JULGAMENTO}\` /
\`${CONFIANCA_RELACIONAMENTO_JULGAMENTO}\`. Nunca \`FK_CONFIRMADA\`.

## Intervalo temporal e outliers

- Intervalo observado: ${ctx.intervaloAnos}
- Intervalo declarado: ${ANO_INICIO_DECLARADO}..${new Date().getFullYear()}
- Divergencias (anos anteriores ao inicio declarado): ${totals.totalOutliersTemporais}
- Decisao: **PENDENTE de validacao metodologica**. Os registros foram PRESERVADOS e
  marcados \`OUTLIER_TEMPORAL\`. Nao se assume erro de digitacao: pode ser acervo
  migrado legitimo.

## Consolidacao de pessoas — evidencia, nao identidade

Os grupos de consolidacao do eTCM declaram que certos cadastros se referem a
mesma entidade. **Declaracao nao e prova**, e tres medidas desta execucao mostram
por que:

| medida | valor |
| --- | --- |
| grupos | ${totals.totalGruposConsolidacao} |
| itens | ${totals.totalItensConsolidacao} |
| pessoas principais distintas | ${totals.totalPessoasPrincipais} |
| pessoas relacionadas distintas | ${totals.totalPessoasRelacionadas} |
| grupos sem principal | ${totals.totalGruposSemPrincipal} |
| grupos com multiplas principais | ${totals.totalGruposComMultiplasPrincipais} |
| grupos sem item | ${totals.totalGruposSemItem} |
| pessoas em multiplos grupos | ${totals.totalPessoasEmMultiplosGrupos} |
| relacoes autorreferentes | ${totals.totalRelacoesAutorreferentes} |
| linhas exportadas | ${totals.totalLinhasConsolidacao} |
| CNPJs alcancados | ${totals.totalCnpjsComGrupo} |

Distribuicao por status: ${ctx.refConsolidacao.porStatus.map((s) => `${s.descricao}=${s.grupos}`).join(" · ")}
Distribuicao por tipo: ${ctx.refConsolidacao.porTipo.map((t) => `${t.descricao}=${t.grupos}`).join(" · ")}

O significado de cada status **nao foi inferido pelo nome**:
\`SEMANTICA_STATUS_PENDENTE_HOMOLOGACAO\`. A pessoa marcada como principal **nao
e entidade canonica oficial** — e a marcacao de quem montou o grupo.

## Processos candidatos via consolidacao — EXPERIMENTAL

| medida | valor |
| --- | --- |
| linhas exportadas | ${totals.totalLinhasCandidatos} |
| processos candidatos distintos | ${totals.totalProcessosCandidatosDistintos} |
| pares (CNPJ, processo) candidatos | ${totals.totalParesCandidatos} |
| **candidatos novos** | ${totals.totalCandidatosNovos} |
| sobreposicoes com o bloco direto | ${totals.totalSobreposicoesDiretas} |
| CNPJs com candidato | ${totals.totalCnpjsComCandidato} |
| CNPJs com candidato NOVO | ${totals.totalCnpjsComCandidatoNovo} |
| CNPJs sem vinculo direto, com candidato | ${totals.totalCnpjsSemDiretoComCandidato} |

Grao: \`cnpj x cod_pessoa_origem x cod_grupo x cod_pessoa_relacionada x cod_processo x tipo_interessado x qualificacao_interessado x caminho_consolidacao\`.

### Cenario exploratorio de relacoes nao homologadas

Os numeros abaixo vem das medidas de unidade produzidas nesta execucao; nenhum
deles esta fixado neste texto.

**Universo de processos** (unidade: \`cod_processo\` distinto)

| medida | valor |
| --- | --- |
| processos diretos distintos | ${u("processos_diretos_distintos")} |
| processos candidatos ainda ausentes do universo direto | ${u("processos_candidatos_ausentes_do_universo_direto")} |
| processos distintos no cenario exploratorio | ${u("processos_distintos_no_cenario_exploratorio")} |
| incremento exploratorio | ${u("incremento_percentual_processos_exploratorio")}% |

**Universo de pares CNPJ-processo** (unidade: par \`(cnpj_normalizado, cod_processo)\`)

| medida | valor |
| --- | --- |
| pares diretos | ${u("pares_diretos_cnpj_processo")} |
| pares candidatos novos | ${u("pares_candidatos_novos")} |
| pares no cenario exploratorio | ${u("pares_cnpj_processo_no_cenario_exploratorio")} |
| incremento exploratorio | ${u("incremento_percentual_pares_exploratorio")}% |

Os universos sao **independentes e nunca devem ser somados entre si**: um
processo com dois CNPJs conta duas vezes no universo de pares e uma vez no
universo de processos, e a soma das duas medidas nao tem referente no dominio.
O agregado dentro de cada universo e UNIAO, nao soma.

O cenario **nao e homologado e nao sustenta emissao de certidao**. Alcance:
${totals.totalCnpjsComCandidatoNovo} de ${totals.totalCnpjsValidos} CNPJs validos;
${totals.totalCnpjsSemDiretoComCandidato} deles sem nenhum vinculo direto.

Nenhum candidato foi incorporado aos totais diretos (CONS-12) e nenhuma pessoa
foi fundida (CONS-13).

## Medidas nomeadas — temporalidade e classificacao

Cada medida com unidade e universo proprios. A V4 tinha um indicador
\`registros_ambiguos\` que media classificacao textual e sugeria ambiguidade de
relacionamento — duas incertezas diferentes sob o mesmo nome.

| medida | valor | unidade | universo |
| --- | --- | --- | --- |
${ctx.medidas.map((m) => `| ${m.nome} | ${m.valor} | ${m.unidade} | ${m.universo} |`).join("\n")}

## Checagens — bloco processual

| id | resultado | severidade | descricao | detalhe |
| --- | --- | --- | --- | --- |
${tabela(validacaoProcessual.verificacoes)}

## Checagens — bloco de julgamentos

| id | resultado | severidade | descricao | detalhe |
| --- | --- | --- | --- | --- |
${tabela(validacaoJulgamentos.verificacoes)}

## Checagens — consolidacao e candidatos

| id | resultado | severidade | descricao | detalhe |
| --- | --- | --- | --- | --- |
${tabela(validacaoConsolidacao.verificacoes)}

## Validacao independente

As checagens acima comparam agregado contra detalhe — ambos produzidos pelo mesmo
pipeline. Isso ja se mostrou insuficiente: quando \`cod_processo\` foi convertido
para numero, agregado e detalhe ficaram igualmente errados e todas as checagens
aprovaram. Por isso:

1. os censos \`COUNT_BIG\` sao medidos por caminho de consulta diferente e as
   equacoes de reconciliacao sao BLOQUEANTES;
2. existe um auditor externo que le o XLSX e consulta a base sem importar nenhum
   modulo do exportador:

\`\`\`
npm run inventario:auditar:v6 -- --arquivo "<caminho do xlsx>"
\`\`\`

## Escopo desta versao

${ESCOPO_ENTREGUE_MD}

${ESCOPO_PENDENTE_MD}

## Limites de interpretacao

- Ausencia de vinculo NAO prova inexistencia de processo.
- Ausencia de julgamento NAO significa regularidade.
- A classificacao textual e rotulo de TRIAGEM sobre texto livre, com semantica pendente de homologacao; nunca e decisao juridica.
- Multiplos CNPJs NAO provam duplicidade; igualdade de nome NAO estabelece identidade.
- \`cod_pessoa\` e um CADASTRO, nunca uma empresa distinta.
- Identificadores sao opacos: \`cod_processo\` e \`varchar(20)\`; protocolo, item de sessao e registro de julgamento sao tratados como texto.

## Avisos LGPD e seguranca

- O CNPJ completo e o nome empresarial completo aparecem somente na planilha Excel restrita.
- Este relatorio Markdown nao contem CNPJ completo.
- CPF nao foi selecionado, exibido, registrado ou exportado.
- Nenhuma escrita ocorreu no banco de origem; todas as consultas foram SELECT somente leitura.
- A planilha fica fora da arvore versionada e deve circular apenas no fluxo interno autorizado de saneamento.
`;
  // ASCII SEGURO tambem no Markdown: o artefato circula por e-mail, chat e
  // editores com codificacao propria. Perder o travessao e barato; entregar
  // texto ilegivel, nao.
  fs.writeFileSync(reportPath, paraAsciiSeguro(report), "utf8");
}

function validateSafeMarkdownReport(reportPath: string): void {
  const content = fs.readFileSync(reportPath, "utf8");
  if (CNPJ_CLEAR_PATTERN.test(content) || CPF_PATTERN.test(content)) {
    fs.unlinkSync(reportPath);
    throw new InventoryRuleError("Relatorio Markdown removido: padrao de CNPJ completo ou CPF detectado.");
  }
  // CHECAGEM DE CARACTERES SUSPEITOS (Fase 1). O em-dash escrito no codigo saiu
  // como mojibake no XLSX da V5; o artefato so e util se chegar legivel.
  const achados = verificarArtefatos([{ origem: "RELATORIO.md", conteudo: content }]);
  if (achados.length > 0) {
    fs.unlinkSync(reportPath);
    throw new InventoryRuleError(
      `Relatorio Markdown removido: caractere suspeito detectado. ` +
        achados.map((a) => `${a.padrao} (${a.ocorrencias}x, amostra: ${a.amostra})`).join("; ")
    );
  }
}

/**
 * Varredura de mojibake nas celulas do XLSX ja gravado.
 *
 * Roda sobre o arquivo FINAL, e nao sobre as strings em memoria: o defeito da V5
 * so aparecia depois da serializacao.
 */
function verificarTextoDasAbas(
  aba: string,
  valores: readonly string[]
): string[] {
  const relevantes = new Set(["LEIA_ME", "Resumo", "Dicionario_Dados", "Metadados_Execucao"]);
  if (!relevantes.has(aba)) return [];
  const achados = verificarArtefatos(valores.map((v, i) => ({ origem: `${aba}[${i}]`, conteudo: v })));
  return achados.map((a) => `${aba}: ${a.padrao} (amostra: ${a.amostra})`);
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
