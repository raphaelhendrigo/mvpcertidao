/**
 * MIGRACAO DE DADOS sql.js -> SQL Server (AF-13 / ADR-020, Fases 10 e 11).
 *
 *   npm run appdb:shadow -- --dry-run   (padrao)  so mede e valida, NAO escreve
 *   npm run appdb:shadow -- --apply               copia os dados
 *
 * SEGURANCA / REVERSIBILIDADE:
 *   - o `data/app.sqlite` NUNCA e apagado nem alterado: e o rollback;
 *   - antes de qualquer escrita, faz BACKUP do arquivo + SHA-256, fora do Git;
 *   - a escrita ocorre APENAS no banco local do MVP (guardas anti-`etcm`);
 *   - copia por tabela, em TRANSACAO, com IDENTITY_INSERT para preservar ids;
 *   - a validacao compara a CONTAGEM por tabela ao final;
 *   - o provider padrao continua `sqljs`: este script NAO faz o corte.
 */

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { env, resolveFromProject } from "../src/server/config/env";
import { LocalSqlite } from "../src/server/db/sqlite";
import { APP_DB_MIGRATIONS } from "../src/server/db/appDb/appDbMigrationList";
import {
  assertMigrationEnvironment,
  assertMigratorIdentity,
  getMigrationStatus
} from "../src/server/db/appDb/appDbMigrations";
import {
  closeAppDbPool,
  createSqlServerProvider,
  usarModoMigrator
} from "../src/server/db/appDb/sqlServerProvider";
import {
  SHADOW_TABLES,
  buildInsert,
  buildSelect,
  compararContagens,
  convertRow,
  tabelasPuladas,
  type ContagemTabela
} from "../src/server/db/appDb/shadowMigration";

const aplicar = process.argv.includes("--apply");

function backupSqlite(sqlitePath: string): { destino: string; sha256: string; bytes: number } {
  const origem = resolveFromProject(sqlitePath);
  const conteudo = fs.readFileSync(origem);
  const sha256 = createHash("sha256").update(conteudo).digest("hex");
  // Backup FORA do Git (data/ ja e ignorado; subpasta dedicada e protegida).
  const dir = resolveFromProject("./data/backup");
  fs.mkdirSync(dir, { recursive: true });
  const carimbo = new Date().toISOString().replace(/[:.]/g, "-");
  const destino = path.join(dir, `app-${carimbo}.sqlite`);
  fs.writeFileSync(destino, conteudo);
  return { destino, sha256, bytes: conteudo.length };
}

async function main(): Promise<void> {
  console.log(`[shadow] modo: ${aplicar ? "APPLY (escreve no SQL Server)" : "DRY-RUN (nao escreve)"}`);

  // A copia usa IDENTITY_INSERT => operacao administrativa (modo migrator).
  if (aplicar) usarModoMigrator();

  const sqlitePath = resolveFromProject(env.SQLITE_PATH);
  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`SQLite nao encontrado em ${sqlitePath}. Nada a migrar.`);
  }

  // (1) Backup + hash ANTES de qualquer coisa (Fase 10, passo 2 e 3).
  const backup = backupSqlite(env.SQLITE_PATH);
  console.log(`[shadow] backup: ${backup.destino}`);
  console.log(`[shadow] sha256 do SQLite: ${backup.sha256}`);
  console.log(`[shadow] tamanho: ${backup.bytes} bytes`);

  // (2) Abre o SQLite SOMENTE PARA LEITURA.
  //     `readOnly` e o que garante que nada sera escrito: `writeLock:false`
  //     sozinho apenas dispensaria o lock, e o `close()` REESCREVERIA o arquivo
  //     de origem — que e justamente o rollback do MVP.
  const origem = await LocalSqlite.open(env.SQLITE_PATH, {
    readOnly: true,
    writeLock: false,
    label: "appdb-shadow-migrate"
  });

  const provider = await createSqlServerProvider();
  try {
    // (3) Guardas: ambiente correto e migrations aplicadas.
    const ambiente = await assertMigrationEnvironment(provider, {
      expectedDatabase: env.APP_DB_DATABASE,
      expectedInstance: env.APP_DB_INSTANCE
    });
    console.log(`[shadow] destino: database=${ambiente.database} instancia=${ambiente.instancia}`);

    // A copia usa SET IDENTITY_INSERT (preserva ids) => exige a identidade de
    // MIGRACAO. A identidade da aplicacao nao tem ALTER, por desenho.
    if (aplicar) await assertMigratorIdentity(provider);

    const status = await getMigrationStatus(provider, APP_DB_MIGRATIONS);
    if (status.pendentes.length > 0) {
      throw new Error(`Migrations pendentes (${status.pendentes.join(", ")}). Rode "npm run appdb:migrate" antes.`);
    }

    const contagens: ContagemTabela[] = [];

    for (const spec of SHADOW_TABLES) {
      // Tabela pode nao existir no SQLite (esquema antigo): trata como vazia.
      let linhas: Array<Record<string, unknown>> = [];
      try {
        linhas = origem.all<Record<string, unknown>>(buildSelect(spec));
      } catch {
        console.log(`[shadow] ${spec.origem}: ausente no SQLite (0 linhas).`);
      }

      const jaNoDestino = await provider.get<{ total: number }>(
        `SELECT COUNT(*) AS total FROM ${spec.destino}`
      );
      const destinoAntes = Number(jaNoDestino?.total ?? 0);

      if (!aplicar) {
        contagens.push({
          tabela: spec.destino,
          origem: linhas.length,
          destinoAntes,
          destinoDepois: destinoAntes,
          pulada: destinoAntes > 0 && linhas.length > 0
        });
        console.log(`[shadow] ${spec.origem} -> ${spec.destino}: ${linhas.length} na origem, ${destinoAntes} no destino.`);
        continue;
      }

      // Protecao contra duplicidade: so copia para tabela com dados se a origem
      // estiver vazia (nada a fazer) — caso contrario exige decisao humana.
      if (destinoAntes > 0 && linhas.length > 0) {
        console.log(`[shadow] ${spec.destino}: ja possui ${destinoAntes} linhas — PULANDO (evita duplicidade).`);
        contagens.push({
          tabela: spec.destino,
          origem: linhas.length,
          destinoAntes,
          destinoDepois: destinoAntes,
          pulada: true
        });
        continue;
      }

      if (linhas.length === 0) {
        contagens.push({
          tabela: spec.destino,
          origem: 0,
          destinoAntes,
          destinoDepois: destinoAntes,
          pulada: false
        });
        continue;
      }

      const insert = buildInsert(spec);
      await provider.transaction(async (tx) => {
        if (spec.identidade) await tx.run(`SET IDENTITY_INSERT ${spec.destino} ON`);
        try {
          for (const linha of linhas) {
            await tx.run(insert, convertRow(linha, spec));
          }
        } finally {
          if (spec.identidade) await tx.run(`SET IDENTITY_INSERT ${spec.destino} OFF`);
        }
      });

      const depois = await provider.get<{ total: number }>(`SELECT COUNT(*) AS total FROM ${spec.destino}`);
      const destinoDepois = Number(depois?.total ?? 0);
      contagens.push({ tabela: spec.destino, origem: linhas.length, destinoAntes, destinoDepois, pulada: false });
      console.log(`[shadow] ${spec.origem} -> ${spec.destino}: ${linhas.length} copiadas (destino=${destinoDepois}).`);
    }

    // (4) Validacao final: linhas ACRESCENTADAS == linhas da origem.
    const divergentes = compararContagens(contagens);
    const puladas = tabelasPuladas(contagens);
    console.log("[shadow] --- validacao por contagem ---");
    for (const c of contagens) {
      const esperado = c.destinoAntes + c.origem;
      const marca = c.pulada ? "PUL" : c.destinoDepois === esperado ? "OK " : "DIF";
      console.log(
        `[shadow] ${marca} ${c.tabela}: origem=${c.origem} destino_antes=${c.destinoAntes} destino_depois=${c.destinoDepois}`
      );
    }
    if (puladas.length > 0) {
      console.log(`[shadow] AVISO: puladas (ja tinham dados): ${puladas.map((p) => p.tabela).join(", ")}`);
    }
    if (aplicar && divergentes.length > 0) {
      throw new Error(
        `Divergencia de contagem em: ${divergentes.map((d) => d.tabela).join(", ")}. Investigue antes do corte.`
      );
    }
    console.log(
      aplicar
        ? "[shadow] migracao concluida e validada. O SQLite foi PRESERVADO como rollback."
        : "[shadow] dry-run concluido. Rode com --apply para copiar."
    );
  } finally {
    origem.close();
    await closeAppDbPool();
  }
}

main().catch((error: unknown) => {
  console.error(`[shadow] ERRO: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
