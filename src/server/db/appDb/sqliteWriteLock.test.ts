import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_STALE_MS,
  __resetWriteLockRegistryForTests,
  acquireSqliteWriteLock,
  isStaleLock,
  writeLockPathFor,
  type WriteLockInfo
} from "./sqliteWriteLock";
import { LocalSqlite } from "../sqlite";

const HOST = os.hostname();

function tempDbPath(nome: string): string {
  return path.join(os.tmpdir(), `writelock-${nome}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);
}

function escreverLockAlheio(dbPath: string, info: Partial<WriteLockInfo>): void {
  fs.writeFileSync(
    writeLockPathFor(dbPath),
    JSON.stringify({
      pid: 4242,
      host: "OUTRA-MAQUINA",
      acquiredAt: new Date().toISOString(),
      label: "servidor",
      ...info
    })
  );
}

describe("isStaleLock (decisao pura de lock orfao)", () => {
  const agora = Date.parse("2026-07-24T12:00:00.000Z");
  const vivo = () => true;
  const morto = () => false;

  it("trata lock ilegivel/ausente como orfao", () => {
    expect(isStaleLock(null, agora, HOST, vivo)).toBe(true);
  });

  it("na MESMA maquina, lock de processo morto e orfao", () => {
    const info: WriteLockInfo = { pid: 999, host: HOST, acquiredAt: new Date(agora).toISOString(), label: "cli" };
    expect(isStaleLock(info, agora, HOST, morto)).toBe(true);
  });

  it("na MESMA maquina, lock de processo VIVO NAO e orfao (nem se for antigo)", () => {
    const antigo = new Date(agora - 10 * DEFAULT_STALE_MS).toISOString();
    const info: WriteLockInfo = { pid: 999, host: HOST, acquiredAt: antigo, label: "servidor" };
    expect(isStaleLock(info, agora, HOST, vivo)).toBe(false);
  });

  it("em OUTRA maquina, lock recente NAO e orfao (nao roubar lock vivo)", () => {
    const info: WriteLockInfo = {
      pid: 999,
      host: "OUTRA",
      acquiredAt: new Date(agora - 60_000).toISOString(),
      label: "servidor"
    };
    expect(isStaleLock(info, agora, HOST, morto)).toBe(false);
  });

  it("em OUTRA maquina, lock muito antigo e considerado orfao", () => {
    const info: WriteLockInfo = {
      pid: 999,
      host: "OUTRA",
      acquiredAt: new Date(agora - DEFAULT_STALE_MS - 1).toISOString(),
      label: "servidor"
    };
    expect(isStaleLock(info, agora, HOST, morto)).toBe(true);
  });
});

describe("acquireSqliteWriteLock (exclusao mutua entre processos)", () => {
  const criados: string[] = [];

  beforeEach(() => {
    __resetWriteLockRegistryForTests();
  });

  afterEach(() => {
    for (const p of criados.splice(0)) {
      fs.rmSync(writeLockPathFor(p), { force: true });
      fs.rmSync(p, { force: true });
    }
  });

  it("cria o arquivo de lock com pid/host/rotulo e o remove no release", () => {
    const db = tempDbPath("basico");
    criados.push(db);

    const lock = acquireSqliteWriteLock(db, { label: "teste" });
    expect(fs.existsSync(lock.lockPath)).toBe(true);

    const gravado = JSON.parse(fs.readFileSync(lock.lockPath, "utf8")) as WriteLockInfo;
    expect(gravado.pid).toBe(process.pid);
    expect(gravado.host).toBe(HOST);
    expect(gravado.label).toBe("teste");

    lock.release();
    expect(fs.existsSync(lock.lockPath)).toBe(false);
  });

  it("e reentrante no MESMO processo (contagem de referencias)", () => {
    const db = tempDbPath("reentrante");
    criados.push(db);

    const a = acquireSqliteWriteLock(db, { label: "um" });
    const b = acquireSqliteWriteLock(db, { label: "dois" });
    expect(b).toBe(a);

    a.release();
    // ainda ha uma referencia viva => o lock permanece
    expect(fs.existsSync(a.lockPath)).toBe(true);
    b.release();
    expect(fs.existsSync(a.lockPath)).toBe(false);
  });

  it("RECUSA quando outro processo VIVO detem o lock (P0-2 vira erro visivel)", () => {
    const db = tempDbPath("ocupado");
    criados.push(db);
    // pid do proprio processo de teste (garantidamente vivo), host diferente:
    // lock recente de outra maquina nao pode ser roubado.
    escreverLockAlheio(db, { pid: process.pid, host: "OUTRA-MAQUINA" });

    expect(() => acquireSqliteWriteLock(db, { label: "segundo-escritor" })).toThrowError(
      /ja esta em uso para ESCRITA/i
    );
  });

  it("reaproveita lock ORFAO (processo morto na mesma maquina)", () => {
    const db = tempDbPath("orfao");
    criados.push(db);
    // pid inexistente nesta maquina => orfao
    escreverLockAlheio(db, { pid: 0x7ffffff, host: HOST });

    const lock = acquireSqliteWriteLock(db, { label: "novo-dono" });
    const gravado = JSON.parse(fs.readFileSync(lock.lockPath, "utf8")) as WriteLockInfo;
    expect(gravado.pid).toBe(process.pid);
    lock.release();
  });

  it("nao apaga o lock de outro dono no release", () => {
    const db = tempDbPath("nao-roubar");
    criados.push(db);

    const lock = acquireSqliteWriteLock(db, { label: "meu" });
    // outro processo assume o arquivo (simulado) antes do nosso release
    escreverLockAlheio(db, { pid: 4242, host: "OUTRA-MAQUINA" });
    lock.release();

    expect(fs.existsSync(lock.lockPath)).toBe(true);
  });
});

describe("LocalSqlite + lock de escrita", () => {
  const criados: string[] = [];

  beforeEach(() => {
    __resetWriteLockRegistryForTests();
  });

  afterEach(() => {
    for (const p of criados.splice(0)) {
      fs.rmSync(writeLockPathFor(p), { force: true });
      fs.rmSync(p, { force: true });
    }
  });

  it("adquire o lock na PRIMEIRA escrita e o libera no close", async () => {
    const dbPath = tempDbPath("integracao");
    criados.push(dbPath);

    const db = await LocalSqlite.open(dbPath, { writeLock: true, label: "teste-integracao" });
    expect(db.writeLockStatus().held).toBe(false); // ainda nao escreveu

    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT);");
    expect(db.writeLockStatus().held).toBe(true);
    expect(fs.existsSync(writeLockPathFor(dbPath))).toBe(true);

    db.close();
    expect(fs.existsSync(writeLockPathFor(dbPath))).toBe(false);
  });

  it("LEITURA nao exige lock", async () => {
    const dbPath = tempDbPath("leitura");
    criados.push(dbPath);

    const escritor = await LocalSqlite.open(dbPath, { writeLock: true, label: "escritor" });
    escritor.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT);");
    escritor.run("INSERT INTO t (v) VALUES (?);", ["ok"]);
    escritor.close();

    __resetWriteLockRegistryForTests();
    const leitor = await LocalSqlite.open(dbPath, { writeLock: true, label: "leitor" });
    expect(leitor.all("SELECT v FROM t;")).toHaveLength(1);
    expect(leitor.writeLockStatus().held).toBe(false);
  });

  it("SEGUNDO escritor falha em vez de sobrescrever silenciosamente (P0-2)", async () => {
    const dbPath = tempDbPath("concorrente");
    criados.push(dbPath);

    // Simula o outro processo (servidor) segurando o lock.
    escreverLockAlheio(dbPath, { pid: process.pid, host: "OUTRA-MAQUINA", label: "servidor" });

    const cli = await LocalSqlite.open(dbPath, { writeLock: true, label: "cli:saneamento-run" });
    expect(() => cli.exec("CREATE TABLE t (id INTEGER PRIMARY KEY);")).toThrowError(
      /ja esta em uso para ESCRITA/i
    );
    // e o arquivo do banco continua intacto (nada foi persistido)
    expect(fs.existsSync(dbPath)).toBe(false);
  });

  it("com o lock DESLIGADO, o comportamento anterior e preservado", async () => {
    const dbPath = tempDbPath("desligado");
    criados.push(dbPath);
    escreverLockAlheio(dbPath, { pid: process.pid, host: "OUTRA-MAQUINA" });

    const db = await LocalSqlite.open(dbPath, { writeLock: false, label: "sem-lock" });
    expect(() => db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY);")).not.toThrow();
    expect(db.writeLockStatus().enabled).toBe(false);
    db.close();
  });
});
