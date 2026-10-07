/**
 * PODA releases antigas do piloto (diretórios em <RAIZ>\releases). Mantém a
 * atual, a anterior, a última que subiu e a que está em execução. Releases são
 * reconstruíveis a partir do Git (instalar.mjs --sha <sha>); os manifestos em
 * runtime\config ficam. Sem --confirmo, só lista.
 *
 *   node scripts/piloto-real/release/podar-releases.mjs
 *   node scripts/piloto-real/release/podar-releases.mjs --confirmo podar-releases
 */
import fs from "node:fs";
import path from "node:path";
import { ARQ_RELEASES, PID_FILE, RELEASES, lerJson, listar } from "./comum.mjs";

const rel = lerJson(ARQ_RELEASES, {});
const pid = lerJson(PID_FILE);
const manter = new Set([rel.atual, rel.anterior, rel.emExecucao, pid?.release].filter(Boolean));
const todas = fs.existsSync(RELEASES) ? fs.readdirSync(RELEASES) : [];
const podar = todas.filter((n) => !manter.has(n));
const bytes = (dir) => listar(dir).reduce((s, f) => s + fs.statSync(path.join(dir, ...f.split("/"))).size, 0);
const plano = podar.map((n) => ({ release: n, mb: Math.round(bytes(path.join(RELEASES, n)) / 1024 / 1024) }));
if (!process.argv.includes("--confirmo") || process.argv[process.argv.indexOf("--confirmo") + 1] !== "podar-releases") {
  console.log(JSON.stringify({ manter: [...manter], podar: plano, mbTotal: plano.reduce((s, p) => s + p.mb, 0), paraExecutar: "--confirmo podar-releases" }, null, 2));
} else {
  for (const p of plano) fs.rmSync(path.join(RELEASES, p.release), { recursive: true, force: true });
  console.log(JSON.stringify({ podadas: plano.length, mbLiberados: plano.reduce((s, p) => s + p.mb, 0), mantidas: [...manter] }));
}
