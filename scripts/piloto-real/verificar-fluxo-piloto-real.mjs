/**
 * ENSAIO HTTP DO PILOTO REAL — três sessões TÉCNICAS independentes sobre casos
 * REAIS da fila PILOTO_REAL, em :8099.
 *
 *   node scripts/piloto-real/verificar-fluxo-piloto-real.mjs [--base http://127.0.0.1:8099] [--saida <json>]
 *
 * O que ele PROVA: as regras do sistema (reserva concorrente, versão obsoleta,
 * idempotência, segregação, conferência independente, divergência por
 * relação, adjudicação, publicação só na camada do piloto, reabertura,
 * liberação, visão ampliada com justificativa, legado só após decidir,
 * simulação sem validade, inventário de acessos, IDOR, admin técnico sem poder
 * de decisão). O que ele NÃO prova: participação humana (P17). Contas técnicas
 * comprovam o sistema, não o piloto humano.
 *
 * Segredos: a senha inicial do admin vem do arquivo com ACL restrita; as senhas
 * novas são geradas aqui e gravadas SÓ em runtime\segredos (ACL restrita).
 * Nada de senha, nome, CNPJ ou processo vai ao console ou à evidência.
 */

import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SEGREDOS, escreverRestrito, lerJson, senhaInicial } from "./release/comum.mjs";
import { exigirOptIn } from "./lib/ensaioSeguro.mjs";

if (!exigirOptIn("fluxo HTTP (contas tecnicas, decisoes e publicacoes)")) process.exit(0);

const iBase = process.argv.indexOf("--base");
const BASE = iBase >= 0 ? process.argv[iBase + 1] : "http://127.0.0.1:8099";
if (BASE !== "http://127.0.0.1:8099") throw new Error("BLOQUEADO: ensaio limitado ao piloto local na porta 8099.");
const iSaida = process.argv.indexOf("--saida");
const SAIDA = iSaida >= 0 ? process.argv[iSaida + 1] : null;
const ARQ_TECNICOS = path.join(SEGREDOS, "tecnicos.json");
const ARQ_ADMIN = path.join(SEGREDOS, "admin-atual.segredo");

const resultados = [];
function registrar(nome, ok, detalhe = "") {
  resultados.push({ nome, ok: Boolean(ok), detalhe });
  console.log(`${ok ? "  OK  " : " FALHA"} | ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
}
const chave = (p) => `${p}-${randomBytes(6).toString("hex")}`;

class Sessao {
  constructor(rotulo) {
    this.rotulo = rotulo;
    this.cookie = null;
  }
  async req(metodo, caminho, corpo, extras = {}) {
    const headers = { Origin: BASE, ...extras };
    if (corpo !== undefined) headers["Content-Type"] = "application/json";
    if (this.cookie) headers.Cookie = this.cookie;
    const r = await fetch(`${BASE}${caminho}`, { method: metodo, headers, signal: AbortSignal.timeout(20000), body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const set = r.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    let json = null;
    try {
      json = await r.json();
    } catch {
      json = null;
    }
    return { status: r.status, json, headers: r.headers };
  }
  /**
   * Login respeitando o limite de taxa (5 por 5 min por IP): o ensaio roda todas
   * as contas a partir do mesmo host, e o limite NAO e afrouxado para ele —
   * espera o `Retry-After` e tenta de novo.
   */
  async login(u, s) {
    for (let tentativa = 1; tentativa <= 8; tentativa += 1) {
      const r = await this.req("POST", "/api/auth/login", { username: u, password: s });
      if (r.status !== 429) return r;
      const espera = Math.min(330, Number(r.headers.get("retry-after") ?? "60")) * 1000;
      console.log(`  ....  | limite de login atingido (controle de seguranca); aguardando ${Math.round(espera / 1000)} s`);
      await new Promise((ok) => setTimeout(ok, espera + 1000));
    }
    return { status: 429, json: null, headers: new Headers() };
  }
}

/** Entra; se a senha for inicial, troca por uma aleatória e entra de novo. */
async function entrar(rotulo, usuario, senha) {
  const s = new Sessao(rotulo);
  const r = await s.login(usuario, senha);
  if (r.status !== 200) return { sessao: null, senha, status: r.status, codigo: r.json?.error?.code };
  if (!r.json?.user?.deveTrocarSenha) return { sessao: s, senha, trocou: false };
  const nova = senhaInicial(24);
  const t = await s.req("POST", "/api/auth/senha", { senhaAtual: senha, senhaNova: nova });
  if (t.status !== 200) return { sessao: null, senha, status: t.status, codigo: t.json?.error?.code };
  const s2 = new Sessao(`${rotulo}2`);
  const r2 = await s2.login(usuario, nova);
  return { sessao: r2.status === 200 ? s2 : null, senha: nova, trocou: true, status: r2.status, deveTrocarDepois: r2.json?.user?.deveTrocarSenha };
}

async function main() {
  // ------------------------------------------------------------------ admin
  const senhaAdmin = fs.existsSync(ARQ_ADMIN)
    ? fs.readFileSync(ARQ_ADMIN, "utf8").trim()
    : fs.readFileSync(path.join(SEGREDOS, "admin-inicial.segredo"), "utf8").trim();
  const adm = await entrar("admin", "admin.piloto", senhaAdmin);
  registrar("admin do piloto entra (troca obrigatoria na 1a vez)", adm.sessao !== null, adm.trocou ? "senha trocada e guardada com ACL" : `status=${adm.status ?? 200}`);
  if (!adm.sessao) return;
  if (adm.trocou) {
    escreverRestrito(ARQ_ADMIN, `${adm.senha}\n`);
    registrar("depois da troca, o admin nao esta mais marcado para trocar", adm.deveTrocarDepois === false);
  }
  const admin = adm.sessao;

  // ------------------------------------------------------- contas tecnicas
  const tecnicos = lerJson(ARQ_TECNICOS, {});
  const definicoes = [
    ["tecnico.revisor1", ["revisor_cp", "conferente_cp"], false],
    ["tecnico.revisor2", ["revisor_cp", "conferente_cp"], true],
    ["tecnico.adjudicador", ["supervisor_cp"], false]
  ];
  for (const [u, perfis, ampliado] of definicoes) {
    if (tecnicos[u]) continue;
    const r = await admin.req(
      "POST",
      "/api/curadoria/provisionamento",
      { username: u, papelLegado: "analista", perfisCuradoria: perfis, podeVerCnpjIntegral: ampliado, vincularUsuarioExistente: false },
      { "Idempotency-Key": chave("prov") }
    );
    const ok = r.status === 200 && r.json?.estadoProjecao === "ATIVO" && typeof r.json?.senhaInicial === "string";
    registrar(`provisionamento de ${u} pela tela/API (sem SQL)`, ok, ok ? `perfis=${r.json.perfisAplicados.join(",")}` : `${r.status} ${r.json?.error?.code}`);
    if (ok) tecnicos[u] = { senha: r.json.senhaInicial };
  }
  const sessoes = {};
  for (const [u] of definicoes) {
    if (!tecnicos[u]) continue;
    const e = await entrar(u, u, tecnicos[u].senha);
    if (e.trocou) tecnicos[u] = { senha: e.senha };
    registrar(`${u} entra${e.trocou ? " e troca a senha temporaria" : ""}`, e.sessao !== null, e.sessao ? "" : `${e.status} ${e.codigo}`);
    sessoes[u] = e.sessao;
  }
  escreverRestrito(ARQ_TECNICOS, JSON.stringify(tecnicos, null, 2));
  const A = sessoes["tecnico.revisor1"];
  const B = sessoes["tecnico.revisor2"];
  const C = sessoes["tecnico.adjudicador"];
  if (!A || !B || !C) return;
  registrar("tres sessoes independentes (cookies distintos)", new Set([A.cookie, B.cookie, C.cookie]).size === 3);

  // ------------------------------------------------------------------ fila
  const sitA = await A.req("GET", "/api/curadoria/situacao");
  registrar("revisor1 provisionado e com capacidade de decidir", sitA.json?.provisionado === true && sitA.json?.sujeito?.capacidades?.includes("curadoria.decisao.registrar"));
  const oper = await A.req("GET", "/api/curadoria/casos?fila=OPERACAO&pagina=1&tamanhoPagina=5");
  registrar("fila OPERACAO vazia no piloto (separacao de filas)", oper.status === 200 && oper.json?.total === 0, `total=${oper.json?.total}`);
  const fila = await A.req("GET", "/api/curadoria/casos?fila=PILOTO_REAL&estados=NOVO&pagina=1&tamanhoPagina=50");
  registrar("fila PILOTO_REAL lista os casos da onda", fila.status === 200 && fila.json?.total >= 3, `total=${fila.json?.total}`);
  const casos = fila.json?.itens ?? [];
  if (casos.length < 3) return;
  const [X, Y, Z] = casos;
  const sit = await A.req("GET", "/api/piloto/situacao");
  registrar("situacao do snapshot com numerador e denominador", sit.status === 200 && /selecionados de \d+ entidades/.test(sit.json?.fila?.rotuloCobertura ?? ""), sit.json?.fila?.rotuloCobertura?.replace(/SNAPREAL-\S+/, "SNAPREAL-…"));

  // ----------------------------------------------------- reserva concorrente
  const [ra, rb] = await Promise.all([A.req("POST", `/api/curadoria/casos/${X.id}/assumir`), B.req("POST", `/api/curadoria/casos/${X.id}/assumir`)]);
  const vencedor = ra.status === 200 ? A : B;
  const perdedor = vencedor === A ? B : A;
  const reserva = vencedor === A ? ra : rb;
  registrar("reserva concorrente: exatamente um vence", [ra.status, rb.status].sort().join(",") === "200,409", `status=${ra.status}/${rb.status} codigo=${(ra.status === 409 ? ra : rb).json?.error?.code}`);

  // --------------------------------------------------------- ficha e acessos
  const ficha = await vencedor.req("GET", `/api/piloto/casos/${X.id}/ficha`);
  const nomesMascarados = (ficha.json?.cadastros ?? []).every((c) => /^([A-Z]\. ?)+$|^\(sem nome\)$|^\*\*\*$/.test(c.nome) && c.codPessoa === null);
  registrar("ficha em nivel PADRAO: nomes em iniciais, sem cod_pessoa, CNPJ sem digitos", ficha.status === 200 && ficha.json?.nivel === "PADRAO" && nomesMascarados && !/\d/.test(ficha.json?.entidade?.cnpj ?? ""));
  registrar("ficha sem cache", /no-store/.test(ficha.headers.get("cache-control") ?? ""));
  registrar("ficha traz a proposta do robo (sem hash)", (ficha.json?.propostas ?? []).length === 1 && !JSON.stringify(ficha.json?.propostas).match(/[0-9a-f]{64}/));
  const legadoAntes = await vencedor.req("GET", `/api/piloto/casos/${X.id}/legado`);
  registrar("legado NAO aparece antes de decidir", legadoAntes.status === 409 && legadoAntes.json?.error?.code === "LEGADO_SO_APOS_DECISAO", `${legadoAntes.status} ${legadoAntes.json?.error?.code}`);
  const ampA = await A.req("POST", `/api/piloto/casos/${X.id}/ampliar`, { justificativa: "Conferencia do vinculo no processo original do e-TCM." });
  registrar("visao ampliada recusada a quem nao tem permissao", ampA.status === 403 && ampA.json?.error?.code === "AMPLIADO_NAO_AUTORIZADO", `${ampA.status} ${ampA.json?.error?.code}`);
  const ampCurta = await B.req("POST", `/api/piloto/casos/${X.id}/ampliar`, { justificativa: "curta" });
  registrar("visao ampliada exige justificativa", ampCurta.status === 400 && ampCurta.json?.error?.code === "JUSTIFICATIVA_OBRIGATORIA");
  const ampB = await B.req("POST", `/api/piloto/casos/${X.id}/ampliar`, { justificativa: "Ensaio tecnico: conferir que a visao ampliada fica registrada na trilha." });
  registrar("visao ampliada concedida com permissao + justificativa", ampB.status === 200 && ampB.json?.nivel === "AMPLIADO");

  // ------------------------------------------------- decisao, versao, idempotencia
  const evid = (ficha.json?.evidencias ?? []).slice(0, 2).map((e) => e.ref);
  const decisaoBase = {
    resultado: "CONFIRMAR_CORRECAO_PROPOSTA",
    relacao: "MESMO_ESTABELECIMENTO",
    justificativa: "Ensaio tecnico: cadastros com mesmo nome normalizado e vinculo por CNPJ na ficha.",
    evidenciasVistas: evid.length ? evid : ["ficha"],
    propoeValor: false,
    contradizEvidencia: false
  };
  const obsoleta = await vencedor.req("POST", `/api/curadoria/casos/${X.id}/decisao`, { ...decisaoBase, versaoCasoVista: X.versao }, { "Idempotency-Key": chave("obs") });
  registrar("decisao com versao OBSOLETA e recusada", obsoleta.status === 409 && obsoleta.json?.error?.code === "CONFLITO_VERSAO", `${obsoleta.status} ${obsoleta.json?.error?.code}`);
  const kDec = chave("dec");
  const d1 = await vencedor.req("POST", `/api/curadoria/casos/${X.id}/decisao`, { ...decisaoBase, versaoCasoVista: reserva.json.versao }, { "Idempotency-Key": kDec });
  registrar("primeira decisao -> AGUARDANDO_CONFERENCIA (dupla revisao obrigatoria)", d1.status === 200 && d1.json?.estadoNovo === "AGUARDANDO_CONFERENCIA", `${d1.status} ${d1.json?.estadoNovo ?? d1.json?.error?.code}`);
  const d1b = await vencedor.req("POST", `/api/curadoria/casos/${X.id}/decisao`, { ...decisaoBase, versaoCasoVista: reserva.json.versao }, { "Idempotency-Key": kDec });
  registrar("reenvio com a mesma chave devolve o desfecho original", d1b.status === 200 && d1b.json?.estadoNovo === "AGUARDANDO_CONFERENCIA");
  const d1c = await vencedor.req("POST", `/api/curadoria/casos/${X.id}/decisao`, { ...decisaoBase, resultado: "REJEITAR_SUSPEITA", relacao: null, versaoCasoVista: reserva.json.versao }, { "Idempotency-Key": kDec });
  registrar("mesma chave com decisao diferente e conflito", d1c.status === 409 && d1c.json?.error?.code === "IDEMPOTENCIA_CONFLITO");
  const auto = await vencedor.req("POST", `/api/curadoria/casos/${X.id}/assumir`);
  registrar("autor nao assume a propria conferencia", auto.status === 409 && auto.json?.error?.code === "SEGREGACAO_FUNCOES");

  // ------------------------------------------------- conferencia independente
  const rc = await perdedor.req("POST", `/api/curadoria/casos/${X.id}/assumir`);
  const det = await perdedor.req("GET", `/api/curadoria/casos/${X.id}`);
  registrar("conferente nao ve o 1o voto antes de decidir", det.json?.primeiroVotoOculto === true && (det.json?.decisoes ?? []).length === 0);
  const d2 = await perdedor.req(
    "POST",
    `/api/curadoria/casos/${X.id}/decisao`,
    { ...decisaoBase, justificativa: "Ensaio tecnico: conferencia independente pela mesma evidencia.", versaoCasoVista: rc.json?.versao },
    { "Idempotency-Key": chave("conf") }
  );
  registrar("conferencia concordante de OUTRA pessoa -> VALIDADO", d2.status === 200 && d2.json?.estadoNovo === "VALIDADO", `${d2.status} ${d2.json?.estadoNovo ?? d2.json?.error?.code}`);
  const legadoDepois = await vencedor.req("GET", `/api/piloto/casos/${X.id}/legado`);
  registrar("legado aparece depois de decidir, rotulado NAO HOMOLOGADO", legadoDepois.status === 200 && /LEGADO NAO HOMOLOGADO/.test(legadoDepois.json?.rotulo ?? ""));

  // ------------------------------------------------------ publicacao no piloto
  const casoX = await C.req("GET", `/api/curadoria/casos/${X.id}`);
  const kPub = chave("pub");
  const pub = await C.req("POST", `/api/curadoria/casos/${X.id}/publicacao`, { versaoCasoVista: casoX.json?.caso?.versao, motivo: "Ensaio tecnico: publicacao na camada do banco do piloto." }, { "Idempotency-Key": kPub });
  registrar("publicacao SO na camada curada do piloto", pub.status === 200 && pub.json?.estadoNovo === "PUBLICADO_NA_CAMADA_CURADA", `${pub.status} ${pub.json?.estadoNovo ?? pub.json?.error?.code}`);
  const pubRep = await C.req("POST", `/api/curadoria/casos/${X.id}/publicacao`, { versaoCasoVista: casoX.json?.caso?.versao, motivo: "Ensaio tecnico: publicacao na camada do banco do piloto." }, { "Idempotency-Key": kPub });
  registrar("reenvio da publicacao e idempotente", pubRep.status === 200 && pubRep.json?.repetida === true);
  const sim = await A.req("GET", `/api/piloto/casos/${X.id}/simulacao`);
  registrar("simulacao marcada SEM VALIDADE — PILOTO, sem numero ou assinatura", sim.status === 200 && sim.json?.marcaDagua === "SEM VALIDADE — PILOTO" && sim.json?.semValidade === true && !/assinatura|autenticidade|numero da certid/i.test(JSON.stringify(sim.json)));

  // -------------------------------------------------------------- reabertura
  const casoX2 = await C.req("GET", `/api/curadoria/casos/${X.id}`);
  const reab = await C.req("POST", `/api/curadoria/casos/${X.id}/reabertura`, { versaoCasoVista: casoX2.json?.caso?.versao, justificativa: "Ensaio tecnico: reabertura suspende a entidade publicada e preserva o historico." });
  registrar("reabertura suspende a publicacao e preserva historico", reab.status === 200 && reab.json?.entidadesSuspensas >= 1, `${reab.status} suspensas=${reab.json?.entidadesSuspensas}`);
  const hist = await C.req("GET", `/api/curadoria/casos/${X.id}/publicacoes`);
  registrar("historico mantem a publicacao revertida", (hist.json?.publicacoes ?? []).some((p) => p.revertidaEm !== null));

  // -------------------------------------------------- divergencia e adjudicacao
  const ay = await A.req("POST", `/api/curadoria/casos/${Y.id}/assumir`);
  const fy = await A.req("GET", `/api/piloto/casos/${Y.id}/ficha`);
  const evy = (fy.json?.evidencias ?? []).slice(0, 1).map((e) => e.ref);
  const dy1 = await A.req("POST", `/api/curadoria/casos/${Y.id}/decisao`, { ...decisaoBase, evidenciasVistas: evy.length ? evy : ["ficha"], versaoCasoVista: ay.json?.versao }, { "Idempotency-Key": chave("y1") });
  const by = await B.req("POST", `/api/curadoria/casos/${Y.id}/assumir`);
  const dy2 = await B.req(
    "POST",
    `/api/curadoria/casos/${Y.id}/decisao`,
    { resultado: "REJEITAR_SUSPEITA", relacao: "ENTIDADES_DISTINTAS", justificativa: "Ensaio tecnico: relacao divergente de proposito.", evidenciasVistas: evy.length ? evy : ["ficha"], propoeValor: false, contradizEvidencia: false, versaoCasoVista: by.json?.versao },
    { "Idempotency-Key": chave("y2") }
  );
  registrar("divergencia por relacao -> DIVERGENTE", dy1.json?.estadoNovo === "AGUARDANDO_CONFERENCIA" && dy2.json?.estadoNovo === "DIVERGENTE", `${dy1.json?.estadoNovo}/${dy2.json?.estadoNovo ?? dy2.json?.error?.code}`);
  const naoAdj = await A.req("POST", `/api/curadoria/casos/${Y.id}/assumir`);
  registrar("revisor nao adjudica", naoAdj.status === 403 || naoAdj.status === 409, `${naoAdj.status} ${naoAdj.json?.error?.code}`);
  const cy = await C.req("POST", `/api/curadoria/casos/${Y.id}/assumir`);
  const adj = await C.req(
    "POST",
    `/api/curadoria/casos/${Y.id}/decisao`,
    { resultado: "REJEITAR_SUSPEITA", relacao: "ENTIDADES_DISTINTAS", justificativa: "Ensaio tecnico: adjudicacao por responsavel autorizado.", evidenciasVistas: ["ficha"], propoeValor: false, contradizEvidencia: false, versaoCasoVista: cy.json?.versao },
    { "Idempotency-Key": chave("adj") }
  );
  registrar("adjudicacao por supervisor resolve a divergencia", adj.status === 200 && adj.json?.estadoNovo === "REJEITADO", `${adj.status} ${adj.json?.estadoNovo ?? adj.json?.error?.code}`);

  // ---------------------------------------------------- liberacao e IDOR
  const az = await A.req("POST", `/api/curadoria/casos/${Z.id}/assumir`);
  const idor = await B.req("POST", `/api/curadoria/casos/${Z.id}/decisao`, { ...decisaoBase, versaoCasoVista: az.json?.versao }, { "Idempotency-Key": chave("idor") });
  registrar("decidir caso reservado por outra pessoa e recusado", idor.status === 409 && idor.json?.error?.code === "RESERVA_DE_OUTRO_USUARIO", `${idor.status} ${idor.json?.error?.code}`);
  const lib = await A.req("POST", `/api/curadoria/casos/${Z.id}/liberar`);
  const zDepois = await A.req("GET", `/api/curadoria/casos/${Z.id}`);
  registrar("liberacao devolve o caso a NOVO sem dono", lib.status === 200 && zDepois.json?.caso?.estado === "NOVO" && zDepois.json?.caso?.reservadoPor === null);
  const admAssume = await admin.req("POST", `/api/curadoria/casos/${Z.id}/assumir`);
  registrar("admin tecnico nao assume nem decide caso", admAssume.status === 403 || admAssume.status === 409, `${admAssume.status} ${admAssume.json?.error?.code}`);

  // ------------------------------------------------------ inventario de acessos
  const ac = await C.req("GET", `/api/piloto/casos/${X.id}/acessos`);
  const acoes = new Set((ac.json?.acessos ?? []).map((a) => a.acao));
  registrar("inventario de quem acessou o caso (ficha, ampliada, legado, simulacao)", ["VER_FICHA", "VER_AMPLIADO", "VER_LEGADO", "VER_SIMULACAO"].every((x) => acoes.has(x)), [...acoes].join(","));
  const acA = await A.req("GET", `/api/piloto/casos/${X.id}/acessos`);
  registrar("revisor nao ve o inventario de acessos", acA.status === 403);

  // --------------------------------------------------------- superficie HTTP
  const emissao = await A.req("POST", "/api/public/certidoes/pj/consultar", { criterio: "nome", valor: "teste" });
  registrar("emissao recusada mesmo autenticado", emissao.status === 403 && emissao.json?.error?.code === "EMISSAO_DESABILITADA_NO_PILOTO");
}

await main().catch((e) => registrar("execucao", false, e instanceof Error ? e.message : String(e)));
const falhas = resultados.filter((r) => !r.ok).length;
console.log(`RESULTADO fluxo-piloto-real ${resultados.length - falhas}/${resultados.length}`);
if (SAIDA) fs.writeFileSync(SAIDA, JSON.stringify({ geradoEm: new Date().toISOString(), base: BASE, resultados }, null, 2));
if (falhas > 0) process.exitCode = 2;
