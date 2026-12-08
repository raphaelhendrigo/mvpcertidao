import { describe, expect, it } from "vitest";
import { ESTADOS_CASO } from "./estadosCaso";
import {
  avaliarElegibilidadePublicacao,
  avaliarReversao,
  TAMANHO_MINIMO_JUSTIFICATIVA_REVERSAO,
  type ContextoPublicacao,
  type DecisaoRegistrada
} from "./publicacaoCurada";

function decisao(overrides: Partial<DecisaoRegistrada> = {}): DecisaoRegistrada {
  return {
    autorUsuarioId: 1,
    rodada: "PRIMEIRA",
    resultado: "CONFIRMAR_CORRECAO_PROPOSTA",
    totalEvidencias: 2,
    ...overrides
  };
}

function ctx(overrides: Partial<ContextoPublicacao> = {}): ContextoPublicacao {
  return {
    casoId: "caso-1",
    estado: "VALIDADO",
    fila: "OPERACAO",
    acao: "ASSOCIACAO_CNPJ_AUSENTE",
    afetaResultadoDaCertidao: true,
    decisoes: [decisao({ autorUsuarioId: 1 }), decisao({ autorUsuarioId: 2, rodada: "CONFERENCIA" })],
    possuiProposta: true,
    fonteAindaAtual: true,
    ...overrides
  };
}

describe("publicacao — 'run concluido' NAO e aprovacao (achado 2.C)", () => {
  it("a funcao nao aceita status de run: so decisoes", () => {
    // Guarda de contrato. Se alguem acrescentar `statusRun` ao contexto, este
    // teste chama atencao para a decisao, em vez de ela passar despercebida.
    const chaves = Object.keys(ctx()).sort();
    expect(chaves).toEqual(
      [
        "acao",
        "afetaResultadoDaCertidao",
        "casoId",
        "decisoes",
        "estado",
        "fila",
        "fonteAindaAtual",
        "possuiProposta"
      ].sort()
    );
    expect(chaves).not.toContain("statusRun");
  });

  it("sem nenhuma decisao humana, nao publica", () => {
    const r = avaliarElegibilidadePublicacao(ctx({ decisoes: [] }));
    expect(r.elegivel).toBe(false);
    if (!r.elegivel) expect(r.codigo).toBe("SEM_DECISAO_HUMANA");
  });
});

describe("publicacao — guardas de estado e proposta", () => {
  const outrosEstados = ESTADOS_CASO.filter((e) => e !== "VALIDADO");

  it.each(outrosEstados)("recusa publicar no estado %s", (estado) => {
    const r = avaliarElegibilidadePublicacao(ctx({ estado }));
    expect(r.elegivel).toBe(false);
    if (!r.elegivel) expect(r.codigo).toBe("ESTADO_NAO_VALIDADO");
  });

  it("caso validado sem proposta nao publica", () => {
    const r = avaliarElegibilidadePublicacao(ctx({ possuiProposta: false }));
    expect(r.elegivel).toBe(false);
    if (!r.elegivel) expect(r.codigo).toBe("SEM_PROPOSTA");
  });

  it("fonte desatualizada bloqueia a publicacao", () => {
    const r = avaliarElegibilidadePublicacao(ctx({ fonteAindaAtual: false }));
    expect(r.elegivel).toBe(false);
    if (!r.elegivel) expect(r.codigo).toBe("FONTE_DESATUALIZADA");
  });
});

describe("publicacao — quais decisoes sustentam publicacao", () => {
  it.each([
    "EVIDENCIA_INSUFICIENTE",
    "ENCAMINHAR_SUPERVISAO",
    "REABRIR",
    "REJEITAR_SUSPEITA",
    "NAO_APLICAVEL",
    "CONFIRMAR_PROBLEMA"
  ] as const)("%s nao sustenta publicacao", (resultado) => {
    const r = avaliarElegibilidadePublicacao(
      ctx({
        decisoes: [decisao({ autorUsuarioId: 1, resultado }), decisao({ autorUsuarioId: 2, resultado })]
      })
    );
    expect(r.elegivel).toBe(false);
    if (!r.elegivel) expect(r.codigo).toBe("DECISAO_NAO_CONCLUSIVA");
  });

  it("confirmar que ha problema nao publica, mesmo com dois revisores", () => {
    // A diferenca entre encerrar a tarefa e completar o cadastro (§10.2).
    const r = avaliarElegibilidadePublicacao(
      ctx({
        decisoes: [
          decisao({ autorUsuarioId: 1, resultado: "CONFIRMAR_PROBLEMA" }),
          decisao({ autorUsuarioId: 2, resultado: "CONFIRMAR_PROBLEMA" })
        ]
      })
    );
    expect(r.elegivel).toBe(false);
  });

  it("decisao aprovadora sem evidencia bloqueia", () => {
    const r = avaliarElegibilidadePublicacao(
      ctx({
        decisoes: [
          decisao({ autorUsuarioId: 1, totalEvidencias: 2 }),
          decisao({ autorUsuarioId: 2, totalEvidencias: 0 })
        ]
      })
    );
    expect(r.elegivel).toBe(false);
    if (!r.elegivel) expect(r.codigo).toBe("SEM_EVIDENCIA");
  });
});

describe("publicacao — dupla revisao", () => {
  it("acao de identidade com uma so decisao nao publica", () => {
    const r = avaliarElegibilidadePublicacao(ctx({ decisoes: [decisao({ autorUsuarioId: 1 })] }));
    expect(r.elegivel).toBe(false);
    if (!r.elegivel) expect(r.codigo).toBe("DUPLA_REVISAO_AUSENTE");
  });

  it("duas decisoes do MESMO usuario nao valem como dupla revisao", () => {
    const r = avaliarElegibilidadePublicacao(
      ctx({
        decisoes: [
          decisao({ autorUsuarioId: 7, rodada: "PRIMEIRA" }),
          decisao({ autorUsuarioId: 7, rodada: "CONFERENCIA" })
        ]
      })
    );
    expect(r.elegivel).toBe(false);
    if (!r.elegivel) expect(r.codigo).toBe("REVISORES_NAO_DISTINTOS");
  });

  it("duas decisoes de usuarios distintos publicam", () => {
    const r = avaliarElegibilidadePublicacao(ctx());
    expect(r.elegivel).toBe(true);
    if (r.elegivel) expect(r.decisoesAprovadoras).toHaveLength(2);
  });

  it("adjudicacao por terceiro conta como a segunda instancia", () => {
    const r = avaliarElegibilidadePublicacao(
      ctx({
        decisoes: [
          decisao({ autorUsuarioId: 1, rodada: "PRIMEIRA" }),
          decisao({ autorUsuarioId: 9, rodada: "ADJUDICACAO" })
        ]
      })
    );
    expect(r.elegivel).toBe(true);
  });

  it("acao de baixo impacto que nao afeta a certidao dispensa a segunda", () => {
    const r = avaliarElegibilidadePublicacao(
      ctx({
        acao: "NORMALIZACAO_REPRESENTACIONAL",
        afetaResultadoDaCertidao: false,
        decisoes: [decisao({ autorUsuarioId: 1 })]
      })
    );
    expect(r.elegivel).toBe(true);
  });

  it("mas se afeta a certidao, a segunda volta a ser exigida", () => {
    const r = avaliarElegibilidadePublicacao(
      ctx({
        acao: "NORMALIZACAO_REPRESENTACIONAL",
        afetaResultadoDaCertidao: true,
        decisoes: [decisao({ autorUsuarioId: 1 })]
      })
    );
    expect(r.elegivel).toBe(false);
    if (!r.elegivel) expect(r.codigo).toBe("DUPLA_REVISAO_AUSENTE");
  });

  it("na amostra-ouro a segunda revisao e sempre exigida", () => {
    const r = avaliarElegibilidadePublicacao(
      ctx({
        fila: "AMOSTRA_OURO",
        acao: "CLASSIFICACAO_BAIXO_IMPACTO",
        afetaResultadoDaCertidao: false,
        decisoes: [decisao({ autorUsuarioId: 1 })]
      })
    );
    expect(r.elegivel).toBe(false);
    if (!r.elegivel) expect(r.codigo).toBe("DUPLA_REVISAO_AUSENTE");
  });
});

describe("reversao de publicacao (§11.2)", () => {
  const justificativa = "Evidencia nova no processo TC/000999/2020 contradiz a fusao aprovada.";

  it("permite reverter com justificativa suficiente", () => {
    const r = avaliarReversao({
      publicacaoId: "pub-1",
      solicitanteUsuarioId: 1,
      justificativa,
      jaRevertida: false
    });
    expect(r.permitida).toBe(true);
  });

  it("recusa reverter duas vezes a mesma publicacao", () => {
    const r = avaliarReversao({
      publicacaoId: "pub-1",
      solicitanteUsuarioId: 1,
      justificativa,
      jaRevertida: true
    });
    expect(r.permitida).toBe(false);
    if (!r.permitida) expect(r.codigo).toBe("JA_REVERTIDA");
  });

  it("recusa reversao sem justificativa suficiente", () => {
    const r = avaliarReversao({
      publicacaoId: "pub-1",
      solicitanteUsuarioId: 1,
      justificativa: "x".repeat(TAMANHO_MINIMO_JUSTIFICATIVA_REVERSAO - 1),
      jaRevertida: false
    });
    expect(r.permitida).toBe(false);
    if (!r.permitida) expect(r.codigo).toBe("JUSTIFICATIVA_OBRIGATORIA");
  });
});
