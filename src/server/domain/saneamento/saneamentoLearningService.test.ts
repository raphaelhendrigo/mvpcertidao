import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.ENABLE_MOCK_DATA = "true";
process.env.SQLITE_PATH = path.join(os.tmpdir(), `saneamento-learning-test-${process.pid}-${Date.now()}.sqlite`);

const arquivosGerados: string[] = [];
let runId = "";
let cnpjHashCandidato = "";

let learning: typeof import("./saneamentoLearningService");

beforeAll(async () => {
  const { migrateLocalDb } = await import("../../db/migrations");
  const { getLocalDb } = await import("../../db/sqlite");
  const { env } = await import("../../config/env");
  await migrateLocalDb(await getLocalDb(env.SQLITE_PATH));
  const { executarSaneamento } = await import("./saneamentoService");
  const { hashCnpj } = await import("../cnpj");
  const resultado = await executarSaneamento({ maxRows: 10, notas: "teste learning" });
  runId = resultado.run.id;
  cnpjHashCandidato = hashCnpj("99970012000106", env.AUDIT_HASH_SALT);
  learning = await import("./saneamentoLearningService");
});

afterAll(() => {
  for (const arquivo of arquivosGerados) {
    try {
      fs.unlinkSync(arquivo);
    } catch {
      /* ok */
    }
  }
});

describe("saneamentoLearningService — aprendizado local", () => {
  it("registra feedback de validacao humana e calcula falso positivo/negativo por classe", async () => {
    await learning.registrarFeedbackValidacao({
      runId,
      cnpjHash: cnpjHashCandidato,
      classeSistema: "CANDIDATO_AUTOMACAO_CERTIDAO_1",
      classeValidada: "CANDIDATO_AUTOMACAO_CERTIDAO_1",
      falsoPositivo: false,
      falsoNegativo: false,
      usuario: "ramon.teste"
    });
    await learning.registrarFeedbackValidacao({
      runId,
      cnpjHash: "hash-caso-2",
      classeSistema: "CANDIDATO_AUTOMACAO_CERTIDAO_1",
      classeValidada: "CONSTA_PROCESSO",
      falsoPositivo: false,
      falsoNegativo: true,
      observacao: "processo achado por nome no eTCM",
      usuario: "marcelo.teste"
    });
    await learning.registrarFeedbackValidacao({
      runId,
      cnpjHash: "hash-caso-3",
      classeSistema: "REVISAO_MANUAL_OBRIGATORIA",
      classeValidada: "CANDIDATO_AUTOMACAO_CERTIDAO_2",
      falsoPositivo: true,
      falsoNegativo: false,
      usuario: "ramon.teste"
    });

    const fns = await learning.calcularFalsosNegativos(runId);
    const fnCandidato = fns.find((item) => item.classe === "CANDIDATO_AUTOMACAO_CERTIDAO_1");
    expect(fnCandidato?.total).toBe(2);
    expect(fnCandidato?.marcados).toBe(1);
    expect(fnCandidato?.taxa).toBeCloseTo(0.5);

    const fps = await learning.calcularFalsosPositivos(runId);
    const fpRevisao = fps.find((item) => item.classe === "REVISAO_MANUAL_OBRIGATORIA");
    expect(fpRevisao?.marcados).toBe(1);
  });

  it("rejeita feedback sem identificacao minima", async () => {
    await expect(
      learning.registrarFeedbackValidacao({
        runId: "",
        cnpjHash: "x",
        classeSistema: "A",
        classeValidada: "B",
        falsoPositivo: false,
        falsoNegativo: false,
        usuario: "alguem"
      })
    ).rejects.toThrow(/obrigatorios/);
  });

  it("sugere regras a partir do feedback (FN vira urgencia; sem sugestao automatica)", async () => {
    const sugestoes = await learning.sugerirRegrasRevisaoManual(runId);
    expect(sugestoes.some((s) => s.includes("URGENTE") && s.includes("CANDIDATO_AUTOMACAO_CERTIDAO_1"))).toBe(true);
    // sugestoes sao texto para revisao humana, nunca aplicacao automatica
    expect(sugestoes.every((s) => typeof s === "string")).toBe(true);
  });

  it("sugere termos de julgamento candidatos apenas a partir de dominio (sem dado pessoal)", async () => {
    const termos = await learning.sugerirNovosTermosJulgamento(runId);
    for (const termo of termos) {
      expect(termo.termo).not.toMatch(/\d{11,}/);
    }
  });

  it("gera relatorio de aprendizado local sem dado sensivel", async () => {
    const resultado = await learning.gerarRelatorioAprendizado(runId);
    arquivosGerados.push(resultado.arquivo);
    const conteudo = fs.readFileSync(resultado.arquivo, "utf8");
    expect(conteudo).toContain("Relatorio de aprendizado");
    expect(conteudo).toContain("revisao humana");
    expect(conteudo).not.toMatch(/\b\d{14}\b/);
  });
});
