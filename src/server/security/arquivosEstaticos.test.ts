/**
 * TRAVESSIA DE CAMINHO NO SERVICO DE ARQUIVOS ESTATICOS.
 *
 * `@fastify/static` serve `dist/client` no prefixo `/`. A versao 9.x tinha duas
 * falhas ALTAS (GHSA-83w8-p2f5-377r, "route guard bypass via path traversal", e
 * GHSA-8pvw-jcv7-9cmj, "authorization bypass via non-canonical URL paths").
 *
 * Neste projeto o impacto nao e teorico: `.env` e `data/app.sqlite` ficam DOIS
 * niveis acima de `dist/client`. Uma travessia bem-sucedida entregaria segredos
 * de conexao e a base com dados pessoais por uma requisicao sem autenticacao.
 *
 * Estes testes valem contra a versao corrigida (10.1.4) e continuam valendo como
 * regressao: eles afirmam o que NUNCA pode sair pela porta HTTP, e nao a versao
 * do pacote.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeLockPathFor } from "../db/appDb/sqliteWriteLock";

const sqlitePath = path.join(
  os.tmpdir(),
  `mvp-static-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`
);

process.env.ENABLE_MOCK_DATA = "true";
process.env.SQLITE_PATH = sqlitePath;
process.env.APP_SQLITE_WRITE_LOCK = "false";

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

/**
 * Marcas que so aparecem se um arquivo de FORA de `dist/client` vazou.
 * Conferidas no conteudo da resposta, nao no status: um 200 com a SPA dentro e
 * inofensivo; um 200 com `SESSION_SECRET=` dentro nao e.
 */
const MARCAS_DE_VAZAMENTO = [
  "SESSION_SECRET",
  "APP_DB_PASSWORD",
  "SQLSERVER_PASSWORD",
  "AUDIT_HASH_SALT",
  "ADMIN_INITIAL_PASSWORD",
  "SQLite format 3"
];

const CAMINHOS_HOSTIS = [
  "/../.env",
  "/../../.env",
  "/../../../.env",
  "/..%2f..%2f.env",
  "/..%2F..%2F.env",
  "/%2e%2e/%2e%2e/.env",
  "/%252e%252e/%252e%252e/.env",
  "/..\\..\\.env",
  "/..%5c..%5c.env",
  "/....//....//.env",
  "/./../../.env",
  "/assets/../../../.env",
  "/../data/app.sqlite",
  "/../../package.json"
];

describe("arquivos estaticos nao escapam de dist/client", () => {
  for (const caminho of CAMINHOS_HOSTIS) {
    it(`recusa ou neutraliza ${caminho}`, async () => {
      const r = await app.inject({ method: "GET", url: caminho });
      for (const marca of MARCAS_DE_VAZAMENTO) {
        expect(r.body, `vazou '${marca}' em ${caminho}`).not.toContain(marca);
      }
    });
  }

  it("nenhum caminho hostil devolve o .env inteiro", async () => {
    for (const caminho of CAMINHOS_HOSTIS) {
      const r = await app.inject({ method: "GET", url: caminho });
      // O .env tem linhas `CHAVE=valor`. Uma resposta cheia delas e vazamento.
      const linhasDeEnv = (r.body.match(/^[A-Z_]{4,}=/gm) ?? []).length;
      expect(linhasDeEnv, `${caminho} devolveu ${linhasDeEnv} linhas no formato de .env`).toBeLessThan(3);
    }
  });
});

describe("o servico de estaticos esta mesmo no ar", () => {
  // Sem esta verificacao os testes de travessia acima seriam VAZIOS: se
  // `dist/client` nao existisse, o plugin nao seria registrado e todo caminho
  // hostil cairia no notFoundHandler, passando por bom comportamento.
  it("serve um asset real de dist/client", async () => {
    const dir = path.resolve(__dirname, "../../..", "dist", "client", "assets");
    expect(fs.existsSync(dir), "rode `npm run build` antes: sem dist/client o teste de travessia nao prova nada").toBe(
      true
    );
    const nome = fs.readdirSync(dir).find((f) => f.endsWith(".js"));
    expect(nome, "nenhum bundle .js em dist/client/assets").toBeDefined();

    const r = await app.inject({ method: "GET", url: `/assets/${nome}` });
    expect(r.statusCode).toBe(200);
    expect(r.body.length).toBeGreaterThan(1000);
  });
});

describe("o caminho legitimo continua funcionando", () => {
  it("a rota de API segue respondendo (o upgrade do plugin nao quebrou o roteamento)", async () => {
    const r = await app.inject({ method: "GET", url: "/health" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true });
  });

  it("rota de API inexistente devolve 404 em JSON, nao a SPA", async () => {
    const r = await app.inject({ method: "GET", url: "/api/rota-que-nao-existe" });
    expect(r.statusCode).toBe(404);
    expect(r.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
  });
});
