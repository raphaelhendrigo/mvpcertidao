/**
 * DIAGNÓSTICO DE FRESCOR da réplica do eTCM — SOMENTE LEITURA.
 *
 *   node --env-file=../mvp-certidoes-etcm/.env --import tsx scripts/piloto-real/diagnosticar-frescor-etcm.ts --saida ../piloto-real/evidencias/frescor-etcm-AAAAMMDD.json
 *
 * Usa a conexão já configurada (conta sem sysadmin nem db_owner) e não pede
 * privilégio novo. Registra, só com datas e contagens:
 *   - a data máxima de cada coluna de data das tabelas relevantes (processo,
 *     interessado no processo, pessoa, pessoa jurídica), descobertas pelos
 *     metadados, com as datas no futuro contadas à parte;
 *   - linhas por mês nos últimos 12 meses (onde a curva para);
 *   - metadados visíveis de replicação/carga (sys.databases; DMV e msdb só se a
 *     conta já puder ler — recusa é registrada pelo número do erro, sem insistir).
 * A mesma regra do recorte define a data de corte da réplica. Nenhum valor
 * cadastral sai do banco. Saída em arquivo novo na pasta de evidências.
 */
import fs from "node:fs";
import path from "node:path";
import sql from "mssql";
import { assertReadOnly, closeSqlPool, getSqlPool } from "../../src/server/db/sqlServer";
import { env } from "../../src/server/config/env";
import type { DiagnosticoFrescor } from "../../src/server/domain/emissao/frescor";

const argumento = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const TABELAS: Array<[string, string]> = [["etce", "processo"], ["etce", "interessado_processo"], ["comum", "pessoa"], ["comum", "pessoa_juridica"]];
const ident = (v: string) => {
  if (!/^[A-Za-z0-9_]+$/.test(v)) throw new Error("FRESCOR_IDENTIFICADOR_INVALIDO");
  return `[${v}]`;
};

async function tentar<T>(req: () => Promise<T>): Promise<{ ok: true; valor: T } | { ok: false; erro: number | string }> {
  try {
    return { ok: true, valor: await req() };
  } catch (e) {
    const n = (e as { number?: number; originalError?: { info?: { number?: number } } }).number ?? (e as { originalError?: { info?: { number?: number } } }).originalError?.info?.number;
    return { ok: false, erro: typeof n === "number" ? n : "RECUSADO" };
  }
}

async function main() {
  if (env.SQLSERVER_DATABASE !== "etcm" || !env.SQLSERVER_READONLY) throw new Error("FRESCOR_FONTE_INDEVIDA");
  const raiz = path.resolve("../piloto-real/evidencias");
  const saida = path.resolve(argumento("saida") ?? "");
  const rel = path.relative(raiz, saida);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || fs.existsSync(saida)) throw new Error("FRESCOR_DESTINO_RESTRITO_NOVO_EXIGIDO");
  const pool = await getSqlPool();
  const q = async <T>(texto: string, params: Record<string, unknown> = {}) => {
    assertReadOnly(texto);
    const r = pool.request();
    for (const [k, v] of Object.entries(params)) r.input(k, v as never);
    return (await r.query<T>(texto)).recordset;
  };
  try {
    const id = (await q<{ banco: string; sysadmin: number; dbOwner: number }>("SELECT DB_NAME() banco, IS_SRVROLEMEMBER('sysadmin') sysadmin, IS_ROLEMEMBER('db_owner') dbOwner"))[0];
    if (id.banco !== "etcm" || id.sysadmin !== 0 || id.dbOwner !== 0) throw new Error("FRESCOR_IDENTIDADE_INDEVIDA");
    const medidoEm = new Date().toISOString();

    const filtro = TABELAS.map(([s, t]) => `(c.TABLE_SCHEMA = '${s}' AND c.TABLE_NAME = '${t}')`).join(" OR ");
    const colunasData = await q<{ s: string; t: string; c: string }>(
      `SELECT c.TABLE_SCHEMA s, c.TABLE_NAME t, c.COLUMN_NAME c FROM INFORMATION_SCHEMA.COLUMNS c
        WHERE (${filtro}) AND c.DATA_TYPE IN ('date','datetime','datetime2','smalldatetime','datetimeoffset') ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION`
    );
    const colunas: DiagnosticoFrescor["colunas"] = [];
    const curva: DiagnosticoFrescor["curva"] = {};
    const hoje = new Date();
    const inicioCurva = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - 11, 1)).toISOString().slice(0, 10);
    for (const { s, t, c } of colunasData.slice(0, 30)) {
      const alvo = `${ident(s)}.${ident(t)}`;
      const col = ident(c);
      const m = (await q<{ maxima: string | null; preenchidas: number; futuras: number }>(
        `SELECT CONVERT(varchar(10), MAX(CASE WHEN ${col} <= DATEADD(day, 1, GETDATE()) THEN ${col} END), 23) AS maxima,
                COUNT_BIG(${col}) AS preenchidas,
                SUM(CASE WHEN ${col} > DATEADD(day, 1, GETDATE()) THEN 1 ELSE 0 END) AS futuras
           FROM ${alvo}`
      ))[0];
      colunas.push({ tabela: `${s}.${t}`, coluna: c, maxima: m.maxima, preenchidas: Number(m.preenchidas), futuras: Number(m.futuras ?? 0) });
      const porMes = await q<{ mes: string; n: number }>(
        `SELECT CONVERT(char(7), ${col}, 120) AS mes, COUNT_BIG(*) AS n FROM ${alvo}
          WHERE ${col} >= @inicio AND ${col} <= DATEADD(day, 1, GETDATE()) GROUP BY CONVERT(char(7), ${col}, 120)`,
        { inicio: inicioCurva }
      );
      const meses: Record<string, number> = {};
      for (let i = 0; i < 12; i++) meses[new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - 11 + i, 1)).toISOString().slice(0, 7)] = 0;
      for (const p of porMes) if (p.mes in meses) meses[p.mes] = Number(p.n);
      curva[`${s}.${t}.${c}`] = meses;
    }
    const pegar = (tabela: string, coluna: string) => colunas.find((x) => x.tabela === tabela && x.coluna.toLowerCase() === coluna)?.maxima ?? null;
    const evidenciaCorte = { maxAutuacao: pegar("etce.processo", "data_autuacao"), maxAlteracaoPessoa: pegar("comum.pessoa", "data_ultima_alteracao") };
    const datas = [evidenciaCorte.maxAutuacao, evidenciaCorte.maxAlteracaoPessoa].filter((d): d is string => Boolean(d)).sort();

    const metadados: Record<string, unknown> = {
      servidor: await tentar(async () => (await q<{ s: string }>("SELECT CAST(@@SERVERNAME AS nvarchar(128)) s"))[0].s),
      banco: await tentar(async () => (await q("SELECT CONVERT(varchar(19), create_date, 126) AS criadoEm, state_desc AS estado, is_read_only AS somenteLeitura, recovery_model_desc AS recuperacao, is_subscribed AS assinanteReplicacao, is_published AS publicado, is_merge_published AS publicadoMerge, snapshot_isolation_state_desc AS snapshot FROM sys.databases WHERE name = DB_NAME()"))[0]),
      ultimaAlteracaoDeObjeto: await tentar(async () => (await q<{ d: string }>("SELECT CONVERT(varchar(19), MAX(modify_date), 126) d FROM sys.objects WHERE is_ms_shipped = 0"))[0].d),
      ultimaEscritaPorIndice: await tentar(async () => (await q<{ d: string | null }>("SELECT CONVERT(varchar(19), MAX(last_user_update), 126) d FROM sys.dm_db_index_usage_stats WHERE database_id = DB_ID()"))[0].d),
      inicioDaInstancia: await tentar(async () => (await q<{ d: string }>("SELECT CONVERT(varchar(19), sqlserver_start_time, 126) d FROM sys.dm_os_sys_info"))[0].d),
      ultimasRestauracoes: await tentar(async () => q("SELECT TOP (5) CONVERT(varchar(19), restore_date, 126) AS restauradoEm, restore_type AS tipo FROM msdb.dbo.restorehistory WHERE destination_database_name = DB_NAME() ORDER BY restore_date DESC"))
    };

    const diag: DiagnosticoFrescor = {
      formato: "frescor-etcm/1",
      medidoEm,
      banco: id.banco,
      colunas,
      curva,
      dataCorteReplica: datas.length ? datas[datas.length - 1] : null,
      evidenciaCorte,
      metadados
    };
    fs.mkdirSync(raiz, { recursive: true });
    fs.writeFileSync(saida, JSON.stringify(diag, null, 2), { flag: "wx" });
    const recusados = Object.entries(metadados).filter(([, v]) => !(v as { ok: boolean }).ok).map(([k]) => k);
    console.log(JSON.stringify({ arquivo: saida, dataCorteReplica: diag.dataCorteReplica, evidenciaCorte, colunas: colunas.length, metadadosRecusados: recusados, semValoresCadastrais: true }));
  } finally {
    await closeSqlPool();
  }
}

main().catch((e) => {
  const codigo = String(e?.message ?? "").match(/^FRESCOR_[A-Z_]+/)?.[0] ?? "FRESCOR_DIAGNOSTICO_FALHOU_SEM_DADOS_NO_LOG";
  console.error(codigo);
  process.exitCode = 1;
});
