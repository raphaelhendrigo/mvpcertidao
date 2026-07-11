import { env } from "../config/env";
import { hashPassword } from "../auth/password";
import { RULE_VERSION } from "../domain/rules/riskRules";
import { LocalSqlite, getLocalDb } from "./sqlite";

export async function migrateLocalDb(db?: LocalSqlite): Promise<void> {
  const activeDb = db ?? (await getLocalDb(env.SQLITE_PATH));
  activeDb.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'analista', 'visualizador')),
      can_view_full_cnpj INTEGER NOT NULL DEFAULT 0,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      username TEXT,
      occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      ip TEXT,
      method TEXT NOT NULL,
      route TEXT NOT NULL,
      action TEXT NOT NULL,
      cnpj_hash TEXT,
      cnpj_masked TEXT,
      class_returned TEXT,
      response_time_ms INTEGER,
      success INTEGER NOT NULL,
      error_message TEXT,
      rule_version TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS query_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      cnpj_hash TEXT NOT NULL,
      cnpj_masked TEXT NOT NULL,
      class_returned TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      cnpj_hash TEXT,
      cnpj_masked TEXT,
      type TEXT NOT NULL,
      observation TEXT,
      status TEXT NOT NULL DEFAULT 'novo',
      class_returned TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS suggestions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'novo',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      level TEXT NOT NULL,
      message TEXT NOT NULL,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS rule_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    -- ------------------------------------------------------------------
    -- Frente de saneamento (2026-07-07): camada curada LOCAL, versionada
    -- por run. NUNCA armazena CNPJ completo, CPF ou razao social completa
    -- (apenas hash, mascara e preview truncado). Ver docs/saneamento/04.
    -- ------------------------------------------------------------------

    CREATE TABLE IF NOT EXISTS saneamento_runs (
      id TEXT PRIMARY KEY,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      status TEXT NOT NULL CHECK (status IN ('executando', 'concluido', 'erro', 'cancelado')),
      mode TEXT NOT NULL CHECK (mode IN ('mock', 'dry_run', 'real')),
      source_database TEXT NOT NULL,
      rule_version TEXT NOT NULL,
      total_records INTEGER NOT NULL DEFAULT 0,
      total_errors INTEGER NOT NULL DEFAULT 0,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS saneamento_metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      metric_key TEXT NOT NULL,
      metric_value REAL NOT NULL,
      metric_group TEXT NOT NULL,
      description TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES saneamento_runs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS saneamento_pj_canonica (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      cnpj_hash TEXT NOT NULL,
      cnpj_masked TEXT NOT NULL,
      cnpj_raiz_hash TEXT,
      cnpj_valido INTEGER NOT NULL DEFAULT 0,
      total_cod_pessoa INTEGER NOT NULL DEFAULT 0,
      total_processos INTEGER NOT NULL DEFAULT 0,
      total_julgamentos INTEGER NOT NULL DEFAULT 0,
      total_irregular_8_anos INTEGER NOT NULL DEFAULT 0,
      classe_qualidade TEXT NOT NULL,
      classe_certidao_1 TEXT NOT NULL,
      classe_certidao_2 TEXT NOT NULL,
      requer_revisao_manual INTEGER NOT NULL DEFAULT 0,
      motivos_json TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (run_id) REFERENCES saneamento_runs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS saneamento_pj_alias (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      cnpj_hash TEXT NOT NULL,
      cod_pessoa INTEGER NOT NULL,
      nome_hash TEXT NOT NULL,
      nome_preview TEXT NOT NULL,
      origem_match TEXT NOT NULL,
      tem_cnpj INTEGER NOT NULL DEFAULT 0,
      possivel_pf_migrada INTEGER NOT NULL DEFAULT 0,
      qualidade TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES saneamento_runs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS saneamento_evidencias (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      cnpj_hash TEXT NOT NULL,
      tipo TEXT NOT NULL,
      severidade TEXT NOT NULL,
      origem_schema TEXT,
      origem_tabela TEXT,
      origem_campo TEXT,
      processo_masked TEXT,
      descricao TEXT NOT NULL,
      recomendacao TEXT NOT NULL,
      payload_json TEXT,
      FOREIGN KEY (run_id) REFERENCES saneamento_runs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS saneamento_revisao_manual (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      cnpj_hash TEXT NOT NULL,
      cnpj_masked TEXT NOT NULL,
      motivo TEXT NOT NULL,
      prioridade TEXT NOT NULL CHECK (prioridade IN ('maxima', 'alta', 'media', 'baixa')),
      status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'em_analise', 'validado', 'rejeitado')),
      observacao TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (run_id) REFERENCES saneamento_runs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS saneamento_feedback_validacao (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      cnpj_hash TEXT NOT NULL,
      classe_sistema TEXT NOT NULL,
      classe_validada TEXT NOT NULL,
      falso_positivo INTEGER NOT NULL DEFAULT 0,
      falso_negativo INTEGER NOT NULL DEFAULT 0,
      observacao TEXT,
      usuario TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (run_id) REFERENCES saneamento_runs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_audit_logs_occurred_at ON audit_logs(occurred_at);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(username);
    CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback(status);
    CREATE INDEX IF NOT EXISTS idx_query_history_created_at ON query_history(created_at);
    CREATE INDEX IF NOT EXISTS idx_saneamento_canonica_hash ON saneamento_pj_canonica(cnpj_hash);
    CREATE INDEX IF NOT EXISTS idx_saneamento_canonica_run ON saneamento_pj_canonica(run_id);
    CREATE INDEX IF NOT EXISTS idx_saneamento_alias_run ON saneamento_pj_alias(run_id);
    CREATE INDEX IF NOT EXISTS idx_saneamento_evidencias_run ON saneamento_evidencias(run_id);
    CREATE INDEX IF NOT EXISTS idx_saneamento_revisao_run ON saneamento_revisao_manual(run_id);
  `);

  activeDb.run(
    "INSERT OR IGNORE INTO rule_versions (version, description) VALUES (?, ?)",
    [RULE_VERSION, "Regra conservadora inicial do MVP de triagem preliminar."]
  );
}

export async function ensureInitialAdmin(db: LocalSqlite): Promise<boolean> {
  const existing = db.get<{ count: number }>("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'");
  if (Number(existing?.count ?? 0) > 0) return false;

  const passwordHash = await hashPassword(env.ADMIN_INITIAL_PASSWORD);
  db.run(
    `INSERT INTO users (username, password_hash, role, can_view_full_cnpj)
     VALUES (?, ?, 'admin', 0)`,
    [env.ADMIN_INITIAL_USER, passwordHash]
  );
  return true;
}

export async function setupLocalDb(): Promise<{ adminCreated: boolean }> {
  const db = await getLocalDb(env.SQLITE_PATH);
  await migrateLocalDb(db);
  const adminCreated = await ensureInitialAdmin(db);
  return { adminCreated };
}
