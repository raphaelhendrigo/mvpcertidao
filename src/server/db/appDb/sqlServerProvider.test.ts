import { describe, expect, it } from "vitest";
import {
  MAX_TENTATIVAS,
  PARAM_PREFIX,
  assertNoSelectStar,
  buildServerName,
  isTransientSqlError,
  toNamedParameters
} from "./sqlServerProvider";

describe("toNamedParameters (consultas SEMPRE parametrizadas)", () => {
  it("converte placeholders posicionais em parametros nomeados", () => {
    const r = toNamedParameters("SELECT id FROM app.users WHERE username = ? AND role = ?");
    expect(r.text).toBe("SELECT id FROM app.users WHERE username = @mvpP0 AND role = @mvpP1");
    expect(r.total).toBe(2);
  });

  it("NAO troca '?' dentro de literais de texto", () => {
    const r = toNamedParameters("SELECT id FROM app.feedback WHERE observation = 'tudo bem?' AND type = ?");
    expect(r.text).toBe("SELECT id FROM app.feedback WHERE observation = 'tudo bem?' AND type = @mvpP0");
    expect(r.total).toBe(1);
  });

  it("NAO usa o prefixo @p, que colide com os parametros internos do msnodesqlv8", () => {
    // Regressao: '@p1' gerado por nos colidia com o '@p1' declarado pelo driver
    // e o SQL Server recusava o lote ("O nome da variavel '@p1' ja foi declarado").
    expect(PARAM_PREFIX).not.toBe("p");
    expect(toNamedParameters("SELECT id FROM app.x WHERE a = ?").text).not.toMatch(/@p\d/);
  });

  it("respeita aspas escapadas dentro do literal", () => {
    const r = toNamedParameters("SELECT id FROM app.x WHERE a = 'no''que? sim' AND b = ?");
    expect(r.total).toBe(1);
    expect(r.text).toContain("'no''que? sim'");
  });

  it("NAO troca '?' dentro de comentarios de linha e de bloco", () => {
    const r = toNamedParameters("SELECT id FROM app.x -- duvida?\n/* outra? */ WHERE a = ?");
    expect(r.total).toBe(1);
    expect(r.text).toContain("-- duvida?");
    expect(r.text).toContain("/* outra? */");
  });

  it("preserva identificadores entre colchetes", () => {
    const r = toNamedParameters("SELECT [id] FROM [curated].[saneamento_pj_alias] WHERE cnpj_hash = ?");
    expect(r.text).toContain("[curated].[saneamento_pj_alias]");
    expect(r.total).toBe(1);
  });
});

describe("assertNoSelectStar", () => {
  it("recusa SELECT *", () => {
    expect(() => assertNoSelectStar("SELECT * FROM app.users")).toThrowError(/SELECT \*/);
  });

  it("recusa SELECT TOP n * e SELECT DISTINCT *", () => {
    expect(() => assertNoSelectStar("SELECT TOP 10 * FROM app.users")).toThrowError(/SELECT \*/);
    expect(() => assertNoSelectStar("SELECT DISTINCT * FROM app.users")).toThrowError(/SELECT \*/);
  });

  it("aceita colunas explicitas e COUNT(*)", () => {
    expect(() => assertNoSelectStar("SELECT id, username FROM app.users")).not.toThrow();
    expect(() => assertNoSelectStar("SELECT COUNT(*) AS total FROM app.users")).not.toThrow();
  });
});

describe("isTransientSqlError (deadlock/timeout tem retry)", () => {
  it("reconhece deadlock (1205) e lock timeout (1222)", () => {
    expect(isTransientSqlError({ number: 1205 })).toBe(true);
    expect(isTransientSqlError({ number: 1222 })).toBe(true);
  });

  it("reconhece codigos de transporte/timeout", () => {
    expect(isTransientSqlError({ code: "ETIMEOUT" })).toBe(true);
    expect(isTransientSqlError({ code: "ECONNCLOSED" })).toBe(true);
  });

  it("desce ate o erro original aninhado", () => {
    expect(isTransientSqlError({ code: "EREQUEST", originalError: { number: 1205 } })).toBe(true);
  });

  it("NAO considera transitorio um erro de sintaxe ou de permissao", () => {
    expect(isTransientSqlError({ number: 102 })).toBe(false);
    expect(isTransientSqlError({ number: 229 })).toBe(false);
    expect(isTransientSqlError(new Error("qualquer"))).toBe(false);
    expect(isTransientSqlError(null)).toBe(false);
  });

  it("faz no maximo 3 tentativas", () => {
    expect(MAX_TENTATIVAS).toBe(3);
  });
});

describe("buildServerName", () => {
  it("monta host\\instancia quando ha instancia nomeada", () => {
    expect(buildServerName("WKS-RAMON", "MVPCERTIDOES")).toBe("WKS-RAMON\\MVPCERTIDOES");
  });

  it("usa apenas o host quando nao ha instancia", () => {
    expect(buildServerName("localhost", "")).toBe("localhost");
  });
});
