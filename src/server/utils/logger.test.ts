import { describe, expect, it } from "vitest";
import { redactSensitiveDocuments, sanitizeForLog } from "./logger";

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
