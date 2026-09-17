import { describe, expect, it } from "vitest";
import type { CnpjProcessLink } from "../repositories/cnpjRepository";
import { aplicarEscopoCertidaoNaoConsta, motivoExclusaoEscopo } from "./certidaoNaoConstaScope";

function link(overrides: Partial<CnpjProcessLink> = {}): CnpjProcessLink {
  return {
    codPessoa: 1,
    codProcesso: "TC/000001/2026",
    numeroProcesso: "TC/000001/2026",
    processoNumero: 1,
    processoAno: 2026,
    codProtocolo: 1,
    codTipoProcesso: 1,
    tipoProcessoSigla: "TC",
    tipoProcessoNome: "Controle externo",
    codCompetencia: 1,
    competenciaDescricao: "Controle Externo",
    codNivelSigilo: null,
    codSituacao: 1,
    codTipoInteressado: 1,
    tipoInteressadoDescricao: "Interessado",
    codTipoQualificacao: null,
    tipoQualificacaoDescricao: null,
    ...overrides
  };
}

describe("escopo da certidao de nao consta como interessado", () => {
  it("inclui qualquer processo de controle externo, inclusive sigiloso", () => {
    const resultado = aplicarEscopoCertidaoNaoConsta([link({ codNivelSigilo: 3 })]);
    expect(resultado.totalProcessosIncluidos).toBe(1);
    expect(resultado.totalProcessosSigilososIncluidos).toBe(1);
  });

  it("exclui competencia administrativa", () => {
    expect(motivoExclusaoEscopo(link({ competenciaDescricao: "Competencia Administrativa" }))).toBe(
      "COMPETENCIA_ADMINISTRATIVA"
    );
  });

  it.each(["Aposentadoria", "Pensao", "Pensao por morte"])("exclui o tipo %s", (tipoProcessoNome) => {
    expect(motivoExclusaoEscopo(link({ tipoProcessoNome }))).toBe("APOSENTADORIA_PENSAO");
  });

  it("mantem processo com competencia nao preenchida de forma conservadora", () => {
    expect(motivoExclusaoEscopo(link({ competenciaDescricao: null }))).toBeNull();
  });

  it("sinaliza registro anterior a 1986 para saneamento sem remove-lo do escopo", () => {
    const resultado = aplicarEscopoCertidaoNaoConsta([link({ processoAno: 1985 })]);
    expect(resultado.totalProcessosIncluidos).toBe(1);
    expect(resultado.totalProcessosDataHistoricaInconsistente).toBe(1);
  });
});
