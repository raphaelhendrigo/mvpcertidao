import { describe, expect, it } from "vitest";
import {
  assertAppTargetIsolated,
  assertMigrationTarget,
  assertNotReadOnlyDatabase,
  assertWritableSchema,
  isReadOnlyInstitutionalDatabase,
  isWritableSchema,
  WRITABLE_SCHEMAS
} from "./etcmGuard";

describe("etcmGuard — database institucional read-only", () => {
  it("reconhece 'etcm' (case-insensitive) como base read-only", () => {
    expect(isReadOnlyInstitutionalDatabase("etcm")).toBe(true);
    expect(isReadOnlyInstitutionalDatabase("ETCM")).toBe(true);
    expect(isReadOnlyInstitutionalDatabase("  Etcm ")).toBe(true);
    expect(isReadOnlyInstitutionalDatabase("mvp_certidoes_lab")).toBe(false);
  });

  it("assertNotReadOnlyDatabase bloqueia etcm e vazio; aceita o banco do MVP", () => {
    expect(() => assertNotReadOnlyDatabase("etcm")).toThrow(/BLOQUEADA/i);
    expect(() => assertNotReadOnlyDatabase("")).toThrow(/vazio/i);
    expect(() => assertNotReadOnlyDatabase("mvp_certidoes_lab")).not.toThrow();
  });

  it("toda migration falha se o database alvo for etcm", () => {
    expect(() => assertMigrationTarget({ database: "etcm" })).toThrow(/BLOQUEADA/i);
    expect(() => assertMigrationTarget({ database: "mvp_certidoes_lab" })).not.toThrow();
  });
});

describe("etcmGuard — allowlist de schemas graváveis", () => {
  it("aceita apenas schemas da allowlist", () => {
    for (const s of WRITABLE_SCHEMAS) expect(isWritableSchema(s)).toBe(true);
    expect(isWritableSchema("dbo")).toBe(false);
    expect(isWritableSchema("sys")).toBe(false);
  });

  it("assertWritableSchema recusa fora da allowlist", () => {
    expect(() => assertWritableSchema("app")).not.toThrow();
    expect(() => assertWritableSchema("dbo")).toThrow(/allowlist/i);
  });
});

describe("etcmGuard — isolamento do alvo gravável vs etcm", () => {
  const etcm = { host: "sqlrepl.tcm", instance: "", database: "etcm", user: "leitura" };

  it("bloqueia quando o database da app é etcm", () => {
    expect(() =>
      assertAppTargetIsolated({ host: "localhost", instance: "MVPCERTIDOES", database: "etcm" }, etcm)
    ).toThrow(/BLOQUEADA|etcm/i);
  });

  it("bloqueia quando mesmo servidor E mesmo database do etcm", () => {
    expect(() =>
      assertAppTargetIsolated(
        { host: "sqlrepl.tcm", instance: "", database: "etcm" },
        etcm
      )
    ).toThrow();
  });

  it("aceita banco separado do MVP", () => {
    expect(() =>
      assertAppTargetIsolated(
        { host: "localhost", instance: "MVPCERTIDOES", database: "mvp_certidoes_lab", user: "mvp_app" },
        etcm
      )
    ).not.toThrow();
  });
});
