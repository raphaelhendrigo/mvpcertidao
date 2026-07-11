import { env } from "../src/server/config/env";
import { migrateLocalDb } from "../src/server/db/migrations";
import { getLocalDb } from "../src/server/db/sqlite";
import { jobExport } from "../src/server/domain/saneamento/saneamentoJobs";

/**
 * saneamento:export — gera CSV/JSON MASCARADOS em data/saneamento/exports.
 * Nunca exporta CNPJ completo, CPF ou razao social completa (guarda ativa
 * aborta o arquivo se detectar padrao sensivel).
 */
async function main() {
  await migrateLocalDb(await getLocalDb(env.SQLITE_PATH));
  const runId = process.argv[2];
  const resultado = await jobExport(runId);
  console.log(`[saneamento:export] run_id=${resultado.runId}`);
  for (const arquivo of resultado.arquivos) {
    console.log(`  - ${arquivo.formato.toUpperCase()} (${arquivo.linhas} linhas): ${arquivo.arquivo}`);
  }
}

main().catch((error) => {
  console.error("[saneamento:export] ERRO:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
