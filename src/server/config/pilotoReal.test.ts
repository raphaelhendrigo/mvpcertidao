import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AMBIENTE_PILOTO,
  FORMATO_MANIFESTO,
  avaliarConfiguracaoPiloto,
  hashDaListaDeArquivos,
  lerCommitDoBuild,
  lerManifesto,
  manifestoSchema,
  sha256Arquivo,
  verificarArquivosDaRelease,
  type EnvPiloto,
  type ManifestoPiloto
} from "./pilotoReal";
import { resolverModoFonte } from "../domain/fonte/contratoFonte";
import { avaliarPedidoExecucao } from "../domain/curadoria/execucaoDeteccao";
import { deveOcultarPrimeiroVoto, exigeDoisUsuarios, FILAS_CURADORIA } from "../domain/curadoria/politicaDuplaRevisao";
import { decidirRotaNoPiloto, cabecalhosDoPiloto } from "../security/pilotoRealSeguranca";
import { avaliarJanelaSessao, SESSAO_TETO_ABSOLUTO_HORAS } from "../auth/authService";
import { prefixoImpersonacao } from "../db/appDb/sqlServerProvider";

const COMMIT = "a".repeat(40);

function envOk(extra: Partial<EnvPiloto> = {}): EnvPiloto {
  return {
    PILOTO_REAL_HABILITADO: true,
    APP_ENV: AMBIENTE_PILOTO,
    APP_PORT: 8099,
    APP_DB_DATABASE: "mvp_certidoes_piloto_real_202609",
    APP_DB_EXECUTAR_COMO_USUARIO: "piloto_runtime",
    APP_DB_OPERATION_MODE: "runtime",
    APP_PERSISTENCE_PROVIDER: "sqljs",
    PILOTO_SNAPSHOT_ID: "SNAPREAL-20260923-F4002A2B",
    PILOTO_SNAPSHOT_BANCO: "",
    SQLSERVER_HOST: "",
    SQLSERVER_DATABASE: "",
    SQLITE_PATH: path.join(os.tmpdir(), "piloto", "piloto.sqlite"),
    CURADORIA_ENABLED: true,
    ENABLE_REAL_DB: false,
    ENABLE_MOCK_DATA: false,
    ENABLE_SANEAMENTO_LAYER: false,
    ENABLE_CNPJ_RECEITA_VALIDATION: false,
    ENABLE_FINANCIAL_SOURCES: false,
    FONTE_MODO: "snapshot_real",
    PILOTO_EXPORTACAO_HABILITADA: false,
    SESSION_INATIVIDADE_MINUTOS: 30,
    NO_ENTITY_MATCH_POLICY: "ABSTER",
    EMISSAO_CNPJ_HABILITADA: false,
    EMISSAO_RFB_ESPELHO_HABILITADO: false,
    RFB_BASE_LOCAL_BANCO: "",
    CERTIDAO_VALIDADE_OFICIAL: false,
    EMISSAO_SEM_CADASTRO_AUTOMATICA: false,
    ...extra
  };
}

function manifesto(extra: Partial<ManifestoPiloto> = {}): ManifestoPiloto {
  const arquivos = { "dist/server/index.js": "b".repeat(64) };
  return {
    formato: FORMATO_MANIFESTO,
    commit: COMMIT,
    branch: "feat/x",
    geradoEm: "2026-09-24T00:00:00Z",
    node: "v24",
    npm: "11",
    lockfileSha256: "c".repeat(64),
    ambiente: AMBIENTE_PILOTO,
    porta: 8099,
    host: "0.0.0.0",
    bancoPiloto: "mvp_certidoes_piloto_real_202609",
    usuarioRuntime: "piloto_runtime",
    snapshotId: "SNAPREAL-20260923-F4002A2B",
    snapshotBanco: "mvp_certidoes_snapshot_real_20260923",
    snapshotDataCorte: "2026-07-14T16:20:01.193Z",
    snapshotColetadoEm: "2026-09-23T11:41:02.569Z",
    inventarioHashAplicavel: "d".repeat(64),
    flags: {
      CURADORIA_ENABLED: true,
      ENABLE_REAL_DB: false,
      ENABLE_MOCK_DATA: false,
      ENABLE_SANEAMENTO_LAYER: false,
      ENABLE_CNPJ_RECEITA_VALIDATION: false,
      ENABLE_FINANCIAL_SOURCES: false,
      APP_PERSISTENCE_PROVIDER: "sqljs",
      FONTE_MODO: "snapshot_real",
      PILOTO_EXPORTACAO_HABILITADA: false,
      SESSION_INATIVIDADE_MINUTOS: 30,
      NO_ENTITY_MATCH_POLICY: "ABSTER",
      APP_DB_OPERATION_MODE: "runtime",
      EMISSAO_CNPJ_HABILITADA: false,
      EMISSAO_RFB_ESPELHO_HABILITADO: false,
      RFB_BASE_LOCAL_BANCO: "",
      CERTIDAO_VALIDADE_OFICIAL: false,
      EMISSAO_SEM_CADASTRO_AUTOMATICA: false
    },
    arquivos,
    arquivosHash: hashDaListaDeArquivos(arquivos),
    ...extra
  };
}

describe("guarda do piloto contra o manifesto", () => {
  it("configuracao conforme passa", () => {
    expect(avaliarConfiguracaoPiloto(envOk(), manifesto(), COMMIT)).toEqual([]);
  });

  it("piloto desligado nao avalia nada", () => {
    expect(avaliarConfiguracaoPiloto(envOk({ PILOTO_REAL_HABILITADO: false, APP_DB_DATABASE: "etcm" }), null, null)).toEqual([]);
  });

  it.each([
    ["banco lab", { APP_DB_DATABASE: "mvp_certidoes_lab" }, "PILOTO_BANCO_PROIBIDO"],
    ["banco de ensaio", { APP_DB_DATABASE: "mvp_certidoes_ensaio_vazio" }, "PILOTO_BANCO_PROIBIDO"],
    ["snapshot-base como banco de trabalho", { APP_DB_DATABASE: "mvp_certidoes_snapshot_real_20260923" }, "PILOTO_BANCO_PROIBIDO"],
    ["conexao com a replica", { SQLSERVER_HOST: "algum-host" }, "PILOTO_COM_CONEXAO_ETCM"],
    ["runtime lendo o snapshot", { PILOTO_SNAPSHOT_BANCO: "mvp_certidoes_snapshot_real_20260923" }, "RUNTIME_COM_ACESSO_AO_SNAPSHOT"],
    ["sem usuario restrito", { APP_DB_EXECUTAR_COMO_USUARIO: "" }, "PILOTO_SEM_USUARIO_RESTRITO"],
    ["porta divergente", { APP_PORT: 8081 }, "PILOTO_PORTA_DIVERGENTE"],
    ["exportacao ligada", { PILOTO_EXPORTACAO_HABILITADA: true }, "PILOTO_FLAG_DIVERGENTE"],
    ["receita ligada (API externa)", { ENABLE_CNPJ_RECEITA_VALIDATION: true }, "PILOTO_FLAG_DIVERGENTE"],
    ["fonte replica", { FONTE_MODO: "replica" }, "PILOTO_FLAG_DIVERGENTE"],
    ["sqlite do servico antigo", { SQLITE_PATH: "C:\\Users\\x\\mvp-certidoes-etcm\\data\\app.sqlite" }, "PILOTO_SQLITE_DO_SERVICO_ANTIGO"]
  ])("recusa %s", (_nome, extra, codigo) => {
    const f = avaliarConfiguracaoPiloto(envOk(extra as Partial<EnvPiloto>), manifesto(), COMMIT);
    expect(f.map((x) => x.codigo)).toContain(codigo);
  });

  it("recusa build de outro commit e build sem identidade", () => {
    expect(avaliarConfiguracaoPiloto(envOk(), manifesto(), "e".repeat(40)).map((x) => x.codigo)).toContain("PILOTO_COMMIT_DIVERGENTE");
    expect(avaliarConfiguracaoPiloto(envOk(), manifesto(), null).map((x) => x.codigo)).toContain("PILOTO_BUILD_SEM_IDENTIDADE");
  });

  it("recusa ausencia de manifesto", () => {
    expect(avaliarConfiguracaoPiloto(envOk(), null, COMMIT).map((x) => x.codigo)).toContain("PILOTO_SEM_MANIFESTO");
  });

  it("verifica arquivos: alterado, faltando e A MAIS", () => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "rel-"));
    fs.mkdirSync(path.join(raiz, "dist", "server"), { recursive: true });
    fs.writeFileSync(path.join(raiz, "dist", "server", "index.js"), "codigo-original");
    fs.writeFileSync(path.join(raiz, "dist", "server", "build-info.json"), JSON.stringify({ commit: COMMIT }));
    const arquivos = {
      "dist/server/index.js": sha256Arquivo(path.join(raiz, "dist", "server", "index.js")),
      "dist/server/build-info.json": sha256Arquivo(path.join(raiz, "dist", "server", "build-info.json"))
    };
    const m = manifesto({ arquivos, arquivosHash: hashDaListaDeArquivos(arquivos) });
    expect(verificarArquivosDaRelease(raiz, m)).toEqual([]);
    expect(lerCommitDoBuild(path.join(raiz, "dist", "server"))).toBe(COMMIT);

    fs.writeFileSync(path.join(raiz, "dist", "server", "extra.js"), "nao revisado");
    expect(verificarArquivosDaRelease(raiz, m).map((x) => x.codigo)).toContain("PILOTO_ARQUIVO_NAO_DECLARADO");
    fs.rmSync(path.join(raiz, "dist", "server", "extra.js"));

    fs.writeFileSync(path.join(raiz, "dist", "server", "index.js"), "codigo-alterado");
    expect(verificarArquivosDaRelease(raiz, m).map((x) => x.codigo)).toContain("PILOTO_ARQUIVO_ALTERADO");

    const adulterado = { ...m, arquivos: { ...m.arquivos, "dist/server/novo.js": "f".repeat(64) } };
    expect(verificarArquivosDaRelease(raiz, adulterado).map((x) => x.codigo)).toEqual(["PILOTO_MANIFESTO_ADULTERADO"]);
    fs.rmSync(raiz, { recursive: true, force: true });
  });

  it("le manifesto valido e recusa invalido", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "man-"));
    const ok = path.join(d, "m.json");
    fs.writeFileSync(ok, JSON.stringify(manifesto()));
    expect(lerManifesto(ok).manifesto?.snapshotId).toBe("SNAPREAL-20260923-F4002A2B");
    const ruim = path.join(d, "r.json");
    fs.writeFileSync(ruim, JSON.stringify({ ...manifesto(), flags: { ...manifesto().flags, ENABLE_REAL_DB: true } }));
    expect(lerManifesto(ruim).manifesto).toBeNull();
    expect(lerManifesto("").erro).toMatch(/vazio/);
    fs.rmSync(d, { recursive: true, force: true });
  });
});

describe("fonte snapshot_real", () => {
  const base = { producaoAutorizada: false, producaoSomenteLeituraConfirmada: false };
  it("so existe com o piloto habilitado", () => {
    expect(resolverModoFonte({ ...base, modoBruto: "snapshot_real" })).toMatchObject({ permitido: false, codigo: "SNAPSHOT_REAL_FORA_DO_PILOTO" });
    expect(resolverModoFonte({ ...base, modoBruto: "snapshot_real", pilotoRealHabilitado: true })).toMatchObject({ permitido: true, modo: "snapshot_real" });
  });
  it("o piloto so aceita snapshot_real", () => {
    for (const m of ["demo", "replica", "", "production_readonly"]) {
      expect(resolverModoFonte({ ...base, modoBruto: m, pilotoRealHabilitado: true })).toMatchObject({ permitido: false, codigo: "PILOTO_EXIGE_SNAPSHOT_REAL" });
    }
  });
});

describe("fila PILOTO_REAL", () => {
  const procedencia = {
    modoFonte: "snapshot_real" as const,
    snapshotId: "SNAPREAL-20260923-F4002A2B",
    ambiente: "piloto-real-snapshot",
    databaseVerificado: "x",
    esquemaVersao: null,
    mecanismo: "COPIA_RESTAURADA",
    atualizadaEm: "2026-07-14T16:20:01Z",
    qualidadeAtualidade: "MEDIDA",
    limitacoes: [],
    versaoRegras: "deteccao-v1"
  };
  it("existe e e separada de OPERACAO", () => {
    expect(FILAS_CURADORIA).toContain("PILOTO_REAL");
  });
  it("snapshot_real nunca vira OPERACAO", () => {
    expect(avaliarPedidoExecucao({ escopo: "piloto-real:x", fila: "OPERACAO", procedencia, executor: "t" })).toMatchObject({
      permitido: false,
      codigo: "SNAPSHOT_REAL_SO_PRODUZ_PILOTO"
    });
    expect(avaliarPedidoExecucao({ escopo: "piloto-real:x", fila: "PILOTO_REAL", procedencia, executor: "t" })).toMatchObject({ permitido: true });
  });
  it("PILOTO_REAL so recebe snapshot_real e com snapshot identificado", () => {
    expect(
      avaliarPedidoExecucao({ escopo: "piloto-real:x", fila: "PILOTO_REAL", procedencia: { ...procedencia, modoFonte: "replica" }, executor: "t" })
    ).toMatchObject({ permitido: false, codigo: "PILOTO_REAL_EXIGE_SNAPSHOT_REAL" });
    expect(
      avaliarPedidoExecucao({ escopo: "piloto-real:x", fila: "PILOTO_REAL", procedencia: { ...procedencia, snapshotId: null }, executor: "t" })
    ).toMatchObject({ permitido: false, codigo: "SNAPSHOT_AUSENTE" });
  });
  it("toda decisao exige dois usuarios e o primeiro voto fica oculto", () => {
    expect(exigeDoisUsuarios({ acao: "CLASSIFICACAO_BAIXO_IMPACTO", afetaResultadoDaCertidao: false, fila: "PILOTO_REAL" }).exigeDoisUsuarios).toBe(true);
    expect(deveOcultarPrimeiroVoto("PILOTO_REAL")).toBe(true);
    expect(deveOcultarPrimeiroVoto("OPERACAO")).toBe(false);
  });
});

describe("superficie HTTP do piloto", () => {
  it.each([
    ["/api/auth/login", true],
    ["/api/curadoria/casos?fila=PILOTO_REAL", true],
    ["/api/piloto/banner", true],
    ["/api/audit?limit=10", true],
    ["/", true],
    ["/emissao-certidoes", true],
    ["/health", true],
    ["/api/dashboard", false],
    ["/api/cnpj/consulta", false],
    ["/api/admin/saneamento/export", false],
    ["/api/feedback", false],
    ["/api//admin/rules", false]
  ])("%s permitida=%s", (url, esperado) => {
    expect(decidirRotaNoPiloto(url).permitida).toBe(esperado);
  });
  it("emissao publica tem codigo proprio", () => {
    expect(decidirRotaNoPiloto("/api/public/certidoes/pj/consultar")).toMatchObject({ permitida: false, codigo: "EMISSAO_DESABILITADA_NO_PILOTO" });
  });
  it("no-store em API e paginas, nao nos assets", () => {
    expect(cabecalhosDoPiloto("/api/piloto/situacao")["Cache-Control"]).toMatch(/no-store/);
    expect(cabecalhosDoPiloto("/")["Cache-Control"]).toMatch(/no-store/);
    expect(cabecalhosDoPiloto("/assets/index.js")["Cache-Control"]).toBeUndefined();
  });
});

describe("janela de inatividade da sessao", () => {
  const agora = Date.parse("2026-09-24T12:00:00Z");
  it("desligada nao renova nem expira", () => {
    expect(avaliarJanelaSessao(agora, agora - 3_600_000, agora + 60_000, 0)).toEqual({ renovarPara: null, expirada: false });
  });
  it("renova quando ha uso e respeita o teto absoluto", () => {
    const r = avaliarJanelaSessao(agora, agora - 3_600_000, agora + 5 * 60_000, 30);
    expect(r.expirada).toBe(false);
    expect(Date.parse(r.renovarPara!)).toBe(agora + 30 * 60_000);
    const perto = avaliarJanelaSessao(agora, agora - (SESSAO_TETO_ABSOLUTO_HORAS * 3_600_000 - 10 * 60_000), agora + 60_000, 30);
    expect(Date.parse(perto.renovarPara!)).toBe(agora + 10 * 60_000);
    expect(avaliarJanelaSessao(agora, agora - SESSAO_TETO_ABSOLUTO_HORAS * 3_600_000, agora + 60_000, 30).expirada).toBe(true);
  });
  it("nao grava a cada requisicao", () => {
    expect(avaliarJanelaSessao(agora, agora, agora + 29.5 * 60_000, 30).renovarPara).toBeNull();
  });
});

describe("impersonacao por lote", () => {
  it("prefixo idempotente e nome validado", () => {
    expect(prefixoImpersonacao("")).toBe("");
    expect(prefixoImpersonacao("piloto_runtime")).toBe("IF USER_NAME() <> N'piloto_runtime' EXECUTE AS USER = N'piloto_runtime';\n");
    expect(() => prefixoImpersonacao("x'; DROP TABLE y; --")).toThrow();
    expect(prefixoImpersonacao("piloto_runtime")).not.toContain("?");
  });
});

describe("emissao por CNPJ no manifesto do piloto (ADR-025)", () => {
  it("o manifesto recusa validade oficial, emissao automatica e a compatibilidade", () => {
    const f = manifesto().flags;
    for (const ruim of [{ CERTIDAO_VALIDADE_OFICIAL: true }, { EMISSAO_SEM_CADASTRO_AUTOMATICA: true }, { NO_ENTITY_MATCH_POLICY: "COMPAT_NADA_CONSTA" }, { RFB_BASE_LOCAL_BANCO: "etcm" }]) {
      expect(manifestoSchema.safeParse({ ...manifesto(), flags: { ...f, ...ruim } }).success).toBe(false);
    }
    const bom = manifestoSchema.safeParse({ ...manifesto(), flags: { ...f, NO_ENTITY_MATCH_POLICY: "EMITIR_COM_RFB_E_BUSCA_AMPLIADA", EMISSAO_CNPJ_HABILITADA: true, RFB_BASE_LOCAL_BANCO: "rfb_cnpj_202609" } });
    expect(bom.success, JSON.stringify(bom.error?.issues)).toBe(true);
  });
  it("divergencia entre env e manifesto nas flags da emissao impede a partida", () => {
    const falhas = avaliarConfiguracaoPiloto(envOk({ EMISSAO_CNPJ_HABILITADA: true }), manifesto(), COMMIT);
    expect(falhas.map((x) => x.mensagem).join(" ")).toContain("EMISSAO_CNPJ_HABILITADA");
  });
});
