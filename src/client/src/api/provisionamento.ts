import { api } from "./client";

/**
 * Cliente do provisionamento de identidade da curadoria (ADR-022).
 *
 * O que NÃO existe aqui, de propósito: nenhuma função envia senha, e nenhuma
 * função lê senha. O servidor gera a senha inicial e a devolve UMA vez, na
 * resposta de `provisionarUsuario`. Não há como pedi-la de novo — perder a
 * senha leva a definir outra, não a recuperar aquela.
 */

export type PerfilCuradoria =
  | "revisor_cp"
  | "conferente_cp"
  | "supervisor_cp"
  | "admin_tecnico"
  | "auditor"
  | "robo";

export type EstadoProjecao = "PENDENTE_SINCRONIZACAO" | "ATIVO" | "REVOGADO";

export type PerfilAtribuido = {
  perfil: PerfilCuradoria;
  atribuidoPor: number | null;
  atribuidoEm: string;
  /** Preenchido quando revogado. A linha NUNCA some: revogar marca, não apaga. */
  revogadoEm: string | null;
  revogadoPor: number | null;
  revogadoMotivo: string | null;
};

export type SituacaoUsuario = {
  origemUserId: number;
  username: string;
  papelLegado: string;
  ativo: boolean;
  deveTrocarSenha: boolean;
  /** `null` = nunca houve pedido de provisionamento para este usuário. */
  estadoProjecao: EstadoProjecao | null;
  principalUserId: number | null;
  ultimoErro: string | null;
  perfisVigentes: PerfilCuradoria[];
  perfisRevogados: PerfilCuradoria[];
  detalhePerfis: PerfilAtribuido[];
};

export type ProvisionamentoAceito = {
  ok: true;
  origemUserId: number;
  username: string;
  estadoProjecao: EstadoProjecao;
  principalUserId: number | null;
  perfisAplicados: PerfilCuradoria[];
  reconciliouLinhaExistente: boolean;
  usuarioCriadoAgora: boolean;
  /** Entregue UMA vez. Não é armazenada em claro e não volta num reenvio. */
  senhaInicial: string | null;
  repetida: boolean;
  aviso: string | null;
};

export function listarProvisionamento(): Promise<{ usuarios: SituacaoUsuario[] }> {
  return api("/api/curadoria/provisionamento");
}

export function provisionarUsuario(
  envio: {
    username: string;
    papelLegado: "admin" | "analista" | "visualizador";
    perfisCuradoria: PerfilCuradoria[];
    podeVerCnpjIntegral: boolean;
    vincularUsuarioExistente: boolean;
  },
  idempotencyKey: string
): Promise<ProvisionamentoAceito> {
  return api("/api/curadoria/provisionamento", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(envio)
  });
}

export function reconciliarProvisionamento(): Promise<{
  ok: true;
  avaliados: number;
  concluidos: number;
  aindaPendentes: number;
  detalhes: Array<{ username: string; estado: EstadoProjecao; motivo: string }>;
}> {
  return api("/api/curadoria/provisionamento/reconciliar", { method: "POST", body: "{}" });
}

export function revogarCompetencia(
  envio: {
    origemUserId: number;
    perfis: PerfilCuradoria[];
    motivo: string;
    desabilitarAcesso: boolean;
  },
  idempotencyKey: string
): Promise<{
  ok: true;
  username: string;
  revogados: PerfilCuradoria[];
  jaRevogados: PerfilCuradoria[];
  acessoDesabilitado: boolean;
  sessoesEncerradas: number;
  repetida: boolean;
}> {
  return api("/api/curadoria/provisionamento/revogar", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(envio)
  });
}

export function reabilitarAcesso(origemUserId: number): Promise<{ ok: true; username: string }> {
  return api("/api/curadoria/provisionamento/reabilitar", {
    method: "POST",
    body: JSON.stringify({ origemUserId })
  });
}

export function trocarPropriaSenha(
  senhaAtual: string,
  senhaNova: string
): Promise<{ ok: true; sessoesEncerradas: number }> {
  return api("/api/auth/senha", {
    method: "POST",
    body: JSON.stringify({ senhaAtual, senhaNova })
  });
}
