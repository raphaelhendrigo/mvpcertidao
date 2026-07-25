/**
 * DEMONSTRACAO REPRODUZIVEL do lock de escrita entre PROCESSOS (AF-13b / P0-2).
 *
 * Prova, com dois processos de verdade, que o segundo escritor do mesmo
 * `app.sqlite` agora FALHA DE FORMA VISIVEL em vez de sobrescrever o arquivo
 * silenciosamente. Insumo de evidencia para o TCC (criterio "concorrencia
 * tiver teste") e para o runbook.
 *
 * Uso:
 *   npx tsx scripts/dev/concorrencia-sqlite.ts <arquivo.sqlite> <rotulo> [ms_segurando]
 *
 * Exemplo (dois terminais, ou ver docs/infra/SQL_SERVER_LOCAL_RUNBOOK.md):
 *   npx tsx scripts/dev/concorrencia-sqlite.ts ./data/teste.sqlite servidor 6000
 *   npx tsx scripts/dev/concorrencia-sqlite.ts ./data/teste.sqlite cli:saneamento 0
 *
 * Codigos de saida: 0 = escreveu; 42 = recusado pelo lock (comportamento correto).
 */

import { LocalSqlite } from "../../src/server/db/sqlite";

const alvo = process.argv[2];
const rotulo = process.argv[3] ?? "processo";
const segurarMs = Number(process.argv[4] ?? 0);

if (!alvo) {
  console.error("Uso: concorrencia-sqlite.ts <arquivo.sqlite> <rotulo> [ms_segurando]");
  process.exit(1);
}

async function main(): Promise<void> {
  const db = await LocalSqlite.open(alvo, { writeLock: true, label: rotulo });
  try {
    db.exec("CREATE TABLE IF NOT EXISTS marcas (id INTEGER PRIMARY KEY AUTOINCREMENT, quem TEXT NOT NULL);");
    db.run("INSERT INTO marcas (quem) VALUES (?);", [rotulo]);
    console.log(`${rotulo}: ESCREVEU (lock adquirido)`);
    if (segurarMs > 0) {
      console.log(`${rotulo}: segurando o lock por ${segurarMs} ms...`);
      await new Promise((resolve) => setTimeout(resolve, segurarMs));
    }
    db.close();
    console.log(`${rotulo}: lock liberado.`);
  } catch (error) {
    console.log(`${rotulo}: RECUSADO -> ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 42;
  }
}

void main();
