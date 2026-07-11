import crypto from "node:crypto";
import { env } from "../config/env";
import { getLocalDb, LocalSqlite } from "../db/sqlite";
import { AppError } from "../utils/errors";
import { hashPassword, verifyPassword } from "./password";
import type { AuthUser, UserRole } from "./rbac";

type UserRow = {
  id: number;
  username: string;
  password_hash: string;
  role: UserRole;
  can_view_full_cnpj: number;
  failed_attempts: number;
  locked_until: string | null;
};

const SESSION_DAYS = 1;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

function tokenHash(token: string): string {
  return crypto.createHmac("sha256", env.SESSION_SECRET).update(token).digest("hex");
}

function toAuthUser(row: UserRow): AuthUser {
  return {
    id: Number(row.id),
    username: row.username,
    role: row.role,
    canViewFullCnpj: Boolean(row.can_view_full_cnpj)
  };
}

export class AuthService {
  constructor(private readonly db: LocalSqlite) {}

  static async create(): Promise<AuthService> {
    return new AuthService(await getLocalDb(env.SQLITE_PATH));
  }

  async login(username: string, password: string): Promise<{ token: string; user: AuthUser; expiresAt: string }> {
    const user = this.db.get<UserRow>(
      "SELECT id, username, password_hash, role, can_view_full_cnpj, failed_attempts, locked_until FROM users WHERE username = ?",
      [username]
    );

    if (!user) {
      throw new AppError("Usuario ou senha invalidos.", 401, "INVALID_LOGIN");
    }

    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      throw new AppError("Usuario temporariamente bloqueado por tentativas invalidas.", 423, "USER_LOCKED");
    }

    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      const failed = Number(user.failed_attempts) + 1;
      const lockedUntil = failed >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null;
      this.db.run("UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [
        failed,
        lockedUntil,
        user.id
      ]);
      throw new AppError("Usuario ou senha invalidos.", 401, "INVALID_LOGIN");
    }

    this.db.run("UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [user.id]);
    const token = crypto.randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60_000).toISOString();
    this.db.run("INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)", [user.id, tokenHash(token), expiresAt]);
    return { token, user: toAuthUser(user), expiresAt };
  }

  logout(token: string): void {
    this.db.run("DELETE FROM sessions WHERE token_hash = ?", [tokenHash(token)]);
  }

  getUserBySessionToken(token?: string): AuthUser | null {
    if (!token) return null;
    const row = this.db.get<UserRow & { expires_at: string }>(
      `SELECT u.id, u.username, u.password_hash, u.role, u.can_view_full_cnpj, u.failed_attempts, u.locked_until, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
      [tokenHash(token)]
    );
    if (!row) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      this.db.run("DELETE FROM sessions WHERE token_hash = ?", [tokenHash(token)]);
      return null;
    }
    return toAuthUser(row);
  }

  listUsers(): Array<Omit<AuthUser, "canViewFullCnpj"> & { canViewFullCnpj: boolean; createdAt: string }> {
    return this.db
      .all<{ id: number; username: string; role: UserRole; can_view_full_cnpj: number; created_at: string }>(
        "SELECT id, username, role, can_view_full_cnpj, created_at FROM users ORDER BY username"
      )
      .map((row) => ({
        id: Number(row.id),
        username: row.username,
        role: row.role,
        canViewFullCnpj: Boolean(row.can_view_full_cnpj),
        createdAt: row.created_at
      }));
  }

  async createUser(input: { username: string; password: string; role: UserRole; canViewFullCnpj?: boolean }): Promise<AuthUser> {
    const passwordHash = await hashPassword(input.password);
    this.db.run(
      "INSERT INTO users (username, password_hash, role, can_view_full_cnpj) VALUES (?, ?, ?, ?)",
      [input.username, passwordHash, input.role, input.canViewFullCnpj ? 1 : 0]
    );
    const row = this.db.get<UserRow>(
      "SELECT id, username, password_hash, role, can_view_full_cnpj, failed_attempts, locked_until FROM users WHERE username = ?",
      [input.username]
    );
    if (!row) throw new AppError("Falha ao criar usuario.", 500, "USER_CREATE_FAILED");
    return toAuthUser(row);
  }
}
