import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

// Modo mock + SQLite isolado + camada saneada LIGADA, definidos ANTES dos
// imports do app (dotenv nao sobrescreve variaveis ja definidas).
process.env.ENABLE_MOCK_DATA = "true";
process.env.ENABLE_SANEAMENTO_LAYER = "true";
process.env.SQLITE_PATH = path.join(os.tmpdir(), `saneamento-service-test-${process.pid}-${Date.now()}.sqlite`);

let executarSaneamento: (typeof import("./saneamentoService"))["executarSaneamento"];
let resolverModoExecucao: (typeof import("./saneamentoService"))["resolverModoExecucao"];
let obterStatusSaneamento: (typeof import("./saneamentoService"))["obterStatusSaneamento"];
let obterMetricasSaneamento: (typeof import("./saneamentoService"))["obterMetricasSaneamento"];
let listarRevisaoManualSaneamento: (typeof import("./saneamentoService"))["listarRevisaoManualSaneamento"];
let consultarCamadaSaneada: (typeof import("./saneamentoService"))["consultarCamadaSaneada"];
let consultarCertidaoPj: (typeof import("../services/pjCertidaoService"))["consultarCertidaoPj"];
let hashCnpj: (typeof import("../cnpj"))["hashCnpj"];
let envSalt = "";

beforeAll(async () => {
  const { migrateLocalDb } = await import("../../db/migrations");
  const { getLocalDb } = await import("../../db/sqlite");
  const { env } = await import("../../config/env");
  await migrateLocalDb(await getLocalDb(env.SQLITE_PATH));
  envSalt = env.AUDIT_HASH_SALT;
  ({
    executarSaneamento,
    resolverModoExecucao,
    obterStatusSaneamento,
    obterMetricasSaneamento,
    listarRevisaoManualSaneamento,
    consultarCamadaSaneada
  } = await import("./saneamentoService"));
  ({ consultarCertidaoPj } = await import("../services/pjCertidaoService"));
  ({ hashCnpj } = await import("../cnpj"));
});

describe("saneamentoService — execucao em mock (cenario 19)", () => {
  it("resolve modo mock quando ENABLE_MOCK_DATA=true", () => {
    expect(resolverModoExecucao()).toBe("mock");
  });

  it("executa run mock, grava canonicas, metricas e fila de revisao no SQLite local", async () => {
    const resultado = await executarSaneamento({ maxRows: 10, notas: "teste unitario" });
    expect(resultado.run.status).toBe("concluido");
    expect(resultado.run.mode).toBe("mock");
    expect(resultado.run.totalRecords).toBe(10);
    expect(resultado.run.totalErrors).toBe(0);

    const status = await obterStatusSaneamento();
    expect(status.ultimoRun?.id).toBe(resultado.run.id);

    const { metricas } = await obterMetricasSaneamento(resultado.run.id);
    const porChave = Object.fromEntries(metricas.map((m) => [m.metricKey, Number(m.metricValue)]));
    expect(porChave.entidades_total).toBe(10);
    expect(porChave.cnpj_invalido).toBeGreaterThan(0);
    expect(porChave.cadastro_sem_cnpj).toBeGreaterThan(0);
    expect(porChave.possivel_pj_como_pf).toBeGreaterThan(0);
    expect(porChave.irregular_transito_8_anos).toBeGreaterThan(0);
    expect(porChave.candidato_certidao_1).toBeGreaterThan(0);
    expect(porChave.revisao_manual).toBeGreaterThan(0);

    const revisao = await listarRevisaoManualSaneamento(resultado.run.id);
    expect(revisao.itens.length).toBeGreaterThan(0);
    // fila mascarada: nunca CNPJ completo
    expect(JSON.stringify(revisao.itens)).not.toMatch(/\b\d{14}\b/);
  });

  it("camada saneada localiza canonica por hash e nunca retorna CNPJ completo", async () => {
    const lookup = await consultarCamadaSaneada(hashCnpj("11444777000161", envSalt));
    expect(lookup).not.toBeNull();
    expect(lookup?.classeCertidao1).toBe("CANDIDATO_AUTOMACAO_CERTIDAO_1");
    expect(JSON.stringify(lookup)).not.toContain("11444777000161");
  });
});

describe("feature flag ENABLE_SANEAMENTO_LAYER (cenario 20)", () => {
  it("certidao PJ responde pela camada saneada quando ha hit (origem=saneamento, com run_id)", async () => {
    const resposta = await consultarCertidaoPj({ cnpj: "11.444.777/0001-61", modalidade: "NAO_HA_PROCESSO_AUTUADO" });
    expect(resposta.origemConsulta).toBe("saneamento");
    expect(resposta.saneamentoRunId).toBeTruthy();
    expect(resposta.saneamentoVersao).toMatch(/-san-/);
    expect(resposta.classe).toBe("PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA");
    expect(resposta.avisos.join(" ")).toContain("Camada de saneamento em validacao");
  });

  it("bloqueio do modelo 2 vindo da camada saneada", async () => {
    const resposta = await consultarCertidaoPj({ cnpj: "45.723.174/0001-10", modalidade: "IRREGULAR_TRANSITO_8_ANOS" });
    expect(resposta.origemConsulta).toBe("saneamento");
    expect(resposta.classe).toBe("PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(resposta.podeGerarPrevia).toBe(false);
    expect(resposta.requerValidacaoManual).toBe(true);
  });

  it("CNPJ fora da camada cai em fallback registrado para consulta direta", async () => {
    const resposta = await consultarCertidaoPj({ cnpj: "00000191000191", modalidade: "NAO_HA_PROCESSO_AUTUADO" });
    expect(resposta.origemConsulta).not.toBe("saneamento");
    expect(resposta.saneamentoRunId).toBeNull();
    expect(resposta.avisos.join(" ")).toContain("fallback registrado");
  });

  it("busca que inclui NOME nao usa a camada saneada (vai direto)", async () => {
    const resposta = await consultarCertidaoPj({
      cnpj: "11.444.777/0001-61",
      nome: "Empresa Limpa Ltda",
      modalidade: "NAO_HA_PROCESSO_AUTUADO"
    });
    expect(resposta.origemConsulta).not.toBe("saneamento");
  });
});
