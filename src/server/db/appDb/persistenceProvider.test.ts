import { describe, expect, it } from "vitest";
import {
  assertPersistenceConfig,
  resolvePersistenceProviderKind,
  type PersistenceEnv
} from "./persistenceProvider";

const baseEnv = (overrides: Partial<PersistenceEnv> = {}): PersistenceEnv => ({
  APP_PERSISTENCE_PROVIDER: "sqljs",
  APP_DB_HOST: "",
  APP_DB_INSTANCE: "",
  APP_DB_DATABASE: "mvp_certidoes_lab",
  APP_DB_USER: "",
  SQLSERVER_HOST: "sqlrepl.tcm",
  SQLSERVER_DATABASE: "etcm",
  SQLSERVER_USER: "leitura",
  ...overrides
});

describe("resolvePersistenceProviderKind", () => {
  it("default seguro é sqljs; só 'sqlserver' troca", () => {
    expect(resolvePersistenceProviderKind("")).toBe("sqljs");
    expect(resolvePersistenceProviderKind("sqljs")).toBe("sqljs");
    expect(resolvePersistenceProviderKind("qualquer")).toBe("sqljs");
    expect(resolvePersistenceProviderKind("sqlserver")).toBe("sqlserver");
    expect(resolvePersistenceProviderKind("SQLSERVER")).toBe("sqlserver");
  });
});

describe("assertPersistenceConfig", () => {
  it("sqljs => kind sqljs + aviso de escritor único (não lança)", () => {
    const r = assertPersistenceConfig(baseEnv());
    expect(r.kind).toBe("sqljs");
    expect(r.warnings.some((w) => /simultaneamente|P0-2/i.test(w))).toBe(true);
  });

  it("sqljs com lock LIGADO => aviso informa que o P0-2 está mitigado", () => {
    const r = assertPersistenceConfig(baseEnv({ APP_SQLITE_WRITE_LOCK: true }));
    expect(r.warnings.some((w) => /mitigado/i.test(w))).toBe(true);
  });

  it("sqljs com lock DESLIGADO => aviso alerta sobrescrita silenciosa", () => {
    const r = assertPersistenceConfig(baseEnv({ APP_SQLITE_WRITE_LOCK: false }));
    expect(r.warnings.some((w) => /SOBRESCREVEM SILENCIOSAMENTE/i.test(w))).toBe(true);
  });

  it("sqlserver bem configurado e isolado => ok", () => {
    const r = assertPersistenceConfig(
      baseEnv({
        APP_PERSISTENCE_PROVIDER: "sqlserver",
        APP_DB_HOST: "localhost",
        APP_DB_INSTANCE: "MVPCERTIDOES",
        APP_DB_DATABASE: "mvp_certidoes_lab",
        APP_DB_USER: "mvp_app"
      })
    );
    expect(r.kind).toBe("sqlserver");
  });

  it("sqlserver sem host/database => lança (config incompleta)", () => {
    expect(() =>
      assertPersistenceConfig(baseEnv({ APP_PERSISTENCE_PROVIDER: "sqlserver", APP_DB_HOST: "" }))
    ).toThrow(/APP_DB_HOST|APP_DB_DATABASE/);
  });

  it("sqlserver com APP_DB_DATABASE=etcm => bloqueia", () => {
    expect(() =>
      assertPersistenceConfig(
        baseEnv({ APP_PERSISTENCE_PROVIDER: "sqlserver", APP_DB_HOST: "sqlrepl.tcm", APP_DB_DATABASE: "etcm" })
      )
    ).toThrow();
  });

  it("sqlserver colidindo com etcm (mesmo host+db) => bloqueia", () => {
    expect(() =>
      assertPersistenceConfig(
        baseEnv({
          APP_PERSISTENCE_PROVIDER: "sqlserver",
          APP_DB_HOST: "sqlrepl.tcm",
          APP_DB_INSTANCE: "",
          APP_DB_DATABASE: "etcm"
        })
      )
    ).toThrow();
  });

  it("sqlserver com APP_DB_USER == SQLSERVER_USER => aviso de credencial separada", () => {
    const r = assertPersistenceConfig(
      baseEnv({
        APP_PERSISTENCE_PROVIDER: "sqlserver",
        APP_DB_HOST: "localhost",
        APP_DB_DATABASE: "mvp_certidoes_lab",
        APP_DB_USER: "leitura"
      })
    );
    expect(r.warnings.some((w) => /SEPARADAS|credenciais/i.test(w))).toBe(true);
  });
});
