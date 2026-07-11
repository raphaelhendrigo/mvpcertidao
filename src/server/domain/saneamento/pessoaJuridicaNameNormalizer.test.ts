import { describe, expect, it } from "vitest";
import {
  NAME_ABBREVIATION_DICTIONARY_VERSION,
  entriesForContraction,
  entriesForExpansion,
  nameAbbreviationEntries
} from "./nameAbbreviationDictionary";
import {
  classifyNameMatch,
  compareNormalizedNames,
  expandCommonAbbreviations,
  generateNameVariants,
  MAX_NAME_VARIANTS,
  normalizeCorporateTerms,
  normalizePessoaJuridicaName,
  normalizePunctuation,
  normalizeSpaces,
  removeAccents
} from "./pessoaJuridicaNameNormalizer";

describe("dicionario controlado de abreviacoes", () => {
  it("e versionado e cobre os pares minimos exigidos", () => {
    expect(NAME_ABBREVIATION_DICTIONARY_VERSION).toMatch(/^\d{4}\.\d{2}\.\d{2}-abrev-\d+$/);
    const extensos = nameAbbreviationEntries.map((entry) => entry.extenso);
    for (const termo of [
      "PARA",
      "PROFESSOR",
      "PROFESSORA",
      "DOUTOR",
      "DOUTORA",
      "COMPANHIA",
      "LIMITADA",
      "SOCIEDADE",
      "ASSOCIACAO",
      "FUNDACAO",
      "MUNICIPAL",
      "SECRETARIA"
    ]) {
      expect(extensos).toContain(termo);
    }
  });

  it("toda entrada tem direcao explicita e termos normalizados", () => {
    for (const entry of nameAbbreviationEntries) {
      expect(["equivalencia", "expansao", "contracao"]).toContain(entry.direcao);
      expect(entry.extenso).toBe(entry.extenso.toUpperCase());
      expect(entry.abreviacoes.length).toBeGreaterThan(0);
    }
    // Equivalencias valem nas duas direcoes.
    expect(entriesForContraction().length).toBeGreaterThan(0);
    expect(entriesForExpansion().length).toBeGreaterThan(0);
  });
});

describe("normalizacao basica de nomes de PJ", () => {
  it("remove acentos", () => {
    expect(removeAccents("Fundação Órgão Àgua")).toBe("Fundacao Orgao Agua");
  });

  it("colapsa espacos duplicados", () => {
    expect(normalizeSpaces("  Fundacao   Dorina  Nowill ")).toBe("Fundacao Dorina Nowill");
  });

  it("converte pontuacao em espaco preservando a barra", () => {
    expect(normalizeSpaces(normalizePunctuation("NOWILL, P/ CEGOS."))).toBe("NOWILL P/ CEGOS");
  });

  it("canonicaliza termos societarios S.A. e S/A", () => {
    expect(normalizeCorporateTerms("EMPRESA DE CINEMA S/A")).toBe("EMPRESA DE CINEMA SA");
    expect(normalizePessoaJuridicaName("Empresa de Cinema S.A.")).toBe(
      normalizePessoaJuridicaName("Empresa de Cinema S/A")
    );
  });

  it("normaliza nome completo (acento + caixa + espacos + pontuacao)", () => {
    expect(normalizePessoaJuridicaName("  Fundação  Dorina Nowill Para Cegos. ")).toBe(
      "FUNDACAO DORINA NOWILL PARA CEGOS"
    );
  });
});

describe("equivalencia 'para' <-> 'p/' (caso Fundacao Dorina Nowill)", () => {
  it("expande 'P/' (com e sem espaco) para 'PARA'", () => {
    expect(expandCommonAbbreviations("FUNDACAO DORINA NOWILL P/ CEGOS")).toBe("FUNDACAO DORINA NOWILL PARA CEGOS");
    expect(expandCommonAbbreviations("FUNDACAO DORINA NOWILL P/CEGOS")).toBe("FUNDACAO DORINA NOWILL PARA CEGOS");
  });

  it("nao confunde 'P/' com 'S/A'", () => {
    expect(expandCommonAbbreviations("EMPRESA P/ TODOS SA")).toBe("EMPRESA PARA TODOS SA");
  });

  it("reconhece 'Para Cegos' e 'p/ Cegos' como equivalentes (nas duas direcoes)", () => {
    expect(compareNormalizedNames("Fundação Dorina Nowill Para Cegos", "Fundacao Dorina Nowill p/ Cegos")).toEqual({
      equivalente: true,
      criterio: "abreviacao"
    });
    expect(compareNormalizedNames("Fundacao Dorina Nowill p/ Cegos", "Fundação Dorina Nowill Para Cegos")).toEqual({
      equivalente: true,
      criterio: "abreviacao"
    });
  });
});

describe("generateNameVariants", () => {
  it("gera variante com 'P/' a partir do nome com 'PARA' (exemplo obrigatorio)", () => {
    const variants = generateNameVariants("Fundação Dorina Nowill Para Cegos");
    expect(variants).toContain("FUNDACAO DORINA NOWILL PARA CEGOS");
    expect(variants).toContain("FUNDACAO DORINA NOWILL P/ CEGOS");
    expect(variants).toContain("FUNDACAO DORINA NOWILL P/CEGOS");
  });

  it("gera a expansao a partir do nome abreviado ('p/' -> 'para')", () => {
    const variants = generateNameVariants("Fundação Dorina Nowill p/ Cegos");
    expect(variants).toContain("FUNDACAO DORINA NOWILL PARA CEGOS");
  });

  it("usa a forma canonica na busca, removendo pontuacao e unificando termos societarios", () => {
    expect(generateNameVariants("Fundação Dorina Nowill - Para Cegos.")).toContain(
      "FUNDACAO DORINA NOWILL PARA CEGOS"
    );
    expect(generateNameVariants("Empresa de Cinema S.A.")).toContain("EMPRESA DE CINEMA SA");
  });

  it("limita a quantidade de variantes (parametros SQL bordados)", () => {
    const variants = generateNameVariants(
      "Fundacao Sociedade Associacao Companhia Limitada Para Municipal Secretaria Professor Doutor"
    );
    expect(variants.length).toBeLessThanOrEqual(MAX_NAME_VARIANTS);
  });

  it("nome vazio nao gera variantes", () => {
    expect(generateNameVariants("   ")).toEqual([]);
  });
});

describe("compareNormalizedNames / classifyNameMatch", () => {
  it("grafia identica e criterio exato", () => {
    expect(compareNormalizedNames("FUNDACAO DORINA NOWILL PARA CEGOS", "Fundacao Dorina Nowill Para Cegos")).toEqual({
      equivalente: true,
      criterio: "exato"
    });
  });

  it("acento/pontuacao diferentes e criterio normalizado", () => {
    expect(compareNormalizedNames("Fundação Dorina Nowill Para Cegos.", "Fundacao Dorina Nowill Para Cegos")).toEqual({
      equivalente: true,
      criterio: "normalizado"
    });
  });

  it("classifyNameMatch usa semantica de contencao do LIKE", () => {
    expect(classifyNameMatch("FUNDACAO DORINA NOWILL PARA CEGOS - CADASTRO LEGADO", "Fundacao Dorina Nowill Para Cegos")).toBe(
      "normalizado"
    );
    expect(classifyNameMatch("FUNDACAO DORINA NOWILL P/ CEGOS", "Fundação Dorina Nowill Para Cegos")).toBe("abreviacao");
    expect(classifyNameMatch("OUTRA EMPRESA QUALQUER", "Fundacao Dorina Nowill Para Cegos")).toBeNull();
    expect(classifyNameMatch(null, "Fundacao Dorina Nowill Para Cegos")).toBeNull();
  });

  it("nomes diferentes nao sao equivalentes", () => {
    expect(compareNormalizedNames("Fundacao Dorina Nowill Para Cegos", "Fundacao Dorina Nowill Para Surdos")).toEqual({
      equivalente: false,
      criterio: null
    });
  });
});
