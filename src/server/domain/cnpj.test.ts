import { describe, expect, it } from "vitest";
import { hashCnpj, isValidCnpj, maskCnpj, normalizeCnpj } from "./cnpj";

describe("cnpj helpers", () => {
  it("normaliza CNPJ mantendo apenas digitos", () => {
    expect(normalizeCnpj("12.345.678/0001-95")).toBe("12345678000195");
  });

  it("valida CNPJ com digitos verificadores", () => {
    expect(isValidCnpj("12.345.678/0001-95")).toBe(true);
    expect(isValidCnpj("11.111.111/1111-11")).toBe(false);
  });

  it("mascara CNPJ sem expor o miolo", () => {
    expect(maskCnpj("12.345.678/0001-95")).toBe("12.***.***/****-95");
  });

  it("gera hash estavel com salt", () => {
    expect(hashCnpj("12.345.678/0001-95", "salt")).toBe(hashCnpj("12345678000195", "salt"));
    expect(hashCnpj("12.345.678/0001-95", "salt")).not.toBe(hashCnpj("12.345.678/0001-95", "outro"));
  });
});
