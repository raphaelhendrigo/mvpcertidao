/**
 * Bootstrap dos quatro revisores plenos do piloto (ADR-024).
 *
 *   $env:PILOTO_SENHA_INICIAL_REVISORES='<provisoria>'; powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/provisionar-revisores.ts --confirmo mvp_certidoes_piloto_real_202609" -Saida ../piloto-real/evidencias/provisionar-revisores.txt; Remove-Item Env:PILOTO_SENHA_INICIAL_REVISORES
 *
 * Exige o piloto PARADO: o servidor mantém o SQLite de autenticação em memória e
 * regravaria o arquivo inteiro por cima desta escrita. `--plano` só lista.
 * A senha vem apenas da variável de ambiente; sai do ambiente logo após a leitura
 * e nunca é impressa, registrada ou passada em argumento.
 */
import net from "node:net";
import os from "node:os";
// Modulo puro: nao le ambiente na importacao.
import { lerSenhaInicial, VARIAVEL_SENHA_INICIAL } from "../../src/server/domain/curadoria/bootstrapRevisores";

const BANCO = "mvp_certidoes_piloto_real_202609";
const SQLITE_PILOTO = "C:\\Users\\20386\\certidao\\piloto-real\\runtime\\dados\\piloto-auth.sqlite";
const argumentos = process.argv.slice(2);
const valores = (nome: string) => argumentos.flatMap((a, i) => (a === `--${nome}` && argumentos[i + 1] ? [argumentos[i + 1].trim().toLowerCase()] : []));
const valor = (nome: string) => { const i = argumentos.indexOf(`--${nome}`); return i >= 0 ? argumentos[i + 1] : undefined; };
const plano = argumentos.includes("--plano");

// Ler a senha ANTES de qualquer import que leia o ambiente, e removê-la dele.
let senha: string | null = null;
if (plano) delete process.env[VARIAVEL_SENHA_INICIAL];
else senha = lerSenhaInicial(process.env);

for (const k of ["SQLSERVER_HOST", "SQLSERVER_DATABASE", "SQLSERVER_USER", "SQLSERVER_PASSWORD"]) process.env[k] = "";
Object.assign(process.env, {
  ENABLE_REAL_DB: "false", FONTE_MODO: "snapshot_real", PILOTO_REAL_HABILITADO: "true",
  SQLITE_PATH: SQLITE_PILOTO, APP_SQLITE_WRITE_LOCK: "true",
  APP_DB_DATABASE: BANCO, APP_DB_HOST: "localhost", APP_DB_PORT: "14333", APP_DB_INSTANCE: "MVPCERTIDOES",
  APP_DB_AUTH_MODE: "windows", APP_DB_USER: "", APP_DB_PASSWORD: "",
  APP_DB_OPERATION_MODE: "runtime", APP_DB_EXECUTAR_COMO_USUARIO: "piloto_runtime"
});

function portaAberta(porta: number): Promise<boolean> {
  return new Promise(resolve => {
    const s = net.connect({ host: "127.0.0.1", port: porta });
    s.setTimeout(1500);
    s.once("connect", () => { s.destroy(); resolve(true); });
    s.once("timeout", () => { s.destroy(); resolve(false); });
    s.once("error", () => resolve(false));
  });
}

async function main() {
  if (valor("confirmo") !== BANCO) throw new Error(`Informe --confirmo ${BANCO}.`);
  if (await portaAberta(8099)) throw new Error("BOOTSTRAP_PILOTO_NO_AR: pare o piloto com parar.mjs antes (o servidor regravaria o SQLite).");
  const db = await import("../../src/server/db/appDb/sqlServerProvider");
  const { criarFonteIdentidadeLocal } = await import("../../src/server/db/identidadeLocalRepository");
  const { closeLocalDb } = await import("../../src/server/db/sqlite");
  const { hashPassword } = await import("../../src/server/auth/password");
  const servico = await import("../../src/server/domain/curadoria/provisionamentoService");
  const { registrarEventoProvisionamento } = await import("../../src/server/domain/curadoria/provisionamentoRepository");
  const { bootstrapRevisores, ACAO_BOOTSTRAP } = await import("../../src/server/domain/curadoria/bootstrapRevisores");
  const provider = await db.createSqlServerProvider();
  try {
    const alvo = await provider.get<{ banco: string; instancia: string }>("SELECT DB_NAME() banco,CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)) instancia");
    if (alvo?.banco !== BANCO || alvo.instancia !== "MVPCERTIDOES") throw new Error("BOOTSTRAP_ALVO_INDEVIDO");
    const local = await criarFonteIdentidadeLocal();
    const operador = `operador-cli:${os.userInfo().username}`;
    const ator = { origemUserId: 0, username: operador, papelLegado: "admin" as const };
    const situacoes = await bootstrapRevisores({
      local, hash: hashPassword,
      jaBootstrapado: async id => Boolean(await provider.get(
        "SELECT TOP (1) 1 x FROM audit.provisionamento_eventos WHERE acao=? AND resultado=N'CONCLUIDO' AND alvo_origem_user_id=?", [ACAO_BOOTSTRAP, id])),
      provisionar: async usuario => {
        const r = await servico.provisionarUsuario(local, provider, ator, {
          username: usuario.username, papelLegado: "analista", perfisCuradoria: ["curador_pleno"], podeVerCnpjIntegral: true,
          vincularUsuarioExistente: true, idempotencyKey: `bootstrap-adr024-${usuario.username}-${usuario.id}`, correlacao: "ADR-024"
        });
        if (servico.ehFalhaProvisionamento(r)) throw new Error(`BOOTSTRAP_PROVISIONAMENTO_${r.codigo}: ${usuario.username}`);
        return { estadoProjecao: r.estadoProjecao, principalUserId: r.principalUserId };
      },
      registrarEvento: async e => registrarEventoProvisionamento(provider, { alvoUserId: e.principalUserId, alvoOrigemUserId: e.origemUserId,
        alvoUsername: e.username, atorUserId: null, atorUsername: operador, acao: e.acao, perfil: "curador_pleno", resultado: "CONCLUIDO",
        motivo: e.motivo, correlacao: "ADR-024" })
    }, senha, {
      plano, vincularExistente: valores("vincular-existente"), redefinirSenha: valores("redefinir-senha-provisoria"), operador,
      justificativa: valor("justificativa") ?? "Decisao do responsavel em 06/10/2026 (ADR-024): quatro revisores com plenos poderes sobre a consolidacao derivada"
    });
    senha = null;
    console.log(JSON.stringify({ banco: BANCO, plano, revisores: situacoes }, null, 2));
  } finally {
    await closeLocalDb(); await provider.close(); await db.closeAppDbPool();
  }
}
main().catch(e => {
  const situacoes = (e as { situacoes?: unknown }).situacoes;
  if (situacoes) console.log(JSON.stringify({ banco: BANCO, recusado: true, revisores: situacoes }, null, 2));
  console.error(e instanceof Error ? e.message : "BOOTSTRAP_FALHOU"); process.exitCode = 1;
});
