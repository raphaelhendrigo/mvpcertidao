/**
 * PARA o backend de HOMOLOGACAO INTERNA (Fase 2).
 *
 *   npm run homolog:stop            para o backend do projeto
 *   npm run homolog:stop -- --tudo  para tambem vite/concurrently do projeto
 *
 * GARANTIAS:
 *   - encerra SOMENTE PIDs cuja linha de comando pertence a ESTE repositorio;
 *   - NUNCA executa `Stop-Process` generico em `node` (a maquina tem outros);
 *   - pede encerramento GRACIOSO primeiro (CloseMainWindow/Ctrl+Break), aguarda,
 *     e so usa forca como ultimo recurso;
 *   - remove o PID file apenas depois de confirmar que o processo saiu;
 *   - verifica a liberacao do LOCK e da PORTA.
 *
 * NOTA HONESTA (Windows): um processo Node sem console proprio nao recebe sinal
 * de encerramento gracioso de forma confiavel. Tentamos o caminho suave, mas na
 * pratica o encerramento costuma exigir forca — e por isso a liberacao do lock
 * depende da deteccao de orfao, nao do handler de sinal.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import {
  caminhoPidFile,
  ehBackend,
  inventariarProcessos,
  lerLock,
  pidNaPorta,
  raizDoProjeto
} from "./mvpProcesses.mjs";

const PORTA = Number(process.env.APP_PORT ?? 8081);
const TUDO = process.argv.includes("--tudo");
const ESPERA_MS = 8000;

const raiz = raizDoProjeto();
const processos = inventariarProcessos(raiz);
const alvos = TUDO ? processos : processos.filter((p) => ehBackend(p.tipo));

if (alvos.length === 0) {
  console.log("[stop] Nenhum processo do projeto para encerrar.");
  const pf = caminhoPidFile(raiz);
  if (fs.existsSync(pf)) {
    fs.rmSync(pf, { force: true });
    console.log("[stop] PID file orfao removido.");
  }
  process.exit(0);
}

console.log(`[stop] alvos (SOMENTE deste repositorio): ${alvos.map((a) => `${a.pid}/${a.tipo}`).join(", ")}`);

function vivo(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (erro) {
    return erro.code === "EPERM";
  }
}

// 1) Gracioso
for (const alvo of alvos) {
  try {
    execFileSync("powershell", [
      "-NoProfile",
      "-Command",
      `$p = Get-Process -Id ${alvo.pid} -ErrorAction SilentlyContinue; if ($p) { [void]$p.CloseMainWindow() }`
    ]);
    console.log(`[stop] encerramento gracioso solicitado ao PID ${alvo.pid}.`);
  } catch {
    /* segue para a espera */
  }
}

const limite = Date.now() + ESPERA_MS;
while (Date.now() < limite && alvos.some((a) => vivo(a.pid))) {
  await new Promise((r) => setTimeout(r, 400));
}

// 2) Forca, apenas no que sobrou E apenas em PID do projeto
const resistentes = alvos.filter((a) => vivo(a.pid));
for (const alvo of resistentes) {
  // Reconfirma a identidade ANTES de forcar: o PID pode ter sido reciclado.
  const aindaDoProjeto = inventariarProcessos(raiz).some((p) => p.pid === alvo.pid);
  if (!aindaDoProjeto) {
    console.log(`[stop] PID ${alvo.pid} nao e mais deste projeto (reciclado): NAO sera encerrado.`);
    continue;
  }
  try {
    execFileSync("powershell", ["-NoProfile", "-Command", `Stop-Process -Id ${alvo.pid} -Force`]);
    console.log(`[stop] PID ${alvo.pid} encerrado a forca (nao respondeu em ${ESPERA_MS} ms).`);
  } catch (erro) {
    console.error(`[stop] falha ao encerrar PID ${alvo.pid}: ${erro.message}`);
  }
}

await new Promise((r) => setTimeout(r, 1200));

// 3) Verificacoes
const restantes = inventariarProcessos(raiz).filter((p) => (TUDO ? true : ehBackend(p.tipo)));
if (restantes.length > 0) {
  console.error(`[stop] AINDA no ar: ${restantes.map((r) => r.pid).join(", ")}`);
  process.exitCode = 1;
} else {
  console.log("[stop] nenhum backend do projeto no ar.");
}

const pf = caminhoPidFile(raiz);
if (fs.existsSync(pf) && restantes.length === 0) {
  fs.rmSync(pf, { force: true });
  console.log("[stop] PID file removido.");
}

const lock = lerLock(raiz);
if (lock === null) {
  console.log("[stop] lock do SQLite liberado.");
} else if (lock.pidVivo) {
  console.error(`[stop] lock AINDA detido por PID vivo ${lock.pid}.`);
  process.exitCode = 1;
} else {
  console.log(`[stop] lock remanescente do PID ${lock.pid} (morto) — sera reaproveitado automaticamente.`);
}

const portaAgora = pidNaPorta(PORTA);
console.log(`[stop] porta ${PORTA}: ${portaAgora === null ? "livre" : `ainda em uso por PID ${portaAgora}`}`);
