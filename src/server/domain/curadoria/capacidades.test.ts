import { describe, expect, it } from "vitest";
import {
  autorizarNoCaso,
  capacidadesDe,
  perfisDerivadosDoPapelLegado,
  perfisEfetivos,
  possuiCapacidade,
  type ContextoCasoAutorizacao,
  type PerfilCuradoria,
  type SujeitoCuradoria
} from "./capacidades";

function sujeito(overrides: Partial<SujeitoCuradoria> = {}): SujeitoCuradoria {
  return {
    // Principal (banco da curadoria) DIFERENTE do id de origem (sessao): os dois
    // so coincidiam por efeito colateral da migracao *shadow*, e um teste que
    // repetisse a coincidencia nao exercitaria a distincao (ADR-022).
    usuarioId: 901,
    origemUsuarioId: 1,
    papelLegado: "analista",
    perfisCuradoria: ["revisor_cp"],
    podeVerCnpjIntegral: false,
    ...overrides
  };
}

function contexto(overrides: Partial<ContextoCasoAutorizacao> = {}): ContextoCasoAutorizacao {
  return {
    casoId: "caso-1",
    autoresDecisoesAnteriores: [],
    reservadoPor: null,
    ...overrides
  };
}

describe("capacidades — segregacao de funcoes (o que o RBAC atual nao expressa)", () => {
  it("recusa a conferencia quando o usuario ja decidiu no caso", () => {
    const r = autorizarNoCaso(
      sujeito({ usuarioId: 7 }),
      "curadoria.conferencia.registrar",
      contexto({ autoresDecisoesAnteriores: [7], reservadoPor: 7 })
    );
    expect(r.autorizado).toBe(false);
    if (!r.autorizado) expect(r.codigo).toBe("SEGREGACAO_FUNCOES");
  });

  it("permite a conferencia quando quem decidiu antes foi outra pessoa", () => {
    const r = autorizarNoCaso(
      sujeito({ usuarioId: 7 }),
      "curadoria.conferencia.registrar",
      contexto({ autoresDecisoesAnteriores: [8], reservadoPor: 7 })
    );
    expect(r.autorizado).toBe(true);
  });

  it("recusa a adjudicacao por quem ja votou no caso", () => {
    const r = autorizarNoCaso(
      sujeito({ usuarioId: 9, perfisCuradoria: ["supervisor_cp"] }),
      "curadoria.divergencia.adjudicar",
      contexto({ autoresDecisoesAnteriores: [9] })
    );
    expect(r.autorizado).toBe(false);
    if (!r.autorizado) expect(r.codigo).toBe("SEGREGACAO_FUNCOES");
  });

  it("permite a adjudicacao por supervisor que nao votou", () => {
    const r = autorizarNoCaso(
      sujeito({ usuarioId: 9, perfisCuradoria: ["supervisor_cp"] }),
      "curadoria.divergencia.adjudicar",
      contexto({ autoresDecisoesAnteriores: [7, 8] })
    );
    expect(r.autorizado).toBe(true);
  });
});

describe("capacidades — privilegio tecnico nao e competencia negocial (§10)", () => {
  const tecnico = sujeito({ usuarioId: 2, papelLegado: "admin", perfisCuradoria: ["admin_tecnico"] });

  it.each([
    "curadoria.decisao.registrar",
    "curadoria.conferencia.registrar",
    "curadoria.divergencia.adjudicar",
    "curadoria.publicacao.executar"
  ] as const)("admin_tecnico NAO tem %s", (capacidade) => {
    expect(possuiCapacidade(tecnico, capacidade)).toBe(false);
  });

  it("admin_tecnico administra regras e le casos", () => {
    expect(possuiCapacidade(tecnico, "curadoria.regra.administrar")).toBe(true);
    expect(possuiCapacidade(tecnico, "curadoria.caso.ler")).toBe(true);
  });
});

describe("capacidades — o robo nao aprova nada (§6, §10)", () => {
  const robo = sujeito({ usuarioId: 0, papelLegado: "visualizador", perfisCuradoria: ["robo"] });

  it("registra candidatos", () => {
    expect(possuiCapacidade(robo, "curadoria.candidato.registrar")).toBe(true);
  });

  it.each([
    "curadoria.decisao.registrar",
    "curadoria.conferencia.registrar",
    "curadoria.divergencia.adjudicar",
    "curadoria.publicacao.executar"
  ] as const)("robo NAO tem %s", (capacidade) => {
    expect(possuiCapacidade(robo, capacidade)).toBe(false);
  });
});

describe("capacidades — derivacao conservadora do papel legado", () => {
  it("nenhum papel legado vira revisor, conferente ou supervisor", () => {
    const proibidos: PerfilCuradoria[] = ["revisor_cp", "conferente_cp", "supervisor_cp"];
    for (const role of ["admin", "analista", "visualizador"] as const) {
      const derivados = perfisDerivadosDoPapelLegado(role);
      for (const proibido of proibidos) {
        expect(derivados).not.toContain(proibido);
      }
    }
  });

  it("admin legado vira admin_tecnico, nao homologador", () => {
    expect(perfisDerivadosDoPapelLegado("admin")).toEqual(["admin_tecnico"]);
  });

  it("um admin legado sem perfil de curadoria nao consegue decidir", () => {
    const legado = sujeito({ usuarioId: 3, papelLegado: "admin", perfisCuradoria: [] });
    expect(perfisEfetivos(legado)).toEqual(["admin_tecnico"]);
    expect(possuiCapacidade(legado, "curadoria.decisao.registrar")).toBe(false);
  });

  it("perfis atribuidos prevalecem sobre a derivacao", () => {
    const explicito = sujeito({ papelLegado: "admin", perfisCuradoria: ["revisor_cp"] });
    expect(perfisEfetivos(explicito)).toEqual(["revisor_cp"]);
  });
});

describe("capacidades — reserva (§10.4)", () => {
  it("recusa decidir sem reserva", () => {
    const r = autorizarNoCaso(sujeito({ usuarioId: 5 }), "curadoria.decisao.registrar", contexto({ reservadoPor: null }));
    expect(r.autorizado).toBe(false);
    if (!r.autorizado) expect(r.codigo).toBe("RESERVA_AUSENTE");
  });

  it("recusa decidir sobre caso reservado por outro", () => {
    const r = autorizarNoCaso(
      sujeito({ usuarioId: 5 }),
      "curadoria.decisao.registrar",
      contexto({ reservadoPor: 6 })
    );
    expect(r.autorizado).toBe(false);
    if (!r.autorizado) expect(r.codigo).toBe("RESERVA_DE_OUTRO_USUARIO");
  });

  it("permite decidir com a propria reserva", () => {
    const r = autorizarNoCaso(
      sujeito({ usuarioId: 5 }),
      "curadoria.decisao.registrar",
      contexto({ reservadoPor: 5 })
    );
    expect(r.autorizado).toBe(true);
  });

  it("ler nao exige reserva", () => {
    const r = autorizarNoCaso(sujeito(), "curadoria.caso.ler", contexto({ reservadoPor: 99 }));
    expect(r.autorizado).toBe(true);
  });
});

describe("capacidades — visao de identidade integral", () => {
  it("depende do flag do usuario, nao do perfil", () => {
    expect(possuiCapacidade(sujeito({ podeVerCnpjIntegral: false }), "curadoria.identidade.verIntegral")).toBe(
      false
    );
    expect(possuiCapacidade(sujeito({ podeVerCnpjIntegral: true }), "curadoria.identidade.verIntegral")).toBe(
      true
    );
  });

  it("um auditor com o flag ve identidade integral mas nao decide", () => {
    const auditor = sujeito({ perfisCuradoria: ["auditor"], podeVerCnpjIntegral: true });
    expect(possuiCapacidade(auditor, "curadoria.identidade.verIntegral")).toBe(true);
    expect(possuiCapacidade(auditor, "curadoria.decisao.registrar")).toBe(false);
  });

  it("recusa capacidade ausente antes de qualquer outra checagem", () => {
    const r = autorizarNoCaso(
      sujeito({ perfisCuradoria: ["auditor"] }),
      "curadoria.decisao.registrar",
      contexto({ reservadoPor: null })
    );
    expect(r.autorizado).toBe(false);
    if (!r.autorizado) expect(r.codigo).toBe("CAPACIDADE_AUSENTE");
  });

  it("capacidadesDe nao repete capacidade vinda de dois perfis", () => {
    const duplo = sujeito({ perfisCuradoria: ["revisor_cp", "conferente_cp"] });
    const caps = capacidadesDe(duplo);
    expect(new Set(caps).size).toBe(caps.length);
  });
});
