/**
 * MIGRACAO DE DADOS sql.js -> SQL Server (AF-13 / ADR-020, Fase 10) e apoio ao
 * CORTE SHADOW (Fase 11).
 *
 * Principios:
 *   - o SQLite permanece a FONTE durante a fase shadow e NUNCA e apagado;
 *   - identificadores, timestamps e versoes sao PRESERVADOS (IDENTITY_INSERT);
 *   - a copia e feita em TRANSACAO, tabela a tabela, na ordem das dependencias;
 *   - nada de dado novo: apenas o que ja existe no banco local (hash/mascara);
 *   - a validacao compara CONTAGEM por tabela e amostra de chaves.
 *
 * Este modulo e PURO (sem I/O): mapeamento, conversao de linha e montagem de
 * INSERT parametrizado. O script `scripts/appdb-shadow-migrate.ts` faz o I/O.
 */

import type { SqlParam } from "./persistenceProvider";

export type ColumnKind = "text" | "int" | "float" | "bool" | "datetime";

export type TableSpec = {
  /** Tabela no SQLite (fonte). */
  origem: string;
  /** Tabela destino, com schema (allowlist da Fase 7). */
  destino: string;
  /** Coluna IDENTITY do destino, se houver (exige IDENTITY_INSERT). */
  identidade: string | null;
  /** Colunas copiadas, em ordem, com o tipo alvo. */
  colunas: Array<{ nome: string; tipo: ColumnKind }>;
};

/**
 * Ordem de copia = ordem de dependencia (pais antes dos filhos).
 * Espelha `src/server/db/migrations.ts` e `appDbMigrationList.ts`.
 */
export const SHADOW_TABLES: TableSpec[] = [
  {
    origem: "users",
    destino: "app.users",
    identidade: "id",
    colunas: [
      { nome: "id", tipo: "int" },
      { nome: "username", tipo: "text" },
      { nome: "password_hash", tipo: "text" },
      { nome: "role", tipo: "text" },
      { nome: "can_view_full_cnpj", tipo: "bool" },
      { nome: "failed_attempts", tipo: "int" },
      { nome: "locked_until", tipo: "datetime" },
      { nome: "created_at", tipo: "datetime" },
      { nome: "updated_at", tipo: "datetime" }
    ]
  },
  {
    origem: "rule_versions",
    destino: "app.rule_versions",
    identidade: "id",
    colunas: [
      { nome: "id", tipo: "int" },
      { nome: "version", tipo: "text" },
      { nome: "description", tipo: "text" },
      { nome: "created_at", tipo: "datetime" }
    ]
  },
  {
    origem: "sessions",
    destino: "app.sessions",
    identidade: "id",
    colunas: [
      { nome: "id", tipo: "int" },
      { nome: "user_id", tipo: "int" },
      { nome: "token_hash", tipo: "text" },
      { nome: "expires_at", tipo: "datetime" },
      { nome: "created_at", tipo: "datetime" }
    ]
  },
  {
    origem: "audit_logs",
    destino: "audit.audit_logs",
    identidade: "id",
    colunas: [
      { nome: "id", tipo: "int" },
      { nome: "user_id", tipo: "int" },
      { nome: "username", tipo: "text" },
      { nome: "occurred_at", tipo: "datetime" },
      { nome: "ip", tipo: "text" },
      { nome: "method", tipo: "text" },
      { nome: "route", tipo: "text" },
      { nome: "action", tipo: "text" },
      { nome: "cnpj_hash", tipo: "text" },
      { nome: "cnpj_masked", tipo: "text" },
      { nome: "class_returned", tipo: "text" },
      { nome: "response_time_ms", tipo: "int" },
      { nome: "success", tipo: "bool" },
      { nome: "error_message", tipo: "text" },
      { nome: "rule_version", tipo: "text" }
    ]
  },
  {
    origem: "query_history",
    destino: "app.query_history",
    identidade: "id",
    colunas: [
      { nome: "id", tipo: "int" },
      { nome: "user_id", tipo: "int" },
      { nome: "cnpj_hash", tipo: "text" },
      { nome: "cnpj_masked", tipo: "text" },
      { nome: "class_returned", tipo: "text" },
      { nome: "created_at", tipo: "datetime" }
    ]
  },
  {
    origem: "feedback",
    destino: "app.feedback",
    identidade: "id",
    colunas: [
      { nome: "id", tipo: "int" },
      { nome: "user_id", tipo: "int" },
      { nome: "cnpj_hash", tipo: "text" },
      { nome: "cnpj_masked", tipo: "text" },
      { nome: "type", tipo: "text" },
      { nome: "observation", tipo: "text" },
      { nome: "status", tipo: "text" },
      { nome: "class_returned", tipo: "text" },
      { nome: "created_at", tipo: "datetime" },
      { nome: "updated_at", tipo: "datetime" }
    ]
  },
  {
    origem: "suggestions",
    destino: "app.suggestions",
    identidade: "id",
    colunas: [
      { nome: "id", tipo: "int" },
      { nome: "user_id", tipo: "int" },
      { nome: "title", tipo: "text" },
      { nome: "description", tipo: "text" },
      { nome: "status", tipo: "text" },
      { nome: "created_at", tipo: "datetime" },
      { nome: "updated_at", tipo: "datetime" }
    ]
  },
  {
    origem: "incidents",
    destino: "audit.incidents",
    identidade: "id",
    colunas: [
      { nome: "id", tipo: "int" },
      { nome: "level", tipo: "text" },
      { nome: "message", tipo: "text" },
      { nome: "details", tipo: "text" },
      { nome: "created_at", tipo: "datetime" }
    ]
  },
  {
    origem: "saneamento_runs",
    destino: "dq.saneamento_runs",
    identidade: null,
    colunas: [
      { nome: "id", tipo: "text" },
      { nome: "started_at", tipo: "datetime" },
      { nome: "finished_at", tipo: "datetime" },
      { nome: "status", tipo: "text" },
      { nome: "mode", tipo: "text" },
      { nome: "source_database", tipo: "text" },
      { nome: "rule_version", tipo: "text" },
      { nome: "total_records", tipo: "int" },
      { nome: "total_errors", tipo: "int" },
      { nome: "notes", tipo: "text" }
    ]
  },
  {
    origem: "saneamento_metrics",
    destino: "dq.saneamento_metrics",
    identidade: "id",
    colunas: [
      { nome: "id", tipo: "int" },
      { nome: "run_id", tipo: "text" },
      { nome: "metric_key", tipo: "text" },
      { nome: "metric_value", tipo: "float" },
      { nome: "metric_group", tipo: "text" },
      { nome: "description", tipo: "text" }
    ]
  },
  {
    origem: "saneamento_pj_canonica",
    destino: "curated.saneamento_pj_canonica",
    identidade: "id",
    colunas: [
      { nome: "id", tipo: "int" },
      { nome: "run_id", tipo: "text" },
      { nome: "cnpj_hash", tipo: "text" },
      { nome: "cnpj_masked", tipo: "text" },
      { nome: "cnpj_raiz_hash", tipo: "text" },
      { nome: "cnpj_valido", tipo: "bool" },
      { nome: "total_cod_pessoa", tipo: "int" },
      { nome: "total_processos", tipo: "int" },
      { nome: "total_julgamentos", tipo: "int" },
      { nome: "total_irregular_8_anos", tipo: "int" },
      { nome: "classe_qualidade", tipo: "text" },
      { nome: "classe_certidao_1", tipo: "text" },
      { nome: "classe_certidao_2", tipo: "text" },
      { nome: "requer_revisao_manual", tipo: "bool" },
      { nome: "motivos_json", tipo: "text" },
      { nome: "created_at", tipo: "datetime" }
    ]
  },
  {
    origem: "saneamento_pj_alias",
    destino: "curated.saneamento_pj_alias",
    identidade: "id",
    colunas: [
      { nome: "id", tipo: "int" },
      { nome: "run_id", tipo: "text" },
      { nome: "cnpj_hash", tipo: "text" },
      { nome: "cod_pessoa", tipo: "int" },
      { nome: "nome_hash", tipo: "text" },
      { nome: "nome_preview", tipo: "text" },
      { nome: "origem_match", tipo: "text" },
      { nome: "tem_cnpj", tipo: "bool" },
      { nome: "possivel_pf_migrada", tipo: "bool" },
      { nome: "qualidade", tipo: "text" }
    ]
  },
  {
    origem: "saneamento_evidencias",
    destino: "dq.saneamento_evidencias",
    identidade: "id",
    colunas: [
      { nome: "id", tipo: "int" },
      { nome: "run_id", tipo: "text" },
      { nome: "cnpj_hash", tipo: "text" },
      { nome: "tipo", tipo: "text" },
      { nome: "severidade", tipo: "text" },
      { nome: "origem_schema", tipo: "text" },
      { nome: "origem_tabela", tipo: "text" },
      { nome: "origem_campo", tipo: "text" },
      { nome: "processo_masked", tipo: "text" },
      { nome: "descricao", tipo: "text" },
      { nome: "recomendacao", tipo: "text" },
      { nome: "payload_json", tipo: "text" }
    ]
  },
  {
    origem: "saneamento_revisao_manual",
    destino: "dq.saneamento_revisao_manual",
    identidade: "id",
    colunas: [
      { nome: "id", tipo: "int" },
      { nome: "run_id", tipo: "text" },
      { nome: "cnpj_hash", tipo: "text" },
      { nome: "cnpj_masked", tipo: "text" },
      { nome: "motivo", tipo: "text" },
      { nome: "prioridade", tipo: "text" },
      { nome: "status", tipo: "text" },
      { nome: "observacao", tipo: "text" },
      { nome: "created_at", tipo: "datetime" }
    ]
  },
  {
    origem: "saneamento_feedback_validacao",
    destino: "dq.saneamento_feedback_validacao",
    identidade: "id",
    colunas: [
      { nome: "id", tipo: "int" },
      { nome: "run_id", tipo: "text" },
      { nome: "cnpj_hash", tipo: "text" },
      { nome: "classe_sistema", tipo: "text" },
      { nome: "classe_validada", tipo: "text" },
      { nome: "falso_positivo", tipo: "bool" },
      { nome: "falso_negativo", tipo: "bool" },
      { nome: "observacao", tipo: "text" },
      { nome: "usuario", tipo: "text" },
      { nome: "created_at", tipo: "datetime" }
    ]
  }
];

/** SELECT explicito (nunca `SELECT *`) da tabela de origem no SQLite. */
export function buildSelect(spec: TableSpec): string {
  return `SELECT ${spec.colunas.map((c) => c.nome).join(", ")} FROM ${spec.origem}`;
}

/** INSERT PARAMETRIZADO no destino (placeholders `?`, traduzidos pelo provider). */
export function buildInsert(spec: TableSpec): string {
  const cols = spec.colunas.map((c) => c.nome).join(", ");
  const marks = spec.colunas.map(() => "?").join(", ");
  return `INSERT INTO ${spec.destino} (${cols}) VALUES (${marks})`;
}

/**
 * Converte UM valor do SQLite para o tipo alvo do SQL Server.
 * Valores incompativeis viram `null` (registrado como incidente pelo chamador),
 * nunca um dado inventado.
 */
export function convertValue(valor: unknown, tipo: ColumnKind): SqlParam {
  if (valor === null || valor === undefined || valor === "") {
    return null;
  }
  switch (tipo) {
    case "bool":
      if (typeof valor === "boolean") return valor;
      return Number(valor) !== 0;
    case "int": {
      const n = Number(valor);
      return Number.isFinite(n) ? Math.trunc(n) : null;
    }
    case "float": {
      const n = Number(valor);
      return Number.isFinite(n) ? n : null;
    }
    case "datetime": {
      const texto = String(valor).trim();
      // SQLite grava 'YYYY-MM-DD HH:MM:SS' (CURRENT_TIMESTAMP) ou ISO-8601.
      const normalizado = texto.includes("T") ? texto : texto.replace(" ", "T");
      const d = new Date(normalizado.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(normalizado) ? normalizado : `${normalizado}Z`);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    case "text":
    default:
      return String(valor);
  }
}

/** Converte a linha inteira, na ORDEM das colunas do spec. */
export function convertRow(row: Record<string, unknown>, spec: TableSpec): SqlParam[] {
  return spec.colunas.map((c) => convertValue(row[c.nome], c.tipo));
}

export type ContagemTabela = {
  tabela: string;
  /** Linhas na fonte (SQLite). */
  origem: number;
  /** Linhas ja existentes no destino ANTES desta execucao. */
  destinoAntes: number;
  /** Linhas no destino DEPOIS desta execucao. */
  destinoDepois: number;
  /** Tabela ignorada por ja conter dados (protecao contra duplicidade). */
  pulada: boolean;
};

/**
 * Valida a migracao pelo NUMERO DE LINHAS ACRESCENTADAS, nao pelo total.
 *
 * O total do destino nao serve como criterio: o banco do MVP pode legitimamente
 * ja conter linhas anteriores (ex.: um registro gravado em teste de permissao).
 * O correto e exigir `destinoDepois == destinoAntes + origem` nas tabelas
 * efetivamente copiadas. Tabelas PULADAS nao sao erro — sao reportadas a parte.
 */
export function compararContagens(contagens: ContagemTabela[]): ContagemTabela[] {
  return contagens.filter((c) => !c.pulada && c.destinoDepois !== c.destinoAntes + c.origem);
}

/** Tabelas ignoradas por ja terem dados no destino (exigem decisao humana). */
export function tabelasPuladas(contagens: ContagemTabela[]): ContagemTabela[] {
  return contagens.filter((c) => c.pulada);
}
