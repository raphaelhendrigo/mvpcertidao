import { env } from "../config/env";
import { getLocalDb } from "../db/sqlite";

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

export async function insertAuditLog(input: AuditInsert): Promise<void> {
  const db = await getLocalDb(env.SQLITE_PATH);
  db.run(
    `INSERT INTO audit_logs (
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
  const db = await getLocalDb(env.SQLITE_PATH);
  const where: string[] = [];
  const params: Array<string | number | null> = [];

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

  const sql = `
    SELECT id, username, occurred_at AS occurredAt, ip, method, route, action,
           cnpj_hash AS cnpjHash, cnpj_masked AS cnpjMasked, class_returned AS classReturned,
           response_time_ms AS responseTimeMs, success, error_message AS errorMessage,
           rule_version AS ruleVersion
    FROM audit_logs
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY occurred_at DESC
    LIMIT ?
  `;
  params.push(Math.min(filters.limit ?? 100, 500));
  return db.all(sql, params);
}

export async function insertIncident(level: "warn" | "error", message: string, details?: string): Promise<void> {
  const db = await getLocalDb(env.SQLITE_PATH);
  db.run("INSERT INTO incidents (level, message, details) VALUES (?, ?, ?)", [level, message, details ?? null]);
}
