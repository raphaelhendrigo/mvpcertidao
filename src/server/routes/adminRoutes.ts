import type { FastifyInstance } from "fastify";
import { requireRole } from "../auth/rbac";
import { env } from "../config/env";
import { getPersistenceProvider } from "../db/appDb/providerResolver";
import { topSeguro } from "../db/appDb/persistenceProvider";
import { RULE_VERSION } from "../domain/rules/riskRules";
import { julgamentoDicionario } from "../domain/rules/julgamentoDicionario";
import { FINANCEIRO_VERSION, fontesFinanceirasCatalogo } from "../domain/repositories/financeiroRepository";
import { DATA_QUALITY_VERSION } from "../domain/services/dataQualityService";

/**
 * Endpoints administrativos de transparencia do MVP.
 * Somente leitura, exigem perfil admin. Nao expoem dados pessoais completos.
 */

const RULE_CATALOG = [
  { classe: "01_ALERTA_FORTE_COM_TRANSITO", risco: "maximo", descricao: "IRREGULAR/MULTA com trânsito em julgado localizado." },
  { classe: "02_ALERTA_FORTE_SEM_TRANSITO", risco: "alto", descricao: "IRREGULAR/MULTA sem trânsito localizado." },
  { classe: "03_REVISAO_CLASSIFICACAO_AMBIGUA", risco: "medio", descricao: "Julgamento em categoria ambígua/dicionário insuficiente." },
  { classe: "04_REVISAO_SEM_JULGAMENTO_RELEVANTE", risco: "medio", descricao: "Processo sem julgamento suficiente pela trilha atual." },
  { classe: "05_APARENTEMENTE_FAVORAVEL_COM_TRANSITO", risco: "baixo", descricao: "Julgamento aparentemente favorável com trânsito." },
  { classe: "09_BAIXA_RELEVANCIA_OU_RESIDUAL", risco: "baixo", descricao: "Vínculo residual sem alerta forte pela regra atual." },
  { classe: "SEM_VINCULO_LOCALIZADO", risco: "baixo", descricao: "Cadastro encontrado sem vínculo processual." },
  { classe: "CNPJ_NAO_LOCALIZADO_NO_CADASTRO", risco: "informativo", descricao: "CNPJ não localizado no cadastro analisado." }
];

const TAXONOMIA_PRELIMINAR = [
  { classificacao: "NADA_ENCONTRADO", nivelRisco: "informativo", origem: "SEM_VINCULO_LOCALIZADO" },
  { classificacao: "SEM_EVIDENCIA_RELEVANTE", nivelRisco: "baixo", origem: "05_APARENTEMENTE_FAVORAVEL_COM_TRANSITO / 09_BAIXA_RELEVANCIA_OU_RESIDUAL" },
  { classificacao: "POSSIVEL_PENDENCIA", nivelRisco: "alto", origem: "02_ALERTA_FORTE_SEM_TRANSITO / fontes financeiras complementares" },
  { classificacao: "POSSIVEL_IMPEDIMENTO", nivelRisco: "critico", origem: "01_ALERTA_FORTE_COM_TRANSITO" },
  { classificacao: "DADOS_INCONSISTENTES", nivelRisco: "alto", origem: "CNPJ invalido/ausente/nao localizado ou data quality critica" },
  { classificacao: "NECESSITA_VALIDACAO_HUMANA", nivelRisco: "medio", origem: "julgamento ambiguo, ausencia de julgamento claro ou cobertura parcial" }
];

/** Teto do ranking de CNPJ mais consultados. Do servidor, nunca do cliente. */
const LIMITE_CNPJ_MAIS_CONSULTADOS = 20;

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/admin/rules", { preHandler: [requireRole("admin")] }, async (request) => {
    request.auditContext = { action: "admin_rules" };
    const provider = await getPersistenceProvider();
    const versions = await provider.all(
      "SELECT version, description, created_at FROM app.rule_versions ORDER BY created_at DESC"
    );
    return {
      ruleVersion: RULE_VERSION,
      dataQualityVersion: DATA_QUALITY_VERSION,
      julgamentoDicionarioVersion: julgamentoDicionario.version,
      financeiroVersion: FINANCEIRO_VERSION,
      avisoLegal: "Classificacao preliminar. Nao substitui certidao oficial. Requer validacao humana.",
      catalogo: RULE_CATALOG,
      taxonomiaPreliminar: TAXONOMIA_PRELIMINAR,
      julgamentoDicionario,
      fontesFinanceiras: {
        habilitado: env.ENABLE_FINANCIAL_SOURCES,
        observacao:
          "Fontes complementares com esquema descoberto em runtime; semantica pendente de homologacao com NTI/CP. Registro localizado gera revisao, nunca conclusao automatica.",
        catalogo: fontesFinanceirasCatalogo
      },
      versoesRegistradas: versions
    };
  });

  app.get("/api/admin/data-quality/summary", { preHandler: [requireRole("admin")] }, async (request) => {
    request.auditContext = { action: "admin_data_quality_summary" };
    const provider = await getPersistenceProvider();

    const total = await provider.get<{ total: number }>("SELECT COUNT(*) AS total FROM app.query_history");
    const porClasse = await provider.all(
      `SELECT class_returned AS classe, COUNT(*) AS total
       FROM app.query_history
       GROUP BY class_returned
       ORDER BY total DESC`
    );
    const distintosCnpj = await provider.get<{ total: number }>(
      "SELECT COUNT(DISTINCT cnpj_hash) AS total FROM app.query_history"
    );

    // `MAX(cnpj_masked)` e nao `cnpj_masked` solto: agrupando por `cnpj_hash`,
    // uma coluna nua fora do GROUP BY e aceita pelo SQLite e RECUSADA pelo SQL
    // Server. Rodava aqui e quebraria no corte. A mascara e derivada do mesmo
    // CNPJ do hash, entao o MAX do grupo e a propria mascara.
    const duplicidadeConsultas = await provider.all(
      `SELECT ${topSeguro(LIMITE_CNPJ_MAIS_CONSULTADOS, LIMITE_CNPJ_MAIS_CONSULTADOS)}
              MAX(cnpj_masked) AS cnpjMascarado, COUNT(*) AS totalConsultas
       FROM app.query_history
       GROUP BY cnpj_hash
       HAVING COUNT(*) > 1
       ORDER BY totalConsultas DESC`
    );

    return {
      dataQualityVersion: DATA_QUALITY_VERSION,
      geradoEm: new Date().toISOString(),
      totalConsultas: Number(total?.total ?? 0),
      cnpjDistintosConsultados: Number(distintosCnpj?.total ?? 0),
      distribuicaoPorClasse: porClasse,
      cnpjMaisConsultados: duplicidadeConsultas,
      observacao:
        "Sumario baseado no historico local de consultas (query_history), com CNPJ apenas mascarado/hasheado."
    };
  });
}
