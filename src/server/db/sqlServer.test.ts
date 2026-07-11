import { describe, expect, it } from "vitest";
import { assertReadOnly } from "./sqlServer";

describe("SQL Server — guarda somente leitura", () => {
  it("aceita SELECT e CTEs de leitura", () => {
    expect(() => assertReadOnly("SELECT TOP (10) cod FROM comum.pessoa ORDER BY cod")).not.toThrow();
    expect(() => assertReadOnly("WITH x AS (SELECT cod FROM comum.pessoa) SELECT TOP (1) cod FROM x")).not.toThrow();
  });

  it.each([
    "INSERT INTO x(a) VALUES (1)",
    "UPDATE x SET a = 1",
    "DELETE FROM x",
    "MERGE x USING y ON 1 = 1 WHEN MATCHED THEN UPDATE SET a = 1;",
    "CREATE TABLE x(a int)",
    "EXEC dbo.rotina",
    "GRANT SELECT TO usuario",
    "BACKUP DATABASE etcm TO DISK = 'x'",
    "SELECT cod INTO copia_pessoa FROM comum.pessoa"
  ])("bloqueia comando com potencial de escrita: %s", (query) => {
    expect(() => assertReadOnly(query)).toThrow(/somente leitura/i);
  });
});
