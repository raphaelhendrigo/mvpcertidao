/**
 * DOWNLOAD dos dados abertos do CNPJ (RFB) — compartilhado pelo baixador e pelo
 * importador (modo "baixa, importa e descarta").
 *
 * Fonte vigente (verificada em 07/10/2026): compartilhamento público da RFB
 * `https://arquivos.receitafederal.gov.br/index.php/s/gn672Ad4CF8N6TK`, pasta
 * `Dados/Cadastros/CNPJ/AAAA-MM`, por WebDAV (usuário = token, senha vazia).
 * Retoma downloads parciais (`.part` + Range) e confere o tamanho anunciado.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export type ItemRemoto = { nome: string; bytes: number; modificado: string | null };
export type FonteRfb = { base: string; token: string };

export const FONTE_PADRAO: FonteRfb = { base: "https://arquivos.receitafederal.gov.br/public.php/webdav", token: "gn672Ad4CF8N6TK" };
export const compartilhamento = (f: FonteRfb) => `https://arquivos.receitafederal.gov.br/index.php/s/${f.token}`;
const auth = (f: FonteRfb) => "Basic " + Buffer.from(`${f.token}:`).toString("base64");
export const urlDoArquivo = (f: FonteRfb, mes: string, nome: string) => `${f.base}/Dados/Cadastros/CNPJ/${mes}/${encodeURIComponent(nome)}`;

export async function listarMes(f: FonteRfb, mes: string): Promise<ItemRemoto[]> {
  const r = await fetch(`${f.base}/Dados/Cadastros/CNPJ/${mes}/`, { method: "PROPFIND", headers: { Depth: "1", authorization: auth(f) } });
  if (r.status !== 207) throw new Error(`RFB_LISTAGEM_FALHOU HTTP ${r.status}`);
  const xml = await r.text();
  const itens: ItemRemoto[] = [];
  for (const bloco of xml.split("<d:response>").slice(1)) {
    const href = /<d:href>([^<]+)<\/d:href>/.exec(bloco)?.[1] ?? "";
    const nome = decodeURIComponent(href.split("/").filter(Boolean).pop() ?? "");
    const bytes = Number(/<d:getcontentlength>(\d+)</.exec(bloco)?.[1] ?? NaN);
    const modificado = /<d:getlastmodified>([^<]+)</.exec(bloco)?.[1] ?? null;
    if (nome.toLowerCase().endsWith(".zip") && Number.isFinite(bytes)) itens.push({ nome, bytes, modificado });
  }
  return itens.sort((a, b) => a.nome.localeCompare(b.nome));
}

export async function sha256Arquivo(arquivo: string): Promise<string> {
  const h = createHash("sha256");
  await pipeline(fs.createReadStream(arquivo), h);
  return h.digest("hex");
}

/** Baixa um ZIP para a pasta (retomável); devolve o caminho final. */
export async function baixarArquivo(f: FonteRfb, mes: string, pasta: string, item: ItemRemoto): Promise<string> {
  const destino = path.join(pasta, item.nome);
  if (fs.existsSync(destino) && fs.statSync(destino).size === item.bytes) return destino;
  const parcial = `${destino}.part`;
  const ja = fs.existsSync(parcial) ? fs.statSync(parcial).size : 0;
  const headers: Record<string, string> = { authorization: auth(f) };
  if (ja > 0 && ja < item.bytes) headers.range = `bytes=${ja}-`;
  const r = await fetch(urlDoArquivo(f, mes, item.nome), { headers });
  if (!(r.status === 200 || r.status === 206) || !r.body) throw new Error(`RFB_DOWNLOAD_FALHOU ${item.nome} HTTP ${r.status}`);
  await pipeline(Readable.fromWeb(r.body as never), fs.createWriteStream(parcial, { flags: r.status === 206 ? "a" : "w" }));
  const tamanho = fs.statSync(parcial).size;
  if (tamanho !== item.bytes) throw new Error(`RFB_TAMANHO_DIVERGENTE ${item.nome}: ${tamanho} de ${item.bytes}`);
  fs.renameSync(parcial, destino);
  return destino;
}

/** Bytes livres no volume do caminho (o caminho precisa existir). */
export function livreBytes(caminho: string): number {
  const s = fs.statfsSync(caminho);
  return s.bavail * s.bsize;
}

/** Os dois caminhos estão no mesmo volume? (Windows: mesma letra de unidade.) */
export function mesmoVolume(a: string, b: string): boolean {
  return path.parse(path.resolve(a)).root.toLowerCase() === path.parse(path.resolve(b)).root.toLowerCase();
}
