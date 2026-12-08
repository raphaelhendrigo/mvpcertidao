/**
 * CONTRATO do provider assincrono sobre sql.js.
 *
 * O ponto delicado: o `LocalSqlite` e SINCRONO e de escritor unico, e o contrato
 * `PersistenceProvider` e assincrono. Um `await` dentro de `transaction(work)`
 * devolve o controle ao event loop — e uma escrita de outra tarefa persistiria
 * (`db.export()`), fechando e reabrindo o banco e DESTRUINDO a transacao aberta.
 * Boa parte destes testes existe so para provar que isso nao acontece.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LocalSqlite } from "../sqlite";
import { SqlJsPersistenceProvider, createSqlJsProvider, toSqliteParams } from "./sqljsProvider";
import { __resetWriteLockRegistryForTests } from "./sqliteWriteLock";

const abertos: LocalSqlite[] = [];
const criados: string[] = [];

function tempPath(nome: string): string {
  const p = path.join(
    os.tmpdir(),
    `sqljs-prov-${nome}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`
  );
  criados.push(p);
  return p;
}

async function bancoNovo(
  nome: string
): Promise<{ db: LocalSqlite; provider: SqlJsPersistenceProvider; caminho: string }> {
  const caminho = tempPath(nome);
  const db = await LocalSqlite.open(caminho, { writeLock: false, label: "teste" });
  abertos.push(db);
  db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT, b INTEGER);");
  return { db, provider: createSqlJsProvider(db), caminho };
}

afterEach(() => {
  for (const db of abertos.splice(0)) {
    try {
      db.close();
    } catch {
      /* o teste pode ter deixado o banco em estado proposital */
    }
  }
  for (const p of criados.splice(0)) {
    fs.rmSync(p, { force: true });
    fs.rmSync(`${p}.writelock`, { force: true });
  }
  __resetWriteLockRegistryForTests();
});

describe("parametros", () => {
  it("converte boolean para 0/1 — 'true' numa coluna INTEGER nunca casaria no WHERE", () => {
    expect(toSqliteParams(["a", 1, true, false, null])).toEqual(["a", 1, 1, 0, null]);
  });

  it("um boolean gravado volta comparavel por igualdade numerica", async () => {
    const { provider } = await bancoNovo("bool");
    await provider.run("INSERT INTO t (id, v, b) VALUES (?, ?, ?);", [1, "x", true]);
    const achado = await provider.get<{ id: number }>("SELECT id FROM t WHERE b = ?;", [true]);
    expect(achado?.id).toBe(1);
  });
});

describe("leitura e escrita", () => {
  it("run grava e get/all leem", async () => {
    const { provider } = await bancoNovo("crud");
    await provider.run("INSERT INTO t (id, v) VALUES (?, ?);", [1, "um"]);
    await provider.run("INSERT INTO t (id, v) VALUES (?, ?);", [2, "dois"]);

    expect((await provider.get<{ v: string }>("SELECT v FROM t WHERE id = ?;", [1]))?.v).toBe("um");
    expect(await provider.all("SELECT id FROM t ORDER BY id;")).toHaveLength(2);
  });

  it("get devolve undefined quando nao ha linha", async () => {
    const { provider } = await bancoNovo("vazio");
    expect(await provider.get("SELECT v FROM t WHERE id = ?;", [99])).toBeUndefined();
  });

  it("run persiste em disco (reabre com o dado)", async () => {
    const { db, provider, caminho } = await bancoNovo("persist");
    await provider.run("INSERT INTO t (id, v) VALUES (?, ?);", [1, "gravado"]);
    db.close();
    abertos.length = 0;

    const reaberto = await LocalSqlite.open(caminho, { writeLock: false, label: "releitura" });
    abertos.push(reaberto);
    expect(reaberto.get<{ v: string }>("SELECT v FROM t WHERE id = 1;")?.v).toBe("gravado");
  });
});

describe("transacao", () => {
  it("confirma tudo quando work termina", async () => {
    const { provider } = await bancoNovo("commit");
    await provider.transaction(async (tx) => {
      await tx.run("INSERT INTO t (id, v) VALUES (?, ?);", [1, "a"]);
      await tx.run("INSERT INTO t (id, v) VALUES (?, ?);", [2, "b"]);
    });
    expect(await provider.all("SELECT id FROM t;")).toHaveLength(2);
  });

  it("desfaz TUDO quando work lanca — nao sobra escrita parcial", async () => {
    const { provider } = await bancoNovo("rollback");
    await expect(
      provider.transaction(async (tx) => {
        await tx.run("INSERT INTO t (id, v) VALUES (?, ?);", [1, "a"]);
        throw new Error("falha no meio");
      })
    ).rejects.toThrow("falha no meio");

    expect(await provider.all("SELECT id FROM t;")).toHaveLength(0);
  });

  it("o rollback nao deixa a escrita desfeita chegar ao arquivo em disco", async () => {
    const { db, provider, caminho } = await bancoNovo("rollback-disco");
    await expect(
      provider.transaction(async (tx) => {
        await tx.run("INSERT INTO t (id, v) VALUES (?, ?);", [7, "fantasma"]);
        throw new Error("aborta");
      })
    ).rejects.toThrow();
    db.close();
    abertos.length = 0;

    const reaberto = await LocalSqlite.open(caminho, { writeLock: false, label: "releitura" });
    abertos.push(reaberto);
    expect(reaberto.all("SELECT id FROM t;")).toHaveLength(0);
  });

  it("uma leitura DENTRO da transacao enxerga a escrita ainda nao confirmada", async () => {
    const { provider } = await bancoNovo("read-own-write");
    await provider.transaction(async (tx) => {
      await tx.run("INSERT INTO t (id, v) VALUES (?, ?);", [1, "provisorio"]);
      const lido = await tx.get<{ v: string }>("SELECT v FROM t WHERE id = ?;", [1]);
      expect(lido?.v).toBe("provisorio");
    });
  });

  it("a transacao SOBREVIVE a um await no meio de work", async () => {
    const { provider } = await bancoNovo("await-dentro");
    await provider.transaction(async (tx) => {
      await tx.run("INSERT INTO t (id, v) VALUES (?, ?);", [1, "antes"]);
      await new Promise((r) => setTimeout(r, 15)); // devolve o controle ao event loop
      await tx.run("INSERT INTO t (id, v) VALUES (?, ?);", [2, "depois"]);
    });
    expect(await provider.all("SELECT id FROM t;")).toHaveLength(2);
  });

  it("uma escrita CONCORRENTE espera a transacao terminar, em vez de destrui-la", async () => {
    const { provider } = await bancoNovo("concorrente");
    const ordem: string[] = [];

    const transacao = provider.transaction(async (tx) => {
      ordem.push("tx:inicio");
      await tx.run("INSERT INTO t (id, v) VALUES (?, ?);", [1, "da-transacao"]);
      await new Promise((r) => setTimeout(r, 25));
      await tx.run("INSERT INTO t (id, v) VALUES (?, ?);", [2, "da-transacao"]);
      ordem.push("tx:fim");
    });

    // Disparada DURANTE a transacao: sem o mutex, o persist() dela destruiria a
    // transacao aberta e as duas linhas acima se perderiam.
    const concorrente = (async () => {
      await new Promise((r) => setTimeout(r, 5));
      ordem.push("fora:inicio");
      await provider.run("INSERT INTO t (id, v) VALUES (?, ?);", [3, "de-fora"]);
      ordem.push("fora:fim");
    })();

    await Promise.all([transacao, concorrente]);

    expect(ordem.indexOf("tx:fim")).toBeLessThan(ordem.indexOf("fora:fim"));
    const ids = (await provider.all<{ id: number }>("SELECT id FROM t ORDER BY id;")).map((r) => r.id);
    expect(ids).toEqual([1, 2, 3]);
  });

  it("uma transacao que falha nao trava a fila das operacoes seguintes", async () => {
    const { provider } = await bancoNovo("fila-apos-falha");
    await expect(
      provider.transaction(async () => {
        throw new Error("primeira falha");
      })
    ).rejects.toThrow("primeira falha");

    await provider.run("INSERT INTO t (id, v) VALUES (?, ?);", [1, "seguinte"]);
    expect(await provider.all("SELECT id FROM t;")).toHaveLength(1);
  });

  it("transacao aninhada reaproveita a corrente (nao abre uma segunda)", async () => {
    const { provider } = await bancoNovo("aninhada");
    await provider.transaction(async (tx) => {
      await tx.run("INSERT INTO t (id, v) VALUES (?, ?);", [1, "externa"]);
      await tx.transaction(async (tx2) => {
        await tx2.run("INSERT INTO t (id, v) VALUES (?, ?);", [2, "interna"]);
      });
    });
    expect(await provider.all("SELECT id FROM t;")).toHaveLength(2);
  });

  it("a falha da aninhada desfaz TAMBEM a externa — e uma transacao so", async () => {
    const { provider } = await bancoNovo("aninhada-falha");
    await expect(
      provider.transaction(async (tx) => {
        await tx.run("INSERT INTO t (id, v) VALUES (?, ?);", [1, "externa"]);
        await tx.transaction(async () => {
          throw new Error("falha interna");
        });
      })
    ).rejects.toThrow("falha interna");
    expect(await provider.all("SELECT id FROM t;")).toHaveLength(0);
  });
});

describe("runMany", () => {
  it("aplica todos os statements atomicamente", async () => {
    const { provider } = await bancoNovo("runmany");
    await provider.runMany([
      { sql: "INSERT INTO t (id, v) VALUES (?, ?);", params: [1, "a"] },
      { sql: "INSERT INTO t (id, v) VALUES (?, ?);", params: [2, "b"] }
    ]);
    expect(await provider.all("SELECT id FROM t;")).toHaveLength(2);
  });

  it("nao deixa nada quando um statement do meio falha", async () => {
    const { provider } = await bancoNovo("runmany-falha");
    await expect(
      provider.runMany([
        { sql: "INSERT INTO t (id, v) VALUES (?, ?);", params: [1, "a"] },
        { sql: "INSERT INTO nao_existe (x) VALUES (?);", params: [1] }
      ])
    ).rejects.toThrow();
    expect(await provider.all("SELECT id FROM t;")).toHaveLength(0);
  });
});

describe("runIdempotent", () => {
  it("EXIGE prova explicita", async () => {
    const { provider } = await bancoNovo("prova");
    await expect(
      provider.runIdempotent("INSERT INTO t (id, v) VALUES (?, ?);", [1, "x"], undefined as never)
    ).rejects.toMatchObject({ code: "APP_DB_IDEMPOTENCY_PROOF_MISSING" });
  });

  it("executa quando a prova esta presente", async () => {
    const { provider } = await bancoNovo("prova-ok");
    await provider.runIdempotent("INSERT INTO t (id, v) VALUES (?, ?);", [1, "x"], {
      kind: "unique-constraint",
      constraint: "PK_t"
    });
    expect(await provider.all("SELECT id FROM t;")).toHaveLength(1);
  });
});

describe("ciclo de vida", () => {
  it("close() do provider NAO fecha o banco compartilhado", async () => {
    // Durante o corte incremental o mesmo LocalSqlite atende consumidores ja
    // convertidos e consumidores ainda sincronos. Fechar aqui derrubaria os outros.
    const { db, provider } = await bancoNovo("close");
    await provider.close();
    expect(db.estado()).toBe("healthy");
    await provider.run("INSERT INTO t (id, v) VALUES (?, ?);", [1, "ainda-funciona"]);
    expect(await provider.all("SELECT id FROM t;")).toHaveLength(1);
  });

  it("kind identifica o motor — o corte falso fica visivel", async () => {
    const { provider } = await bancoNovo("kind");
    expect(provider.kind).toBe("sqljs");
  });
});

describe("guardas do escopo de transacao no LocalSqlite", () => {
  it("run() direto com escopo aberto e RECUSADO (persistir destruiria a transacao)", async () => {
    const { db } = await bancoNovo("guarda-run");
    db.beginTransactionScope();
    expect(() => db.run("INSERT INTO t (id, v) VALUES (1, 'x');")).toThrow(/escopo de transacao aberto/i);
    db.rollbackTransactionScope();
  });

  it("runSemPersistir() FORA do escopo e recusado (a escrita se perderia)", async () => {
    const { db } = await bancoNovo("guarda-sem-persistir");
    expect(() => db.runSemPersistir("INSERT INTO t (id, v) VALUES (1, 'x');")).toThrow(
      /exige um escopo de transacao aberto/i
    );
  });

  it("escopo aninhado e recusado — o sql.js nao tem transacao aninhada", async () => {
    const { db } = await bancoNovo("guarda-aninhado");
    db.beginTransactionScope();
    expect(() => db.beginTransactionScope()).toThrow(/aninhada/i);
    db.rollbackTransactionScope();
  });

  it("close() com escopo aberto desfaz, e nada do escopo chega ao disco", async () => {
    const { db, caminho } = await bancoNovo("guarda-close");
    db.beginTransactionScope();
    db.runSemPersistir("INSERT INTO t (id, v) VALUES (?, ?);", [1, "nao-confirmado"]);
    db.close();
    abertos.length = 0;

    const reaberto = await LocalSqlite.open(caminho, { writeLock: false, label: "releitura" });
    abertos.push(reaberto);
    expect(reaberto.all("SELECT id FROM t;")).toHaveLength(0);
  });
});
