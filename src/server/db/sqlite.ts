import fs from "node:fs";
import path from "node:path";
import initSqlJs, { Database, SqlJsStatic } from "sql.js";
import { env, resolveFromProject } from "../config/env";
import { acquireSqliteWriteLock, type WriteLockHandle } from "./appDb/sqliteWriteLock";

export type SqlParams = Array<string | number | null>;
export type SqlRow = Record<string, unknown>;

export type OpenOptions = {
  /** Liga/desliga o lock de escrita entre processos (default: env APP_SQLITE_WRITE_LOCK). */
  writeLock?: boolean;
  /** Rotulo do escritor no lock (ex.: "servidor", "cli:saneamento-run"). Sem dado sensivel. */
  label?: string;
};

let sqlJs: SqlJsStatic | null = null;
let localDb: LocalSqlite | null = null;

/** Rotulo default: nome do script em execucao (sem caminho, sem dado sensivel). */
function defaultWriterLabel(): string {
  const entry = process.argv[1];
  return entry ? path.basename(entry) : "node";
}

async function loadSqlJs(): Promise<SqlJsStatic> {
  if (sqlJs) return sqlJs;
  sqlJs = await initSqlJs({
    locateFile: (file) => path.join(process.cwd(), "node_modules", "sql.js", "dist", file)
  });
  return sqlJs;
}

export class LocalSqlite {
  /** Lock de escrita entre processos (AF-13b). Adquirido na PRIMEIRA escrita. */
  private lock: WriteLockHandle | null = null;

  private constructor(
    private readonly db: Database,
    private readonly filePath: string,
    private readonly writeLockEnabled: boolean,
    private readonly label: string
  ) {}

  static async open(sqlitePath: string, options: OpenOptions = {}): Promise<LocalSqlite> {
    const SQL = await loadSqlJs();
    const resolved = resolveFromProject(sqlitePath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    const db = fs.existsSync(resolved) ? new SQL.Database(fs.readFileSync(resolved)) : new SQL.Database();
    db.run("PRAGMA foreign_keys = ON;");
    return new LocalSqlite(
      db,
      resolved,
      options.writeLock ?? env.APP_SQLITE_WRITE_LOCK,
      options.label ?? defaultWriterLabel()
    );
  }

  /**
   * Porteiro de TODA escrita: garante que este processo detem o lock exclusivo do
   * arquivo antes de qualquer mutacao. Falha VISIVELMENTE (409) se outro processo
   * vivo ja escreve no mesmo banco — em vez da sobrescrita silenciosa do P0-2.
   * Leitura nao passa por aqui.
   */
  private beginWrite(): void {
    if (!this.writeLockEnabled || this.lock) return;
    this.lock = acquireSqliteWriteLock(this.filePath, { label: this.label });
  }

  run(sql: string, params: SqlParams = []): void {
    this.beginWrite();
    this.db.run(sql, params);
    this.persist();
  }

  exec(sql: string): void {
    this.beginWrite();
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
    this.beginWrite();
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
    this.beginWrite();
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
    this.beginWrite();
    fs.writeFileSync(this.filePath, Buffer.from(this.db.export()));
  }

  close(): void {
    this.persist();
    this.db.close();
    this.lock?.release();
    this.lock = null;
  }

  /** Diagnostico do lock (sem dado sensivel) para health/diagnostics. */
  writeLockStatus(): { enabled: boolean; held: boolean; label: string; lockPath: string | null } {
    return {
      enabled: this.writeLockEnabled,
      held: this.lock !== null,
      label: this.label,
      lockPath: this.lock?.lockPath ?? null
    };
  }
}

export async function getLocalDb(sqlitePath = "./data/app.sqlite"): Promise<LocalSqlite> {
  if (!localDb) {
    localDb = await LocalSqlite.open(sqlitePath);
  }
  return localDb;
}
