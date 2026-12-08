import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  compararRazaoSocial,
  limparCacheReceita,
  validarCnpjNaReceita,
  CNPJ_RECEITA_RULE_VERSION
} from "./cnpjReceitaService";

const CNPJ = "99970021000105";

function respostaOk(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  } as Response;
}

describe("cnpjReceitaService — validacao nos dados publicos da RFB", () => {
  beforeEach(() => {
    limparCacheReceita();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("CNPJ ativo com razao social equivalente valida sem exigir revisao", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        respostaOk({
          razao_social: "FUNDACAO DORINA NOWILL PARA CEGOS",
          descricao_situacao_cadastral: "ATIVA",
          data_situacao_cadastral: "2005-11-03",
          natureza_juridica: "Fundação Privada",
          data_inicio_atividade: "1946-03-11"
        })
      )
    );
    const resultado = await validarCnpjNaReceita(CNPJ, ["Fundação Dorina Nowill para Cegos"]);
    expect(resultado.status).toBe("VALIDADO");
    expect(resultado.situacaoCadastral).toBe("ATIVA");
    expect(resultado.divergenciaRazaoSocial).toBe(false);
    expect(resultado.exigeRevisaoManual).toBe(false);
    expect(resultado.avisos).toHaveLength(0);
    expect(resultado.ruleVersion).toBe(CNPJ_RECEITA_RULE_VERSION);
  });

  it("situacao nao-ativa gera aviso e exige revisao manual (sem suprimir a previa)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        respostaOk({ razao_social: "EMPRESA X LTDA", descricao_situacao_cadastral: "BAIXADA" })
      )
    );
    const resultado = await validarCnpjNaReceita("99970012000106", ["EMPRESA X LTDA"]);
    expect(resultado.status).toBe("VALIDADO");
    expect(resultado.exigeRevisaoManual).toBe(true);
    expect(resultado.avisos.join(" ")).toContain("BAIXADA");
  });

  it("divergencia de razao social vira aviso de conferencia (nao bloqueia)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        respostaOk({ razao_social: "OUTRA EMPRESA S/A", descricao_situacao_cadastral: "ATIVA" })
      )
    );
    const resultado = await validarCnpjNaReceita("99970020000152", ["Instituto Exemplo"]);
    expect(resultado.divergenciaRazaoSocial).toBe(true);
    expect(resultado.exigeRevisaoManual).toBe(false);
    expect(resultado.avisos.join(" ")).toContain("difere");
  });

  it("HTTP 404 => NAO_ENCONTRADO com revisao manual obrigatoria", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respostaOk({}, 404)));
    const resultado = await validarCnpjNaReceita("99970008000148", []);
    expect(resultado.status).toBe("NAO_ENCONTRADO");
    expect(resultado.exigeRevisaoManual).toBe(true);
    expect(resultado.avisos.join(" ")).toContain("nao localizado");
  });

  it("erro de rede => INDISPONIVEL sem derrubar a consulta nem exigir revisao", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("rede fora");
      })
    );
    const resultado = await validarCnpjNaReceita("99970009000192", []);
    expect(resultado.status).toBe("INDISPONIVEL");
    expect(resultado.exigeRevisaoManual).toBe(false);
    expect(resultado.avisos.join(" ")).toContain("indisponivel");
  });

  it("cache evita segunda chamada ao provedor para o mesmo CNPJ", async () => {
    const fetchMock = vi.fn(async () =>
      respostaOk({ razao_social: "EMPRESA CACHE LTDA", descricao_situacao_cadastral: "ATIVA" })
    );
    vi.stubGlobal("fetch", fetchMock);
    await validarCnpjNaReceita("99970017000139", ["EMPRESA CACHE LTDA"]);
    await validarCnpjNaReceita("99970017000139", ["EMPRESA CACHE LTDA"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("compararRazaoSocial tolera abreviacao por continencia e trata vazios como nao-comparaveis", () => {
    expect(compararRazaoSocial("FUNDACAO DORINA NOWILL PARA CEGOS", ["FUNDACAO DORINA NOWILL"])).toBe(false);
    expect(compararRazaoSocial("EMPRESA A", ["EMPRESA B TOTALMENTE DIFERENTE"])).toBe(true);
    expect(compararRazaoSocial(null, ["QUALQUER"])).toBeNull();
    expect(compararRazaoSocial("EMPRESA A", [])).toBeNull();
  });
});
