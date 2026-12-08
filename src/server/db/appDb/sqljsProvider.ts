/**
 * PROVIDER ASSINCRONO SOBRE sql.js — a ponte que permite o corte INCREMENTAL.
 *
 * O PROBLEMA QUE ELE RESOLVE. Os nove consumidores listados em
 * `cutoverReadiness.ts` chamam `getLocalDb()` e usam a API SINCRONA do
 * `LocalSqlite`. Converter um deles para o contrato assincrono
 * (`PersistenceProvider`) significava, ate aqui, aponta-lo para o SQL Server no
 * mesmo commit — ou seja, trocar de motor e de contrato de uma vez so, sem poder
 * separar a regressao de contrato da regressao de motor.
 *
 * Com este adaptador a conversao vira DUAS etapas verificaveis:
 *   1. consumidor passa a falar `PersistenceProvider`, AINDA sobre sql.js
 *      (mudanca de forma, comportamento identico, coberta por teste);
 *   2. `APP_PERSISTENCE_PROVIDER=sqlserver` troca a implementacao por baixo,
 *      sem tocar no consumidor.
 *
 * Isto NAO e o corte, e nao adianta o corte: `cutoverReadiness` continua
 * exigindo que a lista de consumidores sincronos esvazie de verdade.
 *
 * SERIALIZACAO. `LocalSqlite` e sincrono e de escritor unico; o contrato daqui e
 * assincrono. Um `await` dentro de `transaction(work)` devolve o controle ao
 * event loop, e outra tarefa poderia chamar `run()` — que PERSISTE, e persistir
 * usa `db.export()`, que fecha e reabre o banco e DESTROI a transacao aberta.
 * Por isso toda operacao passa por um mutex de processo (fila de promessas).
 * Nao ha perda de paralelismo real: o sql.js nao tem nenhum.
 */

import type { LocalSqlite, SqlParams } from "../sqlite";
import { AppError } from "../../utils/errors";
import { traduzirTSqlParaSqlite } from "./tsqlParaSqlite";
import type {
  IdempotencyProof,
  PersistenceProvider,
  SqlParam,
  TransactionOptions
} from "./persistenceProvider";

/**
 * `SqlParam` admite `boolean`; o sql.js so aceita string/number/null.
 * Converte explicitamente, em vez de deixar o driver decidir: `true` virando
 * `"true"` numa coluna INTEGER compara diferente de `1` e some do WHERE.
 */
export function toSqliteParams(params: readonly SqlParam[] = []): SqlParams {
  return params.map((p) => (typeof p === "boolean" ? (p ? 1 : 0) : p));
}

/** Fila de promessas: uma operacao por vez, na ordem de chegada. */
class Mutex {
  private fila: Promise<unknown> = Promise.resolve();

  executar<T>(operacao: () => Promise<T>): Promise<T> {
    const resultado = this.fila.then(operacao, operacao);
    // A fila nunca "quebra": encadeia o resultado ja neutralizado, para que uma
    // falha nao impeca as proximas operacoes de rodar.
    this.fila = resultado.then(
      () => undefined,
      () => undefined
    );
    return resultado;
  }
}

export class SqlJsPersistenceProvider implements PersistenceProvider {
  readonly kind = "sqljs" as const;

  /**
   * Toda consulta que entra aqui e escrita em T-SQL, o dialeto canonico do
   * repositorio e o destino do corte. A ponte reescreve para SQLite e FALHA no
   * que nao sabe provar -- ver `tsqlParaSqlite.ts`.
   *
   * SQL ja portavel atravessa sem alteracao: a ponte nao inventa trabalho.
   */
  private traduzir(sql: string): string {
    return traduzirTSqlParaSqlite(sql).sql;
  }

  constructor(
    private readonly db: LocalSqlite,
    private readonly mutex: Mutex = new Mutex(),
    /** true quando esta instancia e o `tx` entregue a `work` de `transaction`. */
    private readonly dentroDeTransacao = false
  ) {}

  /**
   * Operacoes de dentro da transacao NAO reentram no mutex: ele ja esta tomado
   * pela transacao que as contem, e reentrar seria deadlock imediato.
   */
  private async serializar<T>(operacao: () => T): Promise<T> {
    if (this.dentroDeTransacao) return operacao();
    return this.mutex.executar(async () => operacao());
  }

  async get<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | undefined> {
    const traduzido = this.traduzir(sql);
    return this.serializar(() => this.db.get(traduzido, toSqliteParams(params)) as T | undefined);
  }

  async all<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    const traduzido = this.traduzir(sql);
    return this.serializar(() => this.db.all(traduzido, toSqliteParams(params)) as T[]);
  }

  /** ESCRITA comum: uma vez, sem retry (o contrato proibe repetir escrita). */
  async run(sql: string, params: SqlParam[] = []): Promise<void> {
    const traduzido = this.traduzir(sql);
    await this.serializar(() => {
      if (this.dentroDeTransacao) this.db.runSemPersistir(traduzido, toSqliteParams(params));
      else this.db.run(traduzido, toSqliteParams(params));
    });
  }

  /**
   * Mesma execucao de `run`. O sql.js e local e sincrono: nao ha erro
   * transitorio de rede nem deadlock distribuido para reexecutar. A PROVA
   * continua sendo exigida — ela existe para o ponto de chamada ficar explicito
   * e revisavel, e o mesmo codigo roda depois contra o SQL Server, onde o retry
   * e real.
   */
  async runIdempotent(sql: string, params: SqlParam[], prova: IdempotencyProof): Promise<void> {
    if (!prova || typeof prova.kind !== "string") {
      throw new AppError(
        "runIdempotent exige prova de idempotencia explicita (unique-constraint, operation-id ou naturally-idempotent).",
        500,
        "APP_DB_IDEMPOTENCY_PROOF_MISSING"
      );
    }
    await this.run(sql, params);
  }

  async runMany(statements: Array<{ sql: string; params?: SqlParam[] }>): Promise<void> {
    await this.transaction(async (tx) => {
      for (const s of statements) {
        await tx.run(s.sql, s.params ?? []);
      }
    });
  }

  async transaction<T>(
    work: (tx: PersistenceProvider) => Promise<T>,
    _options: TransactionOptions = {}
  ): Promise<T> {
    // Aninhada: reaproveita a corrente, como faz o provider do SQL Server.
    // O sql.js nao tem SAVEPOINT exposto por este contrato, e abrir uma segunda
    // transacao real seria erro.
    if (this.dentroDeTransacao) return work(this);

    return this.mutex.executar(async () => {
      const tx = new SqlJsPersistenceProvider(this.db, this.mutex, true);
      this.db.beginTransactionScope();
      try {
        const resultado = await work(tx);
        this.db.commitTransactionScope();
        return resultado;
      } catch (error) {
        try {
          this.db.rollbackTransactionScope();
        } catch {
          /* rollback e melhor esforco: nao pode mascarar a causa raiz */
        }
        throw error;
      }
    });

    // `retryOnTransient` e deliberadamente ignorado: sem erro transitorio, repetir
    // a unidade so repetiria o efeito.
  }

  /**
   * NAO fecha o `LocalSqlite`: o ciclo de vida do banco local pertence a
   * `getLocalDb`/`closeLocalDb`, e o hook `onClose` do Fastify ja o encerra.
   * Fechar aqui derrubaria o banco para todos os outros consumidores que ainda
   * usam o singleton durante o corte incremental.
   */
  async close(): Promise<void> {
    /* no-op deliberado — ver comentario acima */
  }
}

/** Cria o provider assincrono sobre uma instancia ja aberta do banco local. */
export function createSqlJsProvider(db: LocalSqlite): SqlJsPersistenceProvider {
  return new SqlJsPersistenceProvider(db);
}
