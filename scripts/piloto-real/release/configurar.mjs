/**
 * CONFIGURAÇÃO DO RUNTIME DO PILOTO — gera `piloto.env` e os segredos.
 *
 *   node scripts/piloto-real/release/configurar.mjs [--rotacionar-sessao] [--snapshot-json <arquivo>] [--rfb-banco rfb_cnpj_AAAAMM] [--ips-permitidos "10.20.1.0/24,10.20.2.15"]
 *
 * IDEMPOTENTE: se `piloto.env` já existe, só confere; segredos existentes NÃO
 * são regenerados (regenerar SESSION_SECRET derruba todas as sessões — isso é a
 * ROTAÇÃO, e só acontece com `--rotacionar-sessao`).
 *
 * Segredos gerados aqui, com ACL restrita, NUNCA impressos:
 *   SESSION_SECRET, AUDIT_HASH_SALT (novo — sem vínculo com o salt do serviço
 *   antigo), ADMIN_INITIAL_PASSWORD (entregue UMA vez em
 *   runtime\segredos\admin-inicial.segredo; troca obrigatória no 1º login).
 */

import fs from "node:fs";
import path from "node:path";
import { ARQ_ENV, ARQ_SNAPSHOT, CONFIG, DADOS, LOGS, PORTA, RUNTIME, SEGREDOS, aleatorio, escreverRestrito, lerEnv, lerJson, senhaInicial } from "./comum.mjs";

const rotacionar = process.argv.includes("--rotacionar-sessao");
const iRfb = process.argv.indexOf("--rfb-banco");
// Lista de IPs/CIDR (PILOTO_IPS_PERMITIDOS). Ausente = mantem a atual; "" = sem filtro. O bind nao muda.
const iIps = process.argv.indexOf("--ips-permitidos");
const renovarAdmin = process.argv.includes("--renovar-admin");
// Renovar o bootstrap nao troca a senha de um usuario ja existente.
if (renovarAdmin && (!rotacionar || fs.existsSync(path.join(DADOS, "piloto-auth.sqlite")) || fs.existsSync(path.join(DADOS, "piloto-auth.sqlite.writelock")))) {
  throw new Error("Renovar admin exige autenticacao nova, sem SQLite/lock, e --rotacionar-sessao. Use apenas no reset explicitamente autorizado.");
}
const iSnap = process.argv.indexOf("--snapshot-json");
fs.mkdirSync(CONFIG, { recursive: true });
fs.mkdirSync(SEGREDOS, { recursive: true });
fs.mkdirSync(DADOS, { recursive: true });
fs.mkdirSync(LOGS, { recursive: true });

if (iSnap >= 0) {
  const snap = JSON.parse(fs.readFileSync(process.argv[iSnap + 1], "utf8"));
  for (const k of ["snapshotId", "snapshotBanco", "snapshotDataCorte", "snapshotColetadoEm", "inventarioHashAplicavel"]) {
    if (!snap[k]) throw new Error(`snapshot-json sem ${k}`);
  }
  fs.writeFileSync(ARQ_SNAPSHOT, JSON.stringify(snap, null, 2));
  console.log(`[configurar] snapshot.json gravado (${snap.snapshotId}).`);
}
const snap = lerJson(ARQ_SNAPSHOT);
if (!snap) throw new Error(`Falta ${ARQ_SNAPSHOT} (use --snapshot-json com a saida MANIFESTO_SNAPSHOT de criar-banco-piloto).`);

const atual = fs.existsSync(ARQ_ENV) ? lerEnv(ARQ_ENV) : {};
const adminArq = path.join(SEGREDOS, "admin-inicial.segredo");
// --renovar-admin: usado no RESET do piloto (SQLite de autenticacao novo). A
// senha inicial anterior deixa de existir; a nova e entregue UMA vez, pelo arquivo.
let senhaAdmin = renovarAdmin ? "" : atual.ADMIN_INITIAL_PASSWORD;
if (!senhaAdmin) {
  senhaAdmin = senhaInicial(20);
  escreverRestrito(adminArq, `${senhaAdmin}\n`);
  console.log(`[configurar] senha inicial do admin gerada e gravada so em ${adminArq} (ACL restrita; nao impressa).`);
}

const env = {
  APP_ENV: "piloto-real-snapshot",
  APP_HOST: "0.0.0.0",
  APP_PORT: String(PORTA),
  APP_BASE_URL: `http://localhost:${PORTA}`,
  SECURITY_CORS_ORIGIN: `http://localhost:${PORTA},http://10.20.1.214:${PORTA},http://127.0.0.1:${PORTA}`,
  SECURITY_TRUST_PROXY: "false",
  SECURITY_CSP_ENABLED: "true",
  LOG_LEVEL: "info",
  LOG_DIR: LOGS,
  SESSION_SECRET: !rotacionar && atual.SESSION_SECRET ? atual.SESSION_SECRET : aleatorio(48),
  AUDIT_HASH_SALT: atual.AUDIT_HASH_SALT || aleatorio(32),
  ADMIN_INITIAL_USER: "admin.piloto",
  ADMIN_INITIAL_PASSWORD: senhaAdmin,
  SESSION_INATIVIDADE_MINUTOS: "30",
  SENHA_PROVISORIA_VALIDADE_HORAS: "72",
  PILOTO_IPS_PERMITIDOS: iIps >= 0 ? (process.argv[iIps + 1] ?? "") : atual.PILOTO_IPS_PERMITIDOS ?? "",
  RATE_LIMIT_MAX: "300",
  RATE_LIMIT_WINDOW_MINUTES: "15",
  SQLITE_PATH: path.join(DADOS, "piloto-auth.sqlite"),
  APP_SQLITE_WRITE_LOCK: "true",
  APP_PERSISTENCE_PROVIDER: "sqljs",
  APP_DB_HOST: "localhost",
  APP_DB_PORT: "14333",
  APP_DB_INSTANCE: "MVPCERTIDOES",
  APP_DB_DATABASE: "mvp_certidoes_piloto_real_202609",
  APP_DB_AUTH_MODE: "windows",
  APP_DB_ODBC_DRIVER: "ODBC Driver 18 for SQL Server",
  APP_DB_ENCRYPT: "true",
  APP_DB_TRUST_SERVER_CERTIFICATE: "true",
  APP_DB_OPERATION_MODE: "runtime",
  APP_DB_EXECUTAR_COMO_USUARIO: "piloto_runtime",
  CURADORIA_ENABLED: "true",
  CURADORIA_RESERVA_MINUTOS: "30",
  ENABLE_REAL_DB: "false",
  ENABLE_MOCK_DATA: "false",
  ENABLE_SANEAMENTO_LAYER: "false",
  ENABLE_CNPJ_RECEITA_VALIDATION: "false",
  ENABLE_FINANCIAL_SOURCES: "false",
  // ADR-025 (decisao do responsavel, 07/10/2026): emissao por CNPJ no piloto,
  // sempre como MINUTA, com conferencia humana. Validade oficial e emissao
  // automatica ficam desligadas (o manifesto recusa outro valor).
  NO_ENTITY_MATCH_POLICY: "EMITIR_COM_RFB_E_BUSCA_AMPLIADA",
  NO_ENTITY_MATCH_JUSTIFICATIVA:
    "Decisao do responsavel de 07/10/2026; precedente do expediente 006797/2026; ADR-025 (Receita obrigatoria, busca ampliada sem candidato e conferencia humana).",
  EMISSAO_CNPJ_HABILITADA: "true",
  RFB_BASE_LOCAL_BANCO: iRfb >= 0 ? process.argv[iRfb + 1] : atual.RFB_BASE_LOCAL_BANCO ?? "",
  RFB_BASE_LOCAL_USUARIO_LEITOR: "rfb_leitor",
  EMISSAO_RFB_ESPELHO_HABILITADO: "true",
  EMISSAO_RFB_ESPELHO_CHECAGEM: "SO_AUSENTES",
  CERTIDAO_VALIDADE_OFICIAL: "false",
  EMISSAO_SEM_CADASTRO_AUTOMATICA: "false",
  EMISSAO_CONFERENCIA_CADASTRO_ENCONTRADO: "true",
  EMISSAO_SEGREGACAO_CONFERENCIA: "SE_HOUVER_DOIS",
  EMISSAO_AMPLIADA_TAMBEM_COM_CADASTRO: "true",
  EMISSAO_FONTE_TOLERANCIA_DIAS: "1",
  // Comprovantes da verificacao do trecho descoberto (fora do Git, ACL do runtime) e estado de frescor lido pelo status.mjs.
  EMISSAO_ANEXOS_DIR: path.join(RUNTIME, "anexos-emissao"),
  EMISSAO_ESTADO_ARQUIVO: path.join(RUNTIME, "estado-emissao.json"),
  EMISSAO_AMPLIADA_FILTRO_GENERICOS: "false",
  FONTE_MODO: "snapshot_real",
  PILOTO_REAL_HABILITADO: "true",
  PILOTO_SNAPSHOT_ID: snap.snapshotId,
  PILOTO_SNAPSHOT_BANCO: "",
  PILOTO_EXPORTACAO_HABILITADA: "false",
  SQLSERVER_HOST: "",
  SQLSERVER_DATABASE: "",
  SQLSERVER_USER: "",
  SQLSERVER_PASSWORD: ""
};

const conteudo =
  "# PILOTO REAL RESTRITO - configuracao do runtime. CONTEM SEGREDOS: nao copiar, nao versionar, nao enviar.\n" +
  "# Gerado por scripts/piloto-real/release/configurar.mjs. PILOTO_MANIFESTO_ARQUIVO e definido pelo lancador.\n" +
  Object.entries(env)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n") +
  "\n";
escreverRestrito(ARQ_ENV, conteudo);
console.log(`[configurar] ${ARQ_ENV} ${Object.keys(atual).length ? "atualizado" : "criado"} (${Object.keys(env).length} variaveis; ACL restrita).`);
if (rotacionar) console.log("[configurar] SESSION_SECRET ROTACIONADO: todas as sessoes deixam de valer no proximo inicio.");
