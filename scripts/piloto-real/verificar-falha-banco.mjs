/**
 * ENSAIO DE FALHA DO BANCO do piloto — terminal ELEVADO (tira o banco do ar).
 *
 *   node scripts/piloto-real/verificar-falha-banco.mjs [--saida <json>]
 *
 * 1. com o banco no ar, a fila responde;
 * 2. banco do PILOTO em OFFLINE: a API falha FECHADA — erro, nunca lista vazia
 *    que pareça "nada a fazer", e sem host, instância ou login na resposta;
 * 3. banco de volta: a API se recupera sozinha, sem reiniciar o processo.
 *
 * Só o banco do piloto é tocado. O snapshot-base, o lab e os ensaios não.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { SEGREDOS, lerJson } from "./release/comum.mjs";
import { exigirOptIn } from "./lib/ensaioSeguro.mjs";

if (!exigirOptIn("falha de banco (OFFLINE/ONLINE)")) process.exit(0);

const BASE = "http://127.0.0.1:8099";
const BANCO = "mvp_certidoes_piloto_real_202609";
const SQLCMD = "C:\\Program Files\\Microsoft SQL Server\\Client SDK\\ODBC\\170\\Tools\\Binn\\SQLCMD.EXE";
const res = [];
function ok(nome, cond, detalhe = "") {
  res.push({ nome, ok: Boolean(cond), detalhe });
  console.log(`${cond ? "  OK  " : " FALHA"} | ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
}
function sql(texto) {
  execFileSync(SQLCMD, ["-S", "localhost,14333", "-E", "-C", "-b", "-l", "10", "-t", "45", "-Q",
    `IF CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)) <> N'MVPCERTIDOES' THROW 51000, 'Instancia inesperada', 1; ${texto}`], { stdio: "ignore", windowsHide: true, timeout: 60000 });
}
async function req(cookie, caminho) {
  const r = await fetch(`${BASE}${caminho}`, { signal: AbortSignal.timeout(20000), headers: { Origin: BASE, Cookie: cookie } });
  const texto = await r.text();
  let json = null;
  try {
    json = JSON.parse(texto);
  } catch {
    json = null;
  }
  return { status: r.status, json, texto };
}

const tec = lerJson(path.join(SEGREDOS, "tecnicos.json"));
const l = await fetch(`${BASE}/api/auth/login`, {
  signal: AbortSignal.timeout(15000),
  method: "POST",
  headers: { Origin: BASE, "Content-Type": "application/json" },
  body: JSON.stringify({ username: "tecnico.adjudicador", password: tec["tecnico.adjudicador"].senha })
});
const cookie = l.headers.get("set-cookie")?.split(";")[0] ?? "";
ok("login antes da falha", l.status === 200, `status=${l.status}`);
const antes = await req(cookie, "/api/curadoria/casos?fila=PILOTO_REAL&pagina=1&tamanhoPagina=5");
ok("fila responde com o banco no ar", antes.status === 200 && antes.json?.total > 0, `total=${antes.json?.total}`);
if (res.some((r) => !r.ok)) throw new Error("Precondicoes falharam; banco nao sera colocado OFFLINE.");

try {
  sql(`ALTER DATABASE [${BANCO}] SET OFFLINE WITH ROLLBACK IMMEDIATE;`);
  ok("banco do piloto posto OFFLINE (ensaio)", true);
  const durante = await req(cookie, "/api/curadoria/casos?fila=PILOTO_REAL&pagina=1&tamanhoPagina=5");
  ok("API falha fechada: erro, nao lista vazia", durante.status >= 500 && !Array.isArray(durante.json?.itens), `status=${durante.status} code=${durante.json?.error?.code}`);
  ok("resposta sem topologia (host, instancia, login, banco)", !/MVPCERTIDOES|localhost|14333|TCM\\|mvp_certidoes_/i.test(durante.texto));
  const ficha = await req(cookie, "/api/piloto/situacao");
  ok("situacao do piloto tambem falha fechada", ficha.status >= 500, `status=${ficha.status}`);
} finally {
  sql(`ALTER DATABASE [${BANCO}] SET ONLINE;`);
  console.log("  ....  | banco do piloto de volta ONLINE");
}

let recuperou = false;
const limite = Date.now() + 90_000;
while (Date.now() < limite) {
  const r = await req(cookie, "/api/curadoria/casos?fila=PILOTO_REAL&pagina=1&tamanhoPagina=5");
  if (r.status === 200 && r.json?.total === antes.json?.total) {
    recuperou = true;
    break;
  }
  await new Promise((x) => setTimeout(x, 3000));
}
ok("API se recupera sozinha quando o banco volta (sem reiniciar o processo)", recuperou);

const falhas = res.filter((r) => !r.ok).length;
console.log(`RESULTADO falha-banco ${res.length - falhas}/${res.length}`);
const i = process.argv.indexOf("--saida");
if (i >= 0) fs.writeFileSync(process.argv[i + 1], JSON.stringify({ geradoEm: new Date().toISOString(), res }, null, 2));
if (falhas > 0) process.exitCode = 2;
