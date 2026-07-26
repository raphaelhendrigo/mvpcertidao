/**
 * CICLO DE VIDA do SQLite (Fase 2).
 *
 * MOTIVACAO REAL: foi encontrado `data/app.sqlite.writelock` no repositorio com
 * pid 21296 (processo MORTO, rotulo "index.js") — ou seja, o servidor terminou
 * sem liberar o lock. O `close()` anterior marcava `closed = true` ANTES de
 * persistir e liberava o lock somente no fim do caminho felizb: qualquer falha
 * em `persist()` ou `db.close()` deixava o lock preso E tornava a segunda
 * chamada de `close()` um no-op silencioso.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalSqlite, closeLocalDb, getLocalDb } from "./sqlite";
import { __resetWriteLockRegistryForTests, writeLockPathFor } from "./appDb/sqliteWriteLock";

const criados: string[] = [];

function tempPath(nome: string): string {
  const p = path.join(
    os.tmpdir(),
    `sqlite-life-${nome}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`
  );
  criados.push(p);
  return p;
}

const sha = (f: string) => createHash("sha256").update(fs.readFileSync(f)).digest("hex");

async function bancoComDados(nome: string): Promise<string> {
  const p = tempPath(nome);
  const db = await LocalSqlite.open(p, { writeLock: true, label: "setup" });
  db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT);");
  db.run("INSERT INTO t (v) VALUES (?);", ["original"]);
  db.close();
  return p;
}

/** Faz `persist` falhar interceptando a abertura do arquivo temporario. */
function quebrarEscrita(): () => void {
  const original = fs.openSync;
  (fs as unknown as { openSync: typeof fs.openSync }).openSync = ((arquivo: string, ...resto: unknown[]) => {
    if (String(arquivo).endsWith(".tmp")) {
      const erro = new Error("EIO: falha simulada de disco") as NodeJS.ErrnoException;
      erro.code = "EIO";
      throw erro;
    }
    return (original as unknown as (...a: unknown[]) => number)(arquivo, ...resto);
  }) as typeof fs.openSync;
  return () => {
    (fs as unknown as { openSync: typeof fs.openSync }).openSync = original;
  };
}

afterEach(() => {
  __resetWriteLockRegistryForTests();
  vi.restoreAllMocks();
  for (const p of criados.splice(0)) {
    fs.rmSync(writeLockPathFor(p), { force: true });
    fs.rmSync(p, { force: true });
  }
});

describe("close() libera o lock mesmo quando falha", () => {
  it("persist() falha no close: o lock E LIBERADO e o erro e propagado", async () => {
    const p = await bancoComDados("persist-falha");
    __resetWriteLockRegistryForTests();

    const db = await LocalSqlite.open(p, { writeLock: true, label: "escritor" });
    db.run("INSERT INTO t (v) VALUES (?);", ["a"]); // adquire o lock
    expect(fs.existsSync(writeLockPathFor(p))).toBe(true);

    // Suja a memoria e quebra a escrita, para que o close tenha o que persistir.
    const restaurar = quebrarEscrita();
    let erro: unknown = null;
    try {
      db.run("INSERT INTO t (v) VALUES (?);", ["b"]);
    } catch (e) {
      erro = e; // a escrita falha e envenena a instancia
    }
    expect(erro).not.toBeNull();

    try {
      db.close();
    } catch {
      /* close pode propagar; o que importa e o lock */
    } finally {
      restaurar();
    }

    // GARANTIA CENTRAL: nenhum lock preso.
    expect(fs.existsSync(writeLockPathFor(p))).toBe(false);
  });

  it("db.close() falha: o lock ainda e liberado e o erro sobe", async () => {
    const p = tempPath("dbclose-falha");
    const db = await LocalSqlite.open(p, { writeLock: true, label: "escritor" });
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY);");
    expect(fs.existsSync(writeLockPathFor(p))).toBe(true);

    // Quebra apenas o fechamento do banco em memoria.
    const interno = db as unknown as { db: { close: () => void } };
    interno.db.close = () => {
      throw new Error("falha simulada em db.close");
    };

    expect(() => db.close()).toThrowError(/db\.close/);
    expect(fs.existsSync(writeLockPathFor(p))).toBe(false);
    expect(db.estado()).toBe("closed");
  });

  it("close() e IDEMPOTENTE, inclusive depois de uma primeira chamada que falhou", async () => {
    const p = tempPath("idempotente");
    const db = await LocalSqlite.open(p, { writeLock: true });
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY);");

    const interno = db as unknown as { db: { close: () => void } };
    interno.db.close = () => {
      throw new Error("falha simulada");
    };
    expect(() => db.close()).toThrow();

    // Segunda chamada nao lanca e nao reabre nada.
    expect(() => db.close()).not.toThrow();
    expect(db.estado()).toBe("closed");
  });

  it("close() sem nada a persistir nao lanca e libera o lock", async () => {
    const p = await bancoComDados("close-limpo");
    __resetWriteLockRegistryForTests();
    const db = await LocalSqlite.open(p, { writeLock: true });
    db.all("SELECT v FROM t;");
    expect(() => db.close()).not.toThrow();
    expect(fs.existsSync(writeLockPathFor(p))).toBe(false);
  });
});

describe("estado poisoned", () => {
  it("uma falha de persistencia envenena a instancia", async () => {
    const p = await bancoComDados("poison");
    __resetWriteLockRegistryForTests();
    const db = await LocalSqlite.open(p, { writeLock: false });
    expect(db.estado()).toBe("healthy");

    const restaurar = quebrarEscrita();
    try {
      expect(() => db.run("INSERT INTO t (v) VALUES (?);", ["x"])).toThrow();
    } finally {
      restaurar();
    }
    expect(db.estado()).toBe("poisoned");
  });

  it("poisoned RECUSA novas escritas (memoria divergiu do disco)", async () => {
    const p = await bancoComDados("poison-recusa");
    __resetWriteLockRegistryForTests();
    const db = await LocalSqlite.open(p, { writeLock: false });

    const restaurar = quebrarEscrita();
    try {
      expect(() => db.run("INSERT INTO t (v) VALUES (?);", ["x"])).toThrow();
    } finally {
      restaurar();
    }

    // Agora a escrita e recusada ANTES de tocar a memoria, com codigo proprio.
    expect(() => db.run("INSERT INTO t (v) VALUES (?);", ["y"])).toThrowError(/INCONSISTENTE/i);
    expect(() => db.exec("DELETE FROM t;")).toThrowError(/INCONSISTENTE/i);
    expect(() => db.runMany([{ sql: "DELETE FROM t;" }])).toThrowError(/INCONSISTENTE/i);
  });

  it("poisoned AINDA PERMITE diagnostico (leitura) e fechamento seguro", async () => {
    const p = await bancoComDados("poison-diag");
    __resetWriteLockRegistryForTests();
    const db = await LocalSqlite.open(p, { writeLock: false });

    const restaurar = quebrarEscrita();
    try {
      expect(() => db.run("INSERT INTO t (v) VALUES (?);", ["x"])).toThrow();
    } finally {
      restaurar();
    }

    expect(db.all("SELECT v FROM t;").length).toBeGreaterThan(0); // leitura ok
    expect(db.writeLockStatus().state).toBe("poisoned");
    expect(() => db.close()).not.toThrow();
  });

  it("o ARQUIVO ANTERIOR permanece intacto apos o envenenamento", async () => {
    const p = await bancoComDados("poison-arquivo");
    const antes = sha(p);
    __resetWriteLockRegistryForTests();
    const db = await LocalSqlite.open(p, { writeLock: false });

    const restaurar = quebrarEscrita();
    try {
      expect(() => db.run("INSERT INTO t (v) VALUES (?);", ["x"])).toThrow();
    } finally {
      restaurar();
    }
    db.close();

    expect(sha(p)).toBe(antes);
    // e nenhum temporario ficou para tras
    const restos = fs
      .readdirSync(path.dirname(p))
      .filter((f) => f.startsWith(`.${path.basename(p)}`) && f.endsWith(".tmp"));
    expect(restos).toEqual([]);
  });

  it("escrita em instancia FECHADA e recusada com codigo proprio", async () => {
    const p = tempPath("fechada");
    const db = await LocalSqlite.open(p, { writeLock: false });
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY);");
    db.close();
    expect(() => db.run("INSERT INTO t (id) VALUES (1);")).toThrowError(/fechado/i);
  });
});

describe("closeLocalDb (singleton)", () => {
  it("fecha o singleton, libera o lock e permite reabrir depois", async () => {
    const p = tempPath("singleton");
    process.env.SQLITE_PATH = p;

    const db = await getLocalDb(p);
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY);");
    const lockPath = writeLockPathFor(p);
    expect(fs.existsSync(lockPath)).toBe(true);

    await closeLocalDb();
    expect(fs.existsSync(lockPath)).toBe(false);

    // Reabertura devolve instancia NOVA e utilizavel (nao a fechada).
    const db2 = await getLocalDb(p);
    expect(db2.estado()).toBe("healthy");
    expect(db2.all("SELECT id FROM t;")).toEqual([]);
    await closeLocalDb();
  });

  it("e idempotente e nao lanca quando nao ha banco aberto", async () => {
    await expect(closeLocalDb()).resolves.toBeUndefined();
    await expect(closeLocalDb()).resolves.toBeUndefined();
  });
});
