/**
 * GUARDAS ANTI-etcm PARA A PERSISTÊNCIA PRÓPRIA DO MVP (AF-13 / ADR-020).
 *
 * A base institucional `etcm` é remota e SOMENTE LEITURA. O banco gravável do MVP
 * (`mvp_certidoes_lab`, futura instância local `MVPCERTIDOES`) é SEPARADO e nunca
 * pode ser confundido com `etcm`. Este módulo concentra as verificações puras que:
 *   - recusam qualquer alvo de escrita/migration cujo database seja `etcm`;
 *   - restringem migrations aos schemas graváveis autorizados (allowlist);
 *   - garantem que a conexão da app não coincide com a do `etcm`.
 *
 * Módulo PURO (sem I/O). Usado pelas guardas de startup e pelo runner de migration.
 */

import { AppError } from "../../utils/errors";

/** Nomes reservados que jamais podem ser alvo de escrita/migration da app. */
export const RESERVED_READONLY_DATABASES = ["etcm"] as const;

/** Schemas graváveis autorizados no banco do MVP (Fase 7 do plano AF-13). */
// `piloto`: registro do snapshot, ondas e reconciliacao do PILOTO REAL (migration 0010).
// `emissao` (0013, ADR-025): pedidos, conferencias, minutas, lotes e o recorte do eTCM da emissao por CNPJ.
export const WRITABLE_SCHEMAS = ["app", "dq", "stage", "curated", "audit", "piloto", "emissao"] as const;
export type WritableSchema = (typeof WRITABLE_SCHEMAS)[number];

function norm(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/** true se o nome do database é (case-insensitive) uma base institucional read-only. */
export function isReadOnlyInstitutionalDatabase(name: string | null | undefined): boolean {
  const n = norm(name);
  return RESERVED_READONLY_DATABASES.some((reserved) => reserved === n);
}

/**
 * Recusa se o database alvo for a base institucional read-only (`etcm`) ou vazio.
 * `context` entra na mensagem para facilitar diagnóstico (sem dado sensível).
 */
export function assertNotReadOnlyDatabase(name: string | null | undefined, context = "operacao"): void {
  const n = norm(name);
  if (n === "") {
    throw new AppError(
      `Persistencia do MVP: database alvo vazio em ${context}. Configure APP_DB_DATABASE.`,
      500,
      "APP_DB_TARGET_EMPTY"
    );
  }
  if (isReadOnlyInstitutionalDatabase(n)) {
    throw new AppError(
      `Persistencia do MVP: escrita/migration em '${n}' BLOQUEADA (${context}). ` +
        "A base institucional e SOMENTE LEITURA; use o banco gravavel separado do MVP.",
      400,
      "APP_DB_TARGET_IS_ETCM"
    );
  }
}

/** true se o schema pertence à allowlist de schemas graváveis do MVP. */
export function isWritableSchema(schema: string | null | undefined): boolean {
  const s = norm(schema);
  return WRITABLE_SCHEMAS.some((allowed) => allowed === s);
}

/** Recusa migration/escrita fora dos schemas graváveis autorizados. */
export function assertWritableSchema(schema: string | null | undefined): void {
  if (!isWritableSchema(schema)) {
    throw new AppError(
      `Persistencia do MVP: schema '${norm(schema)}' fora da allowlist (${WRITABLE_SCHEMAS.join(", ")}).`,
      400,
      "APP_DB_SCHEMA_NOT_ALLOWED"
    );
  }
}

export type ConexaoAlvo = {
  host?: string | null;
  instance?: string | null;
  database?: string | null;
  user?: string | null;
};

/**
 * Garante que o alvo gravável da app está ISOLADO da base institucional:
 *   - o database da app não pode ser `etcm`;
 *   - o database da app não pode coincidir com o database configurado do `etcm`
 *     no MESMO servidor (evita cruzar pools por engano).
 */
export function assertAppTargetIsolated(app: ConexaoAlvo, etcm: ConexaoAlvo): void {
  assertNotReadOnlyDatabase(app.database, "conexao da aplicacao");

  const mesmoServidor = norm(app.host) === norm(etcm.host) && norm(app.instance) === norm(etcm.instance);
  const mesmoBanco = norm(app.database) !== "" && norm(app.database) === norm(etcm.database);
  if (mesmoServidor && mesmoBanco) {
    throw new AppError(
      "Persistencia do MVP: a conexao gravavel da app coincide com a base institucional " +
        "(mesmo servidor e mesmo database). Configure um banco SEPARADO para o MVP.",
      400,
      "APP_DB_COLLIDES_WITH_ETCM"
    );
  }
}

/**
 * Guarda composta antes de rodar qualquer migration no SQL Server do MVP.
 * Toda migration DEVE falhar se o database atual for `etcm`.
 */
export function assertMigrationTarget(params: {
  database: string | null | undefined;
  instance?: string | null;
}): void {
  assertNotReadOnlyDatabase(params.database, "migration");
}
