/**
 * ROLLBACK DA APLICAÇÃO do piloto para a release ANTERIOR.
 *
 *   node scripts/piloto-real/release/rollback.mjs --confirmo <sha12-anterior>
 *
 * Troca `atual` <-> `anterior` em releases.json. Não para nem sobe nada
 * sozinho (quem para e sobe é parar.mjs / iniciar.ps1, em terminal próprio):
 * assim a troca é um ato registrado e reversível, e o operador vê cada passo.
 *
 * Rollback de DADOS é outro procedimento (backup-restaurar-piloto.ps1): voltar
 * a aplicação não desfaz decisão gravada no banco do piloto.
 */

import fs from "node:fs";
import path from "node:path";
import { ARQ_RELEASES, CONFIG, RELEASES, lerJson } from "./comum.mjs";

const r = lerJson(ARQ_RELEASES);
if (!r?.anterior) throw new Error("Nao ha release anterior registrada.");
const i = process.argv.indexOf("--confirmo");
if (i < 0 || process.argv[i + 1] !== r.anterior) throw new Error(`Confirme com --confirmo ${r.anterior}.`);
if (!fs.existsSync(path.join(RELEASES, r.anterior, "dist", "server", "index.js")) || !fs.existsSync(path.join(CONFIG, `manifesto-${r.anterior}.json`))) {
  throw new Error(`A release anterior ${r.anterior} nao esta integra no disco.`);
}
const novo = { ...r, atual: r.anterior, anterior: r.atual, historico: [...(r.historico ?? []), { rollbackDe: r.atual, para: r.anterior, em: new Date().toISOString() }] };
fs.writeFileSync(ARQ_RELEASES, JSON.stringify(novo, null, 2));
console.log(`[rollback] release atual: ${novo.atual} (era ${novo.anterior}). Agora: parar.mjs e iniciar.ps1.`);
