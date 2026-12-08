import crypto from "node:crypto";
import { env } from "../config/env";
import type { PersistenceProvider } from "../db/appDb/persistenceProvider";
import { getPersistenceProvider } from "../db/appDb/providerResolver";
import { AppError } from "../utils/errors";
import { hashPassword, verifyPassword } from "./password";
import { CODIGO_SENHA_PROVISORIA_EXPIRADA, MENSAGEM_SENHA_PROVISORIA_EXPIRADA, senhaProvisoriaExpirada } from "./senhaProvisoria";
import type { AuthUser, UserRole } from "./rbac";

type UserRow = {
  id: number;
  username: string;
  password_hash: string;
  role: UserRole;
  can_view_full_cnpj: number;
  failed_attempts: number;
  locked_until: string | null;
  /** 0 desabilita o ACESSO sem apagar nada (ADR-022). Ausente em bancos antigos. */
  ativo?: number;
  /** 1 obriga a definir a senha propria antes de trabalhar (ADR-022). */
  deve_trocar_senha?: number;
  /** Prazo da senha provisória (ISO). Nulo: sem prazo ou senha definitiva. */
  senha_provisoria_expira_em?: string | null;
};

const expirada = (row: UserRow) =>
  senhaProvisoriaExpirada({ deveTrocarSenha: Boolean(row.deve_trocar_senha ?? 0), expiraEm: row.senha_provisoria_expira_em ?? null }, new Date());

const SESSION_DAYS = 1;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
/**
 * Teto ABSOLUTO de uma sessao com janela de inatividade: mesmo com uso
 * continuo, o login vale no maximo uma jornada. Sem isto, a janela deslizante
 * renovaria a sessao indefinidamente.
 */
export const SESSAO_TETO_ABSOLUTO_HORAS = 10;

/** Instante (ms) de um valor de data vindo do sql.js (texto UTC) ou do SQL Server (Date). */
function instanteMs(valor: unknown): number {
  if (valor instanceof Date) return valor.getTime();
  const s = String(valor ?? "").trim();
  if (s === "") return Number.NaN;
  return /Z$|[+-]\d{2}:?\d{2}$/.test(s) ? Date.parse(s) : Date.parse(`${s.replace(" ", "T")}Z`);
}

/**
 * Janela de INATIVIDADE (piloto real). Pura, para teste.
 *
 * Devolve o novo `expires_at` quando vale renovar, `null` quando nao precisa
 * (renova no maximo uma vez por minuto, para nao gravar a cada requisicao) e
 * `"expirada"` quando o teto absoluto passou.
 */
export function avaliarJanelaSessao(
  agoraMs: number,
  criadaEmMs: number,
  expiraEmMs: number,
  inatividadeMin: number
): { renovarPara: string | null; expirada: boolean } {
  if (inatividadeMin <= 0) return { renovarPara: null, expirada: false };
  const teto = Number.isNaN(criadaEmMs) ? agoraMs + inatividadeMin * 60_000 : criadaEmMs + SESSAO_TETO_ABSOLUTO_HORAS * 3_600_000;
  if (agoraMs >= teto) return { renovarPara: null, expirada: true };
  const restante = expiraEmMs - agoraMs;
  if (restante > inatividadeMin * 60_000 - 60_000) return { renovarPara: null, expirada: false };
  return { renovarPara: new Date(Math.min(agoraMs + inatividadeMin * 60_000, teto)).toISOString(), expirada: false };
}

function tokenHash(token: string): string {
  return crypto.createHmac("sha256", env.SESSION_SECRET).update(token).digest("hex");
}

function toAuthUser(row: UserRow): AuthUser {
  return {
    id: Number(row.id),
    username: row.username,
    role: row.role,
    canViewFullCnpj: Boolean(row.can_view_full_cnpj),
    // `?? 1` e `?? 0` cobrem a leitura de um banco criado antes das colunas
    // existirem: o default seguro e "ativo e sem troca pendente", que e o que
    // aquelas linhas sempre significaram.
    ativo: Boolean(row.ativo ?? 1),
    deveTrocarSenha: Boolean(row.deve_trocar_senha ?? 0)
  };
}

/** Colunas lidas em toda consulta de usuario. Um lugar so para nao divergirem. */
const COLUNAS_USUARIO =
  "id, username, password_hash, role, can_view_full_cnpj, failed_attempts, locked_until, " +
  "ativo, deve_trocar_senha, senha_provisoria_expira_em";

export class AuthService {
  constructor(private readonly db: PersistenceProvider) {}

  static async create(): Promise<AuthService> {
    return new AuthService(await getPersistenceProvider());
  }

  async login(username: string, password: string): Promise<{ token: string; user: AuthUser; expiresAt: string }> {
    const user = await this.db.get<UserRow>(
      `SELECT ${COLUNAS_USUARIO} FROM app.users WHERE username = ?`,
      [username]
    );

    if (!user) {
      throw new AppError("Usuario ou senha invalidos.", 401, "INVALID_LOGIN");
    }

    /**
     * ACESSO DESABILITADO (ADR-022).
     *
     * A checagem vem ANTES da verificacao de senha e usa codigo PROPRIO. A
     * ordem e deliberada: quem teve o acesso revogado precisa saber que e
     * disso que se trata, e nao ficar tentando a senha achando que errou. Isso
     * revela que a conta existe — e revela para quem ja tinha a conta, porque
     * chegar aqui exige acertar o nome de usuario exato de alguem desabilitado.
     * A alternativa, devolver "usuario ou senha invalidos", produziria chamados
     * de suporte que terminariam na mesma informacao, com mais atrito.
     */
    if (!Boolean(user.ativo ?? 1)) {
      throw new AppError(
        "Acesso desabilitado por decisao administrativa. Procure a equipe tecnica.",
        403,
        "USUARIO_DESABILITADO"
      );
    }

    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      throw new AppError("Usuario temporariamente bloqueado por tentativas invalidas.", 423, "USER_LOCKED");
    }

    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      const failed = Number(user.failed_attempts) + 1;
      const lockedUntil = failed >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null;
      await this.db.run(
        "UPDATE app.users SET failed_attempts = ?, locked_until = ?, updated_at = SYSUTCDATETIME() WHERE id = ?",
        [failed, lockedUntil, user.id]
      );
      throw new AppError("Usuario ou senha invalidos.", 401, "INVALID_LOGIN");
    }

    /**
     * Senha provisória vencida: a checagem vem DEPOIS da senha conferir, para
     * que só quem conhece a provisória saiba que ela expirou. Não abre sessão.
     */
    if (expirada(user)) {
      throw new AppError(MENSAGEM_SENHA_PROVISORIA_EXPIRADA, 403, CODIGO_SENHA_PROVISORIA_EXPIRADA);
    }

    await this.db.run(
      "UPDATE app.users SET failed_attempts = 0, locked_until = NULL, updated_at = SYSUTCDATETIME() WHERE id = ?",
      [user.id]
    );
    const token = crypto.randomBytes(32).toString("base64url");
    // Com janela de inatividade, a sessao nasce valendo SO a janela; cada uso a
    // renova (ate o teto absoluto). Sem janela, o comportamento anterior (1 dia).
    const validadeMs =
      env.SESSION_INATIVIDADE_MINUTOS > 0 ? env.SESSION_INATIVIDADE_MINUTOS * 60_000 : SESSION_DAYS * 24 * 60 * 60_000;
    const expiresAt = new Date(Date.now() + validadeMs).toISOString();
    await this.db.run("INSERT INTO app.sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)", [
      user.id,
      tokenHash(token),
      expiresAt
    ]);
    return { token, user: toAuthUser(user), expiresAt };
  }

  async logout(token: string): Promise<void> {
    await this.db.run("DELETE FROM app.sessions WHERE token_hash = ?", [tokenHash(token)]);
  }

  async getUserBySessionToken(token?: string): Promise<AuthUser | null> {
    if (!token) return null;
    const row = await this.db.get<UserRow & { expires_at: string; created_at: unknown }>(
      `SELECT u.id, u.username, u.password_hash, u.role, u.can_view_full_cnpj, u.failed_attempts,
              u.locked_until, u.ativo, u.deve_trocar_senha, u.senha_provisoria_expira_em, s.expires_at, s.created_at
       FROM app.sessions s
       JOIN app.users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
      [tokenHash(token)]
    );
    if (!row) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await this.db.run("DELETE FROM app.sessions WHERE token_hash = ?", [tokenHash(token)]);
      return null;
    }
    /**
     * Sessao de usuario desabilitado deixa de valer IMEDIATAMENTE.
     *
     * A revogacao ja encerra as sessoes ativas; esta checagem e a defesa em
     * profundidade para o caso de alguem ter sido desabilitado por outro
     * caminho. Sem ela, o cookie continuaria valendo ate expirar.
     */
    if (!Boolean(row.ativo ?? 1) || expirada(row)) {
      // Sessão aberta antes de a provisória vencer também deixa de valer.
      await this.db.run("DELETE FROM app.sessions WHERE token_hash = ?", [tokenHash(token)]);
      return null;
    }
    const janela = avaliarJanelaSessao(
      Date.now(),
      instanteMs(row.created_at),
      instanteMs(row.expires_at),
      env.SESSION_INATIVIDADE_MINUTOS
    );
    if (janela.expirada) {
      await this.db.run("DELETE FROM app.sessions WHERE token_hash = ?", [tokenHash(token)]);
      return null;
    }
    if (janela.renovarPara) {
      await this.db.run("UPDATE app.sessions SET expires_at = ? WHERE token_hash = ?", [janela.renovarPara, tokenHash(token)]);
    }
    return toAuthUser(row);
  }

  async listUsers(): Promise<Array<AuthUser & { createdAt: string }>> {
    const linhas = await this.db.all<{
        id: number;
        username: string;
        role: UserRole;
        can_view_full_cnpj: number;
        ativo?: number;
        deve_trocar_senha?: number;
      created_at: string;
    }>(
      `SELECT id, username, role, can_view_full_cnpj, ativo, deve_trocar_senha, created_at
       FROM app.users ORDER BY username`
    );
    return linhas.map((row) => ({
        id: Number(row.id),
        username: row.username,
        role: row.role,
        canViewFullCnpj: Boolean(row.can_view_full_cnpj),
        ativo: Boolean(row.ativo ?? 1),
        deveTrocarSenha: Boolean(row.deve_trocar_senha ?? 0),
      createdAt: row.created_at
    }));
  }

  async createUser(input: { username: string; password: string; role: UserRole; canViewFullCnpj?: boolean }): Promise<AuthUser> {
    const passwordHash = await hashPassword(input.password);
    await this.db.run(
      "INSERT INTO app.users (username, password_hash, role, can_view_full_cnpj) VALUES (?, ?, ?, ?)",
      [input.username, passwordHash, input.role, input.canViewFullCnpj ? 1 : 0]
    );
    const row = await this.db.get<UserRow>(
      `SELECT ${COLUNAS_USUARIO} FROM app.users WHERE username = ?`,
      [input.username]
    );
    if (!row) throw new AppError("Falha ao criar usuario.", 500, "USER_CREATE_FAILED");
    return toAuthUser(row);
  }

  /**
   * A senha informada confere com a do usuario?
   *
   * Existe para a troca de senha pelo proprio usuario (ADR-022) reusar a mesma
   * verificacao do login, em vez de uma segunda implementacao de "esta senha
   * confere" que pudesse divergir. NAO incrementa `failed_attempts`: o alvo
   * desta rota e quem ja esta autenticado, e travar a conta de quem errou a
   * propria senha atual seria punir o caminho correto.
   */
  async senhaConfere(userId: number, senha: string): Promise<boolean> {
    const row = await this.db.get<{ password_hash: string }>(
      "SELECT password_hash FROM app.users WHERE id = ?",
      [userId]
    );
    if (!row) return false;
    return verifyPassword(senha, row.password_hash);
  }
}
