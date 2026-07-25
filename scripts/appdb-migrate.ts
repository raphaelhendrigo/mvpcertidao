/**
 * CLI de MIGRATIONS do banco gravavel do MVP (AF-13 / ADR-020, Fase 9).
 *
 *   npm run appdb:migrate          -> aplica as migrations pendentes
 *   npm run appdb:migrate -- --status  -> so mostra a situacao (nao altera nada)
 *
 * IDENTIDADE: este script e a conta ADMINISTRADOR/MIGRATOR (nao a da aplicacao).
 * Com a separacao por UAC (ADR-020), rode-o num terminal ELEVADO — a identidade
 * nao elevada da aplicacao NAO tem DDL e recebera erro de permissao aqui.
 *
 * GUARDAS: nunca roda contra `etcm`; exige database e instancia esperados;
 * schemas restritos a allowlist. Ver src/server/db/appDb/appDbMigrations.ts.
 */

import { env } from "../src/server/config/env";
import { APP_DB_MIGRATIONS } from "../src/server/db/appDb/appDbMigrationList";
import { getMigrationStatus, runAppDbMigrations } from "../src/server/db/appDb/appDbMigrations";
import { closeAppDbPool, createSqlServerProvider, usarModoMigrator } from "../src/server/db/appDb/sqlServerProvider";

async function main(): Promise<void> {
  const somenteStatus = process.argv.includes("--status");

  // Script ADMINISTRATIVO: opera em modo migrator (aceita identidade elevada).
  // O servidor HTTP nunca chama isto e recusa iniciar em modo migrator.
  if (!somenteStatus) usarModoMigrator();

  if (env.APP_DB_HOST.trim() === "") {
    throw new Error("APP_DB_HOST nao configurado. Defina APP_DB_* no .env (ver .env.example).");
  }

  console.log(
    `[appdb] alvo: ${env.APP_DB_HOST},${env.APP_DB_PORT} | database=${env.APP_DB_DATABASE} | ` +
      `instancia esperada=${env.APP_DB_INSTANCE || "(nao exigida)"} | auth=${env.APP_DB_AUTH_MODE}`
  );

  const provider = await createSqlServerProvider();
  try {
    if (somenteStatus) {
      const status = await getMigrationStatus(provider, APP_DB_MIGRATIONS);
      console.log(`[appdb] migrations: ${status.aplicadas}/${status.total} aplicadas.`);
      console.log(`[appdb] pendentes: ${status.pendentes.length ? status.pendentes.join(", ") : "(nenhuma)"}`);
      console.log(`[appdb] schemas gravaveis: ${status.schemasPermitidos.join(", ")}`);
      return;
    }

    const r = await runAppDbMigrations(provider, APP_DB_MIGRATIONS, {
      expectedDatabase: env.APP_DB_DATABASE,
      expectedInstance: env.APP_DB_INSTANCE,
      appliedBy: `${process.env.USERDOMAIN ?? ""}\\${process.env.USERNAME ?? "migrator"}`
    });
    console.log(`[appdb] database=${r.database} instancia=${r.instancia}`);
    console.log(`[appdb] aplicadas agora: ${r.aplicadas.length ? r.aplicadas.join(", ") : "(nenhuma)"}`);
    console.log(`[appdb] ja aplicadas: ${r.jaAplicadas.length ? r.jaAplicadas.join(", ") : "(nenhuma)"}`);
  } finally {
    await closeAppDbPool();
  }
}

main().catch((error: unknown) => {
  console.error(`[appdb] ERRO: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
