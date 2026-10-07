/** Estratos da simulação da emissão (puros). */

/** Natureza jurídica da RFB (código de 4 dígitos) em grupos de análise. */
export function grupoNatureza(codigo: number | null): string {
  if (codigo === null || !Number.isFinite(codigo)) return "SEM_NATUREZA";
  if (codigo === 2135) return "EMPRESARIO_INDIVIDUAL";
  if ([2232, 2240, 2259, 2267].includes(codigo)) return "SOCIEDADE_SIMPLES";
  if (codigo >= 3000 && codigo < 4000) return "ASSOCIACAO_FUNDACAO";
  if (codigo >= 2000 && codigo < 3000) return "EMPRESARIA";
  return "OUTRAS";
}

export function faixaAbertura(data: string | null): string {
  const ano = data ? Number(data.slice(0, 4)) : NaN;
  if (!Number.isFinite(ano)) return "SEM_DATA";
  if (ano < 2000) return "ATE_1999";
  if (ano < 2010) return "2000_2009";
  if (ano < 2019) return "2010_2018";
  if (ano < 2024) return "2019_2023";
  return "2024_EM_DIANTE";
}
