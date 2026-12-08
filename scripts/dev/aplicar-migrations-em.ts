/**
 * Aplica as migrations no banco indicado por `APP_DB_DATABASE`, com saida
 * MAQUINAVEL. Auxiliar de `verificar-trajetorias-migration.ts`; não se destina
 * a uso direto — o CLI de operação continua sendo `npm run appdb:migrate`.
 *
 *   --ate <migration_id>   aplica somente ate essa migration (inclusive)
 *
 * Roda em processo proprio porque `config/env` e avaliado na importacao: e a
 * unica forma de apontar para um banco temporario sem alterar o `.env`.
 */

import { APP_DB_MIGRATIONS } from "../../src/server/db/appDb/appDbMigrationList";
import { getMigrationStatus, runAppDbMigrations } from "../../src/server/db/appDb/appDbMigrations";
import { closeAppDbPool, createSqlServerProvider, usarModoMigrator } from "../../src/server/db/appDb/sqlServerProvider";
import { env } from "../../src/server/config/env";

async function main(): Promise<void> {
  const i = process.argv.indexOf("--ate");
  const ate = i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;

  const lista = ate
    ? APP_DB_MIGRATIONS.slice(0, APP_DB_MIGRATIONS.findIndex((m) => m.id === ate) + 1)
    : APP_DB_MIGRATIONS;
  if (ate && lista.length === 0) throw new Error(`Migration '${ate}' nao existe na lista.`);

  usarModoMigrator();
  const provider = await createSqlServerProvider();
  try {
    const antes = await getMigrationStatus(provider, lista).catch(() => ({ aplicadas: 0 }));
    await runAppDbMigrations(provider, lista, {
      expectedDatabase: env.APP_DB_DATABASE,
      expectedInstance: env.APP_DB_INSTANCE,
      appliedBy: "revisao-trajetorias"
    });
    const depois = await getMigrationStatus(provider, lista);
    console.log(`APLICADAS=${depois.aplicadas}`);
    console.log(`EXECUTADAS_AGORA=${depois.aplicadas - (antes.aplicadas ?? 0)}`);
  } finally {
    await closeAppDbPool();
  }
}

main().catch((error: unknown) => {
  console.error(`ERRO: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
