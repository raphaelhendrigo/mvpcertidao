/**
 * PARA o piloto — e SÓ o piloto.
 *
 *   node scripts/piloto-real/release/parar.mjs
 *
 * Antes de encerrar, confere que o PID do arquivo ainda é o processo da
 * release do piloto (linha de comando dentro de <RAIZ>\releases) e que NÃO é
 * o dono da porta 8081. Um PID reciclado nunca é encerrado.
 *
 * O servidor é um processo de console sem janela: no Windows não há sinal de
 * término gracioso para ele. O encerramento é forçado — o que é seguro aqui:
 * o SQL Server desfaz transação aberta na queda da conexão, o sql.js grava o
 * arquivo inteiro a cada escrita, e o lock de escrita de dono morto é
 * reconhecido como órfão na próxima partida.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { PID_FILE, RELEASES, lerJson, linhaDeComando, pidNaPorta, pidVivo } from "./comum.mjs";

const info = lerJson(PID_FILE);
if (!info?.pid || !pidVivo(info.pid)) {
  console.log("[parar] piloto nao esta no ar.");
  if (fs.existsSync(PID_FILE)) fs.rmSync(PID_FILE);
  process.exit(0);
}
if (pidNaPorta(8081) === info.pid) throw new Error("RECUSADO: o PID do arquivo e o dono da porta 8081 (servico antigo).");
const cmd = linhaDeComando(info.pid);
if (!cmd.toLowerCase().includes(RELEASES.toLowerCase())) {
  throw new Error(`RECUSADO: o PID ${info.pid} nao e processo de release do piloto (PID reciclado?).`);
}
execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `Stop-Process -Id ${info.pid} -Force`], { windowsHide: true });
const limite = Date.now() + 15_000;
while (Date.now() < limite && pidVivo(info.pid)) await new Promise((r) => setTimeout(r, 300));
if (pidVivo(info.pid)) throw new Error(`O processo ${info.pid} nao terminou.`);
fs.rmSync(PID_FILE, { force: true });
console.log(`[parar] piloto (pid ${info.pid}, release ${info.release}) encerrado. Servico :8081 nao foi tocado.`);
