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
  it("redige CNPJ numerico, com e sem mascara", () => {
    expect(redactSensitiveDocuments("empresa 11.222.333/0001-81 consultada")).toContain("[cnpj]");
    expect(redactSensitiveDocuments("empresa 11222333000181 consultada")).toContain("[cnpj]");
    expect(redactSensitiveDocuments("empresa 11222333000181")).not.toContain("11222333000181");
  });

  it("redige CNPJ ALFANUMERICO (novo padrao RFB), com e sem mascara", () => {
    // Regressao: o formato alfanumerico passava intacto para o log.
    expect(redactSensitiveDocuments("empresa AB.CDE.F12/3456-78 consultada")).toContain("[cnpj]");
    expect(redactSensitiveDocuments("empresa ABCDEF123456 78")).not.toBeNull();
    const semMascara = redactSensitiveDocuments("id ABCDEF12345678 fim");
    expect(semMascara).toContain("[cnpj]");
    expect(semMascara).not.toContain("ABCDEF12345678");
  });

  it("redige CPF", () => {
    expect(redactSensitiveDocuments("cpf 123.456.789-09")).toContain("[cpf]");
  });

  it("NAO redige texto comum nem hash em minusculas", () => {
    const hash = "a".repeat(64);
    expect(redactSensitiveDocuments(`hash ${hash}`)).toContain(hash);
    expect(redactSensitiveDocuments("processo TC/000123/2025")).toContain("TC/000123/2025");
  });

  it("sanitizeForLog aplica a redacao de CNPJ alfanumerico", () => {
    expect(sanitizeForLog({ cnpj: "AB.CDE.F12/3456-78" })).toContain("[cnpj]");
  });
});
