import fs from "node:fs";
import path from "node:path";
import { resolveFromProject } from "../config/env";
import { redactSensitiveDocuments } from "./redact";

const logDir = resolveFromProject("./logs");
const logPath = path.join(logDir, "app.log");

function ensureLogDir(): void {
  fs.mkdirSync(logDir, { recursive: true });
}

export function sanitizeForLog(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return redactSensitiveDocuments(text)
    .replace(/([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, "[email]")
    .replace(/password["'=:\s]+[^",}\s]+/gi, "password=[redacted]")
    .replace(/senha["'=:\s]+[^",}\s]+/gi, "senha=[redacted]");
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
    meta: meta ? sanitizeForLog(meta) : undefined
  });
  fs.appendFileSync(logPath, `${line}\n`, "utf8");
  const consoleLine = `[${level}] ${sanitizeForLog(message)}`;
  if (level === "error") console.error(consoleLine);
  else if (level === "warn") console.warn(consoleLine);
  else console.info(consoleLine);
}

export const logger = {
  info: (message: string, meta?: unknown) => write("info", message, meta),
  warn: (message: string, meta?: unknown) => write("warn", message, meta),
  error: (message: string, meta?: unknown) => write("error", message, meta)
};
