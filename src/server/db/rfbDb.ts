/**
 * Pool SOMENTE LEITURA da base pública do CNPJ importada (`rfb_cnpj_AAAAMM`),
 * na instância local do projeto — nunca `etcm`, nunca o banco do piloto.
 *
 * Mesma forma de conexão do banco do piloto: autenticação Windows do processo
 * (rebaixado) por porta estática, com o login limitado a CONNECT + IMPERSONATE
 * e TODO lote começando por `EXECUTE AS USER = 'rfb_leitor'`, usuário SEM
 * LOGIN que só tem SELECT no esquema `rfb` (criado pelo importador).
 *
 * Só aceita SELECT (guarda textual) e só consulta parametrizada.
 */
import { createRequire } from "node:module";
import type sql from "mssql";
import { env } from "../config/env";
import { AppError } from "../utils/errors";
import { prefixoImpersonacao } from "./appDb/sqlServerProvider";

export const PADRAO_BANCO_RFB = /^rfb_cnpj_\d{6}$/;
const SO_LEITURA = /^\s*(WITH\b[\s\S]*?\bSELECT\b|SELECT\b)/i;
const PROIBIDO = /\b(INSERT|UPDATE|DELETE|MERGE|TRUNCATE|DROP|ALTER|CREATE|EXEC|EXECUTE|GRANT|REVOKE|DENY|BACKUP|RESTORE)\b/i;

let pool: sql.ConnectionPool | null = null;

/**
 * O driver msnodesqlv8 declara internamente @p1, @p2...: um parâmetro nosso chamado
 * "p1" colide ("variável @p1 já declarada") assim que a consulta tem dois ou mais.
 * Os chamadores escrevem @p0, @p1...; o lote enviado usa @rfbarg0, @rfbarg1...
 */
export function textoComParametrosRfb(texto: string): string {
  return texto.replace(/@p(\d+)\b/g, "@rfbarg$1");
}

export function bancoRfbConfigurado(): string | null {
  const b = env.RFB_BASE_LOCAL_BANCO.trim().toLowerCase();
  return PADRAO_BANCO_RFB.test(b) ? b : null;
}

async function obterPool(): Promise<sql.ConnectionPool> {
  if (pool?.connected) return pool;
  const banco = bancoRfbConfigurado();
  if (!banco) throw new AppError("Base local da Receita nao configurada.", 503, "RFB_LOCAL_NAO_CONFIGURADA");
  const mod = createRequire(__filename)("mssql/msnodesqlv8") as typeof sql;
  const host = env.APP_DB_HOST.trim() || "localhost";
  const candidato = new mod.ConnectionPool({
    server: host,
    database: banco,
    driver: "msnodesqlv8",
    connectionString:
      `Driver={${env.APP_DB_ODBC_DRIVER}};Server=tcp:${host},${env.APP_DB_PORT};Database=${banco};Trusted_Connection=Yes;` +
      `Encrypt=${env.APP_DB_ENCRYPT ? "yes" : "no"};TrustServerCertificate=${env.APP_DB_TRUST_SERVER_CERTIFICATE ? "yes" : "no"};` +
      "APP=MVP Certidoes - base RFB (leitura);",
    connectionTimeout: 10_000,
    requestTimeout: 15_000,
    pool: { max: 4, min: 0, idleTimeoutMillis: 30_000 }
  } as sql.config);
  const conectado = await candidato.connect();
  const r = await conectado.request().query<{ banco: string }>(`${prefixoImpersonacao(env.RFB_BASE_LOCAL_USUARIO_LEITOR)}SELECT DB_NAME() AS banco`);
  if ((r.recordset[0]?.banco ?? "").toLowerCase() !== banco) {
    await conectado.close();
    throw new AppError("Conexao da base RFB chegou em outro banco.", 500, "RFB_LOCAL_BANCO_DIVERGENTE");
  }
  pool = conectado;
  return pool;
}

/** Executa um SELECT parametrizado (parâmetros nomeados @p0, @p1...). */
export async function consultarRfb<T>(texto: string, parametros: Array<string | number | null> = []): Promise<T[]> {
  if (!SO_LEITURA.test(texto) || PROIBIDO.test(texto)) throw new AppError("Consulta nao permitida na base RFB.", 500, "RFB_LOCAL_SO_LEITURA");
  const p = await obterPool();
  const req = p.request();
  parametros.forEach((v, i) => req.input(`rfbarg${i}`, v));
  const r = await req.query<T>(prefixoImpersonacao(env.RFB_BASE_LOCAL_USUARIO_LEITOR) + textoComParametrosRfb(texto));
  return r.recordset ?? [];
}

export async function fecharRfbDb(): Promise<void> {
  if (pool) {
    await pool.close();
    pool = null;
  }
}
