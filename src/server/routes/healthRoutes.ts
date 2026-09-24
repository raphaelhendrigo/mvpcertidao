import type { FastifyInstance } from "fastify";
import { appVersion, buildDate, env, isPlaceholderSecret, shouldUseDemoMode } from "../config/env";
import { descreverAlvoPersistencia, getPersistenceProvider, persistenceProviderKind } from "../db/appDb/providerResolver";
import { getSqlServerDiagnostic, testSqlConnection } from "../db/sqlServer";
import { RULE_VERSION } from "../domain/rules/riskRules";
import { estadoPiloto } from "../config/pilotoReal";

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get("/health", async (request) => {
    request.auditContext = { action: "health" };
    return {
      ok: true,
      app: "MVP Certidoes eTCM",
      version: appVersion,
      environment: env.APP_ENV,
      demoMode: shouldUseDemoMode(),
      // So o booleano: a faixa com snapshot e data vem de /api/piloto/banner.
      piloto: estadoPiloto().ativo
    };
  });

  app.get("/health/db", async (request) => {
    request.auditContext = { action: "health_db" };
    return await testSqlConnection();
  });

  app.get("/health/local-db", async (request) => {
    request.auditContext = { action: "health_local_db" };
    // Primeiro consumidor convertido ao contrato assincrono: ele NAO escolhe
    // motor. `provider` e `alvo` vem do resolvedor, para que a resposta nunca
    // anuncie um caminho de SQLite enquanto a persistencia estiver no SQL
    // Server -- que e exatamente a ilusao de corte que `cutoverReadiness` existe
    // para impedir.
    const provider = await getPersistenceProvider();
    const row = await provider.get<{ ok: number }>("SELECT 1 AS ok");
    const kind = persistenceProviderKind();
    return {
      ok: row?.ok === 1,
      provider: kind,
      alvo: descreverAlvoPersistencia(),
      // Mantido enquanto o motor for sql.js, para nao quebrar quem ja lia este
      // campo. Some quando o corte acontecer, junto com o que ele descrevia.
      ...(kind === "sqljs" ? { sqlitePath: env.SQLITE_PATH } : {})
    };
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
