import { describe, expect, it } from "vitest";
import { classifyCnpjRisk, RULE_VERSION } from "./riskRules";

const base = {
  cadastroEncontrado: true,
  totalCodPessoa: 1,
  totalProcessos: 1,
  perfis: ["contratado"],
  tiposProcesso: ["Contrato"],
  julgamentos: []
};

describe("risk rules", () => {
  it("classifica alerta forte com transito", () => {
    const result = classifyCnpjRisk({
      ...base,
      julgamentos: [{ descricao: "Contas julgadas irregulares com multa", dataFimTransitoJulgado: "2025-01-10" }]
    });

    expect(result.classe).toBe("01_ALERTA_FORTE_COM_TRANSITO");
    expect(result.fila).toBe(1);
    expect(result.ruleVersion).toBe(RULE_VERSION);
  });

  it("classifica alerta forte sem transito", () => {
    const result = classifyCnpjRisk({
      ...base,
      julgamentos: [{ descricao: "Aplicada multa", dataFimTransitoJulgado: null }]
    });

    expect(result.classe).toBe("02_ALERTA_FORTE_SEM_TRANSITO");
    expect(result.fila).toBe(2);
  });

  it("classifica julgamento ambiguo", () => {
    const result = classifyCnpjRisk({
      ...base,
      julgamentos: [{ descricao: "Prescricao reconhecida", dataFimTransitoJulgado: null }]
    });

    expect(result.classe).toBe("03_REVISAO_CLASSIFICACAO_AMBIGUA");
  });

  it("classifica sem vinculo localizado", () => {
    const result = classifyCnpjRisk({
      ...base,
      totalProcessos: 0,
      julgamentos: []
    });

    expect(result.classe).toBe("SEM_VINCULO_LOCALIZADO");
    expect(result.fila).toBe(7);
  });

  it("nao conclui certidao quando cadastro nao existe", () => {
    const result = classifyCnpjRisk({
      ...base,
      cadastroEncontrado: false,
      totalCodPessoa: 0,
      totalProcessos: 0
    });

    expect(result.classe).toBe("CNPJ_NAO_LOCALIZADO_NO_CADASTRO");
    expect(result.acaoRecomendada).not.toContain("certidao");
  });
});
