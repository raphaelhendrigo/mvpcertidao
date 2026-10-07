/**
 * REVOGAÇÃO DOS PERFIS INDEVIDOS do provisionamento inicial (06/10/2026).
 *
 * raphael, ramon e marcelo foram criados pelo fluxo de Usuários antes da ADR-024
 * e receberam também `robo` e `admin_tecnico`. Revisor humano não é robô nem
 * administrador técnico: os dois perfis saem; `curador_pleno` fica. Nenhuma
 * outra conta é tocada. Módulo PURO (plano); o efeito é `revogarCompetencia`,
 * chamado pelo CLI `scripts/piloto-real/revogar-perfis-indevidos.ts`.
 */

export const CONTAS_ALVO = ["raphael", "ramon", "marcelo"] as const;
export const PERFIS_INDEVIDOS = ["robo", "admin_tecnico"] as const;
export const MOTIVO_REVOGACAO_INDEVIDA =
  "Perfis atribuídos no provisionamento inicial de 06/10/2026; incompatíveis com revisor humano (ADR-024)";

export type SituacaoConta = { username: string; origemUserId: number | null; perfisAtivos: readonly string[] };
export type ItemPlanoRevogacao = { username: string; origemUserId: number; revogar: string[]; mantidos: string[] };

export function planejarRevogacaoIndevida(contas: readonly SituacaoConta[]): { itens: ItemPlanoRevogacao[]; ausentes: string[] } {
  const itens: ItemPlanoRevogacao[] = [];
  const ausentes: string[] = [];
  for (const alvo of CONTAS_ALVO) {
    const c = contas.find((x) => x.username === alvo);
    if (!c || c.origemUserId === null) {
      ausentes.push(alvo);
      continue;
    }
    const revogar = c.perfisAtivos.filter((p) => (PERFIS_INDEVIDOS as readonly string[]).includes(p));
    if (revogar.length) itens.push({ username: alvo, origemUserId: c.origemUserId, revogar: [...revogar].sort(), mantidos: c.perfisAtivos.filter((p) => !revogar.includes(p)) });
  }
  return { itens, ausentes };
}

/** Chave estável por conta e conjunto: repetir o CLI não duplica a revogação. */
export const chaveRevogacaoIndevida = (i: ItemPlanoRevogacao) => `revogar-indevidos-20261006-${i.username}-${i.origemUserId}-${i.revogar.join("+")}`;
