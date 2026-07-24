import fs from "node:fs";
import path from "node:path";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fastify from "fastify";
import staticPlugin from "@fastify/static";
import { ZodError } from "zod";
import { env, resolveFromProject } from "./config/env";
import { assertStartupSecurity, resolveTrustProxy } from "./config/startupChecks";
import { assertPersistenceConfig } from "./db/appDb/persistenceProvider";
import { AuthService } from "./auth/authService";
import { registerAuditMiddleware } from "./audit/auditMiddleware";
import { migrateLocalDb, ensureInitialAdmin } from "./db/migrations";
import { getLocalDb } from "./db/sqlite";
import { authRoutes } from "./auth/authRoutes";
import { healthRoutes } from "./routes/healthRoutes";
import { dashboardRoutes } from "./routes/dashboardRoutes";
import { cnpjRoutes } from "./routes/cnpjRoutes";
import { publicCertidaoRoutes } from "./routes/publicCertidaoRoutes";
import { feedbackRoutes } from "./routes/feedbackRoutes";
import { auditRoutes } from "./routes/auditRoutes";
import { adminRoutes } from "./routes/adminRoutes";
import { saneamentoRoutes } from "./routes/saneamentoRoutes";
import { AppError, sanitizeErrorMessage } from "./utils/errors";
import { logger } from "./utils/logger";

export async function buildApp() {
  // Falha segura (FT §2.12): em producao, recusa segredos placeholder; em dev,
  // apenas registra avisos. Nao expoe valores sensiveis (so o nome da variavel).
  const startupWarnings = assertStartupSecurity(env);
  for (const warning of startupWarnings) {
    logger.warn(`[startup:${warning.severity}] ${warning.message}`);
  }

  // Persistencia propria do MVP (AF-13): valida provider e recusa alvo gravavel
  // que seja/colida com a base institucional `etcm`.
  const persistence = assertPersistenceConfig(env);
  for (const warning of persistence.warnings) {
    logger.warn(`[persistence:${persistence.kind}] ${warning}`);
  }

  const app = fastify({
    logger: false,
    trustProxy: resolveTrustProxy(env.SECURITY_TRUST_PROXY),
    bodyLimit: 512 * 1024
  });

  const db = await getLocalDb(env.SQLITE_PATH);
  await migrateLocalDb(db);
  const adminCreated = await ensureInitialAdmin(db);
  if (adminCreated) logger.warn("Usuario admin inicial criado. Troque a senha antes de uso institucional.");

  const auth = await AuthService.create();

  await app.register(cookie, { secret: env.SESSION_SECRET });
  await app.register(helmet, {
    contentSecurityPolicy: false
  });
  const allowedOrigins = env.SECURITY_CORS_ORIGIN.split(",").map((item) => item.trim());
  if (env.APP_ENV === "development") {
    allowedOrigins.push("http://localhost:5173", "http://127.0.0.1:5173");
  }

  await app.register(cors, {
    origin: allowedOrigins,
    credentials: true
  });
  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: `${env.RATE_LIMIT_WINDOW_MINUTES} minutes`,
    keyGenerator: (request) => `${request.user?.id ?? "anon"}:${request.ip}`
  });

  registerAuditMiddleware(app);

  app.addHook("preHandler", async (request) => {
    request.user = auth.getUserBySessionToken(request.cookies.session) ?? undefined;
  });

  app.setErrorHandler(async (error, request, reply) => {
    const status = error instanceof AppError ? error.statusCode : error instanceof ZodError ? 400 : 500;
    const message = error instanceof ZodError ? "Entrada invalida." : sanitizeErrorMessage(error);
    request.auditContext = {
      ...(request.auditContext ?? {}),
      errorMessage: message
    };
    logger.error(message, status >= 500 ? error : undefined);
    return reply.status(status).send({
      error: {
        code: error instanceof AppError ? error.code : error instanceof ZodError ? "VALIDATION_ERROR" : "INTERNAL_ERROR",
        message,
        details: error instanceof ZodError ? error.issues.map((issue) => issue.path.join(".")).filter(Boolean) : undefined
      }
    });
  });

  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(dashboardRoutes);
  await app.register(cnpjRoutes);
  await app.register(publicCertidaoRoutes);
  await app.register(feedbackRoutes);
  await app.register(auditRoutes);
  await app.register(adminRoutes);
  await app.register(saneamentoRoutes);

  const clientDist = resolveFromProject("./dist/client");
  if (fs.existsSync(clientDist)) {
    await app.register(staticPlugin, {
      root: clientDist,
      prefix: "/"
    });
    app.setNotFoundHandler(async (request, reply) => {
      if (request.url.startsWith("/api/") || request.url.startsWith("/health") || request.url.startsWith("/version")) {
        return reply.status(404).send({ error: { code: "NOT_FOUND", message: "Rota nao encontrada." } });
      }
      return reply.type("text/html").send(fs.readFileSync(path.join(clientDist, "index.html"), "utf8"));
    });
  }

  return app;
}
