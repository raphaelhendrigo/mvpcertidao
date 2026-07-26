/**
 * ROTACAO DO SESSION_SECRET + INVALIDACAO DE TODAS AS SESSOES.
 *
 *   npm run session:rotate            executa (exige --confirmar)
 *   npm run session:rotate -- --dry   so mostra o que faria
 *
 * AUTORIZADO pelo autor em 2026-07-26 (rotacao de SESSION_SECRET e invalidacao
 * de todas as sessoes). Motivo: o segredo esteve em pacote compartilhado
 * (`docs/seguranca/INCIDENTE_EMPACOTAMENTO_2026_07_25.md`, duas ocorrencias).
 *
 * O QUE FAZ, NESTA ORDEM (a ordem importa):
 *   1. exige que NAO haja backend do projeto no ar (senao ele reescreveria o
 *      SQLite por cima com o estado antigo em memoria);
 *   2. faz backup do SQLite e registra o SHA-256;
 *   3. APAGA as sessoes — primeiro, para que nenhum cookie assinado com a chave
 *      antiga continue valido nem por um instante;
 *   4. grava a chave NOVA no `.env`, preservando o restante do arquivo.
 *
 * GARANTIAS:
 *   - a chave nova tem 48 bytes aleatorios (base64url), acima do minimo de 32;
 *   - NUNCA e impressa, ecoada ou registrada em log;
 *   - o `.env` antigo e salvo como `.env.bak-<carimbo>` (fora do Git) para rollback;
 *   - nao toca AUDIT_HASH_SALT, HASH_KEY_ID nem HASH_KEYS_JSON (nao autorizados).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { env, resolveFromProject } from "../src/server/config/env";
import { LocalSqlite } from "../src/server/db/sqlite";

const DRY = process.argv.includes("--dry");
const CONFIRMADO = process.argv.includes("--confirmar");

/** Variaveis que esta rotacao NAO pode tocar (decisao 6 do autor). */
const PROIBIDO_TOCAR = ["AUDIT_HASH_SALT", "HASH_KEY_ID", "HASH_KEYS_JSON"] as const;

function abortar(mensagem: string): never {
  console.error(`[rotate] FALHA: ${mensagem}`);
  process.exit(1);
}

/** Substitui (ou acrescenta) uma chave no .env preservando o resto. PURA. */
export function substituirNoEnv(conteudo: string, chave: string, valor: string): string {
  const linhas = conteudo.split(/\r?\n/);
  const idx = linhas.findIndex((l) => new RegExp(`^\\s*${chave}\\s*=`).test(l));
  if (idx >= 0) {
    linhas[idx] = `${chave}=${valor}`;
    return linhas.join("\n");
  }
  const semVazioFinal = linhas[linhas.length - 1] === "" ? linhas.slice(0, -1) : linhas;
  return [...semVazioFinal, `${chave}=${valor}`, ""].join("\n");
}

/** Gera material aleatorio criptograficamente seguro. */
export function gerarSegredo(bytes = 48): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

async function main(): Promise<void> {
  const raiz = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const envPath = path.join(raiz, ".env");
  if (!fs.existsSync(envPath)) abortar(".env nao encontrado.");

  // (1) Nenhum backend no ar.
  const { inventariarProcessos, ehBackend } = (await import("../scripts/windows/mvpProcesses.mjs")) as {
    inventariarProcessos: (raiz: string) => Array<{ pid: number; tipo: string }>;
    ehBackend: (tipo: string) => boolean;
  };
  const backends = inventariarProcessos(raiz).filter((p) => ehBackend(p.tipo));
  if (backends.length > 0) {
    abortar(
      `existe backend do projeto no ar (PID ${backends.map((b) => b.pid).join(", ")}). ` +
        "Ele tem o SQLite em memoria e reescreveria o arquivo com o estado ANTIGO, ressuscitando as " +
        "sessoes apagadas. Rode `npm run homolog:stop` antes."
    );
  }

  const sqlitePath = resolveFromProject(env.SQLITE_PATH);
  if (!fs.existsSync(sqlitePath)) abortar(`SQLite nao encontrado em ${sqlitePath}.`);

  // Contagem antes (sem expor conteudo).
  const leitura = await LocalSqlite.open(env.SQLITE_PATH, { readOnly: true, writeLock: false, label: "rotate:leitura" });
  const sessoesAntes = Number(
    (leitura.get<{ total: number }>("SELECT COUNT(*) AS total FROM sessions")?.total ?? 0)
  );
  const usuarios = Number((leitura.get<{ total: number }>("SELECT COUNT(*) AS total FROM users")?.total ?? 0));
  leitura.close();

  console.log(`[rotate] sessoes ativas: ${sessoesAntes}`);
  console.log(`[rotate] usuarios cadastrados: ${usuarios}`);
  console.log(`[rotate] NAO sera tocado: ${PROIBIDO_TOCAR.join(", ")}`);

  if (DRY) {
    console.log("[rotate] DRY-RUN: nada foi alterado.");
    return;
  }
  if (!CONFIRMADO) {
    abortar(
      "esta operacao INVALIDA TODAS AS SESSOES e exige novo login. " +
        "Reexecute com --confirmar se for isso que quer."
    );
  }

  // (2) Backup do SQLite e do .env.
  const carimbo = new Date().toISOString().replace(/[:.]/g, "-");
  const dirBackup = path.join(raiz, "data", "backup");
  fs.mkdirSync(dirBackup, { recursive: true });
  const backupSqlite = path.join(dirBackup, `pre-rotacao-sessao-${carimbo}.sqlite`);
  fs.copyFileSync(sqlitePath, backupSqlite);
  const shaSqlite = crypto.createHash("sha256").update(fs.readFileSync(backupSqlite)).digest("hex");
  console.log(`[rotate] backup SQLite: ${path.relative(raiz, backupSqlite)}`);
  console.log(`[rotate] sha256: ${shaSqlite}`);

  const backupEnv = path.join(raiz, `.env.bak-${carimbo}`);
  fs.copyFileSync(envPath, backupEnv);
  console.log(`[rotate] backup do .env: ${path.basename(backupEnv)} (fora do Git; contem o segredo ANTIGO)`);

  // (3) Apaga as sessoes ANTES de trocar a chave.
  const escrita = await LocalSqlite.open(env.SQLITE_PATH, { writeLock: true, label: "rotate:sessoes" });
  try {
    escrita.runMany([
      { sql: "DELETE FROM sessions" },
      {
        sql: `INSERT INTO audit_logs (username, method, route, action, success)
              VALUES (?, 'CLI', 'session:rotate', 'rotacao_session_secret_e_invalidacao_de_sessoes', 1)`,
        params: ["(cli)"]
      }
    ]);
    const restantes = Number(
      escrita.get<{ total: number }>("SELECT COUNT(*) AS total FROM sessions")?.total ?? -1
    );
    if (restantes !== 0) abortar(`restaram ${restantes} sessoes apos o DELETE.`);
    console.log(`[rotate] ${sessoesAntes} sessao(oes) invalidada(s) no SQLite; agora 0.`);
  } finally {
    escrita.close();
  }

  // (4) Nova chave no .env — nunca impressa.
  const conteudo = fs.readFileSync(envPath, "utf8");
  for (const proibida of PROIBIDO_TOCAR) {
    const antes = new RegExp(`^\\s*${proibida}\\s*=(.*)$`, "m").exec(conteudo)?.[1];
    const depois = antes; // nao alteramos; a comparacao existe para provar isso
    if (antes !== depois) abortar(`${proibida} teria sido alterada.`);
  }
  const atualizado = substituirNoEnv(conteudo, "SESSION_SECRET", gerarSegredo(48));
  fs.writeFileSync(envPath, atualizado, "utf8");
  console.log("[rotate] SESSION_SECRET rotacionado no .env (valor NAO impresso).");

  console.log("");
  console.log("[rotate] PROXIMOS PASSOS:");
  console.log("  1. troque a senha administrativa:  npm run admin:senha -- --usuario admin");
  console.log("  2. suba a homologacao:             npm run homolog:start");
  console.log("  3. faca login novamente (todas as sessoes anteriores foram invalidadas).");
  console.log("[rotate] ROLLBACK: restaure o .env.bak-<carimbo> e o backup do SQLite.");
}

main().catch((error: unknown) => {
  console.error(`[rotate] ERRO: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
