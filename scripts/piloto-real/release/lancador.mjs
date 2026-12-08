/**
 * LANÇADOR do piloto — sobe o servidor da release ATUAL como processo do
 * usuário (sem serviço Windows, sem tarefa agendada), destacado, com o
 * `piloto.env` e o manifesto da release.
 *
 * Deve rodar com o token REBAIXADO (iniciar.ps1 chama via rebaixado.ps1): o
 * filho herda o token, e a guarda de runtime recusa sysadmin de qualquer forma.
 *
 *   node scripts/piloto-real/release/lancador.mjs [--release <sha12>]
 *
 * Recusa: porta ocupada, processo do piloto já no ar, release sem manifesto,
 * ou processo elevado.
 */

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ARQ_ENV, ARQ_RELEASES, CONFIG, LOGS, PID_FILE, PORTA, RELEASES, http, lerEnv, lerJson, pidNaPorta, pidVivo } from "./comum.mjs";
import { registrarSubida } from "./releasesJson.mjs";

function log(m) {
  console.log(`[lancador] ${m}`);
}

/** Sai depois de o event loop esvaziar (sem process.exit abrupto com sockets abertos). */
function terminar(codigo) {
  process.exitCode = codigo;
  setTimeout(() => process.exit(codigo), 250).unref();
}

const i = process.argv.indexOf("--release");
const releases = lerJson(ARQ_RELEASES, {});
const sha12 = i >= 0 ? process.argv[i + 1] : releases.atual;
if (!sha12) throw new Error("Nenhuma release instalada (releases.json sem 'atual').");
const dirRelease = path.join(RELEASES, sha12);
const manifesto = path.join(CONFIG, `manifesto-${sha12}.json`);
if (!fs.existsSync(path.join(dirRelease, "dist", "server", "index.js")) || !fs.existsSync(manifesto)) {
  throw new Error(`Release ${sha12} incompleta ou sem manifesto.`);
}

// Processo elevado nao inicia o piloto (a guarda do banco tambem recusaria).
const elevado = execFileSync(
  "powershell.exe",
  ["-NoProfile", "-NonInteractive", "-Command", "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)"],
  { encoding: "utf8", windowsHide: true }
).trim();
if (elevado === "True") throw new Error("Lancador em processo ELEVADO: use iniciar.ps1 (rebaixa o token).");

const anterior = lerJson(PID_FILE);
if (anterior?.pid && pidVivo(anterior.pid)) throw new Error(`Piloto ja no ar (pid ${anterior.pid}). Use parar.mjs antes.`);
const ocupante = pidNaPorta(PORTA);
if (ocupante) throw new Error(`Porta ${PORTA} ocupada pelo pid ${ocupante}.`);

const env = { ...lerEnv(ARQ_ENV), PILOTO_MANIFESTO_ARQUIVO: manifesto };
fs.mkdirSync(LOGS, { recursive: true });
const saida = path.join(LOGS, `processo-${new Date().toISOString().slice(0, 10)}.log`);
const fd = fs.openSync(saida, "a");
// O ambiente do filho e SO o do arquivo + o minimo do sistema: nada do .env do
// repositorio (que tem a conexao da replica) chega aqui — e o cwd e a release,
// que nao tem .env.
const minimo = {};
for (const k of ["SystemRoot", "SYSTEMROOT", "PATH", "Path", "TEMP", "TMP", "USERNAME", "USERDOMAIN", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "COMPUTERNAME", "windir", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "CommonProgramFiles"]) {
  if (process.env[k] !== undefined) minimo[k] = process.env[k];
}
const filho = spawn(process.execPath, [path.join(dirRelease, "dist", "server", "index.js")], {
  cwd: dirRelease,
  env: { ...minimo, ...env, NODE_ENV: "production" },
  detached: true,
  windowsHide: true,
  stdio: ["ignore", fd, fd]
});
filho.unref();
// O descritor do log fica so com o filho: fechar aqui evita que a saida do
// lancador derrube o libuv no Windows (assercao em async.c vista na 1a release).
fs.closeSync(fd);
fs.writeFileSync(
  PID_FILE,
  JSON.stringify({ pid: filho.pid, porta: PORTA, release: sha12, manifesto, iniciadoEm: new Date().toISOString(), log: saida }, null, 2)
);
log(`processo ${filho.pid} iniciado da release ${sha12}; aguardando /health...`);

const limite = Date.now() + 90_000;
let noAr = false;
while (Date.now() < limite) {
  await new Promise((r) => setTimeout(r, 1000));
  if (!pidVivo(filho.pid)) {
    log(`FALHA: o processo terminou na partida. Veja ${saida}.`);
    terminar(1);
    break;
  }
  try {
    const r = await http(`http://127.0.0.1:${PORTA}/health`, { timeoutMs: 3000 });
    if (r.status === 200 && r.json?.piloto === true) {
      log(`NO AR: http://127.0.0.1:${PORTA} (pid ${filho.pid}, environment=${r.json.environment}).`);
      // So agora a release "subiu": a que estava em execucao vira a anterior (volta segura).
      const rel = registrarSubida(lerJson(ARQ_RELEASES, {}), sha12, filho.pid, new Date().toISOString());
      fs.writeFileSync(ARQ_RELEASES, JSON.stringify(rel, null, 2));
      log(`releases.json: em execucao=${rel.emExecucao}, anterior=${rel.anterior ?? "-"}.`);
      noAr = true;
      break;
    }
  } catch {
    /* ainda subindo */
  }
}
if (noAr) terminar(0);
else {
  log("FALHA: /health nao respondeu em 90 s.");
  terminar(1);
}
