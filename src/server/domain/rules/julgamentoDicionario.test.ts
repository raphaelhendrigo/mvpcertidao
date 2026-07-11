import { describe, expect, it } from "vitest";
import {
  JULGAMENTO_DICT_VERSION,
  alertaForteTermos,
  ambiguoTermos,
  favoravelTermos,
  julgamentoDicionario,
  matchesAnyTermo,
  normalizeJulgamentoText,
  previdenciarioPessoalTermos,
  sqlLikeAnyTermo
} from "./julgamentoDicionario";

describe("julgamento dicionario", () => {
  it("tem versao e todas as categorias preenchidas", () => {
    expect(julgamentoDicionario.version).toBe(JULGAMENTO_DICT_VERSION);
    for (const categoria of Object.values(julgamentoDicionario.categorias)) {
      expect(categoria.termos.length).toBeGreaterThan(0);
      expect(categoria.descricao.length).toBeGreaterThan(0);
    }
  });

  it("mantem os termos historicos do MVP (sem regressao de comportamento)", () => {
    expect(alertaForteTermos).toEqual(["IRREGULAR", "MULTA"]);
    expect(ambiguoTermos).toContain("PRESCRICAO");
    expect(favoravelTermos).toContain("APROVAD");
    expect(previdenciarioPessoalTermos).toContain("PREVID");
  });

  it("normaliza acentos e caixa antes de comparar", () => {
    expect(normalizeJulgamentoText("Prescrição reconhecida")).toBe("PRESCRICAO RECONHECIDA");
    expect(matchesAnyTermo("Contas julgadas irregulares com multa", alertaForteTermos)).toBe(true);
    expect(matchesAnyTermo("Aprovado com ressalvas", alertaForteTermos)).toBe(false);
    expect(matchesAnyTermo(null, alertaForteTermos)).toBe(false);
  });

  it("gera clausula LIKE equivalente a versao anterior hardcoded", () => {
    expect(sqlLikeAnyTermo("julgamento", alertaForteTermos)).toBe(
      "(julgamento LIKE '%IRREGULAR%' OR julgamento LIKE '%MULTA%')"
    );
  });

  it("bloqueia termos ou colunas com caracteres perigosos para SQL", () => {
    expect(() => sqlLikeAnyTermo("julgamento", ["IRREGULAR'; DROP TABLE x--"])).toThrow();
    expect(() => sqlLikeAnyTermo("julgamento", [])).toThrow();
    expect(() => sqlLikeAnyTermo("julgamento; --", alertaForteTermos)).toThrow();
  });
});
