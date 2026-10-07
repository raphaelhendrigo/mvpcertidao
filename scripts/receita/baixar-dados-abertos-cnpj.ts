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
 * Só baixa o que a emissão usa (Empresas, Estabelecimentos, Naturezas,
 * Motivos e Municípios). Retoma downloads parciais (`.part` + Range), confere
 * o tamanho anunciado e grava `manifesto-download.json` com URL, mês, tamanho,
 * data de modificação e SHA-256 de cada ZIP. Nenhum dado é impresso.
 *
 * Se a rede bloquear o download, baixe os ZIPs manualmente para a pasta; o
 * importador aceita a pasta local e calcula os SHA-256 ele mesmo.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { motivoIgnorado, tipoDoArquivo } from "./lib/layoutRfb";

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const BASE = arg("base") ?? "https://arquivos.receitafederal.gov.br/public.php/webdav";
const TOKEN = arg("token") ?? "gn672Ad4CF8N6TK";
const SHARE = `https://arquivos.receitafederal.gov.br/index.php/s/${TOKEN}`;
const mes = arg("mes") ?? "";
const pasta = path.resolve(arg("pasta") ?? "");
const apenas = arg("apenas"); // ex.: "Empresas1.zip" para ensaio com um arquivo

type Item = { nome: string; bytes: number; modificado: string | null };

const auth = "Basic " + Buffer.from(`${TOKEN}:`).toString("base64");

async function listar(mesRef: string): Promise<Item[]> {
  const r = await fetch(`${BASE}/Dados/Cadastros/CNPJ/${mesRef}/`, {
    method: "PROPFIND",
    headers: { Depth: "1", authorization: auth }
  });
  if (r.status !== 207) throw new Error(`RFB_LISTAGEM_FALHOU HTTP ${r.status}`);
  const xml = await r.text();
  const itens: Item[] = [];
  for (const bloco of xml.split("<d:response>").slice(1)) {
    const href = /<d:href>([^<]+)<\/d:href>/.exec(bloco)?.[1] ?? "";
    const nome = decodeURIComponent(href.split("/").filter(Boolean).pop() ?? "");
    const bytes = Number(/<d:getcontentlength>(\d+)</.exec(bloco)?.[1] ?? NaN);
    const modificado = /<d:getlastmodified>([^<]+)</.exec(bloco)?.[1] ?? null;
    if (nome.toLowerCase().endsWith(".zip") && Number.isFinite(bytes)) itens.push({ nome, bytes, modificado });
  }
  return itens.sort((a, b) => a.nome.localeCompare(b.nome));
}

async function sha256(arquivo: string): Promise<string> {
  const h = createHash("sha256");
  await pipeline(fs.createReadStream(arquivo), h);
  return h.digest("hex");
}

async function baixar(item: Item): Promise<void> {
  const destino = path.join(pasta, item.nome);
  if (fs.existsSync(destino) && fs.statSync(destino).size === item.bytes) return;
  const parcial = `${destino}.part`;
  const ja = fs.existsSync(parcial) ? fs.statSync(parcial).size : 0;
  const headers: Record<string, string> = { authorization: auth };
  if (ja > 0 && ja < item.bytes) headers.range = `bytes=${ja}-`;
  const r = await fetch(`${BASE}/Dados/Cadastros/CNPJ/${mes}/${encodeURIComponent(item.nome)}`, { headers });
  if (!(r.status === 200 || r.status === 206) || !r.body) throw new Error(`RFB_DOWNLOAD_FALHOU ${item.nome} HTTP ${r.status}`);
  const anexar = r.status === 206;
  await pipeline(Readable.fromWeb(r.body as never), fs.createWriteStream(parcial, { flags: anexar ? "a" : "w" }));
  const tamanho = fs.statSync(parcial).size;
  if (tamanho !== item.bytes) throw new Error(`RFB_TAMANHO_DIVERGENTE ${item.nome}: ${tamanho} de ${item.bytes}`);
  fs.renameSync(parcial, destino);
}

async function main() {
  if (!/^\d{4}-\d{2}$/.test(mes)) throw new Error("Informe --mes AAAA-MM.");
  if (!arg("pasta")) throw new Error("Informe --pasta.");
  fs.mkdirSync(pasta, { recursive: true });
  const inicio = Date.now();
  const todos = await listar(mes);
  if (todos.length === 0) throw new Error(`RFB_MES_SEM_ARQUIVOS ${mes}`);
  const usados = todos.filter((i) => tipoDoArquivo(i.nome) && (!apenas || i.nome === apenas));
  const ignorados = todos.filter((i) => !tipoDoArquivo(i.nome)).map((i) => ({ nome: i.nome, bytes: i.bytes, motivo: motivoIgnorado(i.nome) }));
  const totalBytes = usados.reduce((s, i) => s + i.bytes, 0);
  console.log(JSON.stringify({ etapa: "plano", mes, arquivos: usados.length, gb: +(totalBytes / 1e9).toFixed(2), ignorados: ignorados.length }));
  const arquivos = [];
  for (const item of usados) {
    const t0 = Date.now();
    await baixar(item);
    const hash = await sha256(path.join(pasta, item.nome));
    arquivos.push({ nome: item.nome, tipo: tipoDoArquivo(item.nome), bytes: item.bytes, modificadoNaFonte: item.modificado, sha256: hash });
    console.log(JSON.stringify({ etapa: "baixado", arquivo: item.nome, mb: +(item.bytes / 1e6).toFixed(1), segundos: Math.round((Date.now() - t0) / 1000) }));
  }
  const manifesto = {
    formato: "rfb-cnpj-download/1",
    mesReferencia: mes,
    fonte: { compartilhamento: SHARE, webdav: `${BASE}/Dados/Cadastros/CNPJ/${mes}/`, verificadaEm: new Date().toISOString() },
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
  console.error(String(e?.message ?? e).slice(0, 300));
  process.exitCode = 1;
});
