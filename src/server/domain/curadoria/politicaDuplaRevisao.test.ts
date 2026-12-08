import { describe, expect, it } from "vitest";
import type { EntradaDecisao, RodadaDecisao } from "./decisoes";
import { avaliarTransicao } from "./estadosCaso";
import {
  ACOES_SEMANTICAS,
  avaliarConferencia,
  deveOcultarPrimeiroVoto,
  deveOcultarSinalDoRobo,
  exigeDoisUsuarios,
  naturezaDaPendencia,
  type AcaoSemantica,
  type DecisaoComAutor
} from "./politicaDuplaRevisao";

function decisao(overrides: Partial<EntradaDecisao> = {}): EntradaDecisao {
  return {
    resultado: "CONFIRMAR_PROBLEMA",
    relacao: null,
    justificativa: null,
    evidenciasVistas: [],
    propoeValor: false,
    contradizEvidencia: false,
    rodada: "PRIMEIRA",
    ...overrides
  };
}

function autor(id: number, overrides: Partial<EntradaDecisao> = {}): DecisaoComAutor {
  return { autorUsuarioId: id, decisao: decisao(overrides) };
}

describe("politica — quando dois usuarios sao exigidos (§10.3)", () => {
  const acoesDeIdentidadeOuVinculo: AcaoSemantica[] = [
    "FUSAO_IDENTIDADE",
    "SEPARACAO_IDENTIDADE",
    "ASSOCIACAO_CNPJ_AUSENTE",
    "TROCA_IDENTIFICADOR",
    "INCLUSAO_VINCULO",
    "REMOCAO_VINCULO"
  ];

  it.each(acoesDeIdentidadeOuVinculo)("%s sempre exige dois usuarios", (acao) => {
    const r = exigeDoisUsuarios({ acao, afetaResultadoDaCertidao: false, fila: "OPERACAO" });
    expect(r.exigeDoisUsuarios).toBe(true);
  });

  it("normalizacao representacional nao exige dois usuarios", () => {
    const r = exigeDoisUsuarios({
      acao: "NORMALIZACAO_REPRESENTACIONAL",
      afetaResultadoDaCertidao: false,
      fila: "OPERACAO"
    });
    expect(r.exigeDoisUsuarios).toBe(false);
  });

  it("qualquer acao que mude o resultado da certidao exige dois usuarios", () => {
    const r = exigeDoisUsuarios({
      acao: "CLASSIFICACAO_BAIXO_IMPACTO",
      afetaResultadoDaCertidao: true,
      fila: "OPERACAO"
    });
    expect(r.exigeDoisUsuarios).toBe(true);
  });

  it("a amostra-ouro sempre recebe revisao independente", () => {
    const r = exigeDoisUsuarios({
      acao: "CLASSIFICACAO_BAIXO_IMPACTO",
      afetaResultadoDaCertidao: false,
      fila: "AMOSTRA_OURO"
    });
    expect(r.exigeDoisUsuarios).toBe(true);
  });

  it("toda acao semantica tem veredito definido", () => {
    for (const acao of ACOES_SEMANTICAS) {
      const r = exigeDoisUsuarios({ acao, afetaResultadoDaCertidao: false, fila: "OPERACAO" });
      expect(typeof r.exigeDoisUsuarios).toBe("boolean");
      expect(r.motivo.length).toBeGreaterThan(0);
    }
  });
});

describe("politica — cegamento na amostra-ouro", () => {
  it("oculta o primeiro voto e o sinal do robo na amostra-ouro", () => {
    expect(deveOcultarPrimeiroVoto("AMOSTRA_OURO")).toBe(true);
    expect(deveOcultarSinalDoRobo("AMOSTRA_OURO")).toBe(true);
  });

  it("nao oculta na fila de operacao", () => {
    expect(deveOcultarPrimeiroVoto("OPERACAO")).toBe(false);
    expect(deveOcultarSinalDoRobo("OPERACAO")).toBe(false);
  });
});

describe("politica — avaliacao da conferencia", () => {
  it("recusa conferencia pelo mesmo usuario", () => {
    const r = avaliarConferencia(autor(4), autor(4));
    expect(r.tipo).toBe("RECUSADA");
    if (r.tipo === "RECUSADA") expect(r.codigo).toBe("MESMO_USUARIO");
  });

  it("recusa conferencia sem primeira decisao", () => {
    const r = avaliarConferencia(null, autor(4));
    expect(r.tipo).toBe("RECUSADA");
    if (r.tipo === "RECUSADA") expect(r.codigo).toBe("PRIMEIRA_DECISAO_AUSENTE");
  });

  it("concordancia em confirmar leva a VALIDADO", () => {
    const r = avaliarConferencia(autor(1), autor(2));
    expect(r.tipo).toBe("CONCORDANCIA");
    if (r.tipo !== "RECUSADA") expect(r.estadoAlvo).toBe("VALIDADO");
  });

  it("concordancia em rejeitar leva a REJEITADO", () => {
    const r = avaliarConferencia(
      autor(1, { resultado: "REJEITAR_SUSPEITA" }),
      autor(2, { resultado: "REJEITAR_SUSPEITA" })
    );
    expect(r.tipo).toBe("CONCORDANCIA");
    if (r.tipo !== "RECUSADA") expect(r.estadoAlvo).toBe("REJEITADO");
  });

  it("resultados diferentes levam a DIVERGENTE", () => {
    const r = avaliarConferencia(
      autor(1, { resultado: "CONFIRMAR_PROBLEMA" }),
      autor(2, { resultado: "REJEITAR_SUSPEITA" })
    );
    expect(r.tipo).toBe("DIVERGENCIA");
    if (r.tipo !== "RECUSADA") expect(r.estadoAlvo).toBe("DIVERGENTE");
  });

  it("mesma conclusao com relacao diferente tambem e divergencia", () => {
    const r = avaliarConferencia(
      autor(1, { resultado: "CONFIRMAR_PROBLEMA", relacao: "MESMO_ESTABELECIMENTO" }),
      autor(2, { resultado: "CONFIRMAR_PROBLEMA", relacao: "ESTABELECIMENTOS_MESMA_RAIZ" })
    );
    expect(r.tipo).toBe("DIVERGENCIA");
  });

  it("dupla abstencao nao e divergencia: o caso aguarda evidencia", () => {
    const r = avaliarConferencia(
      autor(1, { resultado: "EVIDENCIA_INSUFICIENTE" }),
      autor(2, { resultado: "EVIDENCIA_INSUFICIENTE" })
    );
    expect(r.tipo).toBe("EVIDENCIA_PENDENTE");
    if (r.tipo !== "RECUSADA") expect(r.estadoAlvo).toBe("AGUARDANDO_EVIDENCIA");
  });

  it("duplo encaminhamento a supervisao e escalonamento, nao discordancia", () => {
    const r = avaliarConferencia(
      autor(1, { resultado: "ENCAMINHAR_SUPERVISAO" }),
      autor(2, { resultado: "ENCAMINHAR_SUPERVISAO" })
    );
    expect(r.tipo).toBe("ESCALONAMENTO");
    if (r.tipo !== "RECUSADA") expect(r.estadoAlvo).toBe("DIVERGENTE");
  });
});

describe("politica — integracao com a maquina de estados", () => {
  /**
   * Garante que todo desfecho de conferencia produz uma transicao que a maquina
   * de estados aceita a partir de AGUARDANDO_CONFERENCIA. Sem este teste, as
   * duas pecas poderiam divergir silenciosamente.
   */
  const desfechos: Array<[string, DecisaoComAutor, DecisaoComAutor]> = [
    ["concordancia-confirmar", autor(1), autor(2)],
    [
      "concordancia-rejeitar",
      autor(1, { resultado: "REJEITAR_SUSPEITA" }),
      autor(2, { resultado: "REJEITAR_SUSPEITA" })
    ],
    ["divergencia", autor(1, { resultado: "CONFIRMAR_PROBLEMA" }), autor(2, { resultado: "NAO_APLICAVEL" })],
    [
      "abstencao",
      autor(1, { resultado: "EVIDENCIA_INSUFICIENTE" }),
      autor(2, { resultado: "EVIDENCIA_INSUFICIENTE" })
    ],
    [
      "escalonamento",
      autor(1, { resultado: "ENCAMINHAR_SUPERVISAO" }),
      autor(2, { resultado: "ENCAMINHAR_SUPERVISAO" })
    ]
  ];

  it.each(desfechos)("o desfecho %s e aceito pela maquina de estados", (_nome, primeira, segunda) => {
    const r = avaliarConferencia(primeira, segunda);
    expect(r.tipo).not.toBe("RECUSADA");
    if (r.tipo === "RECUSADA") return;
    const transicao = avaliarTransicao("AGUARDANDO_CONFERENCIA", r.estadoAlvo, r.motivoTransicao);
    expect(transicao.permitida).toBe(true);
  });

  it("nenhum desfecho de conferencia publica direto na camada curada", () => {
    for (const [, primeira, segunda] of desfechos) {
      const r = avaliarConferencia(primeira, segunda);
      if (r.tipo === "RECUSADA") continue;
      expect(r.estadoAlvo).not.toBe("PUBLICADO_NA_CAMADA_CURADA");
    }
  });
});

describe("escalonamento e divergencia nao sao a mesma pendencia", () => {
  const dec = (resultado: EntradaDecisao["resultado"], rodada: RodadaDecisao = "PRIMEIRA") => ({
    rodada,
    resultado
  });

  it("os dois pedindo orientacao e ESCALONAMENTO, nao divergencia", () => {
    expect(
      naturezaDaPendencia([dec("ENCAMINHAR_SUPERVISAO"), dec("ENCAMINHAR_SUPERVISAO", "CONFERENCIA")])
    ).toBe("ESCALONAMENTO");
  });

  it("conclusoes incompativeis sao DIVERGENCIA", () => {
    expect(
      naturezaDaPendencia([dec("CONFIRMAR_CORRECAO_PROPOSTA"), dec("REJEITAR_SUSPEITA", "CONFERENCIA")])
    ).toBe("DIVERGENCIA");
  });

  it("um pede orientacao e o outro decide: ha discordancia sobre a decidibilidade", () => {
    expect(
      naturezaDaPendencia([dec("ENCAMINHAR_SUPERVISAO"), dec("CONFIRMAR_CORRECAO_PROPOSTA", "CONFERENCIA")])
    ).toBe("DIVERGENCIA");
  });

  it("a adjudicacao anterior nao entra na classificacao da pendencia", () => {
    expect(
      naturezaDaPendencia([
        dec("ENCAMINHAR_SUPERVISAO"),
        dec("ENCAMINHAR_SUPERVISAO", "CONFERENCIA"),
        dec("CONFIRMAR_CORRECAO_PROPOSTA", "ADJUDICACAO")
      ])
    ).toBe("ESCALONAMENTO");
  });

  it("sem decisao de revisao nao ha pendencia a classificar", () => {
    expect(naturezaDaPendencia([])).toBeNull();
  });
});
