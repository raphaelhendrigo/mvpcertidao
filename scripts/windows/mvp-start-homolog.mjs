/**
 * INICIA o backend de HOMOLOGACAO INTERNA (Fase 2).
 *
 *   npm run homolog:start
 *   npm run homolog:start -- --sujo         permite working tree suja
 *   npm run homolog:start -- --sem-verificar pula check/build (documentado)
 *
 * DECISOES:
 *   - homologacao roda `dist/server/index.js`, NUNCA `npm run dev`. O dev usa
 *     `tsx watch`, que reinicia a cada alteracao de arquivo: um servidor que se
 *     reinicia sozinho nao serve para demonstrar nem homologar;
 *   - inicia UMA instancia. Se ja houver backend do projeto, RECUSA — foi
 *     exatamente assim que surgiram dois escritores do mesmo SQLite;
 *   - so retorna sucesso depois de o /health responder;
 *   - grava PID file em `data/` (fora do Git) com PID, commit, provider e hora.
 */

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  caminhoPidFile,
  ehBackend,
  inventariarProcessos,
  lerLock,
  pidNaPorta,
  raizDoProjeto
} from "./mvpProcesses.mjs";

const PORTA = Number(process.env.APP_PORT ?? 8081);
const PERMITIR_SUJO = process.argv.includes("--sujo");
const SEM_VERIFICAR = process.argv.includes("--sem-verificar");
const TIMEOUT_HEALTH_MS = 60000;

const raiz = raizDoProjeto();
process.chdir(raiz);

function abortar(mensagem) {
  console.error(`[start] FALHA: ${mensagem}`);
  process.exit(1);
}

// 1) Working tree
const sujo = execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" })
  .split(/\r?\n/)
  .filter((l) => l.trim() !== "" && !l.startsWith("??"));
if (sujo.length > 0 && !PERMITIR_SUJO) {
  abortar(
    `working tree suja (${sujo.length} arquivo(s) modificado(s)). O que roda em homologacao deve ` +
      "corresponder a um commit. Use --sujo se for deliberado."
  );
}
if (sujo.length > 0) console.warn(`[start] AVISO: working tree suja; seguindo por --sujo.`);

// 2) Ja existe backend?
const jaNoAr = inventariarProcessos(raiz).filter((p) => ehBackend(p.tipo));
if (jaNoAr.length > 0) {
  abortar(
    `ja existe backend do projeto no ar (PID ${jaNoAr.map((p) => p.pid).join(", ")}). ` +
      "Dois backends escrevem no MESMO app.sqlite. Rode `npm run homolog:stop` antes."
  );
}

// 3) Lock
const lock = lerLock(raiz);
if (lock !== null && lock.pidVivo) {
  abortar(`o lock do SQLite esta detido pelo PID VIVO ${lock.pid} (${lock.label}). Encerre-o antes.`);
}
if (lock !== null) console.warn(`[start] AVISO: lock remanescente do PID ${lock.pid} (morto); sera reaproveitado.`);

// 4) Porta
const ocupante = pidNaPorta(PORTA);
if (ocupante !== null) abortar(`a porta ${PORTA} esta ocupada pelo PID ${ocupante}. Verifique antes de iniciar.`);

// 5) Verificacao
if (!SEM_VERIFICAR) {
  for (const alvo of ["check", "build"]) {
    console.log(`[start] npm run ${alvo}...`);
    try {
      // `npm` no Windows e um .cmd: sem `shell: true`, o execFileSync nao o
      // executa corretamente e o comando "falha" mesmo quando passaria.
      execFileSync("npm", ["run", alvo], { stdio: "inherit", shell: true });
    } catch {
      abortar(`\`npm run ${alvo}\` falhou. Corrija antes de subir a homologacao.`);
    }
  }
} else {
  console.warn("[start] AVISO: check/build IGNORADOS por --sem-verificar.");
}

const entrada = path.join(raiz, "dist", "server", "index.js");
if (!fs.existsSync(entrada)) abortar(`${entrada} nao existe. Rode \`npm run build\`.`);

// 6) Inicia UMA instancia, desanexada
console.log(`[start] iniciando dist/server/index.js na porta ${PORTA}...`);
const log = fs.openSync(path.join(raiz, "data", "homolog.out.log"), "a");
const filho = spawn(process.execPath, [entrada], {
  cwd: raiz,
  detached: true,
  stdio: ["ignore", log, log],
  env: { ...process.env, APP_PORT: String(PORTA) }
});
filho.unref();

// 7) Health check
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
const limite = Date.now() + TIMEOUT_HEALTH_MS;
let saudavel = false;
while (Date.now() < limite) {
  await new Promise((r) => setTimeout(r, 1000));
  try {
    const resposta = await fetch(`http://127.0.0.1:${PORTA}/health`);
    if (resposta.ok) {
      saudavel = true;
      break;
    }
  } catch {
    /* ainda subindo */
  }
}

if (!saudavel) {
  console.error(`[start] o backend nao respondeu /health em ${TIMEOUT_HEALTH_MS / 1000}s.`);
  console.error("[start] veja data/homolog.out.log. Rode `npm run homolog:stop` para limpar.");
  process.exit(1);
}

const pidFile = {
  pid: filho.pid,
  porta: PORTA,
  commit,
  provider: process.env.APP_PERSISTENCE_PROVIDER ?? "sqljs",
  iniciadoEm: new Date().toISOString(),
  ambiente: "homologacao-interna"
};
fs.writeFileSync(caminhoPidFile(raiz), `${JSON.stringify(pidFile, null, 2)}\n`, "utf8");

console.log(`[start] OK: backend de homologacao no ar (PID ${filho.pid}, commit ${commit}, porta ${PORTA}).`);
console.log(`[start] PID file: ${caminhoPidFile(raiz)}`);
console.log("[start] ATENCAO: ambiente de HOMOLOGACAO INTERNA. Sem validade oficial.");
