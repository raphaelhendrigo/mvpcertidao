import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.ENABLE_MOCK_DATA = "true";
process.env.SQLITE_PATH = path.join(os.tmpdir(), `saneamento-export-test-${process.pid}-${Date.now()}.sqlite`);

const arquivosGerados: string[] = [];

let exportarSaneamento: (typeof import("./saneamentoExportService"))["exportarSaneamento"];
let contemDadoSensivel: (typeof import("./saneamentoExportService"))["contemDadoSensivel"];
let gerarRelatorioExecutivo: (typeof import("./saneamentoReportService"))["gerarRelatorioExecutivo"];
let runId = "";

beforeAll(async () => {
  const { migrateLocalDb } = await import("../../db/migrations");
  const { getLocalDb } = await import("../../db/sqlite");
  const { env } = await import("../../config/env");
  await migrateLocalDb(await getLocalDb(env.SQLITE_PATH));
  const { executarSaneamento } = await import("./saneamentoService");
  const resultado = await executarSaneamento({ maxRows: 10, notas: "teste export" });
  runId = resultado.run.id;
  ({ exportarSaneamento, contemDadoSensivel } = await import("./saneamentoExportService"));
  ({ gerarRelatorioExecutivo } = await import("./saneamentoReportService"));
});

afterAll(() => {
  for (const arquivo of arquivosGerados) {
    try {
      fs.unlinkSync(arquivo);
    } catch {
      /* arquivo ja removido */
    }
  }
});

describe("saneamentoExportService — cenario 16 (export sem CNPJ completo)", () => {
  it("gera CSV e JSON mascarados sem nenhum CNPJ/CPF em claro", async () => {
    const resultado = await exportarSaneamento(runId);
    expect(resultado.runId).toBe(runId);
    expect(resultado.arquivos).toHaveLength(2);

    for (const item of resultado.arquivos) {
      arquivosGerados.push(item.arquivo);
      const conteudo = fs.readFileSync(item.arquivo, "utf8");
      expect(conteudo.length).toBeGreaterThan(0);
      // nenhum CNPJ completo (14 digitos) nem CPF em claro
      expect(conteudo).not.toMatch(/\b\d{14}\b/);
      expect(conteudo).not.toMatch(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/);
      expect(conteudo).not.toMatch(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/);
      // mascaras presentes
      expect(conteudo).toContain("****");
    }
  });

  it("detector de dado sensivel reconhece CNPJ/CPF em claro e aceita mascaras", () => {
    expect(contemDadoSensivel("cnpj 11444777000161")).toBe(true);
    expect(contemDadoSensivel("11.444.777/0001-61")).toBe(true);
    expect(contemDadoSensivel("123.456.789-09")).toBe(true);
    expect(contemDadoSensivel("11.***.***/****-61 SEM-CNPJ TC/****32/2024")).toBe(false);
  });
});

describe("saneamentoReportService — cenario 17 (relatorio sem dado sensivel)", () => {
  it("gera relatorio executivo Markdown mascarado com aviso de validacao", async () => {
    const resultado = await gerarRelatorioExecutivo(runId);
    arquivosGerados.push(resultado.arquivo);
    const conteudo = fs.readFileSync(resultado.arquivo, "utf8");
    expect(conteudo).toContain("Relatorio executivo de saneamento");
    expect(conteudo).toContain("NAO usar como certidao oficial");
    expect(conteudo).toContain("Nenhuma escrita ocorreu na base etcm");
    expect(conteudo).not.toMatch(/\b\d{14}\b/);
    expect(conteudo).not.toMatch(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/);
  });
});
