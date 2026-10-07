/** Percentil com interpolação linear (tipo 7). Lista vazia: null. Puro. */
export function percentil(valores: readonly number[], p: number): number | null {
  const v = valores.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const pos = (v.length - 1) * Math.min(1, Math.max(0, p));
  const i = Math.floor(pos);
  const r = v[i] + (v[Math.min(i + 1, v.length - 1)] - v[i]) * (pos - i);
  return Math.round(r * 1000) / 1000;
}

export function media(valores: readonly number[]): number | null {
  const v = valores.filter((x) => Number.isFinite(x));
  return v.length ? Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 1000) / 1000 : null;
}
