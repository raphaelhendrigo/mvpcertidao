/**
 * POLITICA ANTI-ENUMERACAO da rota publica (Fase 10, item 4).
 *
 * A consulta ANONIMA aceita apenas CNPJ — identificador que o consulente ja
 * precisa conhecer. Busca por NOME/RAZAO SOCIAL permite varrer a base por
 * aproximacao e descobrir QUEM consta, entao exige sessao autenticada (com
 * identidade registrada em auditoria).
 *
 * Arquivo separado de propositio: o app le o flag na importacao, e o outro
 * arquivo de teste da rota precisa do flag DESLIGADO para exercitar a mecanica
 * de busca por nome.
 */

import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.ENABLE_MOCK_DATA = "true";
process.env.SQLITE_PATH = path.join(
  os.tmpdir(),
  `mvp-antienum-test-${process.pid}-${Date.now()}.sqlite`
);
// Politica de PRODUCAO (padrao): busca por nome exige autenticacao.
process.env.PUBLIC_SEARCH_BY_NAME_REQUIRES_AUTH = "true";

const CNPJ_SEM_PROCESSO = "00000191000191";

type App = Awaited<ReturnType<(typeof import("../app"))["buildApp"]>>;
let app: App;

beforeAll(async () => {
  const { buildApp } = await import("../app");
  app = await buildApp();
});

afterAll(async () => {
  await app.close();
});

async function consultar(payload: Record<string, unknown>) {
  const resposta = await app.inject({
    method: "POST",
    url: "/api/public/certidoes/pj/consultar",
    payload
  });
  return { status: resposta.statusCode, json: resposta.json() as Record<string, never> };
}

describe("rota publica — anti-enumeracao", () => {
  it("PERMITE consulta anonima por CNPJ (o consulente ja conhece o identificador)", async () => {
    const { status } = await consultar({
      cnpj: CNPJ_SEM_PROCESSO,
      modalidade: "NAO_HA_PROCESSO_AUTUADO"
    });
    expect(status).toBe(200);
  });

  it("RECUSA busca anonima por NOME", async () => {
    const { status, json } = await consultar({
      nome: "FUNDACAO EXEMPLO SINTETICA",
      modalidade: "NAO_HA_PROCESSO_AUTUADO"
    });
    expect(status).toBe(401);
    expect((json as unknown as { error: { code: string } }).error.code).toBe("PUBLIC_SEARCH_REQUIRES_AUTH");
  });

  it("RECUSA busca anonima por RAZAO SOCIAL", async () => {
    const { status, json } = await consultar({
      razaoSocial: "EMPRESA EXEMPLO SINTETICA LTDA",
      modalidade: "NAO_HA_PROCESSO_AUTUADO"
    });
    expect(status).toBe(401);
    expect((json as unknown as { error: { code: string } }).error.code).toBe("PUBLIC_SEARCH_REQUIRES_AUTH");
  });

  it("RECUSA tambem quando o nome acompanha um CNPJ (nao ha brecha por combinacao)", async () => {
    const { status } = await consultar({
      cnpj: CNPJ_SEM_PROCESSO,
      nome: "FUNDACAO EXEMPLO SINTETICA",
      modalidade: "NAO_HA_PROCESSO_AUTUADO"
    });
    expect(status).toBe(401);
  });

  it("a recusa NAO revela se o nome existe na base (resposta uniforme)", async () => {
    const a = await consultar({ nome: "NOME QUE CERTAMENTE NAO EXISTE XYZ", modalidade: "NAO_HA_PROCESSO_AUTUADO" });
    const b = await consultar({ nome: "FUNDACAO EXEMPLO SINTETICA", modalidade: "NAO_HA_PROCESSO_AUTUADO" });

    // O `correlationId` e UNICO por requisicao de proposito (liga a resposta ao
    // log). Ele nao carrega informacao sobre a existencia do nome, entao a
    // comparacao de uniformidade o ignora — o resto tem de ser identico.
    const semCorrelacao = (json: Record<string, never>) => {
      const clone = JSON.parse(JSON.stringify(json)) as { error?: Record<string, unknown> };
      if (clone.error) delete clone.error.correlationId;
      return JSON.stringify(clone);
    };

    expect(a.status).toBe(b.status);
    expect(semCorrelacao(a.json)).toBe(semCorrelacao(b.json));
  });
});
