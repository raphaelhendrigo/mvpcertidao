import { describe, expect, it } from "vitest";
import {
  ESTADOS_CASO,
  avaliarTransicao,
  ehTerminal,
  podeTransitar,
  transicoesPermitidas,
  type EstadoCaso
} from "./estadosCaso";

/**
 * O teste central deste arquivo e o primeiro: nenhum estado que nao seja
 * VALIDADO pode publicar. Os demais protegem o grafo contra edicao distraida.
 */
describe("maquina de estados do caso — guarda de publicacao", () => {
  const origensProibidas = ESTADOS_CASO.filter(
    (estado) => estado !== "VALIDADO" && estado !== "PUBLICADO_NA_CAMADA_CURADA"
  );

  it.each(origensProibidas)("recusa publicar a partir de %s", (origem) => {
    const r = avaliarTransicao(origem, "PUBLICADO_NA_CAMADA_CURADA", "PUBLICAR", {
      possuiPropostaElegivel: true
    });
    expect(r.permitida).toBe(false);
    if (!r.permitida) {
      expect(["PUBLICACAO_FORA_DE_VALIDADO", "ESTADO_TERMINAL"]).toContain(r.codigo);
    }
  });

  it("os quatro estados citados na §10.2 sao recusados nominalmente", () => {
    for (const origem of ["NOVO", "EM_ANALISE", "DIVERGENTE", "AGUARDANDO_EVIDENCIA"] as EstadoCaso[]) {
      const r = avaliarTransicao(origem, "PUBLICADO_NA_CAMADA_CURADA", "PUBLICAR", {
        possuiPropostaElegivel: true
      });
      expect(r.permitida).toBe(false);
      if (!r.permitida) expect(r.codigo).toBe("PUBLICACAO_FORA_DE_VALIDADO");
    }
  });

  it("permite publicar de VALIDADO quando existe proposta elegivel", () => {
    const r = avaliarTransicao("VALIDADO", "PUBLICADO_NA_CAMADA_CURADA", "PUBLICAR", {
      possuiPropostaElegivel: true
    });
    expect(r.permitida).toBe(true);
  });

  it("recusa publicar de VALIDADO sem proposta elegivel", () => {
    // Caso real: a suspeita de CNPJ ausente foi confirmada, mas nenhum valor
    // foi aprovado. Encerrar a tarefa nao completa o cadastro.
    const r = avaliarTransicao("VALIDADO", "PUBLICADO_NA_CAMADA_CURADA", "PUBLICAR", {
      possuiPropostaElegivel: false
    });
    expect(r.permitida).toBe(false);
    if (!r.permitida) expect(r.codigo).toBe("PUBLICACAO_SEM_PROPOSTA_ELEGIVEL");
  });

  it("recusa publicar sem contexto de proposta informado", () => {
    const r = avaliarTransicao("VALIDADO", "PUBLICADO_NA_CAMADA_CURADA", "PUBLICAR");
    expect(r.permitida).toBe(false);
    if (!r.permitida) expect(r.codigo).toBe("PUBLICACAO_SEM_PROPOSTA_ELEGIVEL");
  });
});

describe("maquina de estados do caso — grafo", () => {
  it("SUPERADO e terminal e nao tem saida", () => {
    expect(ehTerminal("SUPERADO")).toBe(true);
    expect(transicoesPermitidas("SUPERADO")).toHaveLength(0);
  });

  it("recusa qualquer transicao a partir de um estado terminal", () => {
    const r = avaliarTransicao("SUPERADO", "EM_ANALISE", "ASSUMIR_CASO");
    expect(r.permitida).toBe(false);
    if (!r.permitida) expect(r.codigo).toBe("ESTADO_TERMINAL");
  });

  it("assumir leva NOVO para EM_ANALISE", () => {
    expect(podeTransitar("NOVO", "EM_ANALISE", "ASSUMIR_CASO")).toBe(true);
  });

  it("recusa transicao inexistente no grafo", () => {
    const r = avaliarTransicao("NOVO", "VALIDADO", "REGISTRAR_DECISAO");
    expect(r.permitida).toBe(false);
    if (!r.permitida) expect(r.codigo).toBe("TRANSICAO_NAO_PERMITIDA");
  });

  it("recusa motivo incompativel com uma transicao que existe", () => {
    // NOVO -> EM_ANALISE existe, mas apenas por ASSUMIR_CASO.
    const r = avaliarTransicao("NOVO", "EM_ANALISE", "PUBLICAR");
    expect(r.permitida).toBe(false);
    if (!r.permitida) expect(r.codigo).toBe("MOTIVO_INCOMPATIVEL");
  });

  it("a conferencia pode concluir em VALIDADO, REJEITADO ou DIVERGENTE", () => {
    expect(podeTransitar("AGUARDANDO_CONFERENCIA", "VALIDADO", "REGISTRAR_CONFERENCIA")).toBe(true);
    expect(podeTransitar("AGUARDANDO_CONFERENCIA", "REJEITADO", "REGISTRAR_CONFERENCIA")).toBe(true);
    expect(podeTransitar("AGUARDANDO_CONFERENCIA", "DIVERGENTE", "REGISTRAR_CONFERENCIA")).toBe(true);
  });

  it("a divergencia so sai por adjudicacao, pedido de evidencia ou superacao", () => {
    const destinos = transicoesPermitidas("DIVERGENTE").map((t) => t.para);
    expect(destinos).toEqual(["VALIDADO", "REJEITADO", "AGUARDANDO_EVIDENCIA", "SUPERADO"]);
    // Em especial: nao existe atalho da divergencia para a camada curada.
    expect(destinos).not.toContain("PUBLICADO_NA_CAMADA_CURADA");
  });

  it("um caso publicado pode ser reaberto por nova evidencia", () => {
    expect(podeTransitar("PUBLICADO_NA_CAMADA_CURADA", "REABERTO", "REABRIR")).toBe(true);
  });

  it("todo estado nao terminal tem ao menos uma saida", () => {
    for (const estado of ESTADOS_CASO) {
      if (ehTerminal(estado)) continue;
      expect(transicoesPermitidas(estado).length).toBeGreaterThan(0);
    }
  });

  it("todo destino declarado e um estado conhecido", () => {
    for (const estado of ESTADOS_CASO) {
      for (const t of transicoesPermitidas(estado)) {
        expect(ESTADOS_CASO).toContain(t.para);
      }
    }
  });
});
