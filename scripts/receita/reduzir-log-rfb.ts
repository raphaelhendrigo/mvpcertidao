/**
 * REDUZ o log de um banco mensal da RFB já carregado (recuperação SIMPLE):
 * CHECKPOINT e SHRINKFILE do log para 256 MB. Não toca nos dados nem bloqueia a
 * leitura do piloto; o log cresce de novo se uma carga precisar.
 *
 *   npx tsx scripts/receita/reduzir-log-rfb.ts --banco rfb_cnpj_202609 --confirmo rfb_cnpj_202609
 *
 * Terminal ELEVADO.
 */
import { argumento, conectar, exigirMigrador } from "../piloto-real/lib/sqlLocal";
import { reduzirLog } from "./lib/bancoRfbSqlServer";

async function main() {
  const banco = (argumento("banco") ?? "").toLowerCase();
  if (!/^rfb_cnpj_\d{6}$/.test(banco)) throw new Error("Banco fora do padrao rfb_cnpj_AAAAMM.");
  if (argumento("confirmo") !== banco) throw new Error(`Confirme com --confirmo ${banco}.`);
  const db = await conectar(banco, "reduzir-log-rfb");
  try {
    await exigirMigrador(db);
    console.log(JSON.stringify({ banco, ...(await reduzirLog(db)) }));
  } finally {
    await db.close();
  }
}

main().catch((e) => {
  console.error(String(e?.message ?? e).slice(0, 500));
  process.exitCode = 1;
});
