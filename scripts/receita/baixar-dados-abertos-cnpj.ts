/**
 * BAIXA os dados abertos do CNPJ (Receita Federal) de um mês de referência.
 *
 *   npx tsx scripts/receita/baixar-dados-abertos-cnpj.ts --mes AAAA-MM --pasta C:\Users\20386\certidao\rfb-dados-abertos\AAAA-MM
 *
 * Fonte vigente (verificada em 07/10/2026): compartilhamento público da RFB
 * `https://arquivos.receitafederal.gov.br/index.php/s/gn672Ad4CF8N6TK`, pasta
 * `Dados/Cadastros/CNPJ/AAAA-MM`. A URL já mudou ao longo do tempo
 * (dadosabertos.rfb.gov.br/CNPJ/dados_abertos_cnpj/ e
 * arquivos.receitafederal.gov.br/dados/cnpj/dados_abertos_cnpj/, hoje 404). Se
 * mudar de novo, informe `--base` e `--token`.
 *
 * PREFLIGHT: recusa se o disco da pasta não comportar os ZIPs que faltam + 20%,
 * dizendo quanto falta e o que pode ser liberado. Para não guardar todos os ZIPs,
 * use o importador com `--baixar --descartar-zip-apos-importar`.
 *
 * Só baixa o que a emissão usa (Empresas, Estabelecimentos, Naturezas,
 * Motivos e Municípios). Retoma downloads parciais (`.part` + Range), confere
 * o tamanho anunciado e grava `manifesto-download.json` com URL, mês, tamanho,
 * data de modificação e SHA-256 de cada ZIP. Nenhum dado é impresso.
 */
import fs from "node:fs";
import path from "node:path";
import { avaliarPreflight, mensagemRecusa } from "./lib/capacidade";
import { baixarArquivo, compartilhamento, FONTE_PADRAO, listarMes, livreBytes, sha256Arquivo, type FonteRfb } from "./lib/downloadRfb";
import { motivoIgnorado, tipoDoArquivo } from "./lib/layoutRfb";
import { hibernacaoLiberavel, releasesLiberaveis, zipsLiberaveis } from "./lib/liberaveis";

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const fonte: FonteRfb = { base: arg("base") ?? FONTE_PADRAO.base, token: arg("token") ?? FONTE_PADRAO.token };
const mes = arg("mes") ?? "";
const pasta = path.resolve(arg("pasta") ?? "");
const apenas = arg("apenas"); // ex.: "Empresas1.zip" para ensaio com um arquivo

async function main() {
  if (!/^\d{4}-\d{2}$/.test(mes)) throw new Error("Informe --mes AAAA-MM.");
  if (!arg("pasta")) throw new Error("Informe --pasta.");
  fs.mkdirSync(pasta, { recursive: true });
  const inicio = Date.now();
  const todos = await listarMes(fonte, mes);
  if (todos.length === 0) throw new Error(`RFB_MES_SEM_ARQUIVOS ${mes}`);
  const usados = todos.filter((i) => tipoDoArquivo(i.nome) && (!apenas || i.nome === apenas));
  const ignorados = todos.filter((i) => !tipoDoArquivo(i.nome)).map((i) => ({ nome: i.nome, bytes: i.bytes, motivo: motivoIgnorado(i.nome) }));
  const totalBytes = usados.reduce((s, i) => s + i.bytes, 0);
  const ausentes = usados.filter((i) => !(fs.existsSync(path.join(pasta, i.nome)) && fs.statSync(path.join(pasta, i.nome)).size === i.bytes));
  const bytesAusentes = ausentes.reduce((s, i) => s + i.bytes, 0);
  const pf = avaliarPreflight({
    modo: "SO_DOWNLOAD", bytesZips: totalBytes, bytesZipsAusentes: bytesAusentes, bytesMaiorZip: Math.max(0, ...usados.map((i) => i.bytes)),
    bytesDadosBancoDestino: 0, bytesLogBancoDestino: 0, livreDiscoDados: livreBytes(pasta), livreDiscoPasta: livreBytes(pasta), mesmoDisco: true, express: false
  });
  console.log(JSON.stringify({ etapa: "plano", mes, arquivos: usados.length, gb: +(totalBytes / 1e9).toFixed(2), gbAusentes: +(bytesAusentes / 1e9).toFixed(2), preflightOk: pf.ok, ignorados: ignorados.length }));
  if (!pf.ok) {
    throw new Error(mensagemRecusa(pf, [...zipsLiberaveis().filter((l) => !l.descricao.includes(mes)), ...releasesLiberaveis(), ...hibernacaoLiberavel()]));
  }
  const arquivos = [];
  for (const item of usados) {
    const t0 = Date.now();
    const caminho = await baixarArquivo(fonte, mes, pasta, item);
    const hash = await sha256Arquivo(caminho);
    arquivos.push({ nome: item.nome, tipo: tipoDoArquivo(item.nome), bytes: item.bytes, modificadoNaFonte: item.modificado, sha256: hash });
    console.log(JSON.stringify({ etapa: "baixado", arquivo: item.nome, mb: +(item.bytes / 1e6).toFixed(1), segundos: Math.round((Date.now() - t0) / 1000) }));
  }
  const manifesto = {
    formato: "rfb-cnpj-download/1",
    mesReferencia: mes,
    fonte: { compartilhamento: compartilhamento(fonte), webdav: `${fonte.base}/Dados/Cadastros/CNPJ/${mes}/`, verificadaEm: new Date().toISOString() },
    arquivos,
    ignorados,
    totalBytes,
    duracaoSegundos: Math.round((Date.now() - inicio) / 1000)
  };
  const saida = path.join(pasta, apenas ? `manifesto-download-${apenas}.json` : "manifesto-download.json");
  fs.writeFileSync(saida, JSON.stringify(manifesto, null, 2));
  console.log(JSON.stringify({ etapa: "concluido", manifesto: saida, arquivos: arquivos.length, segundos: manifesto.duracaoSegundos }));
}

main().catch((e) => {
  console.error(String(e?.message ?? e).slice(0, 2000));
  process.exitCode = 1;
});
