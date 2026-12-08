/**
 * ANALISE DE PORTABILIDADE DO SQL.
 *
 * O analisador decide se o corte pode ser declarado. Um falso NEGATIVO dele
 * (deixar passar SQL que so roda no SQLite) libera o corte falso; um falso
 * POSITIVO so custa uma excecao documentada. Os testes cobrem os dois lados,
 * com peso no primeiro.
 */

import { describe, expect, it } from "vitest";
import {
  SCHEMA_DAS_TABELAS,
  analisarPortabilidadeSql,
  sqlEhPortavel
} from "./sqlPortabilidade";

const detalhes = (conteudo: string): string[] => analisarPortabilidadeSql(conteudo).map((a) => a.detalhe);

describe("tabela sem schema", () => {
  it("acusa `FROM feedback` — no SQL Server a tabela e `app.feedback`", () => {
    expect(detalhes('const q = "SELECT id FROM feedback";')).toContain("feedback");
  });

  it("acusa em JOIN, INTO e UPDATE, nao so em FROM", () => {
    expect(detalhes('"... JOIN users u ON u.id = f.user_id"')).toContain("users");
    expect(detalhes('"INSERT INTO suggestions (title) VALUES (?)"')).toContain("suggestions");
    expect(detalhes('"UPDATE sessions SET revoked = 1"')).toContain("sessions");
  });

  it("ACEITA a tabela ja qualificada", () => {
    expect(sqlEhPortavel('"SELECT id FROM app.feedback"')).toBe(true);
    expect(sqlEhPortavel('"SELECT id FROM audit.audit_logs"')).toBe(true);
  });

  it("aceita nome entre colchetes (ja e sintaxe T-SQL)", () => {
    expect(sqlEhPortavel('"SELECT id FROM [app].[feedback]"')).toBe(true);
  });

  it("ignora tabela que nao pertence ao esquema do MVP", () => {
    expect(sqlEhPortavel('"SELECT id FROM alguma_tabela_de_terceiro"')).toBe(true);
  });

  it("nao repete o mesmo nome varias vezes", () => {
    const achados = analisarPortabilidadeSql('"SELECT a FROM feedback; SELECT b FROM feedback"');
    expect(achados.filter((a) => a.detalhe === "feedback")).toHaveLength(1);
  });

  it("aponta o schema certo na sugestao", () => {
    const achado = analisarPortabilidadeSql('"SELECT 1 FROM audit_logs"').find((a) => a.detalhe === "audit_logs");
    expect(achado?.sugestao).toContain("audit.audit_logs");
  });
});

describe("dialeto incompativel", () => {
  it("acusa last_insert_rowid() e sugere OUTPUT — nao uma leitura separada", () => {
    const achado = analisarPortabilidadeSql('"SELECT last_insert_rowid() AS id"')[0];
    expect(achado.detalhe).toBe("last_insert_rowid()");
    // A leitura separada e justamente o que o invariante proibe: ela pode sofrer
    // retry e devolver o id de OUTRA escrita.
    expect(achado.sugestao).toMatch(/OUTPUT/);
  });

  it("acusa LIMIT, AUTOINCREMENT, datetime('now'), strftime, PRAGMA e IFNULL", () => {
    expect(detalhes('"SELECT a FROM app.feedback LIMIT 10"')).toContain("LIMIT");
    expect(detalhes('"id INTEGER PRIMARY KEY AUTOINCREMENT"')).toContain("AUTOINCREMENT");
    expect(detalhes("\"SELECT datetime('now')\"")).toContain("datetime('now')");
    expect(detalhes('"SELECT strftime(a)"')).toContain("strftime()");
    expect(detalhes('"PRAGMA foreign_keys = ON"')).toContain("PRAGMA");
    expect(detalhes('"SELECT IFNULL(a, 0)"')).toContain("IFNULL()");
  });

  it("acusa INSERT OR REPLACE / INSERT OR IGNORE", () => {
    expect(detalhes('"INSERT OR REPLACE INTO app.feedback VALUES (1)"')).toContain("INSERT OR REPLACE/IGNORE");
    expect(detalhes('"INSERT OR IGNORE INTO app.feedback VALUES (1)"')).toContain("INSERT OR REPLACE/IGNORE");
  });

  it("aceita o equivalente T-SQL", () => {
    expect(sqlEhPortavel('"SELECT TOP (10) a FROM app.feedback ORDER BY id"')).toBe(true);
    expect(sqlEhPortavel('"SELECT SYSUTCDATETIME()"')).toBe(true);
    expect(sqlEhPortavel('"SELECT ISNULL(a, 0) FROM app.feedback"')).toBe(true);
  });
});

describe("comentario nao e codigo", () => {
  it("um comentario explicando a regra nao vira violacao", () => {
    // Sem isto, o jeito de calar o alarme seria APAGAR a explicacao — e a
    // proxima pessoa perderia o motivo.
    const conteudo = [
      "// nao use LIMIT aqui: no SQL Server e TOP (n)",
      "/* last_insert_rowid() nao existe em T-SQL */",
      'const q = "SELECT TOP (1) id FROM app.feedback ORDER BY id";'
    ].join("\n");
    expect(sqlEhPortavel(conteudo)).toBe(true);
  });

  it("mas o codigo ao lado do comentario continua sendo analisado", () => {
    const conteudo = ["// comentario inocente", 'const q = "SELECT id FROM feedback";'].join("\n");
    expect(detalhes(conteudo)).toContain("feedback");
  });

  it("nao confunde `https://` com comentario de linha", () => {
    const conteudo = ['// ver https://exemplo/doc', 'const q = "SELECT id FROM feedback";'].join("\n");
    expect(detalhes(conteudo)).toContain("feedback");
  });
});

describe("mapa de schemas", () => {
  it("cobre as tabelas criadas pela 0001_init", () => {
    for (const t of ["users", "sessions", "query_history", "feedback", "suggestions", "rule_versions"]) {
      expect(SCHEMA_DAS_TABELAS[t]).toBe("app");
    }
    expect(SCHEMA_DAS_TABELAS.audit_logs).toBe("audit");
    expect(SCHEMA_DAS_TABELAS.incidents).toBe("audit");
    expect(SCHEMA_DAS_TABELAS.saneamento_runs).toBe("dq");
    expect(SCHEMA_DAS_TABELAS.saneamento_pj_canonica).toBe("curated");
  });
});
