/**
 * AMBIENTE DE TREINAMENTO da curadoria (§12 do prompt de evolução).
 *
 *   npm run curadoria:treino          -> cria os casos sintéticos
 *   npm run curadoria:treino -- --limpar  -> remove tudo que este script criou
 *
 * POR QUE EXISTE: a §12 exige "um ambiente de treinamento com casos sintéticos"
 * para que os dois servidores aprendam o fluxo sem tocar em dado real. Também é
 * o que torna a tela demonstrável enquanto o detector não roda sobre a réplica.
 *
 * TRÊS PROTEÇÕES CONTRA CONFUNDIR TREINO COM OPERAÇÃO:
 *
 *   1. Todo caso vai para a fila `INVESTIGACAO_REGRA`, nunca `OPERACAO`. Um caso
 *      de treino jamais aparece na fila de trabalho real.
 *   2. O código público começa com `TREINO-` e a observação do robô diz, em
 *      maiúsculas, que o caso é sintético.
 *   3. O script RECUSA rodar se `FONTE_MODO` não for `demo`, salvo com
 *      `--forcar` explícito. Semear dados falsos numa instalação que lê a
 *      réplica seria a forma mais rápida de alguém decidir sobre uma empresa que
 *      não existe.
 *
 * Os dados são inventados: nenhum CNPJ, razão social ou processo é real. Os
 * números de processo seguem o formato do TCM só para o revisor reconhecer o
 * padrão durante o treino.
 */

import { env } from "../../src/server/config/env";
import { closeAppDbPool, createSqlServerProvider, usarModoMigrator } from "../../src/server/db/appDb/sqlServerProvider";
import type { PersistenceProvider } from "../../src/server/db/appDb/persistenceProvider";
import { registrarCasoDetectado } from "../../src/server/domain/curadoria/curadoriaRepository";
import { triarLote, type Achado } from "../../src/server/domain/curadoria/deteccao";

const PREFIXO = "TREINO-";
const AVISO = "CASO SINTETICO DE TREINAMENTO — dados inventados, nao use para decidir nada real.";

/**
 * Casos de treino, escolhidos para cobrir as decisões que mais confundem.
 *
 * O par matriz/filial está aqui de propósito: é o erro mais provável de um
 * revisor novo, que vê a mesma raiz e conclui "duplicado".
 */
function achadosDeTreino(): Achado[] {
  const base = {
    evidenciasDisponiveis: 2,
    diasPendente: 3,
    runId: null,
    snapshotId: null
  };

  return [
    {
      ...base,
      categoria: "MESMO_CNPJ_VARIOS_CADASTROS",
      chavesOrigem: [`${PREFIXO}cod_pessoa:9001`, `${PREFIXO}cod_pessoa:9002`],
      alcanceCadastros: 2,
      processosPotencialmenteAfetados: 4,
      incerteza: 0.2,
      podeAfetarCertidao: true,
      observacao:
        `${AVISO} O mesmo CNPJ aparece em dois cadastros com grafias diferentes da razao social. ` +
        "Evidencia sugerida: TC/000123/2019 fls. 12."
    },
    {
      ...base,
      categoria: "NOME_SEMELHANTE_CNPJS_DIFERENTES",
      chavesOrigem: [`${PREFIXO}cod_pessoa:9010`, `${PREFIXO}cod_pessoa:9011`],
      alcanceCadastros: 2,
      processosPotencialmenteAfetados: 1,
      incerteza: 0.8,
      podeAfetarCertidao: true,
      observacao:
        `${AVISO} Dois CNPJs DIFERENTES com razao social quase identica. ` +
        "Pode ser homonimia, sucessao ou empresas do mesmo grupo. Cuidado: nome parecido nao e identidade."
    },
    {
      ...base,
      categoria: "MESMO_CNPJ_VARIOS_CADASTROS",
      chavesOrigem: [`${PREFIXO}cod_pessoa:9020`, `${PREFIXO}cod_pessoa:9021`],
      alcanceCadastros: 2,
      processosPotencialmenteAfetados: 2,
      incerteza: 0.5,
      podeAfetarCertidao: true,
      observacao:
        `${AVISO} ARMADILHA DE TREINO: os dois cadastros tem a MESMA RAIZ de CNPJ mas ` +
        "estabelecimentos diferentes (0001 e 0002). Matriz e filial NAO sao duplicidade. " +
        "A resposta certa e 'estabelecimentos da mesma empresa'."
    },
    {
      ...base,
      categoria: "CNPJ_AUSENTE",
      chavesOrigem: [`${PREFIXO}cod_pessoa:9030`],
      alcanceCadastros: 1,
      processosPotencialmenteAfetados: 3,
      evidenciasDisponiveis: 0,
      incerteza: 0.9,
      podeAfetarCertidao: true,
      observacao:
        `${AVISO} Cadastro sem CNPJ, com processos vinculados e SEM evidencia disponivel. ` +
        "A resposta esperada e 'nao da para decidir: falta evidencia'. Confirmar a ausencia NAO " +
        "autoriza inventar o numero."
    },
    {
      ...base,
      categoria: "CONSOLIDACAO_SEM_HOMOLOGACAO",
      chavesOrigem: [`${PREFIXO}grupo:9040`],
      alcanceCadastros: 4,
      processosPotencialmenteAfetados: 0,
      incerteza: 0.6,
      podeAfetarCertidao: false,
      observacao:
        `${AVISO} Grupo de consolidacao em rascunho. Um grupo em rascunho NAO comprova ` +
        "identidade juridica por si mesmo — serve para investigar, nao para concluir."
    },
    {
      ...base,
      categoria: "CONFLITO_TEMPORAL",
      chavesOrigem: [`${PREFIXO}processo:TC/000777/2018`],
      alcanceCadastros: 1,
      processosPotencialmenteAfetados: 1,
      incerteza: 0.4,
      podeAfetarCertidao: false,
      observacao: `${AVISO} Data de transito anterior a data de autuacao. Inconsistencia a validar.`
    }
  ];
}

async function semear(p: PersistenceProvider): Promise<void> {
  const resultado = triarLote(achadosDeTreino(), "INVESTIGACAO_REGRA", new Date().getUTCFullYear());

  console.log(`[treino] achados avaliados: ${resultado.totalAvaliados}`);
  console.log(`[treino] viraram caso: ${resultado.casos.length}`);
  console.log(`[treino] descartados pela triagem: ${resultado.descartados.length}`);
  if (resultado.truncado) console.log("[treino] ATENCAO: o lote foi truncado pelo teto.");

  for (const caso of resultado.casos) {
    // O codigo publico da triagem comeca com CUR-; reescreve para TREINO- para
    // que ninguem confunda um caso de treino com um caso de operacao.
    await registrarCasoDetectado(p, {
      ...caso,
      codigoPublico: `${PREFIXO}${caso.codigoPublico}`,
      fingerprint: `${PREFIXO}${caso.fingerprint}`
    });
    console.log(`  + ${PREFIXO}${caso.codigoPublico} (${caso.assunto}, prioridade ${caso.prioridade})`);
  }

  console.log("\n[treino] Casos criados na fila INVESTIGACAO_REGRA. Nenhum aparece na fila de operacao.");
}

async function limpar(p: PersistenceProvider): Promise<void> {
  const like = `${PREFIXO}%`;
  await p.transaction(async (tx) => {
    await tx.run(
      `DELETE FROM audit.curadoria_eventos WHERE caso_id IN
         (SELECT id FROM dq.curadoria_casos WHERE codigo_publico LIKE ?);`,
      [like]
    );
    await tx.run(
      `DELETE FROM dq.curadoria_propostas WHERE caso_id IN
         (SELECT id FROM dq.curadoria_casos WHERE codigo_publico LIKE ?);`,
      [like]
    );
    await tx.run(
      `DELETE FROM dq.curadoria_decisoes WHERE caso_id IN
         (SELECT id FROM dq.curadoria_casos WHERE codigo_publico LIKE ?);`,
      [like]
    );
    await tx.run(`DELETE FROM dq.curadoria_casos WHERE codigo_publico LIKE ?;`, [like]);
  });
  console.log("[treino] casos de treinamento removidos.");
}

async function main(): Promise<void> {
  const querLimpar = process.argv.includes("--limpar");
  const forcar = process.argv.includes("--forcar");

  const modo = (env.FONTE_MODO ?? "demo").trim().toLowerCase();
  if (!querLimpar && modo !== "demo" && !forcar) {
    console.error(
      `[treino] RECUSADO: FONTE_MODO=${modo}. Semear dados sinteticos numa instalacao que le a ` +
        "fonte institucional criaria casos falsos ao lado de casos reais. Use --forcar se voce tem " +
        "certeza de que este ambiente e de treinamento."
    );
    process.exitCode = 1;
    return;
  }

  usarModoMigrator();
  const p = await createSqlServerProvider();
  try {
    if (querLimpar) await limpar(p);
    else await semear(p);
  } finally {
    await closeAppDbPool();
  }
}

main().catch((error: unknown) => {
  console.error(`[treino] ERRO: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
