/**
 * TRAJETORIAS DE MIGRATION do banco gravavel do MVP.
 *
 *   npm run appdb:trajetorias
 *
 * POR QUE EXISTE: `npm run appdb:migrate` prova que as migrations rodam UMA vez,
 * num banco que ja estava no estado esperado. Isso nao cobre as tres situacoes
 * que realmente acontecem numa instalacao:
 *
 *   1. BANCO NOVO       — instalar do zero ate a ULTIMA migration.
 *   2. UPGRADE          — um banco parado na 0002 recebe todas as seguintes.
 *   3. REENTRADA        — subir de novo com tudo aplicado nao pode repetir nada
 *                         nem falhar (os statements sao `IF ... IS NULL`).
 *
 * SEGURANCA: cria bancos TEMPORARIOS proprios, com prefixo fixo, na instancia
 * LOCAL de laboratorio, e derruba apenas os que criou. Nunca toca no banco
 * configurado em `APP_DB_DATABASE`, nunca toca em `etcm`, e aborta se a
 * instancia nao for a esperada. Nenhum dado institucional e lido ou escrito.
 */

import { createRequire } from "node:module";
import type sql from "mssql";
import { APP_DB_MIGRATIONS } from "../../src/server/db/appDb/appDbMigrationList";

const PREFIXO_TEMP = "mvp_rev_trajetoria_";

/**
 * Quantas migrations existem, e quantas faltam a partir da 0002.
 *
 * DERIVADO do catalogo, nunca escrito a mao. A versao anterior fixava "5" e
 * "3" em literais, entao acrescentar a `0006` fez tres trajetorias reprovarem
 * por uma razao que nao era um defeito — e, pior, um numero fixo poderia
 * continuar VERDE com uma migration a menos no catalogo.
 */
const TOTAL_MIGRATIONS = APP_DB_MIGRATIONS.length;
const INDICE_0002 = APP_DB_MIGRATIONS.findIndex((m) => m.id === "0002_harden_runtime_permissions");
const PENDENTES_APOS_0002 = TOTAL_MIGRATIONS - (INDICE_0002 + 1);
const ULTIMA = APP_DB_MIGRATIONS[TOTAL_MIGRATIONS - 1]?.id ?? "(nenhuma)";

type Resultado = { nome: string; ok: boolean; detalhe: string };
const resultados: Resultado[] = [];

function registrar(nome: string, ok: boolean, detalhe = ""): void {
  resultados.push({ nome, ok, detalhe });
  console.log(`${ok ? "  OK  " : " FALHA"} | ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
}

/** Conexao ao `master`, so para criar e derrubar os bancos temporarios. */
async function conectarMaster(host: string, porta: number, driver: string): Promise<sql.ConnectionPool> {
  const req = createRequire(__filename);
  const mod = req("mssql/msnodesqlv8") as typeof sql;
  const pool = new mod.ConnectionPool({
    server: host,
    database: "master",
    driver: "msnodesqlv8",
    connectionString:
      `Driver={${driver}};Server=tcp:${host},${porta};Database=master;` +
      "Trusted_Connection=Yes;Encrypt=no;TrustServerCertificate=yes;APP=MVP Certidoes - trajetorias;",
    connectionTimeout: 15_000,
    requestTimeout: 60_000
  } as sql.config);
  return pool.connect();
}

/** Recusa qualquer nome que nao seja um dos bancos temporarios deste script. */
function assertNomeTemporario(nome: string): void {
  if (!nome.startsWith(PREFIXO_TEMP) || !/^[A-Za-z0-9_]+$/.test(nome)) {
    throw new Error(`RECUSADO: '${nome}' nao e um banco temporario deste script.`);
  }
}

async function criarBanco(master: sql.ConnectionPool, nome: string): Promise<void> {
  assertNomeTemporario(nome);
  await master.request().query(`IF DB_ID(N'${nome}') IS NOT NULL
    BEGIN ALTER DATABASE [${nome}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${nome}]; END;
    CREATE DATABASE [${nome}];`);
}

async function derrubarBanco(master: sql.ConnectionPool, nome: string): Promise<void> {
  assertNomeTemporario(nome);
  await master.request().query(`IF DB_ID(N'${nome}') IS NOT NULL
    BEGIN ALTER DATABASE [${nome}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${nome}]; END;`);
}

/**
 * Roda a lista de migrations num banco alvo, num PROCESSO FILHO.
 *
 * Processo filho porque `src/server/config/env` e avaliado na importacao: nao ha
 * como trocar `APP_DB_DATABASE` a tempo dentro do mesmo processo.
 */
async function rodarMigrations(
  banco: string,
  ate: string | null
): Promise<{ ok: boolean; saida: string }> {
  assertNomeTemporario(banco);
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync(
    process.execPath,
    [require.resolve("tsx/cli"), "scripts/dev/aplicar-migrations-em.ts", ...(ate ? ["--ate", ate] : [])],
    {
      encoding: "utf8",
      env: { ...process.env, APP_DB_DATABASE: banco, APP_DB_OPERATION_MODE: "migrator" }
    }
  );
  return { ok: r.status === 0, saida: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

function contarAplicadas(saida: string): number {
  const m = saida.match(/APLICADAS=(\d+)/);
  return m ? Number(m[1]) : -1;
}

function contarExecutadasAgora(saida: string): number {
  const m = saida.match(/EXECUTADAS_AGORA=(\d+)/);
  return m ? Number(m[1]) : -1;
}

async function main(): Promise<void> {
  const { env } = await import("../../src/server/config/env");

  const host = env.APP_DB_HOST.trim();
  const ehLocal = /^(localhost|127\.0\.0\.1|\.|\(local\))$/i.test(host);
  if (!ehLocal) {
    console.error(`[trajetorias] RECUSADO: APP_DB_HOST nao e local. Este script so roda no laboratorio.`);
    process.exitCode = 1;
    return;
  }
  if (env.APP_DB_AUTH_MODE !== "windows") {
    console.error("[trajetorias] RECUSADO: este script usa autenticacao Windows na instancia local.");
    process.exitCode = 1;
    return;
  }

  const master = await conectarMaster(host, env.APP_DB_PORT, env.APP_DB_ODBC_DRIVER);
  const novo = `${PREFIXO_TEMP}novo`;
  const upgrade = `${PREFIXO_TEMP}upgrade`;

  try {
    const instancia = await master.request().query<{ i: string }>(
      "SELECT CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)) AS i"
    );
    const atual = instancia.recordset?.[0]?.i ?? "";
    if (env.APP_DB_INSTANCE.trim() !== "" && atual.toLowerCase() !== env.APP_DB_INSTANCE.trim().toLowerCase()) {
      throw new Error(`Instancia '${atual}' difere da esperada '${env.APP_DB_INSTANCE}'.`);
    }
    console.log(`[trajetorias] instancia=${atual}; bancos temporarios com prefixo '${PREFIXO_TEMP}'.\n`);

    // ---------------------------------------------------------- 1) BANCO NOVO
    await criarBanco(master, novo);
    const t1 = await rodarMigrations(novo, null);
    registrar(
      `trajetoria 1 — banco NOVO vai do zero ate a ${ULTIMA}`,
      t1.ok && contarAplicadas(t1.saida) === TOTAL_MIGRATIONS,
      t1.ok ? `aplicadas=${contarAplicadas(t1.saida)}` : t1.saida.slice(-400)
    );

    // ------------------------------------------------------------ 3) REENTRADA
    // Feita sobre o banco recem-migrado: subir de novo nao pode executar nada.
    const t3 = await rodarMigrations(novo, null);
    registrar(
      "trajetoria 3 — REENTRADA com tudo aplicado nao executa nada e nao falha",
      t3.ok && contarExecutadasAgora(t3.saida) === 0 && contarAplicadas(t3.saida) === TOTAL_MIGRATIONS,
      t3.ok ? `executadas agora=${contarExecutadasAgora(t3.saida)}` : t3.saida.slice(-400)
    );

    // -------------------------------------------------------------- 2) UPGRADE
    await criarBanco(master, upgrade);
    const p1 = await rodarMigrations(upgrade, "0002_harden_runtime_permissions");
    registrar(
      "trajetoria 2a — banco parado na 0002 (estado compativel anterior)",
      p1.ok && contarAplicadas(p1.saida) === 2,
      p1.ok ? `aplicadas=${contarAplicadas(p1.saida)}` : p1.saida.slice(-400)
    );

    const p2 = await rodarMigrations(upgrade, null);
    registrar(
      `trajetoria 2b — UPGRADE 0002 -> ${ULTIMA} aplica exatamente as ${PENDENTES_APOS_0002} pendentes`,
      p2.ok &&
        contarExecutadasAgora(p2.saida) === PENDENTES_APOS_0002 &&
        contarAplicadas(p2.saida) === TOTAL_MIGRATIONS,
      p2.ok
        ? `executadas agora=${contarExecutadasAgora(p2.saida)}; total=${contarAplicadas(p2.saida)}`
        : p2.saida.slice(-400)
    );

    // Os dois caminhos precisam chegar ao MESMO esquema. Um upgrade que produz
    // um esquema diferente de uma instalacao nova e uma bomba-relogio.
    const objetos = async (banco: string): Promise<string> => {
      const r = await master.request().query<{ assinatura: string }>(
        `SELECT STRING_AGG(CONVERT(nvarchar(max), linha), CHAR(10)) WITHIN GROUP (ORDER BY linha) AS assinatura
         FROM (
           SELECT s.name + N'.' + t.name + N'.' + c.name + N':' + ty.name + N':' +
                  CAST(c.max_length AS nvarchar(10)) + N':' + CAST(c.is_nullable AS nvarchar(1)) AS linha
           FROM [${banco}].sys.columns c
           JOIN [${banco}].sys.tables t ON t.object_id = c.object_id
           JOIN [${banco}].sys.schemas s ON s.schema_id = t.schema_id
           JOIN [${banco}].sys.types ty ON ty.user_type_id = c.user_type_id
           WHERE s.name IN (N'dq', N'curated', N'audit', N'app')
         ) q;`
      );
      return r.recordset?.[0]?.assinatura ?? "";
    };
    const aNovo = await objetos(novo);
    const aUpgrade = await objetos(upgrade);
    registrar(
      "esquema resultante do UPGRADE e identico ao da instalacao NOVA",
      aNovo !== "" && aNovo === aUpgrade,
      aNovo === aUpgrade ? `${aNovo.split("\n").length} colunas comparadas` : "assinaturas divergentes"
    );

    // As migrations da curadoria nao podem ter tocado objetos da 0001/0002.
    const legado = await master.request().query<{ n: number }>(
      `SELECT COUNT(*) AS n FROM [${novo}].sys.tables t
       JOIN [${novo}].sys.schemas s ON s.schema_id = t.schema_id
       WHERE s.name + N'.' + t.name IN (N'dq.saneamento_revisao_manual', N'curated.saneamento_pj_canonica',
                                        N'curated.saneamento_pj_alias', N'dq.saneamento_runs');`
    );
    registrar(
      `objetos legados da 0001/0002 continuam presentes apos a ${ULTIMA}`,
      Number(legado.recordset?.[0]?.n ?? 0) === 4,
      `encontrados=${legado.recordset?.[0]?.n}`
    );
  } finally {
    await derrubarBanco(master, novo);
    await derrubarBanco(master, upgrade);
    await master.close();
    console.log(`\n[trajetorias] bancos temporarios removidos.`);
  }

  const falhas = resultados.filter((r) => !r.ok);
  console.log(`[trajetorias] ${resultados.length - falhas.length}/${resultados.length} OK.`);
  if (falhas.length > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(`[trajetorias] ERRO: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
