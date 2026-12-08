/**
 * Abstração de PROVIDER de persistência própria do MVP (AF-13 / ADR-020).
 *
 * Hoje o MVP persiste em sql.js (síncrono). O alvo é permitir um provider
 * SQL Server (assíncrono) SEM acoplar o código a um SGBD específico e SEM tocar a
 * base institucional `etcm`. Esta rodada entrega:
 *   - a resolução do provider a partir do ambiente (default `sqljs`);
 *   - a asserção de configuração segura quando o provider for `sqlserver`;
 *   - o CONTRATO assíncrono alvo (interface) para a migração incremental.
 *
 * O provider SQL Server em si (execução contra servidor vivo) NÃO é implementado
 * aqui: depende de host aprovado (ver inventário/ADR) e será introduzido no corte
 * shadow (Fase 11), consumindo este contrato.
 */

import { assertAppTargetIsolated, type ConexaoAlvo } from "./etcmGuard";
import { AppError } from "../../utils/errors";

export type PersistenceProviderKind = "sqljs" | "sqlserver";

/** Ambiente consumido (subconjunto; facilita teste sem acoplar ao schema). */
export type PersistenceEnv = {
  APP_PERSISTENCE_PROVIDER: string;
  /** Lock de escrita do sql.js (AF-13b). Injetado para manter este modulo puro. */
  APP_SQLITE_WRITE_LOCK?: boolean;
  APP_DB_HOST: string;
  APP_DB_INSTANCE: string;
  APP_DB_DATABASE: string;
  APP_DB_USER: string;
  // etcm (institucional, somente leitura) — para checar isolamento:
  SQLSERVER_HOST: string;
  SQLSERVER_DATABASE: string;
  SQLSERVER_USER: string;
};

/**
 * Resolve o provider a partir do valor bruto do flag. Default seguro `sqljs`:
 * apenas o valor exato `sqlserver` (case-insensitive) troca o provider.
 */
export function resolvePersistenceProviderKind(raw: string | null | undefined): PersistenceProviderKind {
  return (raw ?? "").trim().toLowerCase() === "sqlserver" ? "sqlserver" : "sqljs";
}

export type PersistenceConfigCheck = {
  kind: PersistenceProviderKind;
  /** Avisos não bloqueantes (ex.: provider sqljs — mantém limitação de escritor único). */
  warnings: string[];
};

/**
 * Valida a configuração do provider. Quando `sqlserver`:
 *   - host e database da app são obrigatórios;
 *   - o database da app NÃO pode ser `etcm` e não pode coincidir com o do `etcm`
 *     no mesmo servidor (guardas de `etcmGuard`).
 * Lança em configuração insegura/incompleta; retorna avisos caso contrário.
 */
export function assertPersistenceConfig(env: PersistenceEnv): PersistenceConfigCheck {
  const kind = resolvePersistenceProviderKind(env.APP_PERSISTENCE_PROVIDER);
  const warnings: string[] = [];

  if (kind === "sqljs") {
    warnings.push(
      env.APP_SQLITE_WRITE_LOCK !== false
        ? "Persistencia em sql.js: escritor UNICO garantido por lock entre processos (AF-13b). " +
            "O segundo escritor (servidor x CLI) falha de forma visivel em vez de sobrescrever (P0-2 mitigado)."
        : "Persistencia em sql.js com APP_SQLITE_WRITE_LOCK DESLIGADO: servidor e CLI de saneamento " +
            "escrevendo ao mesmo tempo se SOBRESCREVEM SILENCIOSAMENTE (P0-2 ativo)."
    );
    return { kind, warnings };
  }

  // kind === "sqlserver"
  if ((env.APP_DB_HOST ?? "").trim() === "" || (env.APP_DB_DATABASE ?? "").trim() === "") {
    throw new Error(
      "APP_PERSISTENCE_PROVIDER=sqlserver requer APP_DB_HOST e APP_DB_DATABASE configurados."
    );
  }

  const app: ConexaoAlvo = {
    host: env.APP_DB_HOST,
    instance: env.APP_DB_INSTANCE,
    database: env.APP_DB_DATABASE,
    user: env.APP_DB_USER
  };
  const etcm: ConexaoAlvo = {
    host: env.SQLSERVER_HOST,
    instance: "",
    database: env.SQLSERVER_DATABASE,
    user: env.SQLSERVER_USER
  };
  // Lança se o alvo gravável colidir com a base institucional.
  assertAppTargetIsolated(app, etcm);

  if ((env.APP_DB_USER ?? "").trim() !== "" && (env.APP_DB_USER ?? "").trim() === (env.SQLSERVER_USER ?? "").trim()) {
    warnings.push(
      "APP_DB_USER igual ao SQLSERVER_USER: prefira credenciais SEPARADAS (app sem acesso ao etcm)."
    );
  }

  return { kind, warnings };
}

// ---------------------------------------------------------------------------
// CONTRATO ALVO (assíncrono) — guia da migração incremental (Fase 11).
// Ainda NÃO implementado por nenhum provider vivo nesta rodada.
// ---------------------------------------------------------------------------

export type SqlParam = string | number | boolean | null;

/**
 * Cláusula `TOP (n)` com o número VALIDADO e embutido no texto.
 *
 * Por que não `TOP (?)`. O parâmetro do `TOP` fica no INÍCIO do T-SQL e o do
 * `LIMIT` no FIM do SQLite: traduzir um no outro exigiria REORDENAR a lista de
 * parâmetros. Errar essa reordenação troca o recorte por um valor qualquer da
 * consulta — em silêncio, devolvendo linhas de menos ou de mais. A ponte
 * `tsqlParaSqlite` recusa `TOP (?)` justamente por isso.
 *
 * Embutir é seguro aqui e SÓ aqui porque o valor é provado inteiro e dentro de
 * um teto antes de virar texto: nada que venha do cliente atravessa como texto.
 * Passar qualquer outra coisa é erro de programação e falha alto.
 */
export function topSeguro(n: number, teto: number): string {
  if (!Number.isInteger(n) || n < 1 || n > teto) {
    throw new AppError(
      `Limite de linhas invalido: ${String(n)} (esperado inteiro entre 1 e ${teto}). ` +
        "O teto e do servidor; o cliente nao define carga.",
      500,
      "APP_DB_LIMITE_INVALIDO"
    );
  }
  return `TOP (${n})`;
}

/** Aplica o teto do servidor a um pedido do cliente, que pode vir ausente ou absurdo. */
export function limitarLinhas(pedido: number | undefined, padrao: number, teto: number): number {
  const n = Number.isFinite(pedido) ? Math.floor(pedido as number) : padrao;
  return Math.min(Math.max(n, 1), teto);
}

/**
 * Justificativa OBRIGATÓRIA para permitir reexecução automática de uma ESCRITA.
 *
 * Retry de escrita só é seguro se a repetição não puder duplicar efeito. Exigir
 * a prova aqui impede que alguém marque `idempotent: true` por conveniência.
 */
export type IdempotencyProof =
  | {
      /** Uma restrição no banco (PK/UNIQUE) impede a segunda inserção. */
      kind: "unique-constraint";
      /** Nome da constraint/índice que garante isso (documentação e revisão). */
      constraint: string;
    }
  | {
      /** A operação carrega um identificador único e o SQL deduplica por ele. */
      kind: "operation-id";
      operationId: string;
    }
  | {
      /** O statement é naturalmente idempotente (ex.: `IF NOT EXISTS ... CREATE`). */
      kind: "naturally-idempotent";
      motivo: string;
    };

export type TransactionOptions = {
  /**
   * Reexecuta a UNIDADE INTEIRA em caso de deadlock/erro transitório. Só use
   * quando `work` puder ser reexecutada do zero sem efeito colateral externo.
   */
  retryOnTransient?: boolean;
};

/** Interface alvo assíncrona da persistência do MVP (sql.js e SQL Server a implementarão). */
export interface PersistenceProvider {
  readonly kind: PersistenceProviderKind;
  /** LEITURA — pode ter retry automático (repetir um SELECT não tem efeito colateral). */
  get<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | undefined>;
  /** LEITURA — pode ter retry automático. */
  all<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  /**
   * ESCRITA — **NUNCA** repetida automaticamente. Uma falha ambígua (timeout
   * depois de o servidor ter confirmado) repetiria o efeito e duplicaria a linha.
   */
  run(sql: string, params?: SqlParam[]): Promise<void>;
  /** ESCRITA repetível — exige prova de idempotência (ver `IdempotencyProof`). */
  runIdempotent(sql: string, params: SqlParam[], prova: IdempotencyProof): Promise<void>;
  /** Executa vários statements atomicamente (transação). */
  runMany(statements: Array<{ sql: string; params?: SqlParam[] }>): Promise<void>;
  transaction<T>(work: (tx: PersistenceProvider) => Promise<T>, options?: TransactionOptions): Promise<T>;
  close(): Promise<void>;
}
