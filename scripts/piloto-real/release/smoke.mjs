/**
 * SMOKE do piloto no ar — sem login, sem dado.
 *
 *   node scripts/piloto-real/release/smoke.mjs [--base http://127.0.0.1:8099]
 *
 * Confere: /, /emissao-certidoes e /health respondem; a faixa do piloto está
 * ativa com o snapshot do manifesto; a curadoria exige login; a emissão pública
 * é recusada com código próprio; rotas fora do piloto são recusadas; toda
 * resposta de API e página traz `no-store`; nenhum HTML/JS aponta para :8081.
 */

import path from "node:path";
import { PORTA, RUNTIME, http, lerJson } from "./comum.mjs";

const i = process.argv.indexOf("--base");
const BASE = i >= 0 ? process.argv[i + 1] : `http://127.0.0.1:${PORTA}`;
const res = [];
function ok(nome, cond, detalhe = "") {
  res.push({ nome, ok: Boolean(cond), detalhe });
  console.log(`${cond ? "  OK  " : " FALHA"} | ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
}

const raiz = await http(`${BASE}/`);
ok("GET / responde a SPA", raiz.status === 200 && /<div id="root">/.test(raiz.texto), `status=${raiz.status}`);
ok("GET / sem cache", /no-store/.test(raiz.headers.get("cache-control") ?? ""));
const emissao = await http(`${BASE}/emissao-certidoes`);
ok("GET /emissao-certidoes responde", emissao.status === 200, `status=${emissao.status}`);
const health = await http(`${BASE}/health`);
ok("GET /health ok e piloto=true", health.status === 200 && health.json?.ok === true && health.json?.piloto === true, `environment=${health.json?.environment}`);
const faixa = await http(`${BASE}/api/piloto/banner`);
ok("faixa do piloto ativa com snapshot", faixa.json?.ativo === true && /^SNAPREAL-/.test(faixa.json?.snapshotId ?? ""), `${faixa.json?.snapshotId} de ${faixa.json?.dataSnapshot}`);
ok("texto da faixa", /SEM EFEITO NA CERTID/.test(faixa.json?.texto ?? ""));
const cur = await http(`${BASE}/api/curadoria/situacao`);
ok("curadoria exige login", cur.status === 401, `status=${cur.status}`);
const pil = await http(`${BASE}/api/piloto/situacao`);
ok("situacao do piloto exige login", pil.status === 401, `status=${pil.status}`);
const emi = await http(`${BASE}/api/public/certidoes/pj/consultar`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: BASE },
  body: JSON.stringify({ criterio: "nome", valor: "teste-do-smoke" })
});
ok("emissao publica recusada no piloto", emi.status === 403 && emi.json?.error?.code === "EMISSAO_DESABILITADA_NO_PILOTO", `status=${emi.status} code=${emi.json?.error?.code}`);
// Emissao por CNPJ (ADR-025): autenticada; a rota publica continua sem emissao.
const emiCnpj = await http(`${BASE}/api/piloto/emissao/consultar`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: BASE },
  body: JSON.stringify({ cnpj: "smoke-sem-login" })
});
ok("emissao por CNPJ exige login", emiCnpj.status === 401, `status=${emiCnpj.status}`);
const emiLote = await http(`${BASE}/api/piloto/emissao/lotes`);
ok("lotes da emissao exigem login", emiLote.status === 401, `status=${emiLote.status}`);
const verif = await http(`${BASE}/api/piloto/emissao/verificar`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: BASE },
  body: JSON.stringify({ codigo: "0000-0000-0000" })
});
const ind = await http(`${BASE}/api/piloto/emissao/indicadores`);
ok("indicadores da emissao exigem login", ind.status === 401, `status=${ind.status}`);
const anx = await http(`${BASE}/api/piloto/emissao/anexos/00000000-0000-4000-8000-000000000000`);
ok("anexo da verificacao exige login", anx.status === 401, `status=${anx.status}`);
ok("verificacao responde sem login e sem dados", verif.status === 200 && verif.json?.autentica === false && !("cnpj" in (verif.json ?? {})), `status=${verif.status}`);
for (const rota of ["/api/dashboard", "/api/admin/saneamento/export", "/api/feedback"]) {
  const r = await http(`${BASE}${rota}`);
  ok(`rota fora do piloto recusada: ${rota}`, r.status === 403 && r.json?.error?.code === "PILOTO_ROTA_DESABILITADA", `status=${r.status}`);
}
ok("API com no-store", /no-store/.test(faixa.headers.get("cache-control") ?? ""));
const scripts = [...raiz.texto.matchAll(/src="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]);
let ref8081 = false;
for (const s of scripts) {
  const js = await http(`${BASE}${s}`);
  if (/:8081\b/.test(js.texto)) ref8081 = true;
}
ok("bundle nao referencia :8081", !ref8081 && scripts.length > 0, `${scripts.length} script(s)`);
let temFaixa = false;
for (const s of scripts) if ((await http(`${BASE}${s}`)).texto.includes("faixa-frescor")) temFaixa = true;
ok("faixa de frescor do eTCM presente no bundle", temFaixa);
const estado = lerJson(path.join(RUNTIME, "estado-emissao.json"));
ok("faixa de frescor calculada pelo servidor", /^Dados do eTCM até \d{2}\/\d{2}\/\d{4} \(\d+ dias?\)$/.test(estado?.recorte?.texto ?? ""), estado?.recorte ? `${estado.recorte.texto} [${estado.recorte.nivel}]` : "estado-emissao.json ausente");

const falhas = res.filter((r) => !r.ok).length;
console.log(`RESULTADO smoke ${res.length - falhas}/${res.length}`);
if (falhas > 0) process.exitCode = 2;
