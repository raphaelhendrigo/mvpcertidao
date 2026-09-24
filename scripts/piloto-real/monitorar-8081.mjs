/**
 * MONITOR PASSIVO DO SERVICO ANTIGO EM :8081 durante a rodada do piloto real.
 *
 * O que ele faz, e SO isto:
 *   - a cada intervalo, le o PID que escuta em 8081, o instante de criacao desse
 *     processo, o commit declarado em `data/homolog.pid.json` e o `/health`;
 *   - compara com a linha de base gravada na primeira amostra;
 *   - grava uma linha JSON por amostra em `<runtime>/monitor/monitor-8081.jsonl`.
 *
 * O que ele NUNCA faz: reiniciar, parar, reparar ou escrever qualquer coisa no
 * servico antigo ou no checkout dele. Se algo mudar, ele grava um INCIDENTE e
 * para o PILOTO (o processo de :8099, pelo arquivo de PID do piloto) — a regra
 * da rodada e "se :8081 mudar, pare o piloto e registre; nao tente reparar".
 *
 * Encerramento: crie o arquivo `<runtime>/monitor/PARAR` ou mate o processo.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const RAIZ = process.env.PILOTO_RAIZ ?? "C:\\Users\\20386\\certidao\\piloto-real";
const DIR = path.join(RAIZ, "monitor");
const ARQ = path.join(DIR, "monitor-8081.jsonl");
const PARAR = path.join(DIR, "PARAR");
const INCIDENTE = path.join(DIR, "INCIDENTE-8081.json");
const PID_JSON = process.env.HOMOLOG_PID_JSON ?? "C:\\Users\\20386\\certidao\\mvp-certidoes-etcm\\data\\homolog.pid.json";
const HEALTH = process.env.HOMOLOG_HEALTH_URL ?? "http://10.20.1.214:8081/health";
const PID_PILOTO = path.join(RAIZ, "runtime", "piloto.pid.json");
const INTERVALO_MS = Number(process.env.MONITOR_INTERVALO_MS ?? 300_000);
const UMA_VEZ = process.argv.includes("--uma-vez");

fs.mkdirSync(DIR, { recursive: true });

function ps(comando) {
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", comando], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 30_000
  }).trim();
}

async function amostrar() {
  const instante = new Date().toISOString();
  let pid = null;
  let criadoEm = null;
  try {
    const bruto = ps(
      "$c = Get-NetTCPConnection -LocalPort 8081 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; " +
        "if ($c) { $p = Get-Process -Id $c.OwningProcess; '{0}|{1}' -f $c.OwningProcess, $p.StartTime.ToUniversalTime().ToString('o') }"
    );
    if (bruto) {
      const [p, c] = bruto.split("|");
      pid = Number(p);
      criadoEm = c;
    }
  } catch {
    /* sem listener: pid fica null e a comparacao acusa */
  }

  let commit = null;
  try {
    commit = JSON.parse(fs.readFileSync(PID_JSON, "utf8")).commit ?? null;
  } catch {
    commit = null;
  }

  let health = null;
  try {
    const controle = new AbortController();
    const timer = setTimeout(() => controle.abort(), 10_000);
    const r = await fetch(HEALTH, { signal: controle.signal });
    clearTimeout(timer);
    const corpo = await r.json();
    health = { status: r.status, ok: corpo.ok === true, version: corpo.version ?? null, environment: corpo.environment ?? null };
  } catch (erro) {
    health = { status: null, ok: false, erro: erro instanceof Error ? erro.name : "desconhecido" };
  }

  return { instante, pid, criadoEm, commit, health };
}

function lerBase() {
  if (!fs.existsSync(ARQ)) return null;
  const primeira = fs.readFileSync(ARQ, "utf8").split(/\r?\n/).find((l) => l.trim() !== "");
  return primeira ? JSON.parse(primeira) : null;
}

function divergencias(base, atual) {
  const d = [];
  if (base.pid !== atual.pid) d.push(`pid ${base.pid} -> ${atual.pid}`);
  if (base.criadoEm !== atual.criadoEm) d.push(`criadoEm ${base.criadoEm} -> ${atual.criadoEm}`);
  if (base.commit !== atual.commit) d.push(`commit ${base.commit} -> ${atual.commit}`);
  if (base.health?.ok !== atual.health?.ok) d.push(`health.ok ${base.health?.ok} -> ${atual.health?.ok}`);
  if (base.health?.version !== atual.health?.version) d.push(`version ${base.health?.version} -> ${atual.health?.version}`);
  return d;
}

function pararPiloto() {
  try {
    const info = JSON.parse(fs.readFileSync(PID_PILOTO, "utf8"));
    if (Number.isInteger(info.pid)) {
      process.kill(info.pid);
      return `piloto (pid ${info.pid}) encerrado pelo monitor`;
    }
  } catch {
    return "piloto nao estava no ar";
  }
  return "piloto sem pid valido";
}

async function ciclo() {
  const atual = await amostrar();
  const base = lerBase();
  const diffs = base ? divergencias(base, atual) : [];
  const linha = { ...atual, papel: base ? "amostra" : "linha-de-base", divergencias: diffs };
  fs.appendFileSync(ARQ, `${JSON.stringify(linha)}\n`);
  if (diffs.length > 0 && !fs.existsSync(INCIDENTE)) {
    const acao = pararPiloto();
    fs.writeFileSync(INCIDENTE, JSON.stringify({ detectadoEm: atual.instante, base, atual, diffs, acao }, null, 2));
    console.error(`[monitor-8081] INCIDENTE: ${diffs.join("; ")} — ${acao}`);
  }
  console.log(`[monitor-8081] ${atual.instante} pid=${atual.pid} commit=${atual.commit} health=${atual.health?.ok} ${diffs.length ? "DIVERGENTE" : "igual"}`);
}

await ciclo();
if (!UMA_VEZ) {
  while (!fs.existsSync(PARAR)) {
    await new Promise((r) => setTimeout(r, INTERVALO_MS));
    if (fs.existsSync(PARAR)) break;
    await ciclo();
  }
  console.log("[monitor-8081] encerrado por PARAR.");
}
