import { env } from "../../config/env";
import { getLocalDb } from "../../db/sqlite";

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
  const db = await getLocalDb(env.SQLITE_PATH);
  const totals = db.get<{ totalConsultas: number }>("SELECT COUNT(*) AS totalConsultas FROM query_history");
  const avg = db.get<{ tempoMedioMs: number }>("SELECT AVG(response_time_ms) AS tempoMedioMs FROM audit_logs WHERE action = 'consulta_cnpj'");
  const byUser = db.all("SELECT username, COUNT(*) AS total FROM audit_logs WHERE action = 'consulta_cnpj' GROUP BY username ORDER BY total DESC LIMIT 20");
  const byClass = db.all("SELECT class_returned AS classe, COUNT(*) AS total FROM query_history GROUP BY class_returned ORDER BY total DESC");
  const feedbacks = db.all("SELECT type, status, COUNT(*) AS total FROM feedback GROUP BY type, status ORDER BY total DESC");
  const errors = db.all(
    "SELECT error_message AS erro, COUNT(*) AS total FROM audit_logs WHERE success = 0 AND error_message IS NOT NULL GROUP BY error_message ORDER BY total DESC LIMIT 10"
  );
  const suggestions = db.all("SELECT id, title, status, created_at AS createdAt FROM suggestions ORDER BY created_at DESC LIMIT 10");
  const rules = db.all("SELECT version, description, created_at AS createdAt FROM rule_versions ORDER BY created_at DESC");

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
