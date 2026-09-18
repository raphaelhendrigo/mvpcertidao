import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../utils/errors";

export type UserRole = "admin" | "analista" | "visualizador";

export type AuthUser = {
  id: number;
  username: string;
  role: UserRole;
  canViewFullCnpj: boolean;
  /** Acesso habilitado? Desabilitar NAO apaga decisao historica (ADR-022). */
  ativo: boolean;
  /** Senha inicial gerada pelo servidor ainda nao foi trocada (ADR-022). */
  deveTrocarSenha: boolean;
};

const roleLevel: Record<UserRole, number> = {
  visualizador: 1,
  analista: 2,
  admin: 3
};

export function hasRole(user: AuthUser, minimumRole: UserRole): boolean {
  return roleLevel[user.role] >= roleLevel[minimumRole];
}

export function requireRole(minimumRole: UserRole) {
  return async function requireRoleHandler(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
    if (!request.user || !hasRole(request.user, minimumRole)) {
      throw new AppError("Acesso negado para este perfil.", 403, "FORBIDDEN");
    }
  };
}
