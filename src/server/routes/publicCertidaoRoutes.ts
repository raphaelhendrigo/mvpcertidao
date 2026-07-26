import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { LIMITE_PUBLICO } from "../security/webSecurity";
import { AppError } from "../utils/errors";
import { env } from "../config/env";
import { maskCnpj, normalizeCnpj } from "../domain/cnpj";
import { pseudonimizarCnpj } from "../domain/pseudonimizacaoApp";
import { consultarCertidaoPj, PJ_CERTIDAO_RULE_VERSION } from "../domain/services/pjCertidaoService";
import {
  MAX_EXCLUDED_TERMS,
  MAX_SEARCH_TERM_LENGTH,
  MAX_SEARCH_TERMS,
  MIN_SEARCH_TERM_LENGTH
} from "../domain/saneamento/pessoaJuridicaSearchTerms";

/**
 * Rota PUBLICA (sem login) de consulta preliminar de certidao PJ.
 *
 * Controles compensatorios pela ausencia de autenticacao:
 * - POST com CNPJ/nome no corpo (nunca na URL, para nao vazar em logs de acesso);
 * - rate limit global por IP ja aplicado no app (keyGenerator anon:ip);
 * - auditoria anonima com hash + mascara do CNPJ, nunca CNPJ completo;
 * - razao social e nome de busca NAO sao registrados em log/auditoria
 *   (buscas somente por nome ficam auditadas apenas por acao/criterio/classe);
 * - a camada SQL permanece somente leitura e parametrizada.
 *
 * As areas administrativas (auditoria, admin, feedback, dashboard) continuam
 * protegidas por RBAC â€” esta rota nao altera a autenticacao delas.
 */

const termoSchema = z.string().trim().min(MIN_SEARCH_TERM_LENGTH).max(MAX_SEARCH_TERM_LENGTH);
const opcoesBuscaSchema = z
  .object({
    modoExato: z.boolean().optional(),
    operadorTermos: z.enum(["E", "OU"]).optional(),
    termos: z.array(termoSchema).max(MAX_SEARCH_TERMS).optional(),
    exceto: z.array(termoSchema).max(MAX_EXCLUDED_TERMS).optional()
  })
  .strict();

const bodySchema = z
  .object({
    cnpj: z.string().max(32).optional(),
    nome: z.string().max(200).optional(),
    razaoSocial: z.string().max(200).optional(),
    modalidade: z.enum(["NAO_HA_PROCESSO_AUTUADO", "IRREGULAR_TRANSITO_8_ANOS"]),
    opcoesBusca: opcoesBuscaSchema.optional()
  })
  .strict();

export async function publicCertidaoRoutes(app: FastifyInstance): Promise<void> {
  // Limite MAIS RESTRITIVO que o global: a rota e ANONIMA, entao nao ha
  // identidade para responsabilizar, e ela e o vetor natural de enumeracao
  // (varrer CNPJs para descobrir quem consta na base). Fase 10.
  app.post(
    "/api/public/certidoes/pj/consultar",
    { config: { rateLimit: LIMITE_PUBLICO } },
    async (request) => {
      const body = bodySchema.parse(request.body);
      const cnpjNormalizado = normalizeCnpj(body.cnpj ?? "");

      // ANTI-ENUMERACAO (Fase 10): a consulta ANONIMA aceita apenas CNPJ, que o
      // consulente ja precisa conhecer. Busca por NOME/RAZAO SOCIAL permite
      // varrer a base por aproximacao e descobrir QUEM consta â€” por isso exige
      // sessao autenticada, com identidade registrada em auditoria.
      const buscaPorNome = Boolean(body.nome?.trim() || body.razaoSocial?.trim());
      if (env.PUBLIC_SEARCH_BY_NAME_REQUIRES_AUTH && buscaPorNome && !request.user) {
        throw new AppError(
          "Busca por nome ou razao social exige autenticacao. A consulta publica aceita apenas CNPJ.",
          401,
          "PUBLIC_SEARCH_REQUIRES_AUTH"
        );
      }

      const result = await consultarCertidaoPj({
        cnpj: body.cnpj,
        nome: body.nome,
        razaoSocial: body.razaoSocial,
        modalidade: body.modalidade,
        opcoesBusca: body.opcoesBusca
      });

      request.auditContext = {
        action: `consulta_publica_certidao_pj:${body.modalidade}:${result.criterioBusca ?? "SEM_CRITERIO"}`,
        cnpjHash: cnpjNormalizado ? pseudonimizarCnpj(cnpjNormalizado) : undefined,
        cnpjMasked: cnpjNormalizado ? maskCnpj(cnpjNormalizado) : undefined,
        classReturned: result.classe,
        ruleVersion: PJ_CERTIDAO_RULE_VERSION
      };

      return result;
    }
  );
}
