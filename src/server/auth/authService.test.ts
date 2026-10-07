/**
 * AUTENTICACAO — convertida ao contrato assincrono.
 *
 * ACHADO AO CONVERTER: nao havia UM teste sequer sobre login, bloqueio por
 * tentativas, sessao expirada ou revogacao. A suite passava inteira com o
 * caminho mais sensivel do sistema sem cobertura nenhuma — e continuaria
 * passando se a conversao tivesse quebrado o login.
 *
 * Estes testes cobrem o comportamento observavel. A prova contra o SQL Server
 * real esta em `npm run corte:dialeto`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LocalSqlite } from "../db/sqlite";
import { createSqlJsProvider } from "../db/appDb/sqljsProvider";
import type { PersistenceProvider } from "../db/appDb/persistenceProvider";
import { hashPassword } from "./password";
import { AuthService } from "./authService";

const caminho = path.join(
  os.tmpdir(),
  `mvp-auth-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`
);

let db: LocalSqlite;
let provider: PersistenceProvider;
let auth: AuthService;
let hashDaSenha: string;

const SENHA = "senha-correta-do-teste";

beforeAll(async () => {
  db = await LocalSqlite.open(caminho, { writeLock: false, label: "teste-auth" });
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL, role TEXT NOT NULL,
      can_view_full_cnpj INTEGER NOT NULL DEFAULT 0,
      failed_attempts INTEGER NOT NULL DEFAULT 0, locked_until TEXT,
      ativo INTEGER NOT NULL DEFAULT 1, deve_trocar_senha INTEGER NOT NULL DEFAULT 0,
      senha_provisoria_expira_em TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  `);
  hashDaSenha = await hashPassword(SENHA);
  provider = createSqlJsProvider(db);
  auth = new AuthService(provider);
});

beforeEach(() => {
  db.run("DELETE FROM sessions;");
  db.run("DELETE FROM users;");
  db.run(
    `INSERT INTO users (id, username, password_hash, role, can_view_full_cnpj, ativo)
     VALUES (1, 'ana', ?, 'analista', 1, 1), (2, 'desabilitada', ?, 'analista', 0, 0);`,
    [hashDaSenha, hashDaSenha]
  );
});

afterAll(() => {
  try {
    db.close();
  } catch {
    /* estado proposital */
  }
  fs.rmSync(caminho, { force: true });
  fs.rmSync(`${caminho}.writelock`, { force: true });
});

describe("senha provisoria com prazo", () => {
  const definir = (deve: number, expira: string | null) =>
    db.run("UPDATE users SET deve_trocar_senha = ?, senha_provisoria_expira_em = ? WHERE id = 1;", [deve, expira]);
  const passado = () => new Date(Date.now() - 60_000).toISOString();
  const futuro = () => new Date(Date.now() + 3_600_000).toISOString();

  it("vencida e nao trocada: login recusado com codigo proprio, sem sessao", async () => {
    definir(1, passado());
    const erro = await auth.login("ana", SENHA).catch((e: Error) => e);
    expect(erro).toMatchObject({ statusCode: 403, code: "SENHA_PROVISORIA_EXPIRADA" });
    expect((erro as Error).message).toMatch(/operador/);
    expect(db.all("SELECT id FROM sessions;")).toHaveLength(0);
  });

  it("senha errada numa provisoria vencida continua INVALID_LOGIN (nao revela o prazo)", async () => {
    definir(1, passado());
    await expect(auth.login("ana", "errada")).rejects.toMatchObject({ code: "INVALID_LOGIN" });
  });

  it("dentro do prazo, sem prazo registrado ou ja trocada: entra", async () => {
    definir(1, futuro());
    await expect(auth.login("ana", SENHA)).resolves.toMatchObject({ user: { deveTrocarSenha: true } });
    definir(1, null);
    await expect(auth.login("ana", SENHA)).resolves.toBeTruthy();
    definir(0, passado());
    await expect(auth.login("ana", SENHA)).resolves.toMatchObject({ user: { deveTrocarSenha: false } });
  });

  it("sessao aberta antes do vencimento deixa de valer quando a provisoria vence", async () => {
    definir(1, futuro());
    const { token } = await auth.login("ana", SENHA);
    expect(await auth.getUserBySessionToken(token)).not.toBeNull();
    definir(1, passado());
    expect(await auth.getUserBySessionToken(token)).toBeNull();
    expect(db.all("SELECT id FROM sessions;")).toHaveLength(0);
  });
});

describe("login", () => {
  it("entra com a senha certa e devolve token, usuario e validade", async () => {
    const r = await auth.login("ana", SENHA);
    expect(r.token).toBeTruthy();
    expect(r.user).toMatchObject({ id: 1, username: "ana", role: "analista", canViewFullCnpj: true });
    expect(new Date(r.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  it("a sessao e gravada com o token HASHEADO, nunca em claro", async () => {
    const r = await auth.login("ana", SENHA);
    const linha = db.get<{ token_hash: string }>("SELECT token_hash FROM sessions;");
    expect(linha?.token_hash).toBeTruthy();
    expect(linha?.token_hash).not.toBe(r.token);
    expect(JSON.stringify(db.all("SELECT token_hash FROM sessions;"))).not.toContain(r.token);
  });

  it("recusa senha errada com a MESMA mensagem de usuario inexistente", async () => {
    // Mensagens diferentes revelariam quais nomes existem.
    const a = await auth.login("ana", "errada").catch((e: Error) => e);
    const b = await auth.login("nao-existe", "qualquer").catch((e: Error) => e);
    expect((a as Error).message).toBe((b as Error).message);
    expect((a as { code?: string }).code).toBe("INVALID_LOGIN");
    expect((b as { code?: string }).code).toBe("INVALID_LOGIN");
  });

  it("senha errada NAO cria sessao", async () => {
    await expect(auth.login("ana", "errada")).rejects.toThrow();
    expect(db.all("SELECT id FROM sessions;")).toHaveLength(0);
  });

  it("conta as tentativas invalidas e BLOQUEIA na quinta", async () => {
    for (let i = 0; i < 4; i += 1) {
      await expect(auth.login("ana", "errada")).rejects.toMatchObject({ code: "INVALID_LOGIN" });
    }
    expect(db.get<{ failed_attempts: number }>("SELECT failed_attempts FROM users WHERE id = 1;")?.failed_attempts).toBe(4);

    await expect(auth.login("ana", "errada")).rejects.toMatchObject({ code: "INVALID_LOGIN" });
    // A partir daqui, ate a senha CERTA e recusada: a conta esta travada.
    await expect(auth.login("ana", SENHA)).rejects.toMatchObject({ code: "USER_LOCKED" });
  });

  it("o acerto zera o contador e libera a trava", async () => {
    await expect(auth.login("ana", "errada")).rejects.toThrow();
    await auth.login("ana", SENHA);
    const u = db.get<{ failed_attempts: number; locked_until: string | null }>(
      "SELECT failed_attempts, locked_until FROM users WHERE id = 1;"
    );
    expect(u?.failed_attempts).toBe(0);
    expect(u?.locked_until).toBeNull();
  });

  it("usuario DESABILITADO recebe 403 proprio, e antes de verificar a senha", async () => {
    const erro = await auth.login("desabilitada", SENHA).catch((e: Error) => e);
    expect((erro as { statusCode?: number }).statusCode).toBe(403);
    expect((erro as { code?: string }).code).toBe("USUARIO_DESABILITADO");
  });

  it("usuario desabilitado nao entra nem com a senha certa", async () => {
    await expect(auth.login("desabilitada", SENHA)).rejects.toMatchObject({ code: "USUARIO_DESABILITADO" });
    expect(db.all("SELECT id FROM sessions;")).toHaveLength(0);
  });

  it("nome de usuario hostil vai como VALOR, nunca como SQL", async () => {
    await expect(auth.login("'; DROP TABLE users; --", "x")).rejects.toMatchObject({ code: "INVALID_LOGIN" });
    expect(db.all("SELECT id FROM users;")).toHaveLength(2); // a tabela continua la
  });
});

describe("sessao", () => {
  it("o token valido resolve o usuario", async () => {
    const { token } = await auth.login("ana", SENHA);
    expect(await auth.getUserBySessionToken(token)).toMatchObject({ id: 1, username: "ana" });
  });

  it("token ausente, vazio ou desconhecido devolve null", async () => {
    expect(await auth.getUserBySessionToken(undefined)).toBeNull();
    expect(await auth.getUserBySessionToken("")).toBeNull();
    expect(await auth.getUserBySessionToken("token-que-nunca-existiu")).toBeNull();
  });

  it("sessao EXPIRADA devolve null e a linha e removida", async () => {
    const { token } = await auth.login("ana", SENHA);
    db.run("UPDATE sessions SET expires_at = ?;", [new Date(Date.now() - 60_000).toISOString()]);

    expect(await auth.getUserBySessionToken(token)).toBeNull();
    expect(db.all("SELECT id FROM sessions;")).toHaveLength(0);
  });

  it("desabilitar o usuario invalida a sessao JA ABERTA, na hora", async () => {
    const { token } = await auth.login("ana", SENHA);
    expect(await auth.getUserBySessionToken(token)).not.toBeNull();

    db.run("UPDATE users SET ativo = 0 WHERE id = 1;");
    expect(await auth.getUserBySessionToken(token)).toBeNull();
    expect(db.all("SELECT id FROM sessions;")).toHaveLength(0);
  });

  it("logout remove a sessao e o token deixa de valer", async () => {
    const { token } = await auth.login("ana", SENHA);
    await auth.logout(token);
    expect(await auth.getUserBySessionToken(token)).toBeNull();
  });

  it("logout de token desconhecido nao derruba a sessao de outro", async () => {
    const { token } = await auth.login("ana", SENHA);
    await auth.logout("token-alheio");
    expect(await auth.getUserBySessionToken(token)).not.toBeNull();
  });

  it("duas sessoes do MESMO usuario coexistem e sao independentes", async () => {
    const a = await auth.login("ana", SENHA);
    const b = await auth.login("ana", SENHA);
    expect(a.token).not.toBe(b.token);

    await auth.logout(a.token);
    expect(await auth.getUserBySessionToken(a.token)).toBeNull();
    expect(await auth.getUserBySessionToken(b.token)).not.toBeNull();
  });
});

describe("usuarios", () => {
  it("listUsers ordena por nome e NAO devolve o hash da senha", async () => {
    const lista = await auth.listUsers();
    expect(lista.map((u) => u.username)).toEqual(["ana", "desabilitada"]);
    expect(JSON.stringify(lista)).not.toContain(hashDaSenha);
    expect(JSON.stringify(lista)).not.toContain("password");
  });

  it("listUsers reflete ativo e deveTrocarSenha", async () => {
    const lista = await auth.listUsers();
    expect(lista.find((u) => u.username === "ana")?.ativo).toBe(true);
    expect(lista.find((u) => u.username === "desabilitada")?.ativo).toBe(false);
  });

  it("createUser grava a senha HASHEADA e devolve o usuario", async () => {
    const criado = await auth.createUser({ username: "bia", password: "outra-senha-longa", role: "visualizador" });
    expect(criado).toMatchObject({ username: "bia", role: "visualizador", canViewFullCnpj: false });

    const linha = db.get<{ password_hash: string }>("SELECT password_hash FROM users WHERE username = 'bia';");
    expect(linha?.password_hash).toBeTruthy();
    expect(linha?.password_hash).not.toBe("outra-senha-longa");
  });

  it("o usuario criado consegue entrar com a senha informada", async () => {
    await auth.createUser({ username: "bia", password: "outra-senha-longa", role: "visualizador" });
    await expect(auth.login("bia", "outra-senha-longa")).resolves.toMatchObject({ user: { username: "bia" } });
  });
});

describe("senhaConfere", () => {
  it("confere a senha atual sem contar tentativa invalida", async () => {
    expect(await auth.senhaConfere(1, SENHA)).toBe(true);
    expect(await auth.senhaConfere(1, "errada")).toBe(false);
    // Errar a PROPRIA senha atual, ja autenticado, nao pode travar a conta.
    expect(db.get<{ failed_attempts: number }>("SELECT failed_attempts FROM users WHERE id = 1;")?.failed_attempts).toBe(0);
  });

  it("usuario inexistente devolve false, sem lancar", async () => {
    expect(await auth.senhaConfere(9999, SENHA)).toBe(false);
  });
});
