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

/**
 * BOOTSTRAP DA PERSISTENCIA — ultima peca do corte.
 *
 * `app.ts` fazia isto direto: abria o `sql.js`, rodava as migrations dele e
 * criava o admin inicial. Eram tres passos presos a UM motor dentro do arquivo
 * que monta o servidor — e por isso `app.ts` era o ultimo consumidor sincrono.
 *
 * Aqui os tres viram um passo que depende do motor CONFIGURADO:
 *
 *   sqljs     — abre o banco local e roda as migrations dele. E o unico lugar
 *               do sistema que ainda precisa fazer isso, e vive na camada de
 *               persistencia, que e onde conhecer o motor e legitimo.
 *   sqlserver — NAO roda DDL. O esquema vem de `npm run appdb:migrate`,
 *               executado pela identidade de MIGRACAO. O runtime nao tem DDL e
 *               nao pode ter: tentar criar tabela na partida seria pedir um
 *               privilegio que a conta da aplicacao nao deve possuir.
 *
 * O admin inicial e criado pelo CONTRATO, nos dois motores.
 */
export async function bootstrapPersistencia(): Promise<{ adminCriado: boolean }> {
  const kind = persistenceProviderKind();

  if (kind === "sqljs") {
    // `migrateLocalDb` conhece o `LocalSqlite` de proposito: e o esquema DELE.
    const { migrateLocalDb } = await import("../migrations");
    await migrateLocalDb(await getLocalDb(env.SQLITE_PATH));
  }

  const provider = await getPersistenceProvider();
  return { adminCriado: await garantirAdminInicial(provider) };
}

/**
 * Cria o admin inicial se — e somente se — nao existir nenhum admin.
 *
 * Em T-SQL, como todo consumidor convertido. A checagem e a criacao vao na
 * MESMA transacao: sem isso, duas partidas simultaneas (dois workers subindo
 * juntos) poderiam ler "nenhum admin" ao mesmo tempo e tentar criar dois.
 */
export async function garantirAdminInicial(provider: PersistenceProvider): Promise<boolean> {
  const { hashPassword } = await import("../../auth/password");

  return provider.transaction(async (tx) => {
    const existente = await tx.get<{ total: number }>(
      "SELECT COUNT(*) AS total FROM app.users WHERE role = 'admin'"
    );
    if (Number(existente?.total ?? 0) > 0) return false;

    await tx.run(
      `INSERT INTO app.users (username, password_hash, role, can_view_full_cnpj)
       VALUES (?, ?, 'admin', 0)`,
      [env.ADMIN_INITIAL_USER, await hashPassword(env.ADMIN_INITIAL_PASSWORD)]
    );
    // PILOTO REAL: a senha inicial do admin foi gerada pela release e entregue
    // UMA vez; o primeiro login obriga a trocar. Fora do piloto, nada muda
    // (UPDATE separado para nao depender da coluna em bases antigas).
    if (env.PILOTO_REAL_HABILITADO) {
      await tx.run("UPDATE app.users SET deve_trocar_senha = 1 WHERE username = ?", [env.ADMIN_INITIAL_USER]);
    }
    return true;
  });
}
