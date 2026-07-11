import { env } from "../src/server/config/env";
import { migrateLocalDb } from "../src/server/db/migrations";
import { closeSqlPool } from "../src/server/db/sqlServer";
import { getLocalDb } from "../src/server/db/sqlite";
import { jobProfile } from "../src/server/domain/saneamento/saneamentoJobs";

/**
 * saneamento:profile — diagnostico agregado SOMENTE LEITURA da base clonada
 * (ou mock). Gera relatorio em data/saneamento/reports. NAO grava no SQL Server.
 */
async function main() {
  await migrateLocalDb(await getLocalDb(env.SQLITE_PATH));
  const resultado = await jobProfile();
  console.log(`[saneamento:profile] origem=${resultado.origem}`);
  console.log(`[saneamento:profile] relatorio: ${resultado.arquivo}`);
  for (const [chave, valor] of Object.entries(resultado.perfil)) {
    console.log(`  - ${chave}: ${valor.toLocaleString("pt-BR")}`);
  }
}

main()
  .catch((error) => {
    console.error("[saneamento:profile] ERRO:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => closeSqlPool());
