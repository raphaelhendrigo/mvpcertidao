/**
 * PROVAS DE ISOLAMENTO E MENOR PRIVILÉGIO do piloto real — contra o banco, não
 * contra o código.
 *
 *   rebaixado (runtime/job):  scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/provar-isolamento.ts --modo rebaixado" ...
 *   elevado (migrador):       npx tsx scripts/piloto-real/provar-isolamento.ts --modo elevado
 *
 * Cada prova declara o resultado ESPERADO (permitido ou negado) e o script
 * compara com o que o SQL Server fez. `RESIDUAL` marca o que é permitido hoje
 * por limitação conhecida e documentada (não é aprovação).
 *
 * Nada aqui escreve dado real: as tentativas de escrita são as que DEVEM ser
 * recusadas; as poucas que devem passar rodam dentro de transação desfeita.
 */

import fs from "node:fs";
import path from "node:path";
import type sql from "mssql";
import { argumento, conectar, identidade } from "./lib/sqlLocal";

const PILOTO = argumento("piloto") ?? "mvp_certidoes_piloto_real_202609";
const SNAPSHOT = argumento("snapshot") ?? "mvp_certidoes_snapshot_real_20260923";
const MODO = (argumento("modo") ?? "rebaixado") as "rebaixado" | "elevado";
const SAIDA = argumento("saida");
const RUNTIME = "IF USER_NAME() <> N'piloto_runtime' EXECUTE AS USER = N'piloto_runtime';\n";
const LEITOR = "IF USER_NAME() <> N'piloto_leitor_snapshot' EXECUTE AS USER = N'piloto_leitor_snapshot';\n";

type Prova = { grupo: string; nome: string; esperado: "PERMITIDO" | "NEGADO" | "RESIDUAL"; obtido: "PERMITIDO" | "NEGADO"; ok: boolean; detalhe: string };
const provas: Prova[] = [];

function resumoErro(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).replace(/\[Microsoft\]\[ODBC Driver \d+ for SQL Server\]\[SQL Server\]/g, "").slice(0, 110);
}

async function provar(
  grupo: string,
  nome: string,
  esperado: "PERMITIDO" | "NEGADO" | "RESIDUAL",
  f: () => Promise<unknown>
): Promise<void> {
  let obtido: "PERMITIDO" | "NEGADO";
  let detalhe = "";
  try {
    const r = await f();
    obtido = "PERMITIDO";
    detalhe = typeof r === "string" ? r : "";
  } catch (e) {
    obtido = "NEGADO";
    detalhe = resumoErro(e);
  }
  const alvo = esperado === "RESIDUAL" ? "PERMITIDO" : esperado;
  const ok = obtido === alvo;
  provas.push({ grupo, nome, esperado, obtido, ok, detalhe });
  const marca = !ok ? " FALHA " : esperado === "RESIDUAL" ? "RESIDUAL" : "  OK   ";
  console.log(`${marca} | ${grupo} | ${nome} — esperado ${esperado}, obtido ${obtido}${detalhe ? ` (${detalhe})` : ""}`);
}

async function q(pool: sql.ConnectionPool, texto: string): Promise<unknown[]> {
  return (await pool.request().query(texto)).recordset ?? [];
}

/** Executa dentro de transação DESFEITA: se o banco permitir, nada fica gravado. */
async function tentarEscrita(pool: sql.ConnectionPool, texto: string): Promise<void> {
  await pool.request().batch(`BEGIN TRAN; ${texto}; ROLLBACK;`).catch(async (e) => {
    await pool.request().batch("IF @@TRANCOUNT > 0 ROLLBACK;").catch(() => undefined);
    throw e;
  });
}

async function conexaoOuNegado(banco: string): Promise<sql.ConnectionPool> {
  return conectar(banco, "provas-isolamento");
}

async function rebaixado(): Promise<void> {
  const p = await conexaoOuNegado(PILOTO);
  const id = await identidade(p);
  console.log(`identidade do processo: login=${id.login} sysadmin=${id.sysadmin} dbOwner=${id.dbOwner} banco=${id.banco}`);
  if (id.sysadmin) throw new Error("Este modo exige processo REBAIXADO (runas /trustlevel:0x20000).");

  // ---------------------------------------------------------------- login puro
  await provar("login-sem-impersonar", "piloto: SELECT em dq.curadoria_casos", "NEGADO", () => q(p, "SELECT COUNT(*) AS n FROM dq.curadoria_casos"));
  await provar("login-sem-impersonar", "piloto: SELECT em dq.saneamento_evidencias", "NEGADO", () => q(p, "SELECT COUNT(*) AS n FROM dq.saneamento_evidencias"));
  await provar("login-sem-impersonar", "piloto: CREATE TABLE", "NEGADO", () => tentarEscrita(p, "CREATE TABLE dq.prova_ddl (a int)"));

  // --------------------------------------------------------- runtime impersonado
  await provar("runtime", "piloto: SELECT em dq.curadoria_casos", "PERMITIDO", () => q(p, `${RUNTIME}SELECT COUNT(*) AS n FROM dq.curadoria_casos`));
  await provar("runtime", "piloto: SELECT na copia do snapshot", "PERMITIDO", () => q(p, `${RUNTIME}SELECT COUNT(*) AS n FROM dq.saneamento_evidencias`));
  await provar("runtime", "piloto: INSERT em audit.piloto_acesso_caso (desfeito)", "PERMITIDO", () =>
    tentarEscrita(p, `${RUNTIME}INSERT INTO audit.piloto_acesso_caso (caso_id, origem_user_id, acao) VALUES (NEWID(), 0, N'VER_FICHA')`)
  );
  await provar("runtime", "piloto: INSERT na copia (dq.saneamento_evidencias)", "NEGADO", () =>
    tentarEscrita(p, `${RUNTIME}INSERT INTO dq.saneamento_evidencias (run_id, cnpj_hash, tipo, severidade, descricao, recomendacao) VALUES (N'x', N'x', N'x', N'x', N'x', N'x')`)
  );
  await provar("runtime", "piloto: UPDATE na copia (curated.saneamento_pj_canonica)", "NEGADO", () =>
    tentarEscrita(p, `${RUNTIME}UPDATE curated.saneamento_pj_canonica SET classe_qualidade = classe_qualidade WHERE 1 = 0`)
  );
  await provar("runtime", "piloto: DELETE em dq.saneamento_revisao_manual", "NEGADO", () =>
    tentarEscrita(p, `${RUNTIME}DELETE FROM dq.saneamento_revisao_manual WHERE 1 = 0`)
  );
  await provar("runtime", "piloto: UPDATE em audit.piloto_acesso_caso (trilha append-only)", "NEGADO", () =>
    tentarEscrita(p, `${RUNTIME}UPDATE audit.piloto_acesso_caso SET acao = acao WHERE 1 = 0`)
  );
  await provar("runtime", "piloto: INSERT em piloto.snapshot_registro", "NEGADO", () =>
    tentarEscrita(p, `${RUNTIME}INSERT INTO piloto.snapshot_registro (snapshot_id, banco_snapshot, instancia, origem_logica, data_corte_dados, coletado_em, inventario_hash_completo, inventario_hash_aplicavel, inventario_json, cobertura_json, registrado_por) VALUES (N'x',N'x',N'x',N'x',SYSUTCDATETIME(),SYSUTCDATETIME(),N'x',N'x',N'{}',N'{}',N'x')`)
  );
  await provar("runtime", "piloto: CREATE TABLE", "NEGADO", () => tentarEscrita(p, `${RUNTIME}CREATE TABLE dq.prova_ddl (a int)`));
  await provar("runtime", "piloto: ALTER ROLE (escalar privilegio)", "NEGADO", () => tentarEscrita(p, `${RUNTIME}ALTER ROLE db_owner ADD MEMBER piloto_runtime`));
  await provar("runtime", "piloto: BACKUP DATABASE", "NEGADO", () => q(p, `${RUNTIME}BACKUP DATABASE [${PILOTO}] TO DISK = N'NUL' WITH COPY_ONLY`));
  await provar("runtime", "cruzado: snapshot-base", "NEGADO", () => q(p, `${RUNTIME}SELECT COUNT(*) AS n FROM [${SNAPSHOT}].dq.saneamento_runs`));
  await provar("runtime", "cruzado: mvp_certidoes_lab", "NEGADO", () => q(p, `${RUNTIME}SELECT COUNT(*) AS n FROM mvp_certidoes_lab.app.users`));
  await provar("runtime", "cruzado: mvp_certidoes_ensaio_vazio", "NEGADO", () => q(p, `${RUNTIME}SELECT COUNT(*) AS n FROM mvp_certidoes_ensaio_vazio.dq.saneamento_runs`));
  await provar("runtime", "cruzado: mvp_certidoes_ensaio", "NEGADO", () => q(p, `${RUNTIME}SELECT COUNT(*) AS n FROM mvp_certidoes_ensaio.app.users`));
  await provar("runtime", "cruzado: etcm", "NEGADO", () => q(p, `${RUNTIME}SELECT COUNT(*) AS n FROM etcm.comum.pessoa`));
  await p.close();

  // ------------------------------------------------------------- snapshot-base
  const s = await conexaoOuNegado(SNAPSHOT);
  await provar("snapshot/login", "SELECT sem impersonar", "NEGADO", () => q(s, "SELECT COUNT(*) AS n FROM dq.saneamento_evidencias"));
  await provar("snapshot/runtime", "impersonar piloto_runtime no snapshot", "NEGADO", () => q(s, `${RUNTIME}SELECT COUNT(*) AS n FROM dq.saneamento_evidencias`));
  await provar("snapshot/leitor", "SELECT nas 7 tabelas aplicaveis", "PERMITIDO", async () => {
    for (const t of ["dq.saneamento_runs", "dq.saneamento_metrics", "dq.saneamento_evidencias", "dq.saneamento_revisao_manual", "dq.saneamento_feedback_validacao", "curated.saneamento_pj_canonica", "curated.saneamento_pj_alias"]) {
      await q(s, `${LEITOR}SELECT COUNT(*) AS n FROM ${t}`);
    }
    return "7/7";
  });
  await provar("snapshot/leitor", "SELECT em app.users (fora do minimo)", "NEGADO", () => q(s, `${LEITOR}SELECT COUNT(*) AS n FROM app.users`));
  await provar("snapshot/leitor", "SELECT em audit.audit_logs (fora do minimo)", "NEGADO", () => q(s, `${LEITOR}SELECT COUNT(*) AS n FROM audit.audit_logs`));
  await provar("snapshot/leitor", "INSERT", "NEGADO", () => tentarEscrita(s, `${LEITOR}INSERT INTO dq.saneamento_metrics (run_id, metric_key, metric_value, metric_group, description) VALUES (N'x',N'x',1,N'x',N'x')`));
  await provar("snapshot/leitor", "CREATE TABLE", "NEGADO", () => tentarEscrita(s, `${LEITOR}CREATE TABLE dq.prova_ddl (a int)`));
  await provar("snapshot/leitor", "cruzado: banco do piloto", "NEGADO", () => q(s, `${LEITOR}SELECT COUNT(*) AS n FROM [${PILOTO}].dq.curadoria_casos`));
  await provar("snapshot/leitor", "cruzado: mvp_certidoes_lab", "NEGADO", () => q(s, `${LEITOR}SELECT COUNT(*) AS n FROM mvp_certidoes_lab.app.users`));
  await provar("snapshot/leitor", "cruzado: etcm", "NEGADO", () => q(s, `${LEITOR}SELECT COUNT(*) AS n FROM etcm.comum.pessoa`));
  await s.close();

  // --------------------------------------------------- outros bancos, login puro
  await provar("login/outros", "conectar em mvp_certidoes_ensaio_vazio", "NEGADO", async () => (await conexaoOuNegado("mvp_certidoes_ensaio_vazio")).close());
  await provar("login/outros", "conectar em mvp_certidoes_ensaio", "NEGADO", async () => (await conexaoOuNegado("mvp_certidoes_ensaio")).close());
  await provar("login/outros", "conectar em etcm", "NEGADO", async () => {
    // `conectar` recusa etcm no proprio codigo; aqui a prova e no banco: nome inexistente nesta instancia.
    const r = await conexaoOuNegado("master");
    try {
      const [l] = (await r.request().query<{ n: number }>("SELECT COUNT(*) AS n FROM sys.databases WHERE name = N'etcm'")).recordset as Array<{ n: number }>;
      if (Number(l.n) === 0) throw new Error("etcm nao existe nesta instancia");
      return "existe";
    } finally {
      await r.close();
    }
  });
  // RESIDUAL conhecido: o login do Windows ainda tem usuario em mvp_certidoes_lab
  // (AF-13). Os processos do piloto nunca conectam la, e todo lote do piloto roda
  // impersonado (o que recusa o acesso cruzado, provado acima). Fecha com conta
  // dedicada do DBA.
  await provar("login/outros", "conectar e ler mvp_certidoes_lab SEM impersonar", "RESIDUAL", async () => {
    const l = await conexaoOuNegado("mvp_certidoes_lab");
    try {
      await q(l, "SELECT COUNT(*) AS n FROM app.users");
    } finally {
      await l.close();
    }
  });
}

async function elevado(): Promise<void> {
  const m = await conexaoOuNegado("master");
  const id = await identidade(m);
  if (!id.sysadmin) throw new Error("Este modo exige processo ELEVADO (migrador).");
  const bancos = (
    await m.request().query<{ name: string; dono: string; ro: number; tw: number }>(
      `SELECT name, SUSER_SNAME(owner_sid) AS dono, CAST(is_read_only AS int) AS ro, CAST(is_trustworthy_on AS int) AS tw
       FROM sys.databases WHERE name LIKE N'mvp%' ORDER BY name`
    )
  ).recordset;
  for (const b of bancos) {
    await provar("config", `${b.name}: dono sa, TRUSTWORTHY off`, "PERMITIDO", async () => {
      if (b.dono !== "sa" || Number(b.tw) !== 0) throw new Error(`dono=${b.dono} trustworthy=${b.tw}`);
      return `read_only=${b.ro}`;
    });
  }
  await provar("config", "snapshot-base READ_ONLY", "PERMITIDO", async () => {
    if (Number(bancos.find((b) => b.name === SNAPSHOT)?.ro) !== 1) throw new Error("nao esta READ_ONLY");
  });
  await provar("config", "modo de autenticacao da instancia (so Windows) inalterado", "PERMITIDO", async () => {
    const [r] = (await m.request().query<{ w: number }>("SELECT CAST(SERVERPROPERTY('IsIntegratedSecurityOnly') AS int) AS w")).recordset;
    if (Number(r.w) !== 1) throw new Error("modo misto");
  });
  await m.close();

  // EXECUTE AS USER a partir do migrador: prova por identidade, sem depender do processo.
  const p = await conexaoOuNegado(PILOTO);
  await provar("execute-as", "piloto_runtime: CREATE TABLE", "NEGADO", () => tentarEscrita(p, "EXECUTE AS USER = N'piloto_runtime'; CREATE TABLE dq.prova_ddl (a int); REVERT"));
  await provar("execute-as", "piloto_runtime: INSERT na copia do snapshot", "NEGADO", () =>
    tentarEscrita(p, "EXECUTE AS USER = N'piloto_runtime'; UPDATE dq.saneamento_runs SET notes = notes WHERE 1 = 0; REVERT")
  );
  await provar("execute-as", "piloto_runtime: acesso cruzado ao snapshot-base", "NEGADO", () =>
    q(p, `EXECUTE AS USER = N'piloto_runtime'; SELECT COUNT(*) AS n FROM [${SNAPSHOT}].dq.saneamento_runs; REVERT`)
  );
  await p.request().batch("WHILE USER_NAME() <> N'dbo' REVERT;").catch(() => undefined);
  await p.close();
  const s = await conexaoOuNegado(SNAPSHOT);
  await provar("execute-as", "piloto_leitor_snapshot: SELECT evidencias", "PERMITIDO", () => q(s, "EXECUTE AS USER = N'piloto_leitor_snapshot'; SELECT COUNT(*) AS n FROM dq.saneamento_evidencias; REVERT"));
  await provar("execute-as", "piloto_leitor_snapshot: SELECT app.users", "NEGADO", () => q(s, "EXECUTE AS USER = N'piloto_leitor_snapshot'; SELECT COUNT(*) AS n FROM app.users; REVERT"));
  await s.request().batch("WHILE USER_NAME() <> N'dbo' REVERT;").catch(() => undefined);
  await s.close();
}

async function main(): Promise<void> {
  if (MODO === "elevado") await elevado();
  else await rebaixado();
  const falhas = provas.filter((p) => !p.ok);
  const residuais = provas.filter((p) => p.esperado === "RESIDUAL");
  console.log(`RESULTADO modo=${MODO} provas=${provas.length} ok=${provas.length - falhas.length} falhas=${falhas.length} residuais=${residuais.length}`);
  if (SAIDA) {
    fs.mkdirSync(path.dirname(SAIDA), { recursive: true });
    fs.writeFileSync(SAIDA, JSON.stringify({ geradoEm: new Date().toISOString(), modo: MODO, provas }, null, 2));
  }
  if (falhas.length > 0) process.exitCode = 2;
}

main().catch((e: unknown) => {
  console.error(`ERRO: ${resumoErro(e)}`);
  process.exitCode = 1;
});
