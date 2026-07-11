import crypto from "node:crypto";
import { env, shouldUseDemoMode } from "../../config/env";
import { logger } from "../../utils/logger";
import { consolidarEntidade, normalizarNome, SANEAMENTO_RULE_VERSION } from "./saneamentoRules";
import {
  chaveCanonica,
  criarRun,
  fetchAliasesPorCnpjs,
  fetchAliasesPorNomeEquivalente,
  fetchJulgamentosPorCodPessoas,
  fetchPaginaCnpjs,
  fetchPaginaSemCnpj,
  fetchProcessosPorCodPessoas,
  finalizarRun,
  gerarEntidadesMock,
  gravarCanonica,
  gravarMetricas,
  hashNomeNormalizado,
  listarCanonicas,
  listarRevisaoManual,
  listarRuns,
  obterMetricas,
  obterUltimoRun,
  buscarCanonicaPorHash
} from "./saneamentoRepository";
import type {
  EntidadeBruta,
  PessoaJuridicaCanonica,
  SaneamentoMetrica,
  SaneamentoRun,
  SaneamentoRunMode,
  SaneamentoRunOptions,
  SaneamentoRunResultado
} from "./saneamentoTypes";

/**
 * Orquestracao do saneamento. Modos:
 * - mock    : dados sinteticos (demo mode ou SANEAMENTO_SOURCE=mock);
 * - dry_run : leitura REAL capada em min(SANEAMENTO_MAX_ROWS, 200) entidades
 *             (default quando ha banco real e SANEAMENTO_ALLOW_REAL_RUN!=true);
 * - real    : leitura real ate SANEAMENTO_MAX_ROWS (exige SANEAMENTO_ALLOW_REAL_RUN=true).
 * Em TODOS os modos a escrita ocorre APENAS no SQLite local.
 */

export const DRY_RUN_CAP = 200;

export function resolverModoExecucao(): SaneamentoRunMode {
  if (shouldUseDemoMode() || env.SANEAMENTO_SOURCE === "mock") return "mock";
  if (!env.SANEAMENTO_ALLOW_REAL_RUN || env.SANEAMENTO_DRY_RUN) return "dry_run";
  return "real";
}

function montarEntidadesDoLote(
  cnpjs: string[],
  aliases: Awaited<ReturnType<typeof fetchAliasesPorCnpjs>>,
  aliasesNome: Awaited<ReturnType<typeof fetchAliasesPorNomeEquivalente>>,
  processos: Awaited<ReturnType<typeof fetchProcessosPorCodPessoas>>,
  julgamentos: Awaited<ReturnType<typeof fetchJulgamentosPorCodPessoas>>
): EntidadeBruta[] {
  const porCnpj = new Map<string, EntidadeBruta>();
  for (const cnpj of cnpjs) {
    porCnpj.set(cnpj, {
      cnpjNormalizado: cnpj,
      aliases: [],
      nomesDistintosNormalizados: [],
      totalProcessos: 0,
      processos: [],
      nomeCasaComPjValidada: false,
      homonimoPotencial: false
    });
  }

  const codPessoaParaCnpj = new Map<number, string>();
  for (const alias of [...aliases, ...aliasesNome]) {
    if (!alias.cnpjNorm) continue;
    const entidade = porCnpj.get(alias.cnpjNorm);
    if (!entidade) continue;
    codPessoaParaCnpj.set(alias.codPessoa, alias.cnpjNorm);
    entidade.aliases.push({
      codPessoa: alias.codPessoa,
      nome: alias.nome,
      temCnpj: alias.temCnpj,
      cpfNulo: alias.cpfNulo,
      tipoPessoaFisica: alias.tipoPessoaFisica,
      papelIndefinido: false
    });
    const nomeNorm = normalizarNome(alias.nome);
    if (nomeNorm && !entidade.nomesDistintosNormalizados.includes(nomeNorm)) {
      entidade.nomesDistintosNormalizados.push(nomeNorm);
    }
  }

  const processosPorEntidade = new Map<string, Map<string, { codProcesso: string; anoProcesso: number | null; papelClaro: boolean; julgamentos: Array<{ julgamentoDescricaoNorm: string | null; dataFimTransitoJulgado: string | null }> }>>();
  for (const processo of processos) {
    const cnpj = codPessoaParaCnpj.get(processo.codPessoa);
    if (!cnpj) continue;
    let mapa = processosPorEntidade.get(cnpj);
    if (!mapa) {
      mapa = new Map();
      processosPorEntidade.set(cnpj, mapa);
    }
    const existente = mapa.get(processo.codProcesso);
    if (existente) {
      existente.papelClaro = existente.papelClaro && processo.papelClaro;
    } else {
      mapa.set(processo.codProcesso, {
        codProcesso: processo.codProcesso,
        anoProcesso: processo.anoProcesso,
        papelClaro: processo.papelClaro,
        julgamentos: []
      });
    }
  }
  for (const julgamento of julgamentos) {
    const cnpj = codPessoaParaCnpj.get(julgamento.codPessoa);
    if (!cnpj) continue;
    const item = processosPorEntidade.get(cnpj)?.get(julgamento.codProcesso);
    if (!item) continue;
    item.julgamentos.push({
      julgamentoDescricaoNorm: julgamento.julgamentoDescricaoNorm,
      dataFimTransitoJulgado: julgamento.dataFimTransitoJulgado
    });
  }

  for (const [cnpj, entidade] of porCnpj) {
    const mapa = processosPorEntidade.get(cnpj);
    if (mapa) {
      entidade.processos = [...mapa.values()];
      entidade.totalProcessos = mapa.size;
    }
  }
  return [...porCnpj.values()].filter((entidade) => entidade.aliases.length > 0);
}

async function* iterarEntidadesReais(batchSize: number, maxRows: number): AsyncGenerator<EntidadeBruta[]> {
  let processadas = 0;
  let ultimoCnpj = "";
  while (processadas < maxRows) {
    const pagina = await fetchPaginaCnpjs(Math.min(batchSize, maxRows - processadas), ultimoCnpj);
    if (pagina.length === 0) break;
    ultimoCnpj = pagina[pagina.length - 1];
    const aliases = await fetchAliasesPorCnpjs(pagina);
    const nomesPorCnpj = aliases
      .filter((alias) => alias.nome && alias.cnpjNorm)
      .map((alias) => ({ cnpjNorm: alias.cnpjNorm as string, nome: alias.nome as string }));
    const aliasesNome = await fetchAliasesPorNomeEquivalente(nomesPorCnpj);
    const codPessoas = [...new Set([...aliases, ...aliasesNome].map((alias) => alias.codPessoa))].slice(0, 1500);
    const processos = await fetchProcessosPorCodPessoas(codPessoas);
    const julgamentos = await fetchJulgamentosPorCodPessoas(codPessoas);
    yield montarEntidadesDoLote(pagina, aliases, aliasesNome, processos, julgamentos);
    processadas += pagina.length;
  }

  // Passada complementar: cadastros SEM CNPJ com vinculo processual (cada um
  // vira entidade propria; equivalencia com PJ validada vira flag/motivo).
  let ultimoCod = 0;
  let semCnpjProcessadas = 0;
  const capSemCnpj = Math.min(maxRows, 500);
  while (semCnpjProcessadas < capSemCnpj) {
    const pagina = await fetchPaginaSemCnpj(Math.min(batchSize, capSemCnpj - semCnpjProcessadas), ultimoCod);
    if (pagina.length === 0) break;
    ultimoCod = pagina[pagina.length - 1].codPessoa;
    const codPessoas = pagina.map((row) => row.codPessoa);
    const processos = await fetchProcessosPorCodPessoas(codPessoas);
    const julgamentos = await fetchJulgamentosPorCodPessoas(codPessoas);
    const entidades: EntidadeBruta[] = pagina.map((row) => {
      const meusProcessos = processos.filter((p) => p.codPessoa === row.codPessoa);
      const meusJulgamentos = julgamentos.filter((j) => j.codPessoa === row.codPessoa);
      return {
        cnpjNormalizado: null,
        aliases: [
          {
            codPessoa: row.codPessoa,
            nome: row.nome,
            temCnpj: false,
            cpfNulo: row.cpfNulo,
            tipoPessoaFisica: row.tipoPessoaFisica,
            papelIndefinido: false
          }
        ],
        nomesDistintosNormalizados: [normalizarNome(row.nome)].filter(Boolean),
        totalProcessos: new Set(meusProcessos.map((p) => p.codProcesso)).size,
        processos: [...new Set(meusProcessos.map((p) => p.codProcesso))].map((codProcesso) => {
          const base = meusProcessos.find((p) => p.codProcesso === codProcesso);
          return {
            codProcesso,
            anoProcesso: base?.anoProcesso ?? null,
            papelClaro: base?.papelClaro ?? true,
            julgamentos: meusJulgamentos
              .filter((j) => j.codProcesso === codProcesso)
              .map((j) => ({ julgamentoDescricaoNorm: j.julgamentoDescricaoNorm, dataFimTransitoJulgado: j.dataFimTransitoJulgado }))
          };
        }),
        nomeCasaComPjValidada: row.nomeCasaComPjValidada,
        homonimoPotencial: !row.nomeCasaComPjValidada
      };
    });
    yield entidades;
    semCnpjProcessadas += pagina.length;
  }
}

function consolidar(entidade: EntidadeBruta): PessoaJuridicaCanonica {
  const nomeCanonico = entidade.nomesDistintosNormalizados[0] ?? "(sem nome)";
  const chave = chaveCanonica(entidade.cnpjNormalizado, nomeCanonico);
  return consolidarEntidade({
    entidade,
    cnpjHash: chave.hash,
    cnpjMasked: chave.masked,
    cnpjRaizHash: chave.raizHash,
    hashNome: hashNomeNormalizado
  });
}

function calcularMetricas(runId: string, canonicas: PessoaJuridicaCanonica[]): SaneamentoMetrica[] {
  const contar = (predicado: (c: PessoaJuridicaCanonica) => boolean) => canonicas.filter(predicado).length;
  const metricas: Array<[string, number, SaneamentoMetrica["metricGroup"], string]> = [
    ["entidades_total", canonicas.length, "execucao", "Entidades consolidadas no run"],
    ["cnpj_valido_unico", contar((c) => c.classeQualidade === "CNPJ_VALIDO_UNICO"), "qualidade_cnpj", "CNPJ valido com um cod_pessoa"],
    ["cnpj_valido_duplicado", contar((c) => c.classeQualidade === "CNPJ_VALIDO_DUPLICADO"), "qualidade_cnpj", "CNPJ valido com multiplos cod_pessoa"],
    ["cnpj_invalido", contar((c) => c.classeQualidade === "CNPJ_INVALIDO"), "qualidade_cnpj", "CNPJ estruturalmente invalido"],
    ["cnpj_ausente", contar((c) => c.classeQualidade === "CNPJ_AUSENTE"), "qualidade_cnpj", "Linha PJ com CNPJ vazio"],
    ["cadastro_sem_cnpj", contar((c) => c.classeQualidade === "CADASTRO_SEM_CNPJ"), "qualidade_cnpj", "Entidades consolidadas sem CNPJ"],
    ["possivel_pj_como_pf", contar((c) => c.motivos.some((m) => m.codigo === "POSSIVEL_PJ_CADASTRADA_COMO_PF")), "qualidade_cnpj", "Aliases PF com CPF nulo (migracao legada)"],
    ["sem_processo", contar((c) => c.totalProcessos === 0), "vinculos", "Entidades sem vinculo processual"],
    ["com_processo", contar((c) => c.totalProcessos > 0), "vinculos", "Entidades com vinculo processual"],
    ["irregular_transito_8_anos", contar((c) => c.classeCertidao2 === "IRREGULAR_TRANSITO_8_ANOS"), "julgamentos", "Bloqueios do modelo 2 na janela"],
    ["revisao_manual", contar((c) => c.requerRevisaoManual), "certidao", "Entidades que exigem revisao manual"],
    ["candidato_certidao_1", contar((c) => c.classeCertidao1 === "CANDIDATO_AUTOMACAO_CERTIDAO_1"), "certidao", "Candidatas ao modelo 1"],
    ["candidato_certidao_2", contar((c) => c.classeCertidao2 === "SEM_IRREGULAR_TRANSITO_8_ANOS"), "certidao", "Candidatas ao modelo 2"]
  ];
  return metricas.map(([metricKey, metricValue, metricGroup, description]) => ({
    runId,
    metricKey,
    metricValue,
    metricGroup,
    description
  }));
}

export async function executarSaneamento(options: SaneamentoRunOptions = {}): Promise<SaneamentoRunResultado> {
  const mode = resolverModoExecucao();
  const maxRows = Math.max(1, Math.min(options.maxRows ?? env.SANEAMENTO_MAX_ROWS, mode === "dry_run" ? DRY_RUN_CAP : env.SANEAMENTO_MAX_ROWS));
  const batchSize = Math.max(10, Math.min(options.batchSize ?? env.SANEAMENTO_BATCH_SIZE, 500));

  const run: SaneamentoRun = {
    id: crypto.randomUUID(),
    startedAt: new Date().toISOString(),
    finishedAt: null,
    status: "executando",
    mode,
    sourceDatabase: mode === "mock" ? "mock" : env.SQLSERVER_DATABASE || "etcm",
    ruleVersion: SANEAMENTO_RULE_VERSION,
    totalRecords: 0,
    totalErrors: 0,
    notes: [options.notas, options.disparadoPor ? `disparado_por=${options.disparadoPor}` : null].filter(Boolean).join(" | ") || null
  };
  await criarRun(run);
  logger.info(`Saneamento run ${run.id} iniciado (mode=${mode}, maxRows=${maxRows}, batch=${batchSize}).`);

  const canonicas: PessoaJuridicaCanonica[] = [];
  let erros = 0;
  try {
    if (mode === "mock") {
      for (const entidade of gerarEntidadesMock(Math.min(maxRows, 50))) {
        canonicas.push(consolidar(entidade));
      }
    } else {
      for await (const lote of iterarEntidadesReais(batchSize, maxRows)) {
        for (const entidade of lote) {
          try {
            canonicas.push(consolidar(entidade));
          } catch (error) {
            erros += 1;
            logger.warn(`Falha ao consolidar entidade (run ${run.id}).`, error);
          }
        }
      }
    }

    for (const canonica of canonicas) {
      await gravarCanonica(run.id, canonica);
    }
    const metricas = calcularMetricas(run.id, canonicas);
    await gravarMetricas(metricas);
    await finalizarRun(run.id, "concluido", { totalRecords: canonicas.length, totalErrors: erros });
    logger.info(`Saneamento run ${run.id} concluido: ${canonicas.length} entidades, ${erros} erros.`);
    return {
      run: { ...run, status: "concluido", finishedAt: new Date().toISOString(), totalRecords: canonicas.length, totalErrors: erros },
      metricas
    };
  } catch (error) {
    await finalizarRun(run.id, "erro", { totalRecords: canonicas.length, totalErrors: erros + 1 }, "Falha na execucao; ver logs.");
    logger.error(`Saneamento run ${run.id} falhou.`, error);
    throw error;
  }
}

export async function obterStatusSaneamento(): Promise<{
  habilitado: boolean;
  modoResolvido: SaneamentoRunMode;
  ruleVersion: string;
  ultimoRun: SaneamentoRun | null;
  config: Record<string, unknown>;
}> {
  return {
    habilitado: env.ENABLE_SANEAMENTO_LAYER,
    modoResolvido: resolverModoExecucao(),
    ruleVersion: SANEAMENTO_RULE_VERSION,
    ultimoRun: await obterUltimoRun(),
    config: {
      source: env.SANEAMENTO_SOURCE,
      batchSize: env.SANEAMENTO_BATCH_SIZE,
      maxRows: env.SANEAMENTO_MAX_ROWS,
      dryRun: env.SANEAMENTO_DRY_RUN,
      allowRealRun: env.SANEAMENTO_ALLOW_REAL_RUN,
      sqlServerDatabaseParalelo: env.SANEAMENTO_SQLSERVER_DATABASE || "(nao configurado)",
      schemaParalelo: env.SANEAMENTO_SQLSERVER_SCHEMA
    }
  };
}

export async function obterMetricasSaneamento(runId?: string): Promise<{ runId: string | null; metricas: Array<Record<string, unknown>> }> {
  const alvo = runId ?? (await obterUltimoRun())?.id ?? null;
  if (!alvo) return { runId: null, metricas: [] };
  return { runId: alvo, metricas: await obterMetricas(alvo) };
}

export async function listarRunsSaneamento(limite = 20): Promise<SaneamentoRun[]> {
  return listarRuns(limite);
}

export async function listarRevisaoManualSaneamento(runId?: string): Promise<{ runId: string | null; itens: Array<Record<string, unknown>> }> {
  const alvo = runId ?? (await obterUltimoRun())?.id ?? null;
  if (!alvo) return { runId: null, itens: [] };
  return { runId: alvo, itens: await listarRevisaoManual(alvo) };
}

export async function listarCanonicasSaneamento(runId?: string): Promise<{ runId: string | null; itens: Array<Record<string, unknown>> }> {
  const alvo = runId ?? (await obterUltimoRun())?.id ?? null;
  if (!alvo) return { runId: null, itens: [] };
  return { runId: alvo, itens: await listarCanonicas(alvo) };
}

/** Lookup usado pela feature flag ENABLE_SANEAMENTO_LAYER na certidao PJ. */
export async function consultarCamadaSaneada(cnpjHash: string) {
  return buscarCanonicaPorHash(cnpjHash);
}
