/**
 * MIGRATIONS DO BANCO GRAVAVEL DO MVP (AF-13 / ADR-020, Fase 9).
 *
 * Mecanismo proprio, independente das migrations do sql.js, com:
 *   - tabela de historico (`audit.schema_migrations`);
 *   - versionamento por id ordenavel;
 *   - CHECKSUM (deteccao de migration modificada apos aplicada);
 *   - execucao IDEMPOTENTE (reexecutar nao reaplica);
 *   - TRANSACAO por migration (DDL do SQL Server e transacional);
 *   - logs sem dados sensiveis.
 *
 * GUARDAS (nenhuma migration roda contra a base institucional):
 *   1. nome do database atual != `etcm`  (consultado no servidor, nao na config);
 *   2. nome da instancia esperada;
 *   3. nome do database esperado;
 *   4. allowlist de schemas gravaveis (app, dq, stage, curated, audit).
 * Qualquer violacao ABORTA antes de executar qualquer statement.
 */

import { createHash } from "node:crypto";
import { AppError } from "../../utils/errors";
import { logger } from "../../utils/logger";
import { WRITABLE_SCHEMAS, assertMigrationTarget, assertWritableSchema } from "./etcmGuard";
import type { PersistenceProvider } from "./persistenceProvider";

export type AppMigration = {
  /** Id ordenavel e imutavel, ex.: "0001_init". */
  id: string;
  /** Descricao curta (documentacao/auditoria). */
  name: string;
  /** Statements executados em ordem, dentro de UMA transacao. */
  statements: string[];
};

export type AppliedMigration = {
  migration_id: string;
  checksum: string;
};

/** Checksum estavel do conteudo da migration (normaliza espacos em branco). */
export function computeChecksum(statements: string[]): string {
  const normalizado = statements.map((s) => s.replace(/\s+/g, " ").trim()).join("\n;\n");
  return createHash("sha256").update(normalizado, "utf8").digest("hex");
}

/**
 * Extrai os schemas ALVO de um statement DDL/DML (`app.tabela`, `[dq].[x]`, ...).
 * Usado para impor a allowlist ANTES de executar.
 */
export function extractTargetSchemas(statement: string): string[] {
  const encontrados = new Set<string>();
  const ddl =
    /\b(?:CREATE|ALTER|DROP)\s+(?:TABLE|VIEW|PROCEDURE|FUNCTION|TRIGGER|SEQUENCE|TYPE)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?\[?([A-Za-z_][\w]*)\]?\s*\./gi;
  // Indice traz o schema DEPOIS do ON: CREATE INDEX ix ON curated.tabela(col)
  const indice =
    /\b(?:CREATE|ALTER|DROP)\s+(?:UNIQUE\s+)?(?:CLUSTERED\s+|NONCLUSTERED\s+)?INDEX\s+\[?\w+\]?\s+ON\s+\[?([A-Za-z_][\w]*)\]?\s*\./gi;
  const dml = /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE\s+INTO)\s+\[?([A-Za-z_][\w]*)\]?\s*\./gi;
  for (const regex of [ddl, indice, dml]) {
    let m: RegExpExecArray | null;
    while ((m = regex.exec(statement)) !== null) {
      encontrados.add(m[1].toLowerCase());
    }
  }
  return [...encontrados];
}

/**
 * Valida o conjunto de migrations ANTES de qualquer conexao:
 * ids unicos, ordem crescente e schemas dentro da allowlist.
 */
export function assertMigrationsWellFormed(migrations: AppMigration[]): void {
  const vistos = new Set<string>();
  let anterior = "";
  for (const m of migrations) {
    if (m.id.trim() === "") {
      throw new AppError("Migration sem id.", 500, "APP_DB_MIGRATION_INVALID");
    }
    if (vistos.has(m.id)) {
      throw new AppError(`Migration duplicada: ${m.id}.`, 500, "APP_DB_MIGRATION_DUPLICATED");
    }
    if (anterior !== "" && m.id <= anterior) {
      throw new AppError(
        `Migrations fora de ordem: '${m.id}' apos '${anterior}'. Use ids ordenaveis (0001_, 0002_, ...).`,
        500,
        "APP_DB_MIGRATION_OUT_OF_ORDER"
      );
    }
    vistos.add(m.id);
    anterior = m.id;

    for (const statement of m.statements) {
      for (const schema of extractTargetSchemas(statement)) {
        assertWritableSchema(schema); // lanca fora da allowlist
      }
    }
  }
}

export type MigrationPlan = {
  pendentes: AppMigration[];
  jaAplicadas: string[];
};

/**
 * Decide o que aplicar. PURA — testavel sem servidor.
 * Recusa se uma migration ja aplicada teve seu conteudo ALTERADO (checksum diferente).
 */
export function planMigrations(migrations: AppMigration[], aplicadas: AppliedMigration[]): MigrationPlan {
  const porId = new Map(aplicadas.map((a) => [a.migration_id, a.checksum]));
  const pendentes: AppMigration[] = [];
  const jaAplicadas: string[] = [];

  for (const m of migrations) {
    const checksumAplicado = porId.get(m.id);
    if (checksumAplicado === undefined) {
      pendentes.push(m);
      continue;
    }
    const atual = computeChecksum(m.statements);
    if (checksumAplicado !== atual) {
      throw new AppError(
        `Migration '${m.id}' foi MODIFICADA depois de aplicada (checksum divergente). ` +
          "Crie uma nova migration em vez de editar uma ja aplicada.",
        500,
        "APP_DB_MIGRATION_MODIFIED"
      );
    }
    jaAplicadas.push(m.id);
  }
  return { pendentes, jaAplicadas };
}

const HISTORY_TABLE = "audit.schema_migrations";

const CREATE_HISTORY = `
IF SCHEMA_ID(N'audit') IS NULL EXEC(N'CREATE SCHEMA audit');
IF OBJECT_ID(N'audit.schema_migrations', N'U') IS NULL
CREATE TABLE audit.schema_migrations (
  migration_id NVARCHAR(100)  NOT NULL CONSTRAINT PK_schema_migrations PRIMARY KEY,
  name         NVARCHAR(300)  NOT NULL,
  checksum     CHAR(64)       NOT NULL,
  applied_at   DATETIME2(3)   NOT NULL CONSTRAINT DF_schema_migrations_applied_at DEFAULT SYSUTCDATETIME(),
  applied_by   NVARCHAR(200)  NOT NULL,
  duration_ms  INT            NOT NULL
);`;

export type RunMigrationsOptions = {
  /** Nome de database exigido (ex.: "mvp_certidoes_lab"). */
  expectedDatabase: string;
  /** Nome de instancia exigido (ex.: "MVPCERTIDOES"); vazio dispensa a checagem. */
  expectedInstance?: string;
  /** Identidade registrada no historico (sem segredo). */
  appliedBy?: string;
};

export type RunMigrationsResult = {
  database: string;
  instancia: string;
  aplicadas: string[];
  jaAplicadas: string[];
};

/**
 * Guarda de ambiente executada CONTRA O SERVIDOR (nao contra a configuracao):
 * confirma database/instancia reais e recusa a base institucional.
 */
export async function assertMigrationEnvironment(
  provider: PersistenceProvider,
  options: RunMigrationsOptions
): Promise<{ database: string; instancia: string }> {
  const row = await provider.get<{ db: string; instancia: string | null }>(
    "SELECT DB_NAME() AS db, CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)) AS instancia"
  );
  const database = row?.db ?? "";
  const instancia = row?.instancia ?? "";

  // 1) NUNCA a base institucional.
  assertMigrationTarget({ database, instance: instancia });

  // 2) Database esperado.
  if (database.toLowerCase() !== options.expectedDatabase.trim().toLowerCase()) {
    throw new AppError(
      `Migration abortada: conectado em '${database}', esperado '${options.expectedDatabase}'.`,
      500,
      "APP_DB_UNEXPECTED_DATABASE"
    );
  }

  // 3) Instancia esperada (quando exigida).
  const esperada = (options.expectedInstance ?? "").trim();
  if (esperada !== "" && instancia.toLowerCase() !== esperada.toLowerCase()) {
    throw new AppError(
      `Migration abortada: instancia '${instancia}', esperada '${esperada}'.`,
      500,
      "APP_DB_UNEXPECTED_INSTANCE"
    );
  }

  return { database, instancia };
}

/**
 * Exige a identidade ADMINISTRADOR/MIGRATOR (conta A da Fase 6).
 *
 * A identidade da APLICACAO (conta B) nao tem DDL nem `ALTER` — por desenho. Sem
 * esta checagem, o erro que aparece e um "objeto nao existe ou voce nao tem
 * permissoes" generico, que despista. Com a separacao por UAC (ADR-020), a conta
 * de migracao e a mesma conta Windows em um terminal ELEVADO.
 */
export async function assertMigratorIdentity(provider: PersistenceProvider): Promise<void> {
  const row = await provider.get<{ ehAdmin: number; principal: string }>(
    `SELECT CAST(IS_SRVROLEMEMBER('sysadmin') AS int) AS ehAdmin, SUSER_SNAME() AS principal`
  );
  if (Number(row?.ehAdmin ?? 0) !== 1) {
    throw new AppError(
      `Operacao administrativa recusada: '${row?.principal ?? "?"}' esta conectado com a identidade da APLICACAO ` +
        "(menor privilegio, sem DDL). Rode este comando em um terminal ELEVADO (Executar como Administrador), " +
        "que e a identidade de migracao definida no ADR-020.",
      403,
      "APP_DB_NOT_MIGRATOR"
    );
  }
}

/** Aplica as migrations pendentes. Idempotente: rodar de novo nao reaplica nada. */
export async function runAppDbMigrations(
  provider: PersistenceProvider,
  migrations: AppMigration[],
  options: RunMigrationsOptions
): Promise<RunMigrationsResult> {
  // (a) validacao estatica: ordem, duplicidade e allowlist de schemas.
  assertMigrationsWellFormed(migrations);

  // (b) guardas contra o servidor: identidade correta e ambiente correto.
  await assertMigratorIdentity(provider);
  const { database, instancia } = await assertMigrationEnvironment(provider, options);

  // (c) historico.
  await provider.run(CREATE_HISTORY);
  const aplicadas = await provider.all<AppliedMigration>(
    `SELECT migration_id, checksum FROM ${HISTORY_TABLE} ORDER BY migration_id`
  );

  // (d) plano (detecta migration modificada).
  const { pendentes, jaAplicadas } = planMigrations(migrations, aplicadas);
  const appliedBy = options.appliedBy ?? "migrator";
  const executadas: string[] = [];

  for (const m of pendentes) {
    const inicio = Date.now();
    await provider.transaction(async (tx) => {
      for (const statement of m.statements) {
        await tx.run(statement);
      }
      await tx.run(
        `INSERT INTO ${HISTORY_TABLE} (migration_id, name, checksum, applied_by, duration_ms)
         VALUES (?, ?, ?, ?, ?)`,
        [m.id, m.name, computeChecksum(m.statements), appliedBy, Date.now() - inicio]
      );
    });
    executadas.push(m.id);
    logger.info(`Migration aplicada: ${m.id} (${Date.now() - inicio} ms).`);
  }

  if (executadas.length === 0) {
    logger.info(`Nenhuma migration pendente em ${database} (${jaAplicadas.length} ja aplicadas).`);
  }

  return { database, instancia, aplicadas: executadas, jaAplicadas };
}

/** Situacao das migrations, para preflight/diagnostics (sem dado sensivel). */
export async function getMigrationStatus(
  provider: PersistenceProvider,
  migrations: AppMigration[]
): Promise<{ total: number; aplicadas: number; pendentes: string[]; schemasPermitidos: string[] }> {
  const existeHistorico = await provider.get<{ existe: number }>(
    "SELECT CASE WHEN OBJECT_ID(N'audit.schema_migrations', N'U') IS NULL THEN 0 ELSE 1 END AS existe"
  );
  const aplicadas =
    Number(existeHistorico?.existe ?? 0) === 1
      ? await provider.all<AppliedMigration>(
          `SELECT migration_id, checksum FROM ${HISTORY_TABLE} ORDER BY migration_id`
        )
      : [];
  const { pendentes } = planMigrations(migrations, aplicadas);
  return {
    total: migrations.length,
    aplicadas: aplicadas.length,
    pendentes: pendentes.map((m) => m.id),
    schemasPermitidos: [...WRITABLE_SCHEMAS]
  };
}
