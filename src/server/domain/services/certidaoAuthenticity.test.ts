import { describe, expect, it } from "vitest";
import {
  calcularValidaAte,
  CERTIDAO_VALIDADE_DIAS,
  criarTokenAutenticidade,
  verificarTokenAutenticidade
} from "./certidaoAuthenticity";

const SEGREDO = "segredo-de-teste-com-tamanho-suficiente";

describe("autenticidade e validade da previa", () => {
  it("adota validade de 30 dias corridos", () => {
    expect(CERTIDAO_VALIDADE_DIAS).toBe(30);
    expect(calcularValidaAte("2026-09-15T12:00:00.000Z")).toBe("2026-10-15T12:00:00.000Z");
  });

  it("valida token integro e informa expiracao", () => {
    const token = criarTokenAutenticidade(
      {
        codigoConsulta: "codigo",
        modalidade: "NAO_HA_PROCESSO_AUTUADO",
        emitidaEm: "2026-09-15T12:00:00.000Z",
        validaAte: "2026-10-15T12:00:00.000Z",
        versaoRegra: "regra"
      },
      SEGREDO
    );
    expect(verificarTokenAutenticidade(token, SEGREDO, new Date("2026-09-20T00:00:00.000Z"))).toMatchObject({
      autentica: true,
      expirada: false
    });
    expect(verificarTokenAutenticidade(token, SEGREDO, new Date("2026-10-16T00:00:00.000Z"))).toMatchObject({
      autentica: true,
      expirada: true
    });
  });

  it("rejeita token adulterado", () => {
    const token = criarTokenAutenticidade(
      {
        codigoConsulta: "codigo",
        modalidade: "NAO_HA_PROCESSO_AUTUADO",
        emitidaEm: "2026-09-15T12:00:00.000Z",
        validaAte: "2026-10-15T12:00:00.000Z",
        versaoRegra: "regra"
      },
      SEGREDO
    );
    expect(verificarTokenAutenticidade(`${token}x`, SEGREDO).autentica).toBe(false);
  });
});
