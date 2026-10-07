/**
 * AUTORIZAÇÃO DA CURADORIA POR CAPACIDADE E POR OBJETO (§10 do prompt).
 *
 * O PROBLEMA: `src/server/auth/rbac.ts` autoriza por NÍVEL
 * (`visualizador < analista < admin`, com `roleLevel[user.role] >= roleLevel[min]`).
 * Um nível é um número, e números não sabem quem decidiu antes. Por isso o RBAC
 * atual não consegue exprimir a regra central da dupla revisão:
 *
 *     "o conferente não pode validar a própria primeira decisão"
 *
 * Essa regra depende do OBJETO (o caso e seu histórico), não do usuário. Nenhum
 * `requireRole` a implementa. Daí este módulo: capacidades nomeadas por ação,
 * mais uma checagem que recebe o contexto do caso.
 *
 * Duas consequências deliberadas, ambas exigidas pela §10:
 *
 *   - `admin_tecnico` NÃO recebe capacidade de decidir, adjudicar ou publicar.
 *     Privilégio técnico não concede competência de homologação negocial.
 *   - `robo` só registra candidatos. Não aprova, não adjudica, não publica.
 *
 * Este módulo COEXISTE com o RBAC existente; não o substitui e não o afrouxa.
 * Módulo PURO: sem I/O.
 */

import type { UserRole } from "../../auth/rbac";

export const CAPACIDADES_CURADORIA = [
  /** Ver a fila e o detalhe dos casos autorizados. */
  "curadoria.caso.ler",
  /** Assumir (reservar) um caso para si. */
  "curadoria.caso.assumir",
  /** Registrar a PRIMEIRA decisão sobre um caso. */
  "curadoria.decisao.registrar",
  /** Registrar a SEGUNDA revisão (conferência). */
  "curadoria.conferencia.registrar",
  /** Resolver divergência entre revisores. */
  "curadoria.divergencia.adjudicar",
  /** Aplicar decisão validada à camada curada. */
  "curadoria.publicacao.executar",
  /** Criar/alterar regras de qualidade e parâmetros de detecção. */
  "curadoria.regra.administrar",
  /** Ver identificador completo (CNPJ) sob finalidade declarada e auditada. */
  "curadoria.identidade.verIntegral",
  /** Registrar achados/candidatos (o robô e os jobs). */
  "curadoria.candidato.registrar",
  // Consolidação derivada (ADR-024). A LEITURA é aberta a toda conta ativa
  // autenticada (contrato da fatia integral); a capacidade de leitura existe
  // para nomear o ato e aparecer na situação do sujeito, não para fechar a rota.
  "consolidacao.entidade.ler",
  /** CONFIRMAR, CORRIGIR, SEPARAR e REJEITAR um resultado do robô. */
  "consolidacao.decisao.registrar",
  /** Unir manualmente duas ou mais entidades. */
  "consolidacao.entidade.unir",
  /** Exclusão LÓGICA de entidade da camada derivada. */
  "consolidacao.entidade.excluir",
  "consolidacao.entidade.restaurar",
  "consolidacao.decisao.desfazer",
  "consolidacao.decisao.refazer",
  /** Reverter execução inteira sem conferência humana posterior. */
  "consolidacao.execucao.reverter",
  /** Reverter execução mesmo com decisões humanas (flag explícita). */
  "consolidacao.execucao.reverterComDecisoes",
  // Emissão por CNPJ (ADR-025). Só o `curador_pleno` recebe, por pertencer à lista completa.
  /** Consultar CNPJ, criar lote, reavaliar e ver pedidos da emissão. */
  "certidao.emissao.solicitar",
  /** Conferir (ou recusar) e emitir a minuta. Quem solicitou não confere a própria emissão. */
  "certidao.emissao.conferir",
  /** Decidir caso de saneamento originado de pedido de certidão (vincular / não é a mesma). */
  "certidao.saneamento.decidir"
] as const;

export type CapacidadeCuradoria = (typeof CAPACIDADES_CURADORIA)[number];

export const PERFIS_CURADORIA = [
  "revisor_cp",
  "conferente_cp",
  "supervisor_cp",
  "admin_tecnico",
  "auditor",
  "robo",
  /** Revisor com plenos poderes sobre a consolidação derivada (ADR-024). */
  "curador_pleno"
] as const;

export type PerfilCuradoria = (typeof PERFIS_CURADORIA)[number];

/**
 * Capacidades por perfil.
 *
 * `revisor_cp` e `conferente_cp` têm conjuntos quase iguais — a diferença entre
 * primeira revisão e conferência NÃO está no perfil, está no objeto. Os dois
 * servidores da CP alternam os papéis (§10), então ambos carregam as duas
 * capacidades; o que impede alguém de conferir a si mesmo é
 * `autorizarNoCaso`, não a tabela abaixo.
 */
const CAPACIDADES_POR_PERFIL: Record<PerfilCuradoria, readonly CapacidadeCuradoria[]> = {
  // Os perfis de conferência mantêm o que já podiam na consolidação antes da
  // ADR-024 (confirmar/corrigir/separar/rejeitar e desfazer a última decisão).
  revisor_cp: ["curadoria.caso.ler", "curadoria.caso.assumir", "curadoria.decisao.registrar", "curadoria.conferencia.registrar",
    "consolidacao.entidade.ler", "consolidacao.decisao.registrar", "consolidacao.decisao.desfazer"],
  conferente_cp: ["curadoria.caso.ler", "curadoria.caso.assumir", "curadoria.decisao.registrar", "curadoria.conferencia.registrar",
    "consolidacao.entidade.ler", "consolidacao.decisao.registrar", "consolidacao.decisao.desfazer"],
  supervisor_cp: [
    "curadoria.caso.ler",
    "curadoria.caso.assumir",
    "curadoria.decisao.registrar",
    "curadoria.conferencia.registrar",
    "curadoria.divergencia.adjudicar",
    "curadoria.publicacao.executar",
    "consolidacao.entidade.ler",
    "consolidacao.decisao.registrar",
    "consolidacao.decisao.desfazer"
  ],
  // Opera a aplicação; não homologa dado. Ver cabeçalho.
  admin_tecnico: ["curadoria.caso.ler", "curadoria.regra.administrar", "consolidacao.entidade.ler"],
  auditor: ["curadoria.caso.ler", "consolidacao.entidade.ler"],
  robo: ["curadoria.candidato.registrar"],
  // Todas as capacidades, inclusive visão integral. A segregação por objeto da
  // curadoria legada (`autorizarNoCaso`) continua valendo: ninguém confere a si mesmo.
  curador_pleno: CAPACIDADES_CURADORIA
};

/**
 * Perfis derivados do papel legado, para o sistema seguir funcionando antes de
 * os perfis de curadoria serem atribuídos.
 *
 * DELIBERADAMENTE CONSERVADOR: nenhum papel legado vira revisor, conferente ou
 * supervisor. §10 diz que "o administrador cadastra os dois servidores e atribui
 * permissões" — atribuir é um ato explícito. Herdar curadoria de um `analista`
 * existente daria competência de homologação a quem nunca a recebeu.
 */
export function perfisDerivadosDoPapelLegado(role: UserRole): readonly PerfilCuradoria[] {
  switch (role) {
    case "admin":
      return ["admin_tecnico"];
    case "analista":
      return ["auditor"];
    case "visualizador":
      return ["auditor"];
    default: {
      // Exaustividade verificada em tempo de compilação.
      const _exaustivo: never = role;
      return _exaustivo;
    }
  }
}

export type SujeitoCuradoria = {
  /**
   * PRINCIPAL no banco da curadoria (ADR-022). É este número que aparece como
   * autoria de decisão e como dono de reserva, e é contra ele que a segregação
   * de funções compara.
   *
   * `null` quando o usuário autenticado ainda não tem projeção. Antes da
   * ADR-022 este campo era o id da sessão, e os dois só coincidiam por efeito
   * colateral do `IDENTITY_INSERT` da migração *shadow* — uma coincidência que
   * sustentava a autoria de decisão institucional.
   */
  usuarioId: number | null;
  /**
   * Identidade vinda da SESSÃO autenticada, nunca do corpo da requisição (§6).
   * É o id IMUTÁVEL na fonte de autenticação, e nunca é usado como chave
   * estrangeira no banco da curadoria.
   */
  origemUsuarioId: number;
  papelLegado: UserRole;
  /** Perfis de curadoria explicitamente atribuídos. */
  perfisCuradoria: readonly PerfilCuradoria[];
  /** Espelha `can_view_full_cnpj` de `app.users`. */
  podeVerCnpjIntegral: boolean;
};

/** Perfis efetivos: os atribuídos, ou a derivação conservadora do papel legado. */
export function perfisEfetivos(sujeito: SujeitoCuradoria): readonly PerfilCuradoria[] {
  return sujeito.perfisCuradoria.length > 0
    ? sujeito.perfisCuradoria
    : perfisDerivadosDoPapelLegado(sujeito.papelLegado);
}

export function capacidadesDe(sujeito: SujeitoCuradoria): readonly CapacidadeCuradoria[] {
  const conjunto = new Set<CapacidadeCuradoria>();
  for (const perfil of perfisEfetivos(sujeito)) {
    for (const cap of CAPACIDADES_POR_PERFIL[perfil]) conjunto.add(cap);
  }
  // A visão de identidade integral é um flag por USUÁRIO, não por perfil: ela
  // depende de autorização de dado pessoal, não de papel no fluxo.
  if (sujeito.podeVerCnpjIntegral) conjunto.add("curadoria.identidade.verIntegral");
  return [...conjunto];
}

export function possuiCapacidade(sujeito: SujeitoCuradoria, capacidade: CapacidadeCuradoria): boolean {
  return capacidadesDe(sujeito).includes(capacidade);
}

/**
 * Contexto do CASO necessário para a checagem por objeto.
 *
 * `autoresDecisoesAnteriores` é o que torna a segregação de funções possível.
 */
export type ContextoCasoAutorizacao = {
  casoId: string;
  /** IDs dos usuários que já decidiram neste caso, em qualquer rodada. */
  autoresDecisoesAnteriores: readonly number[];
  /** Quem detém a reserva agora, se alguém. */
  reservadoPor: number | null;
};

export type CodigoRecusaAutorizacao =
  | "CAPACIDADE_AUSENTE"
  | "SEGREGACAO_FUNCOES"
  | "RESERVA_DE_OUTRO_USUARIO"
  | "RESERVA_AUSENTE"
  | "USUARIO_NAO_PROVISIONADO";

export type ResultadoAutorizacao =
  | { autorizado: true }
  | { autorizado: false; codigo: CodigoRecusaAutorizacao; mensagem: string };

/**
 * Ações que exigem que o usuário detenha a reserva do caso. Decidir sobre um
 * caso reservado por outra pessoa produz decisão concorrente sobre a mesma
 * versão — o problema que a §10.4 manda evitar.
 */
const ACOES_QUE_EXIGEM_RESERVA: readonly CapacidadeCuradoria[] = [
  "curadoria.decisao.registrar",
  "curadoria.conferencia.registrar"
];

/**
 * Ações sujeitas à segregação de funções: quem já decidiu no caso não pode
 * executá-las.
 *
 * A adjudicação entra aqui por escolha conservadora. A §10 não diz
 * explicitamente que o adjudicador não pode ter votado antes, mas um supervisor
 * que resolve a divergência da qual ele próprio é parte decide em causa
 * própria. A §4 manda manter a opção conservadora para efeitos administrativos.
 * Se a CP homologar o contrário, esta lista é o único ponto a mudar.
 */
const ACOES_COM_SEGREGACAO: readonly CapacidadeCuradoria[] = [
  "curadoria.conferencia.registrar",
  "curadoria.divergencia.adjudicar"
];

/**
 * Ações que GRAVAM com autoria e, por isso, exigem principal projetado.
 *
 * Sem principal não há a que vincular a autoria: a gravação estouraria numa
 * violação de FOREIGN KEY, que vira 500 e não diz nada útil a ninguém. A recusa
 * aqui é defesa em profundidade — o serviço já checa antes de escrever —, e
 * existe porque este módulo é onde a regra pode ser lida e testada sem banco.
 *
 * Leitura fica de fora de propósito: quem ainda não foi provisionado consegue
 * acompanhar a fila e ver o aviso, o que é melhor do que um erro sem
 * explicação.
 */
const ACOES_QUE_EXIGEM_PRINCIPAL: readonly CapacidadeCuradoria[] = [
  "curadoria.caso.assumir",
  "curadoria.decisao.registrar",
  "curadoria.conferencia.registrar",
  "curadoria.divergencia.adjudicar",
  "curadoria.publicacao.executar",
  "curadoria.candidato.registrar"
];

/**
 * Autoriza uma ação sobre um caso específico. É esta função — e não
 * `requireRole` — que as rotas de curadoria devem chamar.
 */
export function autorizarNoCaso(
  sujeito: SujeitoCuradoria,
  capacidade: CapacidadeCuradoria,
  contexto: ContextoCasoAutorizacao
): ResultadoAutorizacao {
  if (!possuiCapacidade(sujeito, capacidade)) {
    return {
      autorizado: false,
      codigo: "CAPACIDADE_AUSENTE",
      mensagem: `Perfil sem a capacidade ${capacidade}.`
    };
  }

  if (ACOES_QUE_EXIGEM_PRINCIPAL.includes(capacidade) && sujeito.usuarioId === null) {
    return {
      autorizado: false,
      codigo: "USUARIO_NAO_PROVISIONADO",
      mensagem:
        "Seu usuario ainda nao tem principal no banco da curadoria, entao nenhuma acao sua pode ser " +
        "registrada com autoria. E um cadastro administrativo, nao um problema do seu acesso."
    };
  }

  if (
    ACOES_COM_SEGREGACAO.includes(capacidade) &&
    sujeito.usuarioId !== null &&
    contexto.autoresDecisoesAnteriores.includes(sujeito.usuarioId)
  ) {
    return {
      autorizado: false,
      codigo: "SEGREGACAO_FUNCOES",
      mensagem:
        `O usuario ja registrou decisao no caso ${contexto.casoId} e nao pode executar ${capacidade}. ` +
        "A segunda conferencia precisa de outra pessoa."
    };
  }

  if (ACOES_QUE_EXIGEM_RESERVA.includes(capacidade)) {
    if (contexto.reservadoPor === null) {
      return {
        autorizado: false,
        codigo: "RESERVA_AUSENTE",
        mensagem: `O caso ${contexto.casoId} nao esta reservado. Assuma a tarefa antes de decidir.`
      };
    }
    if (contexto.reservadoPor !== sujeito.usuarioId) {
      return {
        autorizado: false,
        codigo: "RESERVA_DE_OUTRO_USUARIO",
        mensagem: `O caso ${contexto.casoId} esta reservado por outro usuario.`
      };
    }
  }

  return { autorizado: true };
}
