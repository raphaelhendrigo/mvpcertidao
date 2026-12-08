import { describe, expect, it } from "vitest";
import { registrarInstalacao, registrarSubida } from "./releasesJson.mjs";

describe("releases.json", () => {
  const base = { atual: "1cae30d3f108", anterior: "06b59d0d9b3d", emExecucao: "1cae30d3f108", historico: [] };

  it("instalar nao muda a anterior; so a subida real muda", () => {
    const instalada = registrarInstalacao(base, "aaaaaaaaaaaa", "2026-10-07T20:00:00Z");
    expect([instalada.atual, instalada.anterior, instalada.emExecucao]).toEqual(["aaaaaaaaaaaa", "06b59d0d9b3d", "1cae30d3f108"]);
    const subiu = registrarSubida(instalada, "aaaaaaaaaaaa", 123, "2026-10-07T20:05:00Z");
    expect([subiu.atual, subiu.anterior, subiu.emExecucao]).toEqual(["aaaaaaaaaaaa", "1cae30d3f108", "aaaaaaaaaaaa"]);
  });

  it("release instalada que nunca subiu nao vira anterior de ninguem", () => {
    const nunca = registrarInstalacao(base, "bbbbbbbbbbbb", "t1");
    const outra = registrarInstalacao(nunca, "cccccccccccc", "t2");
    const subiu = registrarSubida(outra, "cccccccccccc", 9, "t3");
    expect(subiu.anterior).toBe("1cae30d3f108");
  });

  it("reinicio da mesma release nao mexe na anterior", () => {
    const r = registrarSubida(base, "1cae30d3f108", 7, "t");
    expect([r.anterior, r.emExecucao]).toEqual(["06b59d0d9b3d", "1cae30d3f108"]);
    expect(r.historico.at(-1)).toEqual({ sha12: "1cae30d3f108", subiuEm: "t", pid: 7 });
  });
});
