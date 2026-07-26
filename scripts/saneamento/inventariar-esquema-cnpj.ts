/**
 * FASE 1 — inventario CONTROLADO do esquema da replica, para o inventario de CNPJs.
 *
 * Objetivo: descobrir, SEM adivinhar, quais tabelas/colunas existem de fato antes
 * de escrever qualquer consulta nova. Le apenas catalogo
 * (`INFORMATION_SCHEMA`, `sys.*`) — nenhuma linha de dado de negocio.
 *
 * SEGURANCA:
 *   - toda consulta passa por `executeReadOnlyQuery` (guarda anti-escrita);
 *   - nenhum `SELECT *`;
 *   - NENHUM dado de pessoa e lido: so nomes de objeto e de coluna;
 *   - a saida vai para arquivo; o console recebe apenas contagens.
 *
 * Uso: npx tsx scripts/saneamento/inventariar-esquema-cnpj.ts
 */

import fs from "node:fs";
import path from "node:path";
import { closeSqlPool, executeReadOnlyQuery } from "../../src/server/db/sqlServer";
import { env } from "../../src/server/config/env";

type ColunaCatalogo = {
  tableSchema: string;
  tableName: string;
  columnName: string;
  dataType: string;
  maxLength: number | null;
  isNullable: string;
};

type ObjetoCatalogo = { tableSchema: string; tableName: string; tipo: string; totalLinhas: number };
type ChaveEstrangeira = {
  nome: string;
  origemSchema: string;
  origemTabela: string;
  origemColuna: string;
  destinoSchema: string;
  destinoTabela: string;
  destinoColuna: string;
};

/** Tabelas ja CONFIRMADAS pelo projeto — ponto de partida obrigatorio. */
const TABELAS_CONFIRMADAS: Array<[string, string]> = [
  ["comum", "pessoa"],
  ["comum", "pessoa_juridica"],
  ["comum", "pessoa_fisica"],
  ["comum", "tipo_classificacao"],
  ["comum", "tConsolidacaoPessoa"],
  ["comum", "tConsolidacaoPessoaItem"],
  ["comum", "tStatusConsolidacaoPessoa"],
  ["comum", "tControlePessoa_juridica"],
  ["etce", "interessado_processo"],
  ["etce", "processo"],
  ["etce", "tipo_processo"],
  ["etce", "Resultado_Sessao_Item"],
  ["etce", "Resultado_Sessao_Item_Julgamento"]
];

async function colunasDe(schema: string, tabela: string): Promise<ColunaCatalogo[]> {
  return executeReadOnlyQuery<ColunaCatalogo>(
    `SELECT c.TABLE_SCHEMA AS tableSchema, c.TABLE_NAME AS tableName, c.COLUMN_NAME AS columnName,
            c.DATA_TYPE AS dataType, c.CHARACTER_MAXIMUM_LENGTH AS maxLength, c.IS_NULLABLE AS isNullable
       FROM INFORMATION_SCHEMA.COLUMNS c
      WHERE c.TABLE_SCHEMA = @schema AND c.TABLE_NAME = @tabela
      ORDER BY c.ORDINAL_POSITION`,
    (r) => r.input("schema", schema).input("tabela", tabela)
  );
}

/** Objetos (tabela/view) que tenham coluna de interesse. Somente catalogo. */
async function objetosComColuna(padrao: string): Promise<ColunaCatalogo[]> {
  return executeReadOnlyQuery<ColunaCatalogo>(
    `SELECT TOP (400) c.TABLE_SCHEMA AS tableSchema, c.TABLE_NAME AS tableName, c.COLUMN_NAME AS columnName,
            c.DATA_TYPE AS dataType, c.CHARACTER_MAXIMUM_LENGTH AS maxLength, c.IS_NULLABLE AS isNullable
       FROM INFORMATION_SCHEMA.COLUMNS c
      WHERE LOWER(c.COLUMN_NAME) LIKE @padrao
      ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME`,
    (r) => r.input("padrao", padrao)
  );
}

async function volumetria(): Promise<ObjetoCatalogo[]> {
  // `sys.partitions` da a contagem SEM varrer a tabela (nao le dado de negocio).
  return executeReadOnlyQuery<ObjetoCatalogo>(
    `SELECT TOP (400) s.name AS tableSchema, t.name AS tableName, 'TABLE' AS tipo,
            SUM(p.rows) AS totalLinhas
       FROM sys.tables t
       JOIN sys.schemas s ON s.schema_id = t.schema_id
       JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1)
      WHERE s.name IN (@schemaComum, @schemaEtce)
      GROUP BY s.name, t.name
      ORDER BY SUM(p.rows) DESC`,
    (r) => r.input("schemaComum", "comum").input("schemaEtce", "etce")
  );
}

async function chavesEstrangeiras(): Promise<ChaveEstrangeira[]> {
  return executeReadOnlyQuery<ChaveEstrangeira>(
    `SELECT TOP (400) fk.name AS nome,
            so.name AS origemSchema, to_.name AS origemTabela, co.name AS origemColuna,
            sd.name AS destinoSchema, td.name AS destinoTabela, cd.name AS destinoColuna
       FROM sys.foreign_keys fk
       JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
       JOIN sys.tables to_ ON to_.object_id = fkc.parent_object_id
       JOIN sys.schemas so ON so.schema_id = to_.schema_id
       JOIN sys.columns co ON co.object_id = fkc.parent_object_id AND co.column_id = fkc.parent_column_id
       JOIN sys.tables td ON td.object_id = fkc.referenced_object_id
       JOIN sys.schemas sd ON sd.schema_id = td.schema_id
       JOIN sys.columns cd ON cd.object_id = fkc.referenced_object_id AND cd.column_id = fkc.referenced_column_id
      WHERE so.name IN (@schemaComum, @schemaEtce) OR sd.name IN (@schemaComum, @schemaEtce)
      ORDER BY so.name, to_.name, fk.name`,
    (r) => r.input("schemaComum", "comum").input("schemaEtce", "etce")
  );
}

async function main(): Promise<void> {
  const linhas: string[] = [];
  const anota = (texto: string) => linhas.push(texto);

  anota("# Inventario do esquema da replica — apoio ao inventario de CNPJs");
  anota("");
  anota(`- Banco: \`${env.SQLSERVER_DATABASE}\` (SOMENTE LEITURA)`);
  anota(`- Gerado em: ${new Date().toISOString()}`);
  anota("- Somente catalogo (`INFORMATION_SCHEMA`, `sys.*`). Nenhum dado de pessoa foi lido.");
  anota("");

  // (1) Tabelas confirmadas: existem? quais colunas?
  anota("## 1. Tabelas confirmadas pelo projeto");
  anota("");
  let confirmadas = 0;
  let ausentes = 0;
  for (const [schema, tabela] of TABELAS_CONFIRMADAS) {
    const colunas = await colunasDe(schema, tabela);
    if (colunas.length === 0) {
      ausentes += 1;
      anota(`### \`${schema}.${tabela}\` — **NAO_LOCALIZADA**`);
      anota("");
      continue;
    }
    confirmadas += 1;
    anota(`### \`${schema}.${tabela}\` — CONFIRMADA (${colunas.length} colunas)`);
    anota("");
    anota("| coluna | tipo | tam | nulo |");
    anota("|---|---|---|---|");
    for (const c of colunas) {
      anota(`| \`${c.columnName}\` | ${c.dataType} | ${c.maxLength ?? "-"} | ${c.isNullable} |`);
    }
    anota("");
  }

  // (2) Onde mais existe coluna de interesse
  anota("## 2. Objetos com colunas de interesse (descoberta, NAO homologada)");
  anota("");
  for (const [rotulo, padrao] of [
    ["cnpj", "%cnpj%"],
    ["cod_pessoa", "%cod_pessoa%"],
    ["cod_processo", "%cod_processo%"],
    ["cod_protocolo", "%cod_protocolo%"]
  ] as Array<[string, string]>) {
    const achados = await objetosComColuna(padrao);
    anota(`### Coluna contendo \`${rotulo}\` — ${achados.length} ocorrencia(s)`);
    anota("");
    anota("| schema | objeto | coluna | tipo |");
    anota("|---|---|---|---|");
    for (const a of achados) {
      anota(`| ${a.tableSchema} | ${a.tableName} | \`${a.columnName}\` | ${a.dataType} |`);
    }
    anota("");
  }

  // (3) Volumetria (sem varrer dados)
  const volumes = await volumetria();
  anota("## 3. Volumetria por tabela (`sys.partitions`, sem varredura)");
  anota("");
  anota("| schema | tabela | linhas |");
  anota("|---|---|---|");
  for (const v of volumes.slice(0, 60)) {
    anota(`| ${v.tableSchema} | ${v.tableName} | ${Number(v.totalLinhas).toLocaleString("pt-BR")} |`);
  }
  anota("");

  // (4) Chaves estrangeiras
  const fks = await chavesEstrangeiras();
  anota("## 4. Chaves estrangeiras relevantes");
  anota("");
  anota("| FK | origem | destino |");
  anota("|---|---|---|");
  for (const fk of fks) {
    anota(
      `| \`${fk.nome}\` | ${fk.origemSchema}.${fk.origemTabela}.\`${fk.origemColuna}\` | ` +
        `${fk.destinoSchema}.${fk.destinoTabela}.\`${fk.destinoColuna}\` |`
    );
  }
  anota("");

  const destino = path.resolve(process.cwd(), "docs", "saneamento", "ESQUEMA_INVENTARIO_CNPJ.md");
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, `${linhas.join("\n")}\n`, "utf8");

  // Console: SOMENTE contagens agregadas.
  console.info(`[esquema] tabelas confirmadas: ${confirmadas}`);
  console.info(`[esquema] tabelas nao localizadas: ${ausentes}`);
  console.info(`[esquema] chaves estrangeiras mapeadas: ${fks.length}`);
  console.info(`[esquema] tabelas com volumetria: ${volumes.length}`);
  console.info(`[esquema] relatorio: ${path.relative(process.cwd(), destino)}`);
}

main()
  .catch(() => {
    console.error("[esquema] Falha ao inventariar o esquema (detalhe omitido de proposito).");
    process.exitCode = 1;
  })
  .finally(() => closeSqlPool());
