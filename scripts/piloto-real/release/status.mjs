/**
 * STATUS do piloto e do serviço antigo — somente leitura.
 *
 *   node scripts/piloto-real/release/status.mjs [--json]
 *
 * Piloto: PID vivo e dono da porta, linha de comando da release, /health,
 * faixa (snapshot), manifesto. Serviço antigo (:8081): PID e /health, para
 * provar que continua igual — nunca é tocado.
 */

import path from "node:path";
import { ARQ_RELEASES, CONFIG, PID_FILE, PORTA, RELEASES, RUNTIME, http, lerJson, linhaDeComando, pidNaPorta, pidVivo } from "./comum.mjs";

const pid = lerJson(PID_FILE);
const releases = lerJson(ARQ_RELEASES, {});
const r = { piloto: {}, servicoAntigo: {} };

r.piloto.pidArquivo = pid?.pid ?? null;
r.piloto.vivo = pid?.pid ? pidVivo(pid.pid) : false;
r.piloto.pidNaPorta = pidNaPorta(PORTA);
r.piloto.releaseEmExecucao = pid?.release ?? null;
r.piloto.releaseAtual = releases.atual ?? null;
r.piloto.releaseAnterior = releases.anterior ?? null;
r.piloto.releaseUltimaSubida = releases.emExecucao ?? null;
if (r.piloto.vivo) {
  const cmd = linhaDeComando(pid.pid);
  r.piloto.linhaDeComandoDaRelease = cmd.includes(path.join(RELEASES, pid.release));
}
try {
  const h = await http(`http://127.0.0.1:${PORTA}/health`, { timeoutMs: 4000 });
  r.piloto.health = { status: h.status, ok: h.json?.ok ?? null, piloto: h.json?.piloto ?? null, environment: h.json?.environment ?? null };
  const b = await http(`http://127.0.0.1:${PORTA}/api/piloto/banner`, { timeoutMs: 4000 });
  r.piloto.faixa = b.json;
} catch {
  r.piloto.health = { status: null, ok: false };
}
const man = pid?.release ? lerJson(path.join(CONFIG, `manifesto-${pid.release}.json`)) : null;
r.piloto.manifesto = man ? { commit: man.commit.slice(0, 12), porta: man.porta, banco: man.bancoPiloto, snapshot: man.snapshotId, arquivos: Object.keys(man.arquivos).length } : null;

// Frescor do eTCM gravado pelo proprio servidor (rotina a cada 10 min): so datas e contagens.
const estado = lerJson(path.join(RUNTIME, "estado-emissao.json"));
r.piloto.frescorEtcm = estado ? { geradoEm: estado.geradoEm, recorte: estado.recorte, replica: estado.replica, reavaliacao: estado.reavaliacao } : null;

r.servicoAntigo.pidNaPorta8081 = pidNaPorta(8081);
try {
  const h = await http("http://10.20.1.214:8081/health", { timeoutMs: 5000 });
  r.servicoAntigo.health = { status: h.status, ok: h.json?.ok ?? null, environment: h.json?.environment ?? null };
} catch {
  r.servicoAntigo.health = { status: null, ok: false };
}

if (process.argv.includes("--json")) console.log(JSON.stringify(r, null, 2));
else {
  console.log(`[status] piloto: pid=${r.piloto.pidArquivo} vivo=${r.piloto.vivo} donoDaPorta=${r.piloto.pidNaPorta} release=${r.piloto.releaseEmExecucao} (atual=${r.piloto.releaseAtual}, ultimaSubida=${r.piloto.releaseUltimaSubida ?? "-"}, anterior=${r.piloto.releaseAnterior})`);
  console.log(`[status] piloto: health=${JSON.stringify(r.piloto.health)} faixa=${r.piloto.faixa?.ativo ? `${r.piloto.faixa.snapshotId} de ${r.piloto.faixa.dataSnapshot}` : "inativa"}`);
  const fe = r.piloto.frescorEtcm;
  console.log(`[status] eTCM: ${fe ? `recorte ${fe.recorte?.id ?? "-"}: ${fe.recorte?.texto} [${fe.recorte?.nivel}]; replica: ${fe.replica ? `${fe.replica.texto} [${fe.replica.nivel}], medida em ${String(fe.replica.medidoEm).slice(0, 10)}, ${fe.replica.recomendacao}` : "nao medida"} (estado de ${fe.geradoEm})` : "estado-emissao.json ausente (release sem rotina de frescor ou piloto parado)"}`);
  console.log(`[status] servico antigo :8081: pid=${r.servicoAntigo.pidNaPorta8081} health=${JSON.stringify(r.servicoAntigo.health)}`);
}
