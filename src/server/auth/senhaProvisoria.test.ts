import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { aplicarPrazoSemRetroatividade } from "../db/migrations";
import { LocalSqlite } from "../db/sqlite";
import { expiracaoSenhaProvisoria, senhaProvisoriaExpirada } from "./senhaProvisoria";

describe("prazo da senha provisoria", () => {
  const agora = new Date("2026-10-07T20:00:00.000Z");

  it("72 h a partir da definicao; so expira quem ainda deve trocar", () => {
    const limite = expiracaoSenhaProvisoria(agora, 72);
    expect(limite).toBe("2026-10-10T20:00:00.000Z");
    expect(senhaProvisoriaExpirada({ deveTrocarSenha: true, expiraEm: limite }, new Date("2026-10-10T19:59:59.000Z"))).toBe(false);
    expect(senhaProvisoriaExpirada({ deveTrocarSenha: true, expiraEm: limite }, new Date("2026-10-10T20:00:00.000Z"))).toBe(true);
    expect(senhaProvisoriaExpirada({ deveTrocarSenha: false, expiraEm: limite }, new Date("2026-12-01T00:00:00.000Z"))).toBe(false);
    expect(senhaProvisoriaExpirada({ deveTrocarSenha: true, expiraEm: null }, new Date("2030-01-01T00:00:00.000Z"))).toBe(false);
  });

  it("sem bloqueio retroativo: conta antiga ganha o prazo a partir de agora, uma vez so", async () => {
    const caminho = path.join(os.tmpdir(), `mvp-prazo-${process.pid}-${Date.now()}.sqlite`);
    const db = await LocalSqlite.open(caminho, { writeLock: false, label: "teste-prazo" });
    try {
      db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, deve_trocar_senha INTEGER NOT NULL DEFAULT 0, senha_provisoria_expira_em TEXT);
        INSERT INTO users VALUES (1, 'pendente-antiga', 1, NULL), (2, 'ja-trocou', 0, NULL), (3, 'com-prazo', 1, '2026-10-08T00:00:00.000Z');`);
      expect(aplicarPrazoSemRetroatividade(db, agora, 72)).toBe(1);
      const linhas = db.all<{ id: number; senha_provisoria_expira_em: string | null }>("SELECT id, senha_provisoria_expira_em FROM users ORDER BY id");
      expect(linhas.map((l) => l.senha_provisoria_expira_em)).toEqual(["2026-10-10T20:00:00.000Z", null, "2026-10-08T00:00:00.000Z"]);
      // Segunda partida, dias depois: nada muda (o prazo não é renovado).
      expect(aplicarPrazoSemRetroatividade(db, new Date("2026-10-12T00:00:00.000Z"), 72)).toBe(0);
      expect(db.get<{ v: string }>("SELECT senha_provisoria_expira_em AS v FROM users WHERE id = 1")?.v).toBe("2026-10-10T20:00:00.000Z");
    } finally {
      db.close();
      fs.rmSync(caminho, { force: true });
    }
  });
});
