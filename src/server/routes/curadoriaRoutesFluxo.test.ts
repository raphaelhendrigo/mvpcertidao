/**
 * FLUXO DA CURADORIA PELA CAMADA HTTP, com dois usuários e um sem permissão.
 *
 * POR QUE ESTE ARQUIVO EXISTE: `curadoriaRoutes.test.ts` roda com o módulo
 * DESABILITADO, então verifica apenas o caminho 503 e a ausência do texto
 * `requireRole`. Nenhum teste chegava a exercitar, por HTTP:
 *
 *   - autorização por capacidade (quem não tem perfil não decide);
 *   - segregação de funções por OBJETO (ninguém confere a própria decisão);
 *   - a rodada derivada do ESTADO, ignorando o que o cliente declara;
 *   - reserva de terceiro (o equivalente a IDOR neste domínio);
 *   - idempotência ponta a ponta;
 *   - cegamento da amostra-ouro feito no SERVIDOR.
 *
 * "Zero `requireRole`" não prova nenhuma dessas coisas — é o que o arquivo
 * anterior media. Aqui o motor SQL é substituído por `ProviderFalsoCuradoria`;
 * rota, serviço, domínio e repositório são os de produção.
 */

import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "../auth/rbac";
import { AppError } from "../utils/errors";
import { BancoFalsoCuradoria, ProviderFalsoCuradoria } from "../domain/curadoria/bancoFalsoCuradoria";
import { curadoriaRoutes } from "./curadoriaRoutes";

const banco = new BancoFalsoCuradoria();

vi.mock("../domain/curadoria/curadoriaProvider", () => ({
  obterProviderCuradoria: async () => ({ disponivel: true, provider: provedorAtual }),
  fecharProviderCuradoria: async () => {}
}));

// `vi.mock` e icado acima dos imports, entao a rota ja nasce com o provider
// falso. A fabrica so LE `provedorAtual` quando chamada, ja no teste.
let provedorAtual: ProviderFalsoCuradoria;

const CASO = "11111111-1111-4111-8111-111111111111";
const CASO_OURO = "22222222-2222-4222-8222-222222222222";

/** Os dois servidores da CP e um terceiro sem perfil de curadoria. */
const REVISOR_A: AuthUser = {
  id: 11, username: "servidor.a", role: "analista", canViewFullCnpj: false, ativo: true, deveTrocarSenha: false
};
const REVISOR_B: AuthUser = {
  id: 12, username: "servidor.b", role: "analista", canViewFullCnpj: false, ativo: true, deveTrocarSenha: false
};
const SEM_PERFIL: AuthUser = {
  id: 13, username: "curioso", role: "analista", canViewFullCnpj: false, ativo: true, deveTrocarSenha: false
};
const ADMIN_TECNICO: AuthUser = {
  id: 14, username: "ti", role: "admin", canViewFullCnpj: true, ativo: true, deveTrocarSenha: false
};
/**
 * PRINCIPAIS com id DIFERENTE do id de sessao (ADR-022).
 *
 * De proposito: antes desta rodada os dois numeros coincidiam por efeito
 * colateral do `IDENTITY_INSERT` da migracao *shadow*, e um teste que
 * repetisse a coincidencia nao provaria que a resolucao do principal funciona.
 * Aqui `servidor.a` autentica como 11 e decide como 911.
 */
const PRINCIPAL_A = 911;
const PRINCIPAL_B = 912;
const PRINCIPAL_SEM_PERFIL = 913;
const PRINCIPAL_ADMIN = 914;

let app: FastifyInstance | null = null;

async function montar(user: AuthUser): Promise<FastifyInstance> {
  const instancia = Fastify({ logger: false });
  instancia.decorateRequest("user", undefined);
  instancia.decorateRequest("auditContext", undefined);
  instancia.addHook("onRequest", async (request) => {
    (request as { user?: AuthUser }).user = user;
  });
  instancia.setErrorHandler((erro: unknown, _request, reply) => {
    if (erro instanceof AppError) {
      return reply.code(erro.statusCode).send({ error: { code: erro.code, message: erro.message } });
    }
    const info = erro as { statusCode?: number; name?: string; message?: string };
    if (info.name === "ZodError" || info.statusCode === 400) {
      return reply.code(400).send({ error: { code: "VALIDACAO", message: "Entrada invalida." } });
    }
    return reply.code(500).send({ error: { code: "INTERNO", message: String(info.message ?? "") } });
  });
  await instancia.register(curadoriaRoutes);
  await instancia.ready();
  app = instancia;
  return instancia;
}

type CorpoDecisao = Record<string, unknown>;

async function decidirHttp(
  user: AuthUser,
  casoId: string,
  corpo: CorpoDecisao,
  chave = `idem-${Math.random().toString(36).slice(2, 12)}`
) {
  const instancia = await montar(user);
  const r = await instancia.inject({
    method: "POST",
    url: `/api/curadoria/casos/${casoId}/decisao`,
    headers: { "idempotency-key": chave },
    payload: corpo
  });
  await instancia.close();
  app = null;
  return r;
}

async function assumirHttp(user: AuthUser, casoId: string) {
  const instancia = await montar(user);
  const r = await instancia.inject({ method: "POST", url: `/api/curadoria/casos/${casoId}/assumir` });
  await instancia.close();
  app = null;
  return r;
}

const DECISAO_BASE = {
  resultado: "CONFIRMAR_CORRECAO_PROPOSTA",
  relacao: "MESMO_ESTABELECIMENTO",
  justificativa: "Conferido no processo TC/000123/2019, fls. 12, com o CNPJ impresso.",
  evidenciasVistas: ["TC/000123/2019 fls. 12"],
  propoeValor: false,
  contradizEvidencia: false
};

beforeEach(() => {
  banco.casos = [];
  banco.decisoes = [];
  banco.propostas = [];
  banco.eventos = [];
  banco.idempotencia = new Map();
  banco.perfis = new Map();
  banco.usuarios = new Map();
  banco.principais = new Map();
  // Todos estao PROJETADOS no banco da curadoria: o que distingue os quatro e o
  // PERFIL, nao o provisionamento. O caso "projetado e sem perfil" e o de
  // SEM_PERFIL; o de "nao projetado" tem teste proprio.
  banco.provisionar(REVISOR_A.id, REVISOR_A.username, ["revisor_cp", "conferente_cp"], PRINCIPAL_A);
  banco.provisionar(REVISOR_B.id, REVISOR_B.username, ["revisor_cp", "conferente_cp"], PRINCIPAL_B);
  banco.provisionar(SEM_PERFIL.id, SEM_PERFIL.username, [], PRINCIPAL_SEM_PERFIL);
  banco.provisionar(ADMIN_TECNICO.id, ADMIN_TECNICO.username, [], PRINCIPAL_ADMIN);
  banco.novoCaso({ id: CASO, fila: "OPERACAO", estado: "NOVO", afeta_certidao: true });
  banco.novoCaso({ id: CASO_OURO, fila: "AMOSTRA_OURO", estado: "NOVO", afeta_certidao: true });
  provedorAtual = new ProviderFalsoCuradoria(banco);
});

afterEach(async () => {
  await app?.close();
  app = null;
});

describe("curadoria HTTP — os dois servidores concluem o ciclo", () => {
  it("A assume, A decide, B assume, B confere: o caso chega a VALIDADO", async () => {
    expect((await assumirHttp(REVISOR_A, CASO)).statusCode).toBe(200);

    const primeira = await decidirHttp(REVISOR_A, CASO, {
      ...DECISAO_BASE,
      versaoCasoVista: banco.tokenDe(CASO)
    });
    expect(primeira.statusCode, primeira.body).toBe(200);
    expect(primeira.json().estadoNovo).toBe("AGUARDANDO_CONFERENCIA");

    expect((await assumirHttp(REVISOR_B, CASO)).statusCode).toBe(200);

    const conferencia = await decidirHttp(REVISOR_B, CASO, {
      ...DECISAO_BASE,
      justificativa: "Confirmo pela mesma evidencia documental do processo.",
      versaoCasoVista: banco.tokenDe(CASO)
    });
    expect(conferencia.statusCode, conferencia.body).toBe(200);
    expect(conferencia.json().estadoNovo).toBe("VALIDADO");

    // A trilha registra as DUAS decisoes, com autores distintos — e os autores
    // sao os PRINCIPAIS, nao os ids de sessao (ADR-022).
    expect(banco.decisoes.map((d) => d.autor_user_id).sort()).toEqual([PRINCIPAL_A, PRINCIPAL_B]);
    expect(banco.eventos).toHaveLength(2);
    expect(banco.eventos.every((e) => e.ator_user_id !== null)).toBe(true);
  });

  it("o autor da primeira decisao NAO confere o proprio caso, pelo HTTP", async () => {
    await assumirHttp(REVISOR_A, CASO);
    await decidirHttp(REVISOR_A, CASO, { ...DECISAO_BASE, versaoCasoVista: banco.tokenDe(CASO) });

    // Nem consegue assumir a rodada seguinte...
    const assumir = await assumirHttp(REVISOR_A, CASO);
    expect(assumir.statusCode).toBe(409);
    expect(assumir.json().error.code).toBe("SEGREGACAO_FUNCOES");

    // ...nem decidir.
    const conferir = await decidirHttp(REVISOR_A, CASO, {
      ...DECISAO_BASE,
      versaoCasoVista: banco.tokenDe(CASO)
    });
    expect(conferir.statusCode).toBe(409);
    expect(conferir.json().error.code).toBe("SEGREGACAO_FUNCOES");
    expect(banco.decisoes).toHaveLength(1);
  });
});

describe("curadoria HTTP — autorizacao por capacidade", () => {
  it("usuario sem perfil de curadoria le a fila mas nao assume nem decide", async () => {
    const instancia = await montar(SEM_PERFIL);
    const fila = await instancia.inject({ method: "GET", url: "/api/curadoria/casos?fila=OPERACAO" });
    expect(fila.statusCode).toBe(200); // `auditor` derivado: leitura sim.
    await instancia.close();
    app = null;

    const assumir = await assumirHttp(SEM_PERFIL, CASO);
    expect(assumir.statusCode).toBe(403);
    expect(assumir.json().error.code).toBe("CAPACIDADE_AUSENTE");

    // Isola a checagem de CAPACIDADE: o caso e colocado em EM_ANALISE e
    // reservado por ele (situacao que a rota nunca concederia), para que a
    // recusa nao venha de "estado sem rodada" nem de "reserva de outro".
    const caso = banco.casos.find((c) => c.id === CASO)!;
    caso.estado = "EM_ANALISE";
    caso.reservado_por = PRINCIPAL_SEM_PERFIL;
    caso.reservado_ate = new Date(Date.now() + 600_000).toISOString();

    const decidir = await decidirHttp(SEM_PERFIL, CASO, {
      ...DECISAO_BASE,
      versaoCasoVista: banco.tokenDe(CASO)
    });
    expect(decidir.statusCode, decidir.body).toBe(403);
    expect(decidir.json().error.code).toBe("CAPACIDADE_AUSENTE");
    expect(banco.decisoes).toHaveLength(0);
  });

  it("admin tecnico tem privilegio tecnico e NAO tem competencia de decidir", async () => {
    const assumir = await assumirHttp(ADMIN_TECNICO, CASO);
    expect(assumir.statusCode).toBe(403);
    expect(assumir.json().error.code).toBe("CAPACIDADE_AUSENTE");

    const publicar = await (await montar(ADMIN_TECNICO)).inject({
      method: "GET",
      url: `/api/curadoria/casos/${CASO}/publicacao`
    });
    expect(publicar.statusCode).toBe(403);
  });

  it("decidir em caso reservado por OUTRA pessoa e recusado", async () => {
    await assumirHttp(REVISOR_A, CASO);
    const r = await decidirHttp(REVISOR_B, CASO, {
      ...DECISAO_BASE,
      versaoCasoVista: banco.tokenDe(CASO)
    });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe("RESERVA_DE_OUTRO_USUARIO");
    expect(banco.decisoes).toHaveLength(0);
  });
});

describe("curadoria HTTP — o cliente nao declara quem e nem em que rodada esta", () => {
  it("a rodada enviada no corpo e ignorada: quem manda e o estado do caso", async () => {
    await assumirHttp(REVISOR_A, CASO);
    await decidirHttp(REVISOR_A, CASO, { ...DECISAO_BASE, versaoCasoVista: banco.tokenDe(CASO) });
    await assumirHttp(REVISOR_B, CASO);

    // B envia `rodada: "PRIMEIRA"` de proposito. O servidor grava CONFERENCIA.
    const r = await decidirHttp(REVISOR_B, CASO, {
      ...DECISAO_BASE,
      rodada: "PRIMEIRA",
      justificativa: "Confirmo pela mesma evidencia documental do processo.",
      versaoCasoVista: banco.tokenDe(CASO)
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(banco.decisoes.map((d) => d.rodada)).toEqual(["PRIMEIRA", "CONFERENCIA"]);
  });

  it("o autor vem da sessao: `autorUsuarioId` no corpo nao troca o autor", async () => {
    await assumirHttp(REVISOR_A, CASO);
    const r = await decidirHttp(REVISOR_A, CASO, {
      ...DECISAO_BASE,
      autorUsuarioId: REVISOR_B.id,
      usuarioId: REVISOR_B.id,
      principalUserId: PRINCIPAL_B,
      versaoCasoVista: banco.tokenDe(CASO)
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(banco.decisoes[0].autor_user_id).toBe(PRINCIPAL_A);
  });

  it("estado e prioridade enviados pelo cliente nao alteram o caso", async () => {
    await assumirHttp(REVISOR_A, CASO);
    await decidirHttp(REVISOR_A, CASO, {
      ...DECISAO_BASE,
      estado: "PUBLICADO_NA_CAMADA_CURADA",
      estadoAlvo: "VALIDADO",
      prioridade: 100,
      versaoCasoVista: banco.tokenDe(CASO)
    });
    const caso = banco.casos.find((c) => c.id === CASO)!;
    expect(caso.estado).toBe("AGUARDANDO_CONFERENCIA");
    expect(caso.prioridade).toBe(50);
  });
});

describe("curadoria HTTP — idempotencia e concorrencia", () => {
  it("decisao sem Idempotency-Key e recusada com codigo proprio", async () => {
    await assumirHttp(REVISOR_A, CASO);
    const instancia = await montar(REVISOR_A);
    const r = await instancia.inject({
      method: "POST",
      url: `/api/curadoria/casos/${CASO}/decisao`,
      payload: { ...DECISAO_BASE, versaoCasoVista: banco.tokenDe(CASO) }
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("IDEMPOTENCY_KEY_OBRIGATORIA");
    expect(banco.decisoes).toHaveLength(0);
  });

  it("o REENVIO com a mesma chave devolve o mesmo desfecho e nao grava de novo", async () => {
    await assumirHttp(REVISOR_A, CASO);
    const chave = "chave-de-reenvio-0001";
    const corpo = { ...DECISAO_BASE, versaoCasoVista: banco.tokenDe(CASO) };

    const primeira = await decidirHttp(REVISOR_A, CASO, corpo, chave);
    expect(primeira.statusCode, primeira.body).toBe(200);

    // O cliente perdeu a resposta e reenvia EXATAMENTE a mesma requisicao,
    // inclusive o token de versao antigo. O caso ja avancou.
    const reenvio = await decidirHttp(REVISOR_A, CASO, corpo, chave);
    expect(reenvio.statusCode, reenvio.body).toBe(200);
    expect(reenvio.json().estadoNovo).toBe("AGUARDANDO_CONFERENCIA");
    expect(banco.decisoes).toHaveLength(1);
    expect(banco.eventos).toHaveLength(1);
  });

  it("a mesma chave com decisao DIFERENTE e recusada", async () => {
    await assumirHttp(REVISOR_A, CASO);
    const chave = "chave-reaproveitada-01";
    await decidirHttp(REVISOR_A, CASO, { ...DECISAO_BASE, versaoCasoVista: banco.tokenDe(CASO) }, chave);

    const outra = await decidirHttp(
      REVISOR_A,
      CASO,
      { ...DECISAO_BASE, resultado: "REJEITAR_SUSPEITA", relacao: null, versaoCasoVista: banco.tokenDe(CASO) },
      chave
    );
    expect(outra.statusCode).toBe(409);
    expect(outra.json().error.code).toBe("IDEMPOTENCIA_CONFLITO");
    expect(banco.decisoes).toHaveLength(1);
  });

  it("token de versao desatualizado (outra pessoa mexeu) devolve CONFLITO_VERSAO", async () => {
    await assumirHttp(REVISOR_A, CASO);
    const tokenVelho = banco.tokenDe(CASO);
    // Alguem mexe no caso entre a leitura e a decisao.
    banco.casos.find((c) => c.id === CASO)!.versaoSeq = banco.proximaVersao();

    const r = await decidirHttp(REVISOR_A, CASO, { ...DECISAO_BASE, versaoCasoVista: tokenVelho });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe("CONFLITO_VERSAO");
    expect(banco.decisoes).toHaveLength(0);
  });
});

describe("curadoria HTTP — cegamento e vazamento", () => {
  it("na amostra-ouro o segundo revisor nao ve o voto do primeiro ANTES de decidir", async () => {
    await assumirHttp(REVISOR_A, CASO_OURO);
    await decidirHttp(REVISOR_A, CASO_OURO, { ...DECISAO_BASE, versaoCasoVista: banco.tokenDe(CASO_OURO) });

    const instancia = await montar(REVISOR_B);
    const detalhe = await instancia.inject({ method: "GET", url: `/api/curadoria/casos/${CASO_OURO}` });
    expect(detalhe.statusCode).toBe(200);
    const corpo = detalhe.json();
    expect(corpo.decisoes).toHaveLength(0);
    expect(corpo.primeiroVotoOculto).toBe(true);
    // O cegamento e no SERVIDOR: o voto nao chega ao navegador de forma alguma.
    expect(detalhe.body).not.toContain("CONFIRMAR_CORRECAO_PROPOSTA");
    expect(detalhe.body).not.toContain("MESMO_ESTABELECIMENTO");
  });

  it("na fila de operacao o conferente VE a primeira decisao", async () => {
    await assumirHttp(REVISOR_A, CASO);
    await decidirHttp(REVISOR_A, CASO, { ...DECISAO_BASE, versaoCasoVista: banco.tokenDe(CASO) });

    const instancia = await montar(REVISOR_B);
    const detalhe = await instancia.inject({ method: "GET", url: `/api/curadoria/casos/${CASO}` });
    expect(detalhe.json().decisoes).toHaveLength(1);
    expect(detalhe.json().primeiroVotoOculto).toBe(false);
  });

  it("caso inexistente responde 404 sem revelar topologia", async () => {
    const instancia = await montar(REVISOR_A);
    const r = await instancia.inject({
      method: "GET",
      url: "/api/curadoria/casos/99999999-9999-4999-8999-999999999999"
    });
    expect(r.statusCode).toBe(404);
    for (const proibido of ["dq.curadoria", "mvp_certidoes", "localhost", "SELECT", "MVPCERTIDOES"]) {
      expect(r.body, `vazou "${proibido}"`).not.toContain(proibido);
    }
  });

  it("mutacao nao acontece por GET", async () => {
    const instancia = await montar(REVISOR_A);
    const r = await instancia.inject({ method: "GET", url: `/api/curadoria/casos/${CASO}/assumir` });
    expect(r.statusCode).toBe(404);
    expect(banco.casos.find((c) => c.id === CASO)!.reservado_por).toBeNull();
  });
});

describe("curadoria HTTP — decisao incoerente e recusada antes de gravar", () => {
  it("confirmar o problema com valor proposto e recusado", async () => {
    await assumirHttp(REVISOR_A, CASO);
    const r = await decidirHttp(REVISOR_A, CASO, {
      resultado: "CONFIRMAR_PROBLEMA",
      relacao: null,
      justificativa: null,
      evidenciasVistas: [],
      propoeValor: true,
      contradizEvidencia: false,
      versaoCasoVista: banco.tokenDe(CASO)
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("PROPOSTA_NAO_ADMITIDA");
    expect(banco.decisoes).toHaveLength(0);
  });

  it("afirmar identidade sem nenhuma evidencia e recusado", async () => {
    await assumirHttp(REVISOR_A, CASO);
    const r = await decidirHttp(REVISOR_A, CASO, {
      ...DECISAO_BASE,
      evidenciasVistas: [],
      versaoCasoVista: banco.tokenDe(CASO)
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("EVIDENCIA_OBRIGATORIA");
  });

  it("resultado fora do conjunto fechado e recusado pelo schema", async () => {
    await assumirHttp(REVISOR_A, CASO);
    const r = await decidirHttp(REVISOR_A, CASO, {
      ...DECISAO_BASE,
      resultado: "CORRIGIR_TUDO",
      versaoCasoVista: banco.tokenDe(CASO)
    });
    expect(r.statusCode).toBe(400);
    expect(banco.decisoes).toHaveLength(0);
  });
});

describe("curadoria HTTP — escalonamento nao e acusado como divergencia", () => {
  const ESCALAR = {
    resultado: "ENCAMINHAR_SUPERVISAO",
    relacao: null,
    justificativa: "Excede minha alcada: ha indicio de sucessao societaria a analisar.",
    evidenciasVistas: ["TC/000777/2018"],
    propoeValor: false,
    contradizEvidencia: false
  };

  it("os dois encaminham: o caso fica em DIVERGENTE, mas rotulado ESCALONAMENTO", async () => {
    await assumirHttp(REVISOR_A, CASO);
    const p = await decidirHttp(REVISOR_A, CASO, { ...ESCALAR, versaoCasoVista: banco.tokenDe(CASO) });
    expect(p.statusCode, p.body).toBe(200);

    await assumirHttp(REVISOR_B, CASO);
    const c = await decidirHttp(REVISOR_B, CASO, {
      ...ESCALAR,
      justificativa: "Concordo que a decisao excede a alcada da revisao.",
      versaoCasoVista: banco.tokenDe(CASO)
    });
    expect(c.statusCode, c.body).toBe(200);
    expect(c.json().estadoNovo).toBe("DIVERGENTE");

    const instancia = await montar(REVISOR_B);
    const detalhe = await instancia.inject({ method: "GET", url: `/api/curadoria/casos/${CASO}` });
    expect(detalhe.json().naturezaPendencia).toBe("ESCALONAMENTO");
  });

  it("conclusoes incompativeis produzem DIVERGENCIA de verdade", async () => {
    await assumirHttp(REVISOR_A, CASO);
    await decidirHttp(REVISOR_A, CASO, { ...DECISAO_BASE, versaoCasoVista: banco.tokenDe(CASO) });

    await assumirHttp(REVISOR_B, CASO);
    const c = await decidirHttp(REVISOR_B, CASO, {
      ...DECISAO_BASE,
      relacao: "ESTABELECIMENTOS_MESMA_RAIZ",
      justificativa: "Matriz e filial: mesma raiz, estabelecimentos distintos. Nao e duplicidade.",
      versaoCasoVista: banco.tokenDe(CASO)
    });
    expect(c.statusCode, c.body).toBe(200);
    expect(c.json().estadoNovo).toBe("DIVERGENTE");

    const instancia = await montar(REVISOR_B);
    const detalhe = await instancia.inject({ method: "GET", url: `/api/curadoria/casos/${CASO}` });
    expect(detalhe.json().naturezaPendencia).toBe("DIVERGENCIA");
  });
});

describe("curadoria HTTP — mutacao sem corpo, exatamente como o navegador envia", () => {
  /**
   * REGRESSAO DE UM DEFEITO REPRODUZIDO NA APLICACAO EM EXECUCAO.
   *
   * `assumir`, `liberar` e `renovar` nao tem corpo. O cliente React enviava
   * `Content-Type: application/json` mesmo assim, e o Fastify recusava com
   * `FST_ERR_CTP_EMPTY_JSON_BODY` -> 400 `INTERNAL_ERROR`. Ou seja: o primeiro
   * botao do fluxo nao funcionava, e a tela dizia apenas "erro interno".
   *
   * Nenhum teste pegava porque `inject` sem `payload` tambem omite o
   * `content-type` — o teste nao reproduzia o navegador. Estes reproduzem.
   */
  for (const acao of ["assumir", "liberar", "renovar"]) {
    it(`POST /${acao} com content-type JSON e sem corpo nao vira 400 INTERNAL_ERROR`, async () => {
      const instancia = await montar(REVISOR_A);
      const r = await instancia.inject({
        method: "POST",
        url: `/api/curadoria/casos/${CASO}/${acao}`,
        headers: { "content-type": "application/json", "idempotency-key": "chave-para-o-teste-1" }
      });
      expect(r.statusCode, r.body).not.toBe(400);
      expect(r.json().error?.code).not.toBe("INTERNAL_ERROR");
    });
  }
});
