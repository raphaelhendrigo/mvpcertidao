import crypto from "node:crypto";
import sql from "mssql";
import { env } from "../../config/env";
import { executeReadOnlyQuery } from "../../db/sqlServer";
import { limitarLinhas, topSeguro } from "../../db/appDb/persistenceProvider";
import type { PersistenceProvider } from "../../db/appDb/persistenceProvider";
import { getPersistenceProvider } from "../../db/appDb/providerResolver";
import { maskCnpj } from "../cnpj";
import { pseudonimizarCnpj, pseudonimizarNome, pseudonimizarRaizCnpj } from "../pseudonimizacaoApp";
import { alertaForteTermos, sqlLikeAnyTermo } from "../rules/julgamentoDicionario";
import { inicioJanelaMovel } from "../rules/temporalCutoff";
import type {
  EntidadeBruta,
  PessoaJuridicaCanonica,
  SaneamentoMetrica,
  SaneamentoRun,
  SaneamentoRunMode,
  SaneamentoRunStatus
} from "./saneamentoTypes";

/**
 * Acesso a dados do saneamento.
 * - SQL Server (`etcm`): SOMENTE LEITURA, sempre parametrizado, com TOP e
 *   paginacao por chave (nunca OFFSET profundo). A guarda assertReadOnly de
 *   sqlServer.ts bloqueia qualquer verbo de escrita.
 * - SQLite local: unico destino de escrita (tabelas saneamento_*).
 */

// ---------------------------------------------------------------------------
// Helpers de identidade protegida
// ---------------------------------------------------------------------------

export function hashNomeNormalizado(nomeNormalizado: string): string {
  return pseudonimizarNome(nomeNormalizado);
}

export function chaveCanonica(cnpjNormalizado: string | null, nomeNormalizado: string): { hash: string; masked: string; raizHash: string | null } {
  if (cnpjNormalizado) {
    return {
      hash: pseudonimizarCnpj(cnpjNormalizado),
      masked: maskCnpj(cnpjNormalizado),
      raizHash: pseudonimizarRaizCnpj(cnpjNormalizado)
    };
  }
  return { hash: hashNomeNormalizado(nomeNormalizado), masked: "SEM-CNPJ", raizHash: null };
}

// ---------------------------------------------------------------------------
// Leitura SQL Server (etcm) — batches parametrizados
// ---------------------------------------------------------------------------

const SQL_CNPJ_NORM =
  "REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '')";

function bindValoresLista<T extends string | number>(prefixo: string, valores: T[], tipo: "int" | "varchar") {
  return (request: sql.Request) => {
    valores.forEach((valor, index) =>
      tipo === "int"
        ? request.input(`${prefixo}${index}`, sql.Int, valor)
        : request.input(`${prefixo}${index}`, sql.VarChar(20), valor)
    );
    return request;
  };
}

function valuesCte(nome: string, coluna: string, prefixo: string, total: number): string {
  const values = Array.from({ length: total }, (_, index) => `(@${prefixo}${index})`).join(", ");
  return `${nome} AS (SELECT ${coluna} FROM (VALUES ${values}) AS v(${coluna}))`;
}

/** Pagina de CNPJs normalizados estruturalmente plausiveis (14 digitos). */
export async function fetchPaginaCnpjs(batchSize: number, ultimoCnpj: string): Promise<string[]> {
  const rows = await executeReadOnlyQuery<{ cnpjNorm: string }>(
    `
      SELECT TOP (@batch) t.cnpjNorm
      FROM (
        SELECT DISTINCT ${SQL_CNPJ_NORM} AS cnpjNorm
        FROM comum.pessoa_juridica pj
        WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) <> ''
      ) t
      WHERE LEN(t.cnpjNorm) = 14 AND t.cnpjNorm NOT LIKE '%[^0-9]%' AND t.cnpjNorm > @ultimo
      ORDER BY t.cnpjNorm
    `,
    (request) => request.input("batch", sql.Int, batchSize).input("ultimo", sql.VarChar(20), ultimoCnpj)
  );
  return rows.map((row) => row.cnpjNorm);
}

export type AliasRow = {
  cnpjNorm: string | null;
  codPessoa: number;
  nome: string | null;
  temCnpj: boolean;
  cpfNulo: boolean;
  tipoPessoaFisica: boolean;
};

type AliasRowRaw = Omit<AliasRow, "temCnpj" | "cpfNulo" | "tipoPessoaFisica"> & {
  temCnpj: number;
  cpfNulo: number;
  tipoPessoaFisica: number;
};

/** Aliases diretos (mesmo CNPJ) do lote. */
export async function fetchAliasesPorCnpjs(cnpjs: string[]): Promise<AliasRow[]> {
  if (cnpjs.length === 0) return [];
  const rows = await executeReadOnlyQuery<AliasRowRaw>(
    `
      WITH ${valuesCte("lote", "cnpjNorm", "c", cnpjs.length)}
      SELECT
        l.cnpjNorm AS cnpjNorm,
        pj.cod_pessoa AS codPessoa,
        pe.nome AS nome,
        1 AS temCnpj,
        CASE WHEN pf.cod_pessoa IS NOT NULL AND pf.cpf IS NULL THEN 1 ELSE 0 END AS cpfNulo,
        CASE WHEN pf.cod_pessoa IS NOT NULL THEN 1 ELSE 0 END AS tipoPessoaFisica
      FROM lote l
      INNER JOIN comum.pessoa_juridica pj ON ${SQL_CNPJ_NORM} = l.cnpjNorm
      LEFT JOIN comum.pessoa pe ON pe.cod = pj.cod_pessoa
      LEFT JOIN comum.pessoa_fisica pf ON pf.cod_pessoa = pj.cod_pessoa
    `,
    bindValoresLista("c", cnpjs, "varchar")
  );
  return rows.map((row) => ({
    ...row,
    temCnpj: true,
    cpfNulo: Boolean(Number(row.cpfNulo)),
    tipoPessoaFisica: Boolean(Number(row.tipoPessoaFisica))
  }));
}

/**
 * Expansao por equivalencia de nome: cadastros SEM CNPJ cujo nome normalizado
 * e IGUAL (CI_AI, sem espacos nas bordas) ao nome de um alias do lote.
 * Limitacao documentada: igualdade exata nao captura abreviacoes ("P/ CEGOS").
 */
export async function fetchAliasesPorNomeEquivalente(
  nomesPorCnpj: Array<{ cnpjNorm: string; nome: string }>
): Promise<AliasRow[]> {
  const filtrados = nomesPorCnpj.filter((item) => item.nome.trim().length >= 5).slice(0, 400);
  if (filtrados.length === 0) return [];
  const values = filtrados.map((_, index) => `(@cn${index}, @nm${index})`).join(", ");
  const rows = await executeReadOnlyQuery<AliasRowRaw>(
    `
      WITH lote AS (SELECT cnpjNorm, nome FROM (VALUES ${values}) AS v(cnpjNorm, nome))
      SELECT
        l.cnpjNorm AS cnpjNorm,
        pe.cod AS codPessoa,
        pe.nome AS nome,
        0 AS temCnpj,
        CASE WHEN pf.cod_pessoa IS NOT NULL AND pf.cpf IS NULL THEN 1 ELSE 0 END AS cpfNulo,
        CASE WHEN pf.cod_pessoa IS NOT NULL THEN 1 ELSE 0 END AS tipoPessoaFisica
      FROM lote l
      INNER JOIN comum.pessoa pe
        ON UPPER(LTRIM(RTRIM(pe.nome)) COLLATE Latin1_General_CI_AI) = UPPER(LTRIM(RTRIM(l.nome)) COLLATE Latin1_General_CI_AI)
      LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa = pe.cod
      LEFT JOIN comum.pessoa_fisica pf ON pf.cod_pessoa = pe.cod
      WHERE (pj.cod_pessoa IS NULL OR pj.cnpj IS NULL OR LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) = '')
        AND (pf.cod_pessoa IS NULL OR pf.cpf IS NULL)
    `,
    (request) => {
      filtrados.forEach((item, index) => {
        request.input(`cn${index}`, sql.VarChar(20), item.cnpjNorm);
        request.input(`nm${index}`, sql.NVarChar(300), item.nome.trim());
      });
      return request;
    }
  );
  return rows.map((row) => ({
    ...row,
    temCnpj: false,
    cpfNulo: Boolean(Number(row.cpfNulo)),
    tipoPessoaFisica: Boolean(Number(row.tipoPessoaFisica))
  }));
}

export type ProcessoRow = {
  codPessoa: number;
  codProcesso: string;
  anoProcesso: number | null;
  papelClaro: boolean;
};

type ProcessoRowRaw = Omit<ProcessoRow, "papelClaro"> & { papelClaro: number };

export async function fetchProcessosPorCodPessoas(codPessoas: number[]): Promise<ProcessoRow[]> {
  if (codPessoas.length === 0) return [];
  const rows = await executeReadOnlyQuery<ProcessoRowRaw>(
    `
      WITH ${valuesCte("lote", "codPessoa", "cp", codPessoas.length)}
      SELECT DISTINCT TOP (10000)
        l.codPessoa AS codPessoa,
        p.cod AS codProcesso,
        p.ano AS anoProcesso,
        CASE WHEN ip.cod_tipo_interessado IS NULL AND ip.cod_tipo_qualificacao IS NULL THEN 0 ELSE 1 END AS papelClaro
      FROM lote l
      INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = l.codPessoa
      INNER JOIN etce.processo p ON p.cod = ip.cod_processo
      ORDER BY p.cod DESC
    `,
    bindValoresLista("cp", codPessoas, "int")
  );
  return rows.map((row) => ({ ...row, papelClaro: Boolean(Number(row.papelClaro)) }));
}

export type JulgamentoRow = {
  codPessoa: number;
  codProcesso: string;
  julgamentoDescricaoNorm: string | null;
  dataFimTransitoJulgado: string | null;
};

export async function fetchJulgamentosPorCodPessoas(codPessoas: number[]): Promise<JulgamentoRow[]> {
  if (codPessoas.length === 0) return [];
  return executeReadOnlyQuery<JulgamentoRow>(
    `
      WITH ${valuesCte("lote", "codPessoa", "cp", codPessoas.length)}
      SELECT DISTINCT TOP (10000)
        l.codPessoa AS codPessoa,
        p.cod AS codProcesso,
        UPPER(ISNULL(tc.descricao, '') COLLATE Latin1_General_CI_AI) AS julgamentoDescricaoNorm,
        CONVERT(varchar(30), rsij.data_fim_transito_julgado, 126) AS dataFimTransitoJulgado
      FROM lote l
      INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = l.codPessoa
      INNER JOIN etce.processo p ON p.cod = ip.cod_processo
      INNER JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod_protocolo = p.cod_protocolo
      INNER JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod
      LEFT JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
      ORDER BY p.cod DESC
    `,
    bindValoresLista("cp", codPessoas, "int")
  );
}

export type SemCnpjRow = {
  codPessoa: number;
  nome: string | null;
  cpfNulo: boolean;
  tipoPessoaFisica: boolean;
  totalProcessos: number;
  nomeCasaComPjValidada: boolean;
};

type SemCnpjRowRaw = Omit<SemCnpjRow, "cpfNulo" | "tipoPessoaFisica" | "nomeCasaComPjValidada"> & {
  cpfNulo: number;
  tipoPessoaFisica: number;
  nomeCasaComPjValidada: number;
};

/** Pagina de cadastros SEM CNPJ que possuem vinculo processual. */
export async function fetchPaginaSemCnpj(batchSize: number, ultimoCodPessoa: number): Promise<SemCnpjRow[]> {
  const rows = await executeReadOnlyQuery<SemCnpjRowRaw>(
    `
      SELECT TOP (@batch)
        pe.cod AS codPessoa,
        pe.nome AS nome,
        CASE WHEN pf.cod_pessoa IS NOT NULL AND pf.cpf IS NULL THEN 1 ELSE 0 END AS cpfNulo,
        CASE WHEN pf.cod_pessoa IS NOT NULL THEN 1 ELSE 0 END AS tipoPessoaFisica,
        (SELECT COUNT(DISTINCT ip.cod_processo) FROM etce.interessado_processo ip WHERE ip.cod_pessoa = pe.cod) AS totalProcessos,
        CASE WHEN EXISTS (
          SELECT 1 FROM comum.pessoa_juridica pj2
          INNER JOIN comum.pessoa pe2 ON pe2.cod = pj2.cod_pessoa
          WHERE pj2.cnpj IS NOT NULL AND LTRIM(RTRIM(CONVERT(varchar(20), pj2.cnpj))) <> ''
            AND UPPER(LTRIM(RTRIM(pe2.nome)) COLLATE Latin1_General_CI_AI) = UPPER(LTRIM(RTRIM(pe.nome)) COLLATE Latin1_General_CI_AI)
        ) THEN 1 ELSE 0 END AS nomeCasaComPjValidada
      FROM comum.pessoa pe
      LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa = pe.cod
      LEFT JOIN comum.pessoa_fisica pf ON pf.cod_pessoa = pe.cod
      WHERE (pj.cod_pessoa IS NULL OR pj.cnpj IS NULL OR LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) = '')
        AND (pf.cod_pessoa IS NULL OR pf.cpf IS NULL)
        AND pe.cod > @ultimo
        AND EXISTS (SELECT 1 FROM etce.interessado_processo ip2 WHERE ip2.cod_pessoa = pe.cod)
      ORDER BY pe.cod
    `,
    (request) => request.input("batch", sql.Int, batchSize).input("ultimo", sql.Int, ultimoCodPessoa)
  );
  return rows.map((row) => ({
    ...row,
    cpfNulo: Boolean(Number(row.cpfNulo)),
    tipoPessoaFisica: Boolean(Number(row.tipoPessoaFisica)),
    totalProcessos: Number(row.totalProcessos),
    nomeCasaComPjValidada: Boolean(Number(row.nomeCasaComPjValidada))
  }));
}

/** Agregados de profiling (versao parametrizada dos SQLs 01/02/06/09/10). */
export async function fetchProfileAgregado(): Promise<Record<string, number>> {
  // "tc.descricao" passa na whitelist de coluna do dicionario; a collation
  // padrao da base (CI) garante case-insensitive no LIKE.
  const sqlAlerta = sqlLikeAnyTermo("tc.descricao", alertaForteTermos);
  const rows = await executeReadOnlyQuery<Record<string, number>>(
    `
      SELECT
        (SELECT COUNT_BIG(*) FROM comum.pessoa) AS pessoasTotal,
        (SELECT COUNT_BIG(*) FROM comum.pessoa_juridica) AS pessoasJuridicasTotal,
        (SELECT COUNT_BIG(*) FROM comum.pessoa_fisica) AS pessoasFisicasTotal,
        (SELECT COUNT_BIG(*) FROM comum.pessoa_fisica pf WHERE pf.cpf IS NULL) AS pfComCpfNulo,
        (SELECT COUNT_BIG(*) FROM comum.pessoa_juridica pj
          WHERE pj.cnpj IS NULL OR LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) = '') AS pjComCnpjAusente,
        (SELECT COUNT_BIG(*) FROM etce.processo) AS processosTotal,
        (SELECT COUNT_BIG(*) FROM etce.interessado_processo) AS vinculosTotal,
        (SELECT COUNT_BIG(*) FROM etce.Resultado_Sessao_Item_Julgamento) AS julgamentosTotal,
        (SELECT COUNT_BIG(*) FROM etce.Resultado_Sessao_Item_Julgamento rsij
          WHERE rsij.data_fim_transito_julgado IS NOT NULL) AS julgamentosComTransito,
        (SELECT COUNT_BIG(*) FROM etce.Resultado_Sessao_Item_Julgamento rsij
          INNER JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
          WHERE ${sqlAlerta}
            AND rsij.data_fim_transito_julgado >= @corte AND rsij.data_fim_transito_julgado <= @agora) AS alertasTransitoJanela8Anos
    `,
    (request) => {
      // Janela MOVEL de 8 anos (hoje - 8 anos), SEM piso no corte de
      // migracao: evidencia com transito dentro da janela conta mesmo
      // anterior ao corte (decisao 2026-07-15). @agora descarta transitos
      // com data futura.
      const agora = new Date();
      return request
        .input("corte", sql.DateTime2, inicioJanelaMovel(agora))
        .input("agora", sql.DateTime2, agora);
    }
  );
  const row = rows[0] ?? {};
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value ?? 0)]));
}

// ---------------------------------------------------------------------------
// Modo mock — entidades sinteticas deterministicas cobrindo todas as classes
// ---------------------------------------------------------------------------

const MOCK_HOJE = () => new Date().toISOString().slice(0, 19);
const MOCK_ANTIGO = "2012-03-01T00:00:00";

function mockDataNaJanela(): string {
  const data = new Date();
  data.setFullYear(data.getFullYear() - 2);
  return data.toISOString().slice(0, 19);
}

/** CNPJs mock com DV valido (gerados) e cenarios rotulados. */
export function gerarEntidadesMock(quantidade: number): EntidadeBruta[] {
  const cenarios: EntidadeBruta[] = [
    // 1. CNPJ valido unico, sem processo -> candidato modelo 1
    {
      cnpjNormalizado: "11444777000161",
      aliases: [{ codPessoa: 9001, nome: "Empresa Limpa Ltda", temCnpj: true, cpfNulo: false, tipoPessoaFisica: false, papelIndefinido: false }],
      nomesDistintosNormalizados: ["EMPRESA LIMPA LTDA"],
      totalProcessos: 0,
      processos: [],
      nomeCasaComPjValidada: false,
      homonimoPotencial: false
    },
    // 2. CNPJ valido duplicado (2 cod_pessoa), com processo favoravel transitado na janela -> candidato modelo 2
    {
      cnpjNormalizado: "60507100000130",
      aliases: [
        { codPessoa: 9002, nome: "Fundacao Exemplo Para Todos", temCnpj: true, cpfNulo: false, tipoPessoaFisica: false, papelIndefinido: false },
        { codPessoa: 9003, nome: "FUNDACAO EXEMPLO PARA TODOS", temCnpj: false, cpfNulo: true, tipoPessoaFisica: true, papelIndefinido: false }
      ],
      nomesDistintosNormalizados: ["FUNDACAO EXEMPLO PARA TODOS"],
      totalProcessos: 2,
      processos: [
        {
          codProcesso: "TC/001001/2023",
          anoProcesso: 2023,
          papelClaro: true,
          julgamentos: [{ julgamentoDescricaoNorm: "APROVADO", dataFimTransitoJulgado: mockDataNaJanela() }]
        },
        {
          codProcesso: "TC/002002/2010",
          anoProcesso: 2010,
          papelClaro: true,
          julgamentos: [{ julgamentoDescricaoNorm: "CONTAS JULGADAS IRREGULARES", dataFimTransitoJulgado: MOCK_ANTIGO }]
        }
      ],
      nomeCasaComPjValidada: false,
      homonimoPotencial: false
    },
    // 3. CNPJ invalido
    {
      cnpjNormalizado: "11111111111111",
      aliases: [{ codPessoa: 9004, nome: "Cadastro Invalido SA", temCnpj: true, cpfNulo: false, tipoPessoaFisica: false, papelIndefinido: false }],
      nomesDistintosNormalizados: ["CADASTRO INVALIDO SA"],
      totalProcessos: 0,
      processos: [],
      nomeCasaComPjValidada: false,
      homonimoPotencial: false
    },
    // 4. Cadastro sem CNPJ com processos (caso Dorina) + PF migrada
    {
      cnpjNormalizado: null,
      aliases: [{ codPessoa: 9005, nome: "Instituto Sem Cnpj Historico", temCnpj: false, cpfNulo: true, tipoPessoaFisica: true, papelIndefinido: false }],
      nomesDistintosNormalizados: ["INSTITUTO SEM CNPJ HISTORICO"],
      totalProcessos: 1,
      processos: [
        {
          codProcesso: "TC/003003/2017",
          anoProcesso: 2017,
          papelClaro: true,
          julgamentos: []
        }
      ],
      nomeCasaComPjValidada: true,
      homonimoPotencial: false
    },
    // 5. Irregular transitado na janela -> bloqueio modelo 2
    {
      cnpjNormalizado: "45723174000110",
      aliases: [{ codPessoa: 9006, nome: "Construtora Alerta Ltda", temCnpj: true, cpfNulo: false, tipoPessoaFisica: false, papelIndefinido: false }],
      nomesDistintosNormalizados: ["CONSTRUTORA ALERTA LTDA"],
      totalProcessos: 1,
      processos: [
        {
          codProcesso: "TC/004004/2022",
          anoProcesso: 2022,
          papelClaro: true,
          julgamentos: [{ julgamentoDescricaoNorm: "CONTAS JULGADAS IRREGULARES COM MULTA", dataFimTransitoJulgado: mockDataNaJanela() }]
        }
      ],
      nomeCasaComPjValidada: false,
      homonimoPotencial: false
    },
    // 6. Alerta sem transito -> revisao
    {
      cnpjNormalizado: "07526557000100",
      aliases: [{ codPessoa: 9007, nome: "Servicos Pendentes ME", temCnpj: true, cpfNulo: false, tipoPessoaFisica: false, papelIndefinido: false }],
      nomesDistintosNormalizados: ["SERVICOS PENDENTES ME"],
      totalProcessos: 1,
      processos: [
        {
          codProcesso: "TC/005005/2024",
          anoProcesso: 2024,
          papelClaro: true,
          julgamentos: [{ julgamentoDescricaoNorm: "APLICADA MULTA", dataFimTransitoJulgado: null }]
        }
      ],
      nomeCasaComPjValidada: false,
      homonimoPotencial: false
    },
    // 7. Julgamento ambiguo -> revisao
    {
      cnpjNormalizado: "33000167000101",
      aliases: [{ codPessoa: 9008, nome: "Comercio Ambiguo Eireli", temCnpj: true, cpfNulo: false, tipoPessoaFisica: false, papelIndefinido: false }],
      nomesDistintosNormalizados: ["COMERCIO AMBIGUO EIRELI"],
      totalProcessos: 1,
      processos: [
        {
          codProcesso: "TC/006006/2021",
          anoProcesso: 2021,
          papelClaro: true,
          julgamentos: [{ julgamentoDescricaoNorm: "PRESCRICAO RECONHECIDA", dataFimTransitoJulgado: mockDataNaJanela() }]
        }
      ],
      nomeCasaComPjValidada: false,
      homonimoPotencial: false
    },
    // 8. Processo sem julgamento -> revisao; papel indefinido
    {
      cnpjNormalizado: "10411851000180",
      aliases: [{ codPessoa: 9009, nome: "Engenharia Sem Julgamento SA", temCnpj: true, cpfNulo: false, tipoPessoaFisica: false, papelIndefinido: true }],
      nomesDistintosNormalizados: ["ENGENHARIA SEM JULGAMENTO SA"],
      totalProcessos: 1,
      processos: [{ codProcesso: "TC/007007/2025", anoProcesso: 2025, papelClaro: false, julgamentos: [] }],
      nomeCasaComPjValidada: false,
      homonimoPotencial: false
    },
    // 9. Homonimo potencial, sem processo -> revisao (nao automatiza)
    {
      cnpjNormalizado: "54447820000155",
      aliases: [{ codPessoa: 9010, nome: "Silva & Silva Servicos", temCnpj: true, cpfNulo: false, tipoPessoaFisica: false, papelIndefinido: false }],
      nomesDistintosNormalizados: ["SILVA & SILVA SERVICOS", "SILVA E SILVA SERVICOS"],
      totalProcessos: 0,
      processos: [],
      nomeCasaComPjValidada: false,
      homonimoPotencial: true
    },
    // 10. Julgamento sem classificacao -> revisao
    {
      cnpjNormalizado: "61695227000193",
      aliases: [{ codPessoa: 9011, nome: "Cooperativa Sem Classe", temCnpj: true, cpfNulo: false, tipoPessoaFisica: false, papelIndefinido: false }],
      nomesDistintosNormalizados: ["COOPERATIVA SEM CLASSE"],
      totalProcessos: 1,
      processos: [
        {
          codProcesso: "TC/008008/2020",
          anoProcesso: 2020,
          papelClaro: true,
          julgamentos: [{ julgamentoDescricaoNorm: "", dataFimTransitoJulgado: MOCK_HOJE() }]
        }
      ],
      nomeCasaComPjValidada: false,
      homonimoPotencial: false
    }
  ];
  const resultado: EntidadeBruta[] = [];
  for (let i = 0; i < quantidade; i += 1) {
    resultado.push(cenarios[i % cenarios.length]);
  }
  return resultado.slice(0, quantidade);
}

// ---------------------------------------------------------------------------
// Persistencia SQLite (unico destino de escrita)
// ---------------------------------------------------------------------------

async function db(): Promise<PersistenceProvider> {
  return getPersistenceProvider();
}

/**
 * Tetos das listagens do saneamento. Do SERVIDOR.
 *
 * Os recortes sao embutidos por `topSeguro`, nunca parametrizados: o `TOP` fica
 * no inicio do T-SQL e o `LIMIT` no fim do SQLite, e traduzir um no outro
 * exigiria reordenar a lista de parametros -- errar isso troca o recorte em
 * silencio. Ver `persistenceProvider.topSeguro`.
 */
const TETO_RUNS = 500;
const TETO_REVISAO_MANUAL = 5_000;
const TETO_CANONICAS = 100_000;
const TETO_EVIDENCIAS = 100_000;

export async function criarRun(run: SaneamentoRun): Promise<void> {
  await (await db()).run(
    `INSERT INTO dq.saneamento_runs (id, started_at, finished_at, status, mode, source_database, rule_version, total_records, total_errors, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [run.id, run.startedAt, run.finishedAt, run.status, run.mode, run.sourceDatabase, run.ruleVersion, run.totalRecords, run.totalErrors, run.notes]
  );
}

export async function finalizarRun(
  runId: string,
  status: SaneamentoRunStatus,
  totais: { totalRecords: number; totalErrors: number },
  notes?: string
): Promise<void> {
  await (await db()).run(
    `UPDATE dq.saneamento_runs SET finished_at = ?, status = ?, total_records = ?, total_errors = ?, notes = COALESCE(?, notes) WHERE id = ?`,
    [new Date().toISOString(), status, totais.totalRecords, totais.totalErrors, notes ?? null, runId]
  );
}

export async function gravarMetricas(metricas: SaneamentoMetrica[]): Promise<void> {
  const database = await db();
  await database.runMany(
    metricas.map((metrica) => ({
      sql: `INSERT INTO dq.saneamento_metrics (run_id, metric_key, metric_value, metric_group, description) VALUES (?, ?, ?, ?, ?)`,
      params: [metrica.runId, metrica.metricKey, metrica.metricValue, metrica.metricGroup, metrica.description]
    }))
  );
}

export async function gravarCanonica(runId: string, canonica: PessoaJuridicaCanonica): Promise<void> {
  const database = await db();
  const statements: Array<{ sql: string; params: Array<string | number | null> }> = [
    {
      sql: `INSERT INTO curated.saneamento_pj_canonica
        (run_id, cnpj_hash, cnpj_masked, cnpj_raiz_hash, cnpj_valido, total_cod_pessoa, total_processos, total_julgamentos,
         total_irregular_8_anos, classe_qualidade, classe_certidao_1, classe_certidao_2, requer_revisao_manual, motivos_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        runId,
        canonica.cnpjHash,
        canonica.cnpjMasked,
        canonica.cnpjRaizHash,
        canonica.cnpjValido ? 1 : 0,
        canonica.totalCodPessoa,
        canonica.totalProcessos,
        canonica.totalJulgamentos,
        canonica.totalIrregular8Anos,
        canonica.classeQualidade,
        canonica.classeCertidao1,
        canonica.classeCertidao2,
        canonica.requerRevisaoManual ? 1 : 0,
        JSON.stringify(canonica.motivos),
        new Date().toISOString()
      ]
    },
    ...canonica.aliases.map((alias) => ({
      sql: `INSERT INTO curated.saneamento_pj_alias (run_id, cnpj_hash, cod_pessoa, nome_hash, nome_preview, origem_match, tem_cnpj, possivel_pf_migrada, qualidade)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        runId,
        canonica.cnpjHash,
        alias.codPessoa,
        alias.nomeHash,
        alias.nomePreview,
        alias.origemMatch,
        alias.temCnpj ? 1 : 0,
        alias.possivelPfMigrada ? 1 : 0,
        alias.qualidade
      ] as Array<string | number | null>
    })),
    ...canonica.evidencias.map((evidencia) => ({
      sql: `INSERT INTO dq.saneamento_evidencias (run_id, cnpj_hash, tipo, severidade, origem_schema, origem_tabela, origem_campo, processo_masked, descricao, recomendacao, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        runId,
        canonica.cnpjHash,
        evidencia.tipo,
        evidencia.severidade,
        evidencia.origemSchema,
        evidencia.origemTabela,
        evidencia.origemCampo,
        evidencia.processoMasked,
        evidencia.descricao,
        evidencia.recomendacao,
        JSON.stringify(evidencia.payload)
      ] as Array<string | number | null>
    }))
  ];
  if (canonica.requerRevisaoManual) {
    const principal = canonica.motivos[0];
    statements.push({
      sql: `INSERT INTO dq.saneamento_revisao_manual (run_id, cnpj_hash, cnpj_masked, motivo, prioridade, status, observacao, created_at)
         VALUES (?, ?, ?, ?, ?, 'pendente', ?, ?)`,
      params: [
        runId,
        canonica.cnpjHash,
        canonica.cnpjMasked,
        principal?.codigo ?? "REVISAO_MANUAL_OBRIGATORIA",
        principal?.prioridade ?? "media",
        canonica.motivos.map((m) => m.codigo).join("; "),
        new Date().toISOString()
      ]
    });
  }
  await database.runMany(statements);
}

export async function obterUltimoRun(): Promise<SaneamentoRun | null> {
  const row = await (await db()).get<Record<string, unknown>>(
    `SELECT TOP (1) id, started_at, finished_at, status, mode, source_database, rule_version, total_records, total_errors, notes
     FROM dq.saneamento_runs ORDER BY started_at DESC`
  );
  return row ? mapRun(row) : null;
}

export async function listarRuns(limite = 20): Promise<SaneamentoRun[]> {
  const top = topSeguro(limitarLinhas(limite, 20, TETO_RUNS), TETO_RUNS);
  const rows = await (await db()).all<Record<string, unknown>>(
    `SELECT ${top} id, started_at, finished_at, status, mode, source_database, rule_version, total_records, total_errors, notes
     FROM dq.saneamento_runs ORDER BY started_at DESC`
  );
  return rows.map(mapRun);
}

function mapRun(row: Record<string, unknown>): SaneamentoRun {
  return {
    id: String(row.id),
    startedAt: String(row.started_at),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    status: String(row.status) as SaneamentoRunStatus,
    mode: String(row.mode) as SaneamentoRunMode,
    sourceDatabase: String(row.source_database),
    ruleVersion: String(row.rule_version),
    totalRecords: Number(row.total_records ?? 0),
    totalErrors: Number(row.total_errors ?? 0),
    notes: row.notes ? String(row.notes) : null
  };
}

export async function obterMetricas(runId: string): Promise<Array<Record<string, unknown>>> {
  return await (await db()).all(
    `SELECT metric_key AS metricKey, metric_value AS metricValue, metric_group AS metricGroup, description
     FROM dq.saneamento_metrics WHERE run_id = ? ORDER BY metric_group, metric_key`,
    [runId]
  );
}

export async function listarRevisaoManual(runId: string, limite = 200): Promise<Array<Record<string, unknown>>> {
  const top = topSeguro(limitarLinhas(limite, 200, TETO_REVISAO_MANUAL), TETO_REVISAO_MANUAL);
  return await (await db()).all(
    `SELECT ${top} cnpj_masked AS cnpjMasked, motivo, prioridade, status, observacao, created_at AS createdAt
     FROM dq.saneamento_revisao_manual WHERE run_id = ?
     ORDER BY CASE prioridade WHEN 'maxima' THEN 0 WHEN 'alta' THEN 1 WHEN 'media' THEN 2 ELSE 3 END, id`,
    [runId]
  );
}

export async function listarCanonicas(runId: string, limite = 10000): Promise<Array<Record<string, unknown>>> {
  const top = topSeguro(limitarLinhas(limite, 10_000, TETO_CANONICAS), TETO_CANONICAS);
  return await (await db()).all(
    `SELECT ${top} cnpj_masked AS cnpjMasked, cnpj_valido AS cnpjValido, total_cod_pessoa AS totalCodPessoa,
            total_processos AS totalProcessos, total_julgamentos AS totalJulgamentos,
            total_irregular_8_anos AS totalIrregular8Anos, classe_qualidade AS classeQualidade,
            classe_certidao_1 AS classeCertidao1, classe_certidao_2 AS classeCertidao2,
            requer_revisao_manual AS requerRevisaoManual, motivos_json AS motivosJson, created_at AS createdAt
     FROM curated.saneamento_pj_canonica WHERE run_id = ? ORDER BY id`,
    [runId]
  );
}

export type CanonicaLookup = {
  runId: string;
  ruleVersion: string;
  mode: SaneamentoRunMode;
  cnpjMasked: string;
  totalCodPessoa: number;
  totalProcessos: number;
  totalJulgamentos: number;
  totalIrregular8Anos: number;
  classeQualidade: string;
  classeCertidao1: string;
  classeCertidao2: string;
  requerRevisaoManual: boolean;
  createdAt: string;
};

/** Lookup da camada saneada (ultimo run concluido) por hash do CNPJ. */
export async function buscarCanonicaPorHash(cnpjHash: string): Promise<CanonicaLookup | null> {
  const row = await (await db()).get<Record<string, unknown>>(
    `SELECT TOP (1) c.run_id, r.rule_version, r.mode, c.cnpj_masked, c.total_cod_pessoa, c.total_processos, c.total_julgamentos,
            c.total_irregular_8_anos, c.classe_qualidade, c.classe_certidao_1, c.classe_certidao_2,
            c.requer_revisao_manual, c.created_at
     FROM curated.saneamento_pj_canonica c
     INNER JOIN dq.saneamento_runs r ON r.id = c.run_id AND r.status = 'concluido'
     WHERE c.cnpj_hash = ?
     ORDER BY c.created_at DESC`,
    [cnpjHash]
  );
  if (!row) return null;
  return {
    runId: String(row.run_id),
    ruleVersion: String(row.rule_version),
    mode: String(row.mode) as SaneamentoRunMode,
    cnpjMasked: String(row.cnpj_masked),
    totalCodPessoa: Number(row.total_cod_pessoa ?? 0),
    totalProcessos: Number(row.total_processos ?? 0),
    totalJulgamentos: Number(row.total_julgamentos ?? 0),
    totalIrregular8Anos: Number(row.total_irregular_8_anos ?? 0),
    classeQualidade: String(row.classe_qualidade),
    classeCertidao1: String(row.classe_certidao_1),
    classeCertidao2: String(row.classe_certidao_2),
    requerRevisaoManual: Boolean(Number(row.requer_revisao_manual)),
    createdAt: String(row.created_at)
  };
}

export async function gravarFeedbackValidacao(feedback: {
  runId: string;
  cnpjHash: string;
  classeSistema: string;
  classeValidada: string;
  falsoPositivo: boolean;
  falsoNegativo: boolean;
  observacao: string | null;
  usuario: string;
}): Promise<void> {
  await (await db()).run(
    `INSERT INTO dq.saneamento_feedback_validacao (run_id, cnpj_hash, classe_sistema, classe_validada, falso_positivo, falso_negativo, observacao, usuario, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      feedback.runId,
      feedback.cnpjHash,
      feedback.classeSistema,
      feedback.classeValidada,
      feedback.falsoPositivo ? 1 : 0,
      feedback.falsoNegativo ? 1 : 0,
      feedback.observacao,
      feedback.usuario,
      new Date().toISOString()
    ]
  );
}

export async function listarFeedback(runId?: string): Promise<Array<Record<string, unknown>>> {
  const database = await db();
  if (runId) {
    return await database.all(
      `SELECT run_id AS runId, classe_sistema AS classeSistema, classe_validada AS classeValidada,
              falso_positivo AS falsoPositivo, falso_negativo AS falsoNegativo, observacao, usuario, created_at AS createdAt
       FROM dq.saneamento_feedback_validacao WHERE run_id = ? ORDER BY id`,
      [runId]
    );
  }
  return await database.all(
    `SELECT run_id AS runId, classe_sistema AS classeSistema, classe_validada AS classeValidada,
            falso_positivo AS falsoPositivo, falso_negativo AS falsoNegativo, observacao, usuario, created_at AS createdAt
     FROM dq.saneamento_feedback_validacao ORDER BY id`
  );
}

export async function listarEvidencias(runId: string, limite = 5000): Promise<Array<Record<string, unknown>>> {
  const top = topSeguro(limitarLinhas(limite, 5_000, TETO_EVIDENCIAS), TETO_EVIDENCIAS);
  return await (await db()).all(
    `SELECT ${top} tipo, severidade, origem_schema AS origemSchema, origem_tabela AS origemTabela, origem_campo AS origemCampo,
            processo_masked AS processoMasked, descricao, recomendacao, payload_json AS payloadJson
     FROM dq.saneamento_evidencias WHERE run_id = ? ORDER BY id`,
    [runId]
  );
}
