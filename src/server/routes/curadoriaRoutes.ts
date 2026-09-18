/**
 * ROTAS DA CURADORIA HUMANA (§11.3 do prompt de evolução).
 *
 * Diferença central em relação a `saneamentoRoutes.ts`: **nenhuma rota aqui usa
 * `requireRole("admin")`**. A autorização é por CAPACIDADE e, nas mutações, por
 * OBJETO — quem já decidiu num caso não confere esse caso, e isso depende do
 * caso, não do nível do usuário. A checagem vive em `capacidades.autorizarNoCaso`
 * e é chamada pelo serviço no momento da gravação, não ao abrir a tela.
 *
 * O que estas rotas NÃO aceitam do cliente, de propósito (§6, §11.3):
 *   - `actorId`, perfil ou capacidade: o autor vem da sessão;
 *   - a RODADA da decisão: é derivada do estado do caso;
 *   - SQL, nome de tabela ou qualquer fragmento de consulta.
 *
 * CSRF e cookie de sessão já são tratados globalmente em `app.ts`; a auditoria
 * global preenche `request.auditContext`.
 *
 * Quando o módulo está desabilitado ou o banco próprio não responde, a resposta
 * é **503 com código próprio**, não 500 e não lista vazia: a §6 exige distinguir
 * fila vazia de fonte indisponível.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../config/env";
import type { AuthUser } from "../auth/rbac";
import { obterProviderCuradoria } from "../domain/curadoria/curadoriaProvider";
import { ESTADOS_CASO } from "../domain/curadoria/estadosCaso";
import { obterPrincipalPorOrigem } from "../domain/curadoria/provisionamentoRepository";
import { FILAS_CURADORIA } from "../domain/curadoria/politicaDuplaRevisao";
import { RELACOES_CADASTRAIS, RESULTADOS_DECISAO } from "../domain/curadoria/decisoes";
import { TAMANHO_MAXIMO_PAGINA } from "../domain/curadoria/curadoriaRepository";
import {
  assumirCaso,
  avaliarPublicacao,
  carregarSujeito,
  decidir,
  liberarCaso,
  listarFilaAutorizada,
  obterCasoDetalhado,
  renovarCaso,
  resumirSujeito,
  type FalhaServico,
  type SessaoAutenticada
} from "../domain/curadoria/curadoriaService";
import { AppError } from "../utils/errors";

// ---------------------------------------------------------------------------
// Schemas — validação de ENTRADA. Nenhum campo de identidade do ator aqui.
// ---------------------------------------------------------------------------

const casoIdSchema = z.object({ casoId: z.string().uuid() });

const filaQuerySchema = z.object({
  fila: z.enum(FILAS_CURADORIA).default("OPERACAO"),
  estados: z
    .union([z.enum(ESTADOS_CASO), z.array(z.enum(ESTADOS_CASO))])
    .optional()
    .transform((v) => (v === undefined ? undefined : Array.isArray(v) ? v : [v])),
  apenasMinhas: z.coerce.boolean().optional(),
  pagina: z.coerce.number().int().positive().default(1),
  tamanhoPagina: z.coerce.number().int().positive().max(TAMANHO_MAXIMO_PAGINA).default(25)
});

const propostaSchema = z.object({
  campo: z.string().min(1).max(120),
  valorOriginalMascarado: z.string().max(120).nullable().default(null),
  valorOriginalHash: z.string().max(128).nullable().default(null),
  valorPropostoMascarado: z.string().max(120).nullable().default(null),
  valorPropostoHash: z.string().max(128).nullable().default(null),
  origem: z.enum(["ROBO", "REVISOR", "ADJUDICACAO"])
});

const decisaoBodySchema = z.object({
  resultado: z.enum(RESULTADOS_DECISAO),
  relacao: z.enum(RELACOES_CADASTRAIS).nullable().default(null),
  justificativa: z.string().max(4000).nullable().default(null),
  evidenciasVistas: z.array(z.string().max(200)).max(100).default([]),
  propoeValor: z.boolean().default(false),
  contradizEvidencia: z.boolean().default(false),
  /** Token opaco devolvido pelo servidor. O cliente repete o que recebeu. */
  versaoCasoVista: z.string().min(3).max(40),
  proposta: propostaSchema.nullable().default(null)
});

// ---------------------------------------------------------------------------
// Auxiliares
// ---------------------------------------------------------------------------

function sessaoDe(user: AuthUser): SessaoAutenticada {
  return {
    usuarioId: user.id,
    username: user.username,
    papelLegado: user.role,
    podeVerCnpjIntegral: user.canViewFullCnpj
  };
}

function exigirLogin(request: FastifyRequest): AuthUser {
  if (!request.user) throw new AppError("Login requerido.", 401, "AUTH_REQUIRED");
  return request.user;
}

/**
 * `Idempotency-Key` do cabeçalho (§10.4).
 *
 * Exigido nas mutações que gravam decisão: sem ela, um reenvio após queda de
 * rede não tem como ser reconhecido como repetição.
 */
function idempotencyKey(request: FastifyRequest): string {
  const bruto = request.headers["idempotency-key"];
  const valor = Array.isArray(bruto) ? bruto[0] : bruto;
  const chave = (valor ?? "").trim();
  if (chave.length < 8 || chave.length > 120) {
    throw new AppError(
      "Cabecalho Idempotency-Key obrigatorio (8 a 120 caracteres) nesta operacao.",
      400,
      "IDEMPOTENCY_KEY_OBRIGATORIA"
    );
  }
  return chave;
}

function ehFalha(r: unknown): r is FalhaServico {
  return (r as FalhaServico).ok === false;
}

/** Converte a falha tipada do serviço em resposta HTTP, preservando o código. */
function responderFalha(reply: FastifyReply, falha: FalhaServico): FastifyReply {
  return reply.code(falha.status).send({ error: { code: falha.codigo, message: falha.mensagem } });
}

// ---------------------------------------------------------------------------
// Rotas
// ---------------------------------------------------------------------------

export async function curadoriaRoutes(app: FastifyInstance): Promise<void> {
  /**
   * CORPO VAZIO EM MUTACAO SEM CORPO.
   *
   * `assumir`, `liberar` e `renovar` nao tem corpo. Um cliente que declare
   * `Content-Type: application/json` e nao envie nada faz o Fastify recusar com
   * `FST_ERR_CTP_EMPTY_JSON_BODY`, que o tratador global converte em 400
   * `INTERNAL_ERROR` — a mensagem menos util possivel para o operador.
   *
   * Era o caso do cliente React: `api()` fixava o cabecalho em toda chamada, e
   * por isso o botao "Assumir tarefa" simplesmente nao funcionava no navegador.
   * O cliente foi corrigido; esta tolerancia fica como defesa em profundidade,
   * porque qualquer outro cliente (curl, proxy que reenvia, script) faria igual.
   *
   * O parser e registrado DENTRO do plugin: o Fastify encapsula por contexto,
   * entao isto vale so para as rotas de curadoria e nao afrouxa nada no resto
   * da aplicacao. Corpo vazio vira `{}` — e os schemas Zod seguem recusando
   * quem de fato precisava de campos.
   */
  app.addContentTypeParser<string>(
    "application/json",
    { parseAs: "string" },
    (_request, corpo, done) => {
      const texto = typeof corpo === "string" ? corpo.trim() : "";
      if (texto === "") return done(null, {});
      try {
        done(null, JSON.parse(texto) as unknown);
      } catch {
        done(new AppError("Corpo JSON invalido.", 400, "JSON_INVALIDO"), undefined);
      }
    }
  );

  /**
   * Resolve provider e sujeito de uma vez. Devolve `null` depois de já ter
   * respondido — o chamador apenas retorna.
   */
  async function contexto(request: FastifyRequest, reply: FastifyReply) {
    const user = exigirLogin(request);
    const disponibilidade = await obterProviderCuradoria();
    if (!disponibilidade.disponivel) {
      await reply
        .code(503)
        .send({ error: { code: disponibilidade.codigo, message: disponibilidade.mensagem } });
      return null;
    }
    const sujeito = await carregarSujeito(disponibilidade.provider, sessaoDe(user));
    return { provider: disponibilidade.provider, sujeito };
  }

  /**
   * Situação do módulo. É a ÚNICA rota que responde 200 com o módulo
   * desabilitado: a tela precisa saber por que não há nada, sem interpretar um
   * 503 como falha de rede.
   */
  app.get("/api/curadoria/situacao", async (request) => {
    exigirLogin(request);
    request.auditContext = { action: "curadoria_situacao" };
    const disponibilidade = await obterProviderCuradoria();
    if (!disponibilidade.disponivel) {
      return {
        habilitado: env.CURADORIA_ENABLED,
        disponivel: false,
        codigo: disponibilidade.codigo,
        mensagem: disponibilidade.mensagem,
        sujeito: null
      };
    }
    const sujeito = await carregarSujeito(disponibilidade.provider, sessaoDe(request.user!));
    /**
     * A sessao e a curadoria persistem em bancos DIFERENTES (sql.js x SQL
     * Server). A tela precisa saber se este usuario tem PROJECAO ativa: sem
     * isso, a primeira tentativa de assumir um caso falharia sem explicacao.
     *
     * A pergunta e sobre a projecao (ADR-022), nao sobre "existe uma linha com
     * este numero em app.users" — esta ultima podia responder `true` por
     * coincidencia de id entre os dois bancos.
     */
    const principal = await obterPrincipalPorOrigem(disponibilidade.provider, request.user!.id);
    return {
      habilitado: true,
      disponivel: true,
      codigo: null,
      mensagem: null,
      reservaMinutos: env.CURADORIA_RESERVA_MINUTOS,
      provisionado: principal?.estado === "ATIVO",
      estadoProjecao: principal?.estado ?? null,
      sujeito: resumirSujeito(sujeito)
    };
  });

  app.get("/api/curadoria/casos", async (request, reply) => {
    request.auditContext = { action: "curadoria_listar_fila" };
    const ctx = await contexto(request, reply);
    if (!ctx) return reply;

    const q = filaQuerySchema.parse(request.query ?? {});
    const r = await listarFilaAutorizada(ctx.provider, ctx.sujeito, {
      fila: q.fila,
      estados: q.estados,
      reservadoPor: q.apenasMinhas ? ctx.sujeito.usuarioId : null,
      pagina: q.pagina,
      tamanhoPagina: q.tamanhoPagina
    });
    if (ehFalha(r)) return responderFalha(reply, r);
    return r.pagina;
  });

  app.get("/api/curadoria/casos/:casoId", async (request, reply) => {
    request.auditContext = { action: "curadoria_detalhe_caso" };
    const ctx = await contexto(request, reply);
    if (!ctx) return reply;

    const { casoId } = casoIdSchema.parse(request.params);
    const r = await obterCasoDetalhado(ctx.provider, ctx.sujeito, casoId);
    if (ehFalha(r)) return responderFalha(reply, r);
    return r.detalhe;
  });

  app.post("/api/curadoria/casos/:casoId/assumir", async (request, reply) => {
    request.auditContext = { action: "curadoria_assumir_caso" };
    const ctx = await contexto(request, reply);
    if (!ctx) return reply;

    const { casoId } = casoIdSchema.parse(request.params);
    const r = await assumirCaso(ctx.provider, ctx.sujeito, casoId, env.CURADORIA_RESERVA_MINUTOS);
    if (ehFalha(r)) return responderFalha(reply, r);
    return r;
  });

  app.post("/api/curadoria/casos/:casoId/liberar", async (request, reply) => {
    request.auditContext = { action: "curadoria_liberar_caso" };
    const ctx = await contexto(request, reply);
    if (!ctx) return reply;

    const { casoId } = casoIdSchema.parse(request.params);
    const r = await liberarCaso(ctx.provider, ctx.sujeito, casoId);
    if (ehFalha(r)) return responderFalha(reply, r);
    return r;
  });

  app.post("/api/curadoria/casos/:casoId/renovar", async (request, reply) => {
    request.auditContext = { action: "curadoria_renovar_reserva" };
    const ctx = await contexto(request, reply);
    if (!ctx) return reply;

    const { casoId } = casoIdSchema.parse(request.params);
    const r = await renovarCaso(ctx.provider, ctx.sujeito, casoId, env.CURADORIA_RESERVA_MINUTOS);
    if (ehFalha(r)) return responderFalha(reply, r);
    return r;
  });

  /**
   * Registra a decisão. Um ÚNICO endpoint para primeira revisão, conferência e
   * adjudicação — porque quem determina a rodada é o estado do caso, e um
   * endpoint por rodada convidaria o cliente a escolher.
   */
  app.post("/api/curadoria/casos/:casoId/decisao", async (request, reply) => {
    const ctx = await contexto(request, reply);
    if (!ctx) return reply;

    const { casoId } = casoIdSchema.parse(request.params);
    const body = decisaoBodySchema.parse(request.body ?? {});
    const chave = idempotencyKey(request);

    request.auditContext = { action: `curadoria_decisao:${body.resultado}` };

    const r = await decidir(ctx.provider, ctx.sujeito, {
      casoId,
      decisao: {
        resultado: body.resultado,
        relacao: body.relacao,
        justificativa: body.justificativa,
        evidenciasVistas: body.evidenciasVistas,
        propoeValor: body.propoeValor,
        contradizEvidencia: body.contradizEvidencia,
        // Sobrescrita pelo servico a partir do estado do caso. Declarada aqui
        // apenas para satisfazer o tipo; o valor enviado nao e consultado.
        rodada: "PRIMEIRA"
      },
      versaoCasoVista: body.versaoCasoVista,
      proposta: body.proposta,
      idempotencyKey: chave,
      correlacao: String(request.id)
    });

    if (ehFalha(r)) return responderFalha(reply, r);
    return r;
  });

  /**
   * Avalia a elegibilidade de publicação. NÃO publica: a gravação na camada
   * curada depende da revalidação de fonte, que é da fatia seguinte.
   */
  app.get("/api/curadoria/casos/:casoId/publicacao", async (request, reply) => {
    request.auditContext = { action: "curadoria_avaliar_publicacao" };
    const ctx = await contexto(request, reply);
    if (!ctx) return reply;

    const { casoId } = casoIdSchema.parse(request.params);
    const r = await avaliarPublicacao(ctx.provider, ctx.sujeito, casoId);
    if (ehFalha(r)) return responderFalha(reply, r);
    return r;
  });
}
