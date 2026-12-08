/**
 * LIMPEZA DO LABORATÓRIO DEPOIS DE UM ENSAIO DO PILOTO.
 *
 *   npm run curadoria:piloto:limpar -- --confirmar
 *
 * POR QUE EXISTE: `npm run curadoria:piloto` provisiona usuários, decide casos e
 * revoga competências contra o banco de laboratório. Rodar o ensaio duas vezes
 * esbarra — corretamente — na guarda de "nome igual não prova que é a mesma
 * pessoa". Este script devolve o laboratório ao estado anterior.
 *
 * O QUE ELE APAGA, e só isso: os usuários com os nomes FIXOS listados abaixo,
 * suas projeções, perfis, decisões e marcas de idempotência; e devolve os casos
 * de treinamento ao estado `NOVO`, liberando reservas.
 *
 * O QUE ELE NÃO FAZ:
 *   - não toca em usuário fora da lista;
 *   - não toca na base institucional `etcm`;
 *   - não apaga publicações da camada curada (se houver, é sinal de que o
 *     ensaio saiu do roteiro, e isso merece ser olhado, não apagado).
 *
 * MODO MIGRATOR de propósito: o runtime **não tem** DELETE nessas tabelas, e é
 * assim que deve continuar. Limpar laboratório é ato administrativo.
 *
 * Exige `--confirmar`. Sem a flag, apenas informa o que apagaria.
 */

import { closeAppDbPool, createSqlServerProvider, usarModoMigrator } from "../../src/server/db/appDb/sqlServerProvider";

/**
 * Nomes FIXOS criados pelos ensaios. A lista é fechada de propósito: um filtro
 * por prefixo apagaria um usuário real que por acaso começasse igual.
 */
const NOMES_DOS_ENSAIOS = [
  "admin.piloto",
  "servidor.um",
  "servidor.dois",
  "servidor.tres",
  "supervisor.cp",
  "estagiario.sem.perfil",
  "invasor.tentativa",
  // Nome fixo usado pela primeira versao do roteiro de capturas, antes de ele
  // passar a gerar nome unico por execucao. O prefixo `revisor.capturas.` nao
  // alcanca este, porque aqui nao ha sufixo.
  "revisor.capturas"
] as const;

/** Prefixos de nome gerados com sufixo único por execução. */
const PREFIXOS_DOS_ENSAIOS = ["revisor.capturas.", "reinicio.a.", "reinicio.b."] as const;

async function main(): Promise<void> {
  const confirmar = process.argv.includes("--confirmar");

  usarModoMigrator();
  const p = await createSqlServerProvider();

  try {
    const marcadores = NOMES_DOS_ENSAIOS.map(() => "?").join(",");
    const condicaoPrefixo = PREFIXOS_DOS_ENSAIOS.map(() => "username LIKE ?").join(" OR ");
    const prefixos = PREFIXOS_DOS_ENSAIOS.map((x) => `${x}%`);

    const alvos = await p.all<{ id: number; username: string }>(
      `SELECT id, username FROM app.users
        WHERE username IN (${marcadores}) OR ${condicaoPrefixo}
        ORDER BY username;`,
      [...NOMES_DOS_ENSAIOS, ...prefixos]
    );

    if (alvos.length === 0) {
      console.log("[piloto:limpar] nenhum usuario de ensaio encontrado. Nada a fazer.");
      return;
    }

    console.log(`[piloto:limpar] ${alvos.length} usuario(s) de ensaio:`);
    for (const a of alvos) console.log(`  - ${a.username} (id ${a.id})`);

    if (!confirmar) {
      console.log("\n[piloto:limpar] ENSAIO. Nada foi apagado. Use --confirmar para executar.");
      return;
    }

    const ids = alvos.map((a) => a.id);
    const marcadoresIds = ids.map(() => "?").join(",");

    // Ordem: filhos antes dos pais.
    await p.transaction(async (tx) => {
      await tx.run(
        `DELETE FROM audit.provisionamento_eventos
          WHERE alvo_user_id IN (${marcadoresIds}) OR ator_user_id IN (${marcadoresIds});`,
        [...ids, ...ids]
      );
      await tx.run(`DELETE FROM app.user_perfis_curadoria WHERE user_id IN (${marcadoresIds});`, ids);
      await tx.run(`DELETE FROM app.curadoria_principal WHERE user_id IN (${marcadoresIds});`, ids);
    });

    await p.transaction(async (tx) => {
      await tx.run(`DELETE FROM audit.curadoria_eventos WHERE ator_user_id IN (${marcadoresIds});`, ids);
      await tx.run(
        `DELETE FROM dq.curadoria_propostas WHERE decisao_id IN
           (SELECT id FROM dq.curadoria_decisoes WHERE autor_user_id IN (${marcadoresIds}));`,
        ids
      );
      await tx.run(`DELETE FROM dq.curadoria_decisoes WHERE autor_user_id IN (${marcadoresIds});`, ids);
      /**
       * Devolve os casos de TREINAMENTO ao estado inicial.
       *
       * Restrito a `INVESTIGACAO_REGRA`: um caso de operação decidido não pode
       * ser "limpo" por um script de laboratório.
       */
      await tx.run(
        `UPDATE dq.curadoria_casos
            SET estado = N'NOVO', reservado_por = NULL, reservado_ate = NULL,
                atualizado_em = SYSUTCDATETIME()
          WHERE fila = N'INVESTIGACAO_REGRA';`,
        []
      );
      await tx.run(`DELETE FROM app.users WHERE id IN (${marcadoresIds});`, ids);
    });

    /**
     * Marcas de idempotência dos ensaios.
     *
     * A revisão anterior registrou que a limpeza do treino NÃO removia estas
     * marcas, e uma sessão que reutilizasse uma chave receberia o desfecho
     * antigo. Aqui elas saem.
     */
    await p.transaction(async (tx) => {
      for (const prefixo of ["dec-%", "conf-%", "idor-%", "pub-%", "dec-reinicio-%", "conf-reinicio-%"]) {
        await tx.run(`DELETE FROM dq.curadoria_idempotencia WHERE chave LIKE ?;`, [prefixo]);
      }
      for (const prefixo of ["prov-%", "rev-%", "auto-%", "rep-%", "desab-%", "idor2-%", "reinicio-%", "capturas-%"]) {
        await tx.run(`DELETE FROM app.provisionamento_idempotencia WHERE chave LIKE ?;`, [prefixo]);
      }
    });

    const restam = await p.get<{ t: number }>(`SELECT COUNT(*) AS t FROM app.users;`, []);
    const casos = await p.get<{ t: number }>(
      `SELECT COUNT(*) AS t FROM dq.curadoria_casos WHERE fila = N'INVESTIGACAO_REGRA' AND estado = N'NOVO';`,
      []
    );
    console.log(
      `\n[piloto:limpar] concluido. app.users restantes=${restam?.t}; ` +
        `casos de treino em NOVO=${casos?.t}.`
    );
  } finally {
    await p.close();
    await closeAppDbPool();
  }
}

main().catch((erro: unknown) => {
  console.error(`[piloto:limpar] ERRO: ${erro instanceof Error ? erro.message : String(erro)}`);
  process.exitCode = 1;
});
