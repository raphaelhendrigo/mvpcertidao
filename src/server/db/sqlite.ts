import fs from "node:fs";
import path from "node:path";
import initSqlJs, { Database, SqlJsStatic } from "sql.js";
import { resolveFromProject } from "../config/env";

export type SqlParams = Array<string | number | null>;
export type SqlRow = Record<string, unknown>;

let sqlJs: SqlJsStatic | null = null;
let localDb: LocalSqlite | null = null;

async function loadSqlJs(): Promise<SqlJsStatic> {
  if (sqlJs) return sqlJs;
  sqlJs = await initSqlJs({
    locateFile: (file) => path.join(process.cwd(), "node_modules", "sql.js", "dist", file)
  });
  return sqlJs;
}

export class LocalSqlite {
  private constructor(
    private readonly db: Database,
    private readonly filePath: string
  ) {}

  static async open(sqlitePath: string): Promise<LocalSqlite> {
    const SQL = await loadSqlJs();
    const resolved = resolveFromProject(sqlitePath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    const db = fs.existsSync(resolved) ? new SQL.Database(fs.readFileSync(resolved)) : new SQL.Database();
    db.run("PRAGMA foreign_keys = ON;");
    return new LocalSqlite(db, resolved);
  }

  run(sql: string, params: SqlParams = []): void {
    this.db.run(sql, params);
    this.persist();
  }

  exec(sql: string): void {
    this.db.exec(sql);
    this.persist();
  }

  get<T extends SqlRow = SqlRow>(sql: string, params: SqlParams = []): T | undefined {
    const rows = this.all<T>(sql, params);
    return rows[0];
  }

  all<T extends SqlRow = SqlRow>(sql: string, params: SqlParams = []): T[] {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  /**
   * ATENCAO: nao chame this.run()/exec() dentro de work() — eles persistem, e
   * persist() usa db.export(), que fecha/reabre o banco e DESTROI a transacao
   * ativa. Para lotes atomicos use runMany().
   */
  transaction<T>(work: () => T): T {
    this.db.run("BEGIN TRANSACTION;");
    try {
      const result = work();
      this.db.run("COMMIT;");
      this.persist();
      return result;
    } catch (error) {
      this.db.run("ROLLBACK;");
      throw error;
    }
  }

  /** Executa varios statements atomicamente e persiste UMA vez no final. */
  runMany(statements: Array<{ sql: string; params?: SqlParams }>): void {
    this.db.run("BEGIN TRANSACTION;");
    try {
      for (const statement of statements) {
        this.db.run(statement.sql, statement.params ?? []);
      }
      this.db.run("COMMIT;");
    } catch (error) {
      this.db.run("ROLLBACK;");
      throw error;
    }
    this.persist();
  }

  persist(): void {
    fs.writeFileSync(this.filePath, Buffer.from(this.db.export()));
  }

  close(): void {
    this.persist();
    this.db.close();
  }
}

export async function getLocalDb(sqlitePath = "./data/app.sqlite"): Promise<LocalSqlite> {
  if (!localDb) {
    localDb = await LocalSqlite.open(sqlitePath);
  }
  return localDb;
}
