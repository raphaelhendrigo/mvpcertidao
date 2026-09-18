/**
 * CAPTURAS DE TELA da instância isolada (8099), com dados SINTÉTICOS.
 *
 * Usa o Chrome já instalado nesta máquina (`channel: "chrome"`), sem baixar
 * navegador e sem acrescentar dependência ao projeto.
 *
 * REGRAS DE SANITIZAÇÃO, aplicadas antes de cada captura:
 *   - a instância roda em `localhost:8099` com SQLite próprio e casos de
 *     TREINAMENTO. Nenhum dado institucional aparece;
 *   - nenhuma senha é digitada com a tela visível: o login é feito por API e o
 *     cookie é injetado no contexto do navegador;
 *   - o nome do banco, host e instância não aparecem em nenhuma tela capturada
 *     (a política de erros já proíbe topologia na resposta HTTP).
 */

import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const BASE = "http://localhost:8099";
const SAIDA = process.argv[2];
if (!SAIDA) {
  console.error("uso: node capturar.mjs <diretorio-de-saida>");
  process.exit(2);
}
fs.mkdirSync(SAIDA, { recursive: true });

async function cookieDeLogin(username, senha) {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ username, password: senha })
  });
  if (!r.ok) throw new Error(`login de ${username} falhou: ${r.status}`);
  const set = r.headers.get("set-cookie");
  const valor = set.split(";")[0].split("=").slice(1).join("=");
  return { name: "session", value: valor, domain: "localhost", path: "/" };
}

async function capturar(pagina, arquivo, descricao) {
  // Espera a rede parar: sem isso a captura pega o esqueleto de carregamento.
  // Com teto: `networkidle` nunca resolve se a pagina faz polling.
  await pagina.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
  await pagina.waitForTimeout(700);
  const destino = path.join(SAIDA, arquivo);
  await pagina.screenshot({ path: destino, fullPage: true });
  console.log(`  capturado | ${arquivo} — ${descricao}`);
}

/**
 * Provisiona um usuario DEDICADO as capturas, pela propria aplicacao.
 *
 * Nao reaproveita `servidor.um`: o roteiro do fluxo termina exaurindo o
 * limitador de login contra aquele usuario, o que o deixa temporariamente
 * bloqueado — comportamento correto, e que tornaria a captura refem do relogio.
 */
async function prepararUsuarioDeCaptura() {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ username: "admin.piloto", password: "senha-inicial-do-laboratorio-2026" })
  });
  if (!login.ok) throw new Error(`login do admin falhou: ${login.status}`);
  const cookieAdmin = login.headers.get("set-cookie").split(";")[0];

  // Nome UNICO por execucao: a guarda de "nome igual nao prova que e a mesma
  // pessoa" recusa reaproveitar, e esta recusa e o comportamento desejado.
  const nome = `revisor.capturas.${Date.now().toString(36)}`;
  const prov = await fetch(`${BASE}/api/curadoria/provisionamento`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: BASE,
      Cookie: cookieAdmin,
      "Idempotency-Key": `capturas-${Date.now().toString(36)}`
    },
    body: JSON.stringify({
      username: nome,
      papelLegado: "analista",
      perfisCuradoria: ["revisor_cp", "conferente_cp", "supervisor_cp"],
      podeVerCnpjIntegral: false,
      vincularUsuarioExistente: false
    })
  });
  const corpo = await prov.json();
  if (!prov.ok || !corpo.senhaInicial) {
    throw new Error(`provisionamento para capturas falhou: ${prov.status} ${JSON.stringify(corpo)}`);
  }

  // Troca a senha inicial: sem isso a aplicacao abre na PORTA de troca de
  // senha, e todas as capturas seriam da mesma tela.
  const senhaFinal = "frase-longa-para-as-capturas-2026";
  const entrada = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ username: nome, password: corpo.senhaInicial })
  });
  const cookieUsuario = entrada.headers.get("set-cookie").split(";")[0];
  const troca = await fetch(`${BASE}/api/auth/senha`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE, Cookie: cookieUsuario },
    body: JSON.stringify({ senhaAtual: corpo.senhaInicial, senhaNova: senhaFinal })
  });
  if (!troca.ok) throw new Error(`troca de senha para capturas falhou: ${troca.status}`);

  return { nome, senha: senhaFinal };
}

async function main() {
  const usuario = await prepararUsuarioDeCaptura();
  const navegador = await chromium.launch({ channel: "chrome", headless: true });
  // Teto global: um seletor que nao casa nao pode travar a captura inteira.
  const ESPERA = 12000;

  const contextoRevisor = await navegador.newContext({ viewport: { width: 1440, height: 900 } });
  await contextoRevisor.addCookies([await cookieDeLogin(usuario.nome, usuario.senha)]);
  const revisor = await contextoRevisor.newPage();

  // 1) Fila de treinamento, com o aviso permanente de fila sintetica.
  await revisor.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await revisor.getByRole("button", { name: "Curadoria" }).click({ timeout: ESPERA });
  await revisor.waitForTimeout(1200);
  const seletor = revisor.locator("select").first();
  if (await seletor.count()) await seletor.selectOption("INVESTIGACAO_REGRA");
  await revisor.waitForTimeout(1200);
  await capturar(revisor, "01-fila-treinamento.png", "fila de treinamento com aviso de dado sintetico");

  // 2) Casos disponiveis.
  const abaDisponiveis = revisor.getByRole("button", { name: /Casos dispon/i });
  if (await abaDisponiveis.count()) {
    await abaDisponiveis.click({ timeout: ESPERA });
    await capturar(revisor, "02-casos-disponiveis.png", "aba de casos disponiveis para assumir");
  }

  // 3) Detalhe do caso e formulario de decisao.
  const abrir = revisor.getByRole("button", { name: /^Abrir$/ }).first();
  if (await abrir.count()) {
    await abrir.click({ timeout: ESPERA });
    await capturar(revisor, "03-detalhe-do-caso.png", "detalhe do caso com procedencia e historico");
  }

  // 4) Ajuda dentro da propria tela.
  await revisor.getByRole("button", { name: /Voltar/ }).first().click({ timeout: ESPERA }).catch(() => {});
  await revisor.waitForTimeout(600);
  const abaAjuda = revisor.getByRole("button", { name: "Ajuda" });
  if (await abaAjuda.count()) {
    await abaAjuda.click({ timeout: ESPERA });
    await capturar(revisor, "04-ajuda-na-tela.png", "ajuda embutida na area de curadoria");
  }

  /**
   * 5 e 6) Indicadores.
   *
   * A ORDEM importa para o nome do arquivo bater com a tela: a pagina ABRE na
   * fila de operacao, entao a captura da operacao vem primeiro. A primeira
   * versao deste roteiro capturava a tela de operacao com o nome
   * "indicadores-treinamento" — o arquivo nao correspondia ao passo.
   */
  await revisor.getByRole("button", { name: "Indicadores" }).click({ timeout: ESPERA });
  await revisor.waitForTimeout(1500);
  await capturar(
    revisor,
    "05-indicadores-operacao-vazia.png",
    "fila de operacao vazia: 'nada foi detectado', e nao 'nada existe'"
  );

  const filaIndicadores = revisor.locator("#indicadores-fila");
  if (await filaIndicadores.count()) {
    await filaIndicadores.selectOption("INVESTIGACAO_REGRA");
    await revisor.waitForTimeout(1800);
    await capturar(
      revisor,
      "06-indicadores-treinamento.png",
      "indicadores da fila de treinamento, com o aviso de que nao e operacao"
    );
  }

  await contextoRevisor.close();

  // 6) Area administrativa.
  const contextoAdmin = await navegador.newContext({ viewport: { width: 1440, height: 900 } });
  await contextoAdmin.addCookies([
    await cookieDeLogin("admin.piloto", "senha-inicial-do-laboratorio-2026")
  ]);
  const admin = await contextoAdmin.newPage();
  await admin.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await admin.getByRole("button", { name: "Usuários" }).click({ timeout: ESPERA });
  await admin.waitForTimeout(1500);
  await capturar(admin, "07-provisionamento.png", "usuarios, projecao e competencias vigentes/revogadas");

  /**
   * Captura do FORMULARIO, recortada no elemento.
   *
   * `fullPage` sobre a mesma pagina produzia um arquivo byte a byte identico ao
   * anterior — dois nomes para a mesma imagem, que e justamente a captura que
   * nao corresponde ao passo que ela diz ilustrar.
   */
  const secaoFormulario = admin.locator("section[aria-labelledby='titulo-novo-usuario']");
  if (await secaoFormulario.count()) {
    await secaoFormulario.scrollIntoViewIfNeeded();
    await admin.waitForTimeout(500);
    await secaoFormulario.screenshot({
      path: path.join(SAIDA, "08-cadastro-de-servidor.png")
    });
    console.log("  capturado | 08-cadastro-de-servidor.png — formulario de cadastro, sem campo de senha");
  }

  await contextoAdmin.close();
  await navegador.close();
  console.log("\n[capturas] concluidas.");
}

main().catch((e) => {
  console.error("[capturas] ERRO:", e.message);
  process.exitCode = 1;
});
