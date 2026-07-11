import { describe, expect, it } from "vitest";
import {
  buildFonteQuery,
  fontesFinanceirasCatalogo,
  getDemoFinanceiro,
  resolveFonteMapeamento,
  type FonteFinanceiraCandidata,
  type FonteMapeamento
} from "./financeiroRepository";

const fonteDivida = fontesFinanceirasCatalogo.find((item) => item.fonte === "SIS.Divida") as FonteFinanceiraCandidata;

function colunas(entries: Record<string, string[]>): Map<string, string[]> {
  return new Map(Object.entries(entries));
}

describe("resolveFonteMapeamento (camada adaptavel)", () => {
  it("marca tabela inexistente quando a descoberta nao retorna colunas", () => {
    const { mapeamento, status } = resolveFonteMapeamento(fonteDivida, colunas({}));
    expect(mapeamento).toBeNull();
    expect(status).toBe("tabela_inexistente");
  });

  it("marca sem_mapeamento quando existe tabela mas nenhuma coluna de vinculo reconhecida", () => {
    const { mapeamento, status, observacao } = resolveFonteMapeamento(
      fonteDivida,
      colunas({ "sis.divida": ["id_divida", "descricao", "vl_total_geral"] })
    );
    expect(mapeamento).toBeNull();
    expect(status).toBe("sem_mapeamento");
    expect(observacao).toContain("NTI");
  });

  it("prefere vinculo por cod_pessoa e mapeia colunas opcionais existentes", () => {
    const { mapeamento, status } = resolveFonteMapeamento(
      fonteDivida,
      colunas({ "sis.divida": ["cod", "cod_pessoa", "cnpj", "valor", "situacao", "data_divida"] })
    );
    expect(status).toBe("ok");
    expect(mapeamento?.vinculo).toEqual({ coluna: "cod_pessoa", tipo: "cod_pessoa" });
    expect(mapeamento?.valor).toBe("valor");
    expect(mapeamento?.situacao).toBe("situacao");
    expect(mapeamento?.data).toBe("data_divida");
    expect(mapeamento?.referencia).toBe("cod");
  });

  it("cai para vinculo por cnpj quando nao ha cod_pessoa; opcionais ausentes ficam nulos", () => {
    const { mapeamento, status } = resolveFonteMapeamento(fonteDivida, colunas({ "sis.divida": ["cnpj"] }));
    expect(status).toBe("ok");
    expect(mapeamento?.vinculo).toEqual({ coluna: "cnpj", tipo: "cnpj" });
    expect(mapeamento?.valor).toBeNull();
    expect(mapeamento?.data).toBeNull();
    expect(mapeamento?.situacao).toBeNull();
  });
});

describe("buildFonteQuery (somente identificadores verificados)", () => {
  const mapeamentoPessoa: FonteMapeamento = {
    vinculo: { coluna: "cod_pessoa", tipo: "cod_pessoa" },
    valor: "valor",
    data: "data_divida",
    situacao: "situacao",
    referencia: "cod"
  };

  it("gera SELECT parametrizado por lista de cod_pessoa com TOP", () => {
    const query = buildFonteQuery(fonteDivida, mapeamentoPessoa, 2);
    expect(query).toContain("SELECT TOP (100)");
    expect(query).toContain("[SIS].[Divida]");
    expect(query).toContain("t.[cod_pessoa] IN (@p0, @p1)");
    expect(query).not.toMatch(/INSERT|UPDATE|DELETE|DROP|ALTER|CREATE/i);
  });

  it("gera WHERE normalizado por @cnpj quando o vinculo e por cnpj", () => {
    const query = buildFonteQuery(fonteDivida, { ...mapeamentoPessoa, vinculo: { coluna: "cnpj", tipo: "cnpj" } }, 0);
    expect(query).toContain("= @cnpj");
    expect(query).toContain("REPLACE");
  });

  it("rejeita identificador fora da whitelist (defesa contra edicao futura)", () => {
    expect(() =>
      buildFonteQuery(fonteDivida, { ...mapeamentoPessoa, valor: "valor]; DROP TABLE x--" }, 1)
    ).toThrow(/Identificadores invalidos/);
  });
});

describe("getDemoFinanceiro (cenarios deterministas)", () => {
  it("gera possivel pendencia em SIS.Divida quando sufixo % 5 === 2", () => {
    const consulta = getDemoFinanceiro("00000000000012");
    expect(consulta.statusGeral).toBe("possivel_pendencia");
    expect(consulta.totalPossiveisPendencias).toBe(1);
    const divida = consulta.fontes.find((item) => item.fonte === "SIS.Divida");
    expect(divida?.registros[0].situacao).toBe("Em aberto");
    expect(divida?.registros[0].valor).toBeGreaterThan(0);
  });

  it("nao consulta fontes quando o CNPJ demo nao tem cadastro (sufixo 00)", () => {
    const consulta = getDemoFinanceiro("00000000000000");
    expect(consulta.fontes.every((item) => item.status === "nao_consultada")).toBe(true);
    expect(consulta.statusGeral).toBe("fontes_indisponiveis");
  });

  it("retorna sem pendencia localizada nos demais cenarios", () => {
    const consulta = getDemoFinanceiro("00000000000011");
    expect(consulta.statusGeral).toBe("sem_pendencia_localizada");
    expect(consulta.totalPossiveisPendencias).toBe(0);
  });
});
