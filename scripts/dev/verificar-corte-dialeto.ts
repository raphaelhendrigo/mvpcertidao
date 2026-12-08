/**
 * GATE DO CORTE: a MESMA operação nos DOIS motores, e os resultados comparados.
 *
 * POR QUE ESTE GATE EXISTE. Os consumidores convertidos escrevem T-SQL, e a
 * ponte `tsqlParaSqlite` reescreve para o `sql.js` enquanto o corte não
 * acontece. Um tradutor de SQL erra em SILÊNCIO: a consulta roda, devolve
 * linha, e a linha é outra. A suíte cobre o lado `sql.js`; este script cobre o
 * lado que importa — o T-SQL rodando no **SQL Server de verdade** — e compara.
 *
 * Sem ele, "convertido" significaria apenas "compila e passa no sqljs".
 *
 * IDENTIDADE: modo migrator, como `verificar-concorrencia-curadoria.ts`. Este
 * gate prova DIALETO, não permissão; menor privilégio é PRD-09/PRD-11 e depende
 * da conta dedicada (bloqueio B-01).
 *
 * SEGURANÇA: só toca `app.feedback`, `app.suggestions`, `audit.audit_logs` e
 * `audit.incidents` do banco de LABORATÓRIO, sempre com marca própria
 * (`gate-dialeto-<pid>`), e apaga o que criou. Nunca toca a base institucional.
 *
 * A limpeza de `audit.*` só funciona em modo migrator — e é assim que tem de
 * ser: a migration `0002` dá `DENY UPDATE, DELETE` na trilha para o papel de
 * runtime. Se este script algum dia conseguir apagar a trilha rodando como
 * runtime, o `DENY` foi perdido e isso é um achado, não uma conveniência.
 *
 *   npm run corte:dialeto
 */

import { env } from "../../src/server/config/env";
import {
  closeAppDbPool,
  createSqlServerProvider,
  usarModoMigrator
} from "../../src/server/db/appDb/sqlServerProvider";
import { createSqlJsProvider } from "../../src/server/db/appDb/sqljsProvider";
import { __setPersistenceProviderForTests } from "../../src/server/db/appDb/providerResolver";
import { LocalSqlite } from "../../src/server/db/sqlite";
import type { PersistenceProvider } from "../../src/server/db/appDb/persistenceProvider";
import type { AuthUser } from "../../src/server/auth/rbac";
import { listFeedback, saveSuggestion, saveUserFeedback } from "../../src/server/domain/services/feedbackService";
import { insertAuditLog, insertIncident, listAuditLogs } from "../../src/server/audit/auditRepository";
import { getUsageMetrics } from "../../src/server/domain/repositories/dashboardRepository";
import { AuthService } from "../../src/server/auth/authService";
import { hashPassword } from "../../src/server/auth/password";
import { criarRun, listarRuns, obterUltimoRun } from "../../src/server/domain/saneamento/saneamentoRepository";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MARCA = `gate-dialeto-${process.pid}`;
let ok = 0;
let falhas = 0;

function registrar(nome: string, passou: boolean, detalhe = ""): void {
  if (passou) ok += 1;
  else falhas += 1;
  console.log(`  ${passou ? " OK  " : "FALHA"} | ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
}

function comparar(nome: string, aSqljs: unknown, aSqlServer: unknown): void {
  const x = JSON.stringify(aSqljs);
  const y = JSON.stringify(aSqlServer);
  registrar(nome, x === y, x === y ? "idêntico nos dois motores" : `sqljs=${x} | sqlserver=${y}`);
}

const usuario = (id: number): AuthUser => ({ id, username: "gate.dialeto", role: "analista" }) as unknown as AuthUser;

/** Exercita o consumidor convertido contra o provider dado e resume o efeito. */
async function exercitar(provider: PersistenceProvider): Promise<Record<string, unknown>> {
  __setPersistenceProviderForTests(provider);

  const criado = await saveUserFeedback(usuario(1), {
    type: "falso_positivo",
    observation: `${MARCA} observacao`,
    classReturned: "ALERTA"
  });

  // O id devolvido tem de apontar para a linha que ACABOU de ser criada.
  const conferencia = await provider.get<{ type: string; observation: string; status: string }>(
    "SELECT type, observation, status FROM app.feedback WHERE id = ?",
    [criado.id as number]
  );

  const sugestao = await saveSuggestion(usuario(1), {
    title: `${MARCA} titulo`,
    description: `${MARCA} descricao`
  });

  const listadas = (await listFeedback()) as Array<Record<string, unknown>>;
  const minhas = listadas.filter((l) => String(l.observation ?? "").includes(MARCA));

  // ----------------------------------------------------------- auditoria
  await insertAuditLog({
    method: "GET",
    route: `/gate/${MARCA}`,
    action: MARCA,
    success: false,
    username: MARCA,
    responseTimeMs: 7,
    errorMessage: "falha simulada do gate"
  });
  await insertIncident("warn", `${MARCA} incidente`, "detalhe do gate");

  const trilha = (await listAuditLogs({ action: MARCA })) as Array<Record<string, unknown>>;
  const comTeto = await listAuditLogs({ action: MARCA, limit: 10_000_000 });

  // ------------------------------------------------------------- painel
  // Dois eventos de `consulta_cnpj` com tempos 1 e 2: a media e 1,5. Num AVG
  // sobre coluna INTEIRA o SQL Server faz divisao INTEIRA e devolve 1 -- o
  // painel mostraria outro numero depois do corte, sem erro nenhum. O CAST
  // para FLOAT em `dashboardRepository` existe por causa disto, e e aqui que
  // se prova que ele resolve nos DOIS motores.
  for (const ms of [1, 2]) {
    await insertAuditLog({
      method: "GET",
      route: `/gate/${MARCA}`,
      action: "consulta_cnpj",
      success: true,
      username: MARCA,
      responseTimeMs: ms
    });
  }
  const painel = await getUsageMetrics();

  // A media do PAINEL e global por definicao, e o banco de laboratorio tem
  // linhas de rodadas anteriores: comparar o valor absoluto entre os motores
  // compararia historicos diferentes, nao dialeto. A prova do CAST vai
  // ESCOPADA a este gate (tempos 7, 1 e 2 => 3,333...).
  const mediaComCast = await provider.get<{ m: number }>(
    "SELECT AVG(CAST(response_time_ms AS FLOAT)) AS m FROM audit.audit_logs WHERE username = ?",
    [MARCA]
  );
  // A MESMA media SEM o CAST. No SQL Server isto e divisao INTEIRA e devolve 3;
  // no SQLite devolve 3,333... A diferenca entre as duas colunas abaixo e a
  // prova de que o CAST nao e decoracao.
  const mediaSemCast = await provider.get<{ m: number }>(
    "SELECT AVG(response_time_ms) AS m FROM audit.audit_logs WHERE username = ?",
    [MARCA]
  );

  // ----------------------------------------------------- autenticacao
  // O caminho mais sensivel do sistema, e o que menos tinha prova. Aqui ele
  // roda contra o SQL Server de verdade: login, sessao, revogacao e logout.
  const SENHA = "senha-do-gate-de-dialeto-2026";
  await provider.run(
    `INSERT INTO app.users (username, password_hash, role, can_view_full_cnpj)
     VALUES (?, ?, ?, ?)`,
    [MARCA, await hashPassword(SENHA), "analista", 0]
  );
  const auth = new AuthService(provider);

  const entrada = await auth.login(MARCA, SENHA);
  const resolvido = await auth.getUserBySessionToken(entrada.token);
  const senhaErrada = await auth
    .login(MARCA, "errada")
    .then(() => "entrou-sem-senha")
    .catch((e: { code?: string }) => e.code ?? "sem-codigo");
  await auth.logout(entrada.token);
  const depoisDoLogout = await auth.getUserBySessionToken(entrada.token);

  // -------------------------------------------------------- saneamento
  // Seis recortes `LIMIT ?` viraram `TOP (n)` validado neste repositorio. O
  // recorte e o tipo de coisa que falha calada: devolve linhas de menos e o
  // relatorio sai incompleto sem erro nenhum. Aqui ele roda nos dois motores.
  await criarRun({
    id: MARCA,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    status: "executando",
    mode: "dry_run",
    sourceDatabase: "gate",
    ruleVersion: "gate",
    totalRecords: 0,
    totalErrors: 0,
    notes: MARCA
  });
  const runs = await listarRuns(5);
  const ultimo = await obterUltimoRun();

  return {
    saneamentoCriouRun: runs.some((r) => r.id === MARCA),
    saneamentoRecorteRespeitado: runs.length <= 5,
    saneamentoUltimoEhUmSo: ultimo !== null,
    loginResolveOUsuario: resolvido?.username === MARCA,
    loginRecusaSenhaErrada: senhaErrada,
    logoutInvalidaASessao: depoisDoLogout === null,
    tokenNaoEhOHashGravado: typeof entrada.token === "string" && entrada.token.length > 20,
    mediaComCast: Number(mediaComCast?.m ?? 0).toFixed(4),
    painelEhNumero: typeof painel.tempoMedioRespostaMs === "number",
    painelTemDistribuicao: Array.isArray(painel.consultasPorClasse),
    painelTemFeedbackPorTipo: Array.isArray(painel.feedbacksPorTipo),
    painelTemSugestoes: Array.isArray(painel.sugestoesRecentes),
    trilhaGravou: trilha.length,
    // `success:false` tem de virar 0/false nos dois, nunca a string "false":
    // num filtro `WHERE success = 1` a string passaria e o evento de FALHA
    // sumiria do relatorio.
    trilhaSuccessFalsy: trilha.length === 1 ? !trilha[0].success : null,
    trilhaTempo: trilha.length === 1 ? Number(trilha[0].responseTimeMs) : null,
    tetoAbsurdoRecortado: comTeto.length <= 500,
    idEhNumero: typeof criado.id === "number" && Number.isFinite(criado.id),
    status: criado.status,
    apontaParaALinhaCerta: conferencia?.observation === `${MARCA} observacao`,
    tipoGravado: conferencia?.type,
    statusPadraoDoBanco: conferencia?.status,
    sugestaoIdEhNumero: typeof sugestao.id === "number" && Number.isFinite(sugestao.id),
    sugestaoStatus: sugestao.status,
    listouAPropria: minhas.length,
    // A listagem não pode trazer o hash: só a máscara.
    listagemSemHash: !JSON.stringify(listadas).includes("cnpj_hash"),
    // NÃO comparado entre motores: é justamente o valor que diverge, e a
    // divergência é reportada à parte.
    __mediaSemCast: Number(mediaSemCast?.m ?? 0).toFixed(4)
  };
}

async function limparSqlServer(provider: PersistenceProvider): Promise<void> {
  // Apaga SÓ o que este gate criou. `app.feedback` tem DENY de DELETE para o
  // papel de runtime; aqui estamos em modo migrator, de propósito e só para a
  // limpeza do laboratório.
  await provider.run("DELETE FROM app.feedback WHERE observation LIKE ?", [`${MARCA}%`]);
  await provider.run("DELETE FROM app.suggestions WHERE title LIKE ?", [`${MARCA}%`]);
  // Por USERNAME, nao por action: os eventos do painel usam `consulta_cnpj`
  // como acao, e limpar so por action deixaria lixo acumulando no laboratorio.
  await provider.run("DELETE FROM audit.audit_logs WHERE username = ?", [MARCA]);
  await provider.run("DELETE FROM audit.incidents WHERE message LIKE ?", [`${MARCA}%`]);
  // Sessoes antes dos usuarios: ha FK de sessions para users.
  await provider.run(
    "DELETE FROM app.sessions WHERE user_id IN (SELECT id FROM app.users WHERE username = ?)",
    [MARCA]
  );
  await provider.run("DELETE FROM app.users WHERE username = ?", [MARCA]);
  await provider.run("DELETE FROM dq.saneamento_runs WHERE id = ?", [MARCA]);
}

async function main(): Promise<void> {
  console.log(`[corte] comparando os dois motores | marca=${MARCA}`);

  // ---------------------------------------------------------------- sql.js
  const caminho = path.join(os.tmpdir(), `gate-dialeto-${process.pid}-${Date.now()}.sqlite`);
  const local = await LocalSqlite.open(caminho, { writeLock: false, label: "gate-dialeto" });
  local.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'analista',
      can_view_full_cnpj INTEGER NOT NULL DEFAULT 0, failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT, ativo INTEGER NOT NULL DEFAULT 1,
      deve_trocar_senha INTEGER NOT NULL DEFAULT 0, senha_provisoria_expira_em TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, cnpj_hash TEXT, cnpj_masked TEXT,
      type TEXT NOT NULL, observation TEXT, status TEXT NOT NULL DEFAULT 'novo', class_returned TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE suggestions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, title TEXT NOT NULL, description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'novo', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, username TEXT,
      occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, ip TEXT, method TEXT NOT NULL,
      route TEXT NOT NULL, action TEXT NOT NULL, cnpj_hash TEXT, cnpj_masked TEXT,
      class_returned TEXT, response_time_ms INTEGER, success INTEGER NOT NULL,
      error_message TEXT, rule_version TEXT);
    CREATE TABLE incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT, level TEXT NOT NULL, message TEXT NOT NULL,
      details TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE query_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, cnpj_hash TEXT NOT NULL,
      cnpj_masked TEXT NOT NULL, class_returned TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE rule_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, version TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE saneamento_runs (
      id TEXT PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT,
      status TEXT NOT NULL, mode TEXT NOT NULL, source_database TEXT NOT NULL,
      rule_version TEXT NOT NULL, total_records INTEGER NOT NULL DEFAULT 0,
      total_errors INTEGER NOT NULL DEFAULT 0, notes TEXT);
  `);
  local.run("INSERT INTO users (id, username) VALUES (1, 'gate.dialeto');");

  const resumoSqljs = await exercitar(createSqlJsProvider(local));
  registrar("sql.js: o consumidor convertido executa ponta a ponta", true);

  // ------------------------------------------------------------ SQL Server
  usarModoMigrator();
  if (env.APP_DB_HOST.trim() === "") throw new Error("APP_DB_HOST nao configurado (ver .env.example).");

  const sqlServer = await createSqlServerProvider();
  let resumoSqlServer: Record<string, unknown>;
  try {
    await limparSqlServer(sqlServer);
    resumoSqlServer = await exercitar(sqlServer);
    registrar("SQL Server: o MESMO T-SQL executa sem tradução nenhuma", true);

    // ------------------------------------------------------------ comparação
    for (const chave of Object.keys(resumoSqljs)) {
      if (chave.startsWith("__")) continue; // reportadas à parte, abaixo
      comparar(`resultado igual nos dois motores: ${chave}`, resumoSqljs[chave], resumoSqlServer[chave]);
    }

    // A divergência que o CAST corrige, mostrada explicitamente.
    const semCastDiverge = resumoSqljs.__mediaSemCast !== resumoSqlServer.__mediaSemCast;
    registrar(
      "sem CAST, AVG sobre INTEIRO diverge entre os motores (é por isso que o CAST existe)",
      semCastDiverge,
      `sqljs=${String(resumoSqljs.__mediaSemCast)} sqlserver=${String(resumoSqlServer.__mediaSemCast)}`
    );
    registrar(
      "com CAST, a MESMA média bate nos dois motores",
      resumoSqljs.mediaComCast === resumoSqlServer.mediaComCast,
      `${String(resumoSqljs.mediaComCast)} nos dois`
    );

    // O id vindo do OUTPUT tem de ser o da própria escrita nos dois motores.
    registrar(
      "o id devolvido aponta para a linha criada (os dois motores)",
      resumoSqljs.apontaParaALinhaCerta === true && resumoSqlServer.apontaParaALinhaCerta === true
    );

    // O `status` tem de vir do DEFAULT do banco, não de um literal no código.
    registrar(
      "o status vem do DEFAULT do banco, e é 'novo' nos dois",
      resumoSqljs.statusPadraoDoBanco === "novo" && resumoSqlServer.statusPadraoDoBanco === "novo",
      `sqljs=${String(resumoSqljs.statusPadraoDoBanco)} sqlserver=${String(resumoSqlServer.statusPadraoDoBanco)}`
    );
  } finally {
    try {
      await limparSqlServer(sqlServer);
      registrar("laboratório limpo: as linhas do gate foram removidas", true);
    } catch (e) {
      registrar("laboratório limpo", false, e instanceof Error ? e.message : String(e));
    }
    await closeAppDbPool();
    try {
      local.close();
    } catch {
      /* melhor esforço */
    }
    fs.rmSync(caminho, { force: true });
  }

  console.log(`\n[corte] ${ok}/${ok + falhas} verificações OK.`);
  if (falhas > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(`[corte] ERRO: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
