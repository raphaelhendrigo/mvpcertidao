import fs from "node:fs";
import path from "node:path";
import { resolveFromProject } from "../config/env";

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

/**
 * Redacao reutilizavel por logs e previews vindos de campos legados.
 *
 * Cobre os DOIS formatos de CNPJ (FT §2.5 / IN RFB 2.229-2024):
 *   - NUMERICO:      14 digitos, com ou sem mascara;
 *   - ALFANUMERICO:  12 posicoes A-Z/0-9 + 2 digitos verificadores numericos.
 *
 * O formato alfanumerico entra em producao em 2026 e NAO era redigido: um CNPJ
 * como `AB.CDE.F12/3456-78` passava intacto para o log. Como o MVP ja aceita e
 * valida esse formato, a redacao precisa acompanhar.
 */
export function redactSensitiveDocuments(value: string): string {
  return (
    value
      // CNPJ numerico primeiro, para que seus 14 digitos nao sejam
      // parcialmente tratados como outro documento.
      .replace(/(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g, "[cnpj]")
      // CNPJ alfanumerico: exige ao menos UMA letra na base (o caso puramente
      // numerico ja foi tratado acima) para nao redigir numeros quaisquer.
      .replace(
        /(?<![A-Z0-9])(?=[A-Z0-9]{0,11}[A-Z])[A-Z0-9]{2}\.?[A-Z0-9]{3}\.?[A-Z0-9]{3}\/?[A-Z0-9]{4}-?\d{2}(?![A-Z0-9])/g,
        "[cnpj]"
      )
      .replace(/(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g, "[cpf]")
  );
}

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
