/**
 * PDF de TEXTO, sem dependência nova: Helvetica (fonte padrão do PDF),
 * codificação WinAnsi (acentos do português), quebra de linha pela largura
 * real dos caracteres, marca d'água diagonal em todas as páginas e várias
 * páginas quando o texto não cabe. Suficiente para minutas; não é editor de
 * documentos.
 */

// Larguras da Helvetica (AFM padrão, milésimos de em) para ASCII 32..126.
const LARGURAS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667,
  611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833,
  556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584
];

/** Caracteres fora do Latin-1 que o WinAnsi tem em 0x80-0x9F. */
const WINANSI_EXTRA: Record<string, number> = { "—": 0x97, "–": 0x96, "“": 0x93, "”": 0x94, "‘": 0x91, "’": 0x92, "•": 0x95, "…": 0x85 };

export function paraWinAnsi(texto: string): Buffer {
  const bytes: number[] = [];
  for (const ch of texto.normalize("NFC")) {
    const extra = WINANSI_EXTRA[ch];
    if (extra !== undefined) bytes.push(extra);
    else {
      const cp = ch.codePointAt(0)!;
      bytes.push(cp >= 32 && cp <= 255 && !(cp >= 0x7f && cp <= 0x9f) ? cp : 0x3f);
    }
  }
  return Buffer.from(bytes);
}

function larguraCaractere(byte: number): number {
  if (byte >= 32 && byte <= 126) return LARGURAS[byte - 32];
  if (byte >= 0xc0) {
    // Letras acentuadas: largura da letra base (aproximação suficiente para quebra de linha).
    const base = String.fromCharCode(byte).normalize("NFD").charCodeAt(0);
    return base >= 32 && base <= 126 ? LARGURAS[base - 32] : 556;
  }
  return 556;
}

export function larguraTexto(texto: string, tamanho: number, negrito = false): number {
  let soma = 0;
  for (const b of paraWinAnsi(texto)) soma += larguraCaractere(b);
  return (soma * tamanho * (negrito ? 1.05 : 1)) / 1000;
}

export function quebrarLinhas(texto: string, larguraMax: number, tamanho: number, negrito = false): string[] {
  const linhas: string[] = [];
  for (const paragrafo of texto.split("\n")) {
    const palavras = paragrafo.split(/\s+/).filter(Boolean);
    if (palavras.length === 0) {
      linhas.push("");
      continue;
    }
    let atual = "";
    for (const p of palavras) {
      const tentativa = atual ? `${atual} ${p}` : p;
      if (larguraTexto(tentativa, tamanho, negrito) <= larguraMax || !atual) atual = tentativa;
      else {
        linhas.push(atual);
        atual = p;
      }
    }
    linhas.push(atual);
  }
  return linhas;
}

const escapar = (b: Buffer) => b.toString("latin1").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

export type BlocoPdf = { texto: string; tamanho?: number; negrito?: boolean; espacoDepois?: number; centralizado?: boolean };

export type DocumentoPdf = {
  titulo: string;
  blocos: BlocoPdf[];
  marcaDagua?: string;
  /** Linha fixa no topo de toda página (ex.: "MINUTA — sujeita a conferência..."). */
  cabecalho?: string;
  rodape?: string;
};

const A4 = { largura: 595.28, altura: 841.89, margem: 56 };

export function gerarPdfTexto(doc: DocumentoPdf): Buffer {
  const largura = A4.largura - 2 * A4.margem;
  type Linha = { texto: string; tamanho: number; negrito: boolean; x: number };
  const paginas: Linha[][] = [[]];
  let y = A4.altura - A4.margem - (doc.cabecalho ? 24 : 0);
  const yPorLinha: number[][] = [[]];
  for (const bloco of doc.blocos) {
    const tamanho = bloco.tamanho ?? 11;
    const negrito = Boolean(bloco.negrito);
    const passo = tamanho * 1.4;
    for (const l of quebrarLinhas(bloco.texto, largura, tamanho, negrito)) {
      if (y - passo < A4.margem + (doc.rodape ? 24 : 0)) {
        paginas.push([]);
        yPorLinha.push([]);
        y = A4.altura - A4.margem - (doc.cabecalho ? 24 : 0);
      }
      y -= passo;
      const w = larguraTexto(l, tamanho, negrito);
      paginas[paginas.length - 1].push({ texto: l, tamanho, negrito, x: bloco.centralizado ? A4.margem + (largura - w) / 2 : A4.margem });
      yPorLinha[yPorLinha.length - 1].push(y);
    }
    y -= bloco.espacoDepois ?? 6;
  }

  const objetos: Buffer[] = [];
  const add = (conteudo: string | Buffer) => objetos.push(Buffer.isBuffer(conteudo) ? conteudo : Buffer.from(conteudo, "latin1")) ;
  // 1 catálogo, 2 páginas, 3 fonte normal, 4 fonte negrito, 5 info; páginas e conteúdos depois.
  const idsPaginas = paginas.map((_, i) => 6 + i * 2);
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(`<< /Type /Pages /Kids [${idsPaginas.map((id) => `${id} 0 R`).join(" ")}] /Count ${paginas.length} >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  add(Buffer.concat([Buffer.from("<< /Title ("), Buffer.from(escapar(paraWinAnsi(doc.titulo)), "latin1"), Buffer.from(") /Producer (MVP Certidoes eTCM) >>")]));
  paginas.forEach((linhas, i) => {
    const partes: string[] = [];
    if (doc.marcaDagua) {
      const t = escapar(paraWinAnsi(doc.marcaDagua));
      partes.push(`q 0.82 g BT /F2 30 Tf 0.7071 0.7071 -0.7071 0.7071 110 250 Tm (${t}) Tj ET Q`);
    }
    if (doc.cabecalho) {
      partes.push(`BT /F2 9 Tf ${A4.margem} ${A4.altura - A4.margem + 6} Td (${escapar(paraWinAnsi(doc.cabecalho))}) Tj ET`);
    }
    linhas.forEach((l, j) => {
      partes.push(`BT /${l.negrito ? "F2" : "F1"} ${l.tamanho} Tf ${l.x.toFixed(2)} ${yPorLinha[i][j].toFixed(2)} Td (${escapar(paraWinAnsi(l.texto))}) Tj ET`);
    });
    const rodape = `${doc.rodape ? `${doc.rodape} - ` : ""}pagina ${i + 1} de ${paginas.length}`;
    partes.push(`BT /F1 8 Tf ${A4.margem} ${A4.margem - 20} Td (${escapar(paraWinAnsi(rodape))}) Tj ET`);
    const conteudo = Buffer.from(partes.join("\n"), "latin1");
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.largura} ${A4.altura}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + i * 2} 0 R >>`);
    add(Buffer.concat([Buffer.from(`<< /Length ${conteudo.length} >>\nstream\n`, "latin1"), conteudo, Buffer.from("\nendstream", "latin1")]));
  });

  const saida: Buffer[] = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1")];
  let pos = saida[0].length;
  const offsets: number[] = [];
  objetos.forEach((o, i) => {
    offsets.push(pos);
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, "latin1"), o, Buffer.from("\nendobj\n", "latin1")]);
    saida.push(b);
    pos += b.length;
  });
  const xref = [`xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
  saida.push(Buffer.from(`${xref}trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${pos}\n%%EOF\n`, "latin1"));
  return Buffer.concat(saida);
}
