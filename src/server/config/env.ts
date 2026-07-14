import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ quiet: true });

const boolFromString = (defaultValue: "true" | "false") =>
  z
    .string()
    .default(defaultValue)
    .transform((value) => ["1", "true", "yes", "sim"].includes(value.toLowerCase()));

const envSchema = z.object({
  APP_ENV: z.string().default("development"),
  APP_HOST: z.string().default("0.0.0.0"),
  APP_PORT: z.coerce.number().int().positive().default(8081),
  APP_BASE_URL: z.string().url().default("http://localhost:8081"),
  APP_DEMO_MODE: z.enum(["auto", "true", "false"]).default("auto"),
  // Aliases explicitos exigidos pelo escopo do MVP. ENABLE_MOCK_DATA=true forca modo demo
  // (sem conexao real). ENABLE_REAL_DB=false tambem forca demo. LOG_LEVEL e informativo.
  ENABLE_MOCK_DATA: boolFromString("false"),
  ENABLE_REAL_DB: boolFromString("true"),
  // Fontes financeiras complementares (SIS.Divida, etce.multa[s], ...):
  // camada adaptavel com descoberta de metadados; desligar se NTI orientar.
  ENABLE_FINANCIAL_SOURCES: boolFromString("true"),
  // ------------------------------------------------------------------
  // Frente de saneamento (docs/saneamento). A base etcm e SOMENTE leitura;
  // escrita apenas no SQLite local e em data/saneamento/. O banco/schema
  // paralelo (SANEAMENTO_SQLSERVER_*) e fase futura condicionada a
  // autorizacao formal do DBA — por padrao fica vazio e NAO e usado.
  // ------------------------------------------------------------------
  ENABLE_SANEAMENTO_LAYER: boolFromString("false"),
  SANEAMENTO_SOURCE: z.enum(["sqlite", "mock"]).default("sqlite"),
  SANEAMENTO_SQLSERVER_DATABASE: z.string().default(""),
  SANEAMENTO_SQLSERVER_SCHEMA: z.string().default("certidoes_saneamento"),
  SANEAMENTO_BATCH_SIZE: z.coerce.number().int().positive().default(500),
  SANEAMENTO_MAX_ROWS: z.coerce.number().int().positive().default(10000),
  SANEAMENTO_DRY_RUN: boolFromString("true"),
  SANEAMENTO_ALLOW_REAL_RUN: boolFromString("false"),
  // ------------------------------------------------------------------
  // Corte temporal FIXO da certidao de PJ (REGRA_OPERACIONAL_MVP definida
  // com o DBA em 2026-07): transitos em julgado sao comparados com esta
  // data fixa (inclusive), NUNCA com "hoje - 8 anos" (janela movel).
  // Mudanca futura exige nova versao de regra + auditoria (doc
  // docs/pendencias-regra-negocio.md).
  // ------------------------------------------------------------------
  CERTIDAO_CNPJ_CUTOFF_DATE: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Formato esperado: YYYY-MM-DD")
    .default("2018-08-19"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  SQLSERVER_HOST: z.string().default(""),
  SQLSERVER_PORT: z.coerce.number().int().positive().default(1433),
  SQLSERVER_DATABASE: z.string().default(""),
  SQLSERVER_ENCRYPT: boolFromString("true"),
  SQLSERVER_TRUST_SERVER_CERTIFICATE: boolFromString("true"),
  SQLSERVER_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  SQLSERVER_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  SQLSERVER_AUTH_MODE: z.enum(["sql", "windows"]).default("sql"),
  SQLSERVER_ODBC_DRIVER: z.string().default("ODBC Driver 18 for SQL Server"),
  SQLSERVER_USER: z.string().default(""),
  SQLSERVER_PASSWORD: z.string().default(""),
  SQLSERVER_DOMAIN: z.string().default(""),
  SQLSERVER_READONLY: boolFromString("true"),
  SQLITE_PATH: z.string().default("./data/app.sqlite"),
  AUDIT_HASH_SALT: z.string().min(8).default("trocar-este-valor"),
  SESSION_SECRET: z.string().min(8).default("trocar-este-valor"),
  ADMIN_INITIAL_USER: z.string().min(1).default("admin"),
  ADMIN_INITIAL_PASSWORD: z.string().min(8).default("trocar-esta-senha"),
  SECURITY_CORS_ORIGIN: z.string().default("http://localhost:8081"),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().positive().default(15)
});

export const env = envSchema.parse(process.env);

export const appVersion = "0.1.0";
export const buildDate = new Date().toISOString();

export function resolveFromProject(relativeOrAbsolute: string): string {
  return path.isAbsolute(relativeOrAbsolute)
    ? relativeOrAbsolute
    : path.resolve(process.cwd(), relativeOrAbsolute);
}

export function shouldUseDemoMode(): boolean {
  // Aliases explicitos tem prioridade: mock ligado OU banco real desligado => demo.
  if (env.ENABLE_MOCK_DATA) return true;
  if (!env.ENABLE_REAL_DB) return true;
  if (env.APP_DEMO_MODE === "true") return true;
  if (env.APP_DEMO_MODE === "false") return false;

  if (env.SQLSERVER_AUTH_MODE === "sql") {
    return !env.SQLSERVER_HOST || !env.SQLSERVER_DATABASE || !env.SQLSERVER_USER || !env.SQLSERVER_PASSWORD;
  }

  return !env.SQLSERVER_HOST || !env.SQLSERVER_DATABASE;
}

export function isPlaceholderSecret(value: string): boolean {
  return value.startsWith("trocar-") || value === "change-me-now";
}
