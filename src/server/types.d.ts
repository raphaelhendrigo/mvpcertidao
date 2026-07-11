import type { AuthUser } from "./auth/rbac";

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthUser;
    auditContext?: {
      action?: string;
      cnpjHash?: string;
      cnpjMasked?: string;
      classReturned?: string;
      ruleVersion?: string;
      errorMessage?: string;
    };
  }
}
