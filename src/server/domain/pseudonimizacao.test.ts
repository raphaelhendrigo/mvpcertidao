import { describe, expect, it } from "vitest";
import {
  LEGACY_KEY_ID,
  correspondeAoHash,
  formatHash,
  hmacHash,
  legacyHash,
  parseHash,
  precisaReprocessar,
  pseudonimizar
} from "./pseudonimizacao";
import { hashCnpj } from "./cnpj";

// CNPJ SINTETICO com DV valido (nao pertence a nenhuma empresa real).
const CNPJ = "11222333000181";
const CHAVE = "chave-de-teste-nao-usar-em-producao";

describe("parseHash", () => {
  it("reconhece o formato versionado", () => {
    const h = formatHash("2", "a".repeat(64));
    expect(parseHash(h)).toEqual({ keyId: "2", digest: "a".repeat(64), legado: false });
  });

  it("reconhece o formato LEGADO (64 hex sem prefixo) como era 1", () => {
    const legado = legacyHash(CNPJ, "sal");
    expect(parseHash(legado)).toMatchObject({ keyId: LEGACY_KEY_ID, legado: true });
  });

  it("recusa lixo", () => {
    expect(parseHash("")).toBeNull();
    expect(parseHash("nao-e-hash")).toBeNull();
    expect(parseHash("v2:xyz")).toBeNull();
  });
});

describe("pseudonimizar (HMAC com era)", () => {
  it("embute a era no valor persistido", () => {
    expect(pseudonimizar(CNPJ, { keyId: "2", chave: CHAVE })).toMatch(/^v2:[0-9a-f]{64}$/);
  });

  it("e deterministico para a mesma entrada e chave", () => {
    const a = pseudonimizar(CNPJ, { keyId: "2", chave: CHAVE });
    const b = pseudonimizar(CNPJ, { keyId: "2", chave: CHAVE });
    expect(a).toBe(b);
  });

  it("muda completamente quando a CHAVE muda (rotacao real)", () => {
    const a = pseudonimizar(CNPJ, { keyId: "2", chave: CHAVE });
    const b = pseudonimizar(CNPJ, { keyId: "3", chave: "outra-chave-completamente-diferente" });
    expect(a).not.toBe(b);
  });

  it("NAO e igual ao esquema legado (a construcao mudou de hash para HMAC)", () => {
    expect(hmacHash(CNPJ, CHAVE)).not.toBe(legacyHash(CNPJ, CHAVE));
  });
});

describe("correspondeAoHash (convivencia entre eras)", () => {
  const chave = { keyId: "2", chave: CHAVE };
  const salLegado = "sal-antigo";

  it("casa com hash LEGADO usando o sal antigo", () => {
    const antigo = legacyHash(CNPJ, salLegado);
    expect(correspondeAoHash(CNPJ, antigo, chave, salLegado)).toBe(true);
  });

  it("casa com hash da era corrente", () => {
    const novo = pseudonimizar(CNPJ, chave);
    expect(correspondeAoHash(CNPJ, novo, chave, salLegado)).toBe(true);
  });

  it("NAO casa com hash de era diferente da corrente", () => {
    const outraEra = pseudonimizar(CNPJ, { keyId: "9", chave: CHAVE });
    expect(correspondeAoHash(CNPJ, outraEra, chave, salLegado)).toBe(false);
  });

  it("NAO casa com CNPJ diferente", () => {
    const novo = pseudonimizar(CNPJ, chave);
    expect(correspondeAoHash("11444777000161", novo, chave, salLegado)).toBe(false);
  });

  it("nao explode com hash invalido", () => {
    expect(correspondeAoHash(CNPJ, "lixo", chave, salLegado)).toBe(false);
  });
});

describe("precisaReprocessar", () => {
  it("marca hashes legados como candidatos a reprocessamento", () => {
    expect(precisaReprocessar(legacyHash(CNPJ, "sal"))).toBe(true);
  });

  it("nao marca hashes da nova era", () => {
    expect(precisaReprocessar(pseudonimizar(CNPJ, { keyId: "2", chave: CHAVE }))).toBe(false);
  });
});

describe("hashCnpj — compatibilidade deliberada", () => {
  it("com HASH_KEY_ID=1 (padrao) produz EXATAMENTE o hash legado: base existente intacta", () => {
    expect(hashCnpj(CNPJ, "sal")).toBe(legacyHash(CNPJ, "sal"));
    expect(hashCnpj(CNPJ, "sal")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("com outra era, passa a produzir HMAC versionado", () => {
    const novo = hashCnpj(CNPJ, CHAVE, "2");
    expect(novo).toMatch(/^v2:[0-9a-f]{64}$/);
    expect(novo).not.toBe(legacyHash(CNPJ, CHAVE));
  });

  it("normaliza antes de pseudonimizar: mascara e caixa nao mudam o pseudonimo", () => {
    expect(hashCnpj("11.222.333/0001-81", "sal")).toBe(hashCnpj("11222333000181", "sal"));
    expect(hashCnpj("11.222.333/0001-81", CHAVE, "2")).toBe(hashCnpj("11222333000181", CHAVE, "2"));
  });
});
