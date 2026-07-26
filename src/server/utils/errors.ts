import { randomUUID } from "node:crypto";
// Importa o modulo SEM dependencias, nunca o `logger` — ver redact.ts para o
// motivo (arrastar `config/env` para todo grafo de importacao).
import { redactSensitiveDocuments } from "./redact";

/**
 * Erro de aplicacao com controle EXPLICITO de exposicao.
 *
 * REGRA (Fase 6): `expose` passa a ser `statusCode < 500` por padrao.
 *
 * Antes o padrao era `true`, e isso vazava detalhes internos em erros 500. Os
 * proprios erros desta base incluem host, instancia, database e login nas
 * mensagens (ex.: `APP_DB_RUNTIME_ENVIRONMENT_REJECTED`, guardas de migration) —
 * uteis no log, inaceitaveis na resposta HTTP.
 *
 * Para expor uma mensagem de 5xx e preciso dizer explicitamente
 * `expose = true`, e so quando o texto for seguro e util ao consulente
 * (ex.: "servico indisponivel"), nunca quando contiver topologia ou identidade.
 */
export class AppError extends Error {
  public readonly expose: boolean;

  constructor(
    message: string,
    public readonly statusCode = 500,
    public readonly code = "APP_ERROR",
    expose?: boolean
  ) {
    super(message);
    this.expose = expose ?? statusCode < 500;
  }
}

/** Mensagem publica para falha interna: nao revela nada da infraestrutura. */
export const MENSAGEM_INTERNA_PADRAO = "Erro interno tratado.";

/**
 * Mensagem segura para devolver ao cliente.
 *
 * REMOVIDA a regra "se a mensagem contiver 'login', exponha". Ela existia para
 * repassar erros de autenticacao, mas o SQL Server responde
 * "Login failed for user 'X'" — a regra vazava o NOME DA CONTA e o driver.
 * Erros de autenticacao da aplicacao sao 401/403 e ja passam pelo `expose`.
 *
 * Ainda aplica a redacao de documentos: uma mensagem 4xx legitima pode carregar
 * um CNPJ digitado pelo usuario, e ele nao deve voltar no corpo do erro.
 */
export function sanitizeErrorMessage(error: unknown): string {
  if (error instanceof AppError && error.expose) return redactSensitiveDocuments(error.message);
  return MENSAGEM_INTERNA_PADRAO;
}

/**
 * Identificador de correlacao: liga a resposta HTTP generica a entrada
 * detalhada do log, sem expor o detalhe ao cliente.
 */
export function novoCorrelationId(): string {
  return randomUUID();
}
