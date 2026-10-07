import { describe, expect, it } from "vitest";
import { chaveRevogacaoIndevida, MOTIVO_REVOGACAO_INDEVIDA, planejarRevogacaoIndevida } from "./revogacaoIndevida";

describe("revogacao dos perfis indevidos (06/10/2026)", () => {
  const seis = ["admin_tecnico", "curador_pleno", "revisor_cp", "robo", "conferente_cp", "auditor"];

  it("so raphael, ramon e marcelo; so robo e admin_tecnico; curador_pleno fica", () => {
    const plano = planejarRevogacaoIndevida([
      { username: "raphael", origemUserId: 2, perfisAtivos: seis },
      { username: "ramon", origemUserId: 3, perfisAtivos: ["curador_pleno", "robo"] },
      { username: "marcelo", origemUserId: 4, perfisAtivos: ["curador_pleno"] },
      { username: "caio", origemUserId: 5, perfisAtivos: ["curador_pleno", "robo"] },
      { username: "admin.piloto", origemUserId: 1, perfisAtivos: ["admin_tecnico"] }
    ]);
    expect(plano.itens.map((i) => [i.username, i.revogar])).toEqual([["raphael", ["admin_tecnico", "robo"]], ["ramon", ["robo"]]]);
    expect(plano.itens.every((i) => i.mantidos.includes("curador_pleno"))).toBe(true);
    expect(plano.ausentes).toEqual([]);
  });

  it("idempotente: sem perfil indevido ativo, plano vazio; conta ausente e reportada", () => {
    const plano = planejarRevogacaoIndevida([{ username: "raphael", origemUserId: 2, perfisAtivos: ["curador_pleno"] }]);
    expect(plano.itens).toEqual([]);
    expect(plano.ausentes).toEqual(["ramon", "marcelo"]);
  });

  it("motivo e chave estaveis (o servico exige motivo com 10+ caracteres)", () => {
    const [item] = planejarRevogacaoIndevida([{ username: "ramon", origemUserId: 3, perfisAtivos: ["robo", "curador_pleno"] }]).itens;
    expect(MOTIVO_REVOGACAO_INDEVIDA).toContain("ADR-024");
    expect(chaveRevogacaoIndevida(item)).toBe("revogar-indevidos-20261006-ramon-3-robo");
  });
});
