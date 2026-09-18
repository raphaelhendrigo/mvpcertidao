import { describe, expect, it } from "vitest";
import { redactSensitiveDocuments, sanitizeForLog, summarizeMetaForConsole } from "./logger";

describe("logger sanitization", () => {
  it("mascara CNPJ completo em mensagens e metadados", () => {
    const sanitized = sanitizeForLog({
      message: "consulta 12.345.678/0001-95 e 12345678000195",
      email: "usuario@example.com"
    });

    expect(sanitized).not.toContain("12.345.678/0001-95");
    expect(sanitized).not.toContain("12345678000195");
    expect(sanitized).not.toContain("usuario@example.com");
    expect(sanitized).toContain("[cnpj]");
    expect(sanitized).toContain("[email]");
  });

  it("remove CPF formatado e com 11 digitos de mensagens e metadados", () => {
    const sanitized = sanitizeForLog({ cpf: "123.456.789-09", cpfDigits: "12345678909" });
    expect(sanitized).not.toContain("123.456.789-09");
    expect(sanitized).not.toContain("12345678909");
    expect(sanitized.match(/\[cpf\]/g)).toHaveLength(2);
  });

  it("redige documentos em previews de nomes legados", () => {
    expect(redactSensitiveDocuments("Empresa 12.345.678/0001-95 / 12345678909")).toBe(
      "Empresa [cnpj] / [cpf]"
    );
  });
});

describe("sanitizeForLog preserva a causa do erro", () => {
  it("nao perde name/message de um Error (JSON.stringify sozinho devolveria {})", () => {
    expect(JSON.stringify(new Error("caiu"))).toBe("{}"); // o comportamento que motivou a correcao

    const saida = sanitizeForLog(new Error("banco local ja esta em uso"));
    expect(saida).toContain("banco local ja esta em uso");
    expect(saida).toContain("Error");
  });

  it("mantem as propriedades proprias (statusCode/code de AppError) junto da frase", () => {
    const erro = Object.assign(new Error("lock retido por outro processo"), {
      statusCode: 409,
      code: "APP_SQLITE_WRITE_LOCK_HELD"
    });
    const saida = sanitizeForLog(erro);
    expect(saida).toContain("lock retido por outro processo");
    expect(saida).toContain("APP_SQLITE_WRITE_LOCK_HELD");
    expect(saida).toContain("409");
  });

  it("desenrola `cause` — e onde o driver do banco deixa o erro original", () => {
    const saida = sanitizeForLog(new Error("falha ao conectar", { cause: new Error("ECONNREFUSED") }));
    expect(saida).toContain("falha ao conectar");
    expect(saida).toContain("ECONNREFUSED");
  });

  it("nao trava em cadeia de causas CIRCULAR", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    (a as { cause?: unknown }).cause = b;
    expect(() => sanitizeForLog(a)).not.toThrow();
  });

  it("continua redigindo documento sensivel vindo dentro do erro", () => {
    const saida = sanitizeForLog(new Error("consulta 12.345.678/0001-95 falhou"));
    expect(saida).not.toContain("12.345.678/0001-95");
    expect(saida).toContain("[cnpj]");
  });
});

describe("resumo do metadado para o console", () => {
  it("devolve frase, codigo e status — o que o operador precisa no terminal", () => {
    const erro = Object.assign(new Error("porta ja em uso"), { statusCode: 500, code: "EADDRINUSE" });
    const resumo = summarizeMetaForConsole(erro);
    expect(resumo).toContain("porta ja em uso");
    expect(resumo).toContain("code=EADDRINUSE");
    expect(resumo).toContain("status=500");
    expect(resumo).not.toContain("at "); // sem stack no console
  });

  it("acrescenta a causa quando ela existe", () => {
    const resumo = summarizeMetaForConsole(new Error("falha ao subir", { cause: new Error("ECONNREFUSED") }));
    expect(resumo).toContain("causa: ECONNREFUSED");
  });

  it("metadado comum (sem message) volta inteiro, nao vazio", () => {
    expect(summarizeMetaForConsole({ porta: 8099, provider: "sqljs" })).toContain("8099");
  });

  it("meta ausente nao vira texto", () => {
    expect(summarizeMetaForConsole(undefined)).toBe("");
  });
});
