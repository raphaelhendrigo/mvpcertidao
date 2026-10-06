/**
 * ENSAIO DE REINÍCIO do piloto real — o que foi gravado antes de parar tem de
 * estar lá depois de subir, e o trabalho tem de continuar dali.
 *
 *   node scripts/piloto-real/verificar-reinicio-piloto-real.mjs --fase antes
 *   (parar.mjs  +  iniciar.ps1)
 *   node scripts/piloto-real/verificar-reinicio-piloto-real.mjs --fase depois [--saida <json>]
 *
 * ANTES: revisor1 entra, assume um caso NOVO (reserva + versão) e o estado vai
 * para runtime\segredos\reinicio.json (ACL restrita — contém o cookie).
 * DEPOIS: a MESMA sessão continua válida, o caso continua EM_ANALISE reservado
 * por ele, e a decisão com a versão guardada é aceita.
 */

import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SEGREDOS, escreverRestrito, lerJson } from "./release/comum.mjs";
import { argumento, exigirOptIn } from "./lib/ensaioSeguro.mjs";

if (!exigirOptIn("reinicio (reserva e decisao tecnica)")) process.exit(0);

const BASE = "http://127.0.0.1:8099";
const fase = argumento("fase");
if (!["antes", "depois"].includes(fase)) throw new Error("--fase antes|depois obrigatoria.");
const iSaida = process.argv.indexOf("--saida");
const ARQ = path.join(SEGREDOS, "reinicio.json");
const res = [];
function ok(nome, cond, detalhe = "") {
  res.push({ nome, ok: Boolean(cond), detalhe });
  console.log(`${cond ? "  OK  " : " FALHA"} | ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
}
async function req(cookie, metodo, caminho, corpo, extras = {}) {
  const headers = { Origin: BASE, ...extras };
  if (cookie) headers.Cookie = cookie;
  if (corpo !== undefined) headers["Content-Type"] = "application/json";
  const r = await fetch(`${BASE}${caminho}`, { method: metodo, headers, signal: AbortSignal.timeout(15000), body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  let json = null;
  try {
    json = await r.json();
  } catch {
    json = null;
  }
  return { status: r.status, json, cookie: r.headers.get("set-cookie")?.split(";")[0] ?? null };
}

if (fase === "antes") {
  const tec = lerJson(path.join(SEGREDOS, "tecnicos.json"));
  const login = await req(null, "POST", "/api/auth/login", { username: "tecnico.revisor1", password: tec["tecnico.revisor1"].senha });
  ok("revisor1 entra antes do reinicio", login.status === 200, `status=${login.status}`);
  if (login.status !== 200 || !login.cookie) throw new Error("Login falhou; ensaio interrompido.");
  const fila = await req(login.cookie, "GET", "/api/curadoria/casos?fila=PILOTO_REAL&estados=NOVO&pagina=1&tamanhoPagina=5");
  const caso = fila.json?.itens?.[0];
  const assumir = caso ? await req(login.cookie, "POST", `/api/curadoria/casos/${caso.id}/assumir`) : { status: 0 };
  ok("assume um caso NOVO (reserva gravada)", assumir.status === 200, `status=${assumir.status}`);
  if (assumir.status !== 200) throw new Error("Reserva falhou; estado de retomada nao gravado.");
  escreverRestrito(ARQ, JSON.stringify({ cookie: login.cookie, casoId: caso?.id, versao: assumir.json?.versao, em: new Date().toISOString() }));
} else if (fase === "depois") {
  const e = lerJson(ARQ);
  const me = await req(e.cookie, "GET", "/api/auth/me");
  ok("a MESMA sessao continua valida depois do reinicio", me.status === 200 && me.json?.user?.username === "tecnico.revisor1");
  const det = await req(e.cookie, "GET", `/api/curadoria/casos/${e.casoId}`);
  ok("o caso continua EM_ANALISE e reservado", det.json?.caso?.estado === "EM_ANALISE" && det.json?.caso?.reservadoPor !== null, `estado=${det.json?.caso?.estado}`);
  ok("a versao do caso nao mudou com o reinicio", det.json?.caso?.versao === e.versao);
  if (res.some((r) => !r.ok)) throw new Error("Precondicoes de retomada falharam; nenhuma decisao enviada.");
  const ficha = await req(e.cookie, "GET", `/api/piloto/casos/${e.casoId}/ficha`);
  const dec = await req(
    e.cookie,
    "POST",
    `/api/curadoria/casos/${e.casoId}/decisao`,
    {
      resultado: "EVIDENCIA_INSUFICIENTE",
      relacao: null,
      justificativa: "Ensaio de reinicio: decisao registrada com a versao guardada antes da parada.",
      evidenciasVistas: (ficha.json?.evidencias ?? []).slice(0, 1).map((x) => x.ref),
      propoeValor: false,
      contradizEvidencia: false,
      versaoCasoVista: e.versao
    },
    { "Idempotency-Key": `reinicio-${randomBytes(6).toString("hex")}` }
  );
  ok("decisao com a versao de antes do reinicio e aceita", dec.status === 200, `${dec.status} ${dec.json?.estadoNovo ?? dec.json?.error?.code}`);
  if (dec.status === 200) fs.rmSync(ARQ, { force: true });
} else {
  throw new Error("--fase antes|depois");
}
const falhas = res.filter((r) => !r.ok).length;
console.log(`RESULTADO reinicio-${fase} ${res.length - falhas}/${res.length}`);
if (iSaida >= 0) fs.writeFileSync(process.argv[iSaida + 1], JSON.stringify({ fase, geradoEm: new Date().toISOString(), res }, null, 2));
if (falhas > 0) process.exitCode = 2;
