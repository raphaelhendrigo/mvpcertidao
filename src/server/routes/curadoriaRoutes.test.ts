import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthUser } from "../auth/rbac";
import { AppError } from "../utils/errors";
import { curadoriaRoutes } from "./curadoriaRoutes";

/**
 * Testes de CONTRATO das rotas de curadoria.
 *
 * Monta um Fastify mínimo — sem SQLite, sem SQL Server, sem sessão real — e
 * injeta requisições. Duas razões para ser assim:
 *
 *   1. `npm run check` precisa rodar em qualquer máquina, e o ambiente de
 *      homologação pode estar no ar segurando o lock de escrita do sql.js.
 *   2. O que se verifica aqui é o contrato HTTP: quem pode chamar, o que é
 *      recusado e com QUAL código. Nada disso depende de dados.
 *
 * Com `CURADORIA_ENABLED` no padrão (`false`), o provider responde
 * indisponível — que é justamente o caminho mais importante de testar, porque é
 * o estado em que a instalação vai ficar até o módulo ser habilitado.
 */

let app: FastifyInstance | null = null;

async function montar(user: AuthUser | null): Promise<FastifyInstance> {
  const instancia = Fastify({ logger: false });

  // Reproduz o minimo do app real: `request.user` vem da sessao, e AppError
  // vira resposta com codigo. Sem isto, um 400 viraria 500 e o teste mediria
  // a ausencia do handler, nao o comportamento da rota.
  instancia.decorateRequest("user", undefined);
  instancia.decorateRequest("auditContext", undefined);
  instancia.addHook("onRequest", async (request) => {
    (request as { user?: AuthUser }).user = user ?? undefined;
  });
  instancia.setErrorHandler((erro: unknown, _request, reply) => {
    if (erro instanceof AppError) {
      return reply.code(erro.statusCode).send({ error: { code: erro.code, message: erro.message } });
    }
    const info = erro as { statusCode?: number; name?: string; message?: string };
    if (info.statusCode === 400 || info.name === "ZodError") {
      return reply.code(400).send({ error: { code: "VALIDACAO", message: info.message ?? "Entrada invalida." } });
    }
    return reply.code(500).send({ error: { code: "INTERNO", message: "erro" } });
  });

  await instancia.register(curadoriaRoutes);
  await instancia.ready();
  app = instancia;
  return instancia;
}

const REVISOR: AuthUser = {
  id: 7,
  username: "servidor.um",
  role: "analista",
  canViewFullCnpj: false,
  ativo: true,
  deveTrocarSenha: false
};

const UUID = "11111111-1111-4111-8111-111111111111";

afterEach(async () => {
  await app?.close();
  app = null;
});

describe("curadoria — autenticacao", () => {
  it("recusa sem login em todas as rotas", async () => {
    const instancia = await montar(null);
    const alvos: Array<[string, string]> = [
      ["GET", "/api/curadoria/situacao"],
      ["GET", "/api/curadoria/casos"],
      ["GET", `/api/curadoria/casos/${UUID}`],
      ["POST", `/api/curadoria/casos/${UUID}/assumir`],
      ["POST", `/api/curadoria/casos/${UUID}/decisao`]
    ];
    for (const [method, url] of alvos) {
      const r = await instancia.inject({ method: method as "GET", url });
      expect(r.statusCode, `${method} ${url}`).toBe(401);
      expect(r.json().error.code).toBe("AUTH_REQUIRED");
    }
  });
});

describe("curadoria — modulo desabilitado e um ESTADO, nao um erro", () => {
  it("situacao responde 200 e explica por que nao ha nada", async () => {
    const instancia = await montar(REVISOR);
    const r = await instancia.inject({ method: "GET", url: "/api/curadoria/situacao" });
    expect(r.statusCode).toBe(200);
    const corpo = r.json();
    expect(corpo.disponivel).toBe(false);
    expect(corpo.codigo).toBe("CURADORIA_DESABILITADA");
    expect(String(corpo.mensagem)).toContain("desabilitado");
    expect(corpo.sujeito).toBeNull();
  });

  it("a fila responde 503 com codigo proprio, nunca lista vazia", async () => {
    const instancia = await montar(REVISOR);
    const r = await instancia.inject({ method: "GET", url: "/api/curadoria/casos?fila=OPERACAO" });
    expect(r.statusCode).toBe(503);
    expect(r.json().error.code).toBe("CURADORIA_DESABILITADA");
    // O ponto: nao existe `itens: []` nesta resposta. Confundir indisponivel
    // com vazio faria o servidor achar que a fila acabou.
    expect(r.json().itens).toBeUndefined();
  });

  it("a mensagem nao revela host, instancia nem login", async () => {
    const instancia = await montar(REVISOR);
    const r = await instancia.inject({ method: "GET", url: "/api/curadoria/casos" });
    const texto = JSON.stringify(r.json());
    // Tokens DISTINTIVOS de topologia. Nada de fragmentos curtos como "sa",
    // que aparecem dentro de palavras comuns ("desabilitado") e produziriam
    // uma falha que nao significa nada.
    for (const proibido of ["localhost", "SQL2022", "MVPCERTIDOES", "mvp_certidoes_lab", "Data Source", "1433"]) {
      expect(texto, `vazou "${proibido}"`).not.toContain(proibido);
    }
  });
});

describe("curadoria — validacao de entrada", () => {
  it("recusa casoId que nao e uuid", async () => {
    const instancia = await montar(REVISOR);
    const r = await instancia.inject({ method: "GET", url: "/api/curadoria/casos/nao-e-uuid" });
    // 503 (modulo desabilitado) vem antes da validacao do parametro; o que
    // importa e nao ser 200 nem 500.
    expect([400, 503]).toContain(r.statusCode);
  });

  /**
   * ATENCAO ao que este teste mede, e ao que NAO mede.
   *
   * Com o modulo desabilitado, a resposta e 503 ANTES de a rota olhar o
   * cabecalho. Logo aqui so se verifica que a recusa e um 503 com codigo
   * proprio — nunca 200 e nunca 500.
   *
   * A versao anterior deste teste tinha o nome "decisao sem Idempotency-Key e
   * recusada com codigo proprio" e um corpo que salvava `CURADORIA_ENABLED`
   * e o restaurava na linha seguinte: um no-op. O teste passava sem jamais
   * chegar a checagem do cabecalho. A verificacao de verdade da
   * `Idempotency-Key` esta em `curadoriaRoutesFluxo.test.ts`, com o modulo
   * disponivel.
   */
  it("com o modulo desabilitado, a mutacao para em 503 — nunca em 200 nem em 500", async () => {
    const instancia = await montar(REVISOR);
    const r = await instancia.inject({
      method: "POST",
      url: `/api/curadoria/casos/${UUID}/decisao`,
      payload: { resultado: "CONFIRMAR_PROBLEMA", versaoCasoVista: "0x0000000000000ABC" }
    });
    expect(r.statusCode).toBe(503);
    expect(r.json().error.code).toBe("CURADORIA_DESABILITADA");
  });
});

describe("curadoria — nenhuma rota usa requireRole('admin')", () => {
  it("o arquivo de rotas nao importa requireRole", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const arquivo = path.resolve(__dirname, "curadoriaRoutes.ts");
    const conteudo = fs.readFileSync(arquivo, "utf8");

    // Verifica USO, nao mencao: o cabecalho do proprio arquivo explica que nao
    // usa `requireRole`, e uma busca ingenua acertaria esse comentario. Remove
    // comentarios de bloco e de linha antes de procurar.
    const codigo = conteudo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

    // Guarda de regressao: a curadoria autoriza por CAPACIDADE e por OBJETO.
    // Voltar a `requireRole("admin")` tornaria os dois servidores da CP
    // administradores tecnicos, que e o que a §10 proibe.
    expect(codigo).not.toContain("requireRole");
  });
});
