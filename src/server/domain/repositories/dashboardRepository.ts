import { getPersistenceProvider } from "../../db/appDb/providerResolver";
import { topSeguro } from "../../db/appDb/persistenceProvider";

/**
 * Tetos das listagens do painel. Do SERVIDOR: nenhuma destas consultas recebe
 * limite do cliente, e nenhuma pode varrer a tabela inteira para montar um
 * painel.
 */
const LIMITE_POR_USUARIO = 20;
const LIMITE_ERROS = 10;
const LIMITE_SUGESTOES = 10;

export type ExecutiveQueue = {
  fila: number;
  nome: string;
  quantidade: number;
  prioridade: string;
  acao: string;
};

export function getExecutiveMatrix(): { totals: Record<string, number>; filas: ExecutiveQueue[] } {
  return {
    totals: {
      cnpjsDistintos: 3162,
      cnpjsComVinculoProcessual: 2784,
      cnpjsSemVinculo: 378,
      alertaForteTotal: 806,
      revisao: 1635,
      aparentementeFavoravelResidual: 343
    },
    filas: [
      {
        fila: 1,
        nome: "Prioridade maxima",
        quantidade: 167,
        prioridade: "maxima",
        acao: "Revisao prioritaria"
      },
      {
        fila: 2,
        nome: "Prioridade alta",
        quantidade: 485,
        prioridade: "alta",
        acao: "Verificar andamento, decisao, recurso e transito"
      },
      {
        fila: 3,
        nome: "Alerta institucional ou indefinido",
        quantidade: 154,
        prioridade: "alta",
        acao: "Separar orgao/unidade de empresa privada e validar regra"
      },
      {
        fila: 4,
        nome: "Revisao por ambiguidade",
        quantidade: 1033,
        prioridade: "media",
        acao: "Revisao orientada por dicionario de julgamento"
      },
      {
        fila: 5,
        nome: "Revisao por ausencia de julgamento relevante",
        quantidade: 602,
        prioridade: "media",
        acao: "Buscar trilha alternativa e validar andamento"
      },
      {
        fila: 6,
        nome: "Baixa prioridade preliminar",
        quantidade: 343,
        prioridade: "baixa",
        acao: "Candidatos a automacao futura apos validacao"
      },
      {
        fila: 7,
        nome: "Sem vinculo processual localizado",
        quantidade: 378,
        prioridade: "baixa",
        acao: "Manter rastreabilidade"
      }
    ]
  };
}

export async function getUsageMetrics(): Promise<Record<string, unknown>> {
  const provider = await getPersistenceProvider();

  const totals = await provider.get<{ totalConsultas: number }>(
    "SELECT COUNT(*) AS totalConsultas FROM app.query_history"
  );

  // AVG sobre coluna INTEIRA faz divisao INTEIRA no SQL Server (357 vira 0 se
  // a soma nao passar da contagem): o SQLite devolveria fracionario e o corte
  // mudaria o numero do painel em silencio. O CAST resolve nos dois motores.
  const avg = await provider.get<{ tempoMedioMs: number }>(
    `SELECT AVG(CAST(response_time_ms AS FLOAT)) AS tempoMedioMs
     FROM audit.audit_logs
     WHERE action = 'consulta_cnpj'`
  );

  const byUser = await provider.all(
    `SELECT ${topSeguro(LIMITE_POR_USUARIO, LIMITE_POR_USUARIO)} username, COUNT(*) AS total
     FROM audit.audit_logs
     WHERE action = 'consulta_cnpj'
     GROUP BY username
     ORDER BY total DESC`
  );
  const byClass = await provider.all(
    `SELECT class_returned AS classe, COUNT(*) AS total
     FROM app.query_history GROUP BY class_returned ORDER BY total DESC`
  );
  const feedbacks = await provider.all(
    "SELECT type, status, COUNT(*) AS total FROM app.feedback GROUP BY type, status ORDER BY total DESC"
  );
  const errors = await provider.all(
    `SELECT ${topSeguro(LIMITE_ERROS, LIMITE_ERROS)} error_message AS erro, COUNT(*) AS total
     FROM audit.audit_logs
     WHERE success = 0 AND error_message IS NOT NULL
     GROUP BY error_message
     ORDER BY total DESC`
  );
  const suggestions = await provider.all(
    `SELECT ${topSeguro(LIMITE_SUGESTOES, LIMITE_SUGESTOES)} id, title, status, created_at AS createdAt
     FROM app.suggestions ORDER BY created_at DESC`
  );
  const rules = await provider.all(
    "SELECT version, description, created_at AS createdAt FROM app.rule_versions ORDER BY created_at DESC"
  );

  return {
    totalConsultas: Number(totals?.totalConsultas ?? 0),
    tempoMedioRespostaMs: Math.round(Number(avg?.tempoMedioMs ?? 0)),
    consultasPorUsuario: byUser,
    consultasPorClasse: byClass,
    feedbacksPorTipo: feedbacks,
    principaisErros: errors,
    sugestoesRecentes: suggestions,
    evolucaoRegras: rules
  };
}
