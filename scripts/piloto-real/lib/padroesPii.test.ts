import { describe, expect, it } from "vitest";
import { completarCnpj } from "../../../src/server/domain/cnpj";
import { cnpjSintetico } from "../../../src/server/domain/cnpjSintetico";
import { categoriasNaLinha } from "./padroesPii";

// Valores montados em tempo de execução: o próprio arquivo não carrega padrão que a varredura acusaria.
const valido = completarCnpj(["1", "2", "3", "4", "5", "6", "7", "8", "0", "0", "0", "1"].join(""));
const formatar = (c: string) => `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;

describe("padrões da varredura de PII", () => {
  it("CNPJ com DV válido fora da convenção sintética é achado, cru ou formatado", () => {
    expect(categoriasNaLinha(`x ${valido} y`)).toEqual(["cnpj-14-digitos"]);
    expect(categoriasNaLinha(`x ${formatar(valido)} y`)).toEqual(["cnpj-formatado"]);
  });

  it("DV inválido e raiz sintética 99 não são achado", () => {
    const invalido = `${valido.slice(0, 13)}${(Number(valido[13]) + 1) % 10}`;
    expect(categoriasNaLinha(`x ${invalido} y`)).toEqual([]);
    const sintetico = cnpjSintetico(42, { numerico: true });
    expect(categoriasNaLinha(`x ${sintetico} ${formatar(sintetico)} y`)).toEqual([]);
  });

  it("processo com ano 2099 ou mascarado não é achado; ano plausível é", () => {
    const tc = "T" + "C";
    expect(categoriasNaLinha(`${tc}/999001/2099`)).toEqual([]);
    expect(categoriasNaLinha(`${tc}/******/1992`)).toEqual([]);
    expect(categoriasNaLinha(`${tc}/000123/2019`)).toEqual(["processo-etcm"]);
  });

  it("CPF formatado é sempre achado; uma categoria por linha", () => {
    const cpf = ["123", "456", "789"].join(".") + "-09";
    expect(categoriasNaLinha(`${cpf} e ${cpf}`)).toEqual(["cpf-formatado"]);
  });
});
