/**
 * SERVIÇO DE PROVISIONAMENTO DE IDENTIDADE DA CURADORIA (ADR-022).
 *
 * Este é o módulo que atravessa a fronteira entre os dois armazenamentos, e a
 * coisa mais importante que ele faz é **não mentir sobre ela**.
 *
 * NÃO HÁ TRANSAÇÃO DISTRIBUÍDA. A autenticação vive em sql.js; a curadoria vive
 * em SQL Server. Não existe 2PC entre os dois, e simular um com compensação
 * automática seria pior: uma compensação que falha deixa o sistema em estado
 * que ninguém modelou. O que existe aqui é:
 *
 *   1. INTENÇÃO REGISTRADA ANTES DO EFEITO. A intenção vai para o sql.js, que
 *      é o lado que está de pé quando o outro cai.
 *   2. ESTADO EXPLÍCITO. `PENDENTE_SINCRONIZACAO` é resposta, não exceção.
 *   3. RETOMADA IDEMPOTENTE. A mesma chave repete o desfecho; a reconciliação
 *      reaplica o que faltou sem duplicar nada.
 *
 * ORDEM DAS ESCRITAS, e o porquê de cada posição:
 *
 *   sql.js: cria/acha o usuário   → o usuário passa a poder autenticar
 *   sql.js: registra a intenção   → a pendência sobrevive à queda do SQL Server
 *   SQL Server: projeta + perfis  → transação única do outro lado
 *   sql.js: conclui a intenção    → só depois do commit do outro lado
 *
 * Se a última etapa falhar, o estado local continua `PENDENTE_SINCRONIZACAO`
 * enquanto o SQL Server já tem a projeção. A reconciliação resolve: ela pergunta
 * ao SQL Server se o principal existe antes de tentar criá-lo.
 */

import type { PersistenceProvider } from "../../db/appDb/persistenceProvider";
import type { FonteIdentidadeLocal, ProvisionamentoLocal, UsuarioLocal } from "../../db/identidadeLocalRepository";
import { hashPassword, verifyPassword } from "../../auth/password";
import { logger } from "../../utils/logger";
import type { PerfilCuradoria } from "./capacidades";
import {
  avaliarPedidoProvisionamento,
  avaliarPedidoRevogacao,
  gerarSenhaInicial,
  hashPedidoProvisionamento,
  validarSenhaEscolhida,
  type EstadoProvisionamento
} from "./provisionamento";
import {
  avaliarIdempotenciaProvisionamento,
  listarPerfisDetalhados,
  obterPrincipalPorOrigem,
  projetarPrincipalEAtribuirPerfis,
  registrarEventoProvisionamento,
  revogarPerfis,
  revogarPrincipal,
  type PerfilAtribuido,
  type PrincipalCuradoria
} from "./provisionamentoRepository";

export type FalhaProvisionamento = {
  ok: false;
  codigo: string;
  mensagem: string;
  status: number;
};

function falha(codigo: string, mensagem: string, status: number): FalhaProvisionamento {
  return { ok: false, codigo, mensagem, status };
}

export function ehFalhaProvisionamento(r: unknown): r is FalhaProvisionamento {
  return (r as FalhaProvisionamento).ok === false;
}

export type AtorAdministrativo = {
  /** Id na fonte de autenticação. Vem da sessão, nunca do corpo. */
  origemUserId: number;
  username: string;
  papelLegado: "admin" | "analista" | "visualizador";
};

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export type SituacaoUsuarioProvisionado = {
  origemUserId: number;
  username: string;
  papelLegado: string;
  ativo: boolean;
  deveTrocarSenha: boolean;
  /** Estado da PROJEÇÃO. `null` = nunca houve pedido de provisionamento. */
  estadoProjecao: EstadoProvisionamento | null;
  principalUserId: number | null;
  ultimoErro: string | null;
  perfisVigentes: readonly PerfilCuradoria[];
  perfisRevogados: readonly PerfilCuradoria[];
  detalhePerfis: readonly PerfilAtribuido[];
};

/**
 * Situação de todos os usuários, cruzando as duas fontes.
 *
 * A lista sai da fonte de autenticação (é ela que sabe quem existe) e é
 * enriquecida com o que o banco da curadoria souber. Um usuário que exista só
 * no SQL Server apareceria como órfão — e é exatamente o que a reconciliação
 * precisa mostrar, então ele também é incluído ao final.
 */
export async function listarSituacaoDeProvisionamento(
  local: FonteIdentidadeLocal,
  provider: PersistenceProvider
): Promise<SituacaoUsuarioProvisionado[]> {
  const usuarios = await local.listarUsuarios();
  const provisionamentos = new Map<number, ProvisionamentoLocal>();
  for (const p of await local.listarProvisionamentos()) provisionamentos.set(p.userId, p);

  const situacoes: SituacaoUsuarioProvisionado[] = [];

  for (const u of usuarios) {
    const prov = provisionamentos.get(u.id) ?? null;
    const principal = await obterPrincipalPorOrigem(provider, u.id);
    const detalhe = principal ? await listarPerfisDetalhados(provider, principal.userId) : [];

    situacoes.push({
      origemUserId: u.id,
      username: u.username,
      papelLegado: u.role,
      ativo: u.ativo,
      deveTrocarSenha: u.deveTrocarSenha,
      estadoProjecao: resolverEstadoProjecao(prov, principal),
      principalUserId: principal?.userId ?? prov?.principalUserId ?? null,
      ultimoErro: prov?.ultimoErro ?? null,
      perfisVigentes: detalhe.filter((p) => p.revogadoEm === null).map((p) => p.perfil),
      perfisRevogados: detalhe.filter((p) => p.revogadoEm !== null).map((p) => p.perfil),
      detalhePerfis: detalhe
    });
  }

  return situacoes;
}

/**
 * Concilia os dois lados para dizer UM estado.
 *
 * Regra: o SQL Server é a verdade sobre a PROJEÇÃO (é onde ela mora); o sql.js é
 * a verdade sobre a INTENÇÃO. Projeção existente e ativa ganha de intenção
 * pendente — esse é o caso em que a etapa final caiu depois do commit do outro
 * lado, e insistir em "pendente" seria mostrar um problema já resolvido.
 */
function resolverEstadoProjecao(
  local: ProvisionamentoLocal | null,
  principal: PrincipalCuradoria | null
): EstadoProvisionamento | null {
  if (principal?.estado === "ATIVO") return "ATIVO";
  if (principal?.estado === "REVOGADO") return "REVOGADO";
  if (local) return local.estado;
  return null;
}

// ---------------------------------------------------------------------------
// Provisionar
// ---------------------------------------------------------------------------

export type PedidoProvisionarUsuario = {
  username: string;
  papelLegado: "admin" | "analista" | "visualizador";
  perfisCuradoria: readonly string[];
  podeVerCnpjIntegral: boolean;
  vincularUsuarioExistente: boolean;
  idempotencyKey: string;
  correlacao: string | null;
};

export type ProvisionamentoAceito = {
  ok: true;
  origemUserId: number;
  username: string;
  estadoProjecao: EstadoProvisionamento;
  principalUserId: number | null;
  perfisAplicados: readonly PerfilCuradoria[];
  reconciliouLinhaExistente: boolean;
  usuarioCriadoAgora: boolean;
  /**
   * Senha inicial, entregue UMA ÚNICA VEZ e só quando o usuário foi criado
   * agora. Não é armazenada em claro em lugar nenhum, não entra em log e não é
   * recuperável depois desta resposta.
   */
  senhaInicial: string | null;
  repetida: boolean;
  aviso: string | null;
};

/**
 * Provisiona um usuário da CP: cria (ou vincula) na fonte, projeta o principal
 * no banco da curadoria e atribui os perfis.
 *
 * O reenvio com a mesma chave devolve o mesmo desfecho — **exceto a senha
 * inicial**, que sai `null`. Guardar a senha para reproduzi-la no reenvio
 * significaria armazená-la em claro; entre repetir um segredo e admitir que ele
 * já foi entregue, a segunda opção é a correta. A mensagem diz o que fazer.
 */
export async function provisionarUsuario(
  local: FonteIdentidadeLocal,
  provider: PersistenceProvider,
  ator: AtorAdministrativo,
  pedido: PedidoProvisionarUsuario
): Promise<ProvisionamentoAceito | FalhaProvisionamento> {
  const payloadHash = hashPedidoProvisionamento({
    operacao: "provisionar",
    atorOrigemUserId: ator.origemUserId,
    username: pedido.username,
    perfis: pedido.perfisCuradoria,
    papelLegado: pedido.papelLegado,
    podeVerCnpjIntegral: pedido.podeVerCnpjIntegral
  });

  // ---------------------------------------------------------------- reenvio
  const repetida = await local.avaliarIdempotencia(pedido.idempotencyKey, "provisionar", payloadHash);
  if (repetida.estado === "CONFLITO") {
    return falha(
      "IDEMPOTENCIA_CONFLITO",
      "Esta chave de idempotencia ja foi usada para um pedido DIFERENTE. Gere uma chave nova.",
      409
    );
  }
  if (repetida.estado === "REPETIDA" && repetida.resultadoJson) {
    const anterior = JSON.parse(repetida.resultadoJson) as ProvisionamentoAceito;
    return {
      ...anterior,
      senhaInicial: null,
      repetida: true,
      aviso:
        "Requisicao repetida: este e o desfecho ja registrado. A senha inicial NAO e devolvida de " +
        "novo porque ela nunca foi armazenada. Se ela se perdeu, defina uma nova pelo proprio fluxo " +
        "administrativo."
    };
  }

  // ------------------------------------------------------------- avaliacao
  const existente = await local.buscarUsuarioPorUsername((pedido.username ?? "").trim().toLowerCase());

  const avaliacao = avaliarPedidoProvisionamento(
    {
      username: pedido.username,
      papelLegado: pedido.papelLegado,
      perfisCuradoria: pedido.perfisCuradoria,
      podeVerCnpjIntegral: pedido.podeVerCnpjIntegral,
      vincularUsuarioExistente: pedido.vincularUsuarioExistente
    },
    {
      atorOrigemUserId: ator.origemUserId,
      atorUsername: ator.username,
      usuarioExistenteId: existente?.id ?? null
    }
  );

  if (!avaliacao.permitido) {
    await registrarRecusa(provider, ator, pedido.username, avaliacao.codigo, avaliacao.mensagem, pedido.correlacao);
    const status = avaliacao.codigo === "USUARIO_JA_EXISTE" ? 409 : avaliacao.codigo === "AUTOCONCESSAO_VEDADA" ? 403 : 400;
    return falha(avaliacao.codigo, avaliacao.mensagem, status);
  }

  // ------------------------------------------- 1) usuario na fonte de auth
  let usuario: UsuarioLocal;
  let senhaInicial: string | null = null;
  let criadoAgora = false;

  if (existente) {
    usuario = existente;
  } else {
    senhaInicial = gerarSenhaInicial();
    usuario = await local.criarUsuario({
      username: avaliacao.username,
      passwordHash: await hashPassword(senhaInicial),
      role: pedido.papelLegado,
      canViewFullCnpj: pedido.podeVerCnpjIntegral,
      deveTrocarSenha: true
    });
    criadoAgora = true;
  }

  // ------------------------------------------------ 2) intencao registrada
  await local.registrarIntencao({
    userId: usuario.id,
    username: usuario.username,
    perfis: avaliacao.perfis
  });

  // ------------------------------- 3) projecao + perfis, transacao unica la
  try {
    /**
     * A resolucao do principal do ATOR fica DENTRO do try.
     *
     * Ela toca o SQL Server, entao com o banco fora do ar ela lanca — e, se
     * estivesse fora do bloco, a excecao escaparia e o metodo devolveria 500
     * depois de o usuario ja existir na fonte. Seria exatamente a falha parcial
     * invisivel que este desenho existe para eliminar, e foi um teste de queda
     * do banco que apontou isso.
     */
    const atorPrincipal = await obterPrincipalPorOrigem(provider, ator.origemUserId);

    const r = await projetarPrincipalEAtribuirPerfis(provider, {
      origemUserId: usuario.id,
      username: usuario.username,
      papelLegado: usuario.role,
      podeVerCnpjIntegral: usuario.canViewFullCnpj,
      perfis: avaliacao.perfis,
      atorPrincipalId: atorPrincipal?.userId ?? null,
      atorUsername: ator.username,
      correlacao: pedido.correlacao,
      idempotencyKey: pedido.idempotencyKey,
      payloadHash
    });

    // --------------------------------------------- 4) conclusao no sql.js
    await local.concluirProvisionamento(usuario.id, r.principalUserId);

    const aceito: ProvisionamentoAceito = {
      ok: true,
      origemUserId: usuario.id,
      username: usuario.username,
      estadoProjecao: "ATIVO",
      principalUserId: r.principalUserId,
      perfisAplicados: r.perfisAplicados,
      reconciliouLinhaExistente: r.reconciliouLinhaExistente,
      usuarioCriadoAgora: criadoAgora,
      senhaInicial: null,
      repetida: false,
      aviso: r.reconciliouLinhaExistente
        ? "O principal foi vinculado a uma linha ja existente no banco da curadoria, preservando a " +
          "autoria das decisoes anteriores daquele identificador."
        : null
    };

    // A senha NAO entra no resultado persistido: o reenvio nao pode repeti-la.
    await local.gravarIdempotencia(
      pedido.idempotencyKey,
      "provisionar",
      payloadHash,
      JSON.stringify(aceito)
    );

    return { ...aceito, senhaInicial };
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    // Log COM detalhe (o logger redige o que for sensivel), resposta SEM.
    logger.error(`Projecao do principal falhou para ${usuario.username}: ${mensagem}`);
    await local.registrarFalhaProvisionamento(usuario.id, mensagem);

    /**
     * FALHA PARCIAL — e ela é devolvida como ESTADO, com 202.
     *
     * O usuário existe e autentica; a competência ainda não foi concedida.
     * Devolver 500 diria "não aconteceu nada", o que é falso e faria o operador
     * tentar de novo às cegas. 202 com estado permite retomar pela mesma chave.
     */
    return {
      ok: true,
      origemUserId: usuario.id,
      username: usuario.username,
      estadoProjecao: "PENDENTE_SINCRONIZACAO",
      principalUserId: null,
      perfisAplicados: [],
      reconciliouLinhaExistente: false,
      usuarioCriadoAgora: criadoAgora,
      senhaInicial,
      repetida: false,
      aviso:
        "O usuario foi criado na base de autenticacao, mas o banco da curadoria nao respondeu: a " +
        "competencia NAO foi concedida. O pedido ficou PENDENTE_SINCRONIZACAO e pode ser retomado " +
        "pela reconciliacao, sem duplicar nada."
    };
  }
}

async function registrarRecusa(
  provider: PersistenceProvider,
  ator: AtorAdministrativo,
  username: string,
  codigo: string,
  mensagem: string,
  correlacao: string | null
): Promise<void> {
  try {
    const atorPrincipal = await obterPrincipalPorOrigem(provider, ator.origemUserId);
    await registrarEventoProvisionamento(provider, {
      alvoUserId: null,
      alvoOrigemUserId: null,
      alvoUsername: (username ?? "").slice(0, 150),
      atorUserId: atorPrincipal?.userId ?? null,
      atorUsername: ator.username,
      acao: "PROVISIONAMENTO_RECUSADO",
      perfil: null,
      resultado: "RECUSADO",
      motivo: `${codigo}: ${mensagem}`.slice(0, 1000),
      correlacao
    });
  } catch (erro) {
    // A recusa ja e a resposta; nao poder registra-la nao pode virar 500.
    logger.warn(
      `Nao foi possivel registrar a recusa de provisionamento na trilha: ` +
        `${erro instanceof Error ? erro.message : String(erro)}`
    );
  }
}

// ---------------------------------------------------------------------------
// Reconciliação
// ---------------------------------------------------------------------------

export type ResultadoReconciliacao = {
  ok: true;
  avaliados: number;
  concluidos: number;
  aindaPendentes: number;
  detalhes: Array<{ username: string; estado: EstadoProvisionamento; motivo: string }>;
};

/**
 * Retoma os provisionamentos pendentes.
 *
 * IDEMPOTENTE por construção: perguntar ao SQL Server se o principal já existe
 * antes de projetar é o que impede a segunda identidade para a mesma pessoa. A
 * própria `projetarPrincipalEAtribuirPerfis` faz essa checagem dentro da
 * transação; aqui a consulta serve para relatar o caso em que só a etapa final
 * local tinha falhado.
 */
export async function reconciliarProvisionamentos(
  local: FonteIdentidadeLocal,
  provider: PersistenceProvider,
  ator: AtorAdministrativo,
  correlacao: string | null
): Promise<ResultadoReconciliacao> {
  const pendentes = (await local.listarProvisionamentos()).filter(
    (p) => p.estado === "PENDENTE_SINCRONIZACAO"
  );

  const detalhes: ResultadoReconciliacao["detalhes"] = [];
  let concluidos = 0;

  /**
   * Resolver o principal do ATOR nao pode derrubar a reconciliacao inteira.
   *
   * Esta consulta toca o SQL Server, que e justamente o que pode estar fora do
   * ar — e reconciliar e a operacao que existe para o caso em que ele esteve.
   * Uma excecao aqui abortaria antes de avaliar qualquer pendencia, e o
   * operador receberia 500 em vez do relatorio de que nada pode ser retomado.
   * Cada tentativa por usuario reporta a indisponibilidade real.
   */
  let atorPrincipal: PrincipalCuradoria | null = null;
  try {
    atorPrincipal = await obterPrincipalPorOrigem(provider, ator.origemUserId);
  } catch {
    atorPrincipal = null;
  }

  for (const pendente of pendentes) {
    const perfis = pendente.perfisPendentes.filter((p): p is PerfilCuradoria => true) as PerfilCuradoria[];

    try {
      const jaProjetado = await obterPrincipalPorOrigem(provider, pendente.userId);

      if (jaProjetado && perfis.length === 0) {
        await local.concluirProvisionamento(pendente.userId, jaProjetado.userId);
        concluidos += 1;
        detalhes.push({
          username: pendente.username,
          estado: "ATIVO",
          motivo:
            "A projecao ja existia no banco da curadoria; so faltava concluir o registro local. " +
            "Nada foi criado de novo."
        });
        continue;
      }

      const usuario = await local.buscarUsuarioPorId(pendente.userId);
      if (!usuario) {
        detalhes.push({
          username: pendente.username,
          estado: "PENDENTE_SINCRONIZACAO",
          motivo: "O usuario nao existe mais na fonte de autenticacao. Nada foi projetado."
        });
        continue;
      }

      const r = await projetarPrincipalEAtribuirPerfis(provider, {
        origemUserId: usuario.id,
        username: usuario.username,
        papelLegado: usuario.role,
        podeVerCnpjIntegral: usuario.canViewFullCnpj,
        perfis,
        atorPrincipalId: atorPrincipal?.userId ?? null,
        atorUsername: ator.username,
        correlacao,
        // A reconciliacao gera a PROPRIA chave: ela nao e o reenvio do pedido
        // original, e reusar aquela chave faria a marca antiga bloquear esta.
        idempotencyKey: `reconc-${usuario.id}-${Date.now().toString(36)}`,
        payloadHash: hashPedidoProvisionamento({
          operacao: "reconciliar",
          atorOrigemUserId: ator.origemUserId,
          username: usuario.username,
          perfis
        })
      });

      await local.concluirProvisionamento(usuario.id, r.principalUserId);
      concluidos += 1;
      detalhes.push({
        username: usuario.username,
        estado: "ATIVO",
        motivo: `Projecao concluida; perfis aplicados: ${r.perfisAplicados.join(", ") || "nenhum"}.`
      });
    } catch (erro) {
      const mensagem = erro instanceof Error ? erro.message : String(erro);
      logger.error(`Reconciliacao falhou para ${pendente.username}: ${mensagem}`);
      await local.registrarFalhaProvisionamento(pendente.userId, mensagem);
      detalhes.push({
        username: pendente.username,
        estado: "PENDENTE_SINCRONIZACAO",
        motivo: "O banco da curadoria continua indisponivel para este usuario."
      });
    }
  }

  return {
    ok: true,
    avaliados: pendentes.length,
    concluidos,
    aindaPendentes: pendentes.length - concluidos,
    detalhes
  };
}

// ---------------------------------------------------------------------------
// Revogação
// ---------------------------------------------------------------------------

export type PedidoRevogarPerfis = {
  origemUserId: number;
  perfis: readonly string[];
  motivo: string;
  /** Revoga também o principal e desabilita o acesso. */
  desabilitarAcesso: boolean;
  idempotencyKey: string;
  correlacao: string | null;
};

export type RevogacaoAceita = {
  ok: true;
  origemUserId: number;
  username: string;
  revogados: readonly PerfilCuradoria[];
  jaRevogados: readonly PerfilCuradoria[];
  acessoDesabilitado: boolean;
  sessoesEncerradas: number;
  repetida: boolean;
};

/**
 * Revoga perfis e, opcionalmente, o acesso.
 *
 * Nada é apagado: perfis ficam marcados como revogados, o principal continua
 * existindo e as decisões permanecem atribuídas a ele. Uma decisão registrada é
 * o fato de que alguém decidiu algo num certo momento, e isso não deixa de ser
 * verdade porque a pessoa mudou de função.
 */
export async function revogarCompetencia(
  local: FonteIdentidadeLocal,
  provider: PersistenceProvider,
  ator: AtorAdministrativo,
  pedido: PedidoRevogarPerfis
): Promise<RevogacaoAceita | FalhaProvisionamento> {
  const usuario = await local.buscarUsuarioPorId(pedido.origemUserId);
  if (!usuario) return falha("USUARIO_INEXISTENTE", "Usuario nao encontrado.", 404);

  const avaliacao = avaliarPedidoRevogacao({
    alvoOrigemUserId: pedido.origemUserId,
    perfis: pedido.perfis,
    motivo: pedido.motivo
  });
  if (!avaliacao.permitido) {
    return falha(avaliacao.codigo, avaliacao.mensagem, avaliacao.codigo === "MOTIVO_OBRIGATORIO" ? 400 : 400);
  }

  const payloadHash = hashPedidoProvisionamento({
    operacao: "revogar",
    atorOrigemUserId: ator.origemUserId,
    username: usuario.username,
    perfis: avaliacao.perfis,
    motivo: pedido.motivo
  });

  const repetida = await avaliarIdempotenciaProvisionamento(
    provider,
    pedido.idempotencyKey,
    "revogar",
    payloadHash
  );
  if (repetida.estado === "CONFLITO") {
    return falha(
      "IDEMPOTENCIA_CONFLITO",
      "Esta chave de idempotencia ja foi usada para uma revogacao DIFERENTE. Gere uma chave nova.",
      409
    );
  }
  if (repetida.estado === "REPETIDA" && repetida.resultadoJson) {
    const anterior = JSON.parse(repetida.resultadoJson) as {
      revogados: PerfilCuradoria[];
      jaRevogados: PerfilCuradoria[];
    };
    return {
      ok: true,
      origemUserId: usuario.id,
      username: usuario.username,
      revogados: anterior.revogados,
      jaRevogados: anterior.jaRevogados,
      acessoDesabilitado: !usuario.ativo,
      sessoesEncerradas: 0,
      repetida: true
    };
  }

  const principal = await obterPrincipalPorOrigem(provider, usuario.id);
  if (!principal) {
    return falha(
      "USUARIO_NAO_PROVISIONADO",
      "Este usuario nao tem principal no banco da curadoria, entao nao ha competencia a revogar.",
      409
    );
  }

  const r = await revogarPerfis(provider, {
    principalUserId: principal.userId,
    origemUserId: usuario.id,
    username: usuario.username,
    perfis: avaliacao.perfis,
    motivo: pedido.motivo.trim(),
    atorPrincipalId: (await obterPrincipalPorOrigem(provider, ator.origemUserId))?.userId ?? null,
    atorUsername: ator.username,
    correlacao: pedido.correlacao,
    idempotencyKey: pedido.idempotencyKey,
    payloadHash
  });

  let sessoesEncerradas = 0;
  if (pedido.desabilitarAcesso) {
    await revogarPrincipal(provider, {
      principalUserId: principal.userId,
      origemUserId: usuario.id,
      username: usuario.username,
      motivo: pedido.motivo.trim(),
      atorPrincipalId: (await obterPrincipalPorOrigem(provider, ator.origemUserId))?.userId ?? null,
      atorUsername: ator.username,
      correlacao: pedido.correlacao
    });
    await local.definirAtivo(usuario.id, false);
    await local.marcarProvisionamentoRevogado(usuario.id);
    /**
     * Encerrar as sessões é o que torna a revogação imediata para quem já está
     * logado. Sem isto, a pessoa continuaria navegando — e só descobriria a
     * revogação ao tentar gravar, que é tarde demais para ser educado.
     */
    sessoesEncerradas = await local.encerrarSessoes(usuario.id);
  }

  return {
    ok: true,
    origemUserId: usuario.id,
    username: usuario.username,
    revogados: r.revogados,
    jaRevogados: r.jaRevogados,
    acessoDesabilitado: pedido.desabilitarAcesso,
    sessoesEncerradas,
    repetida: false
  };
}

/** Reabilita o acesso de quem foi desabilitado. Não devolve perfil nenhum. */
export async function reabilitarAcesso(
  local: FonteIdentidadeLocal,
  provider: PersistenceProvider,
  ator: AtorAdministrativo,
  origemUserId: number,
  correlacao: string | null
): Promise<{ ok: true; username: string } | FalhaProvisionamento> {
  const usuario = await local.buscarUsuarioPorId(origemUserId);
  if (!usuario) return falha("USUARIO_INEXISTENTE", "Usuario nao encontrado.", 404);

  await local.definirAtivo(origemUserId, true);

  const principal = await obterPrincipalPorOrigem(provider, origemUserId);
  await registrarEventoProvisionamento(provider, {
    alvoUserId: principal?.userId ?? null,
    alvoOrigemUserId: origemUserId,
    alvoUsername: usuario.username,
    atorUserId: (await obterPrincipalPorOrigem(provider, ator.origemUserId))?.userId ?? null,
    atorUsername: ator.username,
    acao: "ACESSO_REABILITADO",
    perfil: null,
    resultado: "CONCLUIDO",
    motivo:
      "Acesso reabilitado. Perfis de curadoria NAO foram restaurados: reconceder competencia e " +
      "ato separado e explicito.",
    correlacao
  });

  return { ok: true, username: usuario.username };
}

// ---------------------------------------------------------------------------
// Senha
// ---------------------------------------------------------------------------

export type ResultadoTrocaSenha =
  | { ok: true; sessoesEncerradas: number }
  | FalhaProvisionamento;

/**
 * Troca de senha pelo PRÓPRIO usuário.
 *
 * Exige a senha atual: sem isso, um cookie roubado viraria tomada de conta
 * permanente. Encerra as outras sessões ao final, que é o que torna a troca
 * eficaz contra uma sessão já comprometida.
 */
export async function trocarPropriaSenha(
  local: FonteIdentidadeLocal,
  origemUserId: number,
  senhaAtual: string,
  senhaNova: string,
  verificarSenhaAtual: (senha: string) => Promise<boolean>
): Promise<ResultadoTrocaSenha> {
  const usuario = await local.buscarUsuarioPorId(origemUserId);
  if (!usuario) return falha("USUARIO_INEXISTENTE", "Usuario nao encontrado.", 404);

  if (!(await verificarSenhaAtual(senhaAtual))) {
    return falha("SENHA_ATUAL_INVALIDA", "A senha atual nao confere.", 401);
  }

  if (senhaAtual === senhaNova) {
    return falha("SENHA_FRACA", "A senha nova precisa ser diferente da atual.", 400);
  }

  const politica = validarSenhaEscolhida(senhaNova);
  if (!politica.valida) return falha(politica.codigo, politica.mensagem, 400);

  await local.definirSenha(origemUserId, await hashPassword(senhaNova), false);
  const sessoesEncerradas = await local.encerrarSessoes(origemUserId);
  return { ok: true, sessoesEncerradas };
}

/** Reexportado para quem só precisa verificar a senha atual sem o AuthService. */
export { verifyPassword };
