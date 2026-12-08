/**
 * GUARDAS DO MIGRADOR — os caminhos que RECUSAM.
 *
 * Testes puros e rápidos. O comportamento com banco de verdade (carga,
 * idempotência, retomada, reconciliação) é exercitado pelo ensaio
 * `npm run migracao:ensaio`, contra um SQL Server real: um provider falso
 * provaria que o código chama o que acha que chama, não que o SQL Server
 * aceita o que foi enviado — e é justamente aí que `IDENTITY_INSERT`,
 * `DATETIME2` e collation falham.
 */

import { describe, expect, it } from "vitest";
import { somenteLeitura, validarOpcoes } from "./migradorDados";
import type { PersistenceProvider } from "../persistenceProvider";
import { assertOrigemCongelada, assertIdentificadorSeguro, type EstadoDaOrigem } from "./fonteSqlJs";

const origemBase = (lockVivo: boolean | null): EstadoDaOrigem => ({
  caminho: "C:/x/data/app.sqlite",
  bytes: 100,
  sha256: "a".repeat(64),
  integridade: "ok",
  lock:
    lockVivo === null
      ? null
      : { pid: 21180, host: "WKS-RAMON", label: "index.js", acquiredAt: "2026-09-15T15:37:32Z", pidVivo: lockVivo }
});

describe("validarOpcoes — falha FECHADA", () => {
  it("RECUSA quando falta --origem, --destino ou --modo", () => {
    expect(() => validarOpcoes({})).toThrow(/faltam parametros obrigatorios/);
    expect(() => validarOpcoes({ origem: "x" })).toThrow(/--destino/);
    expect(() => validarOpcoes({ origem: "x", destino: "d" })).toThrow(/--modo/);
  });

  it("NAO herda o destino do .env quando --destino e omitido", () => {
    // O `.env` desta maquina aponta para `mvp_certidoes_lab`. Se a omissao
    // caisse nesse padrao, um `--modo corte` gravaria no laboratorio calado.
    expect(() => validarOpcoes({ origem: "x", modo: "corte" })).toThrow(/--destino/);
  });

  it("RECUSA modo desconhecido", () => {
    expect(() => validarOpcoes({ origem: "x", destino: "d", modo: "producao" as never })).toThrow(
      /Modo invalido/
    );
  });

  it("RECUSA 'etcm' como destino, em qualquer modo", () => {
    // A replica institucional e somente leitura. Nem por engano de digitacao.
    for (const modo of ["dry-run", "laboratorio", "corte"] as const) {
      expect(() => validarOpcoes({ origem: "x", destino: "etcm", modo, confirmacao: "etcm" })).toThrow();
    }
  });

  it("RECUSA 'ETCM' em maiusculas (o guarda nao e sensivel a caixa)", () => {
    expect(() => validarOpcoes({ origem: "x", destino: "ETCM", modo: "dry-run" })).toThrow();
  });

  it("modo corte EXIGE --confirmo igual ao --destino", () => {
    expect(() => validarOpcoes({ origem: "x", destino: "prod", modo: "corte" })).toThrow(/--confirmo/);
    expect(() =>
      validarOpcoes({ origem: "x", destino: "prod", modo: "corte", confirmacao: "outro" })
    ).toThrow(/--confirmo/);
    expect(
      validarOpcoes({ origem: "x", destino: "prod", modo: "corte", confirmacao: "prod" }).modo
    ).toBe("corte");
  });

  it("modo laboratorio EXIGE --confirmo laboratorio", () => {
    expect(() => validarOpcoes({ origem: "x", destino: "lab", modo: "laboratorio" })).toThrow(
      /--confirmo laboratorio/
    );
    expect(
      validarOpcoes({ origem: "x", destino: "lab", modo: "laboratorio", confirmacao: "laboratorio" }).destino
    ).toBe("lab");
  });

  it("dry-run NAO exige confirmacao (nao grava nada)", () => {
    expect(validarOpcoes({ origem: "x", destino: "lab", modo: "dry-run" }).modo).toBe("dry-run");
  });

  it("RECUSA tamanho de lote absurdo", () => {
    expect(() =>
      validarOpcoes({ origem: "x", destino: "d", modo: "dry-run", tamanhoLote: 0 })
    ).toThrow(/lote/i);
    expect(() =>
      validarOpcoes({ origem: "x", destino: "d", modo: "dry-run", tamanhoLote: 999999 })
    ).toThrow(/lote/i);
  });
});

describe("assertOrigemCongelada — o congelamento da janela", () => {
  it("origem SEM lock passa em qualquer modo", () => {
    for (const modo of ["dry-run", "laboratorio", "corte"] as const) {
      expect(assertOrigemCongelada(origemBase(null), modo)).toEqual([]);
    }
  });

  it("lock ORFAO (dono morto) nao bloqueia: o arquivo esta parado", () => {
    expect(assertOrigemCongelada(origemBase(false), "corte")).toEqual([]);
  });

  it("lock VIVO em dry-run vira AVISO, nao recusa", () => {
    const avisos = assertOrigemCongelada(origemBase(true), "dry-run");
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatch(/LOCK DE ESCRITA ATIVO/);
    expect(avisos[0]).toMatch(/nada sera gravado/);
  });

  it("lock VIVO RECUSA laboratorio e corte", () => {
    // Migrar de base viva produz copia inconsistente ENTRE TABELAS: a contagem
    // bate e ainda assim faltam linhas gravadas durante a leitura.
    expect(() => assertOrigemCongelada(origemBase(true), "laboratorio")).toThrow(
      /INCONSISTENTE ENTRE TABELAS/
    );
    expect(() => assertOrigemCongelada(origemBase(true), "corte")).toThrow(/homolog:stop|SNAPSHOT/);
  });
});

describe("assertIdentificadorSeguro", () => {
  it("aceita identificadores normais", () => {
    expect(() => assertIdentificadorSeguro("saneamento_pj_alias")).not.toThrow();
  });

  it("RECUSA tentativa de injecao por nome de objeto", () => {
    for (const mau of ["users; DROP TABLE x", "a b", "[users]", "users--", "1abc", ""]) {
      expect(() => assertIdentificadorSeguro(mau), mau).toThrow();
    }
  });
});

describe("somenteLeitura — o dry-run nao consegue gravar", () => {
  const chamadas: string[] = [];
  const base: PersistenceProvider = {
    kind: "sqlserver",
    get: async (sql) => {
      chamadas.push(`get:${sql}`);
      return undefined;
    },
    all: async (sql) => {
      chamadas.push(`all:${sql}`);
      return [];
    },
    run: async (sql) => void chamadas.push(`run:${sql}`),
    runIdempotent: async (sql) => void chamadas.push(`runIdempotent:${sql}`),
    runMany: async () => void chamadas.push("runMany"),
    transaction: async (w) => w(base),
    close: async () => void chamadas.push("close")
  };

  it("deixa passar SELECT simples", async () => {
    chamadas.length = 0;
    const r = somenteLeitura(base);
    await r.get("SELECT DB_NAME() AS db");
    await r.all("  select [id] FROM [app].[users] ORDER BY [id]");
    expect(chamadas).toHaveLength(2);
  });

  it("RECUSA qualquer caminho de escrita, sem tocar o provider real", async () => {
    chamadas.length = 0;
    const r = somenteLeitura(base);
    await expect(r.run("DELETE FROM app.users")).rejects.toThrow(/somente leitura/);
    await expect(r.runIdempotent("UPDATE x SET y = 1", [], {} as never)).rejects.toThrow(/somente leitura/);
    await expect(r.runMany([{ sql: "INSERT INTO x VALUES (1)" }])).rejects.toThrow(/somente leitura/);
    await expect(r.transaction(async () => 1)).rejects.toThrow(/somente leitura/);
    expect(() => r.get("MERGE app.x AS d USING y ON 1=1 WHEN MATCHED THEN DELETE;")).toThrow(/somente leitura/);
    expect(() => r.all("SELECT 1; DELETE FROM app.users")).toThrow(/somente leitura/);
    expect(() => r.all("SELECT [id] INTO app.copia FROM app.users")).toThrow(/somente leitura/);
    await r.close();
    expect(chamadas).toEqual([]);
  });
});
