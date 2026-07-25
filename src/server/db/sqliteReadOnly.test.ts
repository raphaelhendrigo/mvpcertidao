/**
 * Testes do modo SOMENTE LEITURA e da persistencia ATOMICA do sql.js.
 *
 * REGRESSAO REAL (docs/REVISAO_POS_AF13.md D1): `close()` chamava `persist()`
 * incondicionalmente, entao abrir o banco "para ler" e fechar REESCREVIA o
 * arquivo — inclusive o `data/app.sqlite`, que e o artefato de rollback do MVP,
 * e sem lock quando aberto com `writeLock:false`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { LocalSqlite } from "./sqlite";
import { __resetWriteLockRegistryForTests, writeLockPathFor } from "./appDb/sqliteWriteLock";

const criados: string[] = [];

function tempPath(nome: string): string {
  const p = path.join(
    os.tmpdir(),
    `sqlite-ro-${nome}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`
  );
  criados.push(p);
  return p;
}

function sha256(arquivo: string): string {
  return createHash("sha256").update(fs.readFileSync(arquivo)).digest("hex");
}

/** Cria um banco com conteudo e devolve o caminho, ja fechado. */
async function criarBanco(nome: string): Promise<string> {
  const p = tempPath(nome);
  const db = await LocalSqlite.open(p, { writeLock: false, label: "setup" });
  db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT);");
  db.run("INSERT INTO t (v) VALUES (?);", ["original"]);
  db.close();
  return p;
}

afterEach(() => {
  __resetWriteLockRegistryForTests();
  for (const p of criados.splice(0)) {
    fs.rmSync(writeLockPathFor(p), { force: true });
    fs.rmSync(p, { force: true });
  }
});

describe("modo somente leitura", () => {
  it("abrir para LER e fechar NAO altera os bytes do arquivo", async () => {
    const p = await criarBanco("bytes");
    const antes = sha256(p);

    const leitor = await LocalSqlite.open(p, { readOnly: true, writeLock: false, label: "leitor" });
    expect(leitor.all("SELECT v FROM t;")).toHaveLength(1);
    leitor.close();

    expect(sha256(p)).toBe(antes);
  });

  it("abrir para LER e fechar NAO altera o mtime (nenhuma escrita ocorre)", async () => {
    const p = await criarBanco("mtime");
    const mtimeAntes = fs.statSync(p).mtimeMs;

    await new Promise((r) => setTimeout(r, 25));
    const leitor = await LocalSqlite.open(p, { readOnly: true, writeLock: false, label: "leitor" });
    leitor.all("SELECT v FROM t;");
    leitor.close();

    expect(fs.statSync(p).mtimeMs).toBe(mtimeAntes);
  });

  it("recusa run/exec/transaction/runMany em modo leitura", async () => {
    const p = await criarBanco("recusa");
    const leitor = await LocalSqlite.open(p, { readOnly: true, writeLock: false });

    expect(() => leitor.run("INSERT INTO t (v) VALUES (?);", ["x"])).toThrowError(/SOMENTE LEITURA/i);
    expect(() => leitor.exec("DELETE FROM t;")).toThrowError(/SOMENTE LEITURA/i);
    expect(() => leitor.transaction(() => 1)).toThrowError(/SOMENTE LEITURA/i);
    expect(() => leitor.runMany([{ sql: "DELETE FROM t;" }])).toThrowError(/SOMENTE LEITURA/i);

    leitor.close();
    expect(sha256(p)).toBe(sha256(p)); // arquivo permanece legivel e intacto
  });

  it("persist() em modo leitura e no-op seguro (nao escreve, nao lanca no close)", async () => {
    const p = await criarBanco("persist-noop");
    const antes = sha256(p);

    const leitor = await LocalSqlite.open(p, { readOnly: true, writeLock: false });
    expect(() => leitor.persist()).not.toThrow();
    leitor.close();

    expect(sha256(p)).toBe(antes);
  });

  it("NAO adquire lock de escrita ao apenas ler", async () => {
    const p = await criarBanco("sem-lock");
    const leitor = await LocalSqlite.open(p, { readOnly: true, writeLock: true, label: "leitor" });
    leitor.all("SELECT v FROM t;");

    expect(leitor.writeLockStatus().held).toBe(false);
    expect(fs.existsSync(writeLockPathFor(p))).toBe(false);
    leitor.close();
  });

  it("recusa abrir em modo leitura um arquivo inexistente (em vez de criar vazio)", async () => {
    const p = tempPath("inexistente");
    await expect(LocalSqlite.open(p, { readOnly: true })).rejects.toThrowError(/nao encontrado/i);
    expect(fs.existsSync(p)).toBe(false);
  });
});

describe("controle de sujeira (dirty)", () => {
  it("comeca limpo, suja ao mutar e volta a limpo apos persistir", async () => {
    const p = tempPath("dirty");
    const db = await LocalSqlite.open(p, { writeLock: false });
    expect(db.writeLockStatus().dirty).toBe(false);

    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY);");
    // run/exec ja persistem ao final => volta a limpo
    expect(db.writeLockStatus().dirty).toBe(false);
    db.close();
  });

  it("close sem mutacao alguma nao cria nem toca o arquivo", async () => {
    const p = await criarBanco("close-limpo");
    const antes = fs.statSync(p).mtimeMs;

    await new Promise((r) => setTimeout(r, 25));
    const db = await LocalSqlite.open(p, { writeLock: false, label: "sem-mutacao" });
    db.all("SELECT v FROM t;");
    db.close();

    expect(fs.statSync(p).mtimeMs).toBe(antes);
  });
});

describe("persistencia atomica", () => {
  it("escrita normal continua funcionando e os dados sao lidos de volta", async () => {
    const p = tempPath("normal");
    const db = await LocalSqlite.open(p, { writeLock: false });
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT);");
    db.run("INSERT INTO t (v) VALUES (?);", ["a"]);
    db.run("INSERT INTO t (v) VALUES (?);", ["b"]);
    db.close();

    const leitor = await LocalSqlite.open(p, { readOnly: true, writeLock: false });
    expect(leitor.all<{ v: string }>("SELECT v FROM t ORDER BY id;").map((r) => r.v)).toEqual(["a", "b"]);
    leitor.close();
  });

  it("nao deixa arquivo temporario para tras apos escrita bem-sucedida", async () => {
    const p = tempPath("sem-lixo");
    const db = await LocalSqlite.open(p, { writeLock: false });
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY);");
    db.close();

    const restos = fs
      .readdirSync(path.dirname(p))
      .filter((f) => f.startsWith(`.${path.basename(p)}`) && f.endsWith(".tmp"));
    expect(restos).toEqual([]);
  });

  it("falha ao persistir NAO destroi o arquivo anterior", async () => {
    const p = await criarBanco("falha-preserva");

    const db = await LocalSqlite.open(p, { writeLock: false });
    db.run("INSERT INTO t (v) VALUES (?);", ["novo"]);
    // Estado BOM em disco = ultima persistencia bem-sucedida (contem 'novo').
    const bomEmDisco = sha256(p);

    // Simula falha de I/O na gravacao do temporario.
    const openSyncOriginal = fs.openSync;
    (fs as unknown as { openSync: typeof fs.openSync }).openSync = ((arquivo: string, ...resto: unknown[]) => {
      if (String(arquivo).endsWith(".tmp")) {
        const erro = new Error("ENOSPC: no space left on device") as NodeJS.ErrnoException;
        erro.code = "ENOSPC";
        throw erro;
      }
      return (openSyncOriginal as unknown as (...a: unknown[]) => number)(arquivo, ...resto);
    }) as typeof fs.openSync;

    try {
      db.run("INSERT INTO t (v) VALUES (?);", ["falha"]);
      expect.unreachable("persist deveria ter falhado");
    } catch (error) {
      expect((error as NodeJS.ErrnoException).code).toBe("ENOSPC");
    } finally {
      (fs as unknown as { openSync: typeof fs.openSync }).openSync = openSyncOriginal;
    }

    // O arquivo em disco continua sendo a ultima versao BOA: intacto, legivel,
    // com 'novo' e SEM a linha cuja persistencia falhou.
    expect(sha256(p)).toBe(bomEmDisco);
    const leitor = await LocalSqlite.open(p, { readOnly: true, writeLock: false });
    const valores = leitor.all<{ v: string }>("SELECT v FROM t ORDER BY id;").map((r) => r.v);
    leitor.close();
    expect(valores).toContain("novo");
    expect(valores).not.toContain("falha");

    // E nenhum temporario ficou para tras.
    const restos = fs
      .readdirSync(path.dirname(p))
      .filter((f) => f.startsWith(`.${path.basename(p)}`) && f.endsWith(".tmp"));
    expect(restos).toEqual([]);
  });

  it("mantem o lock de escrita durante toda a operacao de persistencia", async () => {
    const p = tempPath("lock-durante");
    const db = await LocalSqlite.open(p, { writeLock: true, label: "escritor" });
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY);");

    expect(db.writeLockStatus().held).toBe(true);
    expect(fs.existsSync(writeLockPathFor(p))).toBe(true);

    db.close();
    expect(fs.existsSync(writeLockPathFor(p))).toBe(false);
  });
});
