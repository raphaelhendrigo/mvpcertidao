import fs from "node:fs";
import path from "node:path";
import { env, resolveFromProject } from "../config/env";
import { redactSensitiveDocuments } from "./redact";

// LOG_DIR: o piloto real grava fora da release, no diretorio de runtime com ACL restrita.
const logDir = resolveFromProject(env.LOG_DIR);
const logPath = path.join(logDir, "app.log");

function ensureLogDir(): void {
  fs.mkdirSync(logDir, { recursive: true });
}

/**
 * Profundidade maxima ao desenrolar `error.cause`. Uma cadeia de causas pode ser
 * circular (`a.cause = b; b.cause = a`), e desenrolar sem teto trava o logger —
 * justamente no caminho de diagnostico de falha.
 */
const MAX_PROFUNDIDADE_CAUSA = 5;

/**
 * Converte um valor em algo que `JSON.stringify` preserve.
 *
 * MOTIVO (encontrado em execucao): `JSON.stringify(new Error("x"))` devolve
 * `"{}"` — `name`, `message` e `stack` NAO sao enumeraveis. Na pratica, uma
 * falha fatal de inicializacao era registrada como
 * `{"statusCode":409,"code":"APP_SQLITE_WRITE_LOCK_HELD"}`: o codigo sobrevivia,
 * a FRASE que explica o que fazer desaparecia. O operador recebia um codigo e
 * nenhuma instrucao.
 *
 * Preserva as propriedades proprias (e o que `AppError` acrescenta) e desenrola
 * `cause`, que e onde o driver do banco deixa o erro original.
 */
function normalizeLogValue(value: unknown, profundidade = 0): unknown {
  if (value instanceof Error) {
    const base: Record<string, unknown> = {
      // O espalhamento vem PRIMEIRO: `statusCode`/`code` de AppError e afins sao
      // proprias e enumeraveis. `name` e `message` sao definidos DEPOIS para que
      // sempre vencam — um erro com `message` proprio nao pode apagar a frase.
      ...value,
      name: value.name,
      message: value.message
    };
    if (value.stack) base.stack = value.stack;
    if (value.cause !== undefined && profundidade < MAX_PROFUNDIDADE_CAUSA) {
      base.cause = normalizeLogValue(value.cause, profundidade + 1);
    }
    return base;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeLogValue(item, profundidade));
  }
  return value;
}

export function sanitizeForLog(value: unknown): string {
  const normalized = normalizeLogValue(value);
  const text = typeof normalized === "string" ? normalized : JSON.stringify(normalized);
  return redactSensitiveDocuments(text ?? "undefined")
    .replace(/([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, "[email]")
    .replace(/password["'=:\s]+[^",}\s]+/gi, "password=[redacted]")
    .replace(/senha["'=:\s]+[^",}\s]+/gi, "senha=[redacted]")
    // Piloto real: pseudonimos (`cnpj_hash`, `nome_hash` — SHA-256 em hex) e numeros
    // de processo, inclusive mascarados (`TC/****12/2019`), tambem nao vao a log.
    .replace(/(?<![0-9A-Fa-f])[0-9A-Fa-f]{64}(?![0-9A-Fa-f])/g, "[hash]")
    .replace(/\b[A-Za-z]{2,4}\s*\/\s*[0-9*]{4,8}\s*\/\s*\d{4}\b/g, "[processo]");
}

/**
 * Resumo de UMA LINHA do metadado, para o console.
 *
 * O arquivo recebe o objeto inteiro (com `stack`); o console recebe o que basta
 * para agir: nome, frase e codigo. Sem isto, `logger.error(msg, erro)` imprimia
 * SO a mensagem generica no terminal — que e onde o operador esta olhando
 * quando o servico nao sobe.
 */
export function summarizeMetaForConsole(meta: unknown): string {
  const normalized = normalizeLogValue(meta);
  if (normalized === null || normalized === undefined) return "";
  if (typeof normalized !== "object") return sanitizeForLog(normalized);

  const obj = normalized as Record<string, unknown>;
  const partes: string[] = [];
  const frase = typeof obj.message === "string" ? obj.message : "";
  if (frase) partes.push(frase);
  if (typeof obj.code === "string" && obj.code) partes.push(`code=${obj.code}`);
  if (typeof obj.statusCode === "number") partes.push(`status=${obj.statusCode}`);
  // Sem `message` proprio (metadado comum, nao erro): devolve o objeto inteiro.
  if (partes.length === 0) return sanitizeForLog(normalized);

  const causa = obj.cause as Record<string, unknown> | undefined;
  if (causa && typeof causa === "object" && typeof causa.message === "string" && causa.message) {
    partes.push(`causa: ${causa.message}`);
  }
  return sanitizeForLog(partes.join(" | "));
}

// A implementacao vive em `redact.ts` (sem dependencias). Reexportado aqui para
// nao quebrar os consumidores que ja importavam de `logger`.
export { redactSensitiveDocuments } from "./redact";

function write(level: "info" | "warn" | "error", message: string, meta?: unknown): void {
  ensureLogDir();
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    message: sanitizeForLog(message),
    meta: meta === undefined ? undefined : sanitizeForLog(meta)
  });
  fs.appendFileSync(logPath, `${line}\n`, "utf8");

  // O console recebe o RESUMO do metadado em warn/error. Antes ele recebia so a
  // mensagem, e uma falha fatal aparecia no terminal sem nenhuma causa.
  const resumo = level === "info" || meta === undefined ? "" : summarizeMetaForConsole(meta);
  const consoleLine = resumo
    ? `[${level}] ${sanitizeForLog(message)} ${resumo}`
    : `[${level}] ${sanitizeForLog(message)}`;
  if (level === "error") console.error(consoleLine);
  else if (level === "warn") console.warn(consoleLine);
  else console.info(consoleLine);
}

export const logger = {
  info: (message: string, meta?: unknown) => write("info", message, meta),
  warn: (message: string, meta?: unknown) => write("warn", message, meta),
  error: (message: string, meta?: unknown) => write("error", message, meta)
};
