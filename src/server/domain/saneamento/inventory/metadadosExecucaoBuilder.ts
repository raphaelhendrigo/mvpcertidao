/**
 * ABA `Metadados_Execucao` (Fase 6).
 *
 * Uma linha por metrica ou fonte, com o que e preciso para REPRODUZIR e para
 * DESCONFIAR: de onde veio o numero, por qual metodo, em que grao, com qual
 * confianca e se a semantica foi homologada.
 *
 * A coluna `confianca` e a mais importante da aba. Um numero sem procedencia
 * declarada convida a ser citado como se fosse fato apurado — foi assim que
 * "56.827 processos" quase virou "1 processo" sem ninguem notar.
 */

import { CONTRATO_IDENTIFICADORES } from "./identificadores";
import type { Verificacao } from "./processos/processosValidator";

export type LinhaMetadado = {
  categoria: string;
  item: string;
  valor: string | number | null;
  unidade: string;
  fonte: string;
  metodo: string;
  tipo_sql: string;
  grao: string;
  confianca: string;
  homologacao: string;
  status: string;
  observacao: string;
};

const NA = "NAO APLICAVEL";

export type ContextoMetadados = {
  commit: string;
  branch: string;
  versaoExportador: string;
  versaoRegraProcessual: string;
  versaoClassificacaoJulgamento: string;
  versaoRegraConsolidacao: string;
  geradoEm: Date;
  duracaoPipelineDadosSegundos: number;
  memoriaMb: number;
  bancoOrigem: string;
  modoExecucao: string;
  tabelasConsultadas: readonly string[];
  censoProcessual: {
    vinculosBrutos: number;
    processosDistintosBrutos: number;
    documentosComProcesso: number;
    cadastrosComDocumento: number;
    anoMinimo: number | null;
    anoMaximo: number | null;
  };
  censoElegivel: { vinculosElegiveis: number; processosDistintos: number; cadastrosComVinculo: number };
  censoJulgamentos: {
    julgamentosBrutos: number;
    registrosJulgamentoDistintos: number;
    itensSessaoDistintos: number;
    processosComJulgamento: number;
    documentosComJulgamento: number;
    dataDecisaoMinima: Date | null;
    dataDecisaoMaxima: Date | null;
  };
  censoJulgamentosElegiveis: { julgamentosElegiveis: number; registrosDistintos: number };
  joinProtocolo: {
    processosComProtocoloNulo: number;
    protocolosEmMaisDeUmProcesso: number;
    itensEmMaisDeUmProcesso: number;
    processosComMultiplosItens: number;
    itensSemProcesso: number;
    julgamentosSemItemSessao: number;
    itensSemJulgamento: number;
  };
  exportado: {
    linhasProcessuais: number;
    duplicadasProcessuais: number;
    processosDistintos: number;
    linhasJulgamentos: number;
    duplicadasJulgamentos: number;
    julgamentosDistintos: number;
    itensSessaoDistintos: number;
    cnpjsComProcesso: number;
    cnpjsComJulgamento: number;
    documentosInvalidosComVinculo: number;
  };
  medidas: ReadonlyArray<{ nome: string; valor: number; unidade: string; universo: string; categoria: string; observacao: string }>;
  consolidacao: {
    censo: Record<string, number>;
    porStatus: Array<{ cod: number; descricao: string; grupos: number }>;
    porTipo: Array<{ cod: number; descricao: string; grupos: number }>;
  };
  exportadoConsolidacao: {
    linhasConsolidacao: number;
    linhasCandidatos: number;
    duplicadasConsolidacao: number;
    duplicadasCandidatos: number;
    candidatosNovos: number;
    sobreposicoes: number;
  };
  verificacoes: readonly Verificacao[];
  tiposSql: ReadonlyArray<{ chave: string; tipo: string; tamanho: number | null; anulavel: boolean }>;
};

export function construirMetadadosExecucao(ctx: ContextoMetadados): LinhaMetadado[] {
  const linhas: LinhaMetadado[] = [];
  const add = (l: Partial<LinhaMetadado> & { categoria: string; item: string }) =>
    linhas.push({
      valor: null, unidade: NA, fonte: NA, metodo: NA, tipo_sql: NA, grao: NA,
      confianca: NA, homologacao: NA, status: "OK", observacao: "", ...l
    });

  // ------------------------------------------------------------- procedencia
  add({ categoria: "Procedencia", item: "commit", valor: ctx.commit, unidade: "hash", fonte: "git rev-parse", metodo: "leitura do repositorio", confianca: "ALTA", homologacao: NA });
  add({ categoria: "Procedencia", item: "branch", valor: ctx.branch, unidade: "texto", fonte: "git rev-parse", metodo: "leitura do repositorio", confianca: "ALTA" });
  add({ categoria: "Procedencia", item: "gerado_em", valor: ctx.geradoEm.toISOString(), unidade: "ISO-8601", fonte: "relogio do host", metodo: "Date", confianca: "ALTA" });
  add({ categoria: "Procedencia", item: "versao_exportador", valor: ctx.versaoExportador, unidade: "semver", fonte: "codigo", metodo: "constante versionada", confianca: "ALTA" });
  add({ categoria: "Procedencia", item: "versao_regra_processual", valor: ctx.versaoRegraProcessual, unidade: "semver", fonte: "codigo", metodo: "constante versionada", confianca: "ALTA" });
  add({ categoria: "Procedencia", item: "versao_classificacao_julgamento", valor: ctx.versaoClassificacaoJulgamento, unidade: "semver", fonte: "codigo", metodo: "composicao + vocabulario", confianca: "ALTA", homologacao: "PENDENTE" });
  add({ categoria: "Procedencia", item: "banco_origem", valor: ctx.bancoOrigem, unidade: "texto", fonte: "configuracao", metodo: "replica institucional", confianca: "ALTA", observacao: "REPLICA: pode haver defasagem temporal." });
  add({ categoria: "Procedencia", item: "modo_execucao", valor: ctx.modoExecucao, unidade: "texto", fonte: "configuracao", metodo: "executeReadOnlyQuery", confianca: "ALTA", observacao: "SOMENTE LEITURA: nenhuma escrita, DML ou DDL." });

  // --------------------------------------------------------------- desempenho
  add({ categoria: "Execucao", item: "duracao_pipeline_dados", valor: ctx.duracaoPipelineDadosSegundos, unidade: "segundos", fonte: "processo", metodo: "Date.now entre o inicio e o fim da agregacao", confianca: "ALTA", observacao: "Cobre leitura e agregacao. NAO inclui gravacao do XLSX nem validacao — atribuir esse custo ao banco seria enganoso." });
  add({ categoria: "Execucao", item: "versao_regra_consolidacao", valor: ctx.versaoRegraConsolidacao, unidade: "semver", fonte: "codigo", metodo: "constante versionada", confianca: "ALTA", homologacao: "PENDENTE" });
  add({ categoria: "Execucao", item: "memoria_pico_heap", valor: ctx.memoriaMb, unidade: "MB", fonte: "process.memoryUsage", metodo: "heapUsed no fim da montagem", confianca: "MEDIA", observacao: "Streaming: o pico real depende do GC." });
  add({ categoria: "Execucao", item: "tabelas_consultadas", valor: ctx.tabelasConsultadas.join(", "), unidade: "lista", fonte: "codigo", metodo: "declaracao explicita", confianca: "ALTA" });

  // ------------------------------------------------------------------ censos
  const cp = ctx.censoProcessual;
  add({ categoria: "Censo processual (bruto)", item: "vinculos_brutos", valor: cp.vinculosBrutos, unidade: "linhas", fonte: "etce.interessado_processo", metodo: "COUNT_BIG sobre o universo com documento preenchido", tipo_sql: "bigint", grao: "(cod_pessoa, cod_processo, papel)", confianca: "ALTA", observacao: "Populacional; NAO ha extrapolacao de amostra." });
  add({ categoria: "Censo processual (bruto)", item: "processos_distintos_brutos", valor: cp.processosDistintosBrutos, unidade: "processos", fonte: "etce.interessado_processo", metodo: "COUNT(DISTINCT cod_processo)", tipo_sql: "varchar(20)", grao: "cod_processo", confianca: "ALTA" });
  add({ categoria: "Censo processual (bruto)", item: "documentos_com_processo", valor: cp.documentosComProcesso, unidade: "documentos", fonte: "comum.pessoa_juridica", metodo: "COUNT(DISTINCT cnpj)", grao: "documento", confianca: "ALTA", observacao: "Inclui documentos com digito verificador invalido." });
  add({ categoria: "Censo processual (bruto)", item: "cadastros_com_documento", valor: cp.cadastrosComDocumento, unidade: "cadastros", fonte: "comum.pessoa_juridica", metodo: "COUNT(DISTINCT cod_pessoa)", grao: "cod_pessoa", confianca: "ALTA" });
  add({ categoria: "Censo processual (bruto)", item: "intervalo_anos_fonte", valor: `${cp.anoMinimo ?? "-"}..${cp.anoMaximo ?? "-"}`, unidade: "ano", fonte: "etce.processo.ano", metodo: "MIN/MAX", tipo_sql: "smallint", confianca: "ALTA" });

  const ce = ctx.censoElegivel;
  add({ categoria: "Censo processual (elegivel)", item: "vinculos_elegiveis", valor: ce.vinculosElegiveis, unidade: "linhas", fonte: "etce.interessado_processo", metodo: "COUNT_BIG restrito aos cadastros com CNPJ valido", grao: "(cod_pessoa, cod_processo, papel)", confianca: "ALTA" });
  add({ categoria: "Censo processual (elegivel)", item: "cadastros_com_vinculo", valor: ce.cadastrosComVinculo, unidade: "cadastros", fonte: "etce.interessado_processo", metodo: "COUNT(DISTINCT cod_pessoa)", confianca: "ALTA" });

  const cj = ctx.censoJulgamentos;
  add({ categoria: "Censo de julgamentos (bruto)", item: "julgamentos_brutos", valor: cj.julgamentosBrutos, unidade: "linhas", fonte: "etce.Resultado_Sessao_Item_Julgamento", metodo: "COUNT_BIG via protocolo", grao: "(cod_pessoa, processo, item, julgamento)", confianca: "MEDIA", homologacao: "PENDENTE", observacao: "Caminho por PROTOCOLO, sem FK." });
  add({ categoria: "Censo de julgamentos (bruto)", item: "registros_julgamento_distintos", valor: cj.registrosJulgamentoDistintos, unidade: "julgamentos", fonte: "Resultado_Sessao_Item_Julgamento.cod", metodo: "COUNT(DISTINCT cod)", tipo_sql: "int", grao: "cod_registro_julgamento", confianca: "ALTA" });
  add({ categoria: "Censo de julgamentos (bruto)", item: "itens_sessao_distintos", valor: cj.itensSessaoDistintos, unidade: "itens", fonte: "Resultado_Sessao_Item.cod", metodo: "COUNT(DISTINCT cod)", tipo_sql: "int", confianca: "ALTA" });
  add({ categoria: "Censo de julgamentos (bruto)", item: "processos_com_julgamento", valor: cj.processosComJulgamento, unidade: "processos", fonte: "etce.processo", metodo: "COUNT(DISTINCT cod)", confianca: "MEDIA", homologacao: "PENDENTE" });
  add({ categoria: "Censo de julgamentos (bruto)", item: "documentos_com_julgamento", valor: cj.documentosComJulgamento, unidade: "documentos", fonte: "comum.pessoa_juridica", metodo: "COUNT(DISTINCT cnpj)", confianca: "MEDIA" });
  add({ categoria: "Censo de julgamentos (bruto)", item: "intervalo_data_decisao", valor: `${cj.dataDecisaoMinima?.toISOString().slice(0, 10) ?? "-"}..${cj.dataDecisaoMaxima?.toISOString().slice(0, 10) ?? "-"}`, unidade: "data", fonte: "rsij.data_decisao", metodo: "MIN/MAX", tipo_sql: "datetime", confianca: "ALTA" });
  add({ categoria: "Censo de julgamentos (elegivel)", item: "julgamentos_elegiveis", valor: ctx.censoJulgamentosElegiveis.julgamentosElegiveis, unidade: "linhas", fonte: "etce.Resultado_Sessao_Item_Julgamento", metodo: "COUNT_BIG restrito a CNPJ valido", confianca: "ALTA" });

  // ------------------------------------------------------------ reconciliacao
  const ex = ctx.exportado;
  const excluidasProc = cp.vinculosBrutos - ce.vinculosElegiveis;
  add({ categoria: "Reconciliacao processual", item: "linhas_excluidas_documento_invalido", valor: excluidasProc, unidade: "linhas", fonte: "diferenca censo bruto - elegivel", metodo: "subtracao entre dois COUNT_BIG", confianca: "ALTA", observacao: "Cadastros cujo documento reprova no digito verificador." });
  add({ categoria: "Reconciliacao processual", item: "duplicidades_exatas_no_grao", valor: ex.duplicadasProcessuais, unidade: "linhas", fonte: "agregador", metodo: "contagem de colisao na chave do grao", grao: "6 componentes", confianca: "ALTA" });
  add({ categoria: "Reconciliacao processual", item: "linhas_exportadas", valor: ex.linhasProcessuais, unidade: "linhas", fonte: "aba Processos_Por_CNPJ", metodo: "contagem final", confianca: "ALTA" });
  add({ categoria: "Reconciliacao processual", item: "equacao", valor: `${cp.vinculosBrutos} = ${excluidasProc} + ${ce.vinculosElegiveis}; ${ce.vinculosElegiveis} = ${ex.duplicadasProcessuais} + ${ex.linhasProcessuais}`, unidade: "identidade", fonte: "PROC-16/PROC-17", metodo: "checagem bloqueante", confianca: "ALTA" });

  const excluidasJulg = cj.julgamentosBrutos - ctx.censoJulgamentosElegiveis.julgamentosElegiveis;
  add({ categoria: "Reconciliacao de julgamentos", item: "linhas_excluidas_documento_invalido", valor: excluidasJulg, unidade: "linhas", fonte: "diferenca censo bruto - elegivel", metodo: "subtracao entre dois COUNT_BIG", confianca: "ALTA" });
  add({ categoria: "Reconciliacao de julgamentos", item: "duplicidades_exatas_no_grao", valor: ex.duplicadasJulgamentos, unidade: "linhas", fonte: "agregador", metodo: "contagem de colisao na chave do grao", grao: "5 componentes", confianca: "ALTA" });
  add({ categoria: "Reconciliacao de julgamentos", item: "linhas_exportadas", valor: ex.linhasJulgamentos, unidade: "linhas", fonte: "aba Julgamentos_Por_CNPJ", metodo: "contagem final", confianca: "ALTA" });
  add({ categoria: "Reconciliacao de julgamentos", item: "equacao", valor: `${cj.julgamentosBrutos} = ${excluidasJulg} + ${ctx.censoJulgamentosElegiveis.julgamentosElegiveis}; ${ctx.censoJulgamentosElegiveis.julgamentosElegiveis} = ${ex.duplicadasJulgamentos} + ${ex.linhasJulgamentos}`, unidade: "identidade", fonte: "JULG-09/JULG-10", metodo: "checagem bloqueante", confianca: "ALTA" });

  // -------------------------------------------------------- join por protocolo
  const jp = ctx.joinProtocolo;
  const amb = jp.itensEmMaisDeUmProcesso > 0;
  add({ categoria: "Join por protocolo", item: "metodo_relacionamento", valor: "JOIN_POR_PROTOCOLO", unidade: "texto", fonte: "etce.processo.cod_protocolo = Resultado_Sessao_Item.cod_protocolo", metodo: "join por igualdade de protocolo", confianca: "ALTA_EMPIRICA_PENDENTE_HOMOLOGACAO", homologacao: "PENDENTE", status: amb ? "ATENCAO" : "OK", observacao: "NAO existe chave estrangeira. NUNCA documentar como FK_CONFIRMADA." });
  add({ categoria: "Join por protocolo", item: "processos_com_protocolo_nulo", valor: jp.processosComProtocoloNulo, unidade: "processos", fonte: "etce.processo", metodo: "COUNT_BIG WHERE cod_protocolo IS NULL", confianca: "ALTA" });
  add({ categoria: "Join por protocolo", item: "protocolos_em_mais_de_um_processo", valor: jp.protocolosEmMaisDeUmProcesso, unidade: "protocolos", fonte: "etce.processo", metodo: "GROUP BY HAVING COUNT(*) > 1", confianca: "ALTA" });
  add({ categoria: "Join por protocolo", item: "itens_em_mais_de_um_processo", valor: jp.itensEmMaisDeUmProcesso, unidade: "itens", fonte: "Resultado_Sessao_Item", metodo: "GROUP BY HAVING COUNT(DISTINCT processo) > 1", confianca: "ALTA", status: amb ? "ATENCAO" : "OK", observacao: amb ? "AMBIGUIDADE REAL: julgamento nao atribuivel a um unico processo. Registros marcados DADO CONFLITANTE." : "Sem ambiguidade nesta medicao; ainda assim o join permanece nao homologado." });
  add({ categoria: "Join por protocolo", item: "processos_com_multiplos_itens", valor: jp.processosComMultiplosItens, unidade: "processos", fonte: "etce.processo x Resultado_Sessao_Item", metodo: "GROUP BY HAVING COUNT(*) > 1", confianca: "ALTA", observacao: "Normal: um processo pode voltar a pauta varias vezes." });
  add({ categoria: "Join por protocolo", item: "itens_sem_processo", valor: jp.itensSemProcesso, unidade: "itens", fonte: "Resultado_Sessao_Item", metodo: "LEFT JOIN sem par", confianca: "ALTA", observacao: "Ficam fora do inventario: nao ha processo a que atribui-los." });
  add({ categoria: "Join por protocolo", item: "julgamentos_sem_item_sessao", valor: jp.julgamentosSemItemSessao, unidade: "julgamentos", fonte: "Resultado_Sessao_Item_Julgamento", metodo: "LEFT JOIN sem par", confianca: "ALTA" });
  add({ categoria: "Join por protocolo", item: "itens_sem_julgamento", valor: jp.itensSemJulgamento, unidade: "itens", fonte: "Resultado_Sessao_Item", metodo: "LEFT JOIN sem par", confianca: "ALTA", observacao: "Item pautado e ainda nao julgado. NAO e ausencia de decisao futura." });

  // -------------------------------------------------------------------- tipos
  for (const c of CONTRATO_IDENTIFICADORES) {
    const real = ctx.tiposSql.find((t) => t.chave.toLowerCase().endsWith(`.${c.campo}`) || t.chave.toLowerCase().includes(c.campo));
    add({
      categoria: "Contrato de identificadores", item: c.campo, valor: c.marca, unidade: "marca de tipo",
      fonte: c.origem, metodo: "identificador OPACO: preservado como texto, sem aritmetica",
      tipo_sql: real ? `${real.tipo}${real.tamanho ? `(${real.tamanho})` : ""}` : c.tipoSql,
      grao: "identificador", confianca: "ALTA",
      homologacao: c.campo === "cod_julgamento" ? "PENDENTE" : NA,
      status: real ? "CONFERIDO NO CATALOGO" : "DECLARADO",
      observacao: c.observacao
    });
  }

  // ------------------------------- medidas nomeadas (temporalidade/classificacao)
  for (const m of ctx.medidas) {
    add({
      categoria: `Medida — ${m.categoria}`, item: m.nome, valor: m.valor, unidade: m.unidade,
      fonte: m.universo, metodo: "contagem na execucao (nenhum valor fixado em codigo)",
      grao: m.unidade, confianca: "ALTA",
      homologacao: m.categoria.startsWith("CLASSIFICACAO") ? "PENDENTE" : NA,
      status: m.valor > 0 && m.categoria.startsWith("OUTLIER") ? "ATENCAO" : "OK",
      observacao: m.observacao
    });
  }

  // ------------------------------------------------------------- consolidacao
  for (const [chave, valor] of Object.entries(ctx.consolidacao.censo)) {
    add({
      categoria: "Censo de consolidacao", item: chave, valor, unidade: "registros",
      fonte: "comum.tConsolidacaoPessoa(+Item)", metodo: "COUNT_BIG / COUNT(DISTINCT)",
      tipo_sql: "int", grao: "grupo ou cadastro", confianca: "ALTA", homologacao: "PENDENTE",
      status: chave.startsWith("grupos") && valor > 0 && chave !== "grupos" ? "ATENCAO" : "OK",
      observacao: "Integridade ESTRUTURAL. Nao diz nada sobre identidade das entidades."
    });
  }
  for (const s of ctx.consolidacao.porStatus) {
    add({
      categoria: "Consolidacao por status", item: s.descricao, valor: s.grupos, unidade: "grupos",
      fonte: "comum.tStatusConsolidacaoPessoa", metodo: "COUNT_BIG por cod_status",
      confianca: "ALTA", homologacao: "PENDENTE", status: "SEMANTICA_STATUS_PENDENTE_HOMOLOGACAO",
      observacao: "O significado operacional do status NAO foi inferido pelo nome."
    });
  }
  for (const t of ctx.consolidacao.porTipo) {
    add({
      categoria: "Consolidacao por tipo", item: t.descricao, valor: t.grupos, unidade: "grupos",
      fonte: "comum.tTipoConsolidacaoPessoa", metodo: "COUNT_BIG por cod_tipo",
      confianca: "ALTA", homologacao: "PENDENTE",
      observacao: t.descricao === "Empresa"
        ? "UNICO tipo que trataria de identidade empresarial."
        : "Tipo que NAO trata de identidade empresarial: usar para inferir empresa trocaria a pergunta."
    });
  }
  const ec = ctx.exportadoConsolidacao;
  add({ categoria: "Candidatos experimentais", item: "linhas_consolidacao_exportadas", valor: ec.linhasConsolidacao, unidade: "linhas", fonte: "aba Consolidacoes_Por_CNPJ", metodo: "contagem final", confianca: "ALTA" });
  add({ categoria: "Candidatos experimentais", item: "linhas_candidatos_exportadas", valor: ec.linhasCandidatos, unidade: "linhas", fonte: "aba Processos_Via_Consolidacao_Candidatos", metodo: "contagem final", confianca: "ALTA" });
  add({ categoria: "Candidatos experimentais", item: "duplicidades_no_grao_consolidacao", valor: ec.duplicadasConsolidacao, unidade: "linhas", fonte: "agregador", metodo: "colisao na chave do grao", confianca: "ALTA" });
  add({ categoria: "Candidatos experimentais", item: "duplicidades_no_grao_candidatos", valor: ec.duplicadasCandidatos, unidade: "linhas", fonte: "agregador", metodo: "colisao na chave do grao", confianca: "ALTA", observacao: "Linhas brutas identicas nos oito componentes do grao." });
  add({ categoria: "Candidatos experimentais", item: "candidatos_novos", valor: ec.candidatosNovos, unidade: "pares (CNPJ, processo)", fonte: "aba de candidatos", metodo: "par ausente do bloco direto", confianca: "ALTA", homologacao: "PENDENTE", status: "EXPERIMENTAL", observacao: "Impacto potencial de cobertura. NAO confirmado." });
  add({ categoria: "Candidatos experimentais", item: "sobreposicoes_com_bloco_direto", valor: ec.sobreposicoes, unidade: "pares (CNPJ, processo)", fonte: "aba de candidatos", metodo: "par ja presente no bloco direto", confianca: "ALTA", observacao: "Registrado para IMPEDIR dupla contagem." });

  // ---------------------------------------------------------------- checagens
  for (const v of ctx.verificacoes) {
    add({
      categoria: "Checagens", item: v.id, valor: v.aprovada ? "APROVADA" : "REPROVADA",
      unidade: "veredicto", fonte: "validacao interna", metodo: v.descricao,
      confianca: v.severidade === "BLOQUEIA" ? "BLOQUEANTE" : "ATENCAO",
      status: v.aprovada ? "OK" : v.severidade === "BLOQUEIA" ? "BLOQUEIO" : "ATENCAO",
      observacao: v.detalhe
    });
  }

  return linhas;
}

export const COLUNAS_METADADOS = [
  { header: "categoria", key: "categoria", width: 30, description: "Bloco da metrica ou da fonte." },
  { header: "item", key: "item", width: 44, description: "Nome da metrica, do campo ou da checagem." },
  { header: "valor", key: "valor", width: 46, description: "Valor medido ou declarado." },
  { header: "unidade", key: "unidade", width: 16, description: "Unidade do valor." },
  { header: "fonte", key: "fonte", width: 56, description: "Tabela, comando ou origem do numero." },
  { header: "metodo", key: "metodo", width: 62, description: "Como foi obtido." },
  { header: "tipo_sql", key: "tipo_sql", width: 20, description: "Tipo no catalogo do SQL Server, quando aplicavel." },
  { header: "grao", key: "grao", width: 40, description: "Unidade de contagem." },
  { header: "confianca", key: "confianca", width: 34, description: "ALTA, MEDIA, BLOQUEANTE, ATENCAO ou empirica pendente." },
  { header: "homologacao", key: "homologacao", width: 18, description: "Se a semantica foi homologada institucionalmente." },
  { header: "status", key: "status", width: 24, description: "OK, ATENCAO, BLOQUEIO, CONFERIDO NO CATALOGO ou DECLARADO." },
  { header: "observacao", key: "observacao", width: 110, description: "Ressalva necessaria para ler o valor corretamente." }
];
