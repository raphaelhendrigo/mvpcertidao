import { describe, expect, it } from "vitest";
import { cnpjFormato, cnpjRaiz, hashCnpj, isValidCnpj, maskCnpj, normalizeCnpj } from "./cnpj";

describe("cnpj helpers", () => {
  it("normaliza CNPJ mantendo apenas digitos", () => {
    expect(normalizeCnpj("99.970.013/0001-50")).toBe("99970013000150");
  });

  it("valida CNPJ com digitos verificadores", () => {
    expect(isValidCnpj("99.970.013/0001-50")).toBe(true);
    expect(isValidCnpj("11.111.111/1111-11")).toBe(false);
  });

  it("mascara CNPJ sem expor o miolo", () => {
    expect(maskCnpj("99.970.013/0001-50")).toBe("99.***.***/****-50");
  });

  it("obtem a raiz comum a matriz e filiais", () => {
    expect(cnpjRaiz("99.970.013/0001-50")).toBe("99970013");
    expect(cnpjRaiz("99.970.013/0002-31")).toBe("99970013");
  });

  it("gera hash estavel com salt", () => {
    expect(hashCnpj("99.970.013/0001-50", "salt")).toBe(hashCnpj("99970013000150", "salt"));
    expect(hashCnpj("99.970.013/0001-50", "salt")).not.toBe(hashCnpj("99.970.013/0001-50", "outro"));
  });
});

describe("cnpj alfanumerico (IN RFB 2.229/2024; Fundamentacao Teorica secao 2.5)", () => {
  // Exemplo oficial da Receita Federal: base 12ABC34501DE, DV numerico 35.
  const ALFANUMERICO = "12.ABC.345/01DE-35";

  it("normaliza mantendo letras da base (maiusculas)", () => {
    expect(normalizeCnpj("12.abc.345/01de-35")).toBe("12ABC34501DE35");
  });

  it("valida o CNPJ alfanumerico com DV numerico correto", () => {
    expect(isValidCnpj(ALFANUMERICO)).toBe(true);
  });

  it("rejeita CNPJ alfanumerico com DV incorreto", () => {
    expect(isValidCnpj("12.ABC.345/01DE-36")).toBe(false);
  });

  it("rejeita DV nao numerico (o verificador permanece numerico)", () => {
    expect(isValidCnpj("12ABC34501DE3A")).toBe(false);
  });

  it("classifica o formato preservando os numericos historicos", () => {
    expect(cnpjFormato("99.970.013/0001-50")).toBe("NUMERICO");
    expect(cnpjFormato(ALFANUMERICO)).toBe("ALFANUMERICO");
  });
});
