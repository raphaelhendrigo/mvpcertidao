import { describe, expect, it } from "vitest";
import { cnpjSintetico } from "../cnpjSintetico";
import { avaliarReceita, consultarReceitaEmCamadas, situacaoDe, type ConsultaFonteReceita, type RegistroReceita } from "./receita";
import { ApiOficialRfb, DadosAbertosRfbLocal, ProvedorHttpEspelho, registroDoEspelho } from "./receitaFontes";

const C = cnpjSintetico(321);
const reg = (r: Partial<RegistroReceita> = {}): RegistroReceita => ({ cnpj: C, razaoSocial: "EMPRESA SINTETICA LTDA", nomeFantasia: "FANTASIA SINT", situacao: "ATIVA", situacaoDescricao: "ATIVA",
  dataSituacao: "2020-01-01", motivoSituacao: null, dataInicioAtividade: "2019-01-01", naturezaJuridica: null, matrizFilial: "MATRIZ", municipio: null, uf: "SP", ...r });
const fonte = (natureza: ConsultaFonteReceita["natureza"], status: ConsultaFonteReceita["status"], registro: RegistroReceita | null = null): ConsultaFonteReceita => ({
  fonte: natureza, natureza, versao: "t", consultadoEm: "2026-10-07T12:00:00.000Z", dataReferencia: natureza === "OFICIAL_ARQUIVO" ? "2026-09" : null, status, registro,
  ...(natureza === "OFICIAL_ARQUIVO" ? { mesmaRaiz: [{ cnpj: cnpjSintetico(321, { filial: 2 }), nomeFantasia: "FILIAL SINT", situacao: "ATIVA" as const, matrizFilial: "FILIAL" as const }] } : {})
});

describe("regra 2026.10.07-rfb-emissao-1 (tabela do 2.2)", () => {
  it("base local encontra ATIVA: segue sem exigir conferencia pela Receita; traz fantasias da mesma raiz", () => {
    const r = avaliarReceita(fonte("OFICIAL_ARQUIVO", "ENCONTRADO", reg()), null);
    expect(r).toMatchObject({ status: "RFB_OK", podeSeguir: true, exigeConferencia: false });
    expect(r.nomesFantasiaMesmaRaiz).toEqual(["FILIAL SINT"]);
    expect(r.hashRegistro).toMatch(/^[0-9a-f]{64}$/);
  });
  it("situacao BAIXADA/INAPTA/SUSPENSA/NULA: nao segue para emissao", () => {
    for (const s of ["BAIXADA", "INAPTA", "SUSPENSA", "NULA"] as const) {
      expect(avaliarReceita(fonte("OFICIAL_ARQUIVO", "ENCONTRADO", reg({ situacao: s })), null)).toMatchObject({ status: "RFB_SITUACAO_NAO_ATIVA", podeSeguir: false });
    }
  });
  it("checagem cruzada: espelho mais novo com situacao diferente prevalece quando mais grave", () => {
    const r = avaliarReceita(fonte("OFICIAL_ARQUIVO", "ENCONTRADO", reg()), fonte("TERCEIRO_ESPELHO", "ENCONTRADO", reg({ situacao: "BAIXADA" })));
    expect(r.status).toBe("RFB_SITUACAO_NAO_ATIVA");
    expect(r.avisos.join(" ")).toContain("divergente");
  });
  it("so o espelho encontra: RFB_ESPELHO com conferencia; avisa quando deveria constar da base", () => {
    const r = avaliarReceita(fonte("OFICIAL_ARQUIVO", "NAO_ENCONTRADO"), fonte("TERCEIRO_ESPELHO", "ENCONTRADO", reg({ dataInicioAtividade: "2015-01-01" })));
    expect(r).toMatchObject({ status: "RFB_ESPELHO", exigeConferencia: true, fonteUsada: { natureza: "TERCEIRO_ESPELHO" } });
    expect(r.avisos.join(" ")).toContain("deveria constar");
  });
  it("contingencia: base local indisponivel e espelho encontra", () => {
    const r = avaliarReceita(fonte("OFICIAL_ARQUIVO", "INDISPONIVEL"), fonte("TERCEIRO_ESPELHO", "ENCONTRADO", reg()));
    expect(r.status).toBe("RFB_ESPELHO");
    expect(r.avisos.join(" ")).toContain("Contingencia");
  });
  it("nao encontrado na base e no espelho; e nao encontrado na base com espelho desligado", () => {
    expect(avaliarReceita(fonte("OFICIAL_ARQUIVO", "NAO_ENCONTRADO"), fonte("TERCEIRO_ESPELHO", "NAO_ENCONTRADO")).status).toBe("RFB_NAO_ENCONTRADO");
    expect(avaliarReceita(fonte("OFICIAL_ARQUIVO", "NAO_ENCONTRADO"), null).status).toBe("RFB_NAO_ENCONTRADO");
  });
  it("falha fechada: base indisponivel e espelho sem registro ou indisponivel", () => {
    expect(avaliarReceita(fonte("OFICIAL_ARQUIVO", "INDISPONIVEL"), fonte("TERCEIRO_ESPELHO", "NAO_ENCONTRADO")).status).toBe("RFB_INDISPONIVEL");
    expect(avaliarReceita(fonte("OFICIAL_ARQUIVO", "NAO_CONFIGURADO"), null).status).toBe("RFB_INDISPONIVEL");
  });
  it("consulta o espelho so quando precisa (SO_AUSENTES) ou sempre (SEMPRE)", async () => {
    let chamadas = 0;
    const espelho = { fonte: "e", natureza: "TERCEIRO_ESPELHO" as const, versao: "t", consultar: async () => { chamadas++; return fonte("TERCEIRO_ESPELHO", "ENCONTRADO", reg()); } };
    const local = { fonte: "l", natureza: "OFICIAL_ARQUIVO" as const, versao: "t", consultar: async () => fonte("OFICIAL_ARQUIVO", "ENCONTRADO", reg()) };
    await consultarReceitaEmCamadas(C, { local, espelho, checagemEspelho: "SO_AUSENTES" });
    expect(chamadas).toBe(0);
    await consultarReceitaEmCamadas(C, { local, espelho, checagemEspelho: "SEMPRE" });
    expect(chamadas).toBe(1);
  });
  it("situacao por codigo ou descricao", () => {
    expect([situacaoDe("02"), situacaoDe(8), situacaoDe("Inapta"), situacaoDe(null)]).toEqual(["ATIVA", "BAIXADA", "INAPTA", "DESCONHECIDA"]);
  });
});

describe("adaptadores da Receita", () => {
  it("base local: consulta so pelo CNPJ e pela raiz; sem publicacao = indisponivel; erro = indisponivel", async () => {
    const consultas: Array<{ sql: string; params: unknown[] }> = [];
    const exec = async <T,>(sql: string, params: Array<string | number | null>): Promise<T[]> => {
      consultas.push({ sql, params });
      if (sql.includes("rfb.metadados")) return [{ mes: "2026-09" }] as T[];
      if (sql.includes("WHERE e.cnpj = CAST(@p0 AS char(14))")) return [{ cnpj: C, matrizFilial: 1, nomeFantasia: "F", situacao: 2, dataSituacao: "2020-01-01", motivo: null, dataInicio: "2019-01-01", municipio: "SAO PAULO", uf: "SP", razaoSocial: "R", natureza: "N" }] as T[];
      return [] as T[];
    };
    const local = new DadosAbertosRfbLocal(exec, "base local");
    const r = await local.consultar(C);
    expect(r).toMatchObject({ status: "ENCONTRADO", dataReferencia: "2026-09", natureza: "OFICIAL_ARQUIVO", registro: { situacao: "ATIVA", matrizFilial: "MATRIZ" } });
    // Mesma raiz por FAIXA da chave (sem LIKE sobre nvarchar, que varria a tabela inteira).
    expect(consultas.flatMap((c) => c.params)).toEqual([C, `${C.slice(0, 8)}000000`, `${C.slice(0, 8)}ZZZZZZ`, C]);
    expect(consultas.every((c) => !/LIKE/.test(c.sql))).toBe(true);
    expect((await new DadosAbertosRfbLocal(async <T,>() => [] as T[], "x").consultar(C)).status).toBe("INDISPONIVEL");
    expect((await new DadosAbertosRfbLocal(async () => { throw new Error("rede"); }, "x").consultar(C)).status).toBe("INDISPONIVEL");
    expect((await new DadosAbertosRfbLocal(null, "x").consultar(C)).status).toBe("NAO_CONFIGURADO");
  });
  it("espelho: mapeia o provedor, rotula TERCEIRO_ESPELHO e respeita o intervalo entre chamadas", async () => {
    const instantes: number[] = [];
    const espelho = new ProvedorHttpEspelho("espelho", async () => {
      instantes.push(Date.now());
      return { status: "ENCONTRADO", payload: { razao_social: "R", descricao_situacao_cadastral: "ATIVA", data_inicio_atividade: "2019-05-02", identificador_matriz_filial: 2 }, consultadoEm: "x", doCache: false };
    }, 40);
    const [a] = await Promise.all([espelho.consultar(C), espelho.consultar(C)]);
    expect(a).toMatchObject({ natureza: "TERCEIRO_ESPELHO", status: "ENCONTRADO", registro: { situacao: "ATIVA", matrizFilial: "FILIAL", dataInicioAtividade: "2019-05-02" } });
    expect(instantes[1] - instantes[0]).toBeGreaterThanOrEqual(35);
    expect(registroDoEspelho(C, { data_situacao_cadastral: "22/07/2005" }).dataSituacao).toBe("2005-07-22");
  });
  it("API oficial nao contratada: nao faz chamada e responde NAO_CONFIGURADO", async () => {
    expect((await new ApiOficialRfb().consultar()).status).toBe("NAO_CONFIGURADO");
  });
});
