import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { permitidaComSenhaPendente } from "./trocaSenhaPendente";

process.env.ENABLE_MOCK_DATA = "true";
const ARQUIVO = path.join(os.tmpdir(), `troca-senha-guarda-${process.pid}-${Date.now()}.sqlite`);
process.env.SQLITE_PATH = ARQUIVO;

type App = Awaited<ReturnType<(typeof import("../app"))["buildApp"]>>;
let app: App;
let origem = "";
// Senhas de fixture montadas em tempo de execucao: nenhuma senha real no repositorio.
const PROVISORIA = ["provisoria", "fixture", "x9"].join("-");
const DEFINITIVA = ["frase", "longa", "de", "fixture", "segura"].join(" ");

beforeAll(async () => {
  const { buildApp } = await import("../app");
  const { env } = await import("../config/env");
  const { getLocalDb } = await import("../db/sqlite");
  const { hashPassword } = await import("../auth/password");
  origem = env.SECURITY_CORS_ORIGIN.split(",")[0].trim();
  app = await buildApp();
  const db = await getLocalDb(ARQUIVO);
  db.run("INSERT INTO users (username, password_hash, role, can_view_full_cnpj, ativo, deve_trocar_senha) VALUES (?, ?, 'analista', 1, 1, 1)",
    ["fixture-pendente", await hashPassword(PROVISORIA)]);
});
afterAll(async () => { await app.close(); for (const f of [ARQUIVO, `${ARQUIVO}.writelock`]) if (fs.existsSync(f)) fs.unlinkSync(f); });

async function entrar(senha: string): Promise<string> {
  const r = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: origem }, payload: { username: "fixture-pendente", password: senha } });
  expect(r.statusCode).toBe(200);
  return `session=${r.cookies.find(c => c.name === "session")!.value}`;
}
/** Todas as rotas /api registradas no app real, com parametros preenchidos. */
function rotasDaApi(): Array<{ metodo: string; url: string }> {
  const arvore = app.printRoutes({ commonPrefix: false });
  const rotas: Array<{ metodo: string; url: string }> = [];
  for (const linha of arvore.split("\n")) {
    const m = /(\/api\/\S*) \(([A-Z, ]+)\)/.exec(linha);
    if (!m) continue;
    const url = m[1].replace(/:[A-Za-z]+/g, "99999999-9999-4999-8999-999999999999").replace(/\*$/, "x");
    for (const metodo of m[2].split(",").map(s => s.trim()).filter(s => s && s !== "HEAD")) rotas.push({ metodo, url });
  }
  return rotas;
}

describe("guarda global de troca de senha (ADR-024)", () => {
  it("lista minima e explicita", () => {
    expect(permitidaComSenhaPendente("GET", "/api/auth/me")).toBe(true);
    expect(permitidaComSenhaPendente("POST", "/api/auth/senha")).toBe(true);
    expect(permitidaComSenhaPendente("POST", "/api/auth/logout")).toBe(true);
    expect(permitidaComSenhaPendente("GET", "/assets/app.js")).toBe(true);
    expect(permitidaComSenhaPendente("GET", "/api/auth/users")).toBe(false);
    expect(permitidaComSenhaPendente("POST", "/api/auth/me")).toBe(false);
    expect(permitidaComSenhaPendente("GET", "/api/piloto/consolidacao/execucoes?x=1")).toBe(false);
  });

  it("antes da troca toda rota /api do app real responde 403 TROCA_SENHA_PENDENTE, exceto a lista minima", async () => {
    const cookie = await entrar(PROVISORIA);
    const rotas = rotasDaApi();
    expect(rotas.length).toBeGreaterThan(30);
    for (const chave of ["POST /api/piloto/consolidacao/unir", "GET /api/curadoria/situacao", "POST /api/curadoria/provisionamento", "GET /api/auth/users"])
      expect(rotas.some(r => `${r.metodo} ${r.url}` === chave), chave).toBe(true);
    let recusadas = 0;
    for (const { metodo, url } of rotas) {
      if (permitidaComSenhaPendente(metodo, url)) continue;
      const r = await app.inject({ method: metodo as "GET", url, headers: { cookie, origin: origem }, payload: metodo === "GET" ? undefined : {} });
      expect(r.statusCode, `${metodo} ${url}`).toBe(403);
      expect(r.json().error.code, `${metodo} ${url}`).toBe("TROCA_SENHA_PENDENTE");
      recusadas++;
    }
    expect(recusadas).toBeGreaterThan(30);
    const me = await app.inject({ url: "/api/auth/me", headers: { cookie } });
    expect(me.statusCode).toBe(200);expect(me.json().user.deveTrocarSenha).toBe(true);
  });

  it("troca exige politica, encerra sessoes e libera o acesso so com novo login", async () => {
    const cookie = await entrar(PROVISORIA);
    const curta = await app.inject({ method: "POST", url: "/api/auth/senha", headers: { cookie, origin: origem }, payload: { senhaAtual: PROVISORIA, senhaNova: "curta" } });
    expect(curta.statusCode).toBe(400);
    const comum = ["TCM", "SANEADO"].join("");
    for (const proibida of [comum, `${comum}-2026!!`, comum.toLowerCase() + "123456"]) {
      const r = await app.inject({ method: "POST", url: "/api/auth/senha", headers: { cookie, origin: origem }, payload: { senhaAtual: PROVISORIA, senhaNova: proibida } });
      expect(r.statusCode, "provisoria comum nunca vira definitiva").toBe(400);
    }
    const ok = await app.inject({ method: "POST", url: "/api/auth/senha", headers: { cookie, origin: origem }, payload: { senhaAtual: PROVISORIA, senhaNova: DEFINITIVA } });
    expect(ok.statusCode).toBe(200);
    // Regra atual: a troca encerra TODAS as sessoes, inclusive a usada na troca.
    expect((await app.inject({ url: "/api/auth/me", headers: { cookie } })).json().user).toBeNull();
    const nova = await entrar(DEFINITIVA);
    const me = await app.inject({ url: "/api/auth/me", headers: { cookie: nova } });
    expect(me.json().user.deveTrocarSenha).toBe(false);
    const liberada = await app.inject({ url: "/api/auth/users", headers: { cookie: nova } });
    expect(liberada.statusCode).not.toBe(200); // analista nao e admin: recusa vem do RBAC, nao da guarda
    expect(liberada.json().error?.code).not.toBe("TROCA_SENHA_PENDENTE");
  });
});
