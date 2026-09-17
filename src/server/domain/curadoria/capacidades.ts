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
  "curadoria.candidato.registrar"
] as const;

export type CapacidadeCuradoria = (typeof CAPACIDADES_CURADORIA)[number];

export const PERFIS_CURADORIA = [
  "revisor_cp",
  "conferente_cp",
  "supervisor_cp",
  "admin_tecnico",
  "auditor",
  "robo"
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
  revisor_cp: ["curadoria.caso.ler", "curadoria.caso.assumir", "curadoria.decisao.registrar", "curadoria.conferencia.registrar"],
  conferente_cp: ["curadoria.caso.ler", "curadoria.caso.assumir", "curadoria.decisao.registrar", "curadoria.conferencia.registrar"],
  supervisor_cp: [
    "curadoria.caso.ler",
    "curadoria.caso.assumir",
    "curadoria.decisao.registrar",
    "curadoria.conferencia.registrar",
    "curadoria.divergencia.adjudicar",
    "curadoria.publicacao.executar"
  ],
  // Opera a aplicação; não homologa dado. Ver cabeçalho.
  admin_tecnico: ["curadoria.caso.ler", "curadoria.regra.administrar"],
  auditor: ["curadoria.caso.ler"],
  robo: ["curadoria.candidato.registrar"]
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
  /** Identidade vinda da SESSÃO autenticada, nunca do corpo da requisição (§6). */
  usuarioId: number;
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
  | "RESERVA_AUSENTE";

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

  if (ACOES_COM_SEGREGACAO.includes(capacidade) && contexto.autoresDecisoesAnteriores.includes(sujeito.usuarioId)) {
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
