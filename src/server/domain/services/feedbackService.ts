import { env } from "../../config/env";
import type { AuthUser } from "../../auth/rbac";
import { getLocalDb } from "../../db/sqlite";
import { maskCnpj, normalizeCnpj } from "../cnpj";
import { pseudonimizarCnpj } from "../pseudonimizacaoApp";

export type FeedbackInput = {
  cnpj?: string;
  type: "classificacao_correta" | "falso_positivo" | "falso_negativo" | "ajustar_regra";
  observation?: string;
  classReturned?: string;
};

export async function saveUserFeedback(user: AuthUser, input: FeedbackInput): Promise<Record<string, unknown>> {
  const db = await getLocalDb(env.SQLITE_PATH);
  const normalized = input.cnpj ? normalizeCnpj(input.cnpj) : "";
  const cnpjHash = normalized ? pseudonimizarCnpj(normalized) : null;
  const cnpjMasked = normalized ? maskCnpj(normalized) : null;
  db.run(
    `INSERT INTO feedback (user_id, cnpj_hash, cnpj_masked, type, observation, class_returned)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [user.id, cnpjHash, cnpjMasked, input.type, input.observation ?? null, input.classReturned ?? null]
  );
  const row = db.get<{ id: number }>("SELECT last_insert_rowid() AS id");
  return { id: row?.id, status: "novo" };
}

export async function listFeedback(): Promise<unknown[]> {
  const db = await getLocalDb(env.SQLITE_PATH);
  return db.all(
    `SELECT f.id, u.username, f.cnpj_masked AS cnpjMasked, f.type, f.observation,
            f.status, f.class_returned AS classReturned, f.created_at AS createdAt
     FROM feedback f
     LEFT JOIN users u ON u.id = f.user_id
     ORDER BY f.created_at DESC
     LIMIT 200`
  );
}

export async function saveSuggestion(user: AuthUser, input: { title: string; description: string }): Promise<Record<string, unknown>> {
  const db = await getLocalDb(env.SQLITE_PATH);
  db.run("INSERT INTO suggestions (user_id, title, description) VALUES (?, ?, ?)", [user.id, input.title, input.description]);
  const row = db.get<{ id: number }>("SELECT last_insert_rowid() AS id");
  return { id: row?.id, status: "novo" };
}
