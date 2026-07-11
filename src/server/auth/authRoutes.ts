import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "../config/env";
import { AuthService } from "./authService";
import { requireRole } from "./rbac";
import { AppError } from "../utils/errors";

const loginSchema = z.object({
  username: z.string().min(1).max(80),
  password: z.string().min(1).max(200)
});

const createUserSchema = z.object({
  username: z.string().min(3).max(80),
  password: z.string().min(8).max(200),
  role: z.enum(["admin", "analista", "visualizador"]),
  canViewFullCnpj: z.boolean().optional()
});

export async function authRoutes(app: FastifyInstance): Promise<void> {
  const auth = await AuthService.create();

  app.post("/api/auth/login", async (request, reply) => {
    const input = loginSchema.parse(request.body);
    request.auditContext = { action: "login" };
    const { token, user, expiresAt } = await auth.login(input.username, input.password);
    reply.setCookie("session", token, {
      httpOnly: true,
      sameSite: "lax",
      secure: env.APP_ENV === "production",
      path: "/",
      expires: new Date(expiresAt)
    });
    return { user, expiresAt };
  });

  app.post("/api/auth/logout", async (request, reply) => {
    request.auditContext = { action: "logout" };
    const token = request.cookies.session;
    if (token) auth.logout(token);
    reply.clearCookie("session", { path: "/" });
    return { ok: true };
  });

  app.get("/api/auth/me", async (request) => {
    request.auditContext = { action: "auth_me" };
    return { user: request.user ?? null };
  });

  app.get("/api/auth/users", { preHandler: [requireRole("admin")] }, async (request) => {
    request.auditContext = { action: "list_users" };
    return { users: auth.listUsers() };
  });

  app.post("/api/auth/users", { preHandler: [requireRole("admin")] }, async (request) => {
    request.auditContext = { action: "create_user" };
    const input = createUserSchema.parse(request.body);
    try {
      return { user: await auth.createUser(input) };
    } catch (error) {
      if (error instanceof Error && error.message.includes("UNIQUE")) {
        throw new AppError("Usuario ja existe.", 409, "USER_EXISTS");
      }
      throw error;
    }
  });
}
