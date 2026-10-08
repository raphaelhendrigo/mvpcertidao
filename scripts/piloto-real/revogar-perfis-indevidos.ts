/**
 * Revoga `robo` e `admin_tecnico` de raphael, ramon e marcelo (provisionamento
 * inicial de 06/10/2026), mantendo `curador_pleno`. Ato de OPERADOR auditado:
 * usa o `revogarCompetencia` existente, que grava `PERFIL_REVOGADO` em
 * `audit.provisionamento_eventos` com o motivo, e é idempotente por chave.
 *
 *   powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/revogar-perfis-indevidos.ts --plano" -Saida ../piloto-real/evidencias/revogar-perfis-plano.txt
 *   powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/revogar-perfis-indevidos.ts --confirmo mvp_certidoes_piloto_real_202609" -Saida ../piloto-real/evidencias/revogar-perfis.txt
 *
 * Exige o piloto PARADO, como o bootstrap: o servidor mantém o SQLite de
 * autenticação aberto com lock de escrita. Nenhuma outra conta é tocada.
 */
import net from "node:net";
import os from "node:os";
import { chaveRevogacaoIndevida, CONTAS_ALVO, MOTIVO_REVOGACAO_INDEVIDA, planejarRevogacaoIndevida } from "../../src/server/domain/curadoria/revogacaoIndevida";

const BANCO = "mvp_certidoes_piloto_real_202609";
const SQLITE_PILOTO = "C:\\Users\\20386\\certidao\\piloto-real\\runtime\\dados\\piloto-auth.sqlite";
const argumentos = process.argv.slice(2);
const valor = (nome: string) => { const i = argumentos.indexOf(`--${nome}`); return i >= 0 ? argumentos[i + 1] : undefined; };
const plano = argumentos.includes("--plano");

for (const k of ["SQLSERVER_HOST", "SQLSERVER_DATABASE", "SQLSERVER_USER", "SQLSERVER_PASSWORD"]) process.env[k] = "";
Object.assign(process.env, {
  ENABLE_REAL_DB: "false", FONTE_MODO: "snapshot_real", PILOTO_REAL_HABILITADO: "true",
  SQLITE_PATH: SQLITE_PILOTO, APP_SQLITE_WRITE_LOCK: "true",
  APP_DB_DATABASE: BANCO, APP_DB_HOST: "localhost", APP_DB_PORT: "14333", APP_DB_INSTANCE: "MVPCERTIDOES",
  APP_DB_AUTH_MODE: "windows", APP_DB_USER: "", APP_DB_PASSWORD: "",
  // Mesmos valores do piloto.env: o certificado da instancia local e autoassinado. Sem isto o
  // CLI dependia do .env do diretorio atual (so o checkout principal tem).
  APP_DB_ENCRYPT: "true", APP_DB_TRUST_SERVER_CERTIFICATE: "true",
  APP_DB_OPERATION_MODE: "runtime", APP_DB_EXECUTAR_COMO_USUARIO: "piloto_runtime"
});

function portaAberta(porta: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port: porta });
    s.setTimeout(1500);
    s.once("connect", () => { s.destroy(); resolve(true); });
    s.once("timeout", () => { s.destroy(); resolve(false); });
    s.once("error", () => resolve(false));
  });
}

async function main() {
  if (!plano && valor("confirmo") !== BANCO) throw new Error(`Informe --plano ou --confirmo ${BANCO}.`);
  if (await portaAberta(8099)) throw new Error("REVOGACAO_PILOTO_NO_AR: pare o piloto com parar.mjs antes (o servidor mantem o SQLite de autenticacao).");
  const db = await import("../../src/server/db/appDb/sqlServerProvider");
  const { criarFonteIdentidadeLocal } = await import("../../src/server/db/identidadeLocalRepository");
  const { closeLocalDb } = await import("../../src/server/db/sqlite");
  const servico = await import("../../src/server/domain/curadoria/provisionamentoService");
  const { listarPerfisDetalhados, obterPrincipalPorOrigem } = await import("../../src/server/domain/curadoria/provisionamentoRepository");
  const provider = await db.createSqlServerProvider();
  try {
    const alvo = await provider.get<{ banco: string; instancia: string }>("SELECT DB_NAME() banco,CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)) instancia");
    if (alvo?.banco !== BANCO || alvo.instancia !== "MVPCERTIDOES") throw new Error("REVOGACAO_ALVO_INDEVIDO");
    const local = await criarFonteIdentidadeLocal();
    const situacao = [];
    for (const username of CONTAS_ALVO) {
      const u = await local.buscarUsuarioPorUsername(username);
      const principal = u ? await obterPrincipalPorOrigem(provider, u.id) : null;
      const perfis = principal ? await listarPerfisDetalhados(provider, principal.userId) : [];
      situacao.push({ username, origemUserId: u?.id ?? null, perfisAtivos: perfis.filter((p) => !p.revogadoEm).map((p) => p.perfil) });
    }
    const p = planejarRevogacaoIndevida(situacao);
    const antes = situacao.map((s) => ({ username: s.username, perfisAtivos: [...s.perfisAtivos].sort() }));
    if (plano) {
      console.log(JSON.stringify({ banco: BANCO, plano: true, antes, revogar: p.itens.map((i) => ({ username: i.username, perfis: i.revogar })), ausentes: p.ausentes }, null, 2));
      return;
    }
    const operador = `operador-cli:${os.userInfo().username}`;
    const ator = { origemUserId: 0, username: operador, papelLegado: "admin" as const };
    const resultados = [];
    for (const i of p.itens) {
      const r = await servico.revogarCompetencia(local, provider, ator, {
        origemUserId: i.origemUserId, perfis: i.revogar, motivo: MOTIVO_REVOGACAO_INDEVIDA, desabilitarAcesso: false,
        idempotencyKey: chaveRevogacaoIndevida(i), correlacao: "ADR-024-revogacao-indevidos"
      });
      if (servico.ehFalhaProvisionamento(r)) throw new Error(`REVOGACAO_FALHOU ${i.username}: ${r.codigo}`);
      resultados.push({ username: i.username, revogados: r.revogados, jaRevogados: r.jaRevogados, repetida: r.repetida });
    }
    const depois = [];
    for (const s of situacao) {
      const principal = s.origemUserId ? await obterPrincipalPorOrigem(provider, s.origemUserId) : null;
      const perfis = principal ? await listarPerfisDetalhados(provider, principal.userId) : [];
      depois.push({ username: s.username, perfisAtivos: perfis.filter((x) => !x.revogadoEm).map((x) => x.perfil).sort() });
    }
    if (depois.some((d) => d.perfisAtivos.some((x) => x === "robo" || x === "admin_tecnico") || !d.perfisAtivos.includes("curador_pleno"))) {
      throw new Error("REVOGACAO_POS_CONDICAO_FALHOU");
    }
    console.log(JSON.stringify({ banco: BANCO, operador, motivo: MOTIVO_REVOGACAO_INDEVIDA, antes, resultados, depois, ausentes: p.ausentes }, null, 2));
  } finally {
    await closeLocalDb(); await provider.close(); await db.closeAppDbPool();
  }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : "REVOGACAO_FALHOU"); process.exitCode = 1; });
