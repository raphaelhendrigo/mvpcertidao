import { describe, expect, it } from "vitest";
import {
  TAMANHO_MINIMO_JUSTIFICATIVA,
  decisoesConcordam,
  nivelJustificativa,
  validarDecisao,
  type EntradaDecisao
} from "./decisoes";

function decisao(overrides: Partial<EntradaDecisao> = {}): EntradaDecisao {
  return {
    resultado: "REJEITAR_SUSPEITA",
    relacao: null,
    justificativa: null,
    evidenciasVistas: [],
    propoeValor: false,
    contradizEvidencia: false,
    rodada: "PRIMEIRA",
    ...overrides
  };
}

const JUSTIFICATIVA_VALIDA = "Conferido no processo TC/000123/2019, fls. 12, com CNPJ impresso.";

describe("decisoes — invariantes da §6", () => {
  it("confirmar ausencia NAO autoriza propor o valor ausente", () => {
    const r = validarDecisao(decisao({ resultado: "CONFIRMAR_PROBLEMA", propoeValor: true }));
    expect(r.valida).toBe(false);
    if (!r.valida) expect(r.codigo).toBe("PROPOSTA_NAO_ADMITIDA");
  });

  it("evidencia insuficiente e abstencao: nao pode vir com valor proposto", () => {
    const r = validarDecisao(decisao({ resultado: "EVIDENCIA_INSUFICIENTE", propoeValor: true }));
    expect(r.valida).toBe(false);
    if (!r.valida) expect(r.codigo).toBe("PROPOSTA_NAO_ADMITIDA");
  });

  it("relacao INCONCLUSIVO com valor proposto e contraditoria", () => {
    const r = validarDecisao(
      decisao({
        resultado: "PROPOR_OUTRA_CORRECAO",
        relacao: "INCONCLUSIVO",
        propoeValor: true,
        justificativa: JUSTIFICATIVA_VALIDA,
        evidenciasVistas: ["ev-1"]
      })
    );
    expect(r.valida).toBe(false);
    if (!r.valida) expect(r.codigo).toBe("RELACAO_INCONCLUSIVA_COM_PROPOSTA");
  });

  it("alteracao de identidade exige ao menos uma evidencia", () => {
    const r = validarDecisao(
      decisao({
        resultado: "CONFIRMAR_CORRECAO_PROPOSTA",
        justificativa: JUSTIFICATIVA_VALIDA,
        evidenciasVistas: []
      })
    );
    expect(r.valida).toBe(false);
    if (!r.valida) expect(r.codigo).toBe("EVIDENCIA_OBRIGATORIA");
  });

  it("afirmar MESMO_ESTABELECIMENTO sem evidencia e recusado", () => {
    const r = validarDecisao(
      decisao({
        resultado: "CONFIRMAR_PROBLEMA",
        relacao: "MESMO_ESTABELECIMENTO",
        justificativa: JUSTIFICATIVA_VALIDA,
        evidenciasVistas: []
      })
    );
    expect(r.valida).toBe(false);
    if (!r.valida) expect(r.codigo).toBe("EVIDENCIA_OBRIGATORIA");
  });

  it("propor outra correcao exige a proposta", () => {
    const r = validarDecisao(
      decisao({
        resultado: "PROPOR_OUTRA_CORRECAO",
        propoeValor: false,
        justificativa: JUSTIFICATIVA_VALIDA,
        evidenciasVistas: ["ev-1"]
      })
    );
    expect(r.valida).toBe(false);
    if (!r.valida) expect(r.codigo).toBe("PROPOSTA_OBRIGATORIA");
  });
});

describe("decisoes — justificativa proporcional ao risco (§10.1)", () => {
  it("classificacao de baixo impacto nao exige justificativa", () => {
    expect(nivelJustificativa(decisao({ resultado: "NAO_APLICAVEL" }))).toBe("OPCIONAL");
    expect(validarDecisao(decisao({ resultado: "NAO_APLICAVEL" })).valida).toBe(true);
  });

  it("rejeitar a suspeita sem evidencia conflitante nao exige justificativa", () => {
    expect(nivelJustificativa(decisao({ resultado: "REJEITAR_SUSPEITA" }))).toBe("OPCIONAL");
  });

  it("adjudicacao sempre exige justificativa", () => {
    expect(nivelJustificativa(decisao({ rodada: "ADJUDICACAO" }))).toBe("OBRIGATORIA");
  });

  it("reabertura exige justificativa", () => {
    expect(nivelJustificativa(decisao({ resultado: "REABRIR" }))).toBe("OBRIGATORIA");
  });

  it("rejeitar evidencia que contradiz a conclusao exige justificativa", () => {
    expect(nivelJustificativa(decisao({ resultado: "REJEITAR_SUSPEITA", contradizEvidencia: true }))).toBe(
      "OBRIGATORIA"
    );
  });

  it("afirmar entidades distintas (cannot-link) exige justificativa", () => {
    expect(
      nivelJustificativa(decisao({ resultado: "CONFIRMAR_PROBLEMA", relacao: "ENTIDADES_DISTINTAS" }))
    ).toBe("OBRIGATORIA");
  });

  it("estabelecimentos da mesma raiz nao afirmam identidade e nao exigem justificativa", () => {
    expect(
      nivelJustificativa(decisao({ resultado: "REJEITAR_SUSPEITA", relacao: "ESTABELECIMENTOS_MESMA_RAIZ" }))
    ).toBe("OPCIONAL");
  });

  it("justificativa obrigatoria vazia e recusada", () => {
    const r = validarDecisao(decisao({ rodada: "ADJUDICACAO", justificativa: "   " }));
    expect(r.valida).toBe(false);
    if (!r.valida) expect(r.codigo).toBe("JUSTIFICATIVA_OBRIGATORIA");
  });

  it("justificativa obrigatoria curta demais e recusada", () => {
    const curta = "x".repeat(TAMANHO_MINIMO_JUSTIFICATIVA - 1);
    const r = validarDecisao(decisao({ rodada: "ADJUDICACAO", justificativa: curta }));
    expect(r.valida).toBe(false);
    if (!r.valida) expect(r.codigo).toBe("JUSTIFICATIVA_CURTA");
  });

  it("decisao completa e coerente e aceita", () => {
    const r = validarDecisao(
      decisao({
        resultado: "CONFIRMAR_CORRECAO_PROPOSTA",
        relacao: "MESMO_ESTABELECIMENTO",
        justificativa: JUSTIFICATIVA_VALIDA,
        evidenciasVistas: ["ev-1", "ev-2"],
        propoeValor: true
      })
    );
    expect(r.valida).toBe(true);
    if (r.valida) expect(r.justificativaExigida).toBe("OBRIGATORIA");
  });
});

describe("decisoes — concordancia", () => {
  it("mesmo resultado e mesma relacao concordam", () => {
    const a = decisao({ resultado: "CONFIRMAR_PROBLEMA", relacao: "MESMO_ESTABELECIMENTO" });
    const b = decisao({ resultado: "CONFIRMAR_PROBLEMA", relacao: "MESMO_ESTABELECIMENTO" });
    expect(decisoesConcordam(a, b)).toBe(true);
  });

  it("mesmo resultado com relacao diferente NAO concorda", () => {
    // Este e o caso que decide se uma fusao indevida acontece: os dois veem
    // problema, mas um diz "mesmo estabelecimento" e o outro "mesma raiz".
    const a = decisao({ resultado: "CONFIRMAR_PROBLEMA", relacao: "MESMO_ESTABELECIMENTO" });
    const b = decisao({ resultado: "CONFIRMAR_PROBLEMA", relacao: "ESTABELECIMENTOS_MESMA_RAIZ" });
    expect(decisoesConcordam(a, b)).toBe(false);
  });

  it("resultados diferentes nao concordam", () => {
    expect(
      decisoesConcordam(decisao({ resultado: "CONFIRMAR_PROBLEMA" }), decisao({ resultado: "REJEITAR_SUSPEITA" }))
    ).toBe(false);
  });

  it("relacao ausente e relacao nula sao equivalentes", () => {
    const a = decisao({ resultado: "NAO_APLICAVEL", relacao: null });
    const b = decisao({ resultado: "NAO_APLICAVEL" });
    delete (b as { relacao?: unknown }).relacao;
    expect(decisoesConcordam(a, b)).toBe(true);
  });
});
