/**
 * EXPIRAÇÃO DA SENHA PROVISÓRIA. Módulo puro.
 *
 * Toda senha definida com troca obrigatória (bootstrap, redefinição pelo CLI ou
 * senha gerada no provisionamento) ganha prazo: `SENHA_PROVISORIA_VALIDADE_HORAS`
 * (padrão 72 h) a partir da definição. Expirada e não trocada, o login é
 * recusado com `SENHA_PROVISORIA_EXPIRADA` e só o operador redefine
 * (`provisionar-revisores.ts --redefinir-senha-provisoria <nome>`).
 *
 * Sem bloqueio retroativo: contas que já tinham troca pendente quando a regra
 * entrou (coluna nula) recebem o prazo contado a partir da primeira partida da
 * release que trouxe a regra — nunca a partir da definição antiga.
 */

export const CODIGO_SENHA_PROVISORIA_EXPIRADA = "SENHA_PROVISORIA_EXPIRADA";
export const MENSAGEM_SENHA_PROVISORIA_EXPIRADA =
  "A senha provisoria expirou sem ter sido trocada. Procure o operador do piloto para receber uma nova.";

export function expiracaoSenhaProvisoria(agora: Date, horas: number): string {
  return new Date(agora.getTime() + horas * 3_600_000).toISOString();
}

/** Só expira quem ainda deve trocar a senha e tem prazo registrado e vencido. */
export function senhaProvisoriaExpirada(u: { deveTrocarSenha: boolean; expiraEm: string | null | undefined }, agora: Date): boolean {
  if (!u.deveTrocarSenha || !u.expiraEm) return false;
  const limite = Date.parse(u.expiraEm);
  return Number.isFinite(limite) && limite <= agora.getTime();
}
