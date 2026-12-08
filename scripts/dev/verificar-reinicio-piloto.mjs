/**
 * REINÍCIO DO SERVIDOR ENTRE A DECISÃO E A CONFERÊNCIA.
 *
 *   node scripts/dev/verificar-reinicio-piloto.mjs antes  <arquivo-de-estado>
 *   (reinicie o servidor)
 *   node scripts/dev/verificar-reinicio-piloto.mjs depois <arquivo-de-estado>
 *
 * POR QUE EM DUAS FASES: derrubar o processo no meio é o ponto inteiro do
 * ensaio. Um script único que "simulasse" o reinício não provaria nada — o que
 * se quer saber é se o estado sobrevive ao processo, e não se o código sabe
 * dizer que sobreviveria.
 *
 * O QUE SE PROVA
 *
 *   - a primeira decisão persiste ao reinício, com o estado correto;
 *   - a reserva do primeiro revisor foi LIBERADA pela decisão, então o segundo
 *     consegue assumir a conferência depois da volta;
 *   - a segregação de funções continua valendo depois do reinício: quem decidiu
 *     ainda não pode conferir;
 *   - a conferência conclui e o caso chega a VALIDADO.
 *
 * Roda contra a instância isolada (8099), com dados sintéticos.
 */

import fs from "node:fs";

const BASE = process.env.PILOTO_BASE ?? "http://localhost:8099";
const fase = process.argv[2];
const arquivoEstado = process.argv[3];

if (!["antes", "depois"].includes(fase) || !arquivoEstado) {
  console.error("uso: node verificar-reinicio-piloto.mjs antes|depois <arquivo-de-estado>");
  process.exit(2);
}

const resultados = [];
function registrar(nome, ok, detalhe = "") {
  resultados.push({ nome, ok, detalhe });
  console.log(`${ok ? "  OK  " : " FALHA"} | ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
}

async function req(cookie, metodo, caminho, corpo, extras = {}) {
  const headers = { Origin: BASE, ...extras };
  if (corpo !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  const r = await fetch(`${BASE}${caminho}`, {
    method: metodo,
    headers,
    body: corpo === undefined ? undefined : JSON.stringify(corpo)
  });
  let json = null;
  try {
    json = await r.json();
  } catch {
    json = null;
  }
  const set = r.headers.get("set-cookie");
  return { status: r.status, json, cookie: set ? set.split(";")[0] : cookie };
}

async function entrar(username, senha) {
  const r = await req(null, "POST", "/api/auth/login", { username, password: senha });
  if (r.status !== 200) throw new Error(`login de ${username} falhou: ${r.status}`);
  return r.cookie;
}

function chave(prefixo) {
  return `${prefixo}-${Math.random().toString(36).slice(2, 14)}`;
}

const SENHA_A = "frase-longa-do-reinicio-revisor-a";
const SENHA_B = "frase-longa-do-reinicio-revisor-b";

async function provisionar(cookieAdmin, username) {
  const r = await req(
    cookieAdmin,
    "POST",
    "/api/curadoria/provisionamento",
    {
      username,
      papelLegado: "analista",
      perfisCuradoria: ["revisor_cp", "conferente_cp"],
      podeVerCnpjIntegral: false,
      vincularUsuarioExistente: false
    },
    { "Idempotency-Key": chave("reinicio") }
  );
  if (r.status !== 200) throw new Error(`provisionamento de ${username} falhou: ${JSON.stringify(r.json)}`);
  return r.json;
}

async function definirSenha(username, senhaInicial, senhaNova) {
  const cookie = await entrar(username, senhaInicial);
  const r = await req(cookie, "POST", "/api/auth/senha", { senhaAtual: senhaInicial, senhaNova });
  if (r.status !== 200) throw new Error(`troca de senha de ${username} falhou: ${r.status}`);
}

async function antes() {
  const marca = Date.now().toString(36);
  const nomeA = `reinicio.a.${marca}`;
  const nomeB = `reinicio.b.${marca}`;

  const cookieAdmin = await entrar(
    process.env.PILOTO_ADMIN ?? "admin.piloto",
    process.env.PILOTO_ADMIN_SENHA ?? "senha-inicial-do-laboratorio-2026"
  );

  const a = await provisionar(cookieAdmin, nomeA);
  const b = await provisionar(cookieAdmin, nomeB);
  await definirSenha(nomeA, a.senhaInicial, SENHA_A);
  await definirSenha(nomeB, b.senhaInicial, SENHA_B);
  registrar("dois revisores provisionados para o ensaio", true, `${nomeA} / ${nomeB}`);

  const cookieA = await entrar(nomeA, SENHA_A);
  const fila = await req(
    cookieA,
    "GET",
    "/api/curadoria/casos?fila=INVESTIGACAO_REGRA&estados=NOVO&pagina=1&tamanhoPagina=25"
  );
  const caso = fila.json?.itens?.[0];
  if (!caso) throw new Error("nenhum caso NOVO na fila de treino; rode npm run curadoria:treino");

  const assumir = await req(cookieA, "POST", `/api/curadoria/casos/${caso.id}/assumir`);
  if (assumir.status !== 200) throw new Error(`assumir falhou: ${JSON.stringify(assumir.json)}`);

  const decisao = await req(
    cookieA,
    "POST",
    `/api/curadoria/casos/${caso.id}/decisao`,
    {
      resultado: "CONFIRMAR_CORRECAO_PROPOSTA",
      relacao: "MESMO_ESTABELECIMENTO",
      justificativa: "Primeira decisao gravada ANTES do reinicio do servidor.",
      evidenciasVistas: ["TREINO fls. 12"],
      propoeValor: false,
      contradizEvidencia: false,
      versaoCasoVista: assumir.json.versao
    },
    { "Idempotency-Key": chave("dec-reinicio") }
  );
  registrar(
    "primeira decisao gravada antes do reinicio",
    decisao.status === 200 && decisao.json?.estadoNovo === "AGUARDANDO_CONFERENCIA",
    `${decisao.status} ${decisao.json?.estadoNovo ?? decisao.json?.error?.code}`
  );

  fs.writeFileSync(
    arquivoEstado,
    JSON.stringify({ casoId: caso.id, codigoPublico: caso.codigoPublico, nomeA, nomeB }, null, 2)
  );
  console.log(`\n[reinicio] estado salvo em ${arquivoEstado}. REINICIE O SERVIDOR e rode a fase "depois".`);
}

async function depois() {
  const estado = JSON.parse(fs.readFileSync(arquivoEstado, "utf8"));

  const cookieB = await entrar(estado.nomeB, SENHA_B);
  const detalhe = await req(cookieB, "GET", `/api/curadoria/casos/${estado.casoId}`);
  registrar(
    "a decisao anterior SOBREVIVEU ao reinicio do processo",
    detalhe.status === 200 &&
      detalhe.json?.caso?.estado === "AGUARDANDO_CONFERENCIA" &&
      (detalhe.json?.decisoes?.length ?? 0) === 1,
    `estado=${detalhe.json?.caso?.estado} decisoes=${detalhe.json?.decisoes?.length}`
  );

  registrar(
    "a reserva foi liberada pela decisao, e nao sobreviveu presa ao processo morto",
    detalhe.json?.caso?.reservadoPor === null,
    `reservadoPor=${String(detalhe.json?.caso?.reservadoPor)}`
  );

  const assumirB = await req(cookieB, "POST", `/api/curadoria/casos/${estado.casoId}/assumir`);
  registrar(
    "o segundo revisor assume a conferencia depois da volta",
    assumirB.status === 200,
    `${assumirB.status} ${assumirB.json?.error?.code ?? ""}`
  );

  const cookieA = await entrar(estado.nomeA, SENHA_A);
  const tentativaA = await req(cookieA, "POST", `/api/curadoria/casos/${estado.casoId}/assumir`);
  registrar(
    "a segregacao de funcoes continua valendo depois do reinicio",
    tentativaA.status === 409 && tentativaA.json?.error?.code === "SEGREGACAO_FUNCOES",
    `${tentativaA.status} ${tentativaA.json?.error?.code}`
  );

  const conferencia = await req(
    cookieB,
    "POST",
    `/api/curadoria/casos/${estado.casoId}/decisao`,
    {
      resultado: "CONFIRMAR_CORRECAO_PROPOSTA",
      relacao: "MESMO_ESTABELECIMENTO",
      justificativa: "Conferencia concluida DEPOIS do reinicio, pela segunda pessoa.",
      evidenciasVistas: ["TREINO fls. 12"],
      propoeValor: false,
      contradizEvidencia: false,
      versaoCasoVista: assumirB.json?.versao ?? ""
    },
    { "Idempotency-Key": chave("conf-reinicio") }
  );
  registrar(
    "a conferencia conclui e o caso chega a VALIDADO",
    conferencia.status === 200 && conferencia.json?.estadoNovo === "VALIDADO",
    `${conferencia.status} ${conferencia.json?.estadoNovo ?? conferencia.json?.error?.code}`
  );
}

const executar = fase === "antes" ? antes : depois;

executar()
  .then(() => {
    const falhas = resultados.filter((r) => !r.ok);
    if (resultados.length > 0) {
      console.log(`\n[reinicio:${fase}] ${resultados.length - falhas.length}/${resultados.length} OK.`);
    }
    if (falhas.length > 0) process.exitCode = 1;
  })
  .catch((e) => {
    console.error(`[reinicio:${fase}] ERRO: ${e.message}`);
    process.exitCode = 1;
  });
