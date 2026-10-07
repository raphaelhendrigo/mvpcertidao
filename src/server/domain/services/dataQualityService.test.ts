import { describe, expect, it } from "vitest";
import { evaluateDataQuality } from "./dataQualityService";

const base = {
  cnpjRaw: "99.970.013/0001-50",
  cadastroEncontrado: true,
  totalCodPessoa: 1,
  totalProcessos: 2,
  totalJulgamentos: 2,
  decisaoUsouTodosVinculos: true
};

describe("dataQualityService", () => {
  it("classifica como alta quando nao ha apontamentos", () => {
    const result = evaluateDataQuality(base);
    expect(result.nivel).toBe("alta");
    expect(result.score).toBe(100);
    expect(result.issues).toHaveLength(0);
  });

  it("classifica como critica com CNPJ invalido", () => {
    const result = evaluateDataQuality({ ...base, cnpjRaw: "11.111.111/1111-11" });
    expect(result.nivel).toBe("critica");
    expect(result.issues.some((i) => i.code === "CNPJ_INVALIDO")).toBe(true);
  });

  it("classifica como critica com CNPJ ausente", () => {
    const result = evaluateDataQuality({ ...base, cnpjRaw: "" });
    expect(result.nivel).toBe("critica");
    expect(result.issues.some((i) => i.code === "CNPJ_AUSENTE")).toBe(true);
  });

  it("aponta multiplos cod_pessoa como duplicidade", () => {
    const result = evaluateDataQuality({ ...base, totalCodPessoa: 3 });
    expect(result.issues.some((i) => i.code === "MULTIPLOS_COD_PESSOA")).toBe(true);
    expect(result.nivel).not.toBe("alta");
  });

  it("aponta multiplos nomes distintos", () => {
    const result = evaluateDataQuality({ ...base, totalNomesDistintos: 2 });
    expect(result.issues.some((i) => i.code === "MULTIPLOS_NOMES")).toBe(true);
  });

  it("aponta cobertura parcial como severidade alta", () => {
    const result = evaluateDataQuality({ ...base, decisaoUsouTodosVinculos: false });
    expect(result.issues.some((i) => i.code === "COBERTURA_PARCIAL")).toBe(true);
  });

  it("aponta processos sem julgamento localizado", () => {
    const result = evaluateDataQuality({ ...base, totalJulgamentos: 0 });
    expect(result.issues.some((i) => i.code === "SEM_JULGAMENTO_LOCALIZADO")).toBe(true);
  });

  it("aponta CNPJ valido nao localizado no cadastro", () => {
    const result = evaluateDataQuality({ ...base, cadastroEncontrado: false, totalProcessos: 0, totalJulgamentos: 0 });
    expect(result.issues.some((i) => i.code === "CNPJ_NAO_LOCALIZADO")).toBe(true);
  });

  it("aponta processo sem interessado claro", () => {
    const result = evaluateDataQuality({ ...base, totalProcessosSemInteressadoClaro: 1 });
    expect(result.issues.some((i) => i.code === "PROCESSO_SEM_INTERESSADO_CLARO")).toBe(true);
  });

  it("aponta interessado sem CNPJ", () => {
    const result = evaluateDataQuality({ ...base, totalInteressadosSemCnpj: 2 });
    expect(result.issues.some((i) => i.code === "INTERESSADO_SEM_CNPJ")).toBe(true);
  });

  it("aponta evidencia processual sem decisao clara", () => {
    const result = evaluateDataQuality({ ...base, totalEvidenciasSemDecisaoClara: 1 });
    expect(result.issues.some((i) => i.code === "EVIDENCIA_PROCESSUAL_SEM_DECISAO_CLARA")).toBe(true);
  });

  it("aponta julgamento sem data", () => {
    const result = evaluateDataQuality({ ...base, totalJulgamentosSemData: 1 });
    expect(result.issues.some((i) => i.code === "JULGAMENTO_SEM_DATA")).toBe(true);
  });

  it("aponta pendencia sem situacao definida", () => {
    const result = evaluateDataQuality({ ...base, totalPendenciasSemSituacao: 1 });
    expect(result.issues.some((i) => i.code === "PENDENCIA_SEM_SITUACAO_DEFINIDA")).toBe(true);
    expect(result.nivel).not.toBe("alta");
  });
});
