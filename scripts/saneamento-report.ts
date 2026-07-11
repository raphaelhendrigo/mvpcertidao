import { env } from "../src/server/config/env";
import { migrateLocalDb } from "../src/server/db/migrations";
import { getLocalDb } from "../src/server/db/sqlite";
import { jobReport } from "../src/server/domain/saneamento/saneamentoJobs";

/**
 * saneamento:report — gera o relatorio executivo Markdown em
 * data/saneamento/reports (metricas, riscos, limitacoes, pendencias).
 */
async function main() {
  await migrateLocalDb(await getLocalDb(env.SQLITE_PATH));
  const runId = process.argv[2];
  const resultado = await jobReport(runId);
  console.log(`[saneamento:report] run_id=${resultado.runId}`);
  console.log(`[saneamento:report] relatorio: ${resultado.arquivo}`);
}

main().catch((error) => {
  console.error("[saneamento:report] ERRO:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
