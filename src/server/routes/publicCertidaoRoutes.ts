import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { LIMITE_PUBLICO } from "../security/webSecurity";
import { AppError } from "../utils/errors";
import { env } from "../config/env";
import { maskCnpj, normalizeCnpj } from "../domain/cnpj";
import { pseudonimizarCnpj } from "../domain/pseudonimizacaoApp";
import { consultarCertidaoPj, PJ_CERTIDAO_RULE_VERSION } from "../domain/services/pjCertidaoService";
import { verificarTokenAutenticidade } from "../domain/services/certidaoAuthenticity";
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
 * protegidas por RBAC - esta rota nao altera a autenticacao delas.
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
    modalidade: z.literal("NAO_HA_PROCESSO_AUTUADO").default("NAO_HA_PROCESSO_AUTUADO"),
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

      // A busca publica por nome foi habilitada para este fluxo. O flag ainda
      // permite exigir autenticacao em outra implantacao, sem alterar a API.
      const buscaPorNome = Boolean(body.nome?.trim());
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

      // Consultas anonimas por CNPJ nao recebem os processos adicionados pela
      // busca automatica por nomes. A revisao detalhada fica nas rotas RBAC.
      if (!request.user && result.success && Boolean(body.cnpj?.trim())) {
        return {
          ...result,
          classe: "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
          tituloResultado: "Consulta automatizada pendente de conferência humana",
          mensagemUsuario: "A pesquisa foi automatizada e aguarda conferência humana no canal autenticado. Nenhuma prévia foi disponibilizada.",
          decisaoAutomatica: "ABSTER",
          buscaAmpliada: null,
          validacaoReceita: null,
          evidenciasAgregadas: {
            totalCodPessoa: 0,
            totalCadastrosSemCnpj: 0,
            totalProcessos: 0,
            totalJulgamentos: 0,
            totalProcessosComTransitoDesdeCorte: 0,
            totalIrregularesComTransitoDesdeCorte: 0,
            totalJulgamentosTransitoForaDoCorte: 0,
            totalCadastrosCnpjInvalido: 0,
            totalProcessosExcluidosCompetenciaAdministrativa: 0,
            totalProcessosExcluidosAposentadoriaPensao: 0,
            totalProcessosSigilososConsiderados: 0,
            totalProcessosDataHistoricaInconsistente: 0
          },
          razaoSocialCertidao: null,
          textoCertidaoPreliminar: null,
          modeloCertidao: null,
          validaAte: null,
          urlVerificacaoAutenticidade: null,
          podeGerarPrevia: false,
          requerValidacaoManual: true,
          avisos: ["Resultado preliminar. Não substitui certidão oficial.", "A pesquisa automatizada requer conferência humana pelo canal autenticado."]
        };
      }

      return result;
    }
  );

  app.get(
    "/api/public/certidoes/verificar",
    { config: { rateLimit: LIMITE_PUBLICO } },
    async (request) => {
      const query = z.object({ token: z.string().min(20).max(2000) }).parse(request.query);
      const resultado = verificarTokenAutenticidade(query.token, env.SESSION_SECRET);
      return {
        ...resultado,
        mensagem: !resultado.autentica
          ? "Codigo de autenticidade invalido."
          : resultado.expirada
            ? "Documento autentico, mas com validade expirada."
            : "Documento autentico e dentro do prazo de validade."
      };
    }
  );
}
