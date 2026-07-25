/**
 * PROVIDER DE PERSISTENCIA EM SQL SERVER (AF-13 / ADR-020, Fase 8).
 *
 * Banco GRAVAVEL PROPRIO do MVP (instancia local `MVPCERTIDOES`, banco
 * `mvp_certidoes_lab`). NAO tem qualquer relacao com a base institucional
 * `etcm`, que permanece REMOTA e SOMENTE LEITURA em `src/server/db/sqlServer.ts`.
 *
 * DOIS POOLS SEPARADOS, por construcao (modulos distintos, configuracoes
 * distintas, credenciais distintas):
 *   - ETCM_READONLY_POOL -> src/server/db/sqlServer.ts   (leitura institucional)
 *   - APP_WRITABLE_POOL  -> este modulo                  (escrita propria)
 * Nao ha caminho de codigo que troque um pelo outro: cada modulo constroi o seu
 * a partir de variaveis de ambiente proprias (SQLSERVER_* x APP_DB_*), e as
 * guardas de `etcmGuard` recusam um alvo gravavel que colida com o `etcm`.
 *
 * Regras aplicadas (Fase 8): consultas SEMPRE parametrizadas (nunca concatenadas),
 * `SELECT *` proibido, transacoes explicitas, timeout, retry de erros transitorios
 * (deadlock/timeout) e logs sem parametros sensiveis.
 */

import { createRequire } from "node:module";
import type sql from "mssql";
import { env } from "../../config/env";
import { AppError } from "../../utils/errors";
import { logger } from "../../utils/logger";
import { assertAppTargetIsolated, isReadOnlyInstitutionalDatabase } from "./etcmGuard";
import type { PersistenceProvider, SqlParam } from "./persistenceProvider";

type MssqlModule = typeof sql;

/** Numeros de erro do SQL Server considerados TRANSITORIOS (vale reexecutar). */
export const TRANSIENT_ERROR_NUMBERS = new Set([
  1205, // deadlock victim
  1222, // lock request timeout
  40001, // serialization failure
  10928,
  10929, // resource governor
  40197,
  40501,
  40613, // servico indisponivel/ocupado
  4060, // banco indisponivel no momento
  233,
  64,
  10053,
  10054,
  10060 // falhas de transporte
]);

const TRANSIENT_CODES = new Set(["ETIMEOUT", "ESOCKET", "ECONNCLOSED", "ECONNRESET"]);

export const MAX_TENTATIVAS = 3;

/** true se o erro merece nova tentativa (deadlock, timeout, transporte). */
export function isTransientSqlError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { number?: unknown; code?: unknown; originalError?: unknown };
  if (typeof e.number === "number" && TRANSIENT_ERROR_NUMBERS.has(e.number)) return true;
  if (typeof e.code === "string" && TRANSIENT_CODES.has(e.code)) return true;
  if (e.originalError && e.originalError !== error) return isTransientSqlError(e.originalError);
  return false;
}

/**
 * Prefixo dos parametros gerados.
 *
 * NAO usar `@p<N>`: o `msnodesqlv8` declara internamente os seus proprios
 * parametros como `@p1`, `@p2`, ... e a colisao faz o SQL Server recusar o lote
 * com "O nome da variavel '@p1' ja foi declarado" (verificado em execucao real).
 */
export const PARAM_PREFIX = "mvpP";

/**
 * Traduz placeholders posicionais `?` (contrato comum com o sql.js) para
 * parametros NOMEADOS do SQL Server (`@mvpP0`, `@mvpP1`, ...), ignorando `?`
 * dentro de literais e comentarios. Mantem os repositorios portateis entre os
 * providers e garante que NADA e concatenado na query.
 */
export function toNamedParameters(sqlText: string): { text: string; total: number } {
  let out = "";
  let i = 0;
  let total = 0;
  while (i < sqlText.length) {
    const c = sqlText[i];
    const next = sqlText[i + 1];
    if (c === "'") {
      const end = findClosingQuote(sqlText, i);
      out += sqlText.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    if (c === "[") {
      const end = sqlText.indexOf("]", i + 1);
      const stop = end === -1 ? sqlText.length - 1 : end;
      out += sqlText.slice(i, stop + 1);
      i = stop + 1;
      continue;
    }
    if (c === "-" && next === "-") {
      const end = sqlText.indexOf("\n", i);
      const stop = end === -1 ? sqlText.length : end;
      out += sqlText.slice(i, stop);
      i = stop;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = sqlText.indexOf("*/", i + 2);
      const stop = end === -1 ? sqlText.length : end + 2;
      out += sqlText.slice(i, stop);
      i = stop;
      continue;
    }
    if (c === "?") {
      out += `@${PARAM_PREFIX}${total}`;
      total += 1;
      i += 1;
      continue;
    }
    out += c;
    i += 1;
  }
  return { text: out, total };
}

function findClosingQuote(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === "'") {
      if (text[i + 1] === "'") {
        i += 2; // aspas escapadas ('')
        continue;
      }
      return i;
    }
    i += 1;
  }
  return text.length - 1;
}

const SELECT_STAR = /\bSELECT\s+(?:DISTINCT\s+|TOP\s*\(?\s*\d+\s*\)?\s+)*\*/i;

/** Recusa `SELECT *` (Fase 8): colunas devem ser explicitas. */
export function assertNoSelectStar(sqlText: string): void {
  if (SELECT_STAR.test(sqlText)) {
    throw new AppError(
      "Consulta com 'SELECT *' recusada: liste as colunas explicitamente (ADR-020, Fase 8).",
      500,
      "APP_DB_SELECT_STAR"
    );
  }
}

// ---------------------------------------------------------------------------
// Pool gravavel da aplicacao (APP_WRITABLE_POOL)
// ---------------------------------------------------------------------------

let appPool: sql.ConnectionPool | null = null;

function getMssqlModule(): MssqlModule {
  if (env.APP_DB_AUTH_MODE !== "windows") return require("mssql") as MssqlModule;
  try {
    const req = createRequire(__filename);
    return req("mssql/msnodesqlv8") as MssqlModule;
  } catch {
    throw new AppError(
      "APP_DB_AUTH_MODE=windows requer msnodesqlv8 + Microsoft ODBC Driver instalados. " +
        "Instale o driver ou use APP_DB_AUTH_MODE=sql.",
      503,
      "APP_DB_WINDOWS_AUTH_DRIVER_MISSING"
    );
  }
}

/**
 * Rotulo LEGIVEL da instancia (`host\instancia`), para logs e diagnostico.
 *
 * ATENCAO: NAO e usado para conectar. Como o SQL Browser fica DESABILITADO (plano
 * de instalacao), a resolucao por nome de instancia nao funciona: a conexao usa
 * SEMPRE `tcp:host,porta` (porta estatica 14333). `APP_DB_INSTANCE` serve apenas
 * como ASSERCAO de identidade — o runner de migration compara com
 * SERVERPROPERTY('InstanceName') e aborta se divergir.
 */
export function buildServerName(host: string, instance: string): string {
  return instance.trim() === "" ? host.trim() : `${host.trim()}\\${instance.trim()}`;
}

export function buildAppDbConfig(): sql.config {
  // Guarda ANTES de qualquer conexao: o alvo gravavel nao pode ser/colidir com etcm.
  assertAppTargetIsolated(
    {
      host: env.APP_DB_HOST,
      instance: env.APP_DB_INSTANCE,
      database: env.APP_DB_DATABASE,
      user: env.APP_DB_USER
    },
    {
      host: env.SQLSERVER_HOST,
      instance: "",
      database: env.SQLSERVER_DATABASE,
      user: env.SQLSERVER_USER
    }
  );

  const base = {
    connectionTimeout: env.SQLSERVER_CONNECTION_TIMEOUT_MS,
    requestTimeout: env.SQLSERVER_REQUEST_TIMEOUT_MS,
    pool: { max: 8, min: 0, idleTimeoutMillis: 30_000 }
  };

  if (env.APP_DB_AUTH_MODE === "sql") {
    return {
      ...base,
      server: env.APP_DB_HOST,
      port: env.APP_DB_PORT,
      database: env.APP_DB_DATABASE,
      user: env.APP_DB_USER,
      password: env.APP_DB_PASSWORD,
      options: {
        encrypt: env.APP_DB_ENCRYPT,
        trustServerCertificate: env.APP_DB_TRUST_SERVER_CERTIFICATE,
        appName: "MVP Certidoes - app db"
        // NUNCA readOnlyIntent aqui: este pool e o GRAVAVEL do MVP.
      }
    } as sql.config;
  }

  const encrypt = env.APP_DB_ENCRYPT ? "yes" : "no";
  const trust = env.APP_DB_TRUST_SERVER_CERTIFICATE ? "yes" : "no";
  // Sempre por porta estatica: o SQL Browser esta desabilitado (ver buildServerName).
  const alvo = `tcp:${env.APP_DB_HOST},${env.APP_DB_PORT}`;

  return {
    ...base,
    server: env.APP_DB_HOST,
    database: env.APP_DB_DATABASE,
    driver: "msnodesqlv8",
    connectionString:
      `Driver={${env.APP_DB_ODBC_DRIVER}};Server=${alvo};Database=${env.APP_DB_DATABASE};` +
      `Trusted_Connection=Yes;Encrypt=${encrypt};TrustServerCertificate=${trust};` +
      "APP=MVP Certidoes - app db;"
  } as sql.config;
}

/**
 * Verificacao pos-conexao (defesa em profundidade): o banco realmente conectado
 * nao pode ser a base institucional, ainda que a configuracao tenha sido burlada.
 */
export async function assertConnectedDatabaseIsNotEtcm(pool: sql.ConnectionPool): Promise<string> {
  const r = await pool.request().query<{ db: string }>("SELECT DB_NAME() AS db");
  const atual = r.recordset?.[0]?.db ?? "";
  if (isReadOnlyInstitutionalDatabase(atual)) {
    await pool.close();
    throw new AppError(
      `Conexao gravavel aterrissou em '${atual}': a base institucional e SOMENTE LEITURA. Conexao encerrada.`,
      500,
      "APP_DB_TARGET_IS_ETCM"
    );
  }
  return atual;
}

export async function getAppDbPool(): Promise<sql.ConnectionPool> {
  if (appPool?.connected) return appPool;
  const mod = getMssqlModule();
  const candidate = new mod.ConnectionPool(buildAppDbConfig());
  const conectado = await candidate.connect();
  const dbName = await assertConnectedDatabaseIsNotEtcm(conectado);
  appPool = conectado;
  logger.info(`Pool gravavel do MVP conectado (database=${dbName}).`);
  return appPool;
}

export async function closeAppDbPool(): Promise<void> {
  if (appPool) {
    await appPool.close();
    appPool = null;
  }
}

// ---------------------------------------------------------------------------
// Implementacao do contrato PersistenceProvider
// ---------------------------------------------------------------------------

type Executor = Pick<sql.ConnectionPool, "request"> | sql.Transaction;

function novaRequest(mod: MssqlModule, executor: Executor): sql.Request {
  return executor instanceof (mod.Transaction as unknown as new () => sql.Transaction)
    ? new mod.Request(executor as sql.Transaction)
    : (executor as sql.ConnectionPool).request();
}

async function esperar(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export class SqlServerPersistenceProvider implements PersistenceProvider {
  readonly kind = "sqlserver" as const;

  constructor(
    private readonly mod: MssqlModule,
    private readonly executor: Executor,
    /** Dentro de transacao NAO ha retry automatico: o retry e da transacao inteira. */
    private readonly dentroDeTransacao = false
  ) {}

  private async executar<T>(sqlText: string, params: SqlParam[]): Promise<sql.IResult<T>> {
    const { text, total } = toNamedParameters(sqlText);
    if (total !== params.length) {
      throw new AppError(
        `Numero de parametros incompativel: a consulta espera ${total} e recebeu ${params.length}.`,
        500,
        "APP_DB_PARAM_MISMATCH"
      );
    }

    const tentativas = this.dentroDeTransacao ? 1 : MAX_TENTATIVAS;
    let ultimo: unknown = null;
    for (let tentativa = 1; tentativa <= tentativas; tentativa += 1) {
      try {
        const request = novaRequest(this.mod, this.executor);
        params.forEach((valor, indice) => {
          request.input(`${PARAM_PREFIX}${indice}`, valor);
        });
        (request as sql.Request & { timeout?: number }).timeout = env.SQLSERVER_REQUEST_TIMEOUT_MS;
        return await request.query<T>(text);
      } catch (error) {
        ultimo = error;
        if (!isTransientSqlError(error) || tentativa === tentativas) break;
        // Log SEM parametros (podem conter hash/mascara): apenas metadados.
        logger.warn(
          `Erro transitorio no banco do MVP (tentativa ${tentativa}/${tentativas}); reexecutando.`
        );
        await esperar(50 * 2 ** (tentativa - 1));
      }
    }
    throw ultimo;
  }

  async get<T = Record<string, unknown>>(sqlText: string, params: SqlParam[] = []): Promise<T | undefined> {
    assertNoSelectStar(sqlText);
    const r = await this.executar<T>(sqlText, params);
    return r.recordset?.[0];
  }

  async all<T = Record<string, unknown>>(sqlText: string, params: SqlParam[] = []): Promise<T[]> {
    assertNoSelectStar(sqlText);
    const r = await this.executar<T>(sqlText, params);
    return r.recordset ?? [];
  }

  async run(sqlText: string, params: SqlParam[] = []): Promise<void> {
    await this.executar(sqlText, params);
  }

  async runMany(statements: Array<{ sql: string; params?: SqlParam[] }>): Promise<void> {
    await this.transaction(async (tx) => {
      for (const s of statements) {
        await tx.run(s.sql, s.params ?? []);
      }
    });
  }

  async transaction<T>(work: (tx: PersistenceProvider) => Promise<T>): Promise<T> {
    if (this.dentroDeTransacao) {
      // Transacao aninhada: reaproveita a corrente (SQL Server nao tem transacao real aninhada).
      return work(this);
    }
    const pool = this.executor as sql.ConnectionPool;
    const tx = new this.mod.Transaction(pool);
    await tx.begin();
    try {
      const resultado = await work(new SqlServerPersistenceProvider(this.mod, tx, true));
      await tx.commit();
      return resultado;
    } catch (error) {
      try {
        await tx.rollback();
      } catch {
        /* rollback melhor esforco: a conexao pode ja ter caido */
      }
      throw error;
    }
  }

  async close(): Promise<void> {
    if (!this.dentroDeTransacao) await closeAppDbPool();
  }
}

/** Cria o provider conectado ao banco GRAVAVEL do MVP (APP_WRITABLE_POOL). */
export async function createSqlServerProvider(): Promise<SqlServerPersistenceProvider> {
  const mod = getMssqlModule();
  const pool = await getAppDbPool();
  return new SqlServerPersistenceProvider(mod, pool);
}
