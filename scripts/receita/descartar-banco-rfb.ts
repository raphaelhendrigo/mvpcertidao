/**
 * DESCARTA um banco mensal da RFB (`rfb_cnpj_AAAAMM`) que o piloto não usa mais.
 * Recusa o banco do piloto.env e o fixado no manifesto da release em execução.
 * Backup opcional (COPY_ONLY, CHECKSUM, VERIFYONLY) antes do DROP.
 *
 *   npx tsx scripts/receita/descartar-banco-rfb.ts --banco rfb_cnpj_202609 --confirmo rfb_cnpj_202609 [--backup C:\sqlbackup\MVPCERTIDOES\rfb]
 *
 * Terminal ELEVADO. Irreversível sem o backup: por isso exige --confirmo com o
 * nome exato e nunca roda sozinho dentro da rotação.
 */
import fs from "node:fs";
import path from "node:path";
import { argumento, conectar, exigirMigrador } from "../piloto-real/lib/sqlLocal";
import { bancoRfbEmUso, PILOTO_RAIZ } from "./lib/liberaveis";
import { avaliarDescarteBanco } from "./lib/rotacao";

function bancoDoManifestoEmExecucao(): string | null {
  try {
    const pid = JSON.parse(fs.readFileSync(path.join(PILOTO_RAIZ, "runtime", "piloto.pid.json"), "utf8")) as { release: string };
    const man = JSON.parse(fs.readFileSync(path.join(PILOTO_RAIZ, "runtime", "config", `manifesto-${pid.release}.json`), "utf8")) as { flags?: { RFB_BASE_LOCAL_BANCO?: string } };
    return man.flags?.RFB_BASE_LOCAL_BANCO?.toLowerCase() || null;
  } catch {
    return null;
  }
}

async function main() {
  const banco = (argumento("banco") ?? "").toLowerCase();
  const master = await conectar("master", "descartar-rfb");
  try {
    await exigirMigrador(master);
    const existe = Boolean((await master.request().input("b", banco).query<{ x: number }>("SELECT CASE WHEN DB_ID(@b) IS NULL THEN 0 ELSE 1 END AS x")).recordset[0].x);
    const problemas = avaliarDescarteBanco({ banco, confirmo: argumento("confirmo") ?? undefined, existe, emUsoPiloto: bancoRfbEmUso(), emUsoManifesto: bancoDoManifestoEmExecucao() });
    if (problemas.length) throw new Error(`DESCARTE_RECUSADO: ${problemas.join(" ")}`);
    const dirBackup = argumento("backup");
    let backup: string | null = null;
    if (dirBackup) {
      fs.mkdirSync(dirBackup, { recursive: true });
      backup = path.join(dirBackup, `${banco}-${new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "")}.bak`);
      await master.request().input("d", backup).batch(`BACKUP DATABASE [${banco}] TO DISK = @d WITH COPY_ONLY, CHECKSUM, COMPRESSION, INIT`).catch(async () => {
        // Express não comprime backup: repete sem COMPRESSION.
        await master.request().input("d", backup).batch(`BACKUP DATABASE [${banco}] TO DISK = @d WITH COPY_ONLY, CHECKSUM, INIT`);
      });
      await master.request().input("d", backup).batch("RESTORE VERIFYONLY FROM DISK = @d WITH CHECKSUM");
    }
    await master.request().batch(`ALTER DATABASE [${banco}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${banco}];`);
    console.log(JSON.stringify({ banco, descartado: true, backup, backupVerificado: Boolean(backup) }));
  } finally {
    await master.close();
  }
}

main().catch((e) => {
  console.error(String(e?.message ?? e).slice(0, 1000));
  process.exitCode = 1;
});
