/**
 * Censo integral e agrupamento provisorio para conferencia humana.
 * Fonte: pessoa + extensoes PJ/PF e vinculos declarados; somente leitura.
 * Saidas com dados restritos ficam em data/saneamento/<run_id>/ (gitignored).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import sql from "mssql";
import { closeSqlPool, executeReadOnlyQuery } from "../../src/server/db/sqlServer";
import { env, isPlaceholderSecret, shouldUseDemoMode } from "../../src/server/config/env";
import { hashCnpj, isValidCnpj, maskCnpj, normalizeCnpj } from "../../src/server/domain/cnpj";
import { normalizePessoaJuridicaName, expandCommonAbbreviations, PJ_NAME_NORMALIZER_VERSION, NAME_ABBREVIATION_DICTIONARY_VERSION } from "../../src/server/domain/saneamento/pessoaJuridicaNameNormalizer";

const RULE_VERSION = "2026.12.08-censo-pj-1";
const BATCH_SIZE = 500;
const startTime = new Date();
const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", cwd: root }).trim();
const runId = `${commit.slice(0, 8)}-${startTime.toISOString().replace(/[:.]/g, "-")}`;
const outDir = path.join(root, "data", "saneamento", runId);

type SourceRow = {
  codPessoa: number; codTipo: number | null; nome: string | null; dataInclusao: Date | string | null;
  dataUltimaAlteracao: Date | string | null; cnpj: string | null; razaoSocial: string | null;
  hasPj: number; hasPf: number;
};
type RecordItem = {
  run_id: string; cod_pessoa: number; grupo_id: string; status: string; cod_tipo_fonte: number | null;
  tipo_cadastro: string; pessoa_nome_original: string; razao_social_original: string; nomes_normalizados: string;
  cnpj_mascarado: string; cnpj_hash: string; condicao_cnpj: string; evidencia: string; conflito: string;
  data_inclusao: string; data_ultima_alteracao: string; validacao_humana: string;
  extraido_em: string; processado_em: string; vinculos_processuais: number; processos_distintos: number;
};
type Candidate = { id: string; status: string; reason: string; members: RecordItem[]; cnpj?: string; names: Set<string> };

function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  return `"${s.replace(/"/g, '""')}"`;
}
function writeCsv(file: string, headers: string[], rows: Array<Record<string, unknown>>): void {
  fs.writeFileSync(path.join(outDir, file), `${[headers, ...rows.map((r) => headers.map((h) => r[h]))].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`, "utf8");
}
function sha256File(file: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(path.join(outDir, file))).digest("hex");
}
function fmtDate(value: Date | string | null): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toISOString();
}
function safeHash(cnpj: string): string {
  return hashCnpj(cnpj, env.AUDIT_HASH_SALT, env.HASH_KEY_ID);
}
function normalizedNames(r: SourceRow): string[] {
  return [r.nome, r.razaoSocial].filter((x): x is string => Boolean(x?.trim())).map(normalizePessoaJuridicaName).filter(Boolean);
}
function stableId(seed: string): string { return crypto.createHash("sha256").update(seed).digest("hex").slice(0, 16).toUpperCase(); }

async function main(): Promise<void> {
  if (env.SQLSERVER_HOST !== "SQL2022-4" || env.SQLSERVER_DATABASE.trim().toLowerCase() !== "etcm" || !env.SQLSERVER_READONLY || shouldUseDemoMode()) {
    throw new Error("Source or read-only configuration does not match the authorized target.");
  }
  if (isPlaceholderSecret(env.AUDIT_HASH_SALT) || env.AUDIT_HASH_SALT.length < 32) {
    throw new Error("Configure pseudonymization salt as a non-placeholder value with at least 32 characters.");
  }
  if (fs.existsSync(outDir)) throw new Error("Run directory already exists; refusing to overwrite prior artifacts.");
  fs.mkdirSync(outDir, { recursive: true });
  const sourceGate = await executeReadOnlyQuery<Record<string, unknown>>(`
    SELECT @@SERVERNAME AS server_name, DB_NAME() AS database_name,
           CAST(SERVERPROPERTY('MachineName') AS nvarchar(128)) AS machine_name,
           CAST(CONNECTIONPROPERTY('auth_scheme') AS nvarchar(40)) AS auth_scheme,
           CAST(DATABASEPROPERTYEX(DB_NAME(), 'Updateability') AS nvarchar(40)) AS database_updateability,
           HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', @sel) AS can_select,
           HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', @ins) AS can_insert,
           HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', @upd) AS can_update,
           HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', @del) AS can_delete,
           HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', @alt) AS can_alter,
           HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', @ctl) AS can_control,
           IS_ROLEMEMBER('db_datawriter') AS is_datawriter,
           IS_ROLEMEMBER('db_ddladmin') AS is_ddladmin,
           IS_ROLEMEMBER('db_owner') AS is_dbowner,
           IS_SRVROLEMEMBER('sysadmin') AS is_sysadmin,
           SUSER_SNAME() AS login_name`, (q) => q.input("sel", sql.NVarChar, "SELECT").input("ins", sql.NVarChar, "INSERT").input("upd", sql.NVarChar, "UPDATE").input("del", sql.NVarChar, "DELETE").input("alt", sql.NVarChar, "ALTER").input("ctl", sql.NVarChar, "CONTROL"));
  const gate = sourceGate[0] ?? {};
  const writeDenied = ["can_insert", "can_update", "can_delete", "can_alter", "can_control", "is_datawriter", "is_ddladmin", "is_dbowner", "is_sysadmin"].every((k) => gate[k] !== null && gate[k] !== undefined && Number(gate[k]) === 0);
  if (String(gate.server_name) !== env.SQLSERVER_HOST || String(gate.database_name).toLowerCase() !== "etcm" || Number(gate.can_select) !== 1 || !writeDenied) {
    throw new Error("Preflight da fonte reprovado; nenhuma linha cadastral foi extraida.");
  }

  const expectedBefore = await executeReadOnlyQuery<{ total: number | string }>("SELECT COUNT_BIG(*) AS total FROM comum.pessoa");
  const expectedCount = Number(expectedBefore[0]?.total ?? 0);
  const records: RecordItem[] = [];
  const exceptions: Array<Record<string, unknown>> = [];
  let cursor = -2147483648;
  let firstPage = true;
  let extractedAt = new Date();
  let pages = 0;
  while (true) {
    const rows = await executeReadOnlyQuery<SourceRow>(`
      WITH ids AS (SELECT TOP (@batch) p.cod FROM comum.pessoa p WHERE (@first = 1 OR p.cod > @cursor) ORDER BY p.cod)
      SELECT p.cod AS codPessoa, p.cod_tipo AS codTipo, p.nome AS nome,
             p.data_inclusao AS dataInclusao, p.data_ultima_alteracao AS dataUltimaAlteracao,
             pj.cnpj AS cnpj, pj.razao_social AS razaoSocial,
             CASE WHEN pj.cod_pessoa IS NULL THEN 0 ELSE 1 END AS hasPj,
             CASE WHEN pf.cod_pessoa IS NULL THEN 0 ELSE 1 END AS hasPf
        FROM ids i JOIN comum.pessoa p ON p.cod = i.cod
        LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa = p.cod
        LEFT JOIN comum.pessoa_fisica pf ON pf.cod_pessoa = p.cod
       ORDER BY p.cod`, (q) => q.input("batch", sql.Int, BATCH_SIZE).input("cursor", sql.Int, cursor).input("first", sql.Bit, firstPage));
    if (!rows.length) break;
    pages += 1;
    const byId = new Map<number, SourceRow[]>();
    for (const row of rows) { const list = byId.get(Number(row.codPessoa)) ?? []; list.push(row); byId.set(Number(row.codPessoa), list); }
    for (const [id, variants] of byId) {
      const r = variants[0];
      const cnpjs = [...new Set(variants.map((x) => normalizeCnpj(x.cnpj ?? "")).filter(Boolean))];
      const razoes = [...new Set(variants.map((x) => x.razaoSocial ?? "").filter(Boolean))];
      const pjValues = [...new Set(variants.map((x) => `${x.cnpj ?? ""}\u0000${x.razaoSocial ?? ""}`))];
      const names = normalizedNames({ ...r, razaoSocial: razoes.length === 1 ? razoes[0] : null });
      const nameSet = new Set(names);
      const cnpj = cnpjs.length === 1 ? cnpjs[0] : "";
      const masked = variants.some((x) => /[*#]/.test(x.cnpj ?? ""));
      const valid = Boolean(cnpj && !masked && isValidCnpj(cnpj));
      const classification = r.hasPj && r.hasPf ? "MISTO" : r.hasPj ? "PJ" : r.hasPf ? "PF" : "INDETERMINADO";
      const cnpjState = cnpjs.length > 1 ? "MULTIPLOS_DOCUMENTOS_NA_EXTENSAO" : !r.hasPj && !cnpj ? "NAO_APLICAVEL" : masked ? "INVERIFICAVEL_OU_MASCARADO" : !cnpj ? "AUSENTE" : valid ? "VALIDO_COMPLETO" : cnpj.length === 14 ? "INVALIDO" : "INVERIFICAVEL_OU_MASCARADO";
      const sourceConflict = variants.length > 1 || pjValues.length > 1;
      if (sourceConflict) exceptions.push({ cod_pessoa: id, tipo: "MULTIPLICIDADE_NA_EXTENSAO", linhas_join: variants.length, valores_pj_distintos: pjValues.length });
      const status = sourceConflict || cnpjs.length > 1 ? "DADOS_INSUFICIENTES" : valid ? "AGUARDA_CLASSIFICACAO" : cnpj ? "CNPJ_INVALIDO_OU_INVERIFICAVEL" : "AGUARDA_CLASSIFICACAO";
      records.push({
        run_id: runId, cod_pessoa: id, grupo_id: "", status, cod_tipo_fonte: r.codTipo,
        tipo_cadastro: classification, pessoa_nome_original: r.nome ?? "", razao_social_original: razoes.join(" | "),
        nomes_normalizados: [...nameSet].join(" | "), cnpj_mascarado: cnpjs.map(maskCnpj).join(" | "),
        cnpj_hash: cnpjs.map(safeHash).join(" | "), condicao_cnpj: cnpjState,
        evidencia: `pessoa=${id}; extenso PJ=${Boolean(r.hasPj)}; extenso PF=${Boolean(r.hasPf)}; CNPJ=${cnpjState}`,
        conflito: sourceConflict ? "EXTENSAO_NAO_UNICA" : nameSet.size > 1 ? "NOMES_DA_PESSOA_DIVERGENTES" : "",
        data_inclusao: fmtDate(r.dataInclusao), data_ultima_alteracao: fmtDate(r.dataUltimaAlteracao),
        validacao_humana: "NAO_VALIDADO", extraido_em: new Date().toISOString(), processado_em: new Date().toISOString(),
        vinculos_processuais: 0, processos_distintos: 0
      });
      if (cnpj && !valid) exceptions.push({ cod_pessoa: id, tipo: cnpj.length === 14 ? "CNPJ_DV_INVALIDO" : "DOCUMENTO_FORA_DO_FORMATO_CNPJ", cnpj_mascarado: maskCnpj(cnpj) });
      if (r.codTipo === 27 && cnpj) exceptions.push({ cod_pessoa: id, tipo: "POSSIVEL_PJ_CLASSIFICADA_COMO_PF", cnpj_mascarado: maskCnpj(cnpj) });
      if (!nameSet.size) exceptions.push({ cod_pessoa: id, tipo: "SEM_NOME_UTILIZAVEL" });
      if (!r.dataInclusao || !r.dataUltimaAlteracao) exceptions.push({ cod_pessoa: id, tipo: "DATA_AUSENTE" });
      const d1 = new Date(r.dataInclusao ?? ""), d2 = new Date(r.dataUltimaAlteracao ?? "");
      if (!Number.isNaN(d1.getTime()) && !Number.isNaN(d2.getTime()) && d2 < d1) exceptions.push({ cod_pessoa: id, tipo: "DATA_ULTIMA_ALTERACAO_ANTERIOR_A_INCLUSAO" });
    }
    cursor = Math.max(...rows.map((r) => Number(r.codPessoa)));
    firstPage = false;
    if (pages % 20 === 0) console.info(`[censo] lotes=${pages} cadastros=${records.length}`);
  }
  extractedAt = new Date();

  const expectedAfter = await executeReadOnlyQuery<{ total: number | string }>("SELECT COUNT_BIG(*) AS total FROM comum.pessoa");
  const afterCount = Number(expectedAfter[0]?.total ?? 0);
  if (records.length !== expectedCount || afterCount !== expectedCount || new Set(records.map((r) => r.cod_pessoa)).size !== records.length) {
    throw new Error(`Reconciliao cadastral falhou: contagem inicial=${expectedCount}, extraida=${records.length}, final=${afterCount}. Artefatos no foram finalizados.`);
  }

  const links = await executeReadOnlyQuery<{ codPessoa: number; links: number; processes: number }>(`
    SELECT ip.cod_pessoa AS codPessoa, COUNT_BIG(*) AS links, COUNT_BIG(DISTINCT ip.cod_processo) AS processes
      FROM etce.interessado_processo ip
      JOIN comum.pessoa p ON p.cod = ip.cod_pessoa
     GROUP BY ip.cod_pessoa`);
  const linksById = new Map(links.map((x) => [Number(x.codPessoa), { links: Number(x.links), processes: Number(x.processes) }]));
  for (const r of records) { const l = linksById.get(r.cod_pessoa); if (l) { r.vinculos_processuais = l.links; r.processos_distintos = l.processes; } }

  const validByCnpj = new Map<string, RecordItem[]>();
  // na consulta abaixo a partir de cod_pessoa e mantida em memoria, sem persistencia.
  // A exportacao de grupos usa hashes estaveis, enquanto o conjunto de chaves foi guardado no ciclo de extracao.
  // Para permitir agrupamento, consulta-se a mesma fonte em lote e mantem-se apenas o vnculo interno em memoria.
  const cnpjById = new Map<number, string>();
  const anyDocumentById = new Set<number>();
  const validCnpjsObserved = new Set<string>();
  const allValidByCnpj = new Map<string, Set<number>>();
  const allValidCnpjsById = new Map<number, Set<string>>();
  const recordsById = new Map(records.map((r) => [r.cod_pessoa, r]));
  for (let offset = 0; offset < records.length; offset += 400) {
    const batch = records.slice(offset, offset + 400);
    const values = batch.map((r) => r.cod_pessoa);
    const placeholders = values.map((_, i) => `(@id${i})`).join(",");
    const batchRows = await executeReadOnlyQuery<{ codPessoa: number; cnpj: string | null }>(
      `WITH ids AS (SELECT v.id FROM (VALUES ${placeholders}) v(id)) SELECT pj.cod_pessoa AS codPessoa, pj.cnpj FROM ids i JOIN comum.pessoa_juridica pj ON pj.cod_pessoa=i.id`,
      (q) => { values.forEach((v, i) => q.input(`id${i}`, sql.Int, v)); return q; }
    );
    for (const x of batchRows) {
      const raw = x.cnpj ?? ""; const c = normalizeCnpj(raw);
      if (c) anyDocumentById.add(Number(x.codPessoa));
      const source = recordsById.get(Number(x.codPessoa));
      if (!/[*#]/.test(raw) && c && isValidCnpj(c)) {
        const id = Number(x.codPessoa);
        validCnpjsObserved.add(c);
        const people = allValidByCnpj.get(c) ?? new Set<number>(); people.add(id); allValidByCnpj.set(c, people);
        const cnpjs = allValidCnpjsById.get(id) ?? new Set<string>(); cnpjs.add(c); allValidCnpjsById.set(id, cnpjs);
        if (source?.status !== "DADOS_INSUFFICIENTES") cnpjById.set(id, c);
      }
    }
  }
  const namesAcrossCnpjs = new Map<string, RecordItem[]>();
  for (const r of records) {
    const cnpj = cnpjById.get(r.cod_pessoa);
    if (cnpj) { const group = validByCnpj.get(cnpj) ?? []; group.push(r); validByCnpj.set(cnpj, group); }
    if (r.nomes_normalizados) {
      for (const name of new Set(r.nomes_normalizados.split(" | ").filter(Boolean))) {
        const n = expandCommonAbbreviations(name);
        if (n) { const group = namesAcrossCnpjs.get(n) ?? []; if (!group.some((m) => m.cod_pessoa === r.cod_pessoa)) group.push(r); namesAcrossCnpjs.set(n, group); }
      }
    }
  }

  const reviewGroups: Candidate[] = [];
  const provisionalGroups: Candidate[] = [];
  for (const [cnpj, members] of validByCnpj) {
    if (members.length < 2) continue;
    const nameKeys = new Set(members.flatMap((m) => m.nomes_normalizados.split(" | ").filter(Boolean)));
    const sourceTypes = new Set(members.map((m) => `${m.tipo_cadastro}:${m.cod_tipo_fonte ?? "NULL"}`));
    const conflicted = members.some((m) => Boolean(m.conflito) || !m.nomes_normalizados.trim()) || nameKeys.size !== 1 || sourceTypes.size > 1;
    const id = `PG-${stableId(`${runId}:${safeHash(cnpj)}`)}`;
    const candidate: Candidate = { id, status: conflicted ? "REVISAO_HUMANA_CNPJ_NOME_CONFLITANTE" : "GRUPO_PROVISORIO_CNPJ_NOME", reason: conflicted ? "CNPJ_COMPLETO_VALIDO_REPETIDO_COM_CONFLITO_NOMINAL_OU_CADASTRAL" : "CNPJ_COMPLETO_VALIDO_E_NOME_NORMALIZADO_IDENTICOS", members, cnpj, names: nameKeys };
    for (const m of members) { m.grupo_id = id; m.status = candidate.status; }
    (conflicted ? reviewGroups : provisionalGroups).push(candidate);
  }
  for (const [nameKey, members] of namesAcrossCnpjs) {
    if (members.length < 2) continue;
    const cnpjs = new Set(members.map((m) => cnpjById.get(m.cod_pessoa)).filter(Boolean));
    const hasNoCnpj = members.some((m) => !anyDocumentById.has(m.cod_pessoa));
    const hasInvalidDocument = members.some((m) => anyDocumentById.has(m.cod_pessoa) && !cnpjById.has(m.cod_pessoa));
    if (!hasNoCnpj && cnpjs.size < 2) continue;
    const id = `CN-${stableId(`${runId}:${nameKey}`)}`;
    const status = hasInvalidDocument ? "REVISAO_HUMANA_CNPJ_INVALIDO_OU_INVERIFICAVEL" : cnpjs.size > 1 ? "REVISAO_HUMANA_NOME_COMPARTILHADO_CNPJ_DIFERENTE" : "CANDIDATO_NOMINAL_SEM_CNPJ";
    const candidate: Candidate = { id, status, reason: "MESMO_NOME_NORMALIZADO_OU_ABREVIACAO_CONTROLADA; SEM PROVA SUFICIENTE PARA CONSOLIDAR", members, names: new Set([nameKey]) };
    reviewGroups.push(candidate);
  }
  for (const r of records) if (r.status === "AGUARDA_CLASSIFICACAO") r.status = r.vinculos_processuais > 0 ? "CADASTRO_INDIVIDUAL_SEM_EVIDENCIA_DE_DUPLICIDADE" : "CADASTRO_INDIVIDUAL_SEM_EVIDENCIA_DE_DUPLICIDADE";

  const groupRows = [...provisionalGroups, ...reviewGroups].map((g) => ({
    run_id: runId, grupo_id: g.id, classificacao: g.status, membros: g.members.length,
    cnpj_mascarado: g.cnpj ? maskCnpj(g.cnpj) : "", cnpj_hash: g.cnpj ? safeHash(g.cnpj) : "",
    nome_normalizado_hash: stableId([...g.names].sort().join("|")), regra: RULE_VERSION, evidencia: g.reason,
    conflitos: g.members.map((m) => m.conflito).filter(Boolean).join(";"), validacao_humana: "NAO_VALIDADO"
  }));
  const memberships = new Map<number, string[]>();
  for (const g of [...provisionalGroups, ...reviewGroups]) for (const m of g.members) {
    const ids = memberships.get(m.cod_pessoa) ?? []; ids.push(g.id); memberships.set(m.cod_pessoa, ids);
  }
  const memberRows = records.flatMap((r) => {
    const ids = memberships.get(r.cod_pessoa) ?? [];
    return (ids.length ? ids : [""]).map((id) => ({ ...r, grupo_id: id }));
  });
  const groupMembershipCount = [...provisionalGroups, ...reviewGroups].reduce((sum, g) => sum + g.members.length, 0);
  const exportedMembershipCount = memberRows.filter((r) => Boolean(r.grupo_id)).length;
  if (groupMembershipCount !== exportedMembershipCount) throw new Error("Group-member reconciliation failed; manifest was not written.");
  const reviewRows = [
    ...reviewGroups.map((g) => ({ run_id: runId, grupo_id: g.id, classificacao: g.status, membros: g.members.length, evidencias: g.reason, opcoes_decisao: "MESMA|DISTINTA|INSUFICIENTE", decisao_humana: "", revisor: "", data_revisao: "", fonte_consultada: "", justificativa: "" })),
    ...records.filter((r) => r.status === "DADOS_INSUFICIENTES" || r.condicao_cnpj === "INVALIDO" || r.condicao_cnpj === "INVERIFICAVEL_OU_MASCARADO" || r.conflito || r.cod_tipo_fonte === 27 && Boolean(cnpjById.get(r.cod_pessoa))).map((r) => ({ run_id: runId, grupo_id: `CAD-${r.cod_pessoa}`, classificacao: r.status === "DADOS_INSUFICIENTES" ? r.status : r.condicao_cnpj, membros: 1, evidencias: r.evidencia, opcoes_decisao: "MESMA|DISTINTA|INSUFICIENTE", decisao_humana: "", revisor: "", data_revisao: "", fonte_consultada: "", justificativa: "" })),
    ...exceptions.filter((e) => Number.isInteger(Number(e.cod_pessoa))).map((e) => ({ run_id: runId, grupo_id: `EX-${e.cod_pessoa}-${e.tipo}`, classificacao: e.tipo, membros: 1, evidencias: e.tipo, opcoes_decisao: "MESMA|DISTINTA|INSUFICIENTE", decisao_humana: "", revisor: "", data_revisao: "", fonte_consultada: "", justificativa: "" }))
  ];

  const sourceCounts = {
    pessoas: records.length,
    pj: records.filter((r) => r.tipo_cadastro === "PJ").length,
    pf: records.filter((r) => r.tipo_cadastro === "PF").length,
    mistos: records.filter((r) => r.tipo_cadastro === "MISTO").length,
    indeterminados: records.filter((r) => r.tipo_cadastro === "INDETERMINADO").length,
    cnpj_ausente: records.filter((r) => r.condicao_cnpj === "AUSENTE").length,
    cnpj_invalido: records.filter((r) => r.condicao_cnpj === "INVALIDO").length,
    cnpj_inverificavel: records.filter((r) => r.condicao_cnpj === "INVERIFICAVEL_OU_MASCARADO").length,
    cnpj_valido: records.filter((r) => r.condicao_cnpj === "VALIDO_COMPLETO").length,
    cnpjs_validos_distintos: validCnpjsObserved.size,
    cnpjs_validos_multiplos_cadastros: [...allValidByCnpj.values()].filter((m) => m.size > 1).length,
    cnpjs_repetidos_com_nomes_divergentes: [...allValidByCnpj.entries()].filter(([_, ids]) => ids.size > 1 && new Set([...ids].flatMap((id) => (recordsById.get(id)?.nomes_normalizados ?? "").split(" | ").filter(Boolean))).size > 1).length,
    nomes_normalizados_associados_a_cnpjs_validos_diferentes: [...namesAcrossCnpjs.values()].filter((m) => new Set(m.flatMap((x) => [...(allValidCnpjsById.get(x.cod_pessoa) ?? [])])).size > 1).length,
    possiveis_pj_classificadas_como_pf: records.filter((r) => r.cod_tipo_fonte === 27 && anyDocumentById.has(r.cod_pessoa)).length,
    sem_nome_utilizavel: records.filter((r) => !r.nomes_normalizados.trim()).length,
    datas_ausentes: records.filter((r) => !r.data_inclusao || !r.data_ultima_alteracao).length,
    datas_inconsistentes: exceptions.filter((e) => e.tipo === "DATA_ULTIMA_ALTERACAO_ANTERIOR_A_INCLUSAO").length,
    grupos_provisorios: provisionalGroups.length,
    grupos_revisao: reviewGroups.length,
    candidatos_nominais: reviewGroups.filter((g) => g.status === "CANDIDATO_NOMINAL_SEM_CNPJ" || g.status === "REVISAO_HUMANA_NOME_COMPARTILHADO_CNPJ_DIFERENTE").length,
    excecoes: exceptions.length,
    registros_com_vinculo: records.filter((r) => r.vinculos_processuais > 0).length,
    vinculos_processuais: records.reduce((n, r) => n + r.vinculos_processuais, 0),
    processos_distintos_por_cadastro_somados: records.reduce((n, r) => n + r.processos_distintos, 0)
  };
  const pjBase = records.filter((r) => r.tipo_cadastro === "PJ" || r.tipo_cadastro === "MISTO").length;
  const denominators: Record<string, number | null> = {
    pessoas: null, pj: records.length, pf: records.length, mistos: records.length, indeterminados: records.length,
    cnpj_ausente: pjBase, cnpj_invalido: pjBase, cnpj_inverificavel: pjBase, cnpj_valido: pjBase,
    cnpjs_validos_distintos: sourceCounts.cnpj_valido, cnpjs_validos_multiplos_cadastros: sourceCounts.cnpjs_validos_distintos,
    cnpjs_repetidos_com_nomes_divergentes: sourceCounts.cnpjs_validos_multiplos_cadastros,
    nomes_normalizados_associados_a_cnpjs_validos_diferentes: sourceCounts.cnpjs_validos_distintos,
    possiveis_pj_classificadas_como_pf: records.length, sem_nome_utilizavel: records.length,
    datas_ausentes: records.length, datas_inconsistentes: records.length, grupos_provisorios: null, grupos_revisao: null,
    candidatos_nominais: null, excecoes: null, registros_com_vinculo: records.length,
    vinculos_processuais: null, processos_distintos_por_cadastro_somados: null
  };
  const profiling = Object.entries(sourceCounts).map(([indicador, valor]) => {
    const denominador = denominators[indicador] ?? null;
    return { indicador, unidade: indicador.includes("vinculo") ? "vinculos" : indicador.includes("processo") ? "soma de processos por cadastro" : indicador.startsWith("grupo") || indicador === "candidatos_nominais" ? "grupos" : "cadastros/CNPJs", numerador: valor, denominador: denominador ?? "", proporcao: denominador ? (valor / denominador).toFixed(8) : "", interpretacao: "Contagem descritiva; nao representa validacao humana." };
  });
  writeCsv("profiling.csv", ["indicador", "unidade", "numerador", "denominador", "proporcao", "interpretacao"], profiling);
  writeCsv("grupos_provisorios.csv", ["run_id", "grupo_id", "classificacao", "membros", "cnpj_mascarado", "cnpj_hash", "nome_normalizado_hash", "regra", "evidencia", "conflitos", "validacao_humana"], groupRows);
  writeCsv("membros_grupos.csv", ["run_id", "cod_pessoa", "grupo_id", "status", "cod_tipo_fonte", "tipo_cadastro", "pessoa_nome_original", "razao_social_original", "nomes_normalizados", "cnpj_mascarado", "cnpj_hash", "condicao_cnpj", "evidencia", "conflito", "data_inclusao", "data_ultima_alteracao", "extraido_em", "processado_em", "validacao_humana", "vinculos_processuais", "processos_distintos"], memberRows);
  writeCsv("revisao_humana.csv", ["run_id", "grupo_id", "classificacao", "membros", "evidencias", "opcoes_decisao", "decisao_humana", "revisor", "data_revisao", "fonte_consultada", "justificativa"], reviewRows);
  writeCsv("excecoes.csv", ["cod_pessoa", "tipo", "linhas_join", "valores_pj_distintos", "cnpj_mascarado"], exceptions);

  const queryDescription = "KEYSET: pessoa.cod > @cursor TOP(@batch), LEFT JOIN pessoa_juridica/pessoa_fisica; links aggregated by etce.interessado_processo.cod_pessoa. Queries use executeReadOnlyQuery.";
  const report = [
    "# Censo provisorio de cadastros relacionados a pessoas juridicas", "",
    `- Execucao: ${runId}`, `- Fonte: ${env.SQLSERVER_HOST}/${env.SQLSERVER_DATABASE}; copia historica confirmada pelo DBA conforme relato do usuario.`,
    `- Sessao: ${String(gate.auth_scheme)}; SELECT permitido; escrita/DDL efetivos negados. Updateability do banco=${String(gate.database_updateability)}.`,
    `- Commit: ${commit}`, `- Regra: ${RULE_VERSION}; normalizador: ${PJ_NAME_NORMALIZER_VERSION}; dicionario: ${NAME_ABBREVIATION_DICTIONARY_VERSION}.`,
    `- Inicio/fim: ${startTime.toISOString()} / ${extractedAt.toISOString()}; sem snapshot consistente confirmado.`, `- Lotes: ${pages}; tamanho maximo: ${BATCH_SIZE}.`,
    "- Grupo provisorio: CNPJ completo valido igual + nomes utilizaveis identicos pelo normalizador versionado + sem conflito cadastral. Raiz do CNPJ nao e chave.",
    "- Abreviacoes, vinculos e nomes compartilhados geram somente revisao humana; nao ha transitividade nem alteracao na fonte.",
    "- Nenhum CPF foi consultado. CNPJ completo nao e gravado. Nomes originais ficam apenas nesta pasta local ignorada pelo Git.",
    "- Nenhuma decisao foi homologada; todos os resultados aguardam conferencia humana.", "", "## Totais",
    ...Object.entries(sourceCounts).map(([k, v]) => `- ${k}: ${v}`), "",
    `Reconciliacao cadastral: ${records.length} lidos = ${records.length} classificados; ${records.filter((r) => r.status === "DADOS_INSUFICIENTES").length} com dados insuficientes.`,
    `Membros relacionados exportados: ${exportedMembershipCount}; relacoes em grupos: ${groupMembershipCount}.`, "",
    "## Reproducao", "Execute npm run saneamento:censo-pj. Saidas restritas em data/saneamento/<run_id>.", queryDescription, ""
  ].join("\n");
  fs.writeFileSync(path.join(outDir, "relatorio.md"), report, "utf8");
  const files = ["profiling.csv", "grupos_provisorios.csv", "membros_grupos.csv", "revisao_humana.csv", "excecoes.csv", "relatorio.md"];
  const manifest = {
    run_id: runId, fonte_logica: `${env.SQLSERVER_HOST}/${env.SQLSERVER_DATABASE}`, commit, regra: RULE_VERSION,
    normalizador_nome: PJ_NAME_NORMALIZER_VERSION, dicionario_abreviacoes: NAME_ABBREVIATION_DICTIONARY_VERSION,
    pseudonimizacao_cnpj: `hashCnpj existente; key_id=${env.HASH_KEY_ID}; segredo nao registrado`,
    inicio: startTime.toISOString(), fim: extractedAt.toISOString(), finalizado_manifesto: new Date().toISOString(),
    identificacao_origem: { servidor: gate.server_name, banco: gate.database_name, maquina: gate.machine_name, auth_scheme: gate.auth_scheme, updateability_banco: gate.database_updateability, permissao_sessao_somente_leitura: writeDenied },
    confirmacao_copia_historica: "DBA confirmation relayed by the user; no written attestation attached to this run.",
    consulta: queryDescription,
    consultas_usadas: [
      "SELECT COUNT_BIG(*) FROM comum.pessoa (inicio e fim da extracao)",
      "KEYSET TOP(@batch) pessoa.cod > @cursor com LEFT JOIN pessoa_juridica e pessoa_fisica",
      "SELECT pessoa_juridica.cnpj por lotes parametrizados de cod_pessoa",
      "COUNT_BIG(*) e COUNT_BIG(DISTINCT cod_processo) de interessado_processo agrupados por cod_pessoa"
    ],
    scripts_usados: [{ caminho: "scripts/saneamento/executar-censo-pessoas-juridicas.ts", sha256: crypto.createHash("sha256").update(fs.readFileSync(path.join(root, "scripts/saneamento/executar-censo-pessoas-juridicas.ts"))).digest("hex") }],
    lote: BATCH_SIZE, lotes: pages, contagens: sourceCounts,
    reconciliacao: { pessoas_lidas: records.length, pessoas_classificadas: records.length, pessoas_com_dados_insuficientes: records.filter((r) => r.status === "DADOS_INSUFICIENTES").length, todos_cod_pessoa_unicos: new Set(records.map((r) => r.cod_pessoa)).size === records.length },
    arquivos: Object.fromEntries(files.map((f) => [f, { sha256: sha256File(f) }])), validacao_humana: false
  };
  fs.writeFileSync(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.info(`[censo] complete run_id=${runId}; cadastros=${records.length}; grupos_provisorios=${provisionalGroups.length}; revisao=${reviewGroups.length}; excecoes=${exceptions.length}`);
  console.info(`[censo] artifacts=data/saneamento/${runId}`);
}

main().catch((error) => {
  console.error(`[censo] falha=${error instanceof Error ? error.message.replace(/[\r\n]/g, " ") : "erro"}`);
  process.exitCode = 1;
}).finally(() => closeSqlPool());
