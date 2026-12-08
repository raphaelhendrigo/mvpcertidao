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

/**
 * Estado do ciclo de vida da instancia.
 *
 * `poisoned` existe porque `sql.js` mantem o banco em MEMORIA: se uma mutacao
 * foi aplicada em memoria e a persistencia FALHOU, a memoria e o disco
 * divergiram. Continuar aceitando escritas nesse estado acumularia mudancas que
 * ninguem sabe se serao gravadas, e leituras retornariam dados que nao existem
 * em disco. O correto e PARAR e exigir reabertura do arquivo.
 */
export type LocalSqliteState = "healthy" | "poisoned" | "closed";

export class LocalSqlite {
  /** Lock de escrita entre processos (AF-13b). Adquirido na PRIMEIRA escrita. */
  private lock: WriteLockHandle | null = null;
  /** true quando ha mutacao em memoria ainda nao persistida. */
  private dirty = false;
  private state: LocalSqliteState = "healthy";
  /** true entre `beginTransactionScope()` e o commit/rollback correspondente. */
  private inTransactionScope = false;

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
    if (this.state === "closed") {
      throw new AppError(
        `Banco local ja fechado: '${operacao}' recusado.`,
        500,
        "APP_SQLITE_CLOSED"
      );
    }
    if (this.state === "poisoned") {
      throw new AppError(
        `Banco local em estado INCONSISTENTE (memoria divergiu do disco depois de uma falha de ` +
          `persistencia): '${operacao}' recusado. Reabra o arquivo para retomar; o conteudo em ` +
          "disco continua sendo a ultima versao gravada com sucesso.",
        500,
        "APP_SQLITE_POISONED"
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
    // Com um escopo de transacao aberto, qualquer escrita que PERSISTA destroi a
    // transacao (persist() usa db.export(), que fecha e reabre o banco). Falhar
    // aqui e visivel; deixar passar perderia a transacao em silencio.
    if (this.inTransactionScope) {
      throw new AppError(
        `'${operacao}' recusado: ha um escopo de transacao aberto. Dentro da transacao use runSemPersistir().`,
        500,
        "APP_SQLITE_WRITE_INSIDE_TRANSACTION"
      );
    }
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

  /**
   * ESCOPO DE TRANSACAO EXPLICITO — para o provider ASSINCRONO (`sqljsProvider`).
   *
   * `transaction()` acima recebe um `work` SINCRONO, e por isso nao serve ao
   * contrato `PersistenceProvider`, cujo `work` e assincrono: nao ha como
   * `await` dentro dele. Estes tres metodos separam inicio, confirmacao e
   * desfazimento para que o provider mantenha a transacao aberta atravessando
   * `await`.
   *
   * A exclusao mutua NAO esta aqui: quem chama e responsavel por serializar
   * (o `sqljsProvider` tem um mutex de processo). O motivo e o mesmo documentado
   * em `transaction()`: `run()`/`exec()` persistem, e `persist()` usa
   * `db.export()`, que fecha e reabre o banco e DESTROI a transacao ativa. Por
   * isso escritas dentro do escopo usam `runSemPersistir()`.
   */
  beginTransactionScope(): void {
    // A checagem de aninhamento vem ANTES de `beginWrite`: com escopo aberto,
    // `beginWrite` recusaria qualquer escrita com a mensagem generica ("use
    // runSemPersistir"), que aqui seria um conselho errado. O diagnostico
    // especifico tem de vencer.
    if (this.inTransactionScope) {
      throw new AppError(
        "Ja existe um escopo de transacao aberto neste banco local. O sql.js nao tem transacao aninhada.",
        500,
        "APP_SQLITE_NESTED_TRANSACTION"
      );
    }
    this.beginWrite("beginTransactionScope");
    this.db.run("BEGIN TRANSACTION;");
    this.inTransactionScope = true;
  }

  commitTransactionScope(): void {
    this.assertTransactionScope("commitTransactionScope");
    this.db.run("COMMIT;");
    this.inTransactionScope = false;
    this.dirty = true;
    this.persist();
  }

  rollbackTransactionScope(): void {
    this.assertTransactionScope("rollbackTransactionScope");
    this.db.run("ROLLBACK;");
    this.inTransactionScope = false;
    // Sem persist(): o ROLLBACK ja descartou as mutacoes em memoria, e o arquivo
    // em disco nunca chegou a receber nada deste escopo.
  }

  /**
   * Escrita DENTRO de um escopo de transacao aberto: nao persiste.
   * Recusa fora do escopo — persistir seria omitido e a escrita se perderia no
   * primeiro `close()`.
   */
  runSemPersistir(sql: string, params: SqlParams = []): void {
    this.assertTransactionScope("runSemPersistir");
    this.db.run(sql, params);
  }

  /** true quando ha um escopo de transacao aberto (uso do provider e dos testes). */
  emTransacao(): boolean {
    return this.inTransactionScope;
  }

  private assertTransactionScope(operacao: string): void {
    this.assertWritable(operacao);
    if (!this.inTransactionScope) {
      throw new AppError(
        `'${operacao}' exige um escopo de transacao aberto (beginTransactionScope).`,
        500,
        "APP_SQLITE_NO_TRANSACTION"
      );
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
      // A mutacao ficou SO em memoria: memoria e disco divergiram. Envenena a
      // instancia para que ninguem presuma que o estado em memoria foi gravado.
      this.state = "poisoned";
      throw error;
    }
  }

  /**
   * Fecha a instancia.
   *
   * ORDEM E GARANTIAS (corrige o ciclo de vida anterior, que marcava `closed`
   * ANTES de persistir e liberava o lock so no fim do caminho felizb):
   *   - o lock e liberado em `finally` — SEMPRE, mesmo se `persist()` ou
   *     `db.close()` lancarem. Um lock preso bloquearia todo escritor futuro;
   *   - tenta fechar o banco em memoria mesmo que a persistencia falhe (liberar
   *     memoria e seguro; o que se perde e a mutacao nao gravada, ja sinalizada
   *     por `poisoned`);
   *   - preserva o erro ORIGINAL: uma falha secundaria no fechamento nao
   *     mascara a causa raiz;
   *   - IDEMPOTENTE: o estado passa a `closed` no `finally`, entao uma segunda
   *     chamada e no-op — inclusive quando a primeira falhou.
   */
  close(): void {
    if (this.state === "closed") return;

    let erroOriginal: unknown = null;
    // Escopo de transacao aberto no fechamento: desfaz. Nada dele foi
    // confirmado (o commit e que persiste), e deixar o escopo aberto faria
    // `persist()` exportar um banco com transacao pendente.
    if (this.inTransactionScope && this.state === "healthy") {
      try {
        this.db.run("ROLLBACK;");
      } catch {
        /* melhor esforco: o banco pode ja estar inconsistente */
      }
      this.inTransactionScope = false;
    }
    // Instancia ENVENENADA nao tenta persistir de novo: a ultima tentativa
    // falhou e a memoria divergiu do disco. Reescrever aqui, no caminho de
    // encerramento, arriscaria gravar um estado que ninguem validou — e o
    // arquivo em disco ja e a ultima versao boa. Fecha e libera, sem escrever.
    if (this.state === "healthy") {
      try {
        // No-op quando readOnly ou quando nao ha mutacao pendente.
        this.persist();
      } catch (error) {
        erroOriginal = error;
      }
    }

    try {
      this.db.close();
    } catch (error) {
      // Nao sobrescreve a causa raiz.
      if (erroOriginal === null) erroOriginal = error;
    } finally {
      try {
        this.lock?.release();
      } catch {
        /* liberar o lock e melhor esforco, mas nunca pode impedir o fechamento */
      }
      this.lock = null;
      this.state = "closed";
    }

    if (erroOriginal !== null) throw erroOriginal;
  }

  /** Estado atual do ciclo de vida (para health/diagnostics e testes). */
  estado(): LocalSqliteState {
    return this.state;
  }

  /** Diagnostico (sem dado sensivel) para health/diagnostics e testes. */
  writeLockStatus(): {
    enabled: boolean;
    held: boolean;
    label: string;
    lockPath: string | null;
    readOnly: boolean;
    dirty: boolean;
    state: LocalSqliteState;
  } {
    return {
      enabled: this.writeLockEnabled,
      held: this.lock !== null,
      label: this.label,
      lockPath: this.lock?.lockPath ?? null,
      readOnly: this.readOnly,
      dirty: this.dirty,
      state: this.state
    };
  }
}

export async function getLocalDb(sqlitePath = "./data/app.sqlite"): Promise<LocalSqlite> {
  if (!localDb) {
    localDb = await LocalSqlite.open(sqlitePath);
  }
  return localDb;
}

/**
 * Fecha o SQLite do singleton, LIBERANDO O LOCK do arquivo.
 *
 * Sem isto, encerrar o processo sem `close()` deixava `<sqlite>.writelock` para
 * tras — foi encontrado exatamente esse residuo (pid morto) no diretorio `data/`.
 * O lock orfao e detectado e reaproveitado na mesma maquina, mas o correto e
 * liberar no encerramento. Idempotente: pode ser chamado mais de uma vez.
 */
export async function closeLocalDb(): Promise<void> {
  const atual = localDb;
  localDb = null; // zera o singleton ANTES, para nao devolver instancia fechada
  if (!atual) return;
  atual.close();
}
