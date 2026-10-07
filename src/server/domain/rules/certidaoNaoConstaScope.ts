import type { CnpjProcessLink } from "../repositories/cnpjRepository";

export const CERTIDAO_NAO_CONSTA_SCOPE_VERSION = "2026.09.15-escopo-cp-1";

export type MotivoExclusaoEscopo = "COMPETENCIA_ADMINISTRATIVA" | "APOSENTADORIA_PENSAO";

export type ResultadoEscopoProcessual = {
  linksIncluidos: CnpjProcessLink[];
  totalProcessosIncluidos: number;
  totalProcessosExcluidosCompetenciaAdministrativa: number;
  totalProcessosExcluidosAposentadoriaPensao: number;
  totalProcessosSigilososIncluidos: number;
  totalProcessosDataHistoricaInconsistente: number;
};

function semAcentos(valor: string | null | undefined): string {
  return (valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
}

/** Só os campos que a regra usa: o recorte da emissão aplica a MESMA regra sem o vínculo completo. */
export type CamposEscopo = Pick<CnpjProcessLink, "competenciaDescricao" | "tipoProcessoSigla" | "tipoProcessoNome">;

export function motivoExclusaoEscopo(link: CamposEscopo): MotivoExclusaoEscopo | null {
  const competencia = semAcentos(link.competenciaDescricao);
  if (competencia.includes("ADMINISTRATIV")) return "COMPETENCIA_ADMINISTRATIVA";

  const tipo = semAcentos(`${link.tipoProcessoSigla ?? ""} ${link.tipoProcessoNome ?? ""}`);
  if (tipo.includes("APOSENT") || tipo.includes("PENSAO")) return "APOSENTADORIA_PENSAO";

  return null;
}

function totalProcessos(links: CnpjProcessLink[]): number {
  return new Set(links.map((link) => link.codProcesso)).size;
}

export function aplicarEscopoCertidaoNaoConsta(links: CnpjProcessLink[]): ResultadoEscopoProcessual {
  const incluidos: CnpjProcessLink[] = [];
  const administrativos: CnpjProcessLink[] = [];
  const aposentadoriaPensao: CnpjProcessLink[] = [];

  for (const link of links) {
    const motivo = motivoExclusaoEscopo(link);
    if (motivo === "COMPETENCIA_ADMINISTRATIVA") administrativos.push(link);
    else if (motivo === "APOSENTADORIA_PENSAO") aposentadoriaPensao.push(link);
    else incluidos.push(link);
  }

  return {
    linksIncluidos: incluidos,
    totalProcessosIncluidos: totalProcessos(incluidos),
    totalProcessosExcluidosCompetenciaAdministrativa: totalProcessos(administrativos),
    totalProcessosExcluidosAposentadoriaPensao: totalProcessos(aposentadoriaPensao),
    totalProcessosSigilososIncluidos: totalProcessos(incluidos.filter((link) => link.codNivelSigilo != null)),
    totalProcessosDataHistoricaInconsistente: totalProcessos(
      incluidos.filter((link) => link.processoAno != null && link.processoAno < 1986)
    )
  };
}
