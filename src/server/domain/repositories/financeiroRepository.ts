import sql from "mssql";
import { env, shouldUseDemoMode } from "../../config/env";
import { executeReadOnlyQuery } from "../../db/sqlServer";
import { logger } from "../../utils/logger";

/**
 * Fontes financeiras COMPLEMENTARES do MVP: SIS.Divida, SIS.DividaPagamento,
 * SIS.Certidao e etce.multa(s).
 *
 * HIPOTESE TECNICA (docs/diagnostico-repositorio.md, riscos remanescentes):
 * essas tabelas foram OBSERVADAS na base replicada, mas o esquema (colunas,
 * chaves de vinculo, semantica de situacao/valor) NAO foi homologado com NTI.
 * Por isso esta camada e ADAPTAVEL:
 *  1. descobre em runtime, via INFORMATION_SCHEMA.COLUMNS, quais tabelas e
 *     colunas realmente existem (somente leitura, resultado cacheado);
 *  2. monta a consulta apenas com identificadores VERIFICADOS na descoberta
 *     (nunca nomes chutados nem entrada de usuario);
 *  3. degrada graciosamente: tabela inexistente, coluna de vinculo ausente ou
 *     erro de consulta viram um status estruturado, nunca quebram a triagem.
 *
 * REGRA DE NEGOCIO PENDENTE DE VALIDACAO: a presenca de registro nessas fontes
 * gera apenas evidencia de REVISAO (possivel pendencia financeira). Nunca
 * bloqueia nem libera automaticamente, ate a CP homologar a semantica.
 */

export const FINANCEIRO_VERSION = "2026.07.02-fin-1";

export type FinanceiroPapel = "pendencia" | "informativa";

export type FonteFinanceiraCandidata = {
  fonte: string;
  schema: string;
  tabela: string;
  papel: FinanceiroPapel;
  descricao: string;
};

/** Catalogo de hipoteses de fontes; ajustar aqui (e versionar) apos homologacao com NTI. */
export const fontesFinanceirasCatalogo: FonteFinanceiraCandidata[] = [
  {
    fonte: "SIS.Divida",
    schema: "SIS",
    tabela: "Divida",
    papel: "pendencia",
    descricao: "Dividas registradas no modulo SIS (hipotese: debitos/multas em cobranca)."
  },
  {
    fonte: "etce.multa",
    schema: "etce",
    tabela: "multa",
    papel: "pendencia",
    descricao: "Multas registradas no eTCE (hipotese: multas aplicadas em julgamento)."
  },
  {
    fonte: "etce.multas",
    schema: "etce",
    tabela: "multas",
    papel: "pendencia",
    descricao: "Variante plural observada na base; tratada como fonte alternativa de multas."
  },
  {
    fonte: "SIS.DividaPagamento",
    schema: "SIS",
    tabela: "DividaPagamento",
    papel: "informativa",
    descricao: "Pagamentos de divida (contexto para o analista; nao gera alerta sozinho)."
  },
  {
    fonte: "SIS.Certidao",
    schema: "SIS",
    tabela: "Certidao",
    papel: "informativa",
    descricao: "Historico de certidoes emitidas no SIS (contexto; nao gera alerta sozinho)."
  }
];

/** Candidatos de colunas por papel, comparados em caixa baixa contra o INFORMATION_SCHEMA. */
const COLUNAS_CANDIDATAS = {
  vinculoPessoa: ["cod_pessoa", "cd_pessoa", "id_pessoa"],
  vinculoCnpj: ["cnpj", "nr_cnpj", "num_cnpj", "nu_cnpj", "cpf_cnpj"],
  valor: ["valor", "valor_divida", "valor_multa", "valor_total", "valor_atualizado", "vl_divida", "vl_multa"],
  data: ["data", "data_divida", "data_multa", "data_referencia", "data_emissao", "data_cadastro", "dt_divida", "dt_multa", "dt_emissao"],
  situacao: ["situacao", "status", "cod_situacao", "situacao_divida", "st_divida", "st_situacao"],
  referencia: ["cod_processo", "num_processo", "numero_processo", "cod_protocolo", "numero", "cod", "id"]
} as const;

export type FonteMapeamento = {
  vinculo: { coluna: string; tipo: "cod_pessoa" | "cnpj" };
  valor: string | null;
  data: string | null;
  situacao: string | null;
  referencia: string | null;
};

export type FonteFinanceiraStatus =
  | "ok"
  | "tabela_inexistente"
  | "sem_mapeamento"
  | "nao_consultada"
  | "erro"
  | "desativada";

export type FinanceiroRegistro = {
  referencia: string | null;
  situacao: string | null;
  valor: number | null;
  dataReferencia: string | null;
};

export type FonteFinanceiraResultado = {
  fonte: string;
  papel: FinanceiroPapel;
  status: FonteFinanceiraStatus;
  observacao: string;
  colunasUtilizadas: Partial<Record<"vinculo" | "valor" | "data" | "situacao" | "referencia", string>> | null;
  totalRegistros: number;
  registros: FinanceiroRegistro[];
};

export type FinanceiroConsulta = {
  version: string;
  habilitado: boolean;
  consultadoEm: string;
  statusGeral: "sem_pendencia_localizada" | "possivel_pendencia" | "fontes_indisponiveis" | "desativado";
  totalPossiveisPendencias: number;
  fontes: FonteFinanceiraResultado[];
};

const SAFE_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const REGISTROS_LIMITE = 100;

type SchemaColunas = Map<string, string[]>; // "schema.tabela" (caixa baixa) -> colunas em caixa baixa

let schemaCache: { at: number; colunas: SchemaColunas } | null = null;
const SCHEMA_CACHE_MS = 10 * 60_000;

function fonteKey(schema: string, tabela: string): string {
  return `${schema.toLowerCase()}.${tabela.toLowerCase()}`;
}

function pickColumn(colunas: string[], candidatas: readonly string[]): string | null {
  for (const candidata of candidatas) {
    const found = colunas.find((coluna) => coluna === candidata);
    if (found) return found;
  }
  return null;
}

/**
 * Resolve o mapeamento adaptavel de uma fonte a partir das colunas realmente
 * existentes. Funcao pura, exportada para testes unitarios.
 */
export function resolveFonteMapeamento(
  fonte: FonteFinanceiraCandidata,
  colunasPorTabela: SchemaColunas
): { mapeamento: FonteMapeamento | null; status: FonteFinanceiraStatus; observacao: string } {
  const colunas = colunasPorTabela.get(fonteKey(fonte.schema, fonte.tabela));
  if (!colunas) {
    return {
      mapeamento: null,
      status: "tabela_inexistente",
      observacao: `Tabela ${fonte.fonte} nao localizada na base replicada.`
    };
  }

  const colunaPessoa = pickColumn(colunas, COLUNAS_CANDIDATAS.vinculoPessoa);
  const colunaCnpj = pickColumn(colunas, COLUNAS_CANDIDATAS.vinculoCnpj);
  if (!colunaPessoa && !colunaCnpj) {
    return {
      mapeamento: null,
      status: "sem_mapeamento",
      observacao: `Tabela ${fonte.fonte} existe mas sem coluna de vinculo reconhecida (cod_pessoa/cnpj); mapear com NTI.`
    };
  }

  const mapeamento: FonteMapeamento = {
    vinculo: colunaPessoa
      ? { coluna: colunaPessoa, tipo: "cod_pessoa" }
      : { coluna: colunaCnpj as string, tipo: "cnpj" },
    valor: pickColumn(colunas, COLUNAS_CANDIDATAS.valor),
    data: pickColumn(colunas, COLUNAS_CANDIDATAS.data),
    situacao: pickColumn(colunas, COLUNAS_CANDIDATAS.situacao),
    referencia: pickColumn(colunas, COLUNAS_CANDIDATAS.referencia)
  };

  return {
    mapeamento,
    status: "ok",
    observacao: `Mapeamento descoberto em runtime; semantica pendente de homologacao com NTI/CP.`
  };
}

/**
 * Monta o SELECT somente com identificadores verificados pela descoberta.
 * Funcao pura, exportada para testes. Lanca erro se algum identificador
 * escapar da whitelist (defesa em profundidade contra edicao futura).
 */
export function buildFonteQuery(
  fonte: FonteFinanceiraCandidata,
  mapeamento: FonteMapeamento,
  totalCodPessoa: number
): string {
  const identificadores = [
    fonte.schema,
    fonte.tabela,
    mapeamento.vinculo.coluna,
    mapeamento.valor,
    mapeamento.data,
    mapeamento.situacao,
    mapeamento.referencia
  ].filter((item): item is string => Boolean(item));
  const invalidos = identificadores.filter((item) => !SAFE_IDENTIFIER.test(item));
  if (invalidos.length > 0) {
    throw new Error(`Identificadores invalidos na fonte financeira ${fonte.fonte}: ${invalidos.join(", ")}`);
  }

  const selectRef = mapeamento.referencia
    ? `CONVERT(varchar(60), t.[${mapeamento.referencia}]) AS referencia`
    : `CAST(NULL AS varchar(60)) AS referencia`;
  const selectSituacao = mapeamento.situacao
    ? `CONVERT(varchar(200), t.[${mapeamento.situacao}]) AS situacao`
    : `CAST(NULL AS varchar(200)) AS situacao`;
  const selectValor = mapeamento.valor
    ? `TRY_CONVERT(float, t.[${mapeamento.valor}]) AS valor`
    : `CAST(NULL AS float) AS valor`;
  const selectData = mapeamento.data
    ? `CONVERT(varchar(30), t.[${mapeamento.data}], 126) AS dataReferencia`
    : `CAST(NULL AS varchar(30)) AS dataReferencia`;

  const where =
    mapeamento.vinculo.tipo === "cnpj"
      ? `REPLACE(REPLACE(REPLACE(CONVERT(varchar(20), t.[${mapeamento.vinculo.coluna}]), '.', ''), '/', ''), '-', '') = @cnpj`
      : `t.[${mapeamento.vinculo.coluna}] IN (${Array.from({ length: totalCodPessoa }, (_, i) => `@p${i}`).join(", ")})`;

  return `
    SELECT TOP (${REGISTROS_LIMITE})
      ${selectRef},
      ${selectSituacao},
      ${selectValor},
      ${selectData}
    FROM [${fonte.schema}].[${fonte.tabela}] t
    WHERE ${where}
  `;
}

async function descobrirColunas(): Promise<SchemaColunas> {
  if (schemaCache && Date.now() - schemaCache.at < SCHEMA_CACHE_MS) {
    return schemaCache.colunas;
  }

  const filtros = fontesFinanceirasCatalogo
    .map((fonte, index) => `(TABLE_SCHEMA = @s${index} AND TABLE_NAME = @t${index})`)
    .join(" OR ");
  const rows = await executeReadOnlyQuery<{ tableSchema: string; tableName: string; columnName: string }>(
    `
      SELECT TABLE_SCHEMA AS tableSchema, TABLE_NAME AS tableName, COLUMN_NAME AS columnName
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE ${filtros}
    `,
    (request) => {
      fontesFinanceirasCatalogo.forEach((fonte, index) => {
        request.input(`s${index}`, sql.VarChar(128), fonte.schema);
        request.input(`t${index}`, sql.VarChar(128), fonte.tabela);
      });
      return request;
    }
  );

  const colunas: SchemaColunas = new Map();
  for (const row of rows) {
    const key = fonteKey(row.tableSchema, row.tableName);
    const lista = colunas.get(key) ?? [];
    lista.push(row.columnName.toLowerCase());
    colunas.set(key, lista);
  }
  schemaCache = { at: Date.now(), colunas };
  return colunas;
}

function consolidar(fontes: FonteFinanceiraResultado[], habilitado: boolean): FinanceiroConsulta {
  const pendencias = fontes.filter((item) => item.papel === "pendencia");
  const totalPossiveisPendencias = pendencias
    .filter((item) => item.status === "ok")
    .reduce((total, item) => total + item.totalRegistros, 0);

  let statusGeral: FinanceiroConsulta["statusGeral"];
  if (!habilitado) {
    statusGeral = "desativado";
  } else if (totalPossiveisPendencias > 0) {
    statusGeral = "possivel_pendencia";
  } else if (pendencias.every((item) => item.status !== "ok")) {
    statusGeral = "fontes_indisponiveis";
  } else {
    statusGeral = "sem_pendencia_localizada";
  }

  return {
    version: FINANCEIRO_VERSION,
    habilitado,
    consultadoEm: new Date().toISOString(),
    statusGeral,
    totalPossiveisPendencias,
    fontes
  };
}

/**
 * Consulta as fontes financeiras complementares para um CNPJ normalizado e a
 * lista de cod_pessoa ja consolidada. NUNCA lanca erro: falhas viram status
 * estruturado por fonte, para nao derrubar a triagem principal.
 */
export async function getFinanceiroConsulta(cnpj: string, codPessoas: number[]): Promise<FinanceiroConsulta> {
  if (!env.ENABLE_FINANCIAL_SOURCES) {
    return consolidar(
      fontesFinanceirasCatalogo.map((fonte) => ({
        fonte: fonte.fonte,
        papel: fonte.papel,
        status: "desativada" as const,
        observacao: "Fontes financeiras desativadas por configuracao (ENABLE_FINANCIAL_SOURCES=false).",
        colunasUtilizadas: null,
        totalRegistros: 0,
        registros: []
      })),
      false
    );
  }

  if (shouldUseDemoMode()) return getDemoFinanceiro(cnpj);

  let colunasPorTabela: SchemaColunas;
  try {
    colunasPorTabela = await descobrirColunas();
  } catch (error) {
    logger.warn("Falha na descoberta de metadados das fontes financeiras.", error);
    return consolidar(
      fontesFinanceirasCatalogo.map((fonte) => ({
        fonte: fonte.fonte,
        papel: fonte.papel,
        status: "erro" as const,
        observacao: "Descoberta de metadados indisponivel (falha de conexao ou permissao).",
        colunasUtilizadas: null,
        totalRegistros: 0,
        registros: []
      })),
      true
    );
  }

  const resultados: FonteFinanceiraResultado[] = [];
  for (const fonte of fontesFinanceirasCatalogo) {
    const { mapeamento, status, observacao } = resolveFonteMapeamento(fonte, colunasPorTabela);
    if (!mapeamento) {
      resultados.push({
        fonte: fonte.fonte,
        papel: fonte.papel,
        status,
        observacao,
        colunasUtilizadas: null,
        totalRegistros: 0,
        registros: []
      });
      continue;
    }

    if (mapeamento.vinculo.tipo === "cod_pessoa" && codPessoas.length === 0) {
      resultados.push({
        fonte: fonte.fonte,
        papel: fonte.papel,
        status: "nao_consultada",
        observacao: "Fonte vincula por cod_pessoa e o CNPJ nao tem cadastro consolidado; nada a consultar.",
        colunasUtilizadas: { vinculo: mapeamento.vinculo.coluna },
        totalRegistros: 0,
        registros: []
      });
      continue;
    }

    try {
      const query = buildFonteQuery(fonte, mapeamento, codPessoas.length);
      const registros = await executeReadOnlyQuery<FinanceiroRegistro>(query, (request) => {
        if (mapeamento.vinculo.tipo === "cnpj") {
          request.input("cnpj", sql.VarChar(14), cnpj);
        } else {
          codPessoas.forEach((codPessoa, index) => request.input(`p${index}`, sql.Int, codPessoa));
        }
        return request;
      });
      resultados.push({
        fonte: fonte.fonte,
        papel: fonte.papel,
        status: "ok",
        observacao,
        colunasUtilizadas: {
          vinculo: mapeamento.vinculo.coluna,
          ...(mapeamento.valor ? { valor: mapeamento.valor } : {}),
          ...(mapeamento.data ? { data: mapeamento.data } : {}),
          ...(mapeamento.situacao ? { situacao: mapeamento.situacao } : {}),
          ...(mapeamento.referencia ? { referencia: mapeamento.referencia } : {})
        },
        totalRegistros: registros.length,
        registros
      });
    } catch (error) {
      logger.warn(`Falha ao consultar fonte financeira ${fonte.fonte}.`, error);
      resultados.push({
        fonte: fonte.fonte,
        papel: fonte.papel,
        status: "erro",
        observacao: "Consulta falhou (timeout, permissao ou tipo de coluna inesperado); tratar como escopo nao coberto.",
        colunasUtilizadas: { vinculo: mapeamento.vinculo.coluna },
        totalRegistros: 0,
        registros: []
      });
    }
  }

  return consolidar(resultados, true);
}

/**
 * Modo demo deterministico, coerente com getDemoAggregate (sufixo numerico do
 * CNPJ controla o cenario): sufixo % 5 === 2 gera uma possivel pendencia em
 * SIS.Divida; sufixo 0 nao tem cadastro, logo fontes por cod_pessoa nao sao
 * consultadas.
 */
export function getDemoFinanceiro(cnpj: string): FinanceiroConsulta {
  const suffix = Number(cnpj.slice(-2));
  const semCadastro = suffix === 0;
  const comPendencia = !semCadastro && suffix % 5 === 2;

  const fontes: FonteFinanceiraResultado[] = fontesFinanceirasCatalogo.map((fonte) => {
    if (semCadastro) {
      return {
        fonte: fonte.fonte,
        papel: fonte.papel,
        status: "nao_consultada" as const,
        observacao: "Demo: CNPJ sem cadastro consolidado.",
        colunasUtilizadas: null,
        totalRegistros: 0,
        registros: []
      };
    }
    if (comPendencia && fonte.fonte === "SIS.Divida") {
      return {
        fonte: fonte.fonte,
        papel: fonte.papel,
        status: "ok" as const,
        observacao: "Demo: registro ficticio de divida para validacao de UX.",
        colunasUtilizadas: { vinculo: "cod_pessoa", valor: "valor", situacao: "situacao", data: "data_divida" },
        totalRegistros: 1,
        registros: [
          {
            referencia: `DIV-${String(90000 + suffix)}`,
            situacao: "Em aberto",
            valor: 15000 + suffix * 10,
            dataReferencia: "2025-05-15T00:00:00"
          }
        ]
      };
    }
    return {
      fonte: fonte.fonte,
      papel: fonte.papel,
      status: "ok" as const,
      observacao: "Demo: sem registros para este cenario.",
      colunasUtilizadas: { vinculo: "cod_pessoa" },
      totalRegistros: 0,
      registros: []
    };
  });

  return consolidar(fontes, true);
}
