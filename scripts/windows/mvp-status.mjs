/**
 * STATUS do ambiente de HOMOLOGACAO INTERNA (Fase 2). NAO altera nada.
 *
 *   npm run homolog:status
 */

import {
  detectarProblemas,
  ehBackend,
  inventariarProcessos,
  lerLock,
  lerPidFile,
  pidNaPorta,
  raizDoProjeto
} from "./mvpProcesses.mjs";
import { execFileSync } from "node:child_process";

const PORTA = Number(process.env.APP_PORT ?? 8081);
const raiz = raizDoProjeto();
const processos = inventariarProcessos(raiz);
const portaOcupadaPor = pidNaPorta(PORTA);
const lock = lerLock(raiz);
const pidFile = lerPidFile(raiz);

let commit = "?";
let sujo = false;
try {
  commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", cwd: raiz }).trim();
  sujo = execFileSync("git", ["status", "--porcelain"], { encoding: "utf8", cwd: raiz })
    .split(/\r?\n/)
    .some((l) => l.trim() !== "" && !l.startsWith("??"));
} catch {
  /* sem git */
}

console.log("=== MVP Certidoes - ambiente de HOMOLOGACAO INTERNA ===");
console.log(`repositorio : ${raiz}`);
console.log(`commit      : ${commit}${sujo ? " (working tree SUJA)" : ""}`);
console.log(`porta       : ${PORTA} -> ${portaOcupadaPor === null ? "livre" : `PID ${portaOcupadaPor}`}`);

console.log(`\nprocessos do projeto: ${processos.length}`);
if (processos.length > 0) {
  console.log("  PID     TIPO            INICIO             COMANDO");
  for (const p of processos.sort((a, b) => a.pid - b.pid)) {
    const marca = ehBackend(p.tipo) ? "*" : " ";
    console.log(
      `${marca} ${String(p.pid).padEnd(7)} ${p.tipo.padEnd(15)} ${(p.inicio || "?").padEnd(18)} ${p.resumo}`
    );
  }
  console.log("  (* = backend: abre o SQLite e escuta a porta)");
}

console.log(`\nlock do SQLite: ${lock === null ? "ausente" : `PID ${lock.pid} (${lock.label}), dono vivo=${lock.pidVivo}`}`);
console.log(`PID file      : ${pidFile === null ? "ausente" : `${pidFile.pid} (commit ${pidFile.commit ?? "?"}, ${pidFile.iniciadoEm ?? "?"})`}`);

const problemas = detectarProblemas(processos, {
  porta: PORTA,
  portaOcupadaPor,
  lock,
  pidFile: pidFile === null ? null : String(pidFile.pid)
});

if (problemas.length === 0) {
  console.log("\nOK: nenhum problema operacional detectado.");
  process.exit(0);
}
console.log("");
for (const p of problemas) console.log(`[${p.gravidade.toUpperCase()}] ${p.codigo}: ${p.mensagem}`);
process.exit(problemas.some((p) => p.gravidade === "erro") ? 1 : 0);
