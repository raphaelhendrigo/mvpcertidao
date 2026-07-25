import fs from "node:fs";
import path from "node:path";
import initSqlJs, { Database, SqlJsStatic } from "sql.js";
import { env, resolveFromProject } from "../config/env";
import { AppError } from "../utils/errors";
import { acquireSqliteWriteLock, type WriteLockHandle } from "./appDb/sqliteWriteLock";

export type SqlParams = Array<string | number | null>;
export type SqlRow = Record<string, unknown>;

export type OpenOptions = {
  /** Liga/desliga o lock de escrita entre processos (default: env APP_SQLITE_WRITE_LOCK). */
  writeLock?: boolean;
  /** Rotulo do escritor no lock (ex.: "servidor", "cli:saneamento-run"). Sem dado sensivel. */
  label?: string;
  /**
   * SOMENTE LEITURA: qualquer tentativa de mutacao lanca, e `close()` NAO escreve.
   *
   * Existe porque `writeLock:false` NAO significa "nao escreve" — significa apenas
   * "nao adquire lock", o que e pior: escreveria SEM protecao de concorrencia.
   */
  readOnly?: boolean;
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
  /** true quando ha mutacao em memoria ainda nao persistida. */
  private dirty = false;
  private closed = false;

  private constructor(
    private readonly db: Database,
    private readonly filePath: string,
    private readonly writeLockEnabled: boolean,
    private readonly label: string,
    private readonly readOnly: boolean
  ) {}

  static async open(sqlitePath: string, options: OpenOptions = {}): Promise<LocalSqlite> {
    const SQL = await loadSqlJs();
    const resolved = resolveFromProject(sqlitePath);
    const readOnly = options.readOnly ?? false;

    if (readOnly && !fs.existsSync(resolved)) {
      throw new AppError(
        `Banco local nao encontrado para leitura: ${resolved}.`,
        404,
        "APP_SQLITE_NOT_FOUND"
      );
    }
    if (!readOnly) fs.mkdirSync(path.dirname(resolved), { recursive: true });

    const db = fs.existsSync(resolved) ? new SQL.Database(fs.readFileSync(resolved)) : new SQL.Database();
    db.run("PRAGMA foreign_keys = ON;");

    return new LocalSqlite(
      db,
      resolved,
      options.writeLock ?? env.APP_SQLITE_WRITE_LOCK,
      options.label ?? defaultWriterLabel(),
      readOnly
    );
  }

  /** Recusa qualquer mutacao quando o banco foi aberto somente para leitura. */
  private assertWritable(operacao: string): void {
    if (this.readOnly) {
      throw new AppError(
        `Banco local aberto SOMENTE LEITURA: '${operacao}' recusado. ` +
          "Reabra sem readOnly se a escrita for realmente pretendida.",
        403,
        "APP_SQLITE_READ_ONLY"
      );
    }
  }

  /**
   * Porteiro de TODA escrita: recusa se o banco e somente leitura e garante que
   * este processo detem o lock exclusivo do arquivo antes de qualquer mutacao.
   * Falha VISIVELMENTE (409) se outro processo vivo ja escreve no mesmo banco —
   * em vez da sobrescrita silenciosa do P0-2. Leitura nao passa por aqui.
   */
  private beginWrite(operacao: string): void {
    this.assertWritable(operacao);
    if (!this.writeLockEnabled || this.lock) return;
    this.lock = acquireSqliteWriteLock(this.filePath, { label: this.label });
  }

  run(sql: string, params: SqlParams = []): void {
    this.beginWrite("run");
    this.db.run(sql, params);
    this.dirty = true;
    this.persist();
  }

  exec(sql: string): void {
    this.beginWrite("exec");
    this.db.exec(sql);
    this.dirty = true;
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
    this.beginWrite("transaction");
    this.db.run("BEGIN TRANSACTION;");
    try {
      const result = work();
      this.db.run("COMMIT;");
      this.dirty = true;
      this.persist();
      return result;
    } catch (error) {
      this.db.run("ROLLBACK;");
      throw error;
    }
  }

  /** Executa varios statements atomicamente e persiste UMA vez no final. */
  runMany(statements: Array<{ sql: string; params?: SqlParams }>): void {
    this.beginWrite("runMany");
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
    this.dirty = true;
    this.persist();
  }

  /**
   * Persiste o banco em disco de forma ATOMICA.
   *
   * `sql.js` mantem tudo em memoria: persistir e reescrever o arquivo INTEIRO.
   * Escrever direto sobre o arquivo final significa que uma falha no meio
   * (disco cheio, processo morto, antivirus) deixaria o banco TRUNCADO — e este
   * arquivo e justamente o rollback do MVP. Por isso: grava em temporario no
   * MESMO diretorio (mesmo volume, requisito do rename atomico), faz fsync e
   * so entao renomeia por cima. O rename e atomico no NTFS e em POSIX.
   *
   * No-op quando nao ha mutacao pendente (`dirty === false`): abrir para ler e
   * fechar NAO altera o arquivo.
   */
  persist(): void {
    if (this.readOnly) {
      // Nunca escreve em modo leitura. Silencioso de proposito: `close()` chama
      // persist() no caminho normal, e um throw aqui quebraria o fechamento.
      return;
    }
    if (!this.dirty) return;

    this.beginWrite("persist");

    const dir = path.dirname(this.filePath);
    const temporario = path.join(dir, `.${path.basename(this.filePath)}.${process.pid}.tmp`);
    const conteudo = Buffer.from(this.db.export());

    let fd: number | null = null;
    try {
      fd = fs.openSync(temporario, "w");
      fs.writeSync(fd, conteudo);
      try {
        fs.fsyncSync(fd); // durabilidade antes do rename; ignorado se nao suportado
      } catch {
        /* fsync indisponivel no sistema de arquivos — segue */
      }
      fs.closeSync(fd);
      fd = null;
      fs.renameSync(temporario, this.filePath); // troca ATOMICA
      this.dirty = false;
    } catch (error) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          /* melhor esforco */
        }
      }
      // Falha NAO pode destruir o arquivo anterior: apaga so o temporario.
      try {
        fs.rmSync(temporario, { force: true });
      } catch {
        /* melhor esforco */
      }
      throw error;
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    // persist() e no-op quando readOnly ou quando nao ha mutacao pendente.
    this.persist();
    this.db.close();
    this.lock?.release();
    this.lock = null;
  }

  /** Diagnostico (sem dado sensivel) para health/diagnostics e testes. */
  writeLockStatus(): {
    enabled: boolean;
    held: boolean;
    label: string;
    lockPath: string | null;
    readOnly: boolean;
    dirty: boolean;
  } {
    return {
      enabled: this.writeLockEnabled,
      held: this.lock !== null,
      label: this.label,
      lockPath: this.lock?.lockPath ?? null,
      readOnly: this.readOnly,
      dirty: this.dirty
    };
  }
}

export async function getLocalDb(sqlitePath = "./data/app.sqlite"): Promise<LocalSqlite> {
  if (!localDb) {
    localDb = await LocalSqlite.open(sqlitePath);
  }
  return localDb;
}
