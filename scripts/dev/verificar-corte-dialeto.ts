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

  return {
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
    listagemSemHash: !JSON.stringify(listadas).includes("cnpj_hash")
  };
}

async function limparSqlServer(provider: PersistenceProvider): Promise<void> {
  // Apaga SÓ o que este gate criou. `app.feedback` tem DENY de DELETE para o
  // papel de runtime; aqui estamos em modo migrator, de propósito e só para a
  // limpeza do laboratório.
  await provider.run("DELETE FROM app.feedback WHERE observation LIKE ?", [`${MARCA}%`]);
  await provider.run("DELETE FROM app.suggestions WHERE title LIKE ?", [`${MARCA}%`]);
  await provider.run("DELETE FROM audit.audit_logs WHERE action = ?", [MARCA]);
  await provider.run("DELETE FROM audit.incidents WHERE message LIKE ?", [`${MARCA}%`]);
}

async function main(): Promise<void> {
  console.log(`[corte] comparando os dois motores | marca=${MARCA}`);

  // ---------------------------------------------------------------- sql.js
  const caminho = path.join(os.tmpdir(), `gate-dialeto-${process.pid}-${Date.now()}.sqlite`);
  const local = await LocalSqlite.open(caminho, { writeLock: false, label: "gate-dialeto" });
  local.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE);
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
      comparar(`resultado igual nos dois motores: ${chave}`, resumoSqljs[chave], resumoSqlServer[chave]);
    }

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
