import { describe, expect, it } from "vitest";
import {
  SHADOW_TABLES,
  buildInsert,
  buildSelect,
  compararContagens,
  convertRow,
  convertValue,
  tabelasPuladas,
  type ContagemTabela,
  type TableSpec
} from "./shadowMigration";
import { WRITABLE_SCHEMAS } from "./etcmGuard";
import { APP_DB_MIGRATIONS } from "./appDbMigrationList";

const spec: TableSpec = {
  origem: "users",
  destino: "app.users",
  identidade: "id",
  colunas: [
    { nome: "id", tipo: "int" },
    { nome: "username", tipo: "text" },
    { nome: "can_view_full_cnpj", tipo: "bool" },
    { nome: "created_at", tipo: "datetime" }
  ]
};

describe("buildSelect / buildInsert", () => {
  it("lista as colunas explicitamente (nunca SELECT *)", () => {
    expect(buildSelect(spec)).toBe("SELECT id, username, can_view_full_cnpj, created_at FROM users");
    expect(buildSelect(spec)).not.toContain("*");
  });

  it("monta INSERT parametrizado, sem concatenar valores", () => {
    expect(buildInsert(spec)).toBe(
      "INSERT INTO app.users (id, username, can_view_full_cnpj, created_at) VALUES (?, ?, ?, ?)"
    );
  });
});

describe("convertValue", () => {
  it("converte inteiro 0/1 do SQLite em BIT", () => {
    expect(convertValue(1, "bool")).toBe(true);
    expect(convertValue(0, "bool")).toBe(false);
  });

  it("converte timestamp do SQLite ('YYYY-MM-DD HH:MM:SS') em ISO", () => {
    expect(convertValue("2026-07-24 13:45:00", "datetime")).toBe("2026-07-24T13:45:00.000Z");
  });

  it("preserva timestamp ja em ISO com fuso", () => {
    expect(convertValue("2026-07-24T10:45:00.000Z", "datetime")).toBe("2026-07-24T10:45:00.000Z");
  });

  it("trata nulo, indefinido e vazio como NULL", () => {
    expect(convertValue(null, "text")).toBeNull();
    expect(convertValue(undefined, "int")).toBeNull();
    expect(convertValue("", "datetime")).toBeNull();
  });

  it("REJEITA (vira NULL) valores incompativeis em vez de inventar dado", () => {
    expect(convertValue("nao-e-data", "datetime")).toBeNull();
    expect(convertValue("abc", "int")).toBeNull();
    expect(convertValue("xyz", "float")).toBeNull();
  });

  it("trunca float para int quando a coluna e inteira", () => {
    expect(convertValue(42.9, "int")).toBe(42);
  });
});

describe("convertRow", () => {
  it("respeita a ORDEM das colunas do spec", () => {
    const linha = { username: "admin", id: 7, created_at: "2026-07-24 00:00:00", can_view_full_cnpj: 1 };
    expect(convertRow(linha, spec)).toEqual([7, "admin", true, "2026-07-24T00:00:00.000Z"]);
  });

  it("preserva o identificador de origem (nao gera id novo)", () => {
    expect(convertRow({ id: 12345 }, spec)[0]).toBe(12345);
  });
});

describe("compararContagens (validacao pelas linhas ACRESCENTADAS)", () => {
  const base = { pulada: false };

  it("aceita quando o destino cresceu exatamente o tamanho da origem", () => {
    const c: ContagemTabela[] = [{ ...base, tabela: "app.users", origem: 10, destinoAntes: 0, destinoDepois: 10 }];
    expect(compararContagens(c)).toEqual([]);
  });

  it("aceita destino que JA tinha linhas anteriores e cresceu corretamente", () => {
    // Regressao: comparar totais brutos reprovaria esta tabela sem motivo.
    const c: ContagemTabela[] = [{ ...base, tabela: "audit.incidents", origem: 0, destinoAntes: 1, destinoDepois: 1 }];
    expect(compararContagens(c)).toEqual([]);
  });

  it("acusa quando faltaram linhas", () => {
    const c: ContagemTabela[] = [{ ...base, tabela: "app.users", origem: 10, destinoAntes: 0, destinoDepois: 9 }];
    expect(compararContagens(c).map((d) => d.tabela)).toEqual(["app.users"]);
  });

  it("nao trata tabela PULADA como erro, mas a reporta a parte", () => {
    const c: ContagemTabela[] = [
      { tabela: "app.users", origem: 10, destinoAntes: 3, destinoDepois: 3, pulada: true }
    ];
    expect(compararContagens(c)).toEqual([]);
    expect(tabelasPuladas(c).map((t) => t.tabela)).toEqual(["app.users"]);
  });
});

describe("SHADOW_TABLES (mapa real de migracao)", () => {
  it("so escreve em schemas da allowlist", () => {
    for (const t of SHADOW_TABLES) {
      const schema = t.destino.split(".")[0];
      expect(WRITABLE_SCHEMAS as readonly string[]).toContain(schema);
    }
  });

  it("nao tem destino duplicado", () => {
    const destinos = SHADOW_TABLES.map((t) => t.destino);
    expect(new Set(destinos).size).toBe(destinos.length);
  });

  it("todo destino existe no catalogo de migrations (esquema criado antes da copia)", () => {
    const criadas = new Set<string>();
    for (const m of APP_DB_MIGRATIONS) {
      for (const s of m.statements) {
        const achado = /CREATE TABLE\s+([A-Za-z_]\w*\.[A-Za-z_]\w*)/i.exec(s);
        if (achado) criadas.add(achado[1].toLowerCase());
      }
    }
    for (const t of SHADOW_TABLES) {
      expect(criadas.has(t.destino.toLowerCase()), `destino ausente nas migrations: ${t.destino}`).toBe(true);
    }
  });

  it("copia os pais antes dos filhos (users e saneamento_runs primeiro)", () => {
    const ordem = SHADOW_TABLES.map((t) => t.destino);
    expect(ordem.indexOf("app.users")).toBeLessThan(ordem.indexOf("app.sessions"));
    expect(ordem.indexOf("dq.saneamento_runs")).toBeLessThan(ordem.indexOf("dq.saneamento_metrics"));
    expect(ordem.indexOf("dq.saneamento_runs")).toBeLessThan(ordem.indexOf("curated.saneamento_pj_canonica"));
  });
});
