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

export type FilaCuradoria = "OPERACAO" | "AMOSTRA_OURO" | "INVESTIGACAO_REGRA" | "PILOTO_REAL";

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
   * O usuario da sessao tem PROJECAO ativa no banco da curadoria? A
   * autenticacao persiste em sql.js e a curadoria em SQL Server; sem a projecao,
   * nenhuma decisao pode ser gravada com autoria (ADR-022).
   */
  provisionado?: boolean;
  /** Estado da projecao, quando existe. `null` = nunca provisionado. */
  estadoProjecao?: "ATIVO" | "REVOGADO" | null;
  sujeito: {
    /** Principal no banco da curadoria. `null` quando nao ha projecao. */
    usuarioId: number | null;
    /** Id na fonte de autenticacao. E o que o administrador ve na tela. */
    origemUsuarioId: number;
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

// ---------------------------------------------------------------------------
// Publicacao e reabertura
// ---------------------------------------------------------------------------

export type PublicacaoAceita = {
  ok: true;
  publicacaoId: string;
  versao: number;
  entidadeId: string;
  supersededPublicacaoId: string | null;
  estadoNovo: EstadoCaso;
  versaoCaso: string;
  repetida: boolean;
};

export type PublicacaoDoCaso = {
  publicacaoId: string;
  versao: number;
  publicadoEm: string;
  /** Preenchido quando a publicacao foi revertida. Nunca some da lista. */
  revertidaEm: string | null;
  entidadesAtivas: number;
};

/**
 * PUBLICA na camada curada.
 *
 * `Idempotency-Key` gerada aqui e mantida estavel por tentativa: se a rede cair
 * depois de o servidor confirmar, reenviar devolve a publicacao ja criada em
 * vez de criar uma segunda versao da mesma entidade.
 */
export function publicarCaso(
  casoId: string,
  envio: { versaoCasoVista: string; motivo: string },
  idempotencyKey: string
): Promise<PublicacaoAceita> {
  return api<PublicacaoAceita>(`/api/curadoria/casos/${casoId}/publicacao`, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(envio)
  });
}

export function reabrirCaso(
  casoId: string,
  envio: { versaoCasoVista: string; justificativa: string }
): Promise<{
  ok: true;
  versaoCaso: string;
  entidadesSuspensas: number;
  publicacaoAnteriorId: string | null;
  aviso: string;
}> {
  return api(`/api/curadoria/casos/${casoId}/reabertura`, {
    method: "POST",
    body: JSON.stringify(envio)
  });
}

export function listarPublicacoes(casoId: string): Promise<{ ok: true; publicacoes: PublicacaoDoCaso[] }> {
  return api(`/api/curadoria/casos/${casoId}/publicacoes`);
}

// ---------------------------------------------------------------------------
// Indicadores
// ---------------------------------------------------------------------------

export type ValorOpcional = { calculavel: true; valor: number } | { calculavel: false; motivo: string };

export type Indicador = {
  chave: string;
  rotulo: string;
  significado: string;
  valor: number | null;
  denominador: number | null;
  percentual: ValorOpcional | null;
};

export type PainelIndicadores = {
  fila: FilaCuradoria;
  ehFilaDeTreinamento: boolean;
  avisos: string[];
  indicadores: Indicador[];
  porEstado: Array<{ estado: EstadoCaso; total: number }>;
  porAssunto: Array<{ assunto: string; total: number }>;
  idadePorEstado: Array<{ estado: EstadoCaso; horas: number | null }>;
};

export type ResumoDeteccao = {
  ultimaExecucao: {
    id: string;
    estado: string;
    escopo: string;
    modoFonte: string;
    encerradaEm: string | null;
    lidos: number;
    detectados: number;
    totalDeclarado: number | null;
  } | null;
  cobertura: ValorOpcional;
  atualidadeSustentaConclusao: boolean;
  atualidadeExplicacao: string;
  avisos: string[];
};

export function obterIndicadores(
  fila: FilaCuradoria
): Promise<{ painel: PainelIndicadores; deteccao: ResumoDeteccao; geradoEm: string }> {
  return api(`/api/curadoria/indicadores?fila=${encodeURIComponent(fila)}`);
}

export type ExecucaoDeteccao = {
  id: string;
  escopo: string;
  fila: FilaCuradoria;
  estado: string;
  modoFonte: string;
  snapshotId: string | null;
  totalDeclarado: number | null;
  contagens: {
    lidos: number;
    elegiveis: number;
    detectados: number;
    duplicados: number;
    rejeitados: number;
    comErro: number;
  };
  truncado: boolean;
  motivoEncerramento: string | null;
  criadoEm: string;
  checkpoint: { loteSeq: number; ultimaChave: string | null; confirmadoEm: string } | null;
  cobertura: { fracao: number | null; motivo: string };
};

export function listarExecucoesDeteccao(): Promise<{ execucoes: ExecucaoDeteccao[] }> {
  return api("/api/curadoria/deteccao/execucoes");
}

export function cancelarExecucaoDeteccao(
  execucaoId: string,
  motivo: string
): Promise<{ ok: true; mensagem: string }> {
  return api(`/api/curadoria/deteccao/execucoes/${execucaoId}/cancelar`, {
    method: "POST",
    body: JSON.stringify({ motivo })
  });
}
