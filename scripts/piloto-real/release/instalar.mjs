/**
 * INSTALA uma release IMUTÁVEL do piloto a partir do SHA REMOTO.
 *
 *   node scripts/piloto-real/release/instalar.mjs [--sha <sha completo>]
 *
 * Passos (idempotente: release já instalada e íntegra = nada a fazer):
 *   1. `git fetch`; o SHA pedido (padrão: origin/<branch>) tem de estar NO
 *      REMOTO — release de commit que só existe localmente é recusada;
 *   2. clone limpo em <RAIZ>\releases\<sha12> e checkout destacado do SHA;
 *      árvore conferida limpa;
 *   3. `npm ci` (lockfile, sem audit/fund) e build PRÓPRIO: `dist/` DENTRO da
 *      release — nunca o `dist/` do checkout que o serviço :8081 executa;
 *   4. `dist/server/build-info.json` com o commit (a aplicação confere);
 *   5. SBOM CycloneDX das dependências de produção (`npm sbom`);
 *   6. manifesto em <RAIZ>\runtime\config\manifesto-<sha12>.json: commit,
 *      Node/npm, lockfile, porta, banco, snapshot, flags e o SHA-256 de CADA
 *      arquivo do `dist/`.
 */

import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  ARQ_ENV,
  ARQ_RELEASES,
  ARQ_SNAPSHOT,
  BRANCH,
  CONFIG,
  RELEASES,
  REPO,
  git,
  hashDaLista,
  lerEnv,
  lerJson,
  listar,
  sha256Arquivo
} from "./comum.mjs";
import { registrarInstalacao } from "./releasesJson.mjs";

function log(m) {
  console.log(`[instalar] ${m}`);
}

function executar(cmd, cwd, env = {}) {
  execSync(cmd, { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env }, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
}

const iSha = process.argv.indexOf("--sha");
git(["fetch", "--quiet", "origin"]);
const remoto = git(["rev-parse", `origin/${BRANCH}`]);
const sha = iSha >= 0 ? process.argv[iSha + 1] : remoto;
if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("SHA invalido.");
const noRemoto = git(["branch", "-r", "--contains", sha]).split(/\r?\n/).some((b) => b.trim() === `origin/${BRANCH}`);
if (!noRemoto) throw new Error(`O commit ${sha.slice(0, 12)} nao esta em origin/${BRANCH}: release so de commit publicado.`);
const sha12 = sha.slice(0, 12);
const destino = path.join(RELEASES, sha12);
const arqManifesto = path.join(CONFIG, `manifesto-${sha12}.json`);

const envPiloto = lerEnv(ARQ_ENV);
const snap = lerJson(ARQ_SNAPSHOT);
if (!snap) throw new Error("snapshot.json ausente: rode configurar.mjs antes.");

if (fs.existsSync(path.join(destino, "dist", "server", "build-info.json")) && fs.existsSync(arqManifesto)) {
  log(`release ${sha12} ja instalada; conferindo integridade...`);
} else {
  if (fs.existsSync(destino)) {
    log(`diretorio incompleto de tentativa anterior sera refeito: ${destino}`);
    fs.rmSync(destino, { recursive: true, force: true });
  }
  fs.mkdirSync(RELEASES, { recursive: true });
  execFileSync("git", ["clone", "--quiet", "--no-hardlinks", "--no-checkout", REPO, destino]);
  execFileSync("git", ["-C", destino, "checkout", "--quiet", "--detach", sha]);
  if (git(["rev-parse", "HEAD"], destino) !== sha) throw new Error("checkout nao chegou ao SHA pedido.");
  if (git(["status", "--porcelain"], destino) !== "") throw new Error("checkout nao esta limpo.");
  log(`checkout limpo de ${sha12} em ${destino}.`);

  const envBuild = { npm_config_audit: "false", npm_config_fund: "false", npm_config_update_notifier: "false", VITE_API_BASE_URL: "" };
  try {
    executar("npm ci --no-audit --no-fund", destino, envBuild);
    log("npm ci concluido (lockfile).");
  } catch (e) {
    // Sem rede para o registro: as dependencias vem do checkout de trabalho, e SO
    // se o lockfile for byte a byte o mesmo (mesmas versoes resolvidas).
    if (sha256Arquivo(path.join(destino, "package-lock.json")) !== sha256Arquivo(path.join(REPO, "package-lock.json"))) {
      throw new Error(`npm ci falhou e o lockfile difere do checkout: ${String(e.message ?? e).slice(0, 300)}`);
    }
    try {
      execFileSync("robocopy", [path.join(REPO, "node_modules"), path.join(destino, "node_modules"), "/E", "/NFL", "/NDL", "/NJH", "/NJS", "/NP"], { stdio: "ignore" });
    } catch (r) {
      // robocopy: codigos < 8 sao sucesso (1 = arquivos copiados).
      if (typeof r.status !== "number" || r.status >= 8) throw r;
    }
    log("npm ci indisponivel: node_modules copiado do checkout (lockfile identico).");
  }
  executar("npx vite build --config src/client/vite.config.ts", destino, envBuild);
  executar("npx tsc -p tsconfig.server.json", destino, envBuild);
  log("build proprio concluido (dist/ da release).");

  fs.writeFileSync(
    path.join(destino, "dist", "server", "build-info.json"),
    JSON.stringify({ commit: sha, branch: BRANCH, geradoEm: new Date().toISOString() }, null, 2)
  );
  try {
    const sbom = execSync("npm sbom --sbom-format cyclonedx --omit dev", { cwd: destino, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    fs.writeFileSync(path.join(destino, "sbom-cyclonedx.json"), sbom);
    log("SBOM CycloneDX gerado.");
  } catch {
    log("AVISO: npm sbom indisponivel; SBOM nao gerado.");
  }
}

// Nenhuma referencia ao servico antigo no bundle do cliente.
const cliente = listar(path.join(destino, "dist", "client")).filter((f) => f.endsWith(".js"));
for (const f of cliente) {
  const t = fs.readFileSync(path.join(destino, "dist", "client", ...f.split("/")), "utf8");
  if (/:8081\b/.test(t)) throw new Error(`o bundle ${f} referencia :8081 — recusado.`);
}

const arquivos = {};
for (const rel of listar(path.join(destino, "dist"))) arquivos[`dist/${rel}`] = sha256Arquivo(path.join(destino, "dist", ...rel.split("/")));
const buildInfo = JSON.parse(fs.readFileSync(path.join(destino, "dist", "server", "build-info.json"), "utf8"));
if (buildInfo.commit !== sha) throw new Error("build-info.json nao corresponde ao SHA.");

const manifesto = {
  formato: "mvp-piloto-real-manifesto/1",
  commit: sha,
  branch: BRANCH,
  geradoEm: new Date().toISOString(),
  node: process.version,
  npm: execSync("npm -v", { encoding: "utf8" }).trim(),
  lockfileSha256: sha256Arquivo(path.join(destino, "package-lock.json")),
  sbomSha256: fs.existsSync(path.join(destino, "sbom-cyclonedx.json")) ? sha256Arquivo(path.join(destino, "sbom-cyclonedx.json")) : null,
  ambiente: envPiloto.APP_ENV,
  porta: Number(envPiloto.APP_PORT),
  host: envPiloto.APP_HOST,
  bancoPiloto: envPiloto.APP_DB_DATABASE,
  usuarioRuntime: envPiloto.APP_DB_EXECUTAR_COMO_USUARIO,
  snapshotId: snap.snapshotId,
  snapshotBanco: snap.snapshotBanco,
  snapshotDataCorte: snap.snapshotDataCorte,
  snapshotColetadoEm: snap.snapshotColetadoEm,
  inventarioHashAplicavel: snap.inventarioHashAplicavel,
  flags: {
    CURADORIA_ENABLED: envPiloto.CURADORIA_ENABLED === "true",
    ENABLE_REAL_DB: envPiloto.ENABLE_REAL_DB === "true",
    ENABLE_MOCK_DATA: envPiloto.ENABLE_MOCK_DATA === "true",
    ENABLE_SANEAMENTO_LAYER: envPiloto.ENABLE_SANEAMENTO_LAYER === "true",
    ENABLE_CNPJ_RECEITA_VALIDATION: envPiloto.ENABLE_CNPJ_RECEITA_VALIDATION === "true",
    ENABLE_FINANCIAL_SOURCES: envPiloto.ENABLE_FINANCIAL_SOURCES === "true",
    APP_PERSISTENCE_PROVIDER: envPiloto.APP_PERSISTENCE_PROVIDER,
    FONTE_MODO: envPiloto.FONTE_MODO,
    PILOTO_EXPORTACAO_HABILITADA: envPiloto.PILOTO_EXPORTACAO_HABILITADA === "true",
    SESSION_INATIVIDADE_MINUTOS: Number(envPiloto.SESSION_INATIVIDADE_MINUTOS),
    NO_ENTITY_MATCH_POLICY: envPiloto.NO_ENTITY_MATCH_POLICY,
    APP_DB_OPERATION_MODE: envPiloto.APP_DB_OPERATION_MODE,
    EMISSAO_CNPJ_HABILITADA: envPiloto.EMISSAO_CNPJ_HABILITADA === "true",
    EMISSAO_RFB_ESPELHO_HABILITADO: envPiloto.EMISSAO_RFB_ESPELHO_HABILITADO === "true",
    RFB_BASE_LOCAL_BANCO: (envPiloto.RFB_BASE_LOCAL_BANCO ?? "").trim().toLowerCase(),
    CERTIDAO_VALIDADE_OFICIAL: envPiloto.CERTIDAO_VALIDADE_OFICIAL === "true",
    EMISSAO_SEM_CADASTRO_AUTOMATICA: envPiloto.EMISSAO_SEM_CADASTRO_AUTOMATICA === "true"
  },
  arquivos,
  arquivosHash: hashDaLista(arquivos)
};
fs.writeFileSync(arqManifesto, JSON.stringify(manifesto, null, 2));

// `anterior` NAO muda aqui: so quando a release nova realmente sobe (lancador.mjs).
const releases = registrarInstalacao(lerJson(ARQ_RELEASES, {}), sha12, new Date().toISOString());
fs.writeFileSync(ARQ_RELEASES, JSON.stringify(releases, null, 2));
log(`manifesto ${arqManifesto}: ${Object.keys(arquivos).length} arquivos, arquivosHash ${manifesto.arquivosHash.slice(0, 16)}...`);
log(`release atual = ${sha12} (em execucao: ${releases.emExecucao ?? "-"}; anterior: ${releases.anterior ?? "-"}; a anterior so muda quando esta subir).`);
