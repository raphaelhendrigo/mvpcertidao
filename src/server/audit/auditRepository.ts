/**
 * TRILHA DE AUDITORIA — convertida ao contrato assincrono (corte de provider).
 *
 * SQL em T-SQL, o dialeto canonico e o destino do corte (`audit.audit_logs`,
 * `TOP (n)`). Enquanto o motor for `sql.js`, a ponte `tsqlParaSqlite` reescreve.
 *
 * APPEND-ONLY. Este modulo so faz INSERT e SELECT. Nao ha `UPDATE` nem `DELETE`
 * aqui, e nao pode haver: a migration `0002` aplica `DENY UPDATE, DELETE ON
 * audit.audit_logs TO mvp_runtime`, de modo que a proibicao vale no BANCO e nao
 * depende deste arquivo continuar correto.
 */

import {
  limitarLinhas,
  topSeguro,
  type SqlParam
} from "../db/appDb/persistenceProvider";
import { getPersistenceProvider } from "../db/appDb/providerResolver";

export type AuditInsert = {
  userId?: number | null;
  username?: string | null;
  ip?: string | null;
  method: string;
  route: string;
  action: string;
  cnpjHash?: string | null;
  cnpjMasked?: string | null;
  classReturned?: string | null;
  responseTimeMs?: number | null;
  success: boolean;
  errorMessage?: string | null;
  ruleVersion?: string | null;
};

/** Teto e padrao da listagem. Do SERVIDOR: o cliente nao define carga. */
export const LIMITE_PADRAO_AUDITORIA = 100;
export const LIMITE_MAXIMO_AUDITORIA = 500;

export async function insertAuditLog(input: AuditInsert): Promise<void> {
  const provider = await getPersistenceProvider();
  await provider.run(
    `INSERT INTO audit.audit_logs (
      user_id, username, ip, method, route, action, cnpj_hash, cnpj_masked,
      class_returned, response_time_ms, success, error_message, rule_version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.userId ?? null,
      input.username ?? null,
      input.ip ?? null,
      input.method,
      input.route,
      input.action,
      input.cnpjHash ?? null,
      input.cnpjMasked ?? null,
      input.classReturned ?? null,
      input.responseTimeMs ?? null,
      // Booleano explicito: `BIT` no SQL Server, `INTEGER` no SQLite. O provider
      // converte, mas deixar o 0/1 aqui mantem o contrato obvio na leitura.
      input.success ? 1 : 0,
      input.errorMessage ?? null,
      input.ruleVersion ?? null
    ]
  );
}

export async function listAuditLogs(filters: {
  username?: string;
  action?: string;
  classReturned?: string;
  from?: string;
  to?: string;
  limit?: number;
}): Promise<unknown[]> {
  const provider = await getPersistenceProvider();
  const where: string[] = [];
  const params: SqlParam[] = [];

  if (filters.username) {
    where.push("username LIKE ?");
    params.push(`%${filters.username}%`);
  }
  if (filters.action) {
    where.push("action = ?");
    params.push(filters.action);
  }
  if (filters.classReturned) {
    where.push("class_returned = ?");
    params.push(filters.classReturned);
  }
  if (filters.from) {
    where.push("occurred_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("occurred_at <= ?");
    params.push(filters.to);
  }

  // O recorte e embutido por `topSeguro`, nunca parametrizado: ver o comentario
  // em `persistenceProvider.topSeguro` (reordenar parametro entre TOP e LIMIT
  // troca o recorte em silencio). O numero e validado antes de virar texto.
  const top = topSeguro(
    limitarLinhas(filters.limit, LIMITE_PADRAO_AUDITORIA, LIMITE_MAXIMO_AUDITORIA),
    LIMITE_MAXIMO_AUDITORIA
  );

  return provider.all(
    `SELECT ${top}
            id, username, occurred_at AS occurredAt, ip, method, route, action,
            cnpj_hash AS cnpjHash, cnpj_masked AS cnpjMasked, class_returned AS classReturned,
            response_time_ms AS responseTimeMs, success, error_message AS errorMessage,
            rule_version AS ruleVersion
     FROM audit.audit_logs
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY occurred_at DESC`,
    params
  );
}

export async function insertIncident(level: "warn" | "error", message: string, details?: string): Promise<void> {
  const provider = await getPersistenceProvider();
  await provider.run("INSERT INTO audit.incidents (level, message, details) VALUES (?, ?, ?)", [
    level,
    message,
    details ?? null
  ]);
}
