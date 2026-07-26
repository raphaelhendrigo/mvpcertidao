/**
 * ENCERRAMENTO ORDENADO (Fase 2).
 *
 * O contrato testavel e: `app.close()` libera as persistencias e o LOCK do
 * arquivo, via hook `onClose`. E isso que os handlers de SIGINT/SIGTERM em
 * `index.ts` acionam.
 *
 * LIMITE HONESTO DO WINDOWS: um encerramento FORCADO (`Stop-Process -Force`,
 * `TerminateProcess`) nao entrega sinal algum ao processo — nenhum handler roda,
 * em nenhuma linguagem. Verificado nesta maquina: o lock permaneceu no disco
 * apos um kill forcado. E exatamente por isso que o lock tem DETECCAO DE ORFAO
 * (pid morto na mesma maquina e reaproveitado), coberta em
 * `appDb/sqliteWriteLock.test.ts`. Encerramento gracioso reduz o residuo; a
 * deteccao de orfao e que garante que o residuo nao bloqueia ninguem.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeLockPathFor } from "./db/appDb/sqliteWriteLock";

const sqlitePath = path.join(os.tmpdir(), `mvp-shutdown-${process.pid}-${Date.now()}.sqlite`);

process.env.ENABLE_MOCK_DATA = "true";
process.env.SQLITE_PATH = sqlitePath;
process.env.APP_SQLITE_WRITE_LOCK = "true";

type App = Awaited<ReturnType<(typeof import("./app"))["buildApp"]>>;
let app: App;

beforeAll(async () => {
  const { buildApp } = await import("./app");
  app = await buildApp();
});

afterAll(() => {
  fs.rmSync(writeLockPathFor(sqlitePath), { force: true });
  fs.rmSync(sqlitePath, { force: true });
});

describe("shutdown do Fastify", () => {
  it("o servidor em pe DETEM o lock de escrita do SQLite", async () => {
    // O boot roda migrations e cria o admin => escreve => adquire o lock.
    await app.inject({ method: "GET", url: "/health" });
    expect(fs.existsSync(writeLockPathFor(sqlitePath))).toBe(true);
  });

  it("app.close() LIBERA o lock (hook onClose)", async () => {
    await app.close();
    expect(fs.existsSync(writeLockPathFor(sqlitePath))).toBe(false);
  });

  it("app.close() e idempotente: fechar de novo nao lanca", async () => {
    await expect(app.close()).resolves.not.toThrow();
  });

  it("o arquivo do banco permanece legivel depois do encerramento", () => {
    expect(fs.existsSync(sqlitePath)).toBe(true);
    expect(fs.statSync(sqlitePath).size).toBeGreaterThan(0);
  });
});
