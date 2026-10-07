import { describe, expect, it } from "vitest";
import { cnpjSintetico } from "../cnpjSintetico";
import { criarTokenAutenticidade, criarTokenEmissao, verificarTokenAutenticidade, verificarTokenEmissao } from "../services/certidaoAuthenticity";
import { gerarPdfTexto, paraWinAnsi, quebrarLinhas } from "../../utils/pdfTexto";
import { FONTE_EMISSAO_FORMATO, montarFonteEmissao, validarFonteEmissao } from "./fonteEtcm";
import { montarMinuta, numeroCertidao, numeroMinuta, type DadosMinuta } from "./minuta";
import { chaveNomeEmissao, IndiceNomes, termosDaChave } from "./nomes";

const C = cnpjSintetico(77);
const dados = (d: Partial<DadosMinuta> = {}): DadosMinuta => ({
  modelo: "NAO_CONSTA_SEM_CADASTRO_RFB", natureza: "MINUTA", numero: numeroMinuta(2026, 7), cnpj: C, razaoSocial: "EMPRESA SINTETICA LTDA", nomeFantasia: "LOJA SINTETICA",
  emitidaEm: "2026-10-07T15:00:00.000Z", validaAte: "2026-11-06T15:00:00.000Z", rfb: { natureza: "OFICIAL_ARQUIVO", dataReferencia: "2026-09", consultadoEm: "2026-10-07T14:00:00.000Z" },
  dataCorteEtcm: "2026-06-23", trechoDescobertoConferido: true, codigoVerificacao: "ABCD-1234-EF56", urlVerificacao: "http://127.0.0.1:8099/api/piloto/emissao/verificar?token=x", piloto: true, ...d
});

describe("minuta (modelo da CP)", () => {
  it("classe sem cadastro declara raiz, razao social, nome fantasia, data da Receita e data de corte; sem 'nada consta'", () => {
    const m = montarMinuta(dados());
    expect(m.texto).toContain(`pela raiz do CNPJ (${C.slice(0, 2)}.${C.slice(2, 5)}.${C.slice(5, 8)})`);
    expect(m.texto).toContain("nome fantasia (LOJA SINTETICA)");
    expect(m.texto).toContain("07/10/2026");
    expect(m.texto).toContain("com registros até 23/06/2026, complementada pela conferência do período posterior");
    expect(m.texto).toContain("Não foi localizado cadastro da requerente");
    expect(m.texto.toLowerCase()).not.toContain("nada consta");
    expect(m.cabecalho).toContain("MINUTA");
    expect(m.marcaDagua).toContain("MINUTA");
  });
  it("classe com cadastro e validade oficial (fora do piloto): sem marca de minuta, numeracao oficial", () => {
    const m = montarMinuta(dados({ modelo: "NAO_CONSTA_CADASTRO_LOCALIZADO", natureza: "CERTIDAO", numero: numeroCertidao(2026, 3), piloto: false, trechoDescobertoConferido: false }));
    expect(m.cabecalho).toBeNull();
    expect(m.marcaDagua).toBeNull();
    expect(m.texto).toContain("CERT-PJ-000003/2026");
    expect(m.texto).toContain("todos os cadastros e estabelecimentos vinculados à mesma raiz");
    expect(m.texto).not.toContain("complementada");
  });
});

describe("PDF de texto", () => {
  it("gera PDF valido (xref aponta para os objetos) com acentos em WinAnsi e varias paginas", () => {
    const pdf = gerarPdfTexto({ titulo: "Teste", marcaDagua: "MINUTA", cabecalho: "MINUTA — teste", blocos: Array.from({ length: 80 }, (_, i) => ({ texto: `Parágrafo ${i} com acentuação: ç ã é ó.` })) });
    const s = pdf.toString("latin1");
    expect(s.startsWith("%PDF-1.4")).toBe(true);
    const inicioXref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(inicioXref, inicioXref + 4)).toBe("xref");
    const offsets = [...s.slice(inicioXref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    for (const [i, o] of offsets.entries()) expect(s.slice(o, o + 12)).toMatch(new RegExp(`^${i + 1} 0 obj`));
    expect((s.match(/\/Type \/Page /g) ?? []).length).toBeGreaterThan(1);
    expect(paraWinAnsi("ção—").equals(Buffer.from([0xe7, 0xe3, 0x6f, 0x97]))).toBe(true);
  });
  it("quebra linhas pela largura", () => {
    expect(quebrarLinhas("a ".repeat(400), 200, 11).length).toBeGreaterThan(3);
  });
});

describe("token de verificacao v2", () => {
  const S = "segredo-sintetico-com-tamanho-bom";
  const base = { natureza: "MINUTA" as const, numero: "MINUTA-2026-000001", pedido: "p", modalidade: "NAO_HA_PROCESSO_AUTUADO" as const, emitidaEm: "2026-10-07T00:00:00.000Z", validaAte: "2026-11-06T00:00:00.000Z", versaoRegra: "r" };
  it("minuta responde 'minuta, nao certidao'; adulterado e invalido; v1 e v2 nao se confundem", () => {
    const t = criarTokenEmissao(base, S);
    expect(verificarTokenEmissao(t, S, new Date("2026-10-08"))).toMatchObject({ autentica: true, natureza: "MINUTA", expirada: false });
    expect(verificarTokenEmissao(t, S).mensagem).toContain("Minuta, nao certidao");
    expect(verificarTokenEmissao(`${t}x`, S).autentica).toBe(false);
    expect(verificarTokenAutenticidade(t, S).autentica).toBe(false);
    const v1 = criarTokenAutenticidade({ codigoConsulta: "c", modalidade: "NAO_HA_PROCESSO_AUTUADO", emitidaEm: base.emitidaEm, validaAte: base.validaAte, versaoRegra: "r" }, S);
    expect(verificarTokenEmissao(v1, S).autentica).toBe(false);
    expect(verificarTokenEmissao(criarTokenEmissao({ ...base, natureza: "CERTIDAO" }, S), S, new Date("2026-12-01"))).toMatchObject({ natureza: "CERTIDAO", expirada: true });
  });
});

describe("nomes (regra 2026.10.07-ampliada-1)", () => {
  it("normaliza acentos, pontuacao, sufixo societario e abreviacao controlada", () => {
    expect(chaveNomeEmissao("Fundação  Sintética Beta p/ Cegos Ltda.")).toBe("FUNDACAO SINTETICA BETA PARA CEGOS");
    expect(termosDaChave("FUNDACAO SINTETICA BETA PARA CEGOS")).toEqual(["FUNDACAO", "SINTETICA", "BETA", "CEGOS"]);
  });
  it("criterios: igual, consulta contida, cadastro contido (>= metade) e nada para um termo so", () => {
    const i = new IndiceNomes([
      { codPessoa: 1, nome: "Comercio Sintetico Alfa Ltda" },
      { codPessoa: 2, nome: "COMERCIO SINTETICO ALFA E FILHOS" },
      { codPessoa: 3, nome: "SINTETICO ALFA" },
      { codPessoa: 4, nome: "ALFA" },
      { codPessoa: 5, nome: "OUTRA COISA SINTETICA" }
    ]);
    const r = i.buscar("COMERCIO SINTETICO ALFA S.A.");
    expect(Object.fromEntries(r.map((x) => [x.codPessoa, x.criterio]))).toEqual({ 1: "IGUAL", 2: "CONSULTA_CONTIDA", 3: "CADASTRO_CONTIDO" });
    expect(i.buscar("")).toEqual([]);
  });
});

describe("recorte do eTCM (montagem)", () => {
  const meta = { id: "EMISETCM-20261007T000000Z-0a1b2c3d", host: "h", banco: "etcm", inicioColeta: "2026-10-07T00:00:00Z", fimColeta: "2026-10-07T00:00:01Z" };
  it("aplica o filtro da CP, deduplica vinculos, data de corte = maior evidencia e valida", () => {
    const f = montarFonteEmissao({
      pessoas: [{ codPessoa: 1, tipo: "PJ", cnpj: C, razaoSocial: "R", nome: "N" }, { codPessoa: 2, tipo: "PF_SEM_CPF", cnpj: null, razaoSocial: null, nome: "LEGADO" }],
      vinculos: [
        { codPessoa: 1, codProcesso: "SINT/1", ano: 2020, codNivelSigilo: null, competenciaDescricao: "CONTROLE EXTERNO", tipoProcessoSigla: "X", tipoProcessoNome: "Auditoria", dataAutuacao: "2020-03-04" },
        { codPessoa: 1, codProcesso: "SINT/1", ano: 2020, codNivelSigilo: null, competenciaDescricao: "CONTROLE EXTERNO", tipoProcessoSigla: "X", tipoProcessoNome: "Auditoria" },
        { codPessoa: 2, codProcesso: "SINT/2", ano: 1980, codNivelSigilo: 1, competenciaDescricao: "Administrativa", tipoProcessoSigla: "Y", tipoProcessoNome: "Y" },
        { codPessoa: 2, codProcesso: "SINT/3", ano: 2010, codNivelSigilo: null, competenciaDescricao: null, tipoProcessoSigla: "APOS", tipoProcessoNome: "Aposentadoria" }
      ],
      grupos: [{ grupo: 9, codPessoa: 1, papel: "PRINCIPAL", processado: true }],
      maxAutuacao: "2026-06-23T17:48:39.857", maxAlteracaoPessoa: "2026-06-23T18:19:28.147"
    }, meta);
    expect(f.formato).toBe(FONTE_EMISSAO_FORMATO);
    expect(f.dataCorte).toBe("2026-06-23");
    // 7a posicao: data de autuacao (recorte v2); nula quando a coleta nao a trouxe.
    expect(f.vinculos).toEqual([[1, "SINT/1", 1, null, 0, 0, "2020-03-04"], [2, "SINT/2", 0, "COMPETENCIA_ADMINISTRATIVA", 1, 1, null], [2, "SINT/3", 0, "APOSENTADORIA_PENSAO", 0, 0, null]]);
    expect(f.pessoas[0]).toEqual([1, "PJ", C, C.slice(0, 8), 1, "R", "N"]);
    expect(f.contagens).toMatchObject({ pessoas: 2, pj: 1, pfSemCpf: 1, vinculos: 3, vinculosIncluidos: 1 });
    expect(() => validarFonteEmissao(f)).not.toThrow();
    expect(() => validarFonteEmissao({ ...f, pessoas: [] })).toThrow("FONTE_EMISSAO_INVALIDA");
    expect(() => montarFonteEmissao({ pessoas: [], vinculos: [], grupos: [], maxAutuacao: null, maxAlteracaoPessoa: null }, meta)).toThrow("FONTE_EMISSAO_SEM_DATA_DE_CORTE");
  });
});
