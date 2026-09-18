import { closeAppDbPool, createSqlServerProvider, usarModoMigrator } from "../../src/server/db/appDb/sqlServerProvider";
const NOMES = ["servidor.um","servidor.dois","servidor.tres","supervisor.cp","estagiario.sem.perfil","invasor.tentativa","admin.piloto"];
async function main() {
  usarModoMigrator();
  const p = await createSqlServerProvider();
  const lista = NOMES.map(() => "?").join(",");
  await p.transaction(async (tx) => {
    await tx.run(`DELETE FROM audit.provisionamento_eventos WHERE alvo_username IN (${lista}) OR ator_username IN (${lista});`, [...NOMES, ...NOMES]);
    await tx.run(`DELETE FROM app.user_perfis_curadoria WHERE user_id IN (SELECT user_id FROM app.curadoria_principal WHERE username IN (${lista}));`, NOMES);
    await tx.run(`DELETE FROM app.curadoria_principal WHERE username IN (${lista});`, NOMES);
  });
  await p.transaction(async (tx) => {
    await tx.run(`DELETE FROM audit.curadoria_eventos WHERE ator_user_id IN (SELECT id FROM app.users WHERE username IN (${lista}));`, NOMES);
    await tx.run(`DELETE FROM dq.curadoria_propostas WHERE decisao_id IN (SELECT id FROM dq.curadoria_decisoes WHERE autor_user_id IN (SELECT id FROM app.users WHERE username IN (${lista})));`, NOMES);
    await tx.run(`DELETE FROM dq.curadoria_decisoes WHERE autor_user_id IN (SELECT id FROM app.users WHERE username IN (${lista}));`, NOMES);
    await tx.run(`UPDATE dq.curadoria_casos SET reservado_por = NULL, reservado_ate = NULL, estado = N'NOVO' WHERE reservado_por IN (SELECT id FROM app.users WHERE username IN (${lista})) OR estado <> N'NOVO';`, NOMES);
    await tx.run(`DELETE FROM app.users WHERE username IN (${lista});`, NOMES);
    await tx.run(`DELETE FROM dq.curadoria_idempotencia WHERE chave LIKE 'dec-%' OR chave LIKE 'conf-%' OR chave LIKE 'idor-%' OR chave LIKE 'pub-%';`, []);
    await tx.run(`DELETE FROM app.provisionamento_idempotencia WHERE chave LIKE 'prov-%' OR chave LIKE 'rev-%' OR chave LIKE 'auto-%' OR chave LIKE 'rep-%' OR chave LIKE 'desab-%' OR chave LIKE 'idor2-%';`, []);
  });
  const r = await p.get<{ t: number }>(`SELECT COUNT(*) AS t FROM app.users;`, []);
  console.log(`[limpeza] app.users restantes = ${r?.t}`);
  await p.close();
  await closeAppDbPool();
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
