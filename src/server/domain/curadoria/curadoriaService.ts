/**
 * SERVIÇO DE APLICAÇÃO DA CURADORIA.
 *
 * Até aqui cada peça do domínio estava correta isoladamente e ninguém as
 * compunha. Este módulo é a composição, e a ordem importa:
 *
 *   1. AUTORIZAR  (`capacidades.autorizarNoCaso`, com o contexto vindo do banco)
 *   2. VALIDAR    (`decisoes.validarDecisao`)
 *   3. CALCULAR   (`calcularDesfecho` — para onde o caso vai)
 *   4. PERSISTIR  (`curadoriaRepository`, que revalida por defesa em profundidade)
 *
 * Duas regras que este módulo faz cumprir e que não cabiam em nenhuma peça:
 *
 *   - O AUTOR vem da sessão autenticada. Nenhuma função aqui aceita `autorId`
 *     num corpo de requisição (§6).
 *   - A RODADA é derivada do ESTADO do caso, não declarada pelo cliente. Um
 *     cliente que pudesse dizer "isto é uma conferência" escaparia da regra de
 *     que a conferência exige outra pessoa.
 */

import type { PersistenceProvider } from "../../db/appDb/persistenceProvider";
import type { UserRole } from "../../auth/rbac";
import {
  autorizarNoCaso,
  capacidadesDe,
  possuiCapacidade,
  perfisEfetivos,
  PERFIS_CURADORIA,
  type CapacidadeCuradoria,
  type PerfilCuradoria,
  type ResultadoAutorizacao,
  type SujeitoCuradoria
} from "./capacidades";
import { validarDecisao, type EntradaDecisao, type RodadaDecisao } from "./decisoes";
import { avaliarTransicao, type EstadoCaso, type MotivoTransicao } from "./estadosCaso";
import {
  avaliarConferencia,
  deveOcultarPrimeiroVoto,
  deveOcultarSinalDoRobo,
  exigeDoisUsuarios,
  naturezaDaPendencia,
  type AcaoSemantica,
  type FilaCuradoria,
  type NaturezaPendencia
} from "./politicaDuplaRevisao";
import {
  casoPossuiProposta,
  listarAutoresDeDecisoes,
  listarDecisoesDoCaso,
  listarFila,
  listarPerfisDoUsuario,
  listarPropostasDoCaso,
  liberarReserva,
  obterCaso,
  registrarDecisao,
  renovarReserva,
  reproduzirDecisaoIdempotente,
  reservarCaso,
  usuarioExisteNaCuradoria,
  type CasoCuradoria,
  type DecisaoPersistida,
  type FiltroFila,
  type PaginaFila,
  type PropostaEntrada,
  type TokenVersao
} from "./curadoriaRepository";
import { avaliarElegibilidadePublicacao, type DecisaoRegistrada } from "./publicacaoCurada";
import { obterPrincipalPorOrigem } from "./provisionamentoRepository";
import {
  avaliarIdempotenciaPublicacao,
  hashPedidoPublicacao,
  listarPublicacoesDoCaso,
  publicarNaCamadaCurada,
  reabrirCasoPublicado
} from "./publicacaoRepository";
import { avaliarReversao, TAMANHO_MINIMO_JUSTIFICATIVA_REVERSAO } from "./publicacaoCurada";
import { VERSAO_REGRAS_DETECCAO } from "./jobDeteccao";
import { fonteSustentaPublicacao } from "../fonte/fonteAtual";
import { estadoPiloto } from "../../config/pilotoReal";
import { obterSnapshotAtivo } from "../pilotoReal/pilotoRepository";

/**
 * FONTE DO PILOTO REAL: a pergunta "a fonte ainda é a mesma que sustentou a
 * decisão?" (§10.4) tem resposta VERIFICÁVEL aqui — o snapshot é congelado. Ela
 * é "sim" quando o piloto está ativo e o snapshot ATIVO do banco é exatamente o
 * do caso e o do manifesto. Isso NÃO afirma que a fonte está atual em relação
 * ao e-TCM: afirma que não mudou desde a decisão. Por isso a publicação sai com
 * âmbito PILOTO_REAL e nunca alcança a certidão.
 */
async function avaliarFontePiloto(
  provider: PersistenceProvider,
  caso: { snapshotId: string | null }
): Promise<{ sustenta: boolean; motivo: string }> {
  const { ativo, manifesto } = estadoPiloto();
  if (!ativo || !manifesto) return { sustenta: false, motivo: "Piloto real inativo nesta instalacao." };
  const snap = await obterSnapshotAtivo(provider);
  if (!snap || snap.snapshotId !== caso.snapshotId || snap.snapshotId !== manifesto.snapshotId) {
    return { sustenta: false, motivo: "O snapshot do caso nao e o snapshot ativo do piloto." };
  }
  if (snap.inventarioHashAplicavel !== manifesto.inventarioHashAplicavel) {
    return { sustenta: false, motivo: "O inventario do snapshot diverge do manifesto." };
  }
  return {
    sustenta: true,
    motivo:
      `Snapshot ${snap.snapshotId} congelado e integro: a fonte nao mudou desde a decisao. Publicacao so no ` +
      "banco do piloto, sem efeito na certidao."
  };
}

// ---------------------------------------------------------------------------
// Sujeito — quem está agindo
// ---------------------------------------------------------------------------

/** O que a sessão autenticada fornece. Nada disto vem do corpo da requisição. */
export type SessaoAutenticada = {
  usuarioId: number;
  username: string;
  papelLegado: UserRole;
  podeVerCnpjIntegral: boolean;
};

function ehPerfilConhecido(valor: string): valor is PerfilCuradoria {
  return (PERFIS_CURADORIA as readonly string[]).includes(valor);
}

/**
 * Monta o sujeito a partir da sessão e dos perfis gravados.
 *
 * O PRINCIPAL É RESOLVIDO AQUI (ADR-022). A sessão traz o id do usuário na
 * fonte de autenticação; o banco da curadoria trabalha com o id do principal
 * projetado. Antes desta rodada os dois eram o mesmo número — não por desenho,
 * mas porque a migração *shadow* preservou os ids com `IDENTITY_INSERT`. Um
 * usuário criado depois daquela cópia recebia id de outra sequência, e a
 * autoria da decisão passaria a apontar para outra pessoa.
 *
 * Quando não há projeção, `usuarioId` fica `null` e os perfis ficam VAZIOS —
 * mesmo que houvesse linhas em `app.user_perfis_curadoria` sob algum id
 * coincidente. Herdar perfil por coincidência de número é exatamente o risco
 * que a projeção existe para eliminar.
 *
 * Um perfil desconhecido na tabela é IGNORADO, não tratado como erro: uma linha
 * órfã de uma versão futura não pode impedir alguém de trabalhar, e ignorar
 * concede menos poder do que adivinhar.
 */
export async function carregarSujeito(
  provider: PersistenceProvider,
  sessao: SessaoAutenticada
): Promise<SujeitoCuradoria> {
  const principal = await obterPrincipalPorOrigem(provider, sessao.usuarioId);

  if (!principal || principal.estado !== "ATIVO") {
    return {
      usuarioId: null,
      origemUsuarioId: sessao.usuarioId,
      papelLegado: sessao.papelLegado,
      perfisCuradoria: [],
      podeVerCnpjIntegral: sessao.podeVerCnpjIntegral
    };
  }

  const brutos = await listarPerfisDoUsuario(provider, principal.userId);
  return {
    usuarioId: principal.userId,
    origemUsuarioId: sessao.usuarioId,
    papelLegado: sessao.papelLegado,
    perfisCuradoria: brutos.filter(ehPerfilConhecido),
    podeVerCnpjIntegral: sessao.podeVerCnpjIntegral
  };
}

export type ResumoSujeito = {
  /** Principal no banco da curadoria; `null` quando não há projeção. */
  usuarioId: number | null;
  /** Id na fonte de autenticação. A tela usa este para falar com o admin. */
  origemUsuarioId: number;
  perfis: readonly PerfilCuradoria[];
  capacidades: readonly CapacidadeCuradoria[];
  /** Perfis vieram da tabela ou da derivação conservadora do papel legado? */
  perfisAtribuidosExplicitamente: boolean;
};

export function resumirSujeito(sujeito: SujeitoCuradoria): ResumoSujeito {
  return {
    usuarioId: sujeito.usuarioId,
    origemUsuarioId: sujeito.origemUsuarioId,
    perfis: perfisEfetivos(sujeito),
    capacidades: capacidadesDe(sujeito),
    perfisAtribuidosExplicitamente: sujeito.perfisCuradoria.length > 0
  };
}

// ---------------------------------------------------------------------------
// Desfecho de uma decisão — para onde o caso vai
// ---------------------------------------------------------------------------

export type Desfecho = {
  estadoAlvo: EstadoCaso;
  motivo: MotivoTransicao;
  explicacao: string;
};

export type CodigoRecusaDesfecho =
  | "ESTADO_SEM_DECISAO"
  | "RESULTADO_INCOMPATIVEL"
  | "CONFERENCIA_SEM_PRIMEIRA"
  | "CONFERENCIA_MESMO_USUARIO";

export type ResultadoDesfecho = Desfecho | { recusado: true; codigo: CodigoRecusaDesfecho; mensagem: string };

export function desfechoRecusado(r: ResultadoDesfecho): r is { recusado: true; codigo: CodigoRecusaDesfecho; mensagem: string } {
  return (r as { recusado?: true }).recusado === true;
}

/** A rodada é função do ESTADO, nunca do que o cliente declara. */
export function rodadaDoEstado(estado: EstadoCaso): RodadaDecisao | null {
  if (estado === "EM_ANALISE") return "PRIMEIRA";
  if (estado === "AGUARDANDO_CONFERENCIA") return "CONFERENCIA";
  if (estado === "DIVERGENTE") return "ADJUDICACAO";
  return null;
}

export type ContextoDesfecho = {
  estadoAtual: EstadoCaso;
  acao: AcaoSemantica;
  afetaCertidao: boolean;
  fila: FilaCuradoria;
  decisao: EntradaDecisao;
  autorUsuarioId: number;
  /** A primeira decisão do caso, quando já existe. */
  primeira: { autorUsuarioId: number; decisao: EntradaDecisao } | null;
};

/**
 * Calcula o estado alvo. Função PURA, exportada para teste.
 *
 * NOTA DE MODELAGEM — `ENCAMINHAR_SUPERVISAO` na primeira rodada. A §10.2
 * prescreve 10 estados e não prevê "aguardando supervisão"; não inventamos um
 * 11º. Um encaminhamento na primeira rodada manda o caso para
 * `AGUARDANDO_CONFERENCIA`: alguém de outra alçada assume a segunda revisão e,
 * se discordar, o caso cai em `DIVERGENTE` para adjudicação. O encaminhamento
 * em si fica preservado no registro da decisão, então a fila consegue exibi-lo.
 * Ponto submetido à homologação da CP.
 */
export function calcularDesfecho(ctx: ContextoDesfecho): ResultadoDesfecho {
  const rodada = rodadaDoEstado(ctx.estadoAtual);
  if (!rodada) {
    return {
      recusado: true,
      codigo: "ESTADO_SEM_DECISAO",
      mensagem: `Nao se registra decisao a partir do estado ${ctx.estadoAtual}.`
    };
  }

  if (ctx.decisao.resultado === "REABRIR") {
    return {
      recusado: true,
      codigo: "RESULTADO_INCOMPATIVEL",
      mensagem: "Reabrir e uma acao sobre caso ja concluido, nao uma decisao de revisao."
    };
  }

  // --------------------------------------------------------------- PRIMEIRA
  if (rodada === "PRIMEIRA") {
    if (ctx.decisao.resultado === "EVIDENCIA_INSUFICIENTE") {
      return {
        estadoAlvo: "AGUARDANDO_EVIDENCIA",
        motivo: "SOLICITAR_EVIDENCIA",
        explicacao: "O revisor declarou evidencia insuficiente; o caso aguarda evidencia."
      };
    }

    const exigencia = exigeDoisUsuarios({
      acao: ctx.acao,
      afetaResultadoDaCertidao: ctx.afetaCertidao,
      fila: ctx.fila
    });

    if (exigencia.exigeDoisUsuarios || ctx.decisao.resultado === "ENCAMINHAR_SUPERVISAO") {
      return {
        estadoAlvo: "AGUARDANDO_CONFERENCIA",
        motivo: "REGISTRAR_DECISAO",
        explicacao:
          ctx.decisao.resultado === "ENCAMINHAR_SUPERVISAO"
            ? "Encaminhado a supervisao: segue para segunda revisao por outra pessoa."
            : exigencia.motivo
      };
    }

    const negativa = ctx.decisao.resultado === "REJEITAR_SUSPEITA" || ctx.decisao.resultado === "NAO_APLICAVEL";
    return {
      estadoAlvo: negativa ? "REJEITADO" : "VALIDADO",
      motivo: "REGISTRAR_DECISAO",
      explicacao: `Decisao unica admitida para esta acao: ${exigencia.motivo}`
    };
  }

  // ------------------------------------------------------------ CONFERENCIA
  if (rodada === "CONFERENCIA") {
    if (!ctx.primeira) {
      return {
        recusado: true,
        codigo: "CONFERENCIA_SEM_PRIMEIRA",
        mensagem: "O caso esta aguardando conferencia, mas nao ha primeira decisao registrada."
      };
    }
    const r = avaliarConferencia(
      { autorUsuarioId: ctx.primeira.autorUsuarioId, decisao: ctx.primeira.decisao },
      { autorUsuarioId: ctx.autorUsuarioId, decisao: ctx.decisao }
    );
    if (r.tipo === "RECUSADA") {
      return {
        recusado: true,
        codigo: r.codigo === "MESMO_USUARIO" ? "CONFERENCIA_MESMO_USUARIO" : "CONFERENCIA_SEM_PRIMEIRA",
        mensagem: r.mensagem
      };
    }
    return { estadoAlvo: r.estadoAlvo, motivo: r.motivoTransicao, explicacao: r.explicacao };
  }

  // ------------------------------------------------------------ ADJUDICACAO
  if (ctx.decisao.resultado === "EVIDENCIA_INSUFICIENTE") {
    return {
      estadoAlvo: "AGUARDANDO_EVIDENCIA",
      motivo: "SOLICITAR_EVIDENCIA",
      explicacao: "A adjudicacao concluiu que falta evidencia."
    };
  }
  if (ctx.decisao.resultado === "ENCAMINHAR_SUPERVISAO") {
    return {
      recusado: true,
      codigo: "RESULTADO_INCOMPATIVEL",
      mensagem: "A adjudicacao e a instancia final; nao cabe encaminhar de novo."
    };
  }
  const negativa = ctx.decisao.resultado === "REJEITAR_SUSPEITA" || ctx.decisao.resultado === "NAO_APLICAVEL";
  return {
    estadoAlvo: negativa ? "REJEITADO" : "VALIDADO",
    motivo: "ADJUDICAR",
    explicacao: "Divergencia resolvida por responsavel autorizado."
  };
}

// ---------------------------------------------------------------------------
// Operações
// ---------------------------------------------------------------------------

export type FalhaServico = {
  ok: false;
  codigo: string;
  mensagem: string;
  /** Status HTTP sugerido; a rota decide o final. */
  status: number;
};

function falha(codigo: string, mensagem: string, status: number): FalhaServico {
  return { ok: false, codigo, mensagem, status };
}

export function ehFalhaServico(r: unknown): r is FalhaServico {
  return (r as FalhaServico).ok === false;
}

function falhaDeAutorizacao(r: Extract<ResultadoAutorizacao, { autorizado: false }>): FalhaServico {
  // Segregação de funções e reserva de terceiro são 409 (conflito de estado),
  // não 403: o usuário TEM o direito, só não neste caso e neste momento.
  const status =
    r.codigo === "CAPACIDADE_AUSENTE" ? 403 : r.codigo === "RESERVA_AUSENTE" ? 409 : 409;
  return falha(r.codigo, r.mensagem, status);
}

/**
 * Recusa, com mensagem util, quando o usuario da sessao nao existe no banco da
 * curadoria. Ver `usuarioExisteNaCuradoria` para o porque.
 *
 * So e chamada nas operacoes que ESCREVEM. Leitura continua funcionando: quem
 * nao esta provisionado ainda consegue acompanhar a fila, e e melhor que veja a
 * tela e o aviso do que um erro sem explicacao.
 */
/**
 * Devolve o PRINCIPAL ou a recusa.
 *
 * Existe para que o compilador force a checagem: `sujeito.usuarioId` e
 * `number | null`, e toda escrita precisa do numero. Uma funcao que so
 * devolvesse `FalhaServico | null` deixaria o `null` passar adiante — foi
 * assim que a autoria pode apontar para o id errado antes da ADR-022.
 */
async function exigirPrincipal(
  provider: PersistenceProvider,
  sujeito: SujeitoCuradoria
): Promise<{ principalId: number } | FalhaServico> {
  const recusa = await recusarSeNaoProvisionado(provider, sujeito);
  if (recusa) return recusa;
  if (sujeito.usuarioId === null) {
    // Inalcancavel: `recusarSeNaoProvisionado` ja recusa este caso. Fica para o
    // compilador estreitar o tipo sem `!` nem cast.
    return falha("USUARIO_NAO_PROVISIONADO", "Usuario sem principal projetado.", 409);
  }
  return { principalId: sujeito.usuarioId };
}

async function recusarSeNaoProvisionado(
  provider: PersistenceProvider,
  sujeito: SujeitoCuradoria
): Promise<FalhaServico | null> {
  /**
   * A pergunta mudou com a ADR-022: não é mais "existe uma linha em `app.users`
   * com este número?", e sim "existe PROJEÇÃO ativa para este usuário?".
   *
   * A pergunta antiga podia responder `true` por coincidência de id — outra
   * pessoa com o mesmo número no outro banco — e a autoria da decisão sairia
   * errada sem nenhum erro visível.
   */
  if (sujeito.usuarioId === null) {
    return falha(
      "USUARIO_NAO_PROVISIONADO",
      "Seu usuario ainda nao foi provisionado no banco da curadoria, entao nenhuma decisao " +
        "sua pode ser registrada com autoria. Procure a equipe tecnica: e um cadastro " +
        "administrativo, nao um erro do seu acesso.",
      409
    );
  }

  // Defesa em profundidade: a projeção aponta para uma linha que precisa existir.
  if (await usuarioExisteNaCuradoria(provider, sujeito.usuarioId)) return null;
  return falha(
    "USUARIO_NAO_PROVISIONADO",
    "A projecao do seu usuario aponta para um principal que nao existe mais no banco da " +
      "curadoria. Procure a equipe tecnica: e caso de reconciliacao, nao de novo cadastro.",
    409
  );
}

export async function listarFilaAutorizada(
  provider: PersistenceProvider,
  sujeito: SujeitoCuradoria,
  filtro: FiltroFila
): Promise<{ ok: true; pagina: PaginaFila } | FalhaServico> {
  if (!possuiCapacidade(sujeito, "curadoria.caso.ler")) {
    return falha("CAPACIDADE_AUSENTE", "Perfil sem acesso a fila de curadoria.", 403);
  }
  return { ok: true, pagina: await listarFila(provider, filtro) };
}

export type CasoDetalhado = {
  caso: CasoCuradoria;
  decisoes: DecisaoPersistida[];
  /** Decisões foram ocultadas por cegamento da amostra-ouro? */
  primeiroVotoOculto: boolean;
  sinalDoRoboOculto: boolean;
  rodadaCorrente: RodadaDecisao | null;
  /**
   * Em `DIVERGENTE`: os revisores discordaram, ou os dois pediram orientacao?
   * `null` fora desse estado. Sem isto a tela acusaria conflito onde nao houve.
   */
  naturezaPendencia: NaturezaPendencia | null;
  /** O usuário já decidiu neste caso? Insumo da UI para explicar o bloqueio. */
  jaDecidiu: boolean;
  podeDecidir: boolean;
  motivoBloqueio: string | null;
};

/**
 * Detalhe do caso, já com o cegamento aplicado.
 *
 * O cegamento é feito AQUI, no servidor, e não escondendo com CSS: a §10.3 fala
 * em reduzir viés de automação, e um dado que chega ao navegador não está
 * oculto.
 */
export async function obterCasoDetalhado(
  provider: PersistenceProvider,
  sujeito: SujeitoCuradoria,
  casoId: string
): Promise<{ ok: true; detalhe: CasoDetalhado } | FalhaServico> {
  if (!possuiCapacidade(sujeito, "curadoria.caso.ler")) {
    return falha("CAPACIDADE_AUSENTE", "Perfil sem acesso a fila de curadoria.", 403);
  }

  const caso = await obterCaso(provider, casoId);
  if (!caso) return falha("CASO_INEXISTENTE", "Caso nao encontrado.", 404);

  const todas = await listarDecisoesDoCaso(provider, casoId);
  const jaDecidiu = todas.some((d) => d.autorUsuarioId === sujeito.usuarioId);

  const ocultarPrimeiro = deveOcultarPrimeiroVoto(caso.fila) && !jaDecidiu;
  const decisoes = ocultarPrimeiro ? todas.filter((d) => d.autorUsuarioId === sujeito.usuarioId) : todas;

  const rodada = rodadaDoEstado(caso.estado);
  const capacidade: CapacidadeCuradoria =
    rodada === "CONFERENCIA"
      ? "curadoria.conferencia.registrar"
      : rodada === "ADJUDICACAO"
        ? "curadoria.divergencia.adjudicar"
        : "curadoria.decisao.registrar";

  const autorizacao = autorizarNoCaso(sujeito, capacidade, {
    casoId,
    autoresDecisoesAnteriores: todas.map((d) => d.autorUsuarioId),
    reservadoPor: caso.reservadoPor
  });

  return {
    ok: true,
    detalhe: {
      caso,
      decisoes,
      primeiroVotoOculto: ocultarPrimeiro && todas.length > decisoes.length,
      sinalDoRoboOculto: deveOcultarSinalDoRobo(caso.fila) && !jaDecidiu,
      rodadaCorrente: rodada,
      naturezaPendencia: caso.estado === "DIVERGENTE" ? naturezaDaPendencia(todas) : null,
      jaDecidiu,
      podeDecidir: rodada !== null && autorizacao.autorizado,
      motivoBloqueio: rodada === null ? `Caso em ${caso.estado}.` : autorizacao.autorizado ? null : autorizacao.mensagem
    }
  };
}

export async function assumirCaso(
  provider: PersistenceProvider,
  sujeito: SujeitoCuradoria,
  casoId: string,
  duracaoMinutos: number
): Promise<{ ok: true; versao: TokenVersao; reservadoAte: string } | FalhaServico> {
  const principal = await exigirPrincipal(provider, sujeito);
  if (ehFalhaServico(principal)) return principal;

  const autores = await listarAutoresDeDecisoes(provider, casoId);
  const caso = await obterCaso(provider, casoId);
  if (!caso) return falha("CASO_INEXISTENTE", "Caso nao encontrado.", 404);

  const autorizacao = autorizarNoCaso(sujeito, "curadoria.caso.assumir", {
    casoId,
    autoresDecisoesAnteriores: autores,
    reservadoPor: caso.reservadoPor
  });
  if (!autorizacao.autorizado) return falhaDeAutorizacao(autorizacao);

  /**
   * Segregação NA RESERVA, não apenas na decisão.
   *
   * Um caso em `AGUARDANDO_CONFERENCIA` também precisa de reserva, senão duas
   * pessoas conferem ao mesmo tempo. Mas quem já decidiu não pode conferir — e,
   * se conseguisse RESERVAR, travaria o caso até a reserva expirar sem jamais
   * poder decidir. Bloquear já aqui evita esse impasse.
   *
   * A checagem não pode ser delegada a `autorizarNoCaso` com a capacidade da
   * conferência, porque aquela função exige que a reserva JÁ exista — e é
   * exatamente a reserva que se está pedindo.
   */
  const rodadaAposAssumir = rodadaDoEstado(caso.estado);
  if (rodadaAposAssumir === "CONFERENCIA" || rodadaAposAssumir === "ADJUDICACAO") {
    const capacidade: CapacidadeCuradoria =
      rodadaAposAssumir === "CONFERENCIA" ? "curadoria.conferencia.registrar" : "curadoria.divergencia.adjudicar";
    if (!possuiCapacidade(sujeito, capacidade)) {
      return falha("CAPACIDADE_AUSENTE", `Perfil sem a capacidade ${capacidade}.`, 403);
    }
    if (autores.includes(principal.principalId)) {
      return falha(
        "SEGREGACAO_FUNCOES",
        "Voce ja decidiu neste caso e nao pode assumir a rodada seguinte. Ela precisa de outra pessoa.",
        409
      );
    }
  }

  const r = await reservarCaso(provider, casoId, principal.principalId, duracaoMinutos);
  if (!r.reservado) return falha(r.codigo, r.mensagem, 409);
  return { ok: true, versao: r.versao, reservadoAte: r.reservadoAte };
}

export async function liberarCaso(
  provider: PersistenceProvider,
  sujeito: SujeitoCuradoria,
  casoId: string
): Promise<{ ok: true } | FalhaServico> {
  const principal = await exigirPrincipal(provider, sujeito);
  if (ehFalhaServico(principal)) return principal;

  const liberou = await liberarReserva(provider, casoId, principal.principalId);
  if (!liberou) {
    return falha("RESERVA_NAO_ENCONTRADA", "Voce nao detem a reserva deste caso.", 409);
  }
  return { ok: true };
}

export async function renovarCaso(
  provider: PersistenceProvider,
  sujeito: SujeitoCuradoria,
  casoId: string,
  duracaoMinutos: number
): Promise<{ ok: true } | FalhaServico> {
  const principal = await exigirPrincipal(provider, sujeito);
  if (ehFalhaServico(principal)) return principal;

  const renovou = await renovarReserva(provider, casoId, principal.principalId, duracaoMinutos);
  if (!renovou) {
    return falha("RESERVA_EXPIRADA", "Sua reserva expirou ou pertence a outra pessoa.", 409);
  }
  return { ok: true };
}

export type PedidoDecisao = {
  casoId: string;
  decisao: EntradaDecisao;
  versaoCasoVista: TokenVersao;
  proposta?: PropostaEntrada | null;
  idempotencyKey: string;
  correlacao?: string | null;
};

export type DecisaoAceita = {
  ok: true;
  estadoAnterior: EstadoCaso;
  estadoNovo: EstadoCaso;
  versao: TokenVersao;
  explicacao: string;
};

/**
 * Registra uma decisão humana. Único caminho de escrita de decisão.
 *
 * `pedido.decisao.rodada` é SOBRESCRITA pela rodada derivada do estado: o que o
 * cliente enviar nesse campo é ignorado de propósito.
 */
export async function decidir(
  provider: PersistenceProvider,
  sujeito: SujeitoCuradoria,
  pedido: PedidoDecisao
): Promise<DecisaoAceita | FalhaServico> {
  const principal = await exigirPrincipal(provider, sujeito);
  if (ehFalhaServico(principal)) return principal;

  const caso = await obterCaso(provider, pedido.casoId);
  if (!caso) return falha("CASO_INEXISTENTE", "Caso nao encontrado.", 404);

  /**
   * REENVIO ANTES DE QUALQUER OUTRA GUARDA.
   *
   * Se esta requisicao ja foi executada, ela nao e uma decisao nova: e a mesma
   * decisao chegando de novo porque a resposta se perdeu. Avaliar estado,
   * rodada, autorizacao ou versao antes disso produz a recusa errada — e a pior
   * delas e `SEGREGACAO_FUNCOES`, que diz ao revisor "voce ja decidiu aqui"
   * exatamente quando ele esta tentando descobrir se decidiu.
   */
  const repetida = await reproduzirDecisaoIdempotente(provider, {
    casoId: pedido.casoId,
    autorUsuarioId: principal.principalId,
    decisao: pedido.decisao,
    proposta: pedido.proposta ?? null,
    idempotencyKey: pedido.idempotencyKey,
    versaoCasoVista: pedido.versaoCasoVista
  });
  if (repetida) {
    if (!repetida.registrado) return falha(repetida.codigo, repetida.mensagem, 409);
    return {
      ok: true,
      estadoAnterior: repetida.estadoAnterior,
      estadoNovo: repetida.estadoNovo,
      versao: repetida.versao,
      explicacao: "Requisicao repetida: este e o desfecho ja registrado, nada foi gravado de novo."
    };
  }

  const rodada = rodadaDoEstado(caso.estado);
  if (!rodada) {
    return falha("ESTADO_SEM_DECISAO", `Nao se registra decisao a partir de ${caso.estado}.`, 409);
  }

  const capacidade: CapacidadeCuradoria =
    rodada === "CONFERENCIA"
      ? "curadoria.conferencia.registrar"
      : rodada === "ADJUDICACAO"
        ? "curadoria.divergencia.adjudicar"
        : "curadoria.decisao.registrar";

  const anteriores = await listarDecisoesDoCaso(provider, pedido.casoId);
  const autorizacao = autorizarNoCaso(sujeito, capacidade, {
    casoId: pedido.casoId,
    autoresDecisoesAnteriores: anteriores.map((d) => d.autorUsuarioId),
    reservadoPor: caso.reservadoPor
  });
  if (!autorizacao.autorizado) return falhaDeAutorizacao(autorizacao);

  // A rodada e o autor vem do servidor, nunca do cliente.
  const decisao: EntradaDecisao = { ...pedido.decisao, rodada };

  const validacao = validarDecisao(decisao);
  if (!validacao.valida) return falha(validacao.codigo, validacao.mensagem, 400);

  const primeira = anteriores.find((d) => d.rodada === "PRIMEIRA") ?? null;
  const desfecho = calcularDesfecho({
    estadoAtual: caso.estado,
    acao: inferirAcaoSemantica(caso, decisao),
    afetaCertidao: caso.afetaCertidao,
    fila: caso.fila,
    decisao,
    autorUsuarioId: principal.principalId,
    primeira: primeira
      ? {
          autorUsuarioId: primeira.autorUsuarioId,
          decisao: {
            resultado: primeira.resultado,
            relacao: primeira.relacao,
            justificativa: primeira.justificativa,
            evidenciasVistas: primeira.evidenciasVistas,
            propoeValor: false,
            rodada: "PRIMEIRA"
          }
        }
      : null
  });

  if (desfechoRecusado(desfecho)) return falha(desfecho.codigo, desfecho.mensagem, 409);

  const transicao = avaliarTransicao(caso.estado, desfecho.estadoAlvo, desfecho.motivo, {
    possuiPropostaElegivel: Boolean(pedido.proposta)
  });
  if (!transicao.permitida) return falha(transicao.codigo, transicao.mensagem, 409);

  const gravado = await registrarDecisao(provider, {
    casoId: pedido.casoId,
    autorUsuarioId: principal.principalId,
    rodada,
    decisao,
    versaoCasoVista: pedido.versaoCasoVista,
    estadoAlvo: desfecho.estadoAlvo,
    motivoTransicao: desfecho.motivo,
    proposta: pedido.proposta ?? null,
    idempotencyKey: pedido.idempotencyKey,
    correlacao: pedido.correlacao ?? null
  });

  if (!gravado.registrado) {
    const status = gravado.codigo === "DECISAO_INVALIDA" || gravado.codigo === "TOKEN_VERSAO_INVALIDO" ? 400 : 409;
    return falha(gravado.codigo, gravado.mensagem, status);
  }

  return {
    ok: true,
    estadoAnterior: gravado.estadoAnterior,
    estadoNovo: gravado.estadoNovo,
    versao: gravado.versao,
    explicacao: desfecho.explicacao
  };
}

/**
 * Deriva a ação semântica a partir do caso e da decisão.
 *
 * Conservador por construção: quando a relação não diz o contrário, assume-se a
 * ação mais exigente compatível com o assunto do caso. Errar para o lado de
 * pedir revisão a mais é barato; errar para menos pode fundir duas empresas.
 */
export function inferirAcaoSemantica(caso: CasoCuradoria, decisao: EntradaDecisao): AcaoSemantica {
  if (decisao.relacao === "MESMO_ESTABELECIMENTO" || decisao.relacao === "ALIAS_DENOMINACAO_HISTORICA") {
    return "FUSAO_IDENTIDADE";
  }
  if (decisao.relacao === "ENTIDADES_DISTINTAS") return "SEPARACAO_IDENTIDADE";
  if (decisao.propoeValor) return "ASSOCIACAO_CNPJ_AUSENTE";
  if (caso.afetaCertidao) return "INCLUSAO_VINCULO";
  return "CLASSIFICACAO_BAIXO_IMPACTO";
}

export type PedidoPublicacao = {
  casoId: string;
  versaoCasoVista: TokenVersao;
  idempotencyKey: string;
};

/**
 * Verifica a elegibilidade de publicação e devolve o veredito.
 *
 * A gravação na camada curada em si é a fatia seguinte; aqui a barreira já
 * existe e é a que importa: nenhum caminho publica sem decisão humana aprovada.
 */
export async function avaliarPublicacao(
  provider: PersistenceProvider,
  sujeito: SujeitoCuradoria,
  casoId: string
): Promise<
  | { ok: true; elegivel: boolean; fonte: string; codigo?: string; mensagem?: string }
  | FalhaServico
> {
  if (!possuiCapacidade(sujeito, "curadoria.publicacao.executar")) {
    return falha("CAPACIDADE_AUSENTE", "Perfil sem capacidade de publicar.", 403);
  }

  const caso = await obterCaso(provider, casoId);
  if (!caso) return falha("CASO_INEXISTENTE", "Caso nao encontrado.", 404);

  const decisoes = await listarDecisoesDoCaso(provider, casoId);
  const possuiProposta = await casoPossuiProposta(provider, casoId);
  const fonte = caso.fila === "PILOTO_REAL" ? await avaliarFontePiloto(provider, caso) : fonteSustentaPublicacao();

  const registradas: DecisaoRegistrada[] = decisoes.map((d) => ({
    autorUsuarioId: d.autorUsuarioId,
    rodada: d.rodada,
    resultado: d.resultado,
    totalEvidencias: d.evidenciasVistas.length
  }));

  const r = avaliarElegibilidadePublicacao({
    casoId,
    estado: caso.estado,
    fila: caso.fila,
    acao: caso.afetaCertidao ? "INCLUSAO_VINCULO" : "CLASSIFICACAO_BAIXO_IMPACTO",
    afetaResultadoDaCertidao: caso.afetaCertidao,
    decisoes: registradas,
    possuiProposta,
    // Atualidade REAL da fonte, pelo contrato da fatia 5. Enquanto o mecanismo
    // e o instante de atualizacao nao forem confirmados com o DBA, isto e
    // `false` — e essa e a resposta correta, nao uma limitacao a contornar.
    fonteAindaAtual: fonte.sustenta
  });

  if (r.elegivel) return { ok: true, elegivel: true, fonte: fonte.motivo };
  return {
    ok: true,
    elegivel: false,
    fonte: fonte.motivo,
    codigo: r.codigo,
    mensagem: r.mensagem
  };
}

// ---------------------------------------------------------------------------
// Publicacao na camada curada
// ---------------------------------------------------------------------------

export type PedidoPublicar = {
  casoId: string;
  versaoCasoVista: TokenVersao;
  motivo: string;
  idempotencyKey: string;
  correlacao: string | null;
};

export type PublicacaoAceita = {
  ok: true;
  publicacaoId: string;
  versao: number;
  entidadeId: string;
  supersededPublicacaoId: string | null;
  estadoNovo: EstadoCaso;
  versaoCaso: TokenVersao;
  repetida: boolean;
};

export const TAMANHO_MINIMO_MOTIVO_PUBLICACAO = 15;

/**
 * PUBLICA na camada curada.
 *
 * A ordem das barreiras e a mesma da decisao, e pelo mesmo motivo: a
 * elegibilidade e reavaliada aqui, ANTES da escrita, e revalidada DENTRO da
 * transacao pelo repositorio. Uma barreira so no servico deixaria a janela
 * entre avaliar e gravar.
 *
 * O que esta funcao NAO aceita do cliente: identificadores da entidade, chaves
 * de origem, relacao e snapshot. Tudo isso vem do CASO e da PROPOSTA ja
 * gravados — um cliente que pudesse declarar a chave de origem publicaria
 * conteudo que nenhum revisor conferiu.
 */
/**
 * Avaliacao de atualidade da fonte.
 *
 * INJETAVEL, com o default sendo a fonte REAL configurada. Existe por um motivo
 * so: a verificacao contra o SQL Server precisa exercitar os dois lados — que a
 * configuracao real BLOQUEIA a publicacao, e que o caminho completo funciona
 * quando a fonte sustenta. Sem injecao, o segundo lado exigiria alterar a
 * configuracao do laboratorio, e a alteracao ficaria depois valendo para tudo.
 *
 * Producao nunca passa este parametro. Quem passa esta declarando, no proprio
 * codigo de quem chama, que a atualidade dali nao veio da instalacao.
 */
export type AvaliadorDeFonte = () => { sustenta: boolean; motivo: string };

export async function publicar(
  provider: PersistenceProvider,
  sujeito: SujeitoCuradoria,
  pedido: PedidoPublicar,
  avaliarFonte: AvaliadorDeFonte = fonteSustentaPublicacao
): Promise<PublicacaoAceita | FalhaServico> {
  const principal = await exigirPrincipal(provider, sujeito);
  if (ehFalhaServico(principal)) return principal;

  if (!possuiCapacidade(sujeito, "curadoria.publicacao.executar")) {
    return falha("CAPACIDADE_AUSENTE", "Perfil sem capacidade de publicar.", 403);
  }

  if ((pedido.motivo ?? "").trim().length < TAMANHO_MINIMO_MOTIVO_PUBLICACAO) {
    return falha(
      "MOTIVO_OBRIGATORIO",
      `Publicar exige motivo de ao menos ${TAMANHO_MINIMO_MOTIVO_PUBLICACAO} caracteres. ` +
        "A camada curada alimenta consulta institucional; o registro precisa dizer por que.",
      400
    );
  }

  const payloadHash = hashPedidoPublicacao({
    casoId: pedido.casoId,
    atorPrincipalId: principal.principalId,
    motivo: pedido.motivo
  });

  /**
   * REENVIO ANTES DE QUALQUER OUTRA GUARDA — o mesmo defeito A-01, no caminho
   * da publicacao.
   *
   * Depois de publicar, o caso sai de `VALIDADO`. Avaliar a elegibilidade antes
   * de consultar a chave faz o reenvio receber `ESTADO_NAO_VALIDADO`, e o
   * supervisor conclui que a publicacao nao aconteceu — quando ela aconteceu e a
   * resposta apenas se perdeu. Foi assim que a verificacao contra o SQL Server
   * encontrou isto: a idempotencia so era consultada dentro do repositorio, e o
   * servico nunca chegava la.
   */
  const repetida = await avaliarIdempotenciaPublicacao(provider, pedido.idempotencyKey, payloadHash);
  if (repetida.estado === "CONFLITO") {
    return falha(
      "IDEMPOTENCIA_CONFLITO",
      "Esta chave de idempotencia ja foi usada para uma publicacao DIFERENTE. Gere uma chave nova.",
      409
    );
  }
  if (repetida.estado === "REPETIDA") {
    return {
      ok: true,
      publicacaoId: repetida.resultado.publicacaoId,
      versao: repetida.resultado.versao,
      entidadeId: repetida.resultado.entidadeId,
      supersededPublicacaoId: repetida.resultado.supersededPublicacaoId,
      estadoNovo: repetida.resultado.estadoNovo as EstadoCaso,
      versaoCaso: repetida.resultado.versaoCaso,
      repetida: true
    };
  }

  const caso = await obterCaso(provider, pedido.casoId);
  if (!caso) return falha("CASO_INEXISTENTE", "Caso nao encontrado.", 404);

  const decisoes = await listarDecisoesDoCaso(provider, pedido.casoId);
  const propostas = await listarPropostasDoCaso(provider, pedido.casoId);
  const fonte = caso.fila === "PILOTO_REAL" ? await avaliarFontePiloto(provider, caso) : avaliarFonte();

  const elegibilidade = avaliarElegibilidadePublicacao({
    casoId: pedido.casoId,
    estado: caso.estado,
    fila: caso.fila,
    acao: caso.afetaCertidao ? "INCLUSAO_VINCULO" : "CLASSIFICACAO_BAIXO_IMPACTO",
    afetaResultadoDaCertidao: caso.afetaCertidao,
    decisoes: decisoes.map((d) => ({
      autorUsuarioId: d.autorUsuarioId,
      rodada: d.rodada,
      resultado: d.resultado,
      totalEvidencias: d.evidenciasVistas.length
    })),
    possuiProposta: propostas.length > 0,
    fonteAindaAtual: fonte.sustenta
  });

  if (!elegibilidade.elegivel) {
    return falha(elegibilidade.codigo, elegibilidade.mensagem, 409);
  }

  /**
   * A FILA DE TREINO NAO PUBLICA.
   *
   * `INVESTIGACAO_REGRA` e `AMOSTRA_OURO` existem para exercitar e medir. Um
   * caso sintetico que alcancasse `curated.*` colocaria dado inventado na
   * camada que a certidao vai consultar — e ele sairia de la com a mesma
   * aparencia de um dado real.
   */
  /**
   * PILOTO_REAL publica — mas SÓ com o piloto ativo, e o que sai é marcado
   * `ambito = PILOTO_REAL` no banco ISOLADO do piloto, que a emissão nunca lê.
   * Numa instalação sem piloto, um caso PILOTO_REAL (que nem deveria existir
   * ali) é recusado como qualquer fila de treino.
   */
  const publicaNoPiloto = caso.fila === "PILOTO_REAL" && estadoPiloto().ativo;
  if (caso.fila !== "OPERACAO" && !publicaNoPiloto) {
    return falha(
      "FILA_NAO_PUBLICAVEL",
      `A fila ${caso.fila} nao publica na camada curada: ela existe para treinamento e medicao. ` +
        "Publicar daqui colocaria dado sintetico onde a certidao vai consultar.",
      409
    );
  }
  if (caso.fila === "OPERACAO" && estadoPiloto().ativo) {
    return falha(
      "FILA_NAO_PUBLICAVEL",
      "No piloto real so a fila PILOTO_REAL existe: um caso de OPERACAO aqui indica banco errado.",
      409
    );
  }

  /**
   * SNAPSHOT OBRIGATORIO na publicacao.
   *
   * Um caso sem `snapshotId` nao sabe dizer de qual versao da fonte ele nasceu.
   * Publica-lo produziria conteudo curado sem procedencia — exatamente o que o
   * achado 2.C descreve, so que com decisao humana por cima.
   */
  if (!caso.snapshotId) {
    return falha(
      "SNAPSHOT_AUSENTE",
      "Este caso nao registra de qual snapshot da fonte ele nasceu. Sem procedencia, a publicacao " +
        "nao pode ser rastreada ate a versao dos dados que a sustentou.",
      409
    );
  }

  const primeira = propostas[0];
  const relacaoDecidida = decisoes.find((d) => d.relacao !== null)?.relacao ?? "MESMO_ESTABELECIMENTO";
  const chavesOrigem = [caso.codigoPublico];

  const r = await publicarNaCamadaCurada(
    provider,
    {
      casoId: pedido.casoId,
      versaoCasoVista: pedido.versaoCasoVista,
      publicadoPorPrincipalId: principal.principalId,
      motivo: pedido.motivo.trim(),
      runId: caso.runId,
      snapshotId: caso.snapshotId,
      versaoRegras: VERSAO_REGRAS_DETECCAO,
      cnpjHash: primeira.valorPropostoHash,
      cnpjRaizHash: null,
      cnpjMascarado: primeira.valorPropostoMascarado,
      nomePreview: caso.assunto,
      nomeHash: primeira.valorOriginalHash,
      relacao: relacaoDecidida,
      fonte: publicaNoPiloto ? "snapshot_real" : "etcm",
      tabelaOrigem: publicaNoPiloto ? "curated.saneamento_pj_canonica" : "comum.pessoa_juridica",
      chavesOrigem,
      idempotencyKey: pedido.idempotencyKey,
      correlacao: pedido.correlacao,
      ambito: publicaNoPiloto ? "PILOTO_REAL" : "OPERACAO"
    },
    payloadHash
  );

  if (!r.publicado) {
    const status = r.codigo === "CASO_INEXISTENTE" ? 404 : 409;
    return falha(r.codigo, r.mensagem, status);
  }

  return {
    ok: true,
    publicacaoId: r.publicacaoId,
    versao: r.versao,
    entidadeId: r.entidadeId,
    supersededPublicacaoId: r.supersededPublicacaoId,
    estadoNovo: r.estadoNovo as EstadoCaso,
    versaoCaso: r.versaoCaso,
    repetida: r.repetida
  };
}

export type PedidoReabrir = {
  casoId: string;
  versaoCasoVista: TokenVersao;
  justificativa: string;
  correlacao: string | null;
};

export type ReaberturaAceita = {
  ok: true;
  versaoCaso: TokenVersao;
  entidadesSuspensas: number;
  publicacaoAnteriorId: string | null;
  aviso: string;
};

/**
 * REABRE um caso publicado.
 *
 * A publicacao anterior NAO e apagada: a entidade canonica fica SUSPENSA
 * (`ativa = 0`) e a publicacao registra quem reverteu, quando e por que. Os
 * consumidores distinguem pelo `ativa`; a auditoria continua encontrando tudo.
 *
 * Quem reabre precisa da capacidade de publicar. Reabrir tira conteudo de
 * circulacao, e tirar tem o mesmo peso de colocar.
 */
export async function reabrir(
  provider: PersistenceProvider,
  sujeito: SujeitoCuradoria,
  pedido: PedidoReabrir
): Promise<ReaberturaAceita | FalhaServico> {
  const principal = await exigirPrincipal(provider, sujeito);
  if (ehFalhaServico(principal)) return principal;

  if (!possuiCapacidade(sujeito, "curadoria.publicacao.executar")) {
    return falha(
      "CAPACIDADE_AUSENTE",
      "Perfil sem capacidade de reabrir publicacao. Tirar conteudo de circulacao tem o mesmo peso " +
        "de coloca-lo.",
      403
    );
  }

  const avaliacao = avaliarReversao({
    publicacaoId: pedido.casoId,
    solicitanteUsuarioId: principal.principalId,
    justificativa: pedido.justificativa,
    jaRevertida: false
  });
  if (!avaliacao.permitida) {
    return falha(avaliacao.codigo, avaliacao.mensagem, 400);
  }

  const r = await reabrirCasoPublicado(provider, {
    casoId: pedido.casoId,
    versaoCasoVista: pedido.versaoCasoVista,
    solicitantePrincipalId: principal.principalId,
    justificativa: pedido.justificativa.trim(),
    correlacao: pedido.correlacao
  });

  if (!r.reaberto) {
    return falha(r.codigo, r.mensagem, r.codigo === "CASO_INEXISTENTE" ? 404 : 409);
  }

  return {
    ok: true,
    versaoCaso: r.versaoCaso,
    entidadesSuspensas: r.entidadesSuspensas,
    publicacaoAnteriorId: r.publicacaoAnteriorId,
    aviso:
      `${r.entidadesSuspensas} entidade(s) da camada curada foram SUSPENSAS, nao apagadas. ` +
      "A publicacao anterior continua registrada com quem reverteu, quando e por que. " +
      `Justificativa minima: ${TAMANHO_MINIMO_JUSTIFICATIVA_REVERSAO} caracteres.`
  };
}

/** Historico de publicacoes do caso, vigentes e revertidas. */
export async function historicoPublicacoes(
  provider: PersistenceProvider,
  sujeito: SujeitoCuradoria,
  casoId: string
) {
  if (!possuiCapacidade(sujeito, "curadoria.caso.ler")) {
    return falha("CAPACIDADE_AUSENTE", "Perfil sem acesso a fila de curadoria.", 403);
  }
  return { ok: true as const, publicacoes: await listarPublicacoesDoCaso(provider, casoId) };
}
