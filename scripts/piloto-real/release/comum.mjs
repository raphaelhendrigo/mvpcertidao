/**
 * Caminhos e utilitários COMUNS da release paralela do piloto real.
 *
 * Tudo mora FORA do repositório e FORA do `dist/` do serviço antigo (:8081):
 *
 *   <RAIZ>\releases\<sha12>\        checkout limpo do SHA remoto + build próprio
 *   <RAIZ>\runtime\config\          piloto.env, snapshot.json, manifesto-<sha12>.json, releases.json
 *   <RAIZ>\runtime\segredos\        segredos gerados (ACL restrita), nunca impressos
 *   <RAIZ>\runtime\dados\           SQLite de autenticação do piloto
 *   <RAIZ>\runtime\logs\            log da aplicação e saída do processo
 *   <RAIZ>\runtime\piloto.pid.json  processo em execução
 *
 * O diretório <RAIZ> tem ACL restrita (usuário, SYSTEM, Administradores).
 */

import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const RAIZ = process.env.PILOTO_RAIZ ?? "C:\\Users\\20386\\certidao\\piloto-real";
export const REPO = process.env.PILOTO_REPO ?? "C:\\Users\\20386\\certidao\\mvp-certidoes-etcm";
export const RELEASES = path.join(RAIZ, "releases");
export const RUNTIME = path.join(RAIZ, "runtime");
export const CONFIG = path.join(RUNTIME, "config");
export const SEGREDOS = path.join(RUNTIME, "segredos");
export const DADOS = path.join(RUNTIME, "dados");
export const LOGS = path.join(RUNTIME, "logs");
export const PID_FILE = path.join(RUNTIME, "piloto.pid.json");
export const ARQ_ENV = path.join(CONFIG, "piloto.env");
export const ARQ_SNAPSHOT = path.join(CONFIG, "snapshot.json");
export const ARQ_RELEASES = path.join(CONFIG, "releases.json");
export const PORTA = Number(process.env.PILOTO_PORTA ?? "8099");
export const BRANCH = "feat/saneamento-assistido-curadoria";

export function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

export function sha256Arquivo(caminho) {
  return sha256(fs.readFileSync(caminho));
}

export function listar(raiz, base = raiz) {
  const r = [];
  for (const e of fs.readdirSync(raiz, { withFileTypes: true })) {
    const c = path.join(raiz, e.name);
    if (e.isDirectory()) r.push(...listar(c, base));
    else r.push(path.relative(base, c).split(path.sep).join("/"));
  }
  return r.sort();
}

export function hashDaLista(arquivos) {
  const linhas = Object.keys(arquivos)
    .sort()
    .map((k) => `${k}:${arquivos[k]}`);
  return sha256(Buffer.from(linhas.join("\n"), "utf8"));
}

export function lerEnv(arquivo) {
  const env = {};
  for (const linha of fs.readFileSync(arquivo, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(linha.trim());
    if (m) env[m[1]] = m[2];
  }
  return env;
}

export function escreverRestrito(arquivo, conteudo) {
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  fs.writeFileSync(arquivo, conteudo, { encoding: "utf8" });
  // Somente o usuario atual e SYSTEM: sem heranca da pasta.
  execFileSync("icacls", [arquivo, "/inheritance:r", "/grant:r", `${process.env.USERDOMAIN}\\${process.env.USERNAME}:F`, "/grant:r", "*S-1-5-18:F"], {
    stdio: "ignore"
  });
}

export function aleatorio(bytes) {
  return randomBytes(bytes).toString("base64url");
}

/** Senha legível com as quatro classes (política de complexidade). */
export function senhaInicial(tamanho = 20) {
  const grupos = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "#%+=-_"];
  const todos = grupos.join("");
  const out = grupos.map((g) => g[randomBytes(1)[0] % g.length]);
  while (out.length < tamanho) out.push(todos[randomBytes(1)[0] % todos.length]);
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = randomBytes(1)[0] % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out.join("");
}

export function git(args, cwd = REPO) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

export function lerJson(arquivo, padrao = null) {
  try {
    return JSON.parse(fs.readFileSync(arquivo, "utf8"));
  } catch {
    return padrao;
  }
}

export function pidVivo(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

/** Linha de comando de um PID (para confirmar que é o processo do piloto antes de agir). */
export function linhaDeComando(pid) {
  try {
    return execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`],
      { encoding: "utf8", windowsHide: true }
    ).trim();
  } catch {
    return "";
  }
}

export function pidNaPorta(porta) {
  try {
    const s = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", `(Get-NetTCPConnection -LocalPort ${Number(porta)} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`],
      { encoding: "utf8", windowsHide: true }
    ).trim();
    return s ? Number(s) : null;
  } catch {
    return null;
  }
}

export async function http(url, opcoes = {}) {
  const controle = new AbortController();
  const t = setTimeout(() => controle.abort(), opcoes.timeoutMs ?? 10_000);
  try {
    const r = await fetch(url, { ...opcoes, signal: controle.signal, redirect: "manual" });
    const texto = await r.text();
    let json = null;
    try {
      json = JSON.parse(texto);
    } catch {
      json = null;
    }
    return { status: r.status, headers: r.headers, texto, json };
  } finally {
    clearTimeout(t);
  }
}
