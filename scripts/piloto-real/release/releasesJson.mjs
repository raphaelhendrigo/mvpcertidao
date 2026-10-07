/**
 * Transições de `releases.json` (puras; I/O fica nos scripts).
 *
 *   atual       release que o iniciar.ps1 sobe por padrão (a última instalada);
 *   emExecucao  última release que REALMENTE subiu (lançador viu /health);
 *   anterior    release que estava em execução antes da `emExecucao` — a volta segura.
 *
 * Instalar não mexe em `anterior`: uma release instalada que nunca subiu (caso
 * da 756115a74e49 em 07/10/2026) não pode virar a volta de ninguém.
 */

export function registrarInstalacao(releases, sha12, quando) {
  const r = { atual: null, anterior: null, emExecucao: null, historico: [], ...releases };
  if (r.atual === sha12) return r;
  return { ...r, atual: sha12, historico: [...(r.historico ?? []), { sha12, instaladaEm: quando }] };
}

export function registrarSubida(releases, sha12, pid, quando) {
  const r = { atual: null, anterior: null, emExecucao: null, historico: [], ...releases };
  if (r.emExecucao === sha12) return { ...r, historico: [...(r.historico ?? []), { sha12, subiuEm: quando, pid }] };
  return {
    ...r,
    anterior: r.emExecucao ?? r.anterior,
    emExecucao: sha12,
    historico: [...(r.historico ?? []), { sha12, subiuEm: quando, pid }]
  };
}
