/**
 * EXPOSICAO DE ERRO (Fase 6).
 *
 * Dois defeitos reais corrigidos:
 *   1. `expose` era `true` por PADRAO, entao um AppError 500 devolvia a propria
 *      mensagem ao cliente. As mensagens desta base incluem host, instancia,
 *      database e login (guardas de runtime e de migration);
 *   2. havia a regra "se a mensagem contiver 'login', exponha". O SQL Server
 *      responde "Login failed for user 'X'" — a regra vazava o NOME DA CONTA.
 */

import { describe, expect, it } from "vitest";
import { AppError, MENSAGEM_INTERNA_PADRAO, novoCorrelationId, sanitizeErrorMessage } from "./errors";

describe("AppError.expose", () => {
  it("4xx expoe por padrao (mensagem util ao consulente)", () => {
    for (const status of [400, 401, 403, 404, 409, 429]) {
      expect(new AppError("mensagem publica", status).expose).toBe(true);
    }
  });

  it("5xx NAO expoe por padrao", () => {
    for (const status of [500, 502, 503]) {
      expect(new AppError("detalhe interno", status).expose).toBe(false);
    }
  });

  it("permite expor 5xx apenas de forma EXPLICITA", () => {
    expect(new AppError("servico indisponivel", 503, "X", true).expose).toBe(true);
  });

  it("permite ocultar 4xx explicitamente", () => {
    expect(new AppError("detalhe", 400, "X", false).expose).toBe(false);
  });
});

describe("sanitizeErrorMessage", () => {
  it("NAO revela host, instancia, banco, login nem driver em erro 500", () => {
    const interno = new AppError(
      "Conexao ao banco do MVP RECUSADA (modo runtime): Banco 'mvp_certidoes_lab' difere do esperado | " +
        "Instancia 'MVPCERTIDOES' | login TCM\\20386 | ODBC Driver 18 for SQL Server em localhost,14333",
      500,
      "APP_DB_RUNTIME_ENVIRONMENT_REJECTED"
    );
    const publico = sanitizeErrorMessage(interno);

    expect(publico).toBe(MENSAGEM_INTERNA_PADRAO);
    for (const segredo of [
      "mvp_certidoes_lab",
      "MVPCERTIDOES",
      "TCM\\20386",
      "ODBC Driver",
      "localhost",
      "14333"
    ]) {
      expect(publico).not.toContain(segredo);
    }
  });

  it("NAO expoe mais erro so por conter a palavra 'login' (vazava o nome da conta)", () => {
    const erroDoDriver = new Error("Login failed for user 'TCM\\20386'.");
    const publico = sanitizeErrorMessage(erroDoDriver);
    expect(publico).toBe(MENSAGEM_INTERNA_PADRAO);
    expect(publico).not.toContain("TCM");
  });

  it("erro de MIGRATION nao revela o SQL", () => {
    const erro = new AppError(
      "Migration 0003 falhou em: CREATE TABLE dq.saneamento_x (cnpj_hash NVARCHAR(128))",
      500,
      "APP_DB_MIGRATION_FAILED"
    );
    const publico = sanitizeErrorMessage(erro);
    expect(publico).toBe(MENSAGEM_INTERNA_PADRAO);
    expect(publico).not.toMatch(/CREATE TABLE|NVARCHAR|saneamento_x/i);
  });

  it("erro desconhecido (nao AppError) cai na mensagem interna", () => {
    expect(sanitizeErrorMessage(new Error("stack trace interno"))).toBe(MENSAGEM_INTERNA_PADRAO);
    expect(sanitizeErrorMessage("string solta")).toBe(MENSAGEM_INTERNA_PADRAO);
    expect(sanitizeErrorMessage(null)).toBe(MENSAGEM_INTERNA_PADRAO);
  });

  it("401 PRESERVA a mensagem publica", () => {
    const erro = new AppError("Credenciais invalidas.", 401, "AUTH_INVALID");
    expect(sanitizeErrorMessage(erro)).toBe("Credenciais invalidas.");
  });

  it("REDIGE documento que o usuario tenha digitado numa mensagem 4xx", () => {
    const erro = new AppError("CNPJ ab.cde.f12/3456-78 invalido.", 400, "CNPJ_INVALIDO");
    const publico = sanitizeErrorMessage(erro);
    expect(publico).toBe("CNPJ [cnpj] invalido.");
    expect(publico).not.toMatch(/f12/i);
  });
});

describe("correlationId", () => {
  it("gera identificadores unicos no formato UUID", () => {
    const a = novoCorrelationId();
    const b = novoCorrelationId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });
});
