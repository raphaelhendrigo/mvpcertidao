/**
 * RECONCILIAÇÃO — prova de que a comparação enxerga o que a contagem não vê.
 *
 * Cada teste aqui corresponde a um defeito REAL de migração que preserva o
 * `COUNT(*)`: horário deslocado, BIT inventado, texto truncado, linha
 * duplicada trocada por outra. Se o checksum não pegar esses, ele não serve
 * para liberar um corte.
 */

import { describe, expect, it } from "vitest";
import { compararTabela, dataCanonica, hashLinha, hashTabela, valorCanonico } from "./reconciliacao";
import { acharTabela, type ColunaPlano } from "./planoDeMigracao";

const colBit: ColunaPlano = { origem: "success", destino: "success", tipoDestino: "BIT", conversao: "bit", nulo: false };
const colData: ColunaPlano = { origem: "occurred_at", destino: "occurred_at", tipoDestino: "DATETIME2(3)", conversao: "datahora-utc", nulo: false };
const colTexto: ColunaPlano = { origem: "route", destino: "route", tipoDestino: "NVARCHAR(400)", conversao: "texto", nulo: true };

describe("valorCanonico — as duas pontas tem de produzir a MESMA string", () => {
  it("BIT: 1 do SQLite e true do SQL Server sao a mesma coisa", () => {
    // Sem isto, TODA tabela com BIT acusaria divergencia falsa.
    expect(valorCanonico(1, colBit)).toBe(valorCanonico(true, colBit));
    expect(valorCanonico(0, colBit)).toBe(valorCanonico(false, colBit));
  });

  it("DATETIME: texto do SQLite e Date do driver mssql sao a mesma coisa", () => {
    const daOrigem = valorCanonico("2026-09-19 12:05:26", colData);
    const doDestino = valorCanonico(new Date(Date.UTC(2026, 8, 19, 12, 5, 26)), colData);
    expect(daOrigem).toBe(doDestino);
    expect(daOrigem).toBe("2026-09-19T12:05:26.000");
  });

  it("NULL e string vazia NAO colidem", () => {
    // `''` e `NULL` sao estados diferentes; um checksum que os iguala esconde
    // a troca de um pelo outro.
    expect(valorCanonico(null, colTexto)).not.toBe(valorCanonico("", colTexto));
  });

  it("dataCanonica le os campos em UTC, nunca os locais", () => {
    const d = new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 0));
    expect(dataCanonica(d)).toBe("2026-01-01T00:00:00.000");
  });
});

describe("hashLinha / hashTabela", () => {
  const cols = [colData, colBit];

  it("linha igual nos dois lados produz o MESMO hash", () => {
    const origem = { occurred_at: "2026-09-19 12:05:26", success: 1 };
    const destino = { occurred_at: new Date(Date.UTC(2026, 8, 19, 12, 5, 26)), success: true };
    expect(hashLinha(origem, cols, "origem")).toBe(hashLinha(destino, cols, "destino"));
  });

  it("HORARIO DESLOCADO em 3h muda o hash (o defeito que a contagem esconde)", () => {
    const origem = { occurred_at: "2026-09-19 12:05:26", success: 1 };
    const deslocado = { occurred_at: new Date(Date.UTC(2026, 8, 19, 15, 5, 26)), success: true };
    expect(hashLinha(origem, cols, "origem")).not.toBe(hashLinha(deslocado, cols, "destino"));
  });

  it("BIT trocado muda o hash", () => {
    const a = { occurred_at: "2026-09-19 12:05:26", success: 1 };
    const b = { occurred_at: "2026-09-19 12:05:26", success: 0 };
    expect(hashLinha(a, cols, "origem")).not.toBe(hashLinha(b, cols, "origem"));
  });

  it("TEXTO TRUNCADO muda o hash", () => {
    const c = [colTexto];
    const inteiro = { route: "/api/consulta/muito/longa" };
    const cortado = { route: "/api/consulta/muito/long" };
    expect(hashLinha(inteiro, c, "origem")).not.toBe(hashLinha(cortado, c, "origem"));
  });

  it("hashTabela NAO depende da ordem de leitura", () => {
    // O SQL Server nao promete ordem sem ORDER BY, e ordenar por coluna de
    // texto dependeria da collation — que e uma das coisas sob suspeita.
    expect(hashTabela(["c", "a", "b"])).toBe(hashTabela(["a", "b", "c"]));
  });

  it("hashTabela DEPENDE da multiplicidade (duplicata nao some)", () => {
    expect(hashTabela(["a", "a"])).not.toBe(hashTabela(["a"]));
  });
});

describe("compararTabela", () => {
  it("iguais: contagem e hash batem", () => {
    const c = compararTabela({ tabela: "t", destino: "app.t", hashesOrigem: ["a", "b"], hashesDestino: ["b", "a"] });
    expect(c.contagemBate).toBe(true);
    expect(c.hashBate).toBe(true);
    expect(c.soNaOrigem).toEqual([]);
    expect(c.soNoDestino).toEqual([]);
  });

  it("LINHA TROCADA: a contagem BATE e o hash NAO — o caso que motiva o modulo", () => {
    const c = compararTabela({ tabela: "t", destino: "app.t", hashesOrigem: ["a", "b"], hashesDestino: ["a", "x"] });
    expect(c.contagemBate).toBe(true);
    expect(c.hashBate).toBe(false);
    expect(c.soNaOrigem).toEqual(["b"]);
    expect(c.soNoDestino).toEqual(["x"]);
  });

  it("DUPLICATA no destino e detectada como multiconjunto", () => {
    // Um `Set` esconderia exatamente o defeito de duplicacao — que e o que
    // uma migracao reexecutada sem idempotencia produz.
    const c = compararTabela({ tabela: "t", destino: "app.t", hashesOrigem: ["a"], hashesDestino: ["a", "a"] });
    expect(c.contagemBate).toBe(false);
    expect(c.hashBate).toBe(false);
    expect(c.soNoDestino).toEqual(["a"]);
  });

  it("destino VAZIO acusa tudo faltando", () => {
    const c = compararTabela({ tabela: "t", destino: "app.t", hashesOrigem: ["a", "b"], hashesDestino: [] });
    expect(c.linhasDestino).toBe(0);
    expect(c.hashBate).toBe(false);
  });

  it("origem e destino VAZIOS reconciliam (tabela legitimamente vazia)", () => {
    const c = compararTabela({ tabela: "t", destino: "app.t", hashesOrigem: [], hashesDestino: [] });
    expect(c.contagemBate).toBe(true);
    expect(c.hashBate).toBe(true);
  });

  it("limita a amostra de divergentes para nao despejar a tabela inteira", () => {
    const origem = Array.from({ length: 500 }, (_, i) => `h${i}`);
    const c = compararTabela({ tabela: "t", destino: "app.t", hashesOrigem: origem, hashesDestino: [], amostraMax: 5 });
    expect(c.soNaOrigem).toHaveLength(5);
  });
});

describe("o relatorio NAO carrega dado", () => {
  it("o hash de uma linha com password_hash nao contem o hash da senha", () => {
    const users = acharTabela("users")!;
    const linha: Record<string, string | number | null> = {
      id: 1,
      username: "admin",
      password_hash: "$2b$10$abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWX",
      role: "admin",
      can_view_full_cnpj: 1,
      failed_attempts: 0,
      locked_until: null,
      created_at: "2026-06-30 20:00:00",
      updated_at: "2026-06-30 20:00:00",
      ativo: 1,
      deve_trocar_senha: 0
    };
    const h = hashLinha(linha, users.colunas, "origem");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain("$2b$");
    expect(h).not.toContain("admin");
  });
});
