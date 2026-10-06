/**
 * ENSAIO DE FALHA FECHADA — o piloto NÃO sobe (ou não serve dado) quando algo
 * diverge do manifesto.
 *
 *   node scripts/piloto-real/verificar-falha-fechada.mjs [--saida <json>]      (partida: qualquer terminal)
 *   node scripts/piloto-real/verificar-falha-fechada.mjs --banco [--saida ...]  (snapshot do banco: REBAIXADO)
 *
 * Cada cenário sobe `dist/server/index.js` de uma CÓPIA temporária da release
 * atual (a release instalada nunca é alterada), numa porta de ensaio, com UMA
 * divergência, e confere o código de recusa. O ambiente vem do `piloto.env`
 * (segredos não são impressos).
 */

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ARQ_ENV, ARQ_RELEASES, CONFIG, RELEASES, hashDaLista, http, lerEnv, lerJson } from "./release/comum.mjs";
import { exigirOptIn } from "./lib/ensaioSeguro.mjs";

if (!exigirOptIn("falha fechada (processos temporarios)")) process.exit(0);
// O modo de banco antigo compartilhava a persistencia do piloto vivo.
if (process.argv.includes("--banco")) throw new Error("BLOQUEADO: ensaio de banco exige clone independente e procedimento especifico; nao use o banco vivo.");

const PORTA_ENSAIO = 8098;
const res = [];
function ok(nome, cond, detalhe = "") {
  res.push({ nome, ok: Boolean(cond), detalhe });
  console.log(`${cond ? "  OK  " : " FALHA"} | ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
}

const sha12 = lerJson(ARQ_RELEASES).atual;
const original = path.join(RELEASES, sha12);
const manifestoOriginal = lerJson(path.join(CONFIG, `manifesto-${sha12}.json`));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "piloto-falha-fechada-"));
const filhos = new Set();

/** Cópia da release (dist + node_modules por junção, para não duplicar 300 MB). */
function copiaDaRelease(nome) {
  const dir = path.join(tmp, nome);
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.join(original, "dist"), path.join(dir, "dist"), { recursive: true });
  fs.symlinkSync(path.join(original, "node_modules"), path.join(dir, "node_modules"), "junction");
  return dir;
}

function manifestoPara(dir, alteracoes = {}) {
  const m = { ...manifestoOriginal, porta: PORTA_ENSAIO, ...alteracoes };
  const arq = path.join(dir, "manifesto-ensaio.json");
  fs.writeFileSync(arq, JSON.stringify(m, null, 2));
  return arq;
}

/** Sobe e espera: sai sozinho (recusa) ou fica no ar (devolve o processo). */
async function subir(dir, envExtra) {
  const env = { ...process.env, ...lerEnv(ARQ_ENV), APP_PORT: String(PORTA_ENSAIO), ...envExtra,
    APP_HOST: "127.0.0.1", SQLITE_PATH: path.join(dir, "auth-isolada.sqlite"), LOG_DIR: path.join(dir, "logs"),
    // Mesmo se uma guarda regredir, nao existe conexao com o banco do piloto.
    APP_DB_HOST: "127.0.0.1", APP_DB_PORT: "1" };
  let saida = "";
  const p = spawn(process.execPath, [path.join(dir, "dist", "server", "index.js")], { cwd: dir, env, windowsHide: true });
  filhos.add(p);
  p.stdout.on("data", (d) => (saida += d));
  p.stderr.on("data", (d) => (saida += d));
  const fim = new Promise((resolve, reject) => { p.once("exit", resolve); p.once("error", reject); });
  let timer;
  const codigo = await Promise.race([fim, new Promise((r) => { timer = setTimeout(() => r("no-ar"), 25_000); })]).finally(() => clearTimeout(timer));
  return { codigo, saida, processo: p };
}

async function recusaNaPartida(nome, dir, envExtra, codigoEsperado) {
  const r = await subir(dir, envExtra);
  if (r.codigo === "no-ar") r.processo.kill();
  ok(`${nome}: recusa na partida (${codigoEsperado})`, r.codigo !== "no-ar" && r.saida.includes(codigoEsperado), r.codigo === "no-ar" ? "SUBIU (indevido)" : `exit=${r.codigo}`);
}

try {
  if (!process.argv.includes("--banco")) {
    const base = copiaDaRelease("base");
    const man = manifestoPara(base);

    await recusaNaPartida("porta diferente da do manifesto", base, { PILOTO_MANIFESTO_ARQUIVO: man, APP_PORT: "8097" }, "PILOTO_PORTA_DIVERGENTE");
    await recusaNaPartida("conexao com a replica configurada", base, { PILOTO_MANIFESTO_ARQUIVO: man, SQLSERVER_HOST: "host-de-teste" }, "PILOTO_COM_CONEXAO_ETCM");
    await recusaNaPartida("runtime com acesso ao snapshot-base", base, { PILOTO_MANIFESTO_ARQUIVO: man, PILOTO_SNAPSHOT_BANCO: manifestoOriginal.snapshotBanco }, "RUNTIME_COM_ACESSO_AO_SNAPSHOT");
    await recusaNaPartida("exportacao ligada", base, { PILOTO_MANIFESTO_ARQUIVO: man, PILOTO_EXPORTACAO_HABILITADA: "true" }, "PILOTO_FLAG_DIVERGENTE");
    await recusaNaPartida("banco de trabalho = lab", base, { PILOTO_MANIFESTO_ARQUIVO: man, APP_DB_DATABASE: "mvp_certidoes_lab" }, "PILOTO_BANCO_PROIBIDO");
    await recusaNaPartida("fonte replica no piloto", base, { PILOTO_MANIFESTO_ARQUIVO: man, FONTE_MODO: "replica" }, "PILOTO_EXIGE_SNAPSHOT_REAL");
    await recusaNaPartida("sem manifesto", base, { PILOTO_MANIFESTO_ARQUIVO: "" }, "PILOTO_SEM_MANIFESTO");

    const outroCommit = manifestoPara(base, { commit: "f".repeat(40) });
    await recusaNaPartida("manifesto de outro commit", base, { PILOTO_MANIFESTO_ARQUIVO: outroCommit }, "PILOTO_COMMIT_DIVERGENTE");

    const alterada = copiaDaRelease("alterada");
    fs.appendFileSync(path.join(alterada, "dist", "server", "app.js"), "\n// alteracao nao revisada\n");
    await recusaNaPartida("arquivo do dist alterado", alterada, { PILOTO_MANIFESTO_ARQUIVO: manifestoPara(alterada) }, "PILOTO_ARQUIVO_ALTERADO");

    const extra = copiaDaRelease("extra");
    fs.writeFileSync(path.join(extra, "dist", "server", "nao-revisado.js"), "module.exports = 1;\n");
    await recusaNaPartida("arquivo A MAIS no dist", extra, { PILOTO_MANIFESTO_ARQUIVO: manifestoPara(extra) }, "PILOTO_ARQUIVO_NAO_DECLARADO");

    const adulterado = { ...manifestoOriginal.arquivos, "dist/server/fantasma.js": "0".repeat(64) };
    await recusaNaPartida(
      "manifesto adulterado (lista sem o hash correspondente)",
      base,
      { PILOTO_MANIFESTO_ARQUIVO: manifestoPara(base, { arquivos: adulterado }) },
      "PILOTO_MANIFESTO_ADULTERADO"
    );
    ok("controle: hash da lista original confere", hashDaLista(manifestoOriginal.arquivos) === manifestoOriginal.arquivosHash);
  } else {
    // Snapshot do BANCO diferente do manifesto: o processo sobe, mas a curadoria
    // responde INDISPONIVEL — nenhum caso e servido. Precisa de token REBAIXADO.
    const base = copiaDaRelease("banco");
    const man = manifestoPara(base, { inventarioHashAplicavel: "0".repeat(64) });
    // SQLite de autenticacao COPIADO: o ensaio nao disputa o lock do piloto no ar.
    const sqliteEnsaio = path.join(base, "auth-ensaio.sqlite");
    fs.copyFileSync(lerEnv(ARQ_ENV).SQLITE_PATH, sqliteEnsaio);
    const r = await subir(base, { PILOTO_MANIFESTO_ARQUIVO: man, SQLITE_PATH: sqliteEnsaio, LOG_DIR: path.join(base, "logs") });
    if (r.codigo !== "no-ar") {
      ok("processo sobe para o ensaio de banco", false, `exit=${r.codigo}`);
    } else {
      const B = `http://127.0.0.1:${PORTA_ENSAIO}`;
      const tec = lerJson(path.join(path.dirname(ARQ_ENV), "..", "segredos", "tecnicos.json"));
      const l = await fetch(`${B}/api/auth/login`, {
        method: "POST",
        headers: { Origin: B, "Content-Type": "application/json" },
        body: JSON.stringify({ username: "tecnico.adjudicador", password: tec["tecnico.adjudicador"].senha })
      });
      const cookie = l.headers.get("set-cookie")?.split(";")[0] ?? "";
      const sit = await http(`${B}/api/curadoria/situacao`, { headers: { Origin: B, Cookie: cookie } });
      const fila = await http(`${B}/api/curadoria/casos?fila=PILOTO_REAL`, { headers: { Origin: B, Cookie: cookie } });
      const faixa = await http(`${B}/api/piloto/banner`);
      r.processo.kill();
      ok("login no processo de ensaio", l.status === 200, `status=${l.status}`);
      ok("faixa continua visivel", faixa.json?.ativo === true);
      ok(
        "banco com snapshot diferente do manifesto: curadoria INDISPONIVEL",
        sit.json?.disponivel === false && sit.json?.codigo === "PILOTO_SNAPSHOT_DIVERGENTE",
        `codigo=${sit.json?.codigo}`
      );
      ok("nenhum caso servido (503, nao lista vazia)", fila.status === 503 && !Array.isArray(fila.json?.itens), `status=${fila.status}`);
    }
  }
} finally {
  for (const p of filhos) {
    if (p.exitCode === null && p.signalCode === null) {
      const fim = new Promise((resolve) => p.once("exit", resolve));
      p.kill();
      await fim;
    }
  }
  const relativo = path.relative(os.tmpdir(), tmp);
  if (!relativo || relativo.startsWith("..") || path.isAbsolute(relativo) || !path.basename(tmp).startsWith("piloto-falha-fechada-")) throw new Error("Diretorio temporario inesperado; limpeza recusada.");
  fs.rmSync(tmp, { recursive: true, force: true });
}

const falhas = res.filter((r) => !r.ok).length;
console.log(`RESULTADO falha-fechada ${res.length - falhas}/${res.length}`);
const i = process.argv.indexOf("--saida");
if (i >= 0) fs.writeFileSync(process.argv[i + 1], JSON.stringify({ geradoEm: new Date().toISOString(), res }, null, 2));
if (falhas > 0) process.exitCode = 2;
