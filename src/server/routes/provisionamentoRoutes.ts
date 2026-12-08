/**
 * ROTAS ADMINISTRATIVAS DE PROVISIONAMENTO DE IDENTIDADE (ADR-022).
 *
 * O que estas rotas fazem que `POST /api/auth/users` não fazia: criar o usuário
 * na fonte de autenticação **e** projetar o principal no banco da curadoria,
 * atribuindo perfis, num fluxo com estado, idempotência e trilha. Criar só de um
 * lado produzia o usuário órfão que estourava FOREIGN KEY no primeiro clique.
 *
 * O QUE NÃO EXISTE AQUI, DE PROPÓSITO
 *
 *   - **Cadastro público.** Toda rota exige sessão autenticada e `admin`. Não há
 *     auto-registro, não há convite por link, não há "primeiro acesso".
 *   - **Senha no corpo da requisição.** Quem provisiona não escolhe a senha do
 *     outro. O servidor gera, entrega uma vez e obriga a troca. Uma senha
 *     digitada por terceiro fica no histórico do navegador e na memória de quem
 *     digitou.
 *   - **Leitura de senha existente.** Não há rota que devolva hash, senha ou
 *     qualquer derivado. Perder a senha inicial leva a definir outra, não a
 *     recuperar aquela.
 *   - **`actorId` no corpo.** O ator vem da sessão. Sempre.
 *
 * `requireRole("admin")` é o mínimo, não o suficiente: a política de
 * autoconcessão é aplicada no serviço, por objeto, porque depende de QUEM é o
 * alvo. Um admin continua sem poder se dar `revisor_cp`.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AuthUser } from "../auth/rbac";
import { requireRole } from "../auth/rbac";
import { criarFonteIdentidadeLocal } from "../db/identidadeLocalRepository";
import { obterProviderCuradoria } from "../domain/curadoria/curadoriaProvider";
import { PERFIS_CURADORIA } from "../domain/curadoria/capacidades";
import {
  ehFalhaProvisionamento,
  listarSituacaoDeProvisionamento,
  provisionarUsuario,
  reabilitarAcesso,
  reconciliarProvisionamentos,
  revogarCompetencia,
  trocarPropriaSenha,
  type AtorAdministrativo,
  type FalhaProvisionamento
} from "../domain/curadoria/provisionamentoService";
import { TAMANHO_MINIMO_MOTIVO_REVOGACAO } from "../domain/curadoria/provisionamento";
import { AuthService } from "../auth/authService";
import { AppError } from "../utils/errors";
import { LIMITE_LOGIN } from "../security/webSecurity";

const provisionarSchema = z.object({
  username: z.string().min(3).max(80),
  papelLegado: z.enum(["admin", "analista", "visualizador"]),
  perfisCuradoria: z.array(z.enum(PERFIS_CURADORIA)).min(1).max(PERFIS_CURADORIA.length),
  podeVerCnpjIntegral: z.boolean().default(false),
  /** Declaração explícita de que um `username` existente é a MESMA pessoa. */
  vincularUsuarioExistente: z.boolean().default(false)
});

const revogarSchema = z.object({
  origemUserId: z.coerce.number().int().positive(),
  perfis: z.array(z.enum(PERFIS_CURADORIA)).min(1),
  motivo: z.string().min(TAMANHO_MINIMO_MOTIVO_REVOGACAO).max(400),
  desabilitarAcesso: z.boolean().default(false)
});

const reabilitarSchema = z.object({
  origemUserId: z.coerce.number().int().positive()
});

const trocarSenhaSchema = z.object({
  senhaAtual: z.string().min(1).max(200),
  senhaNova: z.string().min(1).max(200)
});

function exigirLogin(request: FastifyRequest): AuthUser {
  if (!request.user) throw new AppError("Login requerido.", 401, "AUTH_REQUIRED");
  return request.user;
}

/**
 * Distingue "nao autenticado" de "autenticado sem permissao".
 *
 * `requireRole` devolve 403 nos dois casos, porque so olha o nivel. Para uma
 * tela administrativa a diferenca importa: 401 diz "faca login" e 403 diz "seu
 * perfil nao alcanca isto". Colocado ANTES de `requireRole` na cadeia, sem
 * alterar `rbac.ts` — mudar o comportamento global afetaria rotas que nao estao
 * no escopo desta rodada.
 */
async function exigirSessao(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  exigirLogin(request);
}

/** Cadeia de autorizacao das rotas administrativas deste arquivo. */
const SOMENTE_ADMIN = [exigirSessao, requireRole("admin")];

function atorDe(user: AuthUser): AtorAdministrativo {
  return { origemUserId: user.id, username: user.username, papelLegado: user.role };
}

/**
 * `Idempotency-Key` obrigatória nas mutações.
 *
 * Provisionar duas vezes por reenvio criaria duas identidades para a mesma
 * pessoa, e é justamente a fronteira entre dois bancos que torna o reenvio
 * provável: o pedido pode demorar, o operador clica de novo.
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

function responderFalha(reply: FastifyReply, falha: FalhaProvisionamento): FastifyReply {
  return reply.code(falha.status).send({ error: { code: falha.codigo, message: falha.mensagem } });
}

export async function provisionamentoRoutes(app: FastifyInstance): Promise<void> {
  const auth = await AuthService.create();

  /**
   * Resolve as duas fontes. Devolve `null` depois de já ter respondido 503 —
   * o chamador apenas retorna.
   *
   * O provisionamento precisa dos DOIS lados; sem o banco da curadoria não há
   * onde projetar. Responder 503 tipado é melhor do que criar o usuário só na
   * fonte e descobrir depois — e é por isso que a checagem vem antes.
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
    return {
      provider: disponibilidade.provider,
      local: await criarFonteIdentidadeLocal(),
      ator: atorDe(user)
    };
  }

  // -------------------------------------------------------------- leitura
  app.get(
    "/api/curadoria/provisionamento",
    { preHandler: SOMENTE_ADMIN },
    async (request, reply) => {
      request.auditContext = { action: "curadoria_provisionamento_listar" };
      const ctx = await contexto(request, reply);
      if (!ctx) return reply;
      return { usuarios: await listarSituacaoDeProvisionamento(ctx.local, ctx.provider) };
    }
  );

  // ----------------------------------------------------------- provisionar
  app.post(
    "/api/curadoria/provisionamento",
    { preHandler: SOMENTE_ADMIN },
    async (request, reply) => {
      const body = provisionarSchema.parse(request.body ?? {});
      const chave = idempotencyKey(request);
      request.auditContext = { action: "curadoria_provisionamento_criar" };

      const ctx = await contexto(request, reply);
      if (!ctx) return reply;

      const r = await provisionarUsuario(ctx.local, ctx.provider, ctx.ator, {
        username: body.username,
        papelLegado: body.papelLegado,
        perfisCuradoria: body.perfisCuradoria,
        podeVerCnpjIntegral: body.podeVerCnpjIntegral,
        vincularUsuarioExistente: body.vincularUsuarioExistente,
        idempotencyKey: chave,
        correlacao: String(request.id)
      });

      if (ehFalhaProvisionamento(r)) return responderFalha(reply, r);

      /**
       * 202 quando a projeção ficou pendente.
       *
       * O usuário existe e autentica; a competência não foi concedida. 200 diria
       * "pronto", 500 diria "não aconteceu nada" — as duas leituras levariam o
       * operador a agir errado. 202 diz "aceito, incompleto, retomável".
       */
      return reply.code(r.estadoProjecao === "PENDENTE_SINCRONIZACAO" ? 202 : 200).send(r);
    }
  );

  // ---------------------------------------------------------- reconciliar
  app.post(
    "/api/curadoria/provisionamento/reconciliar",
    { preHandler: SOMENTE_ADMIN },
    async (request, reply) => {
      request.auditContext = { action: "curadoria_provisionamento_reconciliar" };
      const ctx = await contexto(request, reply);
      if (!ctx) return reply;
      return reconciliarProvisionamentos(ctx.local, ctx.provider, ctx.ator, String(request.id));
    }
  );

  // -------------------------------------------------------------- revogar
  app.post(
    "/api/curadoria/provisionamento/revogar",
    { preHandler: SOMENTE_ADMIN },
    async (request, reply) => {
      const body = revogarSchema.parse(request.body ?? {});
      const chave = idempotencyKey(request);
      request.auditContext = { action: "curadoria_provisionamento_revogar" };

      const ctx = await contexto(request, reply);
      if (!ctx) return reply;

      const r = await revogarCompetencia(ctx.local, ctx.provider, ctx.ator, {
        origemUserId: body.origemUserId,
        perfis: body.perfis,
        motivo: body.motivo,
        desabilitarAcesso: body.desabilitarAcesso,
        idempotencyKey: chave,
        correlacao: String(request.id)
      });

      if (ehFalhaProvisionamento(r)) return responderFalha(reply, r);
      return r;
    }
  );

  // ----------------------------------------------------------- reabilitar
  app.post(
    "/api/curadoria/provisionamento/reabilitar",
    { preHandler: SOMENTE_ADMIN },
    async (request, reply) => {
      const body = reabilitarSchema.parse(request.body ?? {});
      request.auditContext = { action: "curadoria_provisionamento_reabilitar" };

      const ctx = await contexto(request, reply);
      if (!ctx) return reply;

      const r = await reabilitarAcesso(
        ctx.local,
        ctx.provider,
        ctx.ator,
        body.origemUserId,
        String(request.id)
      );
      if (ehFalhaProvisionamento(r)) return responderFalha(reply, r);
      return r;
    }
  );

  // ---------------------------------------------------------------- senha
  /**
   * Troca da PRÓPRIA senha. Única rota deste arquivo que não exige `admin`:
   * o usuário provisionado precisa poder definir a senha dele, senão o
   * `deve_trocar_senha` seria decorativo.
   *
   * Sob o limite de tentativas do login, porque é a mesma superfície de
   * adivinhação de senha.
   */
  app.post(
    "/api/auth/senha",
    { config: { rateLimit: LIMITE_LOGIN } },
    async (request, reply) => {
      const user = exigirLogin(request);
      const body = trocarSenhaSchema.parse(request.body ?? {});
      request.auditContext = { action: "auth_trocar_senha" };

      const local = await criarFonteIdentidadeLocal();
      const r = await trocarPropriaSenha(
        local,
        user.id,
        body.senhaAtual,
        body.senhaNova,
        // A verificação usa o caminho de login existente, para não haver duas
        // implementações de "esta senha confere".
        async (senha) => auth.senhaConfere(user.id, senha)
      );

      if (ehFalhaProvisionamento(r)) return responderFalha(reply, r);

      // Encerrar as sessões invalida também a que fez a requisição: é o
      // comportamento correto, e o cookie precisa sair junto.
      reply.clearCookie("session", { path: "/" });
      return r;
    }
  );
}
