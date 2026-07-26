/**
 * VALIDACAO CRUZADA dos agregados processuais contra o detalhe (Fase 12).
 *
 * Modulo PURO: nao consulta banco, nao le arquivo. Existe porque um agregado que
 * nao fecha com o detalhe e pior que um agregado ausente — o leitor confia no
 * numero da aba principal e nunca abre a aba detalhada para conferir.
 *
 * Toda verificacao devolve um resultado ESTRUTURADO em vez de lancar excecao:
 * cabe a quem chama decidir se um desvio bloqueia a geracao do V3 (severidade
 * `BLOQUEIA`) ou apenas entra no relatorio (`ATENCAO`).
 */

import {
  chaveDoGrao,
  compararLinhas,
  type AgregadoProcessualCnpj,
  type VinculoNoGrao
} from "./processosAggregator";

export type Severidade = "BLOQUEIA" | "ATENCAO";

export type Verificacao = {
  /** Identificador estavel da checagem, citavel no relatorio e no TCC. */
  id: string;
  descricao: string;
  aprovada: boolean;
  severidade: Severidade;
  /** Detalhe SEM identificador: apenas contagens e nomes de coluna. */
  detalhe: string;
};

export type ResultadoValidacaoProcessual = {
  verificacoes: Verificacao[];
  /** Quantas checagens de severidade BLOQUEIA falharam. */
  bloqueios: number;
  /** Quantas checagens de severidade ATENCAO falharam. */
  atencoes: number;
};

type EntradaValidacao = {
  linhas: readonly VinculoNoGrao[];
  porCnpj: ReadonlyMap<string, AgregadoProcessualCnpj>;
  /** CNPJs normalizados presentes na aba principal (`CNPJs_Distintos`). */
  cnpjsDaAbaPrincipal: ReadonlySet<string>;
  /** cod_pessoa consultados no lote — usado para provar cobertura. */
  codPessoasConsultados: ReadonlySet<number>;
  /**
   * Volumetria CENSITARIA opcional (COUNT_BIG). Quando informada, o total de
   * vinculos lidos nunca pode EXCEDER o censo; menor e legitimo, porque o
   * inventario cobre apenas cadastros com CNPJ.
   */
  censoVinculosProcessuais?: number;
};

function verificar(
  id: string,
  descricao: string,
  severidade: Severidade,
  aprovada: boolean,
  detalhe: string
): Verificacao {
  return { id, descricao, aprovada, severidade, detalhe };
}

/**
 * Executa as checagens de integridade entre detalhe e agregado.
 *
 * As invariantes verificadas sao as que, se violadas, tornariam a planilha
 * enganosa: unicidade do grao, fechamento das somas, ordem dos totais distintos,
 * consistencia entre "possui processo" e existencia de linha detalhada, e
 * ausencia de extrapolacao acima do censo.
 */
export function validarProcessos(entrada: EntradaValidacao): ResultadoValidacaoProcessual {
  const { linhas, porCnpj, cnpjsDaAbaPrincipal, codPessoasConsultados } = entrada;
  const verificacoes: Verificacao[] = [];

  // 1. Unicidade do grao declarado.
  const chaves = new Set<string>();
  let repetidas = 0;
  for (const linha of linhas) {
    const chave = chaveDoGrao(linha);
    if (chaves.has(chave)) repetidas += 1;
    else chaves.add(chave);
  }
  verificacoes.push(
    verificar(
      "PROC-01",
      "Cada linha da aba detalhada e unica no grao declarado (6 componentes).",
      "BLOQUEIA",
      repetidas === 0,
      `linhas=${linhas.length}; chaves_unicas=${chaves.size}; repetidas=${repetidas}`
    )
  );

  // 2. Soma das linhas por CNPJ fecha com o total do detalhe.
  let somaLinhas = 0;
  for (const a of porCnpj.values()) somaLinhas += a.linhasNoGrao;
  verificacoes.push(
    verificar(
      "PROC-02",
      "A soma de linhas_no_grao por CNPJ e igual ao total de linhas da aba detalhada.",
      "BLOQUEIA",
      somaLinhas === linhas.length,
      `soma_agregados=${somaLinhas}; linhas_detalhe=${linhas.length}`
    )
  );

  // 3. Ordem dos totais distintos: processos <= vinculos <= linhas no grao.
  const ordemInvalida: string[] = [];
  for (const [cnpj, a] of porCnpj) {
    if (!(a.processosDistintos <= a.vinculosPessoaProcesso && a.vinculosPessoaProcesso <= a.linhasNoGrao)) {
      // Guarda apenas o sufixo do CNPJ, para nao expor identificador no log.
      ordemInvalida.push(cnpj.slice(-4));
    }
  }
  verificacoes.push(
    verificar(
      "PROC-03",
      "Para todo CNPJ: processos_distintos <= vinculos_pessoa_processo <= linhas_no_grao.",
      "BLOQUEIA",
      ordemInvalida.length === 0,
      `cnpjs_avaliados=${porCnpj.size}; violacoes=${ordemInvalida.length}`
    )
  );

  // 4. Recontagem independente do detalhe: os agregados sao recalculados aqui a
  //    partir das linhas, sem reutilizar o codigo que os produziu.
  const reconferencia = new Map<string, { linhas: number; processos: Set<string>; vinculos: Set<string> }>();
  for (const linha of linhas) {
    const atual =
      reconferencia.get(linha.cnpjNormalizado) ?? { linhas: 0, processos: new Set<string>(), vinculos: new Set<string>() };
    atual.linhas += 1;
    atual.processos.add(linha.codProcesso);
    atual.vinculos.add(`${linha.codPessoa}:${linha.codProcesso}`);
    reconferencia.set(linha.cnpjNormalizado, atual);
  }
  let divergentes = 0;
  for (const [cnpj, esperado] of reconferencia) {
    const a = porCnpj.get(cnpj);
    if (
      !a ||
      a.linhasNoGrao !== esperado.linhas ||
      a.processosDistintos !== esperado.processos.size ||
      a.vinculosPessoaProcesso !== esperado.vinculos.size
    ) {
      divergentes += 1;
    }
  }
  verificacoes.push(
    verificar(
      "PROC-04",
      "Os agregados por CNPJ reproduzem exatamente a recontagem feita sobre o detalhe.",
      "BLOQUEIA",
      divergentes === 0 && reconferencia.size === porCnpj.size,
      `cnpjs_no_detalhe=${reconferencia.size}; cnpjs_com_agregado=${porCnpj.size}; divergentes=${divergentes}`
    )
  );

  // 5. Todo CNPJ do detalhe existe na aba principal (nenhuma linha orfa).
  let orfaos = 0;
  for (const cnpj of reconferencia.keys()) {
    if (!cnpjsDaAbaPrincipal.has(cnpj)) orfaos += 1;
  }
  verificacoes.push(
    verificar(
      "PROC-05",
      "Todo CNPJ da aba detalhada existe na aba CNPJs_Distintos.",
      "BLOQUEIA",
      orfaos === 0,
      `cnpjs_no_detalhe=${reconferencia.size}; sem_par_na_aba_principal=${orfaos}`
    )
  );

  // 6. Todo cod_pessoa do detalhe estava no conjunto efetivamente consultado.
  //    Protege contra o erro de misturar resultado de amostra com o universo.
  let foraDoLote = 0;
  for (const linha of linhas) {
    if (!codPessoasConsultados.has(linha.codPessoa)) foraDoLote += 1;
  }
  verificacoes.push(
    verificar(
      "PROC-06",
      "Nenhuma linha detalhada referencia cod_pessoa fora do conjunto consultado.",
      "BLOQUEIA",
      foraDoLote === 0,
      `cod_pessoa_consultados=${codPessoasConsultados.size}; linhas_fora_do_conjunto=${foraDoLote}`
    )
  );

  // 7. Nenhum agregado positivo sem linha correspondente no detalhe.
  let agregadoSemDetalhe = 0;
  for (const [cnpj, a] of porCnpj) {
    if (a.linhasNoGrao > 0 && !reconferencia.has(cnpj)) agregadoSemDetalhe += 1;
  }
  verificacoes.push(
    verificar(
      "PROC-07",
      "Nenhum CNPJ tem agregado processual positivo sem linha na aba detalhada.",
      "BLOQUEIA",
      agregadoSemDetalhe === 0,
      `agregados_positivos_sem_detalhe=${agregadoSemDetalhe}`
    )
  );

  // 8. Diretos + via consolidacao = linhas no grao (a origem e exaustiva).
  let origemInconsistente = 0;
  for (const a of porCnpj.values()) {
    if (a.vinculosDiretos + a.vinculosViaConsolidacao !== a.linhasNoGrao) origemInconsistente += 1;
  }
  verificacoes.push(
    verificar(
      "PROC-08",
      "Para todo CNPJ: vinculos_diretos + vinculos_via_consolidacao = linhas_no_grao.",
      "BLOQUEIA",
      origemInconsistente === 0,
      `cnpjs_avaliados=${porCnpj.size}; inconsistentes=${origemInconsistente}`
    )
  );

  // 9. Anos coerentes: primeiro <= ultimo, e dentro de faixa plausivel.
  let anoInvalido = 0;
  const anoAtual = new Date().getFullYear();
  for (const a of porCnpj.values()) {
    const p = a.anoPrimeiroProcesso;
    const u = a.anoUltimoProcesso;
    if (p === null || u === null) continue;
    if (p > u || p < 1900 || u > anoAtual + 1) anoInvalido += 1;
  }
  verificacoes.push(
    verificar(
      "PROC-09",
      "ano_primeiro_processo <= ano_ultimo_processo e ambos em faixa plausivel.",
      "ATENCAO",
      anoInvalido === 0,
      `cnpjs_com_ano=${[...porCnpj.values()].filter((a) => a.anoPrimeiroProcesso !== null).length}; suspeitos=${anoInvalido}`
    )
  );

  // 10. Nenhuma extrapolacao: o lido nao pode exceder o censo COUNT_BIG.
  if (typeof entrada.censoVinculosProcessuais === "number") {
    const censo = entrada.censoVinculosProcessuais;
    let vinculosDistintos = 0;
    const globais = new Set<string>();
    for (const linha of linhas) globais.add(`${linha.codPessoa}:${linha.codProcesso}`);
    vinculosDistintos = globais.size;
    verificacoes.push(
      verificar(
        "PROC-10",
        "Vinculos lidos nao excedem a volumetria censitaria (COUNT_BIG) da fonte.",
        "BLOQUEIA",
        vinculosDistintos <= censo,
        `vinculos_distintos_lidos=${vinculosDistintos}; censo=${censo}`
      )
    );
  } else {
    verificacoes.push(
      verificar(
        "PROC-10",
        "Vinculos lidos nao excedem a volumetria censitaria (COUNT_BIG) da fonte.",
        "ATENCAO",
        false,
        "censo nao informado nesta execucao; comparacao pendente"
      )
    );
  }

  // 11. Ordenacao deterministica preservada (reprodutibilidade entre execucoes).
  let foraDeOrdem = 0;
  for (let i = 1; i < linhas.length; i += 1) {
    if (compararLinhas(linhas[i - 1]!, linhas[i]!) > 0) foraDeOrdem += 1;
  }
  verificacoes.push(
    verificar(
      "PROC-11",
      "As linhas estao na ordem deterministica declarada (execucao reproduzivel).",
      "BLOQUEIA",
      foraDeOrdem === 0,
      `linhas=${linhas.length}; pares_fora_de_ordem=${foraDeOrdem}`
    )
  );

  // 12. Nenhum CNPJ normalizado malformado chegou a aba detalhada.
  let cnpjMalformado = 0;
  for (const cnpj of reconferencia.keys()) {
    if (!/^\d{14}$/.test(cnpj)) cnpjMalformado += 1;
  }
  verificacoes.push(
    verificar(
      "PROC-12",
      "Todo cnpj_normalizado da aba detalhada tem 14 digitos.",
      "ATENCAO",
      cnpjMalformado === 0,
      `cnpjs_no_detalhe=${reconferencia.size}; malformados=${cnpjMalformado}`
    )
  );

  // 13. Integridade do IDENTIFICADOR do processo.
  //
  // Esta checagem nasceu de um defeito real: `cod_processo` e TEXTUAL
  // (`SS/NNNNNN/AAAA`) e foi tratado como inteiro. `Number()` devolveu `NaN` em
  // toda linha, e como `Set` considera `NaN` igual a `NaN`, a contagem de
  // processos distintos virou 1 — sem erro, sem excecao, com todas as demais
  // checagens aprovadas. Numeros silenciosamente errados sao piores que uma falha.
  const invalidos = new Set(["", "nan", "null", "undefined"]);
  let identificadorInvalido = 0;
  const processosGlobais = new Set<string>();
  for (const linha of linhas) {
    const id = String(linha.codProcesso ?? "").trim();
    if (invalidos.has(id.toLowerCase())) identificadorInvalido += 1;
    processosGlobais.add(id);
  }
  verificacoes.push(
    verificar(
      "PROC-13",
      "Todo cod_processo e um identificador textual valido (nem vazio, nem NaN, nem null).",
      "BLOQUEIA",
      identificadorInvalido === 0,
      `linhas=${linhas.length}; identificadores_invalidos=${identificadorInvalido}`
    )
  );

  // 14. Deteccao de COLAPSO de cardinalidade.
  //
  // Muitas linhas convergindo para um unico processo distinto e a assinatura de
  // uma chave destruida por conversao de tipo, nao de um dado real.
  const colapso = linhas.length >= 100 && processosGlobais.size <= 1;
  verificacoes.push(
    verificar(
      "PROC-14",
      "A cardinalidade de cod_processo nao colapsou (sintoma de chave destruida por conversao de tipo).",
      "BLOQUEIA",
      !colapso,
      `linhas=${linhas.length}; processos_distintos=${processosGlobais.size}`
    )
  );

  const bloqueios = verificacoes.filter((v) => !v.aprovada && v.severidade === "BLOQUEIA").length;
  const atencoes = verificacoes.filter((v) => !v.aprovada && v.severidade === "ATENCAO").length;
  return { verificacoes, bloqueios, atencoes };
}
