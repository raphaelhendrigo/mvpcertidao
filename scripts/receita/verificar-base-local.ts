/**
 * VERIFICA a base RFB publicada com a MESMA identidade do runtime do piloto
 * (processo rebaixado + EXECUTE AS rfb_leitor): mês de referência, contagens (metadados),
 * consulta de um CNPJ sintético (deve vir NAO_ENCONTRADO), consulta de um CNPJ EXISTENTE
 * tirado da própria base (deve vir ENCONTRADO; o valor não é impresso) e recusa de leitura
 * fora do esquema `rfb`. Saída só com contagens e status.
 *
 *   powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/receita/verificar-base-local.ts --banco rfb_cnpj_AAAAMM" -Saida ../piloto-real/evidencias/rfb/verificacao-AAAAMM.txt
 */
const i = process.argv.indexOf("--banco");
const banco = i >= 0 ? process.argv[i + 1] : "";
Object.assign(process.env, {
  RFB_BASE_LOCAL_BANCO: banco, RFB_BASE_LOCAL_USUARIO_LEITOR: "rfb_leitor",
  APP_DB_HOST: "localhost", APP_DB_PORT: "14333", APP_DB_ENCRYPT: "true", APP_DB_TRUST_SERVER_CERTIFICATE: "true"
});

async function main() {
  if (!/^rfb_cnpj_\d{6}$/.test(banco)) throw new Error("Informe --banco rfb_cnpj_AAAAMM.");
  const { consultarRfb, fecharRfbDb } = await import("../../src/server/db/rfbDb");
  const { DadosAbertosRfbLocal } = await import("../../src/server/domain/emissao/receitaFontes");
  const { cnpjSintetico } = await import("../../src/server/domain/cnpjSintetico");
  try {
    const meta = await consultarRfb<{ mes: string; natureza: string }>("SELECT mes_referencia AS mes, natureza FROM rfb.metadados", []);
    // Contagem pelos metadados (sem varrer 70+ milhoes de linhas no tempo-limite do runtime).
    const contagem = async (t: string) => Number((await consultarRfb<{ n: number }>(`SELECT SUM(p.rows) AS n FROM sys.partitions p WHERE p.object_id = OBJECT_ID(N'rfb.${t}') AND p.index_id IN (0, 1)`, []))[0].n);
    const totais = { empresas: await contagem("empresa"), estabelecimentos: await contagem("estabelecimento"), naturezas: await contagem("natureza"), motivos: await contagem("motivo"), municipios: await contagem("municipio") };
    const t0 = Date.now();
    const sintetico = await new DadosAbertosRfbLocal(consultarRfb, "verificacao").consultar(cnpjSintetico(1));
    const ms = Date.now() - t0;
    // CNPJ existente: exercita o caminho completo (registro + mesma raiz, consulta com 2 parâmetros).
    const existente = (await consultarRfb<{ cnpj: string }>("SELECT TOP (1) cnpj FROM rfb.estabelecimento WHERE situacao = 2", []))[0]?.cnpj;
    const real = existente ? await new DadosAbertosRfbLocal(consultarRfb, "verificacao").consultar(existente) : null;
    let foraDoEsquema = "LIDO (FALHA)";
    try {
      await consultarRfb("SELECT TOP (1) nome FROM ctl.arquivo", []);
    } catch {
      foraDoEsquema = "RECUSADO";
    }
    console.log(JSON.stringify({ banco, metadados: meta[0] ?? null, totais, consultaSintetica: { status: sintetico.status, dataReferencia: sintetico.dataReferencia, ms }, consultaExistente: { status: real?.status ?? "SEM_AMOSTRA", comMesmaRaiz: Array.isArray(real?.mesmaRaiz) }, leituraForaDoEsquemaRfb: foraDoEsquema }));
  } finally {
    await fecharRfbDb();
  }
}
main().catch((e) => {
  console.error(String(e?.message ?? e).slice(0, 300));
  process.exitCode = 1;
});
export {};
