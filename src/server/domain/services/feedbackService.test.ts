/**
 * FEEDBACK — primeiro consumidor de NEGOCIO convertido ao contrato assincrono.
 *
 * Nao havia teste nenhum sobre este servico antes da conversao. Estes cobrem o
 * comportamento observavel; a prova contra o SQL Server REAL esta no gate
 * `npm run corte:dialeto`, porque a suite e hermetica de proposito.
 *
 * O ponto que mais importa: `saveUserFeedback` devolve o id vindo do OUTPUT da
 * PROPRIA escrita. A versao anterior fazia `INSERT` e depois
 * `SELECT last_insert_rowid()` -- duas operacoes, a segunda sujeita a retry.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LocalSqlite } from "../../db/sqlite";
import { createSqlJsProvider } from "../../db/appDb/sqljsProvider";
import {
  __resetPersistenceProviderForTests,
  __setPersistenceProviderForTests
} from "../../db/appDb/providerResolver";
import type { AuthUser } from "../../auth/rbac";
import { listFeedback, saveSuggestion, saveUserFeedback } from "./feedbackService";

const caminho = path.join(
  os.tmpdir(),
  `mvp-feedback-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`
);

let db: LocalSqlite;

const usuario = (id: number, username = "analista.teste"): AuthUser =>
  ({ id, username, role: "analista" }) as unknown as AuthUser;

beforeAll(async () => {
  db = await LocalSqlite.open(caminho, { writeLock: false, label: "teste-feedback" });
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE
    );
    CREATE TABLE feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      cnpj_hash TEXT,
      cnpj_masked TEXT,
      type TEXT NOT NULL,
      observation TEXT,
      status TEXT NOT NULL DEFAULT 'novo',
      class_returned TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE suggestions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'novo',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  db.run("INSERT INTO users (id, username) VALUES (?, ?);", [7, "analista.teste"]);
  __setPersistenceProviderForTests(createSqlJsProvider(db));
});

beforeEach(() => {
  db.run("DELETE FROM feedback;");
  db.run("DELETE FROM suggestions;");
});

afterAll(() => {
  __resetPersistenceProviderForTests();
  try {
    db.close();
  } catch {
    /* o teste pode ter deixado estado proposital */
  }
  fs.rmSync(caminho, { force: true });
  fs.rmSync(`${caminho}.writelock`, { force: true });
});

describe("saveUserFeedback", () => {
  it("grava e devolve o id da PROPRIA escrita", async () => {
    const r = await saveUserFeedback(usuario(7), { type: "falso_positivo", observation: "obs" });
    expect(typeof r.id).toBe("number");
    expect(r.status).toBe("novo");

    const gravado = db.get<{ id: number; type: string }>("SELECT id, type FROM feedback;");
    expect(gravado?.id).toBe(r.id);
    expect(gravado?.type).toBe("falso_positivo");
  });

  it("ids de escritas seguidas nao se repetem nem se cruzam", async () => {
    const a = await saveUserFeedback(usuario(7), { type: "falso_positivo" });
    const b = await saveUserFeedback(usuario(7), { type: "falso_negativo" });
    expect(a.id).not.toBe(b.id);

    const tipoDeA = db.get<{ type: string }>("SELECT type FROM feedback WHERE id = ?;", [a.id as number]);
    expect(tipoDeA?.type).toBe("falso_positivo");
  });

  it("escritas CONCORRENTES nao trocam os ids entre si", async () => {
    // O motivo de existir o OUTPUT: com leitura separada, uma releitura podia
    // devolver o id de outra escrita. Aqui cada retorno tem de bater com o
    // proprio tipo.
    const tipos = ["classificacao_correta", "falso_positivo", "falso_negativo", "ajustar_regra"] as const;
    const criados = await Promise.all(tipos.map((type) => saveUserFeedback(usuario(7), { type })));

    for (let i = 0; i < tipos.length; i += 1) {
      const linha = db.get<{ type: string }>("SELECT type FROM feedback WHERE id = ?;", [criados[i].id as number]);
      expect(linha?.type, `o id devolvido na posicao ${i} aponta para outro feedback`).toBe(tipos[i]);
    }
    expect(new Set(criados.map((c) => c.id)).size).toBe(tipos.length);
  });

  it("sem CNPJ, hash e mascara ficam nulos (nao string vazia)", async () => {
    await saveUserFeedback(usuario(7), { type: "ajustar_regra" });
    const l = db.get<{ cnpj_hash: string | null; cnpj_masked: string | null }>(
      "SELECT cnpj_hash, cnpj_masked FROM feedback;"
    );
    expect(l?.cnpj_hash).toBeNull();
    expect(l?.cnpj_masked).toBeNull();
  });

  it("com CNPJ, grava o hash pseudonimizado e a mascara — nunca o CNPJ cru", async () => {
    const cnpj = "99.970.013/0001-50";
    await saveUserFeedback(usuario(7), { type: "falso_positivo", cnpj });
    const l = db.get<{ cnpj_hash: string; cnpj_masked: string }>("SELECT cnpj_hash, cnpj_masked FROM feedback;");

    expect(l?.cnpj_hash).toBeTruthy();
    expect(l?.cnpj_hash).not.toContain("99970013000150");
    expect(l?.cnpj_masked).not.toBe("99970013000150");
    const tudo = JSON.stringify(db.all("SELECT cnpj_hash, cnpj_masked, observation FROM feedback;"));
    expect(tudo).not.toContain("99970013000150");
  });
});

describe("saveSuggestion", () => {
  it("grava e devolve id e status", async () => {
    const r = await saveSuggestion(usuario(7), { title: "titulo", description: "descricao" });
    expect(typeof r.id).toBe("number");
    expect(r.status).toBe("novo");
    expect(db.get<{ title: string }>("SELECT title FROM suggestions;")?.title).toBe("titulo");
  });
});

describe("listFeedback", () => {
  it("traz o username por juncao e ordena do mais recente para o mais antigo", async () => {
    db.run(
      `INSERT INTO feedback (user_id, type, status, created_at) VALUES
        (7, 'falso_positivo', 'novo', '2026-01-01T00:00:00Z'),
        (7, 'falso_negativo', 'novo', '2026-06-01T00:00:00Z');`
    );
    const linhas = (await listFeedback()) as Array<{ type: string; username: string }>;
    expect(linhas).toHaveLength(2);
    expect(linhas[0].type).toBe("falso_negativo"); // mais recente primeiro
    expect(linhas[0].username).toBe("analista.teste");
  });

  it("feedback sem usuario aparece com username nulo (LEFT JOIN), nao some", async () => {
    db.run("INSERT INTO feedback (user_id, type) VALUES (NULL, 'ajustar_regra');");
    const linhas = (await listFeedback()) as Array<{ username: string | null }>;
    expect(linhas).toHaveLength(1);
    expect(linhas[0].username).toBeNull();
  });

  it("respeita o teto de 200 — o cliente nao define carga", async () => {
    const valores = Array.from({ length: 205 }, () => "(7, 'falso_positivo')").join(",");
    db.run(`INSERT INTO feedback (user_id, type) VALUES ${valores};`);
    expect(await listFeedback()).toHaveLength(200);
  });

  it("nao devolve o hash do CNPJ na listagem, so a mascara", async () => {
    db.run("INSERT INTO feedback (user_id, type, cnpj_hash, cnpj_masked) VALUES (7, 'x', 'HASH', '**.345.678/****-95');");
    const linhas = (await listFeedback()) as Array<Record<string, unknown>>;
    expect(JSON.stringify(linhas)).not.toContain("HASH");
    expect(JSON.stringify(linhas)).toContain("**.345.678/****-95");
  });
});
