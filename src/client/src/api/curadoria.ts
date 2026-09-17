import { api } from "./client";

/**
 * Cliente da API de curadoria.
 *
 * O `versao` de um caso é um TOKEN OPACO: o cliente devolve exatamente o que
 * recebeu, sem interpretar. É o que permite ao servidor recusar uma decisão
 * tomada sobre uma versão desatualizada do caso.
 */

export type EstadoCaso =
  | "NOVO"
  | "EM_ANALISE"
  | "AGUARDANDO_EVIDENCIA"
  | "AGUARDANDO_CONFERENCIA"
  | "DIVERGENTE"
  | "VALIDADO"
  | "REJEITADO"
  | "PUBLICADO_NA_CAMADA_CURADA"
  | "REABERTO"
  | "SUPERADO";

export type FilaCuradoria = "OPERACAO" | "AMOSTRA_OURO" | "INVESTIGACAO_REGRA";

export type ResultadoDecisao =
  | "CONFIRMAR_PROBLEMA"
  | "REJEITAR_SUSPEITA"
  | "CONFIRMAR_CORRECAO_PROPOSTA"
  | "PROPOR_OUTRA_CORRECAO"
  | "EVIDENCIA_INSUFICIENTE"
  | "NAO_APLICAVEL"
  | "ENCAMINHAR_SUPERVISAO"
  | "REABRIR";

export type RelacaoCadastral =
  | "MESMO_ESTABELECIMENTO"
  | "ESTABELECIMENTOS_MESMA_RAIZ"
  | "ALIAS_DENOMINACAO_HISTORICA"
  | "ENTIDADES_DISTINTAS"
  | "POSSIVEL_SUCESSAO_A_ANALISAR"
  | "INCONCLUSIVO";

export type CasoCuradoria = {
  id: string;
  codigoPublico: string;
  assunto: string;
  fila: FilaCuradoria;
  estado: EstadoCaso;
  prioridade: number;
  motivoPrioridade: string;
  exigeDoisUsuarios: boolean;
  afetaCertidao: boolean;
  runId: string | null;
  snapshotId: string | null;
  reservadoPor: number | null;
  reservadoAte: string | null;
  versao: string;
  criadoEm: string;
  atualizadoEm: string;
};

export type PaginaFila = {
  itens: CasoCuradoria[];
  total: number;
  pagina: number;
  tamanhoPagina: number;
  totalExato: boolean;
};

export type DecisaoPersistida = {
  id: string;
  rodada: "PRIMEIRA" | "CONFERENCIA" | "ADJUDICACAO";
  autorUsuarioId: number;
  autorUsername: string | null;
  resultado: ResultadoDecisao;
  relacao: RelacaoCadastral | null;
  justificativa: string | null;
  evidenciasVistas: string[];
  registradoEm: string;
};

export type CasoDetalhado = {
  caso: CasoCuradoria;
  decisoes: DecisaoPersistida[];
  primeiroVotoOculto: boolean;
  sinalDoRoboOculto: boolean;
  rodadaCorrente: "PRIMEIRA" | "CONFERENCIA" | "ADJUDICACAO" | null;
  /**
   * Em DIVERGENTE: houve discordancia real, ou os dois revisores pediram
   * orientacao? Sao coisas diferentes e a tela nao pode chama-las igual.
   */
  naturezaPendencia: "ESCALONAMENTO" | "DIVERGENCIA" | null;
  jaDecidiu: boolean;
  podeDecidir: boolean;
  motivoBloqueio: string | null;
};

export type SituacaoCuradoria = {
  habilitado: boolean;
  disponivel: boolean;
  codigo: string | null;
  mensagem: string | null;
  reservaMinutos?: number;
  /**
   * O usuario da sessao existe tambem no banco da CURADORIA? A autenticacao
   * persiste em sql.js e a curadoria em SQL Server; sem o cadastro nos dois,
   * nenhuma decisao pode ser gravada com autoria.
   */
  provisionado?: boolean;
  sujeito: {
    usuarioId: number;
    perfis: string[];
    capacidades: string[];
    perfisAtribuidosExplicitamente: boolean;
  } | null;
};

export type EnvioDecisao = {
  resultado: ResultadoDecisao;
  relacao: RelacaoCadastral | null;
  justificativa: string | null;
  evidenciasVistas: string[];
  propoeValor: boolean;
  contradizEvidencia: boolean;
  versaoCasoVista: string;
};

export type DecisaoAceita = {
  ok: true;
  estadoAnterior: EstadoCaso;
  estadoNovo: EstadoCaso;
  versao: string;
  explicacao: string;
};

export function obterSituacao(): Promise<SituacaoCuradoria> {
  return api<SituacaoCuradoria>("/api/curadoria/situacao");
}

export function listarCasos(params: {
  fila: FilaCuradoria;
  estados?: EstadoCaso[];
  apenasMinhas?: boolean;
  pagina: number;
  tamanhoPagina: number;
}): Promise<PaginaFila> {
  const q = new URLSearchParams();
  q.set("fila", params.fila);
  for (const e of params.estados ?? []) q.append("estados", e);
  if (params.apenasMinhas) q.set("apenasMinhas", "true");
  q.set("pagina", String(params.pagina));
  q.set("tamanhoPagina", String(params.tamanhoPagina));
  return api<PaginaFila>(`/api/curadoria/casos?${q.toString()}`);
}

export function obterCaso(casoId: string): Promise<CasoDetalhado> {
  return api<CasoDetalhado>(`/api/curadoria/casos/${casoId}`);
}

export function assumirCaso(casoId: string): Promise<{ ok: true; versao: string; reservadoAte: string }> {
  return api(`/api/curadoria/casos/${casoId}/assumir`, { method: "POST" });
}

export function liberarCaso(casoId: string): Promise<{ ok: true }> {
  return api(`/api/curadoria/casos/${casoId}/liberar`, { method: "POST" });
}

/**
 * Registra a decisão.
 *
 * A `Idempotency-Key` é gerada AQUI e mantida estável por tentativa de envio:
 * se a rede cair depois de o servidor confirmar, reenviar com a mesma chave
 * devolve o resultado original em vez de gravar duas vezes (§10.4).
 */
export function registrarDecisao(
  casoId: string,
  envio: EnvioDecisao,
  idempotencyKey: string
): Promise<DecisaoAceita> {
  return api<DecisaoAceita>(`/api/curadoria/casos/${casoId}/decisao`, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(envio)
  });
}

export function avaliarPublicacao(
  casoId: string
): Promise<{ ok: true; elegivel: boolean; fonte: string; codigo?: string; mensagem?: string }> {
  return api(`/api/curadoria/casos/${casoId}/publicacao`);
}

/** Chave de idempotência: única por tentativa, estável entre reenvios. */
export function novaIdempotencyKey(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
