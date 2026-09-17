/**
 * ATRIBUIÇÃO DE PERFIS DE CURADORIA (§10 do prompt de evolução).
 *
 *   npm run curadoria:perfis                                   -> lista quem tem o quê
 *   npm run curadoria:perfis -- --usuario ana --conceder revisor_cp,conferente_cp --confirmar
 *   npm run curadoria:perfis -- --usuario ana --revogar supervisor_cp --confirmar
 *
 * POR QUE ESTE SCRIPT EXISTE: a migration `0005` cria
 * `app.user_perfis_curadoria` **vazia** de propósito ("atribuir competência de
 * homologação é ato explícito") e NEGA INSERT/UPDATE/DELETE ao principal de
 * runtime. A consequência, que passou despercebida, é que não havia NENHUM
 * caminho para atribuir um perfil: nem rota, nem script. Sem perfil, todo
 * usuário cai na derivação conservadora (`auditor` / `admin_tecnico`), que não
 * decide, não confere e não publica — ou seja, o módulo inteiro ficava
 * inalcançável, inclusive para o treinamento.
 *
 * Roda em modo MIGRATOR porque a tabela é deliberadamente inacessível à escrita
 * pelo runtime: atribuir perfil é ato administrativo, fora da superfície HTTP.
 *
 * TODA ESCRITA EXIGE `--confirmar`. Sem a flag, o script apenas mostra o que
 * faria. Conceder `supervisor_cp` dá adjudicação e publicação; conceder por
 * engano é o tipo de erro que só aparece depois de um dado curado errado.
 */

import { closeAppDbPool, createSqlServerProvider, usarModoMigrator } from "../../src/server/db/appDb/sqlServerProvider";
import type { PersistenceProvider } from "../../src/server/db/appDb/persistenceProvider";
import { PERFIS_CURADORIA, type PerfilCuradoria } from "../../src/server/domain/curadoria/capacidades";

function argumento(nome: string): string | null {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}

function listaDePerfis(bruto: string | null): PerfilCuradoria[] {
  if (!bruto) return [];
  const pedidos = bruto
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p !== "");
  const desconhecidos = pedidos.filter((p) => !(PERFIS_CURADORIA as readonly string[]).includes(p));
  if (desconhecidos.length > 0) {
    throw new Error(
      `Perfil desconhecido: ${desconhecidos.join(", ")}. Validos: ${PERFIS_CURADORIA.join(", ")}.`
    );
  }
  return pedidos as PerfilCuradoria[];
}

async function listar(p: PersistenceProvider): Promise<void> {
  const linhas = await p.all<{ id: number; username: string; role: string; perfis: string | null }>(
    `SELECT u.id, u.username, u.role,
            STUFF((SELECT N',' + pc.perfil
                   FROM app.user_perfis_curadoria pc
                   WHERE pc.user_id = u.id
                   ORDER BY pc.perfil
                   FOR XML PATH('')), 1, 1, N'') AS perfis
     FROM app.users u
     ORDER BY u.username;`,
    []
  );
  console.log("\nusuario                | papel legado | perfis de curadoria");
  console.log("-----------------------+--------------+---------------------");
  for (const l of linhas) {
    console.log(
      `${String(l.username).padEnd(22)} | ${String(l.role).padEnd(12)} | ${l.perfis ?? "(nenhum — cai na derivacao conservadora)"}`
    );
  }
  console.log("");
}

async function idDoUsuario(p: PersistenceProvider, username: string): Promise<number> {
  const row = await p.get<{ id: number }>(`SELECT id FROM app.users WHERE username = ?;`, [username]);
  if (!row) throw new Error(`Usuario '${username}' nao existe em app.users.`);
  return Number(row.id);
}

async function main(): Promise<void> {
  const username = argumento("usuario");
  const conceder = listaDePerfis(argumento("conceder"));
  const revogar = listaDePerfis(argumento("revogar"));
  const confirmar = process.argv.includes("--confirmar");
  const autor = argumento("autor");

  usarModoMigrator();
  const p = await createSqlServerProvider();
  try {
    if (!username) {
      await listar(p);
      console.log(
        "Use --usuario <username> --conceder <perfis> --confirmar para atribuir.\n" +
          `Perfis validos: ${PERFIS_CURADORIA.join(", ")}.`
      );
      return;
    }

    const userId = await idDoUsuario(p, username);
    const autorId = autor ? await idDoUsuario(p, autor) : null;

    if (conceder.length === 0 && revogar.length === 0) {
      await listar(p);
      return;
    }

    if (!confirmar) {
      console.log(
        `[perfis] SIMULACAO (sem --confirmar). Em ${username}: ` +
          `conceder=[${conceder.join(", ")}] revogar=[${revogar.join(", ")}]`
      );
      return;
    }

    await p.transaction(async (tx) => {
      for (const perfil of conceder) {
        // Idempotente: reconceder um perfil ja atribuido nao e erro.
        await tx.run(
          `IF NOT EXISTS (SELECT 1 FROM app.user_perfis_curadoria WHERE user_id = ? AND perfil = ?)
           INSERT INTO app.user_perfis_curadoria (user_id, perfil, atribuido_por) VALUES (?, ?, ?);`,
          [userId, perfil, userId, perfil, autorId]
        );
      }
      for (const perfil of revogar) {
        await tx.run(`DELETE FROM app.user_perfis_curadoria WHERE user_id = ? AND perfil = ?;`, [
          userId,
          perfil
        ]);
      }
    });

    console.log(`[perfis] aplicado em '${username}'.`);
    await listar(p);
  } finally {
    await closeAppDbPool();
  }
}

main().catch((error: unknown) => {
  console.error(`[perfis] ERRO: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
