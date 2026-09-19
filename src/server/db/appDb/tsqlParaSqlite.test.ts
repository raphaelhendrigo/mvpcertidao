/**
 * PONTE DE DIALETO — testes.
 *
 * Um tradutor de SQL erra em SILENCIO: a consulta roda, devolve linha, e a
 * linha e outra. Por isso os testes cobrem, em peso, o que ele tem de RECUSAR.
 */

import { describe, expect, it } from "vitest";
import { traduzirTSqlParaSqlite } from "./tsqlParaSqlite";

const t = (sql: string): string => traduzirTSqlParaSqlite(sql).sql;

describe("prefixo de schema", () => {
  it("remove o schema conhecido", () => {
    expect(t("SELECT id FROM app.feedback")).toBe("SELECT id FROM feedback");
    expect(t("INSERT INTO audit.audit_logs (action) VALUES (?)")).toBe(
      "INSERT INTO audit_logs (action) VALUES (?)"
    );
  });

  it("remove em JOIN e em varias tabelas na mesma consulta", () => {
    expect(t("SELECT f.id FROM app.feedback f LEFT JOIN app.users u ON u.id = f.user_id")).toBe(
      "SELECT f.id FROM feedback f LEFT JOIN users u ON u.id = f.user_id"
    );
  });

  it("NAO toca em schema desconhecido — nao e papel dele adivinhar", () => {
    expect(t("SELECT id FROM outro.coisa")).toBe("SELECT id FROM outro.coisa");
  });

  it("NAO mexe dentro de literal de string", () => {
    expect(t("SELECT 'app.feedback' AS texto FROM app.feedback")).toBe(
      "SELECT 'app.feedback' AS texto FROM feedback"
    );
  });

  it("nao confunde alias com prefixo (f.id continua f.id)", () => {
    expect(t("SELECT f.id, u.username FROM app.feedback f JOIN app.users u ON u.id = f.user_id")).toContain(
      "f.id, u.username"
    );
  });
});

describe("TOP -> LIMIT", () => {
  it("move o recorte para o fim", () => {
    expect(t("SELECT TOP (10) id FROM app.feedback ORDER BY id DESC")).toBe(
      "SELECT id FROM feedback ORDER BY id DESC LIMIT 10"
    );
  });

  it("aceita TOP sem parenteses e com DISTINCT", () => {
    expect(t("SELECT TOP 5 id FROM app.feedback")).toBe("SELECT id FROM feedback LIMIT 5");
    expect(t("SELECT DISTINCT TOP (3) type FROM app.feedback")).toBe(
      "SELECT DISTINCT type FROM feedback LIMIT 3"
    );
  });

  it("remove o ponto e virgula final antes de acrescentar o LIMIT", () => {
    expect(t("SELECT TOP (1) id FROM app.feedback;")).toBe("SELECT id FROM feedback LIMIT 1");
  });

  it("RECUSA dois TOP — o LIMIT poderia cair na consulta errada", () => {
    expect(() =>
      t("SELECT TOP (1) id FROM (SELECT TOP (5) id FROM app.feedback) x")
    ).toThrow(/mais de um TOP/i);
  });

  it("RECUSA TOP fora do SELECT principal", () => {
    expect(() => t("INSERT INTO app.feedback SELECT TOP (1) id FROM app.users")).toThrow(
      /TOP fora do SELECT principal/i
    );
  });

  it("RECUSA TOP PERCENT e TOP WITH TIES", () => {
    expect(() => t("SELECT TOP (10) PERCENT id FROM app.feedback")).toThrow(/PERCENT/i);
    expect(() => t("SELECT TOP (10) WITH TIES id FROM app.feedback ORDER BY id")).toThrow(/WITH TIES/i);
  });
});

describe("OUTPUT -> RETURNING", () => {
  it("move o retorno para o fim", () => {
    expect(t("INSERT INTO app.feedback (type) OUTPUT INSERTED.id VALUES (?)")).toBe(
      "INSERT INTO feedback (type) VALUES (?) RETURNING id"
    );
  });

  it("aceita mais de uma coluna", () => {
    expect(t("INSERT INTO app.feedback (type) OUTPUT INSERTED.id, INSERTED.status VALUES (?)")).toBe(
      "INSERT INTO feedback (type) VALUES (?) RETURNING id, status"
    );
  });

  it("RECUSA OUTPUT ... INTO e OUTPUT DELETED", () => {
    expect(() => t("INSERT INTO app.feedback (type) OUTPUT INSERTED.id INTO @t VALUES (?)")).toThrow();
    expect(() => t("DELETE FROM app.feedback OUTPUT DELETED.id")).toThrow(/OUTPUT DELETED/i);
  });
});

describe("funcoes e literais", () => {
  it("SYSUTCDATETIME() vira CURRENT_TIMESTAMP", () => {
    expect(t("UPDATE app.feedback SET updated_at = SYSUTCDATETIME()")).toBe(
      "UPDATE feedback SET updated_at = CURRENT_TIMESTAMP"
    );
  });

  it("ISNULL vira IFNULL", () => {
    expect(t("SELECT ISNULL(observation, '') FROM app.feedback")).toBe(
      "SELECT IFNULL(observation, '') FROM feedback"
    );
  });

  it("literal nacional N'' perde o N, e o conteudo fica intacto", () => {
    expect(t("SELECT id FROM app.feedback WHERE type = N'falso_positivo'")).toBe(
      "SELECT id FROM feedback WHERE type = 'falso_positivo'"
    );
  });

  it("nao tira um N que faz parte de identificador", () => {
    expect(t("SELECT NOME FROM app.feedback")).toContain("NOME");
  });

  it("aspas escapadas dentro do literal nao confundem o mapa", () => {
    const saida = t("SELECT id FROM app.feedback WHERE observation = 'it''s app.users'");
    expect(saida).toContain("'it''s app.users'"); // literal intacto
    expect(saida).toContain("FROM feedback"); // fora do literal, traduzido
  });
});

describe("o que a ponte RECUSA — a parte que evita dado errado", () => {
  const recusados: Array<[string, RegExp]> = [
    ["MERGE app.feedback AS alvo USING x ON 1=1", /MERGE/i],
    ["SELECT id FROM app.feedback ORDER BY id OFFSET 10 ROWS FETCH NEXT 5 ROWS ONLY", /OFFSET/i],
    ["SELECT ROW_NUMBER() OVER (ORDER BY id) FROM app.feedback", /OVER/i],
    ["SELECT id FROM app.feedback WITH (NOLOCK)", /hint/i],
    ["SELECT DATEADD(MINUTE, 5, created_at) FROM app.feedback", /DATEADD/i],
    ["SELECT DATEDIFF(DAY, created_at, created_at) FROM app.feedback", /DATEDIFF/i],
    ["SELECT CONVERT(VARCHAR(10), created_at) FROM app.feedback", /CONVERT/i],
    ["SELECT IIF(1=1, 'a', 'b') FROM app.feedback", /IIF/i],
    ["SELECT SCOPE_IDENTITY()", /SCOPE_IDENTITY/i],
    ["DECLARE @x INT = 1", /DECLARE/i],
    ["EXEC dq.sp_registrar_revisao 1", /EXEC/i]
  ];

  for (const [sql, esperado] of recusados) {
    it(`recusa: ${sql.slice(0, 48)}`, () => {
      expect(() => t(sql)).toThrow(esperado);
    });
  }

  it("a recusa diz o codigo e o porque, nao so 'erro'", () => {
    try {
      t("MERGE app.feedback AS alvo USING x ON 1=1");
      throw new Error("deveria ter recusado");
    } catch (e) {
      expect((e as { code?: string }).code).toBe("APP_DB_TRADUCAO_NAO_SUPORTADA");
      expect((e as Error).message).toMatch(/silencio/i);
    }
  });
});

describe("relatorio do que foi aplicado", () => {
  it("lista as transformacoes, para o diagnostico nao ficar cego", () => {
    const r = traduzirTSqlParaSqlite("SELECT TOP (5) id FROM app.feedback WHERE type = N'x'");
    expect(r.aplicadas).toContain("app.feedback -> feedback");
    expect(r.aplicadas).toContain("TOP (5) -> LIMIT 5");
    expect(r.aplicadas).toContain("N'' -> ''");
  });

  it("SQL ja portavel passa intacto e sem transformacao registrada", () => {
    const r = traduzirTSqlParaSqlite("SELECT 1 AS ok");
    expect(r.sql).toBe("SELECT 1 AS ok");
    expect(r.aplicadas).toEqual([]);
  });
});
