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
import type {
  IdempotencyProof,
  PersistenceProvider,
  SqlParam,
  TransactionOptions
} from "./persistenceProvider";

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

// ---------------------------------------------------------------------------
// Impersonacao por lote (piloto real)
// ---------------------------------------------------------------------------

const PADRAO_USUARIO_IMPERSONADO = /^[a-z][a-z0-9_]{2,60}$/;

/**
 * Prefixo que garante o contexto do usuario SEM LOGIN antes de cada lote.
 *
 * `IF USER_NAME() <> ...` torna o prefixo IDEMPOTENTE: no driver `msnodesqlv8`
 * o contexto de `EXECUTE AS` persiste na conexao do pool entre lotes, e
 * empilhar um `EXECUTE AS` por consulta estouraria o limite de aninhamento. Se
 * algo reverter o contexto, o proximo lote o restabelece; se ninguem
 * restabelecer, a conexao fica com a identidade do LOGIN, que no banco do
 * piloto so tem CONNECT e IMPERSONATE — nao le nem grava nada. As duas falhas
 * possiveis sao, portanto, fechadas.
 *
 * Nome validado por padrao estrito: ele entra no texto do SQL.
 */
export function prefixoImpersonacao(usuario: string): string {
  const nome = usuario.trim();
  if (nome === "") return "";
  if (!PADRAO_USUARIO_IMPERSONADO.test(nome)) {
    throw new AppError(
      "APP_DB_EXECUTAR_COMO_USUARIO invalido: use letras minusculas, digitos e '_' (3 a 61).",
      500,
      "APP_DB_IMPERSONACAO_INVALIDA"
    );
  }
  return `IF USER_NAME() <> N'${nome}' EXECUTE AS USER = N'${nome}';\n`;
}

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
 * como ASSERCAO de identidade - o runner de migration compara com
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

/** Retrato do ambiente medido NO SERVIDOR (nunca deduzido da configuracao). */
export type AmbienteAppDb = {
  database: string;
  instancia: string;
  login: string;
  ehSysadmin: boolean;
  ehDbOwner: boolean;
  podeCriarTabela: boolean;
};

/** Consulta o ambiente real da conexao. Pura leitura. */
export async function lerAmbienteAppDb(pool: sql.ConnectionPool): Promise<AmbienteAppDb> {
  const r = await pool.request().query<{
    databaseName: string;
    instancia: string | null;
    login: string;
    ehSysadmin: number;
    ehDbOwner: number;
    podeCriarTabela: number;
  }>(
    `SELECT DB_NAME() AS databaseName,
            CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)) AS instancia,
            SUSER_SNAME() AS login,
            CAST(IS_SRVROLEMEMBER('sysadmin') AS int) AS ehSysadmin,
            CAST(IS_MEMBER('db_owner') AS int) AS ehDbOwner,
            CAST(ISNULL(HAS_PERMS_BY_NAME(NULL, NULL, 'CREATE TABLE'), 0) AS int) AS podeCriarTabela`
  );
  const row = r.recordset?.[0];
  return {
    database: row?.databaseName ?? "",
    instancia: row?.instancia ?? "",
    login: row?.login ?? "",
    ehSysadmin: Number(row?.ehSysadmin ?? 0) === 1,
    ehDbOwner: Number(row?.ehDbOwner ?? 0) === 1,
    podeCriarTabela: Number(row?.podeCriarTabela ?? 0) === 1
  };
}

/**
 * Override do modo de operacao para os SCRIPTS ADMINISTRATIVOS.
 *
 * `env` e avaliado na importacao do modulo, entao um script nao consegue mudar
 * `process.env` a tempo (imports sao icados). Os scripts de migration/migracao
 * chamam esta funcao explicitamente. O servidor Fastify NUNCA a chama, e
 * `startupChecks` recusa iniciar o HTTP com `APP_DB_OPERATION_MODE=migrator`.
 */
let modoOverride: "runtime" | "migrator" | null = null;

export function usarModoMigrator(): void {
  modoOverride = "migrator";
}

export function modoDeOperacaoAtual(): "runtime" | "migrator" {
  return modoOverride ?? env.APP_DB_OPERATION_MODE;
}

/** Somente para testes. */
export function __resetModoOperacaoForTests(): void {
  modoOverride = null;
}

export type ExigenciasRuntime = {
  modo: "runtime" | "migrator";
  databaseEsperado: string;
  instanciaEsperada: string;
  /** Host/instancia da base institucional, para recusar coincidencia de alvo. */
  etcmHost: string;
  etcmDatabase: string;
};

/**
 * REGRA DE ALVO EXATO + MENOR PRIVILEGIO, avaliada contra o servidor.
 * PURA: recebe o ambiente medido e devolve as falhas. Testavel sem servidor.
 *
 * `runtime` e o modo do servidor HTTP: exige alvo exato e RECUSA identidade
 * privilegiada. `migrator` e exclusivo dos scripts administrativos.
 */
export function avaliarAmbienteAppDb(ambiente: AmbienteAppDb, exigencias: ExigenciasRuntime): string[] {
  const falhas: string[] = [];
  const igual = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

  // 1) Nunca a base institucional - vale nos DOIS modos.
  if (isReadOnlyInstitutionalDatabase(ambiente.database)) {
    falhas.push(`Conectado em '${ambiente.database}': a base institucional e SOMENTE LEITURA.`);
  }
  if (exigencias.etcmDatabase.trim() !== "" && igual(ambiente.database, exigencias.etcmDatabase)) {
    falhas.push(
      `O banco gravavel ('${ambiente.database}') coincide com o database configurado do etcm.`
    );
  }

  // 2) Alvo EXATO - vale nos dois modos.
  if (!igual(ambiente.database, exigencias.databaseEsperado)) {
    falhas.push(`Banco '${ambiente.database}' difere do esperado '${exigencias.databaseEsperado}'.`);
  }
  if (exigencias.instanciaEsperada.trim() !== "" && !igual(ambiente.instancia, exigencias.instanciaEsperada)) {
    falhas.push(`Instancia '${ambiente.instancia}' difere da esperada '${exigencias.instanciaEsperada}'.`);
  }

  // 3) Menor privilegio - SO no modo runtime.
  if (exigencias.modo === "runtime") {
    if (ambiente.ehSysadmin) {
      falhas.push(
        "Identidade conectada e SYSADMIN. O runtime do MVP nao pode rodar com sysadmin " +
          "(ADR-020 Fase 6). Use um terminal NAO elevado ou uma conta dedicada."
      );
    }
    if (ambiente.ehDbOwner) {
      falhas.push("Identidade conectada e db_owner no banco do MVP: menor privilegio violado.");
    }
    if (ambiente.podeCriarTabela) {
      falhas.push("Identidade conectada possui CREATE TABLE (DDL): o runtime nao pode ter DDL.");
    }
  }

  return falhas;
}

/**
 * Guarda executada IMEDIATAMENTE apos conectar e ANTES de o pool ser publicado.
 * Se reprovar, fecha a conexao e lanca - nenhum consumidor chega a ver o pool.
 */
export async function assertRuntimeAppDbEnvironment(pool: sql.ConnectionPool): Promise<AmbienteAppDb> {
  const ambiente = await lerAmbienteAppDb(pool);
  const falhas = avaliarAmbienteAppDb(ambiente, {
    modo: modoDeOperacaoAtual(),
    databaseEsperado: env.APP_DB_DATABASE,
    instanciaEsperada: env.APP_DB_INSTANCE,
    etcmHost: env.SQLSERVER_HOST,
    etcmDatabase: env.SQLSERVER_DATABASE
  });

  if (falhas.length > 0) {
    await pool.close(); // nunca publicar um pool reprovado
    throw new AppError(
      `Conexao ao banco do MVP RECUSADA (modo ${modoDeOperacaoAtual()}): ${falhas.join(" | ")}`,
      500,
      "APP_DB_RUNTIME_ENVIRONMENT_REJECTED"
    );
  }
  return ambiente;
}

/**
 * Com impersonacao ligada, prova no SERVIDOR que ela funciona e que o contexto
 * resultante e de menor privilegio. Falha fechada: sem IMPERSONATE concedido,
 * ou com o usuario impersonado sendo dono do banco ou tendo DDL, o pool nao e
 * publicado.
 */
export async function assertImpersonacaoEfetiva(pool: sql.ConnectionPool): Promise<void> {
  const usuario = env.APP_DB_EXECUTAR_COMO_USUARIO.trim();
  if (usuario === "") return;
  let linha: { u: string; dbo: number; ddl: number } | undefined;
  try {
    const r = await pool.request().query<{ u: string; dbo: number; ddl: number }>(
      `${prefixoImpersonacao(usuario)}SELECT USER_NAME() AS u, CAST(IS_MEMBER('db_owner') AS int) AS dbo,
              CAST(ISNULL(HAS_PERMS_BY_NAME(NULL, NULL, 'CREATE TABLE'), 0) AS int) AS ddl`
    );
    linha = r.recordset?.[0];
  } catch (erro) {
    await pool.close();
    throw new AppError(
      `Impersonacao do usuario '${usuario}' RECUSADA pelo banco: ${erro instanceof Error ? erro.name : "erro"}. ` +
        "O login do processo precisa de IMPERSONATE sobre esse usuario (ver scripts/piloto-real).",
      500,
      "APP_DB_IMPERSONACAO_RECUSADA"
    );
  }
  const falhas: string[] = [];
  if (!linha || String(linha.u).toLowerCase() !== usuario.toLowerCase()) falhas.push("contexto nao mudou");
  if (Number(linha?.dbo ?? 1) === 1) falhas.push("usuario impersonado e db_owner");
  if (Number(linha?.ddl ?? 1) === 1) falhas.push("usuario impersonado tem CREATE TABLE");
  if (falhas.length > 0) {
    await pool.close();
    throw new AppError(
      `Impersonacao do usuario '${usuario}' reprovada: ${falhas.join("; ")}.`,
      500,
      "APP_DB_IMPERSONACAO_REPROVADA"
    );
  }
}

export async function getAppDbPool(): Promise<sql.ConnectionPool> {
  if (appPool?.connected) return appPool;
  const mod = getMssqlModule();
  const candidate = new mod.ConnectionPool(buildAppDbConfig());
  const conectado = await candidate.connect();
  // Valida ANTES de publicar em `appPool`.
  const ambiente = await assertRuntimeAppDbEnvironment(conectado);
  await assertImpersonacaoEfetiva(conectado);
  appPool = conectado;
  logger.info(
    `Pool gravavel do MVP conectado (database=${ambiente.database}, instancia=${ambiente.instancia}, ` +
      `modo=${modoDeOperacaoAtual()}).`
  );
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
    /** Dentro de transacao NAO ha retry por instrucao: o retry e da UNIDADE inteira. */
    private readonly dentroDeTransacao = false
  ) {}

  /**
   * Execucao BASE - sem nenhum retry. Todo retry e decidido pelos metodos
   * publicos, que sabem se a operacao pode ou nao ser repetida.
   */
  private async executarUmaVez<T>(sqlText: string, params: SqlParam[]): Promise<sql.IResult<T>> {
    const { text, total } = toNamedParameters(sqlText);
    if (total !== params.length) {
      throw new AppError(
        `Numero de parametros incompativel: a consulta espera ${total} e recebeu ${params.length}.`,
        500,
        "APP_DB_PARAM_MISMATCH"
      );
    }
    const request = novaRequest(this.mod, this.executor);
    params.forEach((valor, indice) => {
      request.input(`${PARAM_PREFIX}${indice}`, valor);
    });
    (request as sql.Request & { timeout?: number }).timeout = env.SQLSERVER_REQUEST_TIMEOUT_MS;
    // Sem `?` no prefixo: a contagem de parametros acima continua exata.
    return request.query<T>(prefixoImpersonacao(env.APP_DB_EXECUTAR_COMO_USUARIO) + text);
  }

  /**
   * LEITURA com retry. Repetir um `SELECT` e seguro por definicao: nao ha efeito
   * colateral, entao um deadlock ou timeout pode ser reexecutado.
   */
  private async executeRead<T>(sqlText: string, params: SqlParam[]): Promise<sql.IResult<T>> {
    return this.comRetry(() => this.executarUmaVez<T>(sqlText, params), "leitura");
  }

  /**
   * ESCRITA **sem retry**, sempre.
   *
   * Este e o ponto central da correcao: um `INSERT`/`UPDATE`/`DELETE` que falha
   * de forma AMBIGUA (o servidor confirmou, mas a resposta se perdeu por timeout
   * ou queda de conexao) nao pode ser reexecutado - repetir duplicaria a linha
   * ou reaplicaria o efeito. Quem precisar de repeticao usa `runIdempotent`
   * (com prova) ou `transaction(..., { retryOnTransient: true })`.
   */
  private async executeWrite<T>(sqlText: string, params: SqlParam[]): Promise<sql.IResult<T>> {
    return this.executarUmaVez<T>(sqlText, params);
  }

  /** Envolve uma operacao SEGURA DE REPETIR na politica de retry. */
  private async comRetry<T>(operacao: () => Promise<T>, rotulo: string): Promise<T> {
    const tentativas = this.dentroDeTransacao ? 1 : MAX_TENTATIVAS;
    let ultimo: unknown = null;
    for (let tentativa = 1; tentativa <= tentativas; tentativa += 1) {
      try {
        return await operacao();
      } catch (error) {
        ultimo = error;
        if (!isTransientSqlError(error) || tentativa === tentativas) break;
        // Log SEM parametros nem SQL (podem conter hash/mascara): so metadados.
        logger.warn(
          `Erro transitorio no banco do MVP em ${rotulo} (tentativa ${tentativa}/${tentativas}); reexecutando.`
        );
        await esperar(50 * 2 ** (tentativa - 1));
      }
    }
    throw ultimo;
  }

  async get<T = Record<string, unknown>>(sqlText: string, params: SqlParam[] = []): Promise<T | undefined> {
    assertNoSelectStar(sqlText);
    const r = await this.executeRead<T>(sqlText, params);
    return r.recordset?.[0];
  }

  async all<T = Record<string, unknown>>(sqlText: string, params: SqlParam[] = []): Promise<T[]> {
    assertNoSelectStar(sqlText);
    const r = await this.executeRead<T>(sqlText, params);
    return r.recordset ?? [];
  }

  /** ESCRITA comum: executada UMA vez. Nunca repetida automaticamente. */
  async run(sqlText: string, params: SqlParam[] = []): Promise<void> {
    await this.executeWrite(sqlText, params);
  }

  /**
   * ESCRITA repetivel - somente com prova de idempotencia.
   * A prova nao e verificada pelo runtime (nao ha como): ela existe para forcar
   * a decisao a ser explicita, revisavel e documentada no ponto de chamada.
   */
  async runIdempotent(sqlText: string, params: SqlParam[], prova: IdempotencyProof): Promise<void> {
    if (!prova || typeof prova.kind !== "string") {
      throw new AppError(
        "runIdempotent exige prova de idempotencia explicita (unique-constraint, operation-id ou naturally-idempotent).",
        500,
        "APP_DB_IDEMPOTENCY_PROOF_MISSING"
      );
    }
    await this.comRetry(() => this.executarUmaVez(sqlText, params), `escrita idempotente (${prova.kind})`);
  }

  async runMany(statements: Array<{ sql: string; params?: SqlParam[] }>): Promise<void> {
    await this.transaction(async (tx) => {
      for (const s of statements) {
        await tx.run(s.sql, s.params ?? []);
      }
    });
  }

  async transaction<T>(
    work: (tx: PersistenceProvider) => Promise<T>,
    options: TransactionOptions = {}
  ): Promise<T> {
    if (this.dentroDeTransacao) {
      // Transacao aninhada: reaproveita a corrente (SQL Server nao tem transacao real aninhada).
      return work(this);
    }

    const executarUnidade = async (): Promise<T> => {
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
    };

    // Retry da UNIDADE INTEIRA (nunca de uma instrucao isolada ja parcialmente
    // confirmada): o deadlock aborta a transacao no servidor, entao reexecutar
    // do zero e seguro - desde que `work` seja reexecutavel, o que e opt-in.
    if (!options.retryOnTransient) return executarUnidade();
    return this.comRetry(executarUnidade, "transacao");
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
