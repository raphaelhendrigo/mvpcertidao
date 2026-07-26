import { describe, expect, it } from "vitest";
import {
  LIMITE_LOGIN,
  LIMITE_PUBLICO,
  buildCspDirectives,
  cspToString,
  rateLimitKey,
  validarOrigem
} from "./webSecurity";
import { redactSensitiveDocuments, sanitizeForLog } from "../utils/logger";

describe("CSP", () => {
  const csp = cspToString(buildCspDirectives());

  it("nao permite unsafe-eval em lugar nenhum", () => {
    expect(csp).not.toContain("unsafe-eval");
  });

  it("nao permite script inline (vetor classico de XSS)", () => {
    expect(buildCspDirectives()["script-src"]).toEqual(["'self'"]);
  });

  it("fecha object-src e frame-ancestors (clickjacking e plugins)", () => {
    expect(buildCspDirectives()["object-src"]).toEqual(["'none'"]);
    expect(buildCspDirectives()["frame-ancestors"]).toEqual(["'none'"]);
  });

  it("restringe default-src, form-action e base-uri a self", () => {
    for (const d of ["default-src", "form-action", "base-uri"]) {
      expect(buildCspDirectives()[d]).toEqual(["'self'"]);
    }
  });

  it("permite unsafe-inline APENAS para estilo (limitacao consciente do React)", () => {
    const dir = buildCspDirectives();
    const comInline = Object.entries(dir).filter(([, v]) => v.includes("'unsafe-inline'")).map(([k]) => k);
    expect(comInline).toEqual(["style-src"]);
  });
});

describe("rateLimitKey", () => {
  it("usa o usuario quando ha sessao (limite por identidade)", () => {
    expect(rateLimitKey(42, "10.0.0.1")).toBe("user:42");
  });

  it("cai no IP quando anonimo", () => {
    expect(rateLimitKey(undefined, "10.0.0.1")).toBe("anon:10.0.0.1");
  });

  it("nao confunde usuarios diferentes no mesmo IP", () => {
    expect(rateLimitKey(1, "10.0.0.1")).not.toBe(rateLimitKey(2, "10.0.0.1"));
  });

  it("nao mistura um usuario logado com o balde anonimo", () => {
    expect(rateLimitKey(1, "10.0.0.1")).not.toBe(rateLimitKey(undefined, "10.0.0.1"));
  });
});

describe("limites por natureza da rota", () => {
  it("login e a rota mais restrita (forca bruta)", () => {
    expect(LIMITE_LOGIN.max).toBeLessThanOrEqual(10);
  });

  it("consulta publica anonima e mais restrita que o limite global padrao (120)", () => {
    expect(LIMITE_PUBLICO.max).toBeLessThan(120);
  });
});

describe("validarOrigem (CSRF)", () => {
  const permitidas = ["http://10.20.1.214:8081", "http://localhost:8081"];

  it("ignora metodos nao mutaveis", () => {
    expect(validarOrigem({ method: "GET", temCookieSessao: true }, permitidas).permitido).toBe(true);
  });

  it("ignora requisicao sem cookie de sessao (nao ha o que sequestrar)", () => {
    expect(validarOrigem({ method: "POST", temCookieSessao: false }, permitidas).permitido).toBe(true);
  });

  it("aceita Origin na allowlist", () => {
    const r = validarOrigem(
      { method: "POST", temCookieSessao: true, origin: "http://localhost:8081" },
      permitidas
    );
    expect(r.permitido).toBe(true);
  });

  it("RECUSA Origin de terceiro (ataque CSRF classico)", () => {
    const r = validarOrigem(
      { method: "POST", temCookieSessao: true, origin: "http://site-malicioso.example" },
      permitidas
    );
    expect(r.permitido).toBe(false);
  });

  it("RECUSA requisicao mutavel autenticada SEM Origin nem Referer", () => {
    // Formulario forjado sem cabecalhos: SameSite sozinho nao cobre todos os
    // clientes, entao o servidor recusa.
    const r = validarOrigem({ method: "POST", temCookieSessao: true }, permitidas);
    expect(r.permitido).toBe(false);
  });

  it("usa Referer quando Origin esta ausente", () => {
    expect(
      validarOrigem(
        { method: "POST", temCookieSessao: true, referer: "http://localhost:8081/consulta" },
        permitidas
      ).permitido
    ).toBe(true);
    expect(
      validarOrigem(
        { method: "POST", temCookieSessao: true, referer: "http://outro.example/x" },
        permitidas
      ).permitido
    ).toBe(false);
  });

  it("tolera barra final na allowlist e no cabecalho", () => {
    expect(
      validarOrigem({ method: "POST", temCookieSessao: true, origin: "http://localhost:8081/" }, permitidas)
        .permitido
    ).toBe(true);
  });

  it("cobre PUT, PATCH e DELETE, nao so POST", () => {
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      expect(
        validarOrigem({ method, temCookieSessao: true, origin: "http://mau.example" }, permitidas).permitido
      ).toBe(false);
    }
  });
});

describe("redacao de CNPJ nos logs — numerico E alfanumerico", () => {
  // Asserção EXATA: `toContain("[cnpj]")` passaria mesmo se sobrasse parte do
  // identificador no texto. Aqui o resultado tem de ser exatamente "[cnpj]".
  const REDIGIDOS = [
    "11.222.333/0001-81", // numerico com mascara
    "11222333000181", // numerico sem mascara
    "AB.CDE.F12/3456-78", // alfanumerico MAIUSCULO com mascara
    "ABCDEF12345678", // alfanumerico MAIUSCULO sem mascara
    "ab.cde.f12/3456-78", // alfanumerico minusculo com mascara
    "abcdef12345678", // alfanumerico minusculo sem mascara
    "Ab.Cde.F12/3456-78" // caixa mista
  ];

  it.each(REDIGIDOS)("redige exatamente '%s' para [cnpj]", (entrada) => {
    expect(redactSensitiveDocuments(entrada)).toBe("[cnpj]");
  });

  it.each(REDIGIDOS)("nao deixa residuo de '%s' em texto livre", (entrada) => {
    const saida = redactSensitiveDocuments(`empresa ${entrada} consultada`);
    expect(saida).toBe("empresa [cnpj] consultada");
    expect(saida).not.toContain(entrada);
  });

  it("redige dentro de JSON", () => {
    const saida = sanitizeForLog({ cnpj: "ab.cde.f12/3456-78", nome: "X" });
    expect(saida).toContain("[cnpj]");
    expect(saida).not.toMatch(/f12\/3456/i);
  });

  it("redige dentro de Error", () => {
    const saida = sanitizeForLog(new Error("falha ao consultar abcdef12345678").message);
    expect(saida).toBe("falha ao consultar [cnpj]");
  });

  it("redige dentro de URL", () => {
    const saida = redactSensitiveDocuments("GET /api/x?cnpj=ab.cde.f12/3456-78&y=1");
    expect(saida).not.toMatch(/f12/i);
    expect(saida).toContain("[cnpj]");
  });

  it("redige CPF exatamente", () => {
    expect(redactSensitiveDocuments("123.456.789-09")).toBe("[cpf]");
  });

  it("NAO redige hash de 64 hex, numero de processo nem texto comum", () => {
    const hash = "a".repeat(64);
    expect(redactSensitiveDocuments(hash)).toBe(hash);
    expect(redactSensitiveDocuments("processo TC/000123/2025")).toBe("processo TC/000123/2025");
    expect(redactSensitiveDocuments("usuario admin")).toBe("usuario admin");
  });
});
