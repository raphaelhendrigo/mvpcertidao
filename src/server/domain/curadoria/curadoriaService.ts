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
import { fonteSustentaPublicacao } from "../fonte/fonteAtual";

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
 * Um perfil desconhecido na tabela é IGNORADO, não tratado como erro: uma linha
 * órfã de uma versão futura não pode impedir alguém de trabalhar, e ignorar
 * concede menos poder do que adivinhar.
 */
export async function carregarSujeito(
  provider: PersistenceProvider,
  sessao: SessaoAutenticada
): Promise<SujeitoCuradoria> {
  const brutos = await listarPerfisDoUsuario(provider, sessao.usuarioId);
  return {
    usuarioId: sessao.usuarioId,
    papelLegado: sessao.papelLegado,
    perfisCuradoria: brutos.filter(ehPerfilConhecido),
    podeVerCnpjIntegral: sessao.podeVerCnpjIntegral
  };
}

export type ResumoSujeito = {
  usuarioId: number;
  perfis: readonly PerfilCuradoria[];
  capacidades: readonly CapacidadeCuradoria[];
  /** Perfis vieram da tabela ou da derivação conservadora do papel legado? */
  perfisAtribuidosExplicitamente: boolean;
};

export function resumirSujeito(sujeito: SujeitoCuradoria): ResumoSujeito {
  return {
    usuarioId: sujeito.usuarioId,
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
async function recusarSeNaoProvisionado(
  provider: PersistenceProvider,
  sujeito: SujeitoCuradoria
): Promise<FalhaServico | null> {
  if (await usuarioExisteNaCuradoria(provider, sujeito.usuarioId)) return null;
  return falha(
    "USUARIO_NAO_PROVISIONADO",
    "Seu usuario ainda nao foi provisionado no banco da curadoria, entao nenhuma decisao " +
      "sua pode ser registrada com autoria. Procure a equipe tecnica: e um cadastro " +
      "administrativo, nao um erro do seu acesso.",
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
  const naoProvisionado = await recusarSeNaoProvisionado(provider, sujeito);
  if (naoProvisionado) return naoProvisionado;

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
    if (autores.includes(sujeito.usuarioId)) {
      return falha(
        "SEGREGACAO_FUNCOES",
        "Voce ja decidiu neste caso e nao pode assumir a rodada seguinte. Ela precisa de outra pessoa.",
        409
      );
    }
  }

  const r = await reservarCaso(provider, casoId, sujeito.usuarioId, duracaoMinutos);
  if (!r.reservado) return falha(r.codigo, r.mensagem, 409);
  return { ok: true, versao: r.versao, reservadoAte: r.reservadoAte };
}

export async function liberarCaso(
  provider: PersistenceProvider,
  sujeito: SujeitoCuradoria,
  casoId: string
): Promise<{ ok: true } | FalhaServico> {
  const liberou = await liberarReserva(provider, casoId, sujeito.usuarioId);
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
  const renovou = await renovarReserva(provider, casoId, sujeito.usuarioId, duracaoMinutos);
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
  const naoProvisionado = await recusarSeNaoProvisionado(provider, sujeito);
  if (naoProvisionado) return naoProvisionado;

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
    autorUsuarioId: sujeito.usuarioId,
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
    autorUsuarioId: sujeito.usuarioId,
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
    autorUsuarioId: sujeito.usuarioId,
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
  const fonte = fonteSustentaPublicacao();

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
