/**
 * PONTE DE DIALETO: T-SQL (canônico) -> SQLite, para o período do corte.
 *
 * DECISÃO. O dialeto canônico deste repositório é **T-SQL**: é o que
 * `curadoriaRepository` já fala (`dq.curadoria_casos`, `SYSUTCDATETIME()`,
 * `OUTPUT`), e é o destino. Um consumidor convertido escreve T-SQL **uma vez**.
 * Quem carrega a incompatibilidade é esta ponte, que existe só enquanto o
 * `sql.js` existir — e some junto com ele.
 *
 * A alternativa seria manter duas versões de cada consulta, uma por motor. Isso
 * dobra a superfície e deixa a versão do SQL Server sem execução até o corte,
 * que é exatamente o tipo de código que só quebra em produção.
 *
 * POLÍTICA DE SEGURANÇA DESTA PONTE: **traduz o que sabe provar e FALHA no
 * resto.** Um tradutor que tenta adivinhar reescreve a consulta errada em
 * silêncio, e o resultado é dado errado — pior que erro. Toda construção fora do
 * subconjunto abaixo levanta `AppError`.
 *
 * O que é traduzido, e só isto:
 *   1. prefixo de schema conhecido      `app.feedback`     -> `feedback`
 *   2. `TOP (n)` no SELECT principal     `SELECT TOP (10)`  -> `... LIMIT 10`
 *   3. `OUTPUT INSERTED.<col>`           -> `RETURNING <col>` (SQLite 3.35+)
 *   4. `SYSUTCDATETIME()`                -> `CURRENT_TIMESTAMP`
 *   5. literal nacional `N'...'`         -> `'...'`
 *   6. `ISNULL(` -> `IFNULL(`
 *
 * A PROVA de que a tradução está certa não é este arquivo: é o teste de
 * contrato que roda as MESMAS consultas contra o sql.js **e** contra o SQL
 * Server real, e compara o resultado.
 */

import { AppError } from "../../utils/errors";
import { SCHEMA_DAS_TABELAS } from "./sqlPortabilidade";

/** Construções T-SQL que esta ponte NÃO sabe traduzir. Falhar é obrigatório. */
const NAO_TRADUZIVEIS: ReadonlyArray<{ padrao: RegExp; construcao: string }> = [
  { padrao: /\bMERGE\s+/i, construcao: "MERGE" },
  { padrao: /\bOFFSET\s+\d+\s+ROWS/i, construcao: "OFFSET ... ROWS / FETCH NEXT" },
  { padrao: /\bOVER\s*\(/i, construcao: "função de janela (OVER)" },
  { padrao: /\bWITH\s*\(\s*(?:NOLOCK|UPDLOCK|ROWLOCK|HOLDLOCK|READPAST)/i, construcao: "table hint WITH (...)" },
  { padrao: /\bDATEADD\s*\(/i, construcao: "DATEADD" },
  { padrao: /\bDATEDIFF\s*\(/i, construcao: "DATEDIFF" },
  { padrao: /\bCONVERT\s*\(/i, construcao: "CONVERT" },
  { padrao: /\bIIF\s*\(/i, construcao: "IIF" },
  { padrao: /\bTRY_CAST\s*\(/i, construcao: "TRY_CAST" },
  { padrao: /\bSCOPE_IDENTITY\s*\(/i, construcao: "SCOPE_IDENTITY (use OUTPUT INSERTED)" },
  { padrao: /\bDECLARE\s+@/i, construcao: "DECLARE de variável" },
  { padrao: /\bEXEC(UTE)?\s+/i, construcao: "EXEC" }
];

/** Recorta literais de string para que o conteúdo deles não seja analisado. */
function mapaDeLiterais(sql: string): Array<[number, number]> {
  const faixas: Array<[number, number]> = [];
  let i = 0;
  while (i < sql.length) {
    if (sql[i] === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") {
          j += 2;
          continue;
        }
        if (sql[j] === "'") break;
        j += 1;
      }
      faixas.push([i, Math.min(j, sql.length - 1)]);
      i = j + 1;
      continue;
    }
    i += 1;
  }
  return faixas;
}

function dentroDeLiteral(faixas: Array<[number, number]>, pos: number): boolean {
  return faixas.some(([ini, fim]) => pos >= ini && pos <= fim);
}

/** Substitui fora de literais de string. */
function substituirForaDeLiteral(sql: string, padrao: RegExp, troca: (m: RegExpExecArray) => string): string {
  const faixas = mapaDeLiterais(sql);
  const re = new RegExp(padrao.source, padrao.flags.includes("g") ? padrao.flags : `${padrao.flags}g`);
  let saida = "";
  let ultimo = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    if (dentroDeLiteral(faixas, m.index)) continue;
    saida += sql.slice(ultimo, m.index) + troca(m);
    ultimo = m.index + m[0].length;
  }
  return saida + sql.slice(ultimo);
}

function recusar(construcao: string, sql: string): never {
  throw new AppError(
    `A ponte T-SQL->SQLite nao sabe traduzir '${construcao}'. Traduzir por aproximacao produziria dado ` +
      "errado em silencio. Escreva a consulta dentro do subconjunto suportado (ver tsqlParaSqlite.ts) ou " +
      `converta este consumidor somente depois do corte. SQL: ${sql.slice(0, 160)}`,
    500,
    "APP_DB_TRADUCAO_NAO_SUPORTADA"
  );
}

export type ResultadoTraducao = {
  sql: string;
  /** O que foi efetivamente reescrito — usado pelos testes e pelo diagnóstico. */
  aplicadas: string[];
};

export function traduzirTSqlParaSqlite(original: string): ResultadoTraducao {
  const aplicadas: string[] = [];
  let sql = original;

  for (const { padrao, construcao } of NAO_TRADUZIVEIS) {
    if (padrao.test(sql)) recusar(construcao, original);
  }

  // 5) N'...' -> '...' (antes do resto: o N cola no literal e atrapalha o mapa)
  const comLiteralSimples = substituirForaDeLiteral(sql, /\bN(?=')/g, () => "");
  if (comLiteralSimples !== sql) aplicadas.push("N'' -> ''");
  sql = comLiteralSimples;

  // 1) prefixo de schema conhecido
  for (const [tabela, schema] of Object.entries(SCHEMA_DAS_TABELAS)) {
    const padrao = new RegExp(`\\b${schema}\\.${tabela}\\b`, "gi");
    const depois = substituirForaDeLiteral(sql, padrao, () => tabela);
    if (depois !== sql) aplicadas.push(`${schema}.${tabela} -> ${tabela}`);
    sql = depois;
  }

  // 4) SYSUTCDATETIME() -> CURRENT_TIMESTAMP
  const comData = substituirForaDeLiteral(sql, /\bSYSUTCDATETIME\s*\(\s*\)/gi, () => "CURRENT_TIMESTAMP");
  if (comData !== sql) aplicadas.push("SYSUTCDATETIME() -> CURRENT_TIMESTAMP");
  sql = comData;

  // 6) ISNULL( -> IFNULL(
  const comIfNull = substituirForaDeLiteral(sql, /\bISNULL\s*\(/gi, () => "IFNULL(");
  if (comIfNull !== sql) aplicadas.push("ISNULL -> IFNULL");
  sql = comIfNull;

  // 3) OUTPUT INSERTED.<col> -> RETURNING <col>, movido para o fim
  sql = traduzirOutput(sql, original, aplicadas);

  // 2) TOP (n) -> LIMIT n, movido para o fim
  sql = traduzirTop(sql, original, aplicadas);

  return { sql, aplicadas };
}

/**
 * `OUTPUT INSERTED.a, INSERTED.b` fica ENTRE o INSERT e o VALUES no T-SQL; no
 * SQLite o `RETURNING` vai no fim. Recusa `OUTPUT DELETED`/`OUTPUT ... INTO`:
 * não têm equivalente direto e adivinhar aqui sairia caro.
 */
function traduzirOutput(sql: string, original: string, aplicadas: string[]): string {
  if (!/\bOUTPUT\b/i.test(sql)) return sql;
  if (/\bOUTPUT\b[\s\S]*\bINTO\b/i.test(sql)) recusar("OUTPUT ... INTO", original);
  if (/\bOUTPUT\b[\s\S]*?\bDELETED\./i.test(sql)) recusar("OUTPUT DELETED", original);

  const m = /\bOUTPUT\s+((?:INSERTED\.[A-Za-z_][A-Za-z_0-9]*\s*,?\s*)+)/i.exec(sql);
  if (!m) recusar("OUTPUT em forma não reconhecida", original);

  const colunas = m[1]
    .split(",")
    .map((c) => c.trim().replace(/^INSERTED\./i, ""))
    .filter(Boolean);

  const semOutput = `${sql.slice(0, m.index)}${sql.slice(m.index + m[0].length)}`.replace(/\s+/g, " ").trim();
  aplicadas.push(`OUTPUT INSERTED -> RETURNING (${colunas.join(", ")})`);
  return `${semOutput.replace(/;\s*$/, "")} RETURNING ${colunas.join(", ")}`;
}

/**
 * `SELECT TOP (n) ...` -> `SELECT ... LIMIT n`.
 *
 * Só aceita UM `TOP`, imediatamente depois do `SELECT` inicial. Uma subconsulta
 * com `TOP` exigiria saber onde cada `SELECT` termina — e errar isso põe o
 * `LIMIT` na consulta errada, devolvendo um recorte silenciosamente diferente.
 */
function traduzirTop(sql: string, original: string, aplicadas: string[]): string {
  const ocorrencias = sql.match(/\bTOP\s*\(?\s*\d+\s*\)?/gi) ?? [];
  if (ocorrencias.length === 0) return sql;
  if (ocorrencias.length > 1) recusar("mais de um TOP (subconsulta)", original);
  if (/\bTOP\b[\s\S]*\bPERCENT\b/i.test(sql)) recusar("TOP ... PERCENT", original);
  if (/\bTOP\b[\s\S]*\bWITH\s+TIES\b/i.test(sql)) recusar("TOP ... WITH TIES", original);

  const m = /^\s*SELECT\s+(?:DISTINCT\s+)?TOP\s*\(?\s*(\d+)\s*\)?\s+/i.exec(sql);
  if (!m) recusar("TOP fora do SELECT principal", original);

  const n = m[1];
  const semTop = sql.slice(0, m.index) + m[0].replace(/TOP\s*\(?\s*\d+\s*\)?\s+/i, "") + sql.slice(m.index + m[0].length);
  aplicadas.push(`TOP (${n}) -> LIMIT ${n}`);
  return `${semTop.replace(/;\s*$/, "").trimEnd()} LIMIT ${n}`;
}
