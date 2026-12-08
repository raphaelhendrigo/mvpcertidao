/**
 * FLUXO DO PILOTO, ponta a ponta, pela API HTTP da instância isolada (8099).
 *
 * O que ele exercita, e por que cada passo importa:
 *   - provisionamento dos DOIS servidores da CP pela aplicação (P02);
 *   - um terceiro usuário sem competência (P04);
 *   - primeira decisão, segregação e conferência por outra pessoa (P17);
 *   - reenvio idempotente e chave reusada com payload diferente (P18);
 *   - revogação durante sessão ativa (P02);
 *   - IDOR: usar o id de outro usuário no corpo (P-segurança).
 *
 * Nenhuma credencial real é usada. As senhas são geradas pelo servidor.
 */

const BASE = "http://localhost:8099";
const resultados = [];

function registrar(nome, ok, detalhe = "") {
  resultados.push({ nome, ok, detalhe });
  console.log(`${ok ? "  OK  " : " FALHA"} | ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
}

class Sessao {
  constructor(rotulo) {
    this.rotulo = rotulo;
    this.cookie = null;
  }

  async req(metodo, caminho, corpo, extras = {}) {
    const headers = { ...extras };
    if (corpo !== undefined) headers["Content-Type"] = "application/json";
    if (this.cookie) headers.Cookie = this.cookie;
    // Origem declarada: o guarda de CSRF compara com APP_BASE_URL.
    headers.Origin = BASE;

    const r = await fetch(`${BASE}${caminho}`, {
      method: metodo,
      headers,
      body: corpo === undefined ? undefined : JSON.stringify(corpo)
    });
    const set = r.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    let json = null;
    try {
      json = await r.json();
    } catch {
      json = null;
    }
    return { status: r.status, json };
  }

  async login(username, senha) {
    const r = await this.req("POST", "/api/auth/login", { username, password: senha });
    return r;
  }
}

function chave(prefixo) {
  return `${prefixo}-${Math.random().toString(36).slice(2, 14)}`;
}

async function main() {
  const admin = new Sessao("admin");
  const entrada = await admin.login("admin.piloto", "senha-inicial-do-laboratorio-2026");
  registrar("admin entra no sistema", entrada.status === 200, `status=${entrada.status}`);
  if (entrada.status !== 200) return;

  // ------------------------------------------------------------ provisionar
  const criados = {};
  for (const [apelido, perfis] of [
    ["servidor.um", ["revisor_cp", "conferente_cp"]],
    ["servidor.dois", ["revisor_cp", "conferente_cp"]],
    ["supervisor.cp", ["revisor_cp", "conferente_cp", "supervisor_cp"]],
    ["estagiario.sem.perfil", ["auditor"]]
  ]) {
    const r = await admin.req(
      "POST",
      "/api/curadoria/provisionamento",
      {
        username: apelido,
        papelLegado: "analista",
        perfisCuradoria: perfis,
        podeVerCnpjIntegral: false,
        vincularUsuarioExistente: false
      },
      { "Idempotency-Key": chave("prov") }
    );
    const ok = r.status === 200 && r.json?.estadoProjecao === "ATIVO";
    registrar(
      `provisionamento de ${apelido} pela aplicacao`,
      ok,
      ok ? `principal=${r.json.principalUserId} perfis=${r.json.perfisAplicados.join(",")}` : JSON.stringify(r.json)
    );
    if (ok) criados[apelido] = { senha: r.json.senhaInicial, origemUserId: r.json.origemUserId };
  }

  registrar(
    "a senha inicial e devolvida UMA vez e nao e vazia",
    Object.values(criados).every((c) => typeof c.senha === "string" && c.senha.length === 20),
    `tamanhos=${Object.values(criados).map((c) => c.senha?.length).join(",")}`
  );

  // Reenvio idempotente do provisionamento.
  const chaveFixa = chave("prov-fixa");
  const p1 = await admin.req(
    "POST",
    "/api/curadoria/provisionamento",
    {
      username: "servidor.tres",
      papelLegado: "analista",
      perfisCuradoria: ["auditor"],
      podeVerCnpjIntegral: false,
      vincularUsuarioExistente: false
    },
    { "Idempotency-Key": chaveFixa }
  );
  const p2 = await admin.req(
    "POST",
    "/api/curadoria/provisionamento",
    {
      username: "servidor.tres",
      papelLegado: "analista",
      perfisCuradoria: ["auditor"],
      podeVerCnpjIntegral: false,
      vincularUsuarioExistente: false
    },
    { "Idempotency-Key": chaveFixa }
  );
  registrar(
    "reenvio do provisionamento com a MESMA chave nao duplica",
    p2.status === 200 && p2.json?.repetida === true && p2.json?.origemUserId === p1.json?.origemUserId,
    `repetida=${p2.json?.repetida}`
  );
  registrar(
    "o reenvio NAO devolve a senha de novo",
    p2.json?.senhaInicial === null,
    `senhaInicial=${String(p2.json?.senhaInicial)}`
  );

  // Autoconcessao.
  const auto = await admin.req(
    "POST",
    "/api/curadoria/provisionamento",
    {
      username: "admin.piloto",
      papelLegado: "admin",
      perfisCuradoria: ["supervisor_cp"],
      podeVerCnpjIntegral: true,
      vincularUsuarioExistente: true
    },
    { "Idempotency-Key": chave("auto") }
  );
  registrar(
    "o admin NAO concede competencia negocial a si mesmo",
    auto.status === 403 && auto.json?.error?.code === "AUTOCONCESSAO_VEDADA",
    `${auto.status} ${auto.json?.error?.code}`
  );

  // Nome repetido sem declaracao.
  const repetido = await admin.req(
    "POST",
    "/api/curadoria/provisionamento",
    {
      username: "servidor.um",
      papelLegado: "analista",
      perfisCuradoria: ["revisor_cp"],
      podeVerCnpjIntegral: false,
      vincularUsuarioExistente: false
    },
    { "Idempotency-Key": chave("rep") }
  );
  registrar(
    "nome ja existente sem declaracao explicita e recusado",
    repetido.status === 409 && repetido.json?.error?.code === "USUARIO_JA_EXISTE",
    `${repetido.status} ${repetido.json?.error?.code}`
  );

  // --------------------------------------------------- troca de senha forcada
  const um = new Sessao("um");
  const loginUm = await um.login("servidor.um", criados["servidor.um"].senha);
  registrar(
    "servidor.um entra com a senha inicial e vem marcado para troca",
    loginUm.status === 200 && loginUm.json?.user?.deveTrocarSenha === true,
    `deveTrocarSenha=${loginUm.json?.user?.deveTrocarSenha}`
  );

  const senhaUm = "frase-longa-do-servidor-um-2026";
  const troca = await um.req("POST", "/api/auth/senha", {
    senhaAtual: criados["servidor.um"].senha,
    senhaNova: senhaUm
  });
  registrar("servidor.um define a propria senha", troca.status === 200, `status=${troca.status}`);

  const depoisDaTroca = await um.req("GET", "/api/curadoria/situacao");
  registrar(
    "a troca de senha encerra a sessao anterior",
    depoisDaTroca.status === 401,
    `status=${depoisDaTroca.status}`
  );

  const um2 = new Sessao("um2");
  const reentrada = await um2.login("servidor.um", senhaUm);
  registrar(
    "servidor.um volta com a senha nova e sem marca de troca",
    reentrada.status === 200 && reentrada.json?.user?.deveTrocarSenha === false,
    `deveTrocarSenha=${reentrada.json?.user?.deveTrocarSenha}`
  );

  const dois = new Sessao("dois");
  const senhaDois = "frase-longa-do-servidor-dois-2026";
  await dois.login("servidor.dois", criados["servidor.dois"].senha);
  await dois.req("POST", "/api/auth/senha", {
    senhaAtual: criados["servidor.dois"].senha,
    senhaNova: senhaDois
  });
  const dois2 = new Sessao("dois2");
  await dois2.login("servidor.dois", senhaDois);

  const semPerfil = new Sessao("sem-perfil");
  const senhaSem = "frase-longa-do-estagiario-2026";
  await semPerfil.login("estagiario.sem.perfil", criados["estagiario.sem.perfil"].senha);
  await semPerfil.req("POST", "/api/auth/senha", {
    senhaAtual: criados["estagiario.sem.perfil"].senha,
    senhaNova: senhaSem
  });
  const semPerfil2 = new Sessao("sem-perfil2");
  await semPerfil2.login("estagiario.sem.perfil", senhaSem);

  // ------------------------------------------------------------- capacidades
  const situacaoUm = await um2.req("GET", "/api/curadoria/situacao");
  registrar(
    "servidor.um esta provisionado e tem capacidade de decidir",
    situacaoUm.json?.provisionado === true &&
      situacaoUm.json?.sujeito?.capacidades?.includes("curadoria.decisao.registrar"),
    `perfis=${situacaoUm.json?.sujeito?.perfis?.join(",")}`
  );

  const situacaoSem = await semPerfil2.req("GET", "/api/curadoria/situacao");
  registrar(
    "o usuario auditor NAO tem capacidade de decidir",
    !situacaoSem.json?.sujeito?.capacidades?.includes("curadoria.decisao.registrar"),
    `capacidades=${situacaoSem.json?.sujeito?.capacidades?.join(",")}`
  );

  const provPeloSemPerfil = await semPerfil2.req("GET", "/api/curadoria/provisionamento");
  registrar(
    "quem nao e admin nao lista o provisionamento (403 do SERVIDOR)",
    provPeloSemPerfil.status === 403,
    `status=${provPeloSemPerfil.status}`
  );

  // ------------------------------------------------------------------- fluxo
  const fila = await um2.req("GET", "/api/curadoria/casos?fila=INVESTIGACAO_REGRA&pagina=1&tamanhoPagina=25");
  registrar(
    "a fila de treino tem casos sinteticos",
    fila.status === 200 && (fila.json?.total ?? 0) > 0,
    `total=${fila.json?.total}`
  );
  if (!fila.json?.itens?.length) {
    imprimirResumo();
    return;
  }

  const caso = fila.json.itens.find((c) => c.estado === "NOVO") ?? fila.json.itens[0];

  const assumir = await um2.req("POST", `/api/curadoria/casos/${caso.id}/assumir`);
  registrar("servidor.um assume o caso", assumir.status === 200, `status=${assumir.status}`);

  const decisaoBase = {
    resultado: "CONFIRMAR_CORRECAO_PROPOSTA",
    relacao: "MESMO_ESTABELECIMENTO",
    justificativa: "Conferido no processo sintetico do treinamento, com o identificador impresso.",
    evidenciasVistas: ["TREINO fls. 12"],
    propoeValor: false,
    contradizEvidencia: false
  };

  const chaveDecisao = chave("dec");
  const primeira = await um2.req(
    "POST",
    `/api/curadoria/casos/${caso.id}/decisao`,
    { ...decisaoBase, versaoCasoVista: assumir.json.versao },
    { "Idempotency-Key": chaveDecisao }
  );
  registrar(
    "primeira decisao leva a AGUARDANDO_CONFERENCIA",
    primeira.status === 200 && primeira.json?.estadoNovo === "AGUARDANDO_CONFERENCIA",
    `${primeira.status} ${primeira.json?.estadoNovo ?? primeira.json?.error?.code}`
  );

  const reenvio = await um2.req(
    "POST",
    `/api/curadoria/casos/${caso.id}/decisao`,
    { ...decisaoBase, versaoCasoVista: assumir.json.versao },
    { "Idempotency-Key": chaveDecisao }
  );
  registrar(
    "REENVIO com a mesma chave devolve o desfecho original",
    reenvio.status === 200 && reenvio.json?.estadoNovo === "AGUARDANDO_CONFERENCIA",
    reenvio.json?.explicacao ?? ""
  );

  const chaveReusada = await um2.req(
    "POST",
    `/api/curadoria/casos/${caso.id}/decisao`,
    { ...decisaoBase, resultado: "REJEITAR_SUSPEITA", versaoCasoVista: assumir.json.versao },
    { "Idempotency-Key": chaveDecisao }
  );
  registrar(
    "chave reusada com decisao DIFERENTE e conflito",
    chaveReusada.status === 409 && chaveReusada.json?.error?.code === "IDEMPOTENCIA_CONFLITO",
    `${chaveReusada.status} ${chaveReusada.json?.error?.code}`
  );

  const autoConferencia = await um2.req("POST", `/api/curadoria/casos/${caso.id}/assumir`);
  registrar(
    "o autor da 1a decisao nem consegue ASSUMIR a conferencia",
    autoConferencia.status === 409 && autoConferencia.json?.error?.code === "SEGREGACAO_FUNCOES",
    `${autoConferencia.status} ${autoConferencia.json?.error?.code}`
  );

  const assumirDois = await dois2.req("POST", `/api/curadoria/casos/${caso.id}/assumir`);
  registrar("servidor.dois assume a conferencia", assumirDois.status === 200, `status=${assumirDois.status}`);

  const conferencia = await dois2.req(
    "POST",
    `/api/curadoria/casos/${caso.id}/decisao`,
    {
      ...decisaoBase,
      justificativa: "Confirmo pela mesma evidencia documental do processo sintetico.",
      versaoCasoVista: assumirDois.json.versao
    },
    { "Idempotency-Key": chave("conf") }
  );
  registrar(
    "conferencia de OUTRA pessoa leva a VALIDADO",
    conferencia.status === 200 && conferencia.json?.estadoNovo === "VALIDADO",
    `${conferencia.status} ${conferencia.json?.estadoNovo ?? conferencia.json?.error?.code}`
  );

  // A fila de treino NAO publica.
  const publicarTreino = await dois2.req(
    "POST",
    `/api/curadoria/casos/${caso.id}/publicacao`,
    { versaoCasoVista: conferencia.json?.versao ?? "", motivo: "Tentativa de publicar caso de treino." },
    { "Idempotency-Key": chave("pub") }
  );
  registrar(
    "a fila de TREINO nao publica na camada curada",
    publicarTreino.status === 403 || publicarTreino.status === 409,
    `${publicarTreino.status} ${publicarTreino.json?.error?.code}`
  );

  // ---------------------------------------------------------------- IDOR
  const outroCaso = fila.json.itens.find((c) => c.id !== caso.id);
  if (outroCaso) {
    const reservaAlheia = await um2.req("POST", `/api/curadoria/casos/${outroCaso.id}/assumir`);
    const decisaoSemReserva = await dois2.req(
      "POST",
      `/api/curadoria/casos/${outroCaso.id}/decisao`,
      { ...decisaoBase, versaoCasoVista: reservaAlheia.json?.versao ?? "0x0000000000000001" },
      { "Idempotency-Key": chave("idor") }
    );
    registrar(
      "decidir sobre caso reservado por OUTRA pessoa e recusado",
      decisaoSemReserva.status === 409 &&
        decisaoSemReserva.json?.error?.code === "RESERVA_DE_OUTRO_USUARIO",
      `${decisaoSemReserva.status} ${decisaoSemReserva.json?.error?.code}`
    );
  }

  const corpoComAtor = await dois2.req(
    "POST",
    "/api/curadoria/provisionamento",
    {
      username: "invasor.tentativa",
      papelLegado: "analista",
      perfisCuradoria: ["supervisor_cp"],
      podeVerCnpjIntegral: true,
      vincularUsuarioExistente: false,
      atorOrigemUserId: 1
    },
    { "Idempotency-Key": chave("idor2") }
  );
  registrar(
    "declarar outro ator no corpo nao concede acesso administrativo",
    corpoComAtor.status === 403,
    `status=${corpoComAtor.status}`
  );

  // ------------------------------------------------------------- indicadores
  const indicadores = await um2.req("GET", "/api/curadoria/indicadores?fila=INVESTIGACAO_REGRA");
  registrar(
    "indicadores respondem para quem tem acesso a fila",
    indicadores.status === 200 && Array.isArray(indicadores.json?.painel?.indicadores),
    `indicadores=${indicadores.json?.painel?.indicadores?.length}`
  );
  const naoCalculavel = (indicadores.json?.painel?.indicadores ?? []).filter(
    (i) => i.percentual && i.percentual.calculavel === false
  );
  registrar(
    "indicadores sem denominador saem como NAO CALCULAVEL, e nao 100%",
    naoCalculavel.every((i) => typeof i.percentual.motivo === "string" && i.percentual.motivo.length > 0),
    `nao calculaveis=${naoCalculavel.length}`
  );

  // -------------------------------------------------------------- revogacao
  const revog = await admin.req(
    "POST",
    "/api/curadoria/provisionamento/revogar",
    {
      origemUserId: criados["servidor.dois"].origemUserId,
      perfis: ["revisor_cp", "conferente_cp"],
      motivo: "Encerramento do piloto em 18/09/2026.",
      desabilitarAcesso: false
    },
    { "Idempotency-Key": chave("rev") }
  );
  registrar(
    "revogacao da competencia de servidor.dois",
    revog.status === 200 && revog.json?.revogados?.length === 2,
    `revogados=${revog.json?.revogados?.join(",")}`
  );

  // A SESSAO CONTINUA ABERTA. A capacidade e que some.
  const situacaoDepois = await dois2.req("GET", "/api/curadoria/situacao");
  registrar(
    "com a sessao ainda aberta, a capacidade de decidir SOME",
    !situacaoDepois.json?.sujeito?.capacidades?.includes("curadoria.decisao.registrar"),
    `capacidades=${situacaoDepois.json?.sujeito?.capacidades?.join(",") || "(nenhuma de decisao)"}`
  );

  const tentaDecidir = await dois2.req(
    "POST",
    `/api/curadoria/casos/${caso.id}/assumir`
  );
  registrar(
    "revogado nao assume caso novo, mesmo com a sessao aberta",
    tentaDecidir.status === 403 || tentaDecidir.status === 409,
    `${tentaDecidir.status} ${tentaDecidir.json?.error?.code}`
  );

  const decisoesPreservadas = await um2.req("GET", `/api/curadoria/casos/${caso.id}`);
  registrar(
    "as decisoes de quem foi revogado PERMANECEM na trilha",
    (decisoesPreservadas.json?.decisoes?.length ?? 0) >= 2,
    `decisoes=${decisoesPreservadas.json?.decisoes?.length}`
  );

  // ------------------------------------------------------- desabilitar acesso
  const desab = await admin.req(
    "POST",
    "/api/curadoria/provisionamento/revogar",
    {
      origemUserId: criados["estagiario.sem.perfil"].origemUserId,
      perfis: ["auditor"],
      motivo: "Fim do estagio em 18/09/2026.",
      desabilitarAcesso: true
    },
    { "Idempotency-Key": chave("desab") }
  );
  registrar(
    "desabilitar o acesso encerra as sessoes",
    desab.status === 200 && desab.json?.acessoDesabilitado === true,
    `sessoes encerradas=${desab.json?.sessoesEncerradas}`
  );

  const loginDesabilitado = await new Sessao("x").login("estagiario.sem.perfil", senhaSem);
  registrar(
    "usuario desabilitado nao entra, e o codigo diz por que",
    loginDesabilitado.status === 403 && loginDesabilitado.json?.error?.code === "USUARIO_DESABILITADO",
    `${loginDesabilitado.status} ${loginDesabilitado.json?.error?.code}`
  );

  /**
   * O LIMITE DE TENTATIVAS DE LOGIN EXISTE E DISPARA.
   *
   * Fica por ULTIMO de proposito: ele derruba as tentativas seguintes por
   * cinco minutos, e a primeira versao deste roteiro esbarrou nele no meio do
   * fluxo. A instancia de laboratorio roda com o teto elevado
   * (`RATE_LIMIT_LOGIN_MAX`) para que o roteiro complete; esta checagem exaure o
   * teto de proposito, para provar que o limitador esta ligado de verdade.
   */
  let bateuNoLimite = false;
  for (let i = 0; i < 60 && !bateuNoLimite; i += 1) {
    const r = await new Sessao("forca-bruta").login("servidor.um", "senha-errada-de-proposito");
    if (r.status === 429) bateuNoLimite = true;
  }
  registrar(
    "o limitador de tentativas de login dispara (forca bruta barrada)",
    bateuNoLimite,
    bateuNoLimite ? "429 RATE_LIMITED" : "NAO DISPAROU em 60 tentativas"
  );

  imprimirResumo();
}

function imprimirResumo() {
  const falhas = resultados.filter((r) => !r.ok);
  console.log(`\n[piloto] ${resultados.length - falhas.length}/${resultados.length} verificacoes OK.`);
  if (falhas.length > 0) {
    console.error(`[piloto] FALHARAM: ${falhas.map((f) => f.nome).join(" | ")}`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error("[piloto] ERRO:", e);
  process.exitCode = 1;
});
