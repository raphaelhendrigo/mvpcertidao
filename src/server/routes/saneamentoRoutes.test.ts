import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.ENABLE_MOCK_DATA = "true";
process.env.SQLITE_PATH = path.join(os.tmpdir(), `saneamento-routes-test-${process.pid}-${Date.now()}.sqlite`);

type App = Awaited<ReturnType<(typeof import("../app"))["buildApp"]>>;
let app: App;

beforeAll(async () => {
  const { buildApp } = await import("../app");
  app = await buildApp();
});

afterAll(async () => {
  await app.close();
});

describe("rotas admin de saneamento — cenario 18 (protecao)", () => {
  const rotasGet = [
    "/api/admin/saneamento/status",
    "/api/admin/saneamento/metrics",
    "/api/admin/saneamento/runs",
    "/api/admin/saneamento/revisao-manual",
    "/api/admin/saneamento/export"
  ];

  it("todas as rotas GET exigem admin (403 sem sessao)", async () => {
    for (const url of rotasGet) {
      const resposta = await app.inject({ method: "GET", url });
      expect(resposta.statusCode, url).toBe(403);
    }
  });

  it("POST /run exige admin (403 sem sessao)", async () => {
    const resposta = await app.inject({
      method: "POST",
      url: "/api/admin/saneamento/run",
      payload: { notas: "tentativa sem login" }
    });
    expect(resposta.statusCode).toBe(403);
  });

  it("a pagina publica de certidoes continua respondendo sem login (cenario 11 dos criterios)", async () => {
    const resposta = await app.inject({
      method: "POST",
      url: "/api/public/certidoes/pj/consultar",
      payload: { cnpj: "99980090000191", modalidade: "NAO_HA_PROCESSO_AUTUADO" }
    });
    expect(resposta.statusCode).toBe(200);
    const json = resposta.json();
    expect(json.classe).toBe("PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES");
    expect(json.decisaoAutomatica).toBe("ABSTER");
    expect(json.podeGerarPrevia).toBe(false);
  });
});
