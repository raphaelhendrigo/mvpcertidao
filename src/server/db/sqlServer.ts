import { createRequire } from "node:module";
import sql from "mssql";
import { env, shouldUseDemoMode } from "../config/env";
import { AppError } from "../utils/errors";
import { logger } from "../utils/logger";

type MssqlModule = typeof sql;

let pool: sql.ConnectionPool | null = null;
let failures = 0;
let circuitOpenUntil = 0;

const MAX_FAILURES = 3;
const CIRCUIT_MS = 60_000;
const FORBIDDEN_SQL =
  /\b(INSERT|UPDATE|DELETE|MERGE|TRUNCATE|DROP|ALTER|CREATE|EXEC|EXECUTE|GRANT|REVOKE|DENY|BACKUP|RESTORE|DBCC|USE)\b/i;
const SELECT_INTO_SQL = /\bSELECT\b[\s\S]*\bINTO\b/i;

/**
 * Defesa em profundidade para a replica. A base `etcm` e SEMPRE somente
 * leitura, ainda que uma flag local seja alterada por engano. Em bancos
 * paralelos explicitamente autorizados, SQLSERVER_READONLY continua sendo o
 * controle de configuracao.
 */
export function assertReadOnly(query: string): void {
  const baseEtcm = env.SQLSERVER_DATABASE.trim().toLowerCase() === "etcm";
  if (!baseEtcm && !env.SQLSERVER_READONLY) return;
  if (FORBIDDEN_SQL.test(query) || SELECT_INTO_SQL.test(query)) {
    throw new AppError("Operacao SQL bloqueada: o MVP e somente leitura.", 400, "SQL_NOT_READONLY");
  }
}

function getMssqlModule(): MssqlModule {
  if (env.SQLSERVER_AUTH_MODE !== "windows") return sql;

  try {
    const require = createRequire(__filename);
    return require("mssql/msnodesqlv8") as MssqlModule;
  } catch {
    throw new AppError(
      "Windows Auth requer o pacote msnodesqlv8 e Microsoft ODBC Driver 18 for SQL Server instalados nesta VM. Use SQLSERVER_AUTH_MODE=sql ou instale os drivers.",
      503,
      "WINDOWS_AUTH_DRIVER_MISSING"
    );
  }
}

function buildSqlConfig(): sql.config {
  if (shouldUseDemoMode()) {
    throw new AppError("Modo demonstracao ativo ou credenciais SQL Server ausentes.", 503, "SQL_DEMO_MODE");
  }

  if (env.SQLSERVER_AUTH_MODE === "sql") {
    return {
      server: env.SQLSERVER_HOST,
      port: env.SQLSERVER_PORT,
      database: env.SQLSERVER_DATABASE,
      user: env.SQLSERVER_USER,
      password: env.SQLSERVER_PASSWORD,
      connectionTimeout: env.SQLSERVER_CONNECTION_TIMEOUT_MS,
      requestTimeout: env.SQLSERVER_REQUEST_TIMEOUT_MS,
      pool: {
        max: 5,
        min: 0,
        idleTimeoutMillis: 30_000
      },
      options: {
        encrypt: env.SQLSERVER_ENCRYPT,
        trustServerCertificate: env.SQLSERVER_TRUST_SERVER_CERTIFICATE,
        appName: "MVP Certidoes eTCM",
        readOnlyIntent: true
      }
    };
  }

  const encrypt = env.SQLSERVER_ENCRYPT ? "yes" : "no";
  const trust = env.SQLSERVER_TRUST_SERVER_CERTIFICATE ? "yes" : "no";
  const driver = env.SQLSERVER_ODBC_DRIVER;
  const userPart = env.SQLSERVER_USER
    ? `;UID=${env.SQLSERVER_DOMAIN ? `${env.SQLSERVER_DOMAIN}\\` : ""}${env.SQLSERVER_USER};PWD=${env.SQLSERVER_PASSWORD}`
    : ";Trusted_Connection=Yes";

  return {
    server: env.SQLSERVER_HOST,
    database: env.SQLSERVER_DATABASE,
    driver: "msnodesqlv8",
    connectionString: `Driver={${driver}};Server=tcp:${env.SQLSERVER_HOST},${env.SQLSERVER_PORT};Database=${env.SQLSERVER_DATABASE}${userPart};Encrypt=${encrypt};TrustServerCertificate=${trust};ApplicationIntent=ReadOnly;`,
    connectionTimeout: env.SQLSERVER_CONNECTION_TIMEOUT_MS,
    requestTimeout: env.SQLSERVER_REQUEST_TIMEOUT_MS,
    pool: {
      max: 5,
      min: 0,
      idleTimeoutMillis: 30_000
    }
  } as sql.config;
}

export async function getSqlPool(): Promise<sql.ConnectionPool> {
  if (Date.now() < circuitOpenUntil) {
    throw new AppError("Circuit breaker do SQL Server aberto temporariamente.", 503, "SQL_CIRCUIT_OPEN");
  }

  if (pool?.connected) return pool;

  const module = getMssqlModule();
  try {
    const candidate = new module.ConnectionPool(buildSqlConfig());
    pool = await candidate.connect();
    failures = 0;
    logger.info("Conexao SQL Server estabelecida.");
    return pool;
  } catch (error) {
    failures += 1;
    if (failures >= MAX_FAILURES) {
      circuitOpenUntil = Date.now() + CIRCUIT_MS;
    }
    pool = null;
    logger.warn("Falha ao conectar no SQL Server.", error);
    throw error;
  }
}

export async function executeReadOnlyQuery<T>(
  query: string,
  bind: (request: sql.Request) => sql.Request = (request) => request
): Promise<T[]> {
  assertReadOnly(query);
  const activePool = await getSqlPool();
  const request = bind(activePool.request());
  (request as sql.Request & { timeout?: number }).timeout = env.SQLSERVER_REQUEST_TIMEOUT_MS;
  const result = await request.query<T>(query);
  return result.recordset ?? [];
}

export async function testSqlConnection(): Promise<{ ok: boolean; message: string; mode: string; server: string }> {
  if (shouldUseDemoMode()) {
    return {
      ok: false,
      message: "Modo demonstracao ativo ou credenciais SQL Server ausentes.",
      mode: env.SQLSERVER_AUTH_MODE,
      server: env.SQLSERVER_HOST
    };
  }

  try {
    await executeReadOnlyQuery("SELECT 1 AS ok");
    return { ok: true, message: "Conexao SQL Server OK.", mode: env.SQLSERVER_AUTH_MODE, server: env.SQLSERVER_HOST };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha desconhecida no SQL Server.";
    return { ok: false, message, mode: env.SQLSERVER_AUTH_MODE, server: env.SQLSERVER_HOST };
  }
}

export function getSqlServerDiagnostic(): Record<string, unknown> {
  return {
    host: env.SQLSERVER_HOST,
    port: env.SQLSERVER_PORT,
    database: env.SQLSERVER_DATABASE,
    authMode: env.SQLSERVER_AUTH_MODE,
    readonly: env.SQLSERVER_READONLY,
    demoModeEffective: shouldUseDemoMode(),
    circuitOpenUntil: circuitOpenUntil ? new Date(circuitOpenUntil).toISOString() : null,
    failures
  };
}

export async function closeSqlPool(): Promise<void> {
  if (pool) {
    await pool.close();
    pool = null;
  }
}
