/**
 * Testes da POLITICA DE RETRY e da GUARDA DE AMBIENTE do provider SQL Server
 * (AF-13, Fases 4 e 5).
 *
 * REGRESSAO REAL (docs/REVISAO_POS_AF13.md D3): o provider aplicava a mesma
 * politica de retry a leituras e a escritas. Um INSERT que falhasse de forma
 * AMBIGUA (servidor confirmou, resposta perdida) seria reexecutado e duplicaria
 * a linha. Agora: leitura repete, escrita comum NAO repete.
 */

import { describe, expect, it, vi } from "vitest";
import { SqlServerPersistenceProvider, avaliarAmbienteAppDb, type AmbienteAppDb } from "./sqlServerProvider";
import type { IdempotencyProof } from "./persistenceProvider";

/** Erro de deadlock do SQL Server (transitorio). */
function deadlock(): Error & { number: number } {
  return Object.assign(new Error("deadlock victim"), { number: 1205 });
}
/** Timeout de request (transitorio e AMBIGUO para escritas). */
function timeout(): Error & { code: string } {
  return Object.assign(new Error("request timeout"), { code: "ETIMEOUT" });
}

/**
 * Monta um provider sobre um `mssql` falso. `respostas` define, por chamada,
 * se lanca ou devolve recordset.
 */
function providerFalso(respostas: Array<() => unknown>) {
  const chamadas: string[] = [];
  let i = 0;

  const request = {
    input: vi.fn(),
    query: vi.fn(async (text: string) => {
      chamadas.push(text);
      const resposta = respostas[Math.min(i, respostas.length - 1)];
      i += 1;
      const r = resposta();
      return r as { recordset: unknown[] };
    })
  };

  class TransactionFalsa {
    begin = vi.fn(async () => {});
    commit = vi.fn(async () => {});
    rollback = vi.fn(async () => {});
  }

  const pool = { request: () => request } as never;
  const mod = {
    Transaction: TransactionFalsa,
    Request: class {
      input = request.input;
      query = request.query;
    }
  } as never;

  return {
    provider: new SqlServerPersistenceProvider(mod, pool),
    chamadas,
    totalChamadas: () => chamadas.length
  };
}

const ok = () => ({ recordset: [{ id: 1 }] });

describe("retry: LEITURA pode repetir", () => {
  it("repete SELECT apos deadlock e devolve o resultado", async () => {
    const { provider, totalChamadas } = providerFalso([
      () => {
        throw deadlock();
      },
      ok
    ]);
    await expect(provider.all("SELECT id FROM app.users")).resolves.toEqual([{ id: 1 }]);
    expect(totalChamadas()).toBe(2);
  });

  it("repete SELECT apos timeout", async () => {
    const { provider, totalChamadas } = providerFalso([
      () => {
        throw timeout();
      },
      ok
    ]);
    await expect(provider.get("SELECT id FROM app.users")).resolves.toEqual({ id: 1 });
    expect(totalChamadas()).toBe(2);
  });

  it("desiste apos o limite de tentativas e propaga o erro", async () => {
    const { provider, totalChamadas } = providerFalso([
      () => {
        throw deadlock();
      }
    ]);
    await expect(provider.all("SELECT id FROM app.users")).rejects.toThrowError(/deadlock/i);
    expect(totalChamadas()).toBe(3); // MAX_TENTATIVAS
  });

  it("NAO repete erro permanente (sintaxe/permissao)", async () => {
    const { provider, totalChamadas } = providerFalso([
      () => {
        throw Object.assign(new Error("permissao negada"), { number: 229 });
      }
    ]);
    await expect(provider.all("SELECT id FROM app.users")).rejects.toThrowError(/permissao/i);
    expect(totalChamadas()).toBe(1);
  });
});

describe("retry: ESCRITA comum NUNCA repete", () => {
  it("INSERT que falha com deadlock e executado UMA unica vez", async () => {
    const { provider, totalChamadas } = providerFalso([
      () => {
        throw deadlock();
      },
      ok
    ]);
    await expect(provider.run("INSERT INTO app.query_history (cnpj_hash) VALUES (?)", ["h"])).rejects.toThrowError(
      /deadlock/i
    );
    expect(totalChamadas()).toBe(1);
  });

  it("INSERT que falha com TIMEOUT (falha ambigua) NAO e repetido", async () => {
    // Este e o caso perigoso: o servidor pode ter gravado e so a resposta ter
    // se perdido. Repetir duplicaria a linha.
    const { provider, totalChamadas } = providerFalso([
      () => {
        throw timeout();
      },
      ok
    ]);
    await expect(provider.run("INSERT INTO audit.audit_logs (action) VALUES (?)", ["x"])).rejects.toThrowError(
      /timeout/i
    );
    expect(totalChamadas()).toBe(1);
  });

  it("UPDATE e DELETE tambem executam uma unica vez", async () => {
    for (const sql of ["UPDATE app.users SET role = ? WHERE id = ?", "DELETE FROM app.sessions WHERE id = ?"]) {
      const { provider, totalChamadas } = providerFalso([
        () => {
          throw deadlock();
        },
        ok
      ]);
      await expect(provider.run(sql, ["a", 1].slice(0, (sql.match(/\?/g) ?? []).length))).rejects.toThrow();
      expect(totalChamadas()).toBe(1);
    }
  });
});

describe("retry: ESCRITA idempotente repete SOMENTE com prova", () => {
  const prova: IdempotencyProof = { kind: "unique-constraint", constraint: "UQ_app_users_username" };

  it("repete quando ha prova de idempotencia", async () => {
    const { provider, totalChamadas } = providerFalso([
      () => {
        throw deadlock();
      },
      ok
    ]);
    await expect(
      provider.runIdempotent("INSERT INTO app.users (username) VALUES (?)", ["a"], prova)
    ).resolves.toBeUndefined();
    expect(totalChamadas()).toBe(2);
  });

  it("recusa quando a prova nao e fornecida", async () => {
    const { provider } = providerFalso([ok]);
    await expect(
      provider.runIdempotent("INSERT INTO app.users (username) VALUES (?)", ["a"], undefined as never)
    ).rejects.toThrowError(/prova de idempotencia/i);
  });
});

describe("retry: TRANSACAO repete a unidade INTEIRA, nunca instrucao isolada", () => {
  it("sem retryOnTransient, a transacao falha na primeira vez", async () => {
    const { provider } = providerFalso([
      ok,
      () => {
        throw deadlock();
      }
    ]);
    let execucoes = 0;
    await expect(
      provider.transaction(async (tx) => {
        execucoes += 1;
        await tx.run("INSERT INTO app.feedback (type) VALUES (?)", ["a"]);
        await tx.run("INSERT INTO app.feedback (type) VALUES (?)", ["b"]);
      })
    ).rejects.toThrow();
    expect(execucoes).toBe(1);
  });

  it("com retryOnTransient, reexecuta a unidade COMPLETA do zero", async () => {
    let chamada = 0;
    const { provider } = providerFalso([
      () => {
        chamada += 1;
        if (chamada === 1) throw deadlock();
        return { recordset: [] };
      }
    ]);
    let execucoes = 0;
    await provider.transaction(
      async (tx) => {
        execucoes += 1;
        await tx.run("INSERT INTO app.feedback (type) VALUES (?)", ["a"]);
      },
      { retryOnTransient: true }
    );
    // a unidade rodou 2x (a primeira abortada), nao 1 instrucao repetida
    expect(execucoes).toBe(2);
  });

  it("dentro da transacao, uma instrucao isolada nao ganha retry proprio", async () => {
    const { provider, totalChamadas } = providerFalso([
      () => {
        throw deadlock();
      },
      ok
    ]);
    await expect(
      provider.transaction(async (tx) => {
        await tx.all("SELECT id FROM app.users");
      })
    ).rejects.toThrow();
    expect(totalChamadas()).toBe(1);
  });
});

describe("avaliarAmbienteAppDb (alvo exato + menor privilegio)", () => {
  const base: AmbienteAppDb = {
    database: "mvp_certidoes_lab",
    instancia: "MVPCERTIDOES",
    login: "TCM\\20386",
    ehSysadmin: false,
    ehDbOwner: false,
    podeCriarTabela: false
  };
  const exigencias = {
    modo: "runtime" as const,
    databaseEsperado: "mvp_certidoes_lab",
    instanciaEsperada: "MVPCERTIDOES",
    etcmHost: "SQL2022-4",
    etcmDatabase: "etcm"
  };

  it("aprova o ambiente correto em runtime", () => {
    expect(avaliarAmbienteAppDb(base, exigencias)).toEqual([]);
  });

  it("RECUSA quando o banco conectado e etcm", () => {
    const f = avaliarAmbienteAppDb({ ...base, database: "etcm" }, exigencias);
    expect(f.join(" ")).toMatch(/SOMENTE LEITURA/i);
  });

  it("RECUSA database divergente do esperado", () => {
    const f = avaliarAmbienteAppDb({ ...base, database: "outro" }, exigencias);
    expect(f.join(" ")).toMatch(/difere do esperado/i);
  });

  it("RECUSA instancia divergente da esperada", () => {
    const f = avaliarAmbienteAppDb({ ...base, instancia: "OUTRA" }, exigencias);
    expect(f.join(" ")).toMatch(/Instancia/i);
  });

  it("RECUSA sysadmin em runtime", () => {
    const f = avaliarAmbienteAppDb({ ...base, ehSysadmin: true }, exigencias);
    expect(f.join(" ")).toMatch(/SYSADMIN/i);
  });

  it("RECUSA db_owner em runtime", () => {
    const f = avaliarAmbienteAppDb({ ...base, ehDbOwner: true }, exigencias);
    expect(f.join(" ")).toMatch(/db_owner/i);
  });

  it("RECUSA DDL em runtime", () => {
    const f = avaliarAmbienteAppDb({ ...base, podeCriarTabela: true }, exigencias);
    expect(f.join(" ")).toMatch(/CREATE TABLE|DDL/i);
  });

  it("modo migrator ACEITA identidade privilegiada, mas ainda exige alvo exato", () => {
    const migrator = { ...exigencias, modo: "migrator" as const };
    expect(
      avaliarAmbienteAppDb({ ...base, ehSysadmin: true, ehDbOwner: true, podeCriarTabela: true }, migrator)
    ).toEqual([]);
    // alvo errado continua reprovando mesmo no migrator
    expect(avaliarAmbienteAppDb({ ...base, database: "etcm" }, migrator).length).toBeGreaterThan(0);
    expect(avaliarAmbienteAppDb({ ...base, instancia: "OUTRA" }, migrator).length).toBeGreaterThan(0);
  });
});
