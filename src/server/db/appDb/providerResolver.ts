/**
 * RESOLUCAO DO PROVIDER DE PERSISTENCIA (um lugar so).
 *
 * Todo consumidor ja convertido ao contrato assincrono pede o provider AQUI, e
 * nao escolhe motor. Quando `APP_PERSISTENCE_PROVIDER` passar de `sqljs` para
 * `sqlserver`, nenhum consumidor muda: troca-se a implementacao por baixo.
 *
 * O startup continua sendo quem AUTORIZA o corte: `cutoverReadiness` recusa
 * `sqlserver` enquanto houver consumidor sincrono pendente. Este modulo apenas
 * obedece ao valor ja validado — ele nao afrouxa nada.
 *
 * CICLO DE VIDA. O `sqljs` compartilha o singleton `getLocalDb`, que durante o
 * corte incremental tambem atende os consumidores AINDA sincronos: por isso
 * `close()` do provider e no-op e quem fecha o banco local continua sendo
 * `closeLocalDb()` no hook `onClose` do Fastify. No `sqlserver`, fechar o
 * provider fecha o pool, que e dele.
 */

import { env } from "../../config/env";
import { getLocalDb } from "../sqlite";
import type { PersistenceProvider, PersistenceProviderKind } from "./persistenceProvider";
import { resolvePersistenceProviderKind } from "./persistenceProvider";
import { createSqlJsProvider } from "./sqljsProvider";
import { createSqlServerProvider } from "./sqlServerProvider";

let instancia: PersistenceProvider | null = null;
let criacaoEmCurso: Promise<PersistenceProvider> | null = null;

/** Motor configurado, sem abrir conexao. */
export function persistenceProviderKind(): PersistenceProviderKind {
  return resolvePersistenceProviderKind(env.APP_PERSISTENCE_PROVIDER);
}

/**
 * Descricao do ALVO, para health e diagnostico.
 * Sem host, usuario ou senha: o health e consultavel por quem opera, e uma
 * string de conexao num endpoint de saude e vazamento.
 */
export function descreverAlvoPersistencia(): string {
  return persistenceProviderKind() === "sqlserver" ? env.APP_DB_DATABASE : env.SQLITE_PATH;
}

/**
 * Provider da aplicacao (singleton).
 *
 * Duas chamadas simultaneas durante a partida devolvem a MESMA instancia: sem a
 * promessa compartilhada, duas abririam dois pools (ou dois handles do banco
 * local) e um deles vazaria, sem dono que o feche.
 */
export async function getPersistenceProvider(): Promise<PersistenceProvider> {
  if (instancia) return instancia;
  if (criacaoEmCurso) return criacaoEmCurso;

  criacaoEmCurso = (async () => {
    const kind = persistenceProviderKind();
    const criado: PersistenceProvider =
      kind === "sqlserver" ? await createSqlServerProvider() : createSqlJsProvider(await getLocalDb(env.SQLITE_PATH));
    instancia = criado;
    return criado;
  })();

  try {
    return await criacaoEmCurso;
  } finally {
    // Liberada em sucesso E em falha: uma falha de partida (banco fora do ar)
    // nao pode deixar a promessa rejeitada em cache e recusar toda tentativa
    // seguinte sem nem tentar reconectar.
    criacaoEmCurso = null;
  }
}

/** Fecha o provider da aplicacao, se algum foi criado. Idempotente. */
export async function closePersistenceProvider(): Promise<void> {
  const atual = instancia;
  instancia = null; // zera antes, para nao devolver instancia fechada numa corrida
  if (atual) await atual.close();
}

/** Somente para testes: esquece o singleton (nao fecha nada). */
export function __resetPersistenceProviderForTests(): void {
  instancia = null;
  criacaoEmCurso = null;
}

/**
 * Somente para testes e para o gate de corte: injeta o provider.
 *
 * Existe porque `APP_PERSISTENCE_PROVIDER` e lido do ambiente no import, e o
 * valor fica congelado — nao da para alternar de motor em execucao. E alternar
 * e justamente o que prova o corte: rodar a MESMA operacao contra o sql.js e
 * contra o SQL Server e comparar. Sem esta costura, cada consumidor convertido
 * so seria exercitado contra um motor.
 */
export function __setPersistenceProviderForTests(p: PersistenceProvider | null): void {
  instancia = p;
  criacaoEmCurso = null;
}
