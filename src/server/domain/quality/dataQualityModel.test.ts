import { describe, expect, it } from "vitest";
import {
  avaliarLimiar,
  chaveEstrato,
  computeConformidade,
  coberturaAvaliacao,
  medir,
  taxaConformidade,
  unidadesAplicaveis,
  unidadesAvaliaveis,
  wilsonInterval,
  type ConformidadeCategoria
} from "./dataQualityModel";

describe("computeConformidade — 4 categorias da FT §2.3", () => {
  it("classifica e soma cada categoria", () => {
    const itens: ConformidadeCategoria[] = [
      "CONFORME",
      "CONFORME",
      "NAO_CONFORME",
      "NAO_APLICAVEL",
      "NAO_AVALIAVEL",
      "NAO_AVALIAVEL"
    ];
    const c = computeConformidade(itens, (x) => x);
    expect(c).toEqual({ conforme: 2, naoConforme: 1, naoAplicavel: 1, naoAvaliavel: 2 });
  });
});

describe("Qr, aplicáveis e cobertura — denominador substantivo", () => {
  const c = { conforme: 80, naoConforme: 20, naoAplicavel: 50, naoAvaliavel: 10 };

  it("aplicáveis exclui NAO_APLICAVEL; avaliáveis exclui também NAO_AVALIAVEL", () => {
    expect(unidadesAplicaveis(c)).toBe(110); // 80+20+10
    expect(unidadesAvaliaveis(c)).toBe(100); // 80+20
  });

  it("Qr = conforme / avaliáveis (não infla excluindo desconhecidos em silêncio)", () => {
    expect(taxaConformidade(c)).toBeCloseTo(0.8, 10);
  });

  it("cobertura separa 'avaliado' de 'não avaliável'", () => {
    // 100 avaliáveis / 110 aplicáveis
    expect(coberturaAvaliacao(c)).toBeCloseTo(100 / 110, 10);
  });

  it("sem avaliáveis => Qr null (evita 0/0 e taxa falsamente perfeita)", () => {
    expect(taxaConformidade({ conforme: 0, naoConforme: 0, naoAplicavel: 5, naoAvaliavel: 3 })).toBeNull();
    expect(coberturaAvaliacao({ conforme: 0, naoConforme: 0, naoAplicavel: 5, naoAvaliavel: 3 })).toBeCloseTo(0, 10);
  });
});

describe("wilsonInterval — IC de proporção (FT §2.3/§2.15)", () => {
  it("80/100 ~ [0.711, 0.867] (valores conhecidos do Wilson 95%)", () => {
    const ic = wilsonInterval(80, 100);
    expect(ic).not.toBeNull();
    expect(ic!.low).toBeCloseTo(0.7111, 3);
    expect(ic!.high).toBeCloseTo(0.8667, 3);
  });

  it("n=0 => null", () => {
    expect(wilsonInterval(0, 0)).toBeNull();
  });

  it("mantém-se dentro de [0,1] nos extremos", () => {
    const ic0 = wilsonInterval(0, 10)!;
    const ic1 = wilsonInterval(10, 10)!;
    expect(ic0.low).toBeGreaterThanOrEqual(0);
    expect(ic1.high).toBeLessThanOrEqual(1);
  });
});

describe("avaliarLimiar — verdito frente ao limiar", () => {
  it("MAIOR_MELHOR: acima do limiar => SUFICIENTE", () => {
    expect(avaliarLimiar(0.9, 0.85, "MAIOR_MELHOR")).toBe("SUFICIENTE");
    expect(avaliarLimiar(0.8, 0.85, "MAIOR_MELHOR")).toBe("INSUFICIENTE");
  });

  it("MENOR_MELHOR: abaixo do limiar => SUFICIENTE", () => {
    expect(avaliarLimiar(0.02, 0.05, "MENOR_MELHOR")).toBe("SUFICIENTE");
    expect(avaliarLimiar(0.08, 0.05, "MENOR_MELHOR")).toBe("INSUFICIENTE");
  });

  it("taxa null ou limiar null => INDETERMINADO", () => {
    expect(avaliarLimiar(null, 0.85)).toBe("INDETERMINADO");
    expect(avaliarLimiar(0.9, null)).toBe("INDETERMINADO");
  });
});

describe("medir — medida completa e chave de estrato", () => {
  it("compõe Qr, cobertura, IC e verdito coerentes", () => {
    const m = medir({
      dimensao: "completude",
      regra: "cnpj_preenchido_em_vinculos",
      versaoRegra: "2026.07.24-q1",
      unidadeAnalise: "vinculo_processual",
      estrato: { periodo: "2020", sistemaOrigem: "etcm" },
      contagem: { conforme: 80, naoConforme: 20, naoAplicavel: 0, naoAvaliavel: 10 },
      limiarInferior: 0.75
    });
    expect(m.denominadorAvaliavel).toBe(100);
    expect(m.aplicaveis).toBe(110);
    expect(m.taxaConformidade).toBeCloseTo(0.8, 10);
    expect(m.verdito).toBe("SUFICIENTE");
    expect(m.intervaloConfianca?.metodo).toBe("wilson");
  });

  it("chaveEstrato é estável e usa '*' para dimensões ausentes", () => {
    expect(chaveEstrato({ periodo: "2020", sistemaOrigem: "etcm" })).toBe(
      "periodo=2020|origem=etcm|classe=*"
    );
    expect(chaveEstrato({})).toBe("periodo=*|origem=*|classe=*");
  });
});
