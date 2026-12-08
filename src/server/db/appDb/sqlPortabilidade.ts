/**
 * PORTABILIDADE DO SQL — a segunda metade do corte, que faltava ser guardada.
 *
 * `cutoverReadiness` responde "este consumidor ainda chama `getLocalDb`?". E uma
 * pergunta sobre a FORMA (sincrono x assincrono). Ela nao alcanca o DIALETO.
 *
 * O problema concreto, medido no codigo: todos os consumidores pendentes
 * escrevem `FROM feedback`, `FROM users`, `FROM audit_logs` — sem schema. No
 * sql.js as tabelas se chamam assim mesmo; no SQL Server elas sao
 * `app.feedback`, `app.users`, `audit.audit_logs` (migration `0001_init`).
 * `feedbackService` ainda usa `last_insert_rowid()`, que nao existe em T-SQL.
 *
 * Ou seja: seria possivel converter os nove consumidores para o contrato
 * assincrono, esvaziar a lista de pendentes, liberar
 * `APP_PERSISTENCE_PROVIDER=sqlserver` — e ter TODA consulta falhando em
 * execucao por tabela inexistente. Isso e o mesmo CORTE FALSO que
 * `cutoverReadiness` foi escrito para impedir, um nivel mais fundo: em vez de
 * "anuncia SQL Server e grava no SQLite", vira "anuncia SQL Server e nao grava
 * em lugar nenhum".
 *
 * Este modulo e a analise. O inventario de quem ainda nao passou vive em
 * `cutoverReadiness.ts`, junto com a lista de pendentes de forma.
 */

/**
 * Tabela sem schema -> schema dela no SQL Server (migration `0001_init`).
 * Uma consulta que cite a esquerda roda no sql.js e falha no SQL Server.
 */
export const SCHEMA_DAS_TABELAS: Readonly<Record<string, string>> = {
  users: "app",
  sessions: "app",
  query_history: "app",
  feedback: "app",
  suggestions: "app",
  rule_versions: "app",
  audit_logs: "audit",
  incidents: "audit",
  schema_migrations: "audit",
  saneamento_runs: "dq",
  saneamento_metrics: "dq",
  saneamento_evidencias: "dq",
  saneamento_revisao_manual: "dq",
  saneamento_feedback_validacao: "dq",
  saneamento_pj_canonica: "curated",
  saneamento_pj_alias: "curated"
};

/** Construcoes que existem no SQLite e NAO existem (ou mudam de sentido) no T-SQL. */
export const DIALETOS_INCOMPATIVEIS: ReadonlyArray<{ padrao: RegExp; construcao: string; alternativa: string }> = [
  {
    padrao: /\blast_insert_rowid\s*\(/i,
    construcao: "last_insert_rowid()",
    alternativa: "OUTPUT INSERTED.<coluna> na propria escrita (nunca uma leitura separada, que pode sofrer retry)"
  },
  { padrao: /\bAUTOINCREMENT\b/i, construcao: "AUTOINCREMENT", alternativa: "IDENTITY(1,1)" },
  {
    padrao: /\bdatetime\s*\(\s*'now'/i,
    construcao: "datetime('now')",
    alternativa: "SYSUTCDATETIME()"
  },
  { padrao: /\bstrftime\s*\(/i, construcao: "strftime()", alternativa: "FORMAT()/CONVERT() ou calculo na aplicacao" },
  { padrao: /\bPRAGMA\b/i, construcao: "PRAGMA", alternativa: "configuracao equivalente do SQL Server" },
  {
    padrao: /\bINSERT\s+OR\s+(REPLACE|IGNORE)\b/i,
    construcao: "INSERT OR REPLACE/IGNORE",
    alternativa: "MERGE ou INSERT ... WHERE NOT EXISTS, com constraint que garanta a unicidade"
  },
  {
    padrao: /\bIFNULL\s*\(/i,
    construcao: "IFNULL()",
    alternativa: "ISNULL() ou COALESCE()"
  },
  {
    padrao: /\bLIMIT\s+\d/i,
    construcao: "LIMIT",
    alternativa: "TOP (n) ou OFFSET/FETCH, com ORDER BY explicito"
  }
];

export type AchadoPortabilidade = {
  tipo: "dialeto" | "tabela-sem-schema";
  detalhe: string;
  sugestao: string;
};

/**
 * Trecho que NAO deve ser analisado: comentario de linha, comentario de bloco e
 * literal de string. Sem isto, um comentario explicando "nao use LIMIT" seria
 * acusado como uso de LIMIT — e o jeito de calar o alarme viraria apagar a
 * explicacao.
 */
function removerComentariosELiterais(conteudo: string): string {
  return conteudo
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''");
}

/**
 * Procura SQL nao portavel no conteudo de um arquivo.
 *
 * Heuristica deliberada: analisa o arquivo inteiro em vez de tentar isolar as
 * strings de SQL. Um falso positivo custa uma linha de excecao documentada; um
 * falso negativo custa o corte falso.
 */
export function analisarPortabilidadeSql(conteudo: string): AchadoPortabilidade[] {
  const achados: AchadoPortabilidade[] = [];
  // Os literais sao removidos para os COMENTARIOS nao poluirem, mas o SQL vive
  // dentro de literais: a analise usa o texto com literais, sem comentarios.
  const semComentarios = conteudo.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

  for (const { padrao, construcao, alternativa } of DIALETOS_INCOMPATIVEIS) {
    if (padrao.test(semComentarios)) {
      achados.push({ tipo: "dialeto", detalhe: construcao, sugestao: alternativa });
    }
  }

  // Tabela citada sem schema em FROM/JOIN/INTO/UPDATE/DELETE FROM.
  const referencia = /\b(?:FROM|JOIN|INTO|UPDATE)\s+(?!\[)([A-Za-z_][A-Za-z_0-9]*)(?!\s*\.)/gi;
  const vistas = new Set<string>();
  for (const m of semComentarios.matchAll(referencia)) {
    const nome = (m[1] ?? "").toLowerCase();
    const schema = SCHEMA_DAS_TABELAS[nome];
    if (!schema || vistas.has(nome)) continue;
    vistas.add(nome);
    achados.push({
      tipo: "tabela-sem-schema",
      detalhe: nome,
      sugestao: `no SQL Server a tabela e '${schema}.${nome}' (migration 0001_init)`
    });
  }

  return achados;
}

/** true quando o conteudo esta pronto para rodar contra o SQL Server. */
export function sqlEhPortavel(conteudo: string): boolean {
  return analisarPortabilidadeSql(conteudo).length === 0;
}

export { removerComentariosELiterais as __removerComentariosELiteraisParaTeste };
