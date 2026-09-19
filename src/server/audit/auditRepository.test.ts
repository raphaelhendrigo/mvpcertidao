/**
 * TRILHA DE AUDITORIA — convertida ao contrato assincrono.
 *
 * Nao havia teste proprio deste modulo, e ele grava em TODA requisicao.
 * O foco aqui e o que a conversao tornou explicito: o teto de linhas passou a
 * ser validado (`topSeguro`) em vez de embutido como `LIMIT ?`, e um teto que
 * aceite valor de cliente e negacao de servico barata.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LocalSqlite } from "../db/sqlite";
import { createSqlJsProvider } from "../db/appDb/sqljsProvider";
import {
  __resetPersistenceProviderForTests,
  __setPersistenceProviderForTests
} from "../db/appDb/providerResolver";
import { limitarLinhas, topSeguro } from "../db/appDb/persistenceProvider";
import {
  LIMITE_MAXIMO_AUDITORIA,
  insertAuditLog,
  insertIncident,
  listAuditLogs
} from "./auditRepository";

const caminho = path.join(
  os.tmpdir(),
  `mvp-audit-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`
);

let db: LocalSqlite;

const evento = (over: Partial<Parameters<typeof insertAuditLog>[0]> = {}) => ({
  method: "GET",
  route: "/api/x",
  action: "consulta_cnpj",
  success: true,
  ...over
});

beforeAll(async () => {
  db = await LocalSqlite.open(caminho, { writeLock: false, label: "teste-audit" });
  db.exec(`
    CREATE TABLE audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, username TEXT,
      occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, ip TEXT,
      method TEXT NOT NULL, route TEXT NOT NULL, action TEXT NOT NULL,
      cnpj_hash TEXT, cnpj_masked TEXT, class_returned TEXT,
      response_time_ms INTEGER, success INTEGER NOT NULL, error_message TEXT, rule_version TEXT
    );
    CREATE TABLE incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT, level TEXT NOT NULL, message TEXT NOT NULL,
      details TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  __setPersistenceProviderForTests(createSqlJsProvider(db));
});

beforeEach(() => {
  db.run("DELETE FROM audit_logs;");
  db.run("DELETE FROM incidents;");
});

afterAll(() => {
  __resetPersistenceProviderForTests();
  try {
    db.close();
  } catch {
    /* estado proposital de teste */
  }
  fs.rmSync(caminho, { force: true });
  fs.rmSync(`${caminho}.writelock`, { force: true });
});

describe("insertAuditLog", () => {
  it("grava o evento com os campos que a trilha precisa", async () => {
    await insertAuditLog(evento({ username: "ana", ip: "10.0.0.1", responseTimeMs: 42 }));
    const l = db.get<{ username: string; ip: string; response_time_ms: number; success: number }>(
      "SELECT username, ip, response_time_ms, success FROM audit_logs;"
    );
    expect(l?.username).toBe("ana");
    expect(l?.ip).toBe("10.0.0.1");
    expect(l?.response_time_ms).toBe(42);
    expect(l?.success).toBe(1);
  });

  it("success=false vira 0, nao 'false'", async () => {
    // Num `BIT`/`INTEGER`, a string 'false' e verdadeira em qualquer filtro
    // `WHERE success = 1` mal escrito, e o evento de FALHA sumiria do relatorio.
    await insertAuditLog(evento({ success: false, errorMessage: "erro x" }));
    expect(db.get<{ success: number }>("SELECT success FROM audit_logs;")?.success).toBe(0);
  });

  it("campos opcionais ausentes viram NULL, nao string vazia", async () => {
    await insertAuditLog(evento());
    const l = db.get<Record<string, unknown>>(
      "SELECT user_id, username, ip, cnpj_hash, class_returned, rule_version FROM audit_logs;"
    );
    for (const [k, v] of Object.entries(l ?? {})) {
      expect(v, `${k} deveria ser NULL`).toBeNull();
    }
  });
});

describe("listAuditLogs", () => {
  async function semear(n: number): Promise<void> {
    for (let i = 0; i < n; i += 1) {
      await insertAuditLog(
        evento({
          username: `u${i % 3}`,
          action: i % 2 === 0 ? "consulta_cnpj" : "login",
          classReturned: i % 2 === 0 ? "ALERTA" : null
        })
      );
    }
  }

  it("aplica o teto PADRAO quando o cliente nao pede limite", async () => {
    await semear(120);
    expect(await listAuditLogs({})).toHaveLength(100);
  });

  it("aplica o teto MAXIMO quando o cliente pede demais", async () => {
    await semear(20);
    // O pedido absurdo nao pode virar consulta sem teto.
    const linhas = await listAuditLogs({ limit: 10_000_000 });
    expect(linhas.length).toBeLessThanOrEqual(LIMITE_MAXIMO_AUDITORIA);
    expect(linhas).toHaveLength(20);
  });

  it("limite negativo, zero ou fracionario nao quebra nem vira consulta sem teto", async () => {
    await semear(5);
    for (const limit of [-1, 0, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const linhas = await listAuditLogs({ limit });
      expect(linhas.length).toBeGreaterThanOrEqual(1);
      expect(linhas.length).toBeLessThanOrEqual(LIMITE_MAXIMO_AUDITORIA);
    }
  });

  it("filtra por acao e por usuario", async () => {
    await semear(6);
    expect(await listAuditLogs({ action: "login" })).toHaveLength(3);
    const porUsuario = (await listAuditLogs({ username: "u0" })) as Array<{ username: string }>;
    expect(porUsuario.every((l) => l.username === "u0")).toBe(true);
  });

  it("filtro de usuario e por trecho, e o valor vai por parametro", async () => {
    await insertAuditLog(evento({ username: "ana.paula" }));
    expect(await listAuditLogs({ username: "ana" })).toHaveLength(1);
    // Entrada hostil vai como VALOR, nunca como SQL.
    expect(await listAuditLogs({ username: "'; DROP TABLE audit_logs; --" })).toHaveLength(0);
    expect(db.get("SELECT id FROM audit_logs;")).toBeDefined(); // a tabela continua la
  });

  it("combina filtros com AND, nao com OR", async () => {
    await insertAuditLog(evento({ username: "ana", action: "login" }));
    await insertAuditLog(evento({ username: "bia", action: "consulta_cnpj" }));
    expect(await listAuditLogs({ username: "ana", action: "consulta_cnpj" })).toHaveLength(0);
  });

  it("ordena do mais recente para o mais antigo", async () => {
    db.run(
      `INSERT INTO audit_logs (method, route, action, success, occurred_at) VALUES
        ('GET','/a','antigo',1,'2026-01-01T00:00:00Z'),
        ('GET','/b','recente',1,'2026-06-01T00:00:00Z');`
    );
    const linhas = (await listAuditLogs({})) as Array<{ action: string }>;
    expect(linhas[0].action).toBe("recente");
  });
});

describe("insertIncident", () => {
  it("grava nivel, mensagem e detalhe", async () => {
    await insertIncident("error", "algo caiu", "detalhe");
    const l = db.get<{ level: string; message: string; details: string }>(
      "SELECT level, message, details FROM incidents;"
    );
    expect(l).toMatchObject({ level: "error", message: "algo caiu", details: "detalhe" });
  });

  it("sem detalhe grava NULL", async () => {
    await insertIncident("warn", "aviso");
    expect(db.get<{ details: string | null }>("SELECT details FROM incidents;")?.details).toBeNull();
  });
});

describe("teto de linhas — a validacao que substituiu o LIMIT ?", () => {
  it("topSeguro recusa nao-inteiro, zero e acima do teto", () => {
    for (const n of [0, -1, 1.5, 501, Number.NaN]) {
      expect(() => topSeguro(n, 500), `deveria recusar ${String(n)}`).toThrow(/Limite de linhas invalido/i);
    }
  });

  it("topSeguro aceita o intervalo valido e produz T-SQL", () => {
    expect(topSeguro(1, 500)).toBe("TOP (1)");
    expect(topSeguro(500, 500)).toBe("TOP (500)");
  });

  it("limitarLinhas normaliza ausencia, absurdo e negativo", () => {
    expect(limitarLinhas(undefined, 100, 500)).toBe(100);
    expect(limitarLinhas(10_000, 100, 500)).toBe(500);
    expect(limitarLinhas(-5, 100, 500)).toBe(1);
    expect(limitarLinhas(50, 100, 500)).toBe(50);
  });

  it("o resultado de limitarLinhas SEMPRE passa em topSeguro", () => {
    // As duas funcoes precisam concordar: se `limitarLinhas` devolvesse algo que
    // `topSeguro` recusa, a listagem falharia com 500 em vez de recortar.
    for (const pedido of [undefined, -10, 0, 1, 99, 500, 501, 1e9, Number.NaN]) {
      expect(() => topSeguro(limitarLinhas(pedido as number | undefined, 100, 500), 500)).not.toThrow();
    }
  });
});
