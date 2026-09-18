/**
 * `/health/local-db` — PRIMEIRO consumidor convertido ao contrato assincrono.
 *
 * A conversao so vale se o comportamento observavel continuar o mesmo, e se a
 * resposta parar de supor SQLite: anunciar `sqlitePath` rodando sobre SQL
 * Server seria a ilusao de corte que `cutoverReadiness` existe para impedir.
 *
 * Nao havia teste nenhum sobre este endpoint antes desta conversao.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeLockPathFor } from "../db/appDb/sqliteWriteLock";

const sqlitePath = path.join(
  os.tmpdir(),
  `mvp-health-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`
);

process.env.ENABLE_MOCK_DATA = "true";
process.env.SQLITE_PATH = sqlitePath;
process.env.APP_SQLITE_WRITE_LOCK = "false";
process.env.APP_PERSISTENCE_PROVIDER = "sqljs";

type App = Awaited<ReturnType<(typeof import("../app"))["buildApp"]>>;
let app: App;

beforeAll(async () => {
  const { buildApp } = await import("../app");
  app = await buildApp();
});

afterAll(async () => {
  await app.close();
  fs.rmSync(writeLockPathFor(sqlitePath), { force: true });
  fs.rmSync(sqlitePath, { force: true });
});

describe("/health/local-db", () => {
  it("responde ok quando o banco da aplicacao atende", async () => {
    const r = await app.inject({ method: "GET", url: "/health/local-db" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true });
  });

  it("declara QUAL motor esta atendendo — nao deixa o corte ser invisivel", async () => {
    const corpo = (await app.inject({ method: "GET", url: "/health/local-db" })).json();
    expect(corpo.provider).toBe("sqljs");
    expect(corpo.alvo).toBe(sqlitePath);
  });

  it("mantem `sqlitePath` enquanto o motor for sql.js (compatibilidade)", async () => {
    const corpo = (await app.inject({ method: "GET", url: "/health/local-db" })).json();
    expect(corpo.sqlitePath).toBe(sqlitePath);
  });

  it("nao devolve credencial, host nem string de conexao", async () => {
    const texto = (await app.inject({ method: "GET", url: "/health/local-db" })).body;
    expect(texto).not.toMatch(/password|senha|pwd=|uid=|user id/i);
  });
});

describe("/health e /version continuam intactos", () => {
  it("/health responde", async () => {
    const r = await app.inject({ method: "GET", url: "/health" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true });
  });

  it("/version nao expoe o VALOR dos segredos, apenas se sao placeholder", async () => {
    const r = await app.inject({ method: "GET", url: "/version" });
    expect(r.statusCode).toBe(200);
    const corpo = r.json();
    expect(typeof corpo.securityWarnings.sessionSecretPlaceholder).toBe("boolean");
    expect(r.body).not.toContain(process.env.SESSION_SECRET ?? "##nenhum##");
  });
});
