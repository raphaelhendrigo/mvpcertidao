import { describe, expect, it } from "vitest";
import {
  type AppMigration,
  type AppliedMigration,
  assertMigrationEnvironment,
  assertMigrationsWellFormed,
  computeChecksum,
  extractTargetSchemas,
  getMigrationStatus,
  planMigrations,
  runAppDbMigrations
} from "./appDbMigrations";
import { APP_DB_MIGRATIONS } from "./appDbMigrationList";
import type { IdempotencyProof, PersistenceProvider, SqlParam } from "./persistenceProvider";

/**
 * Provider FALSO: registra o que foi executado e simula a tabela de historico.
 * Permite testar o runner inteiro (guardas, transacao, idempotencia) sem servidor.
 */
class FakeProvider implements PersistenceProvider {
  readonly kind = "sqlserver" as const;
  executados: string[] = [];
  historico: AppliedMigration[] = [];
  transacoes = 0;
  rollbacks = 0;
  historicoExiste = false;
  /** Escritas repetiveis, com a prova que as autorizou. */
  provasIdempotencia: Array<{ sql: string; prova: IdempotencyProof }> = [];

  constructor(
    private readonly ambiente: { db: string; instancia: string; ehMigrator?: boolean },
    private readonly falharEm?: string
  ) {}

  async get<T = Record<string, unknown>>(sql: string): Promise<T | undefined> {
    if (sql.includes("IS_SRVROLEMEMBER")) {
      return {
        ehAdmin: this.ambiente.ehMigrator === false ? 0 : 1,
        principal: "TCM\\teste"
      } as T;
    }
    if (sql.includes("DB_NAME()")) {
      return { db: this.ambiente.db, instancia: this.ambiente.instancia } as T;
    }
    if (sql.includes("schema_migrations', N'U')")) {
      return { existe: this.historicoExiste ? 1 : 0 } as T;
    }
    return undefined;
  }

  async all<T = Record<string, unknown>>(sql: string): Promise<T[]> {
    if (sql.includes("FROM audit.schema_migrations")) return this.historico as unknown as T[];
    return [];
  }

  async run(sql: string, params: SqlParam[] = []): Promise<void> {
    if (this.falharEm && sql.includes(this.falharEm)) throw new Error("falha simulada");
    this.executados.push(sql);
    if (sql.includes("CREATE TABLE") && sql.includes("audit.schema_migrations")) this.historicoExiste = true;
    if (sql.includes("INSERT INTO audit.schema_migrations")) {
      this.historico.push({ migration_id: String(params[0]), checksum: String(params[2]) });
      this.historicoExiste = true;
    }
  }

  /**
   * ESCRITA REPETIVEL. Entrou no contrato `PersistenceProvider` quando a
   * deteccao passou a exigir prova de idempotencia, e este duble ficou para
   * tras — era a origem de 16 dos erros de typecheck que o gate dos testes
   * excluia.
   *
   * Nao delega direto a `run`: guarda a PROVA junto do statement. Um duble que
   * aceitasse qualquer prova sem registra-la tornaria impossivel um teste
   * verificar que a chamada declarou a constraint certa.
   */
  async runIdempotent(sql: string, params: SqlParam[], prova: IdempotencyProof): Promise<void> {
    this.provasIdempotencia.push({ sql, prova });
    await this.run(sql, params);
  }

  async runMany(statements: Array<{ sql: string; params?: SqlParam[] }>): Promise<void> {
    await this.transaction(async (tx) => {
      for (const s of statements) await tx.run(s.sql, s.params ?? []);
    });
  }

  async transaction<T>(work: (tx: PersistenceProvider) => Promise<T>): Promise<T> {
    this.transacoes += 1;
    const antesHistorico = [...this.historico];
    const antesExec = [...this.executados];
    try {
      return await work(this);
    } catch (error) {
      this.rollbacks += 1;
      this.historico = antesHistorico;
      this.executados = antesExec;
      throw error;
    }
  }

  async close(): Promise<void> {}
}

const migrationValida: AppMigration = {
  id: "0001_init",
  name: "inicial",
  statements: ["CREATE TABLE app.users (id INT);", "CREATE TABLE audit.audit_logs (id INT);"]
};

describe("computeChecksum", () => {
  it("e estavel para o mesmo conteudo, ignorando espacos irrelevantes", () => {
    expect(computeChecksum(["CREATE   TABLE app.x (id INT);"])).toBe(computeChecksum(["CREATE TABLE app.x (id INT);"]));
  });

  it("muda quando o conteudo muda", () => {
    expect(computeChecksum(["CREATE TABLE app.x (id INT);"])).not.toBe(
      computeChecksum(["CREATE TABLE app.x (id BIGINT);"])
    );
  });
});

describe("extractTargetSchemas", () => {
  it("extrai schema de DDL e de DML", () => {
    expect(extractTargetSchemas("CREATE TABLE app.users (id INT);")).toEqual(["app"]);
    expect(extractTargetSchemas("CREATE INDEX IX ON [curated].[pj] (id);")).toEqual(["curated"]);
    expect(extractTargetSchemas("INSERT INTO dq.metrics (k) VALUES (1);")).toEqual(["dq"]);
  });

  it("ignora statements sem schema explicito", () => {
    expect(extractTargetSchemas("SELECT 1")).toEqual([]);
  });

  it("pega o schema de indices reais do catalogo (schema vem depois do ON)", () => {
    const statement =
      "IF INDEXPROPERTY(OBJECT_ID(N'audit.audit_logs'), N'IX_a', N'IndexID') IS NULL " +
      "CREATE INDEX IX_a ON audit.audit_logs(occurred_at);";
    expect(extractTargetSchemas(statement)).toContain("audit");
  });

  it("NAO confunde o ON de um JOIN com alvo de indice", () => {
    expect(extractTargetSchemas("SELECT a.id FROM app.users a JOIN app.sessions s ON s.user_id = a.id")).toEqual([]);
  });
});

describe("assertMigrationsWellFormed", () => {
  it("aceita catalogo valido", () => {
    expect(() => assertMigrationsWellFormed([migrationValida])).not.toThrow();
  });

  it("recusa ids duplicados", () => {
    expect(() => assertMigrationsWellFormed([migrationValida, { ...migrationValida }])).toThrowError(/duplicada/i);
  });

  it("recusa ordem decrescente", () => {
    const segunda: AppMigration = { id: "0000_antes", name: "x", statements: ["CREATE TABLE app.y (id INT);"] };
    expect(() => assertMigrationsWellFormed([migrationValida, segunda])).toThrowError(/fora de ordem/i);
  });

  it("recusa schema FORA da allowlist (defesa contra escrever onde nao deve)", () => {
    const fora: AppMigration = {
      id: "0002_fora",
      name: "x",
      statements: ["CREATE TABLE dbo.coisa (id INT);"]
    };
    expect(() => assertMigrationsWellFormed([migrationValida, fora])).toThrowError(/allowlist/i);
  });
});

describe("planMigrations", () => {
  it("aponta pendentes quando o historico esta vazio", () => {
    const plano = planMigrations([migrationValida], []);
    expect(plano.pendentes.map((m) => m.id)).toEqual(["0001_init"]);
    expect(plano.jaAplicadas).toEqual([]);
  });

  it("nao reaplica migration ja aplicada com o mesmo checksum (idempotencia)", () => {
    const aplicadas = [{ migration_id: "0001_init", checksum: computeChecksum(migrationValida.statements) }];
    const plano = planMigrations([migrationValida], aplicadas);
    expect(plano.pendentes).toEqual([]);
    expect(plano.jaAplicadas).toEqual(["0001_init"]);
  });

  it("DETECTA migration modificada apos aplicada", () => {
    const aplicadas = [{ migration_id: "0001_init", checksum: "checksum-antigo" }];
    expect(() => planMigrations([migrationValida], aplicadas)).toThrowError(/MODIFICADA/i);
  });
});

describe("assertMigrationEnvironment (guardas contra etcm)", () => {
  const opcoes = { expectedDatabase: "mvp_certidoes_lab", expectedInstance: "MVPCERTIDOES" };

  it("aceita o ambiente esperado", async () => {
    const p = new FakeProvider({ db: "mvp_certidoes_lab", instancia: "MVPCERTIDOES" });
    await expect(assertMigrationEnvironment(p, opcoes)).resolves.toEqual({
      database: "mvp_certidoes_lab",
      instancia: "MVPCERTIDOES"
    });
  });

  it("ABORTA se o database conectado for etcm", async () => {
    const p = new FakeProvider({ db: "etcm", instancia: "MVPCERTIDOES" });
    await expect(assertMigrationEnvironment(p, opcoes)).rejects.toThrowError(/BLOQUEADA/i);
  });

  it("ABORTA se o database for diferente do esperado", async () => {
    const p = new FakeProvider({ db: "outro_banco", instancia: "MVPCERTIDOES" });
    await expect(assertMigrationEnvironment(p, opcoes)).rejects.toThrowError(/esperado/i);
  });

  it("ABORTA se a instancia for diferente da esperada", async () => {
    const p = new FakeProvider({ db: "mvp_certidoes_lab", instancia: "OUTRA" });
    await expect(assertMigrationEnvironment(p, opcoes)).rejects.toThrowError(/instancia/i);
  });
});

describe("runAppDbMigrations", () => {
  const opcoes = { expectedDatabase: "mvp_certidoes_lab", expectedInstance: "MVPCERTIDOES", appliedBy: "teste" };

  it("aplica a migration pendente dentro de UMA transacao e registra no historico", async () => {
    const p = new FakeProvider({ db: "mvp_certidoes_lab", instancia: "MVPCERTIDOES" });
    const r = await runAppDbMigrations(p, [migrationValida], opcoes);

    expect(r.aplicadas).toEqual(["0001_init"]);
    expect(p.transacoes).toBe(1);
    expect(p.historico).toHaveLength(1);
    expect(p.historico[0].checksum).toBe(computeChecksum(migrationValida.statements));
    expect(p.executados.some((s) => s.includes("CREATE TABLE app.users"))).toBe(true);
  });

  it("e IDEMPOTENTE: a segunda execucao nao reaplica nada", async () => {
    const p = new FakeProvider({ db: "mvp_certidoes_lab", instancia: "MVPCERTIDOES" });
    await runAppDbMigrations(p, [migrationValida], opcoes);
    const segunda = await runAppDbMigrations(p, [migrationValida], opcoes);

    expect(segunda.aplicadas).toEqual([]);
    expect(segunda.jaAplicadas).toEqual(["0001_init"]);
    expect(p.transacoes).toBe(1); // nenhuma transacao nova
  });

  it("faz ROLLBACK e nao registra historico quando um statement falha", async () => {
    const p = new FakeProvider({ db: "mvp_certidoes_lab", instancia: "MVPCERTIDOES" }, "audit.audit_logs");
    await expect(runAppDbMigrations(p, [migrationValida], opcoes)).rejects.toThrowError(/falha simulada/);
    expect(p.rollbacks).toBe(1);
    expect(p.historico).toHaveLength(0);
  });

  it("RECUSA quando quem roda e a identidade da APLICACAO (sem DDL), sem executar nada", async () => {
    const p = new FakeProvider({ db: "mvp_certidoes_lab", instancia: "MVPCERTIDOES", ehMigrator: false });
    await expect(runAppDbMigrations(p, [migrationValida], opcoes)).rejects.toThrowError(/identidade da APLICACAO/i);
    expect(p.executados).toEqual([]);
    expect(p.transacoes).toBe(0);
  });

  it("NAO executa nada quando o alvo e a base institucional etcm", async () => {
    const p = new FakeProvider({ db: "etcm", instancia: "MVPCERTIDOES" });
    await expect(runAppDbMigrations(p, [migrationValida], opcoes)).rejects.toThrowError(/BLOQUEADA/i);
    expect(p.executados).toEqual([]);
    expect(p.transacoes).toBe(0);
  });
});

describe("catalogo REAL de migrations do MVP", () => {
  it("passa na validacao estatica (ordem, unicidade e allowlist de schemas)", () => {
    expect(() => assertMigrationsWellFormed(APP_DB_MIGRATIONS)).not.toThrow();
  });

  it("nao referencia nenhum schema fora de app/dq/stage/curated/audit/piloto/emissao", () => {
    // `piloto` entrou com a 0010 (piloto real restrito): registro do snapshot,
    // ondas e reconciliacao. `emissao` entrou com a 0013 (ADR-025): pedidos,
    // conferencias, minutas, lotes e o recorte do eTCM da emissao por CNPJ.
    // Qualquer OUTRO schema continua proibido.
    const permitidos = new Set(["app", "dq", "stage", "curated", "audit", "piloto", "emissao"]);
    for (const m of APP_DB_MIGRATIONS) {
      for (const statement of m.statements) {
        for (const schema of extractTargetSchemas(statement)) {
          expect(permitidos.has(schema), `${m.id}: schema '${schema}'`).toBe(true);
        }
      }
    }
  });

  it("aplica o catalogo real de ponta a ponta contra o provider falso", async () => {
    const p = new FakeProvider({ db: "mvp_certidoes_lab", instancia: "MVPCERTIDOES" });
    const r = await runAppDbMigrations(p, APP_DB_MIGRATIONS, {
      expectedDatabase: "mvp_certidoes_lab",
      expectedInstance: "MVPCERTIDOES"
    });
    expect(r.aplicadas).toEqual(APP_DB_MIGRATIONS.map((m) => m.id));
  });
});

describe("getMigrationStatus", () => {
  it("reporta total, aplicadas, pendentes e a allowlist de schemas", async () => {
    const p = new FakeProvider({ db: "mvp_certidoes_lab", instancia: "MVPCERTIDOES" });
    const antes = await getMigrationStatus(p, [migrationValida]);
    expect(antes).toMatchObject({ total: 1, aplicadas: 0, pendentes: ["0001_init"] });
    expect(antes.schemasPermitidos).toContain("curated");

    await runAppDbMigrations(p, [migrationValida], {
      expectedDatabase: "mvp_certidoes_lab",
      expectedInstance: "MVPCERTIDOES"
    });
    const depois = await getMigrationStatus(p, [migrationValida]);
    expect(depois).toMatchObject({ total: 1, aplicadas: 1, pendentes: [] });
  });
});
