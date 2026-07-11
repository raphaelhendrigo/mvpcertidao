import type { FastifyInstance } from "fastify";
import { appVersion, buildDate, env, isPlaceholderSecret, shouldUseDemoMode } from "../config/env";
import { getLocalDb } from "../db/sqlite";
import { getSqlServerDiagnostic, testSqlConnection } from "../db/sqlServer";
import { RULE_VERSION } from "../domain/rules/riskRules";

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get("/health", async (request) => {
    request.auditContext = { action: "health" };
    return {
      ok: true,
      app: "MVP Certidoes eTCM",
      version: appVersion,
      environment: env.APP_ENV,
      demoMode: shouldUseDemoMode()
    };
  });

  app.get("/health/db", async (request) => {
    request.auditContext = { action: "health_db" };
    return await testSqlConnection();
  });

  app.get("/health/local-db", async (request) => {
    request.auditContext = { action: "health_local_db" };
    const db = await getLocalDb(env.SQLITE_PATH);
    const row = db.get<{ ok: number }>("SELECT 1 AS ok");
    return { ok: row?.ok === 1, sqlitePath: env.SQLITE_PATH };
  });

  app.get("/version", async (request) => {
    request.auditContext = { action: "version" };
    return {
      version: appVersion,
      ruleVersion: RULE_VERSION,
      buildDate,
      demoMode: shouldUseDemoMode(),
      sqlServer: getSqlServerDiagnostic(),
      securityWarnings: {
        auditHashSaltPlaceholder: isPlaceholderSecret(env.AUDIT_HASH_SALT),
        sessionSecretPlaceholder: isPlaceholderSecret(env.SESSION_SECRET),
        adminPasswordPlaceholder: isPlaceholderSecret(env.ADMIN_INITIAL_PASSWORD)
      }
    };
  });
}
