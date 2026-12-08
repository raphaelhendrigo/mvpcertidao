/**
 * ANEXOS da verificação do trecho descoberto (PDF ou imagem da tela do eTCM de
 * produção). O arquivo fica numa pasta restrita FORA do Git e do banco
 * (`EMISSAO_ANEXOS_DIR`, no piloto `runtime\anexos-emissao`); o banco guarda só
 * o SHA-256, o tipo e o tamanho. Leitura só pela capacidade de conferência, com
 * o hash conferido a cada leitura. Gravação exclusiva: nada é sobrescrito.
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { TipoAnexo } from "./repositorio";

export const ANEXO_MAX_BYTES = 5 * 1024 * 1024;
export const EXTENSAO: Record<TipoAnexo, string> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" };

/** Tipo pelo conteúdo (assinatura), não pelo que o navegador declarou. */
export function detectarTipoAnexo(buf: Buffer): TipoAnexo | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  return null;
}

export interface ArmazemAnexos {
  gravar(nome: string, conteudo: Buffer): Promise<void>;
  ler(nome: string): Promise<Buffer>;
}

const NOME_SEGURO = /^[0-9a-f-]{36}\.(pdf|png|jpg)$/;

export class ArmazemAnexosArquivo implements ArmazemAnexos {
  constructor(private readonly dir: string) {}

  private caminho(nome: string): string {
    if (!NOME_SEGURO.test(nome)) throw new Error("ANEXO_NOME_INVALIDO");
    return path.join(this.dir, nome);
  }

  async gravar(nome: string, conteudo: Buffer): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.caminho(nome), conteudo, { flag: "wx" });
  }

  async ler(nome: string): Promise<Buffer> {
    return fs.readFile(this.caminho(nome));
  }
}

/** Para testes e ensaio: nada vai a disco. */
export class ArmazemAnexosMemoria implements ArmazemAnexos {
  readonly arquivos = new Map<string, Buffer>();
  async gravar(nome: string, conteudo: Buffer): Promise<void> {
    if (!NOME_SEGURO.test(nome)) throw new Error("ANEXO_NOME_INVALIDO");
    if (this.arquivos.has(nome)) throw new Error("EEXIST");
    this.arquivos.set(nome, Buffer.from(conteudo));
  }
  async ler(nome: string): Promise<Buffer> {
    const b = this.arquivos.get(nome);
    if (!b) throw new Error("ENOENT");
    return Buffer.from(b);
  }
}
