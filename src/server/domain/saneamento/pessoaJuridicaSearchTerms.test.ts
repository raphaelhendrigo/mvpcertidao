import { describe, expect, it } from "vitest";
import {
  gerarTermosAutomaticos,
  MAX_EXCLUDED_TERMS,
  MAX_SEARCH_TERMS,
  normalizarOpcoesBuscaPessoaJuridica
} from "./pessoaJuridicaSearchTerms";

describe("termos seguros de busca de pessoa juridica", () => {
  it("deriva termos discriminantes e ignora PARA/P/ e conectores", () => {
    expect(gerarTermosAutomaticos("Fundação Dorina Nowill Para Cegos")).toEqual([
      "FUNDACAO",
      "DORINA",
      "NOWILL",
      "CEGOS"
    ]);
    expect(gerarTermosAutomaticos("Fundação Dorina Nowill p/ Cegos")).toEqual([
      "FUNDACAO",
      "DORINA",
      "NOWILL",
      "CEGOS"
    ]);
  });

  it("usa E por padrao e aceita OU + Exceto de forma normalizada", () => {
    expect(
      normalizarOpcoesBuscaPessoaJuridica("Empresa Exemplo", {
        operadorTermos: "OU",
        termos: ["Fundação", "Cegos"],
        exceto: ["Pessoa Física"]
      })
    ).toMatchObject({
      operadorTermos: "OU",
      termos: ["FUNDACAO", "CEGOS"],
      exceto: ["PESSOA FISICA"],
      termosAutomaticos: false
    });
  });

  it("modo exato desliga a ampliacao por termos", () => {
    expect(normalizarOpcoesBuscaPessoaJuridica("Empresa Exemplo", { modoExato: true })).toMatchObject({
      modoExato: true,
      termos: []
    });
  });

  it("rejeita listas acima dos limites estritos", () => {
    expect(() =>
      normalizarOpcoesBuscaPessoaJuridica("Empresa", {
        termos: Array.from({ length: MAX_SEARCH_TERMS + 1 }, (_, i) => `termo${i}`)
      })
    ).toThrow(RangeError);
    expect(() =>
      normalizarOpcoesBuscaPessoaJuridica("Empresa", {
        exceto: Array.from({ length: MAX_EXCLUDED_TERMS + 1 }, (_, i) => `exceto${i}`)
      })
    ).toThrow(RangeError);
  });

  it("nao transforma CPF/CNPJ em termo de pesquisa", () => {
    expect(gerarTermosAutomaticos("Empresa 123.456.789-09 99.970.013/0001-50")).toEqual(["EMPRESA"]);
  });
});
