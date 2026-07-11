import { env } from "../src/server/config/env";
import { migrateLocalDb } from "../src/server/db/migrations";
import { closeSqlPool } from "../src/server/db/sqlServer";
import { getLocalDb } from "../src/server/db/sqlite";
import { jobRun } from "../src/server/domain/saneamento/saneamentoJobs";
import { resolverModoExecucao } from "../src/server/domain/saneamento/saneamentoService";

/**
 * saneamento:run — executa o saneamento logico.
 * - mock/dry-run por PADRAO; execucao real exige SANEAMENTO_ALLOW_REAL_RUN=true;
 * - processa em batches (SANEAMENTO_BATCH_SIZE) ate SANEAMENTO_MAX_ROWS;
 * - grava resultados APENAS no SQLite local (run_id versionado);
 * - NUNCA escreve na base etcm.
 */
async function main() {
  await migrateLocalDb(await getLocalDb(env.SQLITE_PATH));
  const modo = resolverModoExecucao();
  console.log(`[saneamento:run] modo resolvido: ${modo} (dryRun=${env.SANEAMENTO_DRY_RUN}, allowReal=${env.SANEAMENTO_ALLOW_REAL_RUN})`);
  const resultado = await jobRun({ disparadoPor: "cli", notas: `cli mode=${modo}` });
  console.log(`[saneamento:run] run_id=${resultado.run.id} status=${resultado.run.status}`);
  console.log(`[saneamento:run] entidades=${resultado.run.totalRecords} erros=${resultado.run.totalErrors}`);
  for (const metrica of resultado.metricas) {
    console.log(`  - ${metrica.metricGroup}/${metrica.metricKey}: ${metrica.metricValue}`);
  }
}

main()
  .catch((error) => {
    console.error("[saneamento:run] ERRO:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => closeSqlPool());
