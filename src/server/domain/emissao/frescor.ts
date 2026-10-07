/**
 * FRESCOR DO eTCM na emissão. Módulo PURO.
 *
 * Duas datas importam e não se confundem:
 *   - data de corte do RECORTE carregado no piloto (o que a emissão pesquisa);
 *   - data de corte da RÉPLICA, medida pelo diagnóstico somente leitura
 *     (`diagnosticar-frescor-etcm.ts`): a última autuação ou alteração cadastral
 *     evidenciada. Quando a réplica avança além do recorte, vale recoletar.
 *
 * Faixa: verde até 7 dias, amarela acima de 7, vermelha acima de 30. A faixa
 * informa; quem exige a verificação do período descoberto é o pipeline
 * (`EMISSAO_FONTE_TOLERANCIA_DIAS`) e a conferência.
 */
import { diasDesde } from "./pipeline";

export const FRESCOR_AMARELO_DIAS = 7;
export const FRESCOR_VERMELHO_DIAS = 30;

export type NivelFrescor = "VERDE" | "AMARELO" | "VERMELHO" | "INDISPONIVEL";
export type Frescor = { dataCorte: string | null; dias: number | null; nivel: NivelFrescor; texto: string };

const dataBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export function avaliarFrescor(dataCorte: string | null | undefined, agora: Date): Frescor {
  if (!dataCorte || !/^\d{4}-\d{2}-\d{2}/.test(dataCorte)) {
    return { dataCorte: null, dias: null, nivel: "INDISPONIVEL", texto: "Dados do eTCM: recorte não carregado" };
  }
  const d = dataCorte.slice(0, 10);
  const dias = diasDesde(d, agora);
  const nivel: NivelFrescor = dias > FRESCOR_VERMELHO_DIAS ? "VERMELHO" : dias > FRESCOR_AMARELO_DIAS ? "AMARELO" : "VERDE";
  return { dataCorte: d, dias, nivel, texto: `Dados do eTCM até ${dataBr(d)} (${dias} ${dias === 1 ? "dia" : "dias"})` };
}

/** Diagnóstico somente leitura da réplica (arquivo `frescor-etcm/1`, fora do Git): só datas e contagens. */
export type DiagnosticoFrescor = {
  formato: "frescor-etcm/1";
  medidoEm: string;
  banco: string;
  /** Máxima por tabela.coluna de data, ignorando datas no futuro (contadas à parte). */
  colunas: Array<{ tabela: string; coluna: string; maxima: string | null; preenchidas: number; futuras: number }>;
  /** Linhas por mês (AAAA-MM) nos últimos 12 meses, por tabela.coluna principal. */
  curva: Record<string, Record<string, number>>;
  /** Mesma regra do recorte: maior entre a última autuação e a última alteração cadastral. */
  dataCorteReplica: string | null;
  evidenciaCorte: { maxAutuacao: string | null; maxAlteracaoPessoa: string | null };
  metadados: Record<string, unknown>;
};

export type Recomendacao = "RECOLETAR" | "SEM_NOVIDADE" | "REPLICA_ANTERIOR_AO_RECORTE" | "SEM_RECORTE" | "REPLICA_SEM_DATA";

export type ComparacaoFrescor = {
  recomendacao: Recomendacao;
  dataCorteReplica: string | null;
  dataCorteRecorte: string | null;
  diasReplica: number | null;
  diasRecorte: number | null;
  ganhoDias: number | null;
  mensagem: string;
};

export function compararReplicaComRecorte(diag: Pick<DiagnosticoFrescor, "dataCorteReplica">, recorte: { dataCorte: string | null } | null, agora: Date): ComparacaoFrescor {
  const rep = diag.dataCorteReplica?.slice(0, 10) ?? null;
  const rec = recorte?.dataCorte?.slice(0, 10) ?? null;
  const base = {
    dataCorteReplica: rep,
    dataCorteRecorte: rec,
    diasReplica: rep ? diasDesde(rep, agora) : null,
    diasRecorte: rec ? diasDesde(rec, agora) : null
  };
  if (!rep) return { ...base, recomendacao: "REPLICA_SEM_DATA", ganhoDias: null, mensagem: "A réplica não evidenciou data de autuação nem de alteração cadastral; verificar o diagnóstico." };
  if (!rec) return { ...base, recomendacao: "SEM_RECORTE", ganhoDias: null, mensagem: "Não há recorte ativo no piloto: coletar e carregar." };
  const ganho = Math.round((Date.parse(`${rep}T00:00:00Z`) - Date.parse(`${rec}T00:00:00Z`)) / 86_400_000);
  if (ganho > 0) return { ...base, recomendacao: "RECOLETAR", ganhoDias: ganho, mensagem: `A réplica avançou ${ganho} dia(s) além do recorte: vale recoletar e recarregar.` };
  if (ganho === 0) return { ...base, recomendacao: "SEM_NOVIDADE", ganhoDias: 0, mensagem: "A réplica continua na mesma data do recorte: recoletar não reduz o trecho descoberto." };
  return { ...base, recomendacao: "REPLICA_ANTERIOR_AO_RECORTE", ganhoDias: ganho, mensagem: "A réplica está ANTES do recorte carregado (restauração antiga?): não recoletar; investigar com o DBA." };
}
