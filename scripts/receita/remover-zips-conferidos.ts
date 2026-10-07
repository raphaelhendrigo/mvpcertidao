/**
 * REMOVE os ZIPs de um mês da RFB depois de CONFERIR que são reabaixáveis e
 * auditáveis: SHA-256 local = manifesto, arquivo CONCLUIDO no banco do mês com o
 * mesmo SHA e mês publicado. Sem --confirmo, só mostra o plano.
 *
 *   npx tsx scripts/receita/remover-zips-conferidos.ts --mes 2026-09
 *   npx tsx scripts/receita/remover-zips-conferidos.ts --mes 2026-09 --confirmo remover-zips-2026-09
 *
 * Terminal ELEVADO (lê `ctl.arquivo`, que o leitor da aplicação não enxerga).
 * O manifesto fica; a remoção é registrada em `remocao-zips-<data>.json` na pasta.
 */
import fs from "node:fs";
import path from "node:path";
import { argumento, conectar } from "../piloto-real/lib/sqlLocal";
import { sha256Arquivo } from "./lib/downloadRfb";
import { PASTA_RFB } from "./lib/liberaveis";
import { conferirZipsParaRemocao } from "./lib/rotacao";

async function main() {
  const mes = argumento("mes") ?? "";
  if (!/^\d{4}-\d{2}$/.test(mes)) throw new Error("Informe --mes AAAA-MM.");
  const pasta = path.resolve(argumento("pasta") ?? path.join(PASTA_RFB, mes));
  const banco = `rfb_cnpj_${mes.replace("-", "")}`;
  const manifesto = JSON.parse(fs.readFileSync(path.join(pasta, "manifesto-download.json"), "utf8")) as { arquivos: Array<{ nome: string; bytes: number; sha256: string }> };
  const nomes = fs.readdirSync(pasta).filter((n) => n.toLowerCase().endsWith(".zip")).sort();
  const locais = [];
  for (const nome of nomes) locais.push({ nome, bytes: fs.statSync(path.join(pasta, nome)).size, sha256: await sha256Arquivo(path.join(pasta, nome)) });
  const db = await conectar(banco, "remover-zips");
  let concluidos: Array<{ nome: string; sha256: string }> = [];
  let mesPublicado: string | null = null;
  try {
    concluidos = (await db.request().query<{ nome: string; sha256: string }>("SELECT nome, sha256 FROM ctl.arquivo WHERE estado = 'CONCLUIDO'")).recordset;
    mesPublicado = (await db.request().query<{ m: string }>("IF OBJECT_ID(N'rfb.metadados', N'U') IS NOT NULL SELECT TOP (1) mes_referencia AS m FROM rfb.metadados")).recordset?.[0]?.m ?? null;
  } finally {
    await db.close();
  }
  const r = conferirZipsParaRemocao({ mes, manifesto: manifesto.arquivos, locais, concluidosNoBanco: concluidos, mesPublicado });
  const bytes = r.removiveis.reduce((s, x) => s + x.bytes, 0);
  const resumo = { mes, pasta, banco, zips: locais.length, removiveis: r.removiveis.length, gbLiberaveis: +(bytes / 1024 ** 3).toFixed(2), problemas: r.problemas };
  if (argumento("confirmo") !== `remover-zips-${mes}`) {
    console.log(JSON.stringify({ ...resumo, plano: true, paraRemover: `--confirmo remover-zips-${mes}` }));
    return;
  }
  if (r.problemas.length || r.removiveis.length === 0) throw new Error(`REMOCAO_RECUSADA ${JSON.stringify(r.problemas)}`);
  for (const x of r.removiveis) fs.rmSync(path.join(pasta, x.nome));
  const registro = path.join(pasta, `remocao-zips-${new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "")}.json`);
  fs.writeFileSync(registro, JSON.stringify({ ...resumo, removidos: r.removiveis, removidosEm: new Date().toISOString(), manifestoMantido: "manifesto-download.json" }, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ ...resumo, removidos: r.removiveis.length, registro }));
}

main().catch((e) => {
  console.error(String(e?.message ?? e).slice(0, 1500));
  process.exitCode = 1;
});
