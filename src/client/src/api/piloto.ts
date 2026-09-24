import { api } from "./client";

/**
 * Cliente da API do PILOTO REAL (`/api/piloto/*`).
 *
 * Nada aqui envia identificador de entidade: tudo parte do `casoId`. A visão
 * ampliada exige justificativa, que o servidor registra na trilha.
 */

export type FaixaPiloto =
  | { ativo: false }
  | { ativo: true; texto: string; snapshotId: string; dataSnapshot: string; ambiente: string; commit: string };

export type SituacaoPiloto = {
  snapshot: {
    snapshotId: string;
    dataCorteDados: string;
    dataCorteBr: string;
    coletadoEm: string;
    idadeDias: number | null;
    inventarioHashAplicavel: string;
    cobertura: {
      runs: number;
      entidadesDistintas: number;
      entidadesUltimoRun: number;
      evidenciasTotais: number;
      evidenciasUltimoRun: number;
      cadastrosTotais: number;
      revisoesLegado: number;
      revisoesLegadoComRevisor: number;
      limitacoes: string[];
    };
  };
  fila: { nome: string; totalCasos: number; porEstado: Record<string, number>; selecionadosEmOndas: number; rotuloCobertura: string };
  ondas: Array<{ numero: number; tamanho: number; estado: string; criterio: string; criadaEm: string; carregadaEm: string | null }>;
  garantias: string[];
  release: { commit: string; porta: number } | null;
};

export type CadastroFicha = {
  rotulo: string;
  origemMatch: string;
  temCnpj: boolean;
  possivelPfMigrada: boolean;
  qualidade: string;
  nome: string;
  grupoNome: string;
  codPessoa: number | null;
};

export type FichaCaso = {
  nivel: "PADRAO" | "AMPLIADO";
  caso: { id: string; codigoPublico: string; estado: string; assunto: string; prioridade: number };
  procedencia: { snapshotId: string; onda: number; tamanhoOnda: number; estrato: string; motivoSelecao: string; justificativaPrioridade: string };
  entidade: {
    cnpj: string;
    cnpjValido: boolean;
    classeDoRobo: string;
    totalCadastros: number;
    totalProcessos: number;
    totalJulgamentos: number;
    motivosDoRobo: string[];
  } | null;
  propostas: Array<{ origem: string; campo: string; descricao: string | null; entidadeProposta: string }>;
  cadastros: CadastroFicha[];
  sinais: {
    totalCadastros: number;
    nomesDistintos: number;
    todosComMesmoNome: boolean;
    cadastrosComCnpj: number;
    suspeitosPfMigrada: number;
    origens: Record<string, number>;
  };
  evidencias: Array<{ ref: string; tipo: string; severidade: string; origem: string | null; processo: string | null; descricao: string; recomendacao: string }>;
};

export type LegadoCaso = {
  rotulo: string;
  classeCertidao1: string | null;
  classeCertidao2: string | null;
  revisoes: Array<{ prioridade: string; status: string; motivo: string; revisorIdentificado: boolean; aprovadorIdentificado: boolean; criadaEm: string | null }>;
};

export type SimulacaoCertidao = {
  marcaDagua: string;
  aviso: string;
  semValidade: true;
  identificacao: { caso: string; snapshot: string; dadosAte: string };
  situacaoCuradoria: string;
  efeitoHipotetico: string;
  comparacaoLegado: { rotulo: string; classeQualidade: string | null; classeCertidao1: string | null; classeCertidao2: string | null };
};

export function obterFaixa(): Promise<FaixaPiloto> {
  return api<FaixaPiloto>("/api/piloto/banner");
}

export function obterSituacaoPiloto(): Promise<SituacaoPiloto> {
  return api<SituacaoPiloto>("/api/piloto/situacao");
}

export function obterFicha(casoId: string): Promise<FichaCaso> {
  return api<FichaCaso>(`/api/piloto/casos/${encodeURIComponent(casoId)}/ficha`);
}

export function obterFichaAmpliada(casoId: string, justificativa: string): Promise<FichaCaso> {
  return api<FichaCaso>(`/api/piloto/casos/${encodeURIComponent(casoId)}/ampliar`, {
    method: "POST",
    body: JSON.stringify({ justificativa })
  });
}

export function obterLegado(casoId: string): Promise<LegadoCaso> {
  return api<LegadoCaso>(`/api/piloto/casos/${encodeURIComponent(casoId)}/legado`);
}

export function obterSimulacao(casoId: string): Promise<SimulacaoCertidao> {
  return api<SimulacaoCertidao>(`/api/piloto/casos/${encodeURIComponent(casoId)}/simulacao`);
}
