/**
 * Leitura de ZIP em STREAMING, sem dependência nova e sem extrair para disco.
 *
 * Os ZIPs da RFB têm um arquivo CSV cada, de até alguns GB descompactados.
 * Extrair tudo antes de importar custaria dezenas de GB de disco que a estação
 * não tem; ler em streaming custa só a memória de um bloco.
 *
 * Suporta: diretório central comum e Zip64 (tamanhos/offsets > 4 GB), métodos
 * 0 (armazenado) e 8 (deflate). Qualquer outra coisa é recusada com erro claro.
 */
import fs from "node:fs";
import { Readable } from "node:stream";
import zlib from "node:zlib";

export type EntradaZip = {
  nome: string;
  metodo: number;
  tamanhoCompactado: number;
  tamanhoOriginal: number;
  crc32: number;
  offsetCabecalhoLocal: number;
};

const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const SIG_ZIP64_EOCD = 0x06064b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const MAX32 = 0xffffffff;

function lerTrecho(fd: number, posicao: number, tamanho: number): Buffer {
  const b = Buffer.alloc(tamanho);
  const lidos = fs.readSync(fd, b, 0, tamanho, posicao);
  return b.subarray(0, lidos);
}

function u64(b: Buffer, o: number): number {
  const v = b.readBigUInt64LE(o);
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("ZIP_TAMANHO_EXCEDE_LIMITE");
  return Number(v);
}

/** Lista as entradas pelo diretório central (fonte de verdade dos tamanhos). */
export function listarEntradasZip(arquivo: string): EntradaZip[] {
  const fd = fs.openSync(arquivo, "r");
  try {
    const tamanho = fs.fstatSync(fd).size;
    const cauda = Math.min(tamanho, 65_557 + 20);
    const fim = lerTrecho(fd, tamanho - cauda, cauda);
    let pos = -1;
    for (let i = fim.length - 22; i >= 0; i--) {
      if (fim.readUInt32LE(i) === SIG_EOCD) {
        pos = i;
        break;
      }
    }
    if (pos < 0) throw new Error("ZIP_SEM_DIRETORIO_CENTRAL");
    let total = fim.readUInt16LE(pos + 10);
    let tamDir = fim.readUInt32LE(pos + 12);
    let offDir = fim.readUInt32LE(pos + 16);
    if (offDir === MAX32 || tamDir === MAX32 || total === 0xffff) {
      const loc = pos - 20;
      if (loc < 0 || fim.readUInt32LE(loc) !== SIG_ZIP64_LOCATOR) throw new Error("ZIP64_SEM_LOCALIZADOR");
      const offEocd64 = u64(fim, loc + 8);
      const e64 = lerTrecho(fd, offEocd64, 56);
      if (e64.readUInt32LE(0) !== SIG_ZIP64_EOCD) throw new Error("ZIP64_EOCD_INVALIDO");
      total = u64(e64, 32);
      tamDir = u64(e64, 40);
      offDir = u64(e64, 48);
    }
    const dir = lerTrecho(fd, offDir, tamDir);
    const entradas: EntradaZip[] = [];
    let o = 0;
    for (let n = 0; n < total; n++) {
      if (dir.readUInt32LE(o) !== SIG_CENTRAL) throw new Error("ZIP_ENTRADA_CENTRAL_INVALIDA");
      const metodo = dir.readUInt16LE(o + 10);
      const crc32 = dir.readUInt32LE(o + 16);
      let tamanhoCompactado = dir.readUInt32LE(o + 20);
      let tamanhoOriginal = dir.readUInt32LE(o + 24);
      const lenNome = dir.readUInt16LE(o + 28);
      const lenExtra = dir.readUInt16LE(o + 30);
      const lenComent = dir.readUInt16LE(o + 32);
      let offsetCabecalhoLocal = dir.readUInt32LE(o + 42);
      const nome = dir.subarray(o + 46, o + 46 + lenNome).toString("latin1");
      // Campo extra Zip64 (id 0x0001): só os valores que estavam saturados, nesta ordem.
      let e = o + 46 + lenNome;
      const fimExtra = e + lenExtra;
      while (e + 4 <= fimExtra) {
        const id = dir.readUInt16LE(e);
        const len = dir.readUInt16LE(e + 2);
        if (id === 0x0001) {
          let p = e + 4;
          if (tamanhoOriginal === MAX32) { tamanhoOriginal = u64(dir, p); p += 8; }
          if (tamanhoCompactado === MAX32) { tamanhoCompactado = u64(dir, p); p += 8; }
          if (offsetCabecalhoLocal === MAX32) { offsetCabecalhoLocal = u64(dir, p); p += 8; }
        }
        e += 4 + len;
      }
      entradas.push({ nome, metodo, tamanhoCompactado, tamanhoOriginal, crc32, offsetCabecalhoLocal });
      o += 46 + lenNome + lenExtra + lenComent;
    }
    return entradas;
  } finally {
    fs.closeSync(fd);
  }
}

/** Stream do conteúdo DESCOMPACTADO de uma entrada. */
export function abrirEntradaZip(arquivo: string, entrada: EntradaZip): Readable {
  const fd = fs.openSync(arquivo, "r");
  let inicioDados: number;
  try {
    const local = lerTrecho(fd, entrada.offsetCabecalhoLocal, 30);
    if (local.length < 30 || local.readUInt32LE(0) !== SIG_LOCAL) throw new Error("ZIP_CABECALHO_LOCAL_INVALIDO");
    inicioDados = entrada.offsetCabecalhoLocal + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  } finally {
    fs.closeSync(fd);
  }
  if (entrada.tamanhoCompactado === 0) {
    return Readable.from([]);
  }
  const bruto = fs.createReadStream(arquivo, { start: inicioDados, end: inicioDados + entrada.tamanhoCompactado - 1, highWaterMark: 1 << 20 });
  if (entrada.metodo === 0) return bruto;
  if (entrada.metodo !== 8) throw new Error(`ZIP_METODO_NAO_SUPORTADO ${entrada.metodo}`);
  const inflar = zlib.createInflateRaw({ chunkSize: 1 << 20 });
  bruto.on("error", (e) => inflar.destroy(e));
  return bruto.pipe(inflar);
}
