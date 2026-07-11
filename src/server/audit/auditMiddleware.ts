import type { FastifyInstance } from "fastify";
import { insertAuditLog } from "./auditRepository";
import { logger } from "../utils/logger";

function routeLabel(request: { routeOptions?: { url?: string }; url: string }): string {
  return request.routeOptions?.url ?? request.url.split("?")[0] ?? request.url;
}

export function registerAuditMiddleware(app: FastifyInstance): void {
  app.addHook("onRequest", async (request) => {
    request.auditContext = {
      action: `${request.method} ${request.url.split("?")[0]}`
    };
  });

  app.addHook("onResponse", async (request, reply) => {
    if (request.url.startsWith("/assets/") || request.url.includes(".")) return;
    try {
      await insertAuditLog({
        userId: request.user?.id ?? null,
        username: request.user?.username ?? null,
        ip: request.ip,
        method: request.method,
        route: routeLabel(request),
        action: request.auditContext?.action ?? `${request.method} ${routeLabel(request)}`,
        cnpjHash: request.auditContext?.cnpjHash ?? null,
        cnpjMasked: request.auditContext?.cnpjMasked ?? null,
        classReturned: request.auditContext?.classReturned ?? null,
        responseTimeMs: Math.round(reply.elapsedTime),
        success: reply.statusCode < 400,
        errorMessage: request.auditContext?.errorMessage ?? null,
        ruleVersion: request.auditContext?.ruleVersion ?? null
      });
    } catch (error) {
      logger.error("Falha ao gravar auditoria.", error);
    }
  });
}
