import { describe, expect, it } from "vitest";
import {
  converterLinha,
  ErroDeConversao,
  limiteNvarchar,
  paraBit,
  paraDataHoraUtc,
  paraInteiro,
  paraReal,
  paraTexto
} from "./conversores";
import { acharTabela } from "./planoDeMigracao";

const ctx = (nulo = false, tipoDestino = "NVARCHAR(100)"): { tabela: string; coluna: string; nulo: boolean; tipoDestino: string } => ({
  tabela: "t",
  coluna: "c",
  nulo,
  tipoDestino
});

describe("paraDataHoraUtc — a conversao que corrompe em silencio", () => {
  /**
   * ESTE É O TESTE QUE JUSTIFICA O MÓDULO INTEIRO.
   *
   * `new Date("2026-09-19 12:05:26")` — o caminho "óbvio" — interpreta o texto
   * como hora LOCAL. Nesta máquina (UTC−3) o resultado seria 15:05:26Z: toda a
   * trilha de auditoria três horas adiantada, sem erro, com a contagem batendo.
   *
   * O teste prova as duas coisas: que o caminho ingênuo de fato desloca (numa
   * máquina com fuso ≠ UTC) e que o nosso NÃO desloca em fuso nenhum.
   */
  it("NAO desloca o horario, qualquer que seja o fuso da maquina", () => {
    const r = paraDataHoraUtc("2026-09-19 12:05:26", { tabela: "audit_logs", coluna: "occurred_at", nulo: false });
    expect(r.valor).toBe("2026-09-19T12:05:26.000");

    // O caminho ingenuo, para contraste. `getTimezoneOffset()` != 0 significa
    // que a maquina nao e UTC; nesse caso o ISO do Date DIFERE do nosso.
    const ingenuo = new Date("2026-09-19 12:05:26");
    if (new Date().getTimezoneOffset() !== 0) {
      expect(ingenuo.toISOString().slice(0, 19)).not.toBe("2026-09-19T12:05:26");
    }
  });

  it("aceita a forma ISO com T e com Z, sem converter fuso", () => {
    expect(paraDataHoraUtc("2026-09-19T12:05:26Z", ctx()).valor).toBe("2026-09-19T12:05:26.000");
    expect(paraDataHoraUtc("2026-09-19T12:05:26", ctx()).valor).toBe("2026-09-19T12:05:26.000");
  });

  it("preserva milissegundos e AVISA quando trunca alem de 3 casas", () => {
    expect(paraDataHoraUtc("2026-09-19 12:05:26.123", ctx()).valor).toBe("2026-09-19T12:05:26.123");
    const r = paraDataHoraUtc("2026-09-19 12:05:26.1239", ctx());
    expect(r.valor).toBe("2026-09-19T12:05:26.123");
    expect(r.truncouFracao).toBe(true);
  });

  it("NAO avisa truncamento quando as casas extras sao zeros", () => {
    const r = paraDataHoraUtc("2026-09-19 12:05:26.1230000", ctx());
    expect(r.valor).toBe("2026-09-19T12:05:26.123");
    expect(r.truncouFracao).toBe(false);
  });

  it("RECUSA offset de fuso diferente de UTC em vez de adivinhar", () => {
    expect(() => paraDataHoraUtc("2026-09-19T12:05:26-03:00", ctx())).toThrow(ErroDeConversao);
  });

  it("RECUSA data que nao existe no calendario", () => {
    expect(() => paraDataHoraUtc("2026-02-30 10:00:00", ctx())).toThrow(/calendario/);
  });

  it("aceita 29/02 em ano bissexto e recusa em ano comum", () => {
    expect(paraDataHoraUtc("2024-02-29 00:00:00", ctx()).valor).toBe("2024-02-29T00:00:00.000");
    expect(() => paraDataHoraUtc("2026-02-29 00:00:00", ctx())).toThrow(/calendario/);
  });

  it("atravessa os horarios de BORDA sem deslocar", () => {
    // Meia-noite e 23:59:59 sao onde um deslocamento de fuso troca o DIA.
    expect(paraDataHoraUtc("2026-01-01 00:00:00", ctx()).valor).toBe("2026-01-01T00:00:00.000");
    expect(paraDataHoraUtc("2025-12-31 23:59:59", ctx()).valor).toBe("2025-12-31T23:59:59.000");
    // Domingo de mudanca de horario de verao no Brasil (historicamente): uma
    // conversao por hora local poderia ate cair num horario inexistente.
    expect(paraDataHoraUtc("2018-11-04 00:30:00", ctx()).valor).toBe("2018-11-04T00:30:00.000");
  });

  it("RECUSA NULL em coluna NOT NULL e aceita em coluna anulavel", () => {
    expect(() => paraDataHoraUtc(null, { tabela: "t", coluna: "c", nulo: false })).toThrow(ErroDeConversao);
    expect(paraDataHoraUtc(null, { tabela: "t", coluna: "c", nulo: true }).valor).toBeNull();
  });

  it("NAO coloca o valor na mensagem de erro", () => {
    try {
      paraDataHoraUtc("$2b$10$segredoQueNaoPodeVazar", ctx());
      throw new Error("deveria ter lancado");
    } catch (e) {
      expect(String((e as Error).message)).not.toContain("segredoQueNaoPodeVazar");
      expect(String((e as Error).message)).toContain("comprimento");
    }
  });
});

describe("paraBit", () => {
  it("converte 0 e 1", () => {
    expect(paraBit(0, ctx())).toBe(false);
    expect(paraBit(1, ctx())).toBe(true);
  });

  it("RECUSA 2 em vez de tratar como truthy", () => {
    // `Boolean(2) === true` inventaria um significado que a origem nao tinha.
    expect(() => paraBit(2, ctx())).toThrow(ErroDeConversao);
  });

  it("RECUSA -1 e valores fracionarios", () => {
    expect(() => paraBit(-1, ctx())).toThrow(ErroDeConversao);
    expect(() => paraBit(0.5, ctx())).toThrow(ErroDeConversao);
  });
});

describe("paraTexto — truncamento medido ANTES do servidor", () => {
  it("aceita texto que cabe", () => {
    expect(paraTexto("abc", ctx(false, "NVARCHAR(3)"))).toBe("abc");
  });

  it("RECUSA texto que estouraria o NVARCHAR(n)", () => {
    // Sem isto o SQL Server responderia erro 8152 no MEIO do lote, sem dizer
    // qual coluna, depois de o lote anterior ja ter entrado.
    expect(() => paraTexto("abcd", ctx(false, "NVARCHAR(3)"))).toThrow(/nao cabe/);
  });

  it("NVARCHAR(MAX) nao tem limite", () => {
    expect(paraTexto("x".repeat(100000), ctx(false, "NVARCHAR(MAX)"))).toHaveLength(100000);
  });

  it("preserva acentuacao e conta em unidades UTF-16 como o NVARCHAR", () => {
    expect(paraTexto("Ação Fiscalização", ctx(false, "NVARCHAR(20)"))).toBe("Ação Fiscalização");
    // 'ç' e 'ã' ocupam 1 unidade UTF-16, igual no NVARCHAR.
    expect(() => paraTexto("ção", ctx(false, "NVARCHAR(3)"))).not.toThrow();
  });

  it("conta par surrogate como 2, igual ao NVARCHAR", () => {
    // Um emoji e 2 unidades UTF-16. NVARCHAR(2) cabe; NVARCHAR(1) nao.
    expect(paraTexto("🙂", ctx(false, "NVARCHAR(2)"))).toBe("🙂");
    expect(() => paraTexto("🙂", ctx(false, "NVARCHAR(1)"))).toThrow(/nao cabe/);
  });

  it("RECUSA BLOB numa coluna de texto", () => {
    expect(() => paraTexto(new Uint8Array([1, 2, 3]), ctx())).toThrow(/BLOB/);
  });
});

describe("limiteNvarchar", () => {
  it("le o comprimento declarado", () => {
    expect(limiteNvarchar("NVARCHAR(150)")).toBe(150);
    expect(limiteNvarchar("NVARCHAR(MAX)")).toBeNull();
    expect(limiteNvarchar("BIT")).toBeNull();
  });
});

describe("paraInteiro", () => {
  it("recusa fracao e nao arredonda", () => {
    expect(() => paraInteiro(1.5, ctx(false, "INT"))).toThrow(/fracionaria/);
  });

  it("recusa estouro de INT de 32 bits", () => {
    expect(paraInteiro(2147483647, ctx(false, "INT"))).toBe(2147483647);
    expect(() => paraInteiro(2147483648, ctx(false, "INT"))).toThrow(/faixa de INT/);
  });

  it("BIGINT aceita alem do INT", () => {
    expect(paraInteiro(2147483648, ctx(false, "BIGINT"))).toBe(2147483648);
  });
});

describe("paraReal", () => {
  it("aceita fracao e recusa nao-finito", () => {
    expect(paraReal(1.5, ctx())).toBe(1.5);
    expect(() => paraReal(Number.POSITIVE_INFINITY, ctx())).toThrow(/finito/);
  });
});

describe("converterLinha sobre o plano REAL", () => {
  it("converte uma linha de audit_logs derivada do esquema real", () => {
    const t = acharTabela("audit_logs");
    expect(t).toBeDefined();
    const linha: Record<string, string | number | null> = {
      id: 1,
      user_id: 1,
      username: "admin",
      occurred_at: "2026-09-19 12:05:26",
      ip: "10.20.1.214",
      method: "GET",
      route: "/api/consulta",
      action: "consulta_cnpj",
      cnpj_hash: "a".repeat(64),
      cnpj_masked: "**.***.***/0001-**",
      class_returned: "REGULAR",
      response_time_ms: 42,
      success: 1,
      error_message: null,
      rule_version: "2026.07.14-san-2"
    };
    const r = converterLinha("audit_logs", t!.colunas, linha);
    // A ordem dos valores segue a ordem das colunas do plano.
    expect(r.valores[0]).toBe(1);
    expect(r.valores[3]).toBe("2026-09-19T12:05:26.000");
    expect(r.valores[12]).toBe(true); // success BIT
    expect(r.valores[13]).toBeNull(); // error_message
    expect(r.avisos).toEqual([]);
  });

  it("RECUSA a linha inteira quando UMA coluna nao converte", () => {
    const t = acharTabela("audit_logs")!;
    const linha: Record<string, string | number | null> = {
      id: 1, user_id: null, username: null,
      occurred_at: "nao e data",
      ip: null, method: "GET", route: "/", action: "x",
      cnpj_hash: null, cnpj_masked: null, class_returned: null,
      response_time_ms: null, success: 1, error_message: null, rule_version: null
    };
    expect(() => converterLinha("audit_logs", t.colunas, linha)).toThrow(ErroDeConversao);
  });

  it("RECUSA linha com coluna AUSENTE em vez de gravar NULL", () => {
    const t = acharTabela("incidents")!;
    expect(() => converterLinha("incidents", t.colunas, { id: 1, level: "erro" })).toThrow(/ausente/);
  });
});
