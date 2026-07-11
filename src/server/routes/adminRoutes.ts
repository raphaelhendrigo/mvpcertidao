import type { FastifyInstance } from "fastify";
import { requireRole } from "../auth/rbac";
import { env } from "../config/env";
import { getLocalDb } from "../db/sqlite";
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

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/admin/rules", { preHandler: [requireRole("admin")] }, async (request) => {
    request.auditContext = { action: "admin_rules" };
    const db = await getLocalDb(env.SQLITE_PATH);
    const versions = db.all("SELECT version, description, created_at FROM rule_versions ORDER BY created_at DESC");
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
    const db = await getLocalDb(env.SQLITE_PATH);

    const total = db.get<{ total: number }>("SELECT COUNT(*) AS total FROM query_history");
    const porClasse = db.all(
      "SELECT class_returned AS classe, COUNT(*) AS total FROM query_history GROUP BY class_returned ORDER BY total DESC"
    );
    const distintosCnpj = db.get<{ total: number }>("SELECT COUNT(DISTINCT cnpj_hash) AS total FROM query_history");
    const duplicidadeConsultas = db.all(
      `SELECT cnpj_masked AS cnpjMascarado, COUNT(*) AS totalConsultas
       FROM query_history
       GROUP BY cnpj_hash
       HAVING COUNT(*) > 1
       ORDER BY totalConsultas DESC
       LIMIT 20`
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
