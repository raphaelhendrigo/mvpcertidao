import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { cnpjSintetico } from "../../../src/server/domain/cnpjSintetico";
import { criarZip } from "../../../src/server/utils/zip";
import { ParserCsvRfb, camposDaLinha } from "./csvRfb";
import { importarArquivo, importarEDescartar, ordenarPlano, primeiraChaveDoTexto, prontoParaFinalizar, type ArquivoPlano, type BancoImportacao, type Contagens, type EstadoArquivo } from "./importadorRfb";
import { dataRfb, razaoSocialSemCpf, tipoDoArquivo } from "./layoutRfb";
import { mapearLinha } from "./registrosRfb";
import { abrirEntradaZip, listarEntradasZip } from "./zipLeitura";

/** Linha de ESTABELECIMENTOS no layout oficial (30 colunas, todas entre aspas). */
function linhaEstab(cnpj: string, fantasia: string, situacao = "02"): string {
  const c = [cnpj.slice(0, 8), cnpj.slice(8, 12), cnpj.slice(12), "1", fantasia, situacao, "20200102", "00", "", "", "20190315",
    "6201501", "", "RUA", "SINTETICA", "1", "", "CENTRO", "01001000", "SP", "7107", "", "", "", "", "", "", "", "", ""];
  return c.map((v) => `"${v}"`).join(";");
}
function linhaEmpresa(basico: string, razao: string, natureza = "2062"): string {
  return [basico, razao, natureza, "49", "1000,00", "01", ""].map((v) => `"${v}"`).join(";");
}

describe("parser CSV da RFB", () => {
  it("separa por ; e respeita aspas, inclusive aspas nao escapadas dentro do campo", () => {
    expect(camposDaLinha('"A";"B C";"D"', 3).campos).toEqual(["A", "B C", "D"]);
    expect(camposDaLinha('"A";"NOME "DO" BAR";"D"').campos).toEqual(["A", 'NOME "DO" BAR', "D"]);
    expect(camposDaLinha('"A";;"C"').campos).toEqual(["A", "", "C"]);
    expect(camposDaLinha('"A";"B;C";"D"').campos).toEqual(["A", "B;C", "D"]);
  });

  it("reconstitui linhas partidas entre blocos e conta linha truncada como rejeitada", () => {
    const p = new ParserCsvRfb(3);
    const a = p.push('"1";"X";"Y"\n"2";"Z');
    const b = p.push('W";"V"\n"3";"truncada"\n');
    const c = p.fim();
    expect([...a, ...b, ...c].map((l) => l.campos[0])).toEqual(["1", "2"]);
    expect(p.linhasLidas).toBe(3);
    expect(p.totalRejeitadas).toBe(1);
    expect(p.rejeitadas[0]).toMatchObject({ numero: 3, motivo: "COLUNAS_DIVERGENTES", colunas: 2 });
  });

  it("aceita CRLF e ultima linha sem terminador; aspas nao fechadas viram rejeicao", () => {
    const p = new ParserCsvRfb(2);
    expect(p.push('"a";"b"\r\n"c";"d"')).toHaveLength(1);
    expect(p.fim()[0].campos).toEqual(["c", "d"]);
    const q = new ParserCsvRfb(2);
    q.push('"a";"sem fim\n');
    expect(q.rejeitadas[0].motivo).toBe("ASPAS_NAO_FECHADAS");
  });

  it("decodifica latin1 byte a byte (acentos da RFB)", () => {
    const bytes = Buffer.from([0x22, 0x43, 0xc3, 0x22]); // "CÃ" em ISO-8859-1 + aspas
    expect(bytes.toString("latin1")).toBe('"CÃ"');
  });
});

describe("layout e mapeamento", () => {
  it("reconhece somente os arquivos usados; socios e simples ficam fora", () => {
    expect(tipoDoArquivo("Empresas3.zip")).toBe("EMPRESAS");
    expect(tipoDoArquivo("Estabelecimentos0.zip")).toBe("ESTABELECIMENTOS");
    expect(tipoDoArquivo("Socios1.zip")).toBeNull();
    expect(tipoDoArquivo("Simples.zip")).toBeNull();
  });

  it("remove o CPF do nome do empresario individual e so dele", () => {
    expect(razaoSocialSemCpf("FULANO SINTETICO 12345678901", "2135")).toEqual({ razao: "FULANO SINTETICO", removido: true });
    expect(razaoSocialSemCpf("EMPRESA 12345678901", "2062")).toEqual({ razao: "EMPRESA 12345678901", removido: false });
  });

  it("converte datas AAAAMMDD e rejeita zeros e datas impossiveis", () => {
    expect(dataRfb("20240229")).toBe("2024-02-29");
    expect(dataRfb("00000000")).toBeNull();
    expect(dataRfb("0")).toBeNull();
    expect(dataRfb("20230230")).toBeNull();
  });

  it("monta o CNPJ do estabelecimento e a situacao cadastral", () => {
    const cnpj = cnpjSintetico(1);
    const m = mapearLinha("ESTABELECIMENTOS", camposDaLinha(linhaEstab(cnpj, "FANTASIA SINT", "08"), 30).campos);
    expect(m.ok && m.tipo === "ESTABELECIMENTOS" && m.linha).toMatchObject({ c: cnpj, s: 8, ds: "2020-01-02", di: "2019-03-15", uf: "SP", mu: 7107 });
  });
});

describe("leitura de ZIP em streaming", () => {
  it("le de volta o CSV escrito no ZIP, por blocos", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rfb-zip-"));
    const conteudo = Buffer.from(Array.from({ length: 3000 }, (_, i) => linhaEmpresa(cnpjSintetico(i).slice(0, 8), `EMPRESA SINTETICA ${i}`)).join("\n"), "latin1");
    const arq = path.join(dir, "Empresas9.zip");
    fs.writeFileSync(arq, criarZip([{ nome: "K3241.EMPRECSV", conteudo }]));
    const [entrada] = listarEntradasZip(arq);
    expect(entrada).toMatchObject({ metodo: 8, tamanhoOriginal: conteudo.length });
    const partes: Buffer[] = [];
    for await (const b of abrirEntradaZip(arq, entrada)) partes.push(b as Buffer);
    expect(Buffer.concat(partes).equals(conteudo)).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

/** Banco em memoria com o mesmo contrato do adaptador SQL Server. */
class BancoFalso implements BancoImportacao {
  estados: EstadoArquivo[] = [];
  staging = new Map<number, unknown[]>();
  falharNoLote: number | null = null;
  private lotes = 0;
  async estadoArquivos() { return this.estados.map((e) => ({ ...e })); }
  async iniciarArquivo(a: ArquivoPlano) {
    let e = this.estados.find((x) => x.nome === a.nome);
    if (!e) { e = { id: this.estados.length + 1, nome: a.nome, sha256: a.sha256, estado: "IMPORTANDO", lidas: 0, inseridas: 0, rejeitadas: 0 }; this.estados.push(e); }
    e.estado = "IMPORTANDO"; e.sha256 = a.sha256;
    return e.id;
  }
  async limparStaging(_t: unknown, id: number) { this.staging.delete(id); }
  async inserir(_t: unknown, id: number, linhas: unknown[]) {
    this.lotes++;
    if (this.falharNoLote === this.lotes) throw new Error("QUEDA_SIMULADA");
    this.staging.set(id, [...(this.staging.get(id) ?? []), ...linhas]);
  }
  async contarStaging(_t: unknown, id: number, _f: unknown) { return this.staging.get(id)?.length ?? 0; }
  async concluirArquivo(id: number, c: Contagens) {
    const e = this.estados.find((x) => x.id === id)!;
    Object.assign(e, { estado: "CONCLUIDO", lidas: c.lidas, inseridas: c.inseridas, rejeitadas: c.rejeitadasCsv + c.rejeitadasMapeamento });
  }
}

function amostraEstabelecimentos(n: number): string {
  const linhas = Array.from({ length: n }, (_, i) => linhaEstab(cnpjSintetico(i, { filial: 1 + (i % 3) }), i % 2 ? "" : `FANTASIA ${i}`));
  linhas.splice(5, 0, '"ZQ000005";"0001";"99";"1"'); // truncada
  return linhas.join("\n") + "\n";
}

describe("importador: idempotencia, retomada e reconciliacao", () => {
  const plano: ArquivoPlano = { nome: "Estabelecimentos9.zip", caminho: "x", tipo: "ESTABELECIMENTOS", bytes: 1, sha256: "a".repeat(64) };
  const fonte = (texto: string) => () => Readable.from([Buffer.from(texto.slice(0, 700), "latin1"), Buffer.from(texto.slice(700), "latin1")]);

  it("importa a amostra sintetica no layout oficial e reconcilia contagens", async () => {
    const banco = new BancoFalso();
    const r = await importarArquivo(banco, plano, fonte(amostraEstabelecimentos(500)), { tamanhoLote: 64 });
    expect(r.acao).toBe("IMPORTADO");
    expect(r.contagens).toMatchObject({ lidas: 501, inseridas: 500, rejeitadasCsv: 1, foraDeOrdem: 0 });
    expect(r.contagens?.faixa?.primeira).toBe(cnpjSintetico(0));
    expect(banco.estados[0]).toMatchObject({ estado: "CONCLUIDO", inseridas: 500 });
  });

  it("reexecucao nao rele arquivo concluido com o mesmo SHA (idempotente) e recusa SHA diferente", async () => {
    const banco = new BancoFalso();
    await importarArquivo(banco, plano, fonte(amostraEstabelecimentos(50)), { tamanhoLote: 10 });
    expect((await importarArquivo(banco, plano, fonte("lixo"), { tamanhoLote: 10 })).acao).toBe("IGNORADO_JA_CONCLUIDO");
    await expect(importarArquivo(banco, { ...plano, sha256: "b".repeat(64) }, fonte(""), { tamanhoLote: 10 })).rejects.toThrow("RFB_ARQUIVO_MUDOU");
    expect(banco.staging.get(1)).toHaveLength(50);
  });

  it("retoma depois de queda no meio: apaga o parcial e refaz sem duplicar", async () => {
    const banco = new BancoFalso();
    banco.falharNoLote = 3;
    await expect(importarArquivo(banco, plano, fonte(amostraEstabelecimentos(100)), { tamanhoLote: 10 })).rejects.toThrow("QUEDA_SIMULADA");
    expect(banco.estados[0].estado).toBe("IMPORTANDO");
    expect(banco.staging.get(1)).toHaveLength(20);
    banco.falharNoLote = null;
    const r = await importarArquivo(banco, plano, fonte(amostraEstabelecimentos(100)), { tamanhoLote: 10 });
    expect(r.acao).toBe("REFEITO_APOS_QUEDA");
    expect(banco.staging.get(1)).toHaveLength(100);
  });

  it("aborta quando a staging nao bate com o que foi inserido", async () => {
    const banco = new BancoFalso();
    banco.contarStaging = async () => 1;
    await expect(importarArquivo(banco, plano, fonte(amostraEstabelecimentos(20)), { tamanhoLote: 10 })).rejects.toThrow("RFB_RECONCILIACAO_FALHOU");
    expect(banco.estados[0].estado).toBe("IMPORTANDO");
  });

  it("ordena arquivos pela primeira chave e detecta arquivo fora de ordem", async () => {
    const chaves = new Map([["Empresas1.zip", "ZQ000500"], ["Empresas0.zip", "ZQ000900"], ["Empresas2.zip", "ZQ000100"]]);
    const base = { caminho: "x", tipo: "EMPRESAS" as const, bytes: 1, sha256: "c".repeat(64) };
    expect(ordenarPlano([{ ...base, nome: "Empresas0.zip" }, { ...base, nome: "Empresas1.zip" }, { ...base, nome: "Empresas2.zip" }], chaves).map((a) => a.nome))
      .toEqual(["Empresas2.zip", "Empresas1.zip", "Empresas0.zip"]);
    expect(primeiraChaveDoTexto("EMPRESAS", linhaEmpresa("ZQ000007", "X") + "\n")).toBe("ZQ000007");
    const banco = new BancoFalso();
    const desordenado = [linhaEmpresa("ZQ000002", "B"), linhaEmpresa("ZQ000001", "A")].join("\n");
    const r = await importarArquivo(banco, { ...base, nome: "Empresas5.zip" }, () => Readable.from([Buffer.from(desordenado, "latin1")]), { tamanhoLote: 10 });
    expect(r.contagens).toMatchObject({ foraDeOrdem: 1, faixa: null, inseridas: 2 });
  });

  it("so finaliza (troca atomica) com plano completo e todos os arquivos concluidos", () => {
    const p = ordenarPlano([
      { ...plano, nome: "Estabelecimentos10.zip" }, { ...plano, nome: "Estabelecimentos2.zip" },
      { ...plano, nome: "Naturezas.zip", tipo: "NATUREZAS" }
    ]);
    expect(p.map((a) => a.nome)).toEqual(["Naturezas.zip", "Estabelecimentos2.zip", "Estabelecimentos10.zip"]);
    const r = prontoParaFinalizar(p, []);
    expect(r.pronto).toBe(false);
    expect(r.faltando).toEqual(expect.arrayContaining(["tipo EMPRESAS ausente do plano", "Naturezas.zip"]));
  });
});

describe("descarte do ZIP so depois da reconciliacao", () => {
  const plano: ArquivoPlano = { nome: "Estabelecimentos3.zip", caminho: "x", tipo: "ESTABELECIMENTOS", bytes: 1, sha256: "d".repeat(64) };
  const texto = Array.from({ length: 30 }, (_, i) => linhaEstab(cnpjSintetico(300 + i), "")).join("\n") + "\n";
  const fonte = () => Readable.from([Buffer.from(texto, "latin1")]);

  it("reconciliacao falhou: o ZIP fica; importou e reconciliou: o ZIP sai; desligado: nunca sai", async () => {
    const descartes: string[] = [];
    const ruim = new BancoFalso();
    ruim.contarStaging = async () => 1;
    await expect(importarEDescartar(() => importarArquivo(ruim, plano, fonte, { tamanhoLote: 10 }), () => descartes.push("ruim"), true)).rejects.toThrow("RFB_RECONCILIACAO_FALHOU");
    const quedaBanco = new BancoFalso();
    quedaBanco.falharNoLote = 2;
    await expect(importarEDescartar(() => importarArquivo(quedaBanco, plano, fonte, { tamanhoLote: 10 }), () => descartes.push("queda"), true)).rejects.toThrow("QUEDA_SIMULADA");
    expect(descartes).toEqual([]);
    const bom = new BancoFalso();
    const r = await importarEDescartar(() => importarArquivo(bom, plano, fonte, { tamanhoLote: 10 }), () => descartes.push("bom"), true);
    expect([r.descartado, r.resultado.acao, descartes]).toEqual([true, "IMPORTADO", ["bom"]]);
    const desligado = await importarEDescartar(() => importarArquivo(new BancoFalso(), plano, fonte, { tamanhoLote: 10 }), () => descartes.push("desligado"), false);
    expect([desligado.descartado, descartes]).toEqual([false, ["bom"]]);
  });
});
