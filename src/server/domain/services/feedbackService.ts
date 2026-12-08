/**
 * FEEDBACK E SUGESTOES — convertido ao contrato assincrono (corte de provider).
 *
 * O SQL aqui e T-SQL, o dialeto canonico do repositorio e o destino do corte:
 * tabela qualificada (`app.feedback`), `TOP (n)` e `OUTPUT INSERTED.id`.
 * Enquanto o motor for `sql.js`, a ponte em `tsqlParaSqlite.ts` reescreve.
 *
 * POR QUE `OUTPUT INSERTED.id`, E NAO UMA LEITURA SEPARADA. A versao anterior
 * fazia `INSERT` e depois `SELECT last_insert_rowid()`. Sao duas operacoes: a
 * segunda e uma LEITURA, e leitura pode sofrer retry. Num provider com retry de
 * erro transitorio, a releitura pode cair noutra conexao do pool e devolver o id
 * de OUTRA escrita -- o usuario receberia o identificador do feedback de outra
 * pessoa. `OUTPUT` devolve o id na PROPRIA escrita, numa operacao so.
 */

import type { AuthUser } from "../../auth/rbac";
import { getPersistenceProvider } from "../../db/appDb/providerResolver";
import { maskCnpj, normalizeCnpj } from "../cnpj";
import { pseudonimizarCnpj } from "../pseudonimizacaoApp";

export type FeedbackInput = {
  cnpj?: string;
  type: "classificacao_correta" | "falso_positivo" | "falso_negativo" | "ajustar_regra";
  observation?: string;
  classReturned?: string;
};

/** Teto de listagem. Fica aqui, e nao no cliente: o cliente nao define carga. */
const LIMITE_LISTAGEM_FEEDBACK = 200;

export async function saveUserFeedback(user: AuthUser, input: FeedbackInput): Promise<Record<string, unknown>> {
  const provider = await getPersistenceProvider();
  const normalized = input.cnpj ? normalizeCnpj(input.cnpj) : "";
  const cnpjHash = normalized ? pseudonimizarCnpj(normalized) : null;
  const cnpjMasked = normalized ? maskCnpj(normalized) : null;

  // A escrita com retorno vai numa transacao: `all()` precisa das linhas do
  // OUTPUT, e a operacao tem de ser uma so do ponto de vista do banco.
  const linhas = await provider.transaction(async (tx) =>
    tx.all<{ id: number; status: string }>(
      `INSERT INTO app.feedback (user_id, cnpj_hash, cnpj_masked, type, observation, class_returned)
       OUTPUT INSERTED.id, INSERTED.status
       VALUES (?, ?, ?, ?, ?, ?)`,
      [user.id, cnpjHash, cnpjMasked, input.type, input.observation ?? null, input.classReturned ?? null]
    )
  );

  const criado = linhas[0];
  return { id: criado?.id, status: criado?.status ?? "novo" };
}

export async function listFeedback(): Promise<unknown[]> {
  const provider = await getPersistenceProvider();
  return provider.all(
    `SELECT TOP (${LIMITE_LISTAGEM_FEEDBACK})
            f.id, u.username, f.cnpj_masked AS cnpjMasked, f.type, f.observation,
            f.status, f.class_returned AS classReturned, f.created_at AS createdAt
     FROM app.feedback f
     LEFT JOIN app.users u ON u.id = f.user_id
     ORDER BY f.created_at DESC`
  );
}

export async function saveSuggestion(
  user: AuthUser,
  input: { title: string; description: string }
): Promise<Record<string, unknown>> {
  const provider = await getPersistenceProvider();
  const linhas = await provider.transaction(async (tx) =>
    tx.all<{ id: number; status: string }>(
      `INSERT INTO app.suggestions (user_id, title, description)
       OUTPUT INSERTED.id, INSERTED.status
       VALUES (?, ?, ?)`,
      [user.id, input.title, input.description]
    )
  );

  const criado = linhas[0];
  return { id: criado?.id, status: criado?.status ?? "novo" };
}
