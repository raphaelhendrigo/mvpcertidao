/**
 * ABA `Dicionario_Dados` AMPLIADA (Fase 14).
 *
 * Ate a V3 o dicionario tinha tres colunas: aba, coluna, descricao. Isso responde
 * "o que e este campo", mas nao responde a pergunta que decide se o numero pode
 * ser usado: **de onde ele veio e o que ele NAO prova**.
 *
 * Aqui cada coluna da planilha declara procedencia (tabela e coluna de origem,
 * relacionamento percorrido, transformacao aplicada), regra e versao, o
 * significado exato da ausencia, a confianca, o estado de homologacao e a
 * RESTRICAO — a leitura que a coluna nao autoriza.
 */

import { AUSENCIA, DICIONARIO_AUSENCIA } from "../cnpjInventoryMissingValues";
import { RELACIONAMENTOS_UTILIZADOS } from "../cnpjInventoryRepository";
import { CONTRATO_IDENTIFICADORES } from "./identificadores";
import { COLUMNS, INVENTORY_SHEET_NAMES, type ColumnDefinition, type InventorySheetName } from "./inventorySheetCatalog";
import { DICIONARIO_CATEGORIAS, VERSAO_EFETIVA_CLASSIFICACAO } from "./julgamentos/julgamentosClassifier";
import { VERSAO_REGRA_CONSOLIDACAO } from "./consolidacao/consolidacaoSheetBuilder";
import { RELACIONAMENTOS_CONSOLIDACAO } from "./consolidacao/consolidacaoRepository";
import { VERSAO_REGRA_PROCESSOS } from "./processos/processosSheetBuilder";
import { VERSAO_REGRA_EVIDENCIAS, CATALOGO_EVIDENCIAS } from "./diagnostico/evidenciasBuilder";
import { SEMENTE_AMOSTRA, TAMANHO_MAXIMO_AMOSTRA, VERSAO_AMOSTRA } from "./diagnostico/amostraBuilder";
import { AVISO_CENARIO, NOME_CENARIO } from "./consolidacao/unidadesCandidatos";

export type LinhaDicionario = {
  aba: string;
  coluna: string;
  tipo: string;
  descricao: string;
  unidade_analise: string;
  tabela_origem: string;
  coluna_origem: string;
  relacionamento: string;
  transformacao: string;
  regra: string;
  versao: string;
  significado_ausencia: string;
  confianca: string;
  homologacao: string;
  restricao: string;
  observacao: string;
};

const NA = "NAO APLICAVEL";

/** Contexto por aba: o que vale para todas as colunas dela. */
const CONTEXTO_ABA: Record<InventorySheetName, {
  unidade: string;
  tabela: string;
  relacionamento: string;
  restricao: string;
  versao: string;
}> = {
  LEIA_ME: { unidade: "metadado", tabela: NA, relacionamento: NA, versao: NA, restricao: "Texto explicativo; nao contem dado da base." },
  Resumo: { unidade: "metadado", tabela: "agregacao interna", relacionamento: NA, versao: VERSAO_REGRA_PROCESSOS, restricao: "Indicador agregado: nao permite identificar entidade individual." },
  CNPJs_Distintos: { unidade: "CNPJ", tabela: "comum.pessoa_juridica (+ agregacoes de processo e julgamento)", relacionamento: "pessoa -> pessoa_juridica -> interessado_processo -> processo -> protocolo -> julgamento", versao: VERSAO_REGRA_PROCESSOS, restricao: "Uma linha por CNPJ NAO equivale a uma empresa: dois CNPJs podem ser a mesma entidade." },
  Cadastros_Por_CNPJ: { unidade: "cadastro (cod_pessoa)", tabela: "comum.pessoa + comum.pessoa_juridica + comum.tipo_classificacao", relacionamento: "pessoa.cod = pessoa_juridica.cod_pessoa", versao: VERSAO_REGRA_PROCESSOS, restricao: "cod_pessoa e CADASTRO, nunca empresa distinta." },
  Cadastros_Sem_CNPJ: { unidade: "cadastro (cod_pessoa)", tabela: "comum.pessoa + comum.pessoa_fisica", relacionamento: "pessoa.cod = pessoa_fisica.cod_pessoa (somente IS NULL sobre cpf)", versao: VERSAO_REGRA_PROCESSOS, restricao: "Sem CNPJ valido nao houve agregacao processual: a ausencia de numero NAO indica ausencia de processo." },
  Processos_Por_CNPJ: { unidade: "vinculo processual", tabela: "etce.interessado_processo + etce.processo + etce.tipo_processo", relacionamento: "interessado_processo.cod_processo = processo.cod (FK confirmada)", versao: VERSAO_REGRA_PROCESSOS, restricao: "Contar linhas SUPERESTIMA processos; use quantidade_processos_distintos." },
  Julgamentos_Por_CNPJ: { unidade: "julgamento", tabela: "etce.Resultado_Sessao_Item + etce.Resultado_Sessao_Item_Julgamento", relacionamento: "processo.cod_protocolo = Resultado_Sessao_Item.cod_protocolo (JOIN POR PROTOCOLO, sem FK)", versao: VERSAO_EFETIVA_CLASSIFICACAO, restricao: "Nenhuma linha aqui e decisao juridica. Ausencia de julgamento NAO e regularidade." },
  Consolidacoes_Por_CNPJ: { unidade: "relacao de consolidacao", tabela: "comum.tConsolidacaoPessoa + comum.tConsolidacaoPessoaItem", relacionamento: "estrela principal <-> substituida, UM salto; sem fecho transitivo", versao: VERSAO_REGRA_CONSOLIDACAO, restricao: "Grupo NAO e identidade confirmada. A pessoa principal NAO e entidade canonica oficial." },
  Grupos_Consolidacao: { unidade: "grupo de consolidacao", tabela: "comum.tConsolidacaoPessoa (+ Item, Status, Tipo)", relacionamento: "LEFT JOIN nos itens: o grupo SEM item precisa aparecer", versao: VERSAO_REGRA_CONSOLIDACAO, restricao: "permite_uso_como_identidade e NAO para todos os grupos: status Rascunho, tipo Unidade Gestora, semantica nao homologada." },
  Evidencias_Criticas: { unidade: "evidencia individual", tabela: "derivada das abas de detalhe", relacionamento: NA, versao: VERSAO_REGRA_EVIDENCIAS, restricao: "Nem toda ausencia e erro: a severidade separa ERRO de INFORMATIVO e de PENDENTE_DECISAO." },
  Fontes_Por_CNPJ: { unidade: "CNPJ x fonte", tabela: "declaracao das fontes efetivamente percorridas", relacionamento: "agregacao set-based, NUNCA uma consulta por CNPJ", versao: VERSAO_REGRA_PROCESSOS, restricao: "Celula vazia em registros_localizados significa FONTE NAO CONSULTADA; zero significa consultada sem resultado." },
  Pendencias_Qualidade: { unidade: "pendencia consolidada", tabela: "derivada do diagnostico", relacionamento: NA, versao: VERSAO_REGRA_EVIDENCIAS, restricao: "Uma pendencia com N afetados, NUNCA N pendencias. Confundir destroi a priorizacao." },
  Matriz_Homologacao_Negocial: { unidade: "questao negocial", tabela: NA, relacionamento: NA, versao: VERSAO_REGRA_CONSOLIDACAO, restricao: "As colunas de decisao ficam VAZIAS de proposito: cabem a area responsavel, nao a planilha." },
  Amostra_Validacao_Candidata: { unidade: "caso para revisao", tabela: "derivada das abas de detalhe", relacionamento: "amostragem estratificada deterministica", versao: VERSAO_AMOSTRA, restricao: "Colunas de decisao do revisor VAZIAS: preenche-las simularia validacao humana." },
  Graficos_Diagnosticos: { unidade: "serie de grafico", tabela: "derivada dos indicadores", relacionamento: NA, versao: VERSAO_REGRA_PROCESSOS, restricao: "Graficos 2D em ASCII com cor semantica. Verde NUNCA e usado para ausencia, nao homologado ou rascunho." },
  Candidatos_Via_Consolidacao: { unidade: "processo candidato", tabela: "comum.tConsolidacaoPessoa(+Item) + etce.interessado_processo + etce.processo", relacionamento: "cadastro -> grupo -> cadastro relacionado -> interessado_processo", versao: VERSAO_REGRA_CONSOLIDACAO, restricao: "CANDIDATO EXPERIMENTAL. NAO entra em total direto, NAO sustenta certidao, NAO altera cobertura confirmada." },
  CNPJs_Multiplos_Cadastros: { unidade: "CNPJ", tabela: "comum.pessoa_juridica", relacionamento: "agrupamento por cnpj normalizado", versao: VERSAO_REGRA_PROCESSOS, restricao: "Multiplos cadastros sao INDICIO de consolidacao pendente, nao prova de duplicidade." },
  Nomes_Multiplos_CNPJs: { unidade: "nome normalizado", tabela: "comum.pessoa + comum.pessoa_juridica", relacionamento: "agrupamento HEURISTICO por nome normalizado", versao: VERSAO_REGRA_PROCESSOS, restricao: "Igualdade de nome NAO estabelece identidade. Pode ser filial ou homonimo." },
  CNPJs_invalidos: { unidade: "documento", tabela: "comum.pessoa_juridica.cnpj", relacionamento: NA, versao: VERSAO_REGRA_PROCESSOS, restricao: "Documento invalido nao entra na agregacao: nao ha conclusao processual sobre ele." },
  Metadados_Execucao: { unidade: "metadado", tabela: "catalogo do SQL Server + medicoes da execucao", relacionamento: NA, versao: VERSAO_REGRA_PROCESSOS, restricao: "Metrica de execucao; nao descreve entidade." },
  Dicionario_Dados: { unidade: "metadado", tabela: NA, relacionamento: NA, versao: VERSAO_REGRA_PROCESSOS, restricao: "Documentacao; nao contem dado da base." }
};

/** Deduz o tipo apresentado na planilha a partir da definicao da coluna. */
function tipoDaColuna(aba: InventorySheetName, coluna: ColumnDefinition): string {
  if (coluna.numFmt) return "DATA";
  const id = CONTRATO_IDENTIFICADORES.some((c) => c.campo === coluna.header);
  if (id || coluna.header === "cod_registro_julgamento") return "IDENTIFICADOR (texto opaco)";
  if (coluna.header.startsWith("quantidade_") || coluna.header.startsWith("total_")) return "NUMERO";
  if (["numero_processo", "ano_processo", "cod_pessoa", "cod_tipo_processo"].includes(coluna.header)) return "NUMERO";
  if (aba === "Resumo" && coluna.header === "valor") return "TEXTO ou NUMERO";
  return "TEXTO";
}

/** Coluna de origem provavel, quando o nome espelha a fisica. */
function colunaOrigem(coluna: ColumnDefinition): string {
  const mapa: Record<string, string> = {
    cod_pessoa: "comum.pessoa.cod",
    cod_processo: "etce.processo.cod (varchar(20))",
    numero_processo: "etce.processo.numero",
    ano_processo: "etce.processo.ano",
    cod_protocolo: "etce.processo.cod_protocolo (int)",
    cod_tipo_processo: "etce.processo.cod_tipo_processo (smallint)",
    data_autuacao: "etce.processo.data_autuacao",
    descricao_tipo_processo: "etce.tipo_processo.nome",
    sigla_tipo_processo: "etce.tipo_processo.sigla",
    situacao_processual: "etce.processo.cod_situacao",
    tipo_interessado: "etce.interessado_processo.cod_tipo_interessado",
    qualificacao_interessado: "etce.interessado_processo.cod_tipo_qualificacao",
    cod_sessao_item: "etce.Resultado_Sessao_Item.cod (int)",
    cod_registro_julgamento: "etce.Resultado_Sessao_Item_Julgamento.cod (int)",
    cod_julgamento: "etce.Resultado_Sessao_Item_Julgamento.cod_julgamento (int, dominio)",
    descricao_julgamento: "rsij.resumo_julgamento, ou rsij.observacao quando vazio",
    data_decisao: "rsij.data_decisao",
    data_inicio_transito: "rsij.data_inicio_transito_julgado",
    data_fim_transito: "rsij.data_fim_transito_julgado",
    cnpj_normalizado: "comum.pessoa_juridica.cnpj (normalizado)",
    cnpj_formatado: "comum.pessoa_juridica.cnpj (com mascara)",
    cnpj_original: "comum.pessoa_juridica.cnpj (valor bruto)",
    nome_cadastral: "comum.pessoa.nome ou pessoa_juridica.razao_social"
  };
  return mapa[coluna.header] ?? "derivada (calculada nesta exportacao)";
}

function transformacao(coluna: ColumnDefinition): string {
  if (coluna.numFmt) return "convertida para Date tipada; ausencia explicada na coluna de status";
  if (CONTRATO_IDENTIFICADORES.some((c) => c.campo === coluna.header) || coluna.header === "cod_registro_julgamento") {
    return "preservada como TEXTO (trim); nenhuma conversao numerica";
  }
  if (coluna.header.endsWith("_status")) return "derivada: traduz a ausencia da coluna adjacente";
  if (coluna.header.startsWith("quantidade_")) return "contagem de valores DISTINTOS no grao declarado";
  if (coluna.header.startsWith("cnpj_")) return "normalizacao de documento + validacao de digito verificador";
  return "copia direta, com codigo de ausencia quando vazio";
}

function significadoAusencia(coluna: ColumnDefinition): string {
  if (coluna.vazioExplicadoPor) {
    return `Celula pode ficar vazia (numerica/data). O motivo esta na coluna '${coluna.vazioExplicadoPor}'.`;
  }
  if (coluna.header.endsWith("_status")) return "Nunca vazia: e justamente a coluna que explica a ausencia de outra.";
  if (coluna.header.startsWith("quantidade_")) return "Zero significa 'consultado e nao localizado'. Vazio significa 'nao consultado'.";
  return `Nunca vazia: recebe um codigo do vocabulario de ausencia (ex.: ${AUSENCIA.NAO_INFORMADO}).`;
}

function confianca(aba: InventorySheetName, coluna: ColumnDefinition): string {
  if (aba === "Consolidacoes_Por_CNPJ" || aba === "Candidatos_Via_Consolidacao") {
    // ESTRUTURAL e SEMANTICA sao perguntas distintas e hoje divergem: os grupos
    // sao integros no esquema e inaplicaveis no significado.
    if (coluna.header.startsWith("confianca_estrutural")) return "ESTRUTURAL - integridade da relacao no esquema";
    if (coluna.header.startsWith("confianca_semantica")) return "SEMANTICA - NAO AVALIAVEL enquanto o grupo nao for processado e do tipo Empresa";
    return "ESTRUTURAL ALTA / SEMANTICA PENDENTE DE HOMOLOGACAO";
  }
  if (aba === "Julgamentos_Por_CNPJ") {
    if (coluna.header.startsWith("classificacao") || coluna.header.startsWith("regra_") || coluna.header.startsWith("evidencia")) {
      return "BAIXA - texto livre, vocabulario nao homologado";
    }
    return "ALTA_EMPIRICA_PENDENTE_HOMOLOGACAO - caminho por protocolo, sem FK";
  }
  if (coluna.header.includes("nome_normalizado") || coluna.header.includes("heuristico")) return "BAIXA - heuristica de nome";
  if (coluna.header.startsWith("cod_") || coluna.header.startsWith("cnpj_")) return "ALTA - leitura direta da fonte";
  return "MEDIA";
}

function homologacao(aba: InventorySheetName, coluna: ColumnDefinition): string {
  const pendentes = ["tipo_interessado", "qualificacao_interessado", "situacao_processual", "cod_julgamento", "cod_tipo_processo"];
  if (pendentes.includes(coluna.header)) return "PENDENTE";
  if (aba === "Julgamentos_Por_CNPJ") return "PENDENTE";
  if (aba === "Consolidacoes_Por_CNPJ" || aba === "Candidatos_Via_Consolidacao") return "PENDENTE";
  return NA;
}

/** Restricoes especificas, quando a coluna convida a uma conclusao indevida. */
const RESTRICAO_POR_COLUNA: Record<string, string> = {
  quantidade_julgamentos: "Zero NAO significa regularidade nem ausencia de decisao.",
  quantidade_processos_sem_julgamento_localizado: "Processo sem julgamento localizado pode estar em curso; nao e conclusao.",
  quantidade_alertas_com_transito: "Rotulo de triagem. Exige leitura do acordao antes de qualquer conclusao.",
  quantidade_favoraveis_com_transito: "Confianca BAIXA. Nunca sustenta certidao negativa isoladamente.",
  possui_processo_localizado: "NAO significa inexistencia de processo; significa que a fonte consultada nao retornou vinculo.",
  possui_transito_mapeado: "NAO significa que a decisao nao transitou; significa que a data nao foi mapeada.",
  classificacao_textual: "NAO e decisao juridica. Categoria auxiliar de triagem.",
  relacionamento_ambiguo: "Quando CONFLITANTE, o julgamento nao pode ser atribuido a um unico processo.",
  sinal_heuristico_duplicidade: "Sinal heuristico: pode ser filial, homonimo ou duplicidade real.",
  possivel_consolidacao: "Indicio. A consolidacao oficial e decidida no eTCM, nao aqui."
};

export function construirDicionarioDados(): LinhaDicionario[] {
  const linhas: LinhaDicionario[] = [];

  // 1) Uma linha por COLUNA de cada aba.
  for (const aba of INVENTORY_SHEET_NAMES) {
    const ctx = CONTEXTO_ABA[aba];
    for (const coluna of COLUMNS[aba]) {
      linhas.push({
        aba,
        coluna: coluna.header,
        tipo: tipoDaColuna(aba, coluna),
        descricao: coluna.description,
        unidade_analise: ctx.unidade,
        tabela_origem: ctx.tabela,
        coluna_origem: colunaOrigem(coluna),
        relacionamento: ctx.relacionamento,
        transformacao: transformacao(coluna),
        regra: `montagem da aba ${aba}`,
        versao: ctx.versao,
        significado_ausencia: significadoAusencia(coluna),
        confianca: confianca(aba, coluna),
        homologacao: homologacao(aba, coluna),
        restricao: RESTRICAO_POR_COLUNA[coluna.header] ?? ctx.restricao,
        observacao: ""
      });
    }
  }

  const meta = (
    aba: string, coluna: string, descricao: string, extra: Partial<LinhaDicionario> = {}
  ): LinhaDicionario => ({
    aba, coluna, tipo: "REGRA", descricao,
    unidade_analise: "metadado", tabela_origem: NA, coluna_origem: NA, relacionamento: NA,
    transformacao: NA, regra: coluna, versao: VERSAO_REGRA_PROCESSOS,
    significado_ausencia: NA, confianca: "ALTA", homologacao: NA, restricao: NA, observacao: "",
    ...extra
  });

  // 2) GRAOS declarados.
  linhas.push(meta("Grao e contagem", "grao_processos",
    "Uma linha de Processos_Por_CNPJ = cnpj x cod_pessoa x cod_processo x tipo_interessado x qualificacao_interessado x origem_vinculo.",
    { restricao: "Contar linhas SUPERESTIMA processos: um processo gera varias linhas quando ha papeis diferentes." }));
  linhas.push(meta("Grao e contagem", "grao_julgamentos",
    "Uma linha de Julgamentos_Por_CNPJ = cnpj x cod_pessoa x cod_processo x cod_sessao_item x cod_registro_julgamento.",
    { versao: VERSAO_EFETIVA_CLASSIFICACAO, restricao: "Contar linhas SUPERESTIMA julgamentos quando o mesmo processo alcanca o CNPJ por dois cadastros." }));
  linhas.push(meta("Grao e contagem", "por_que_cod_registro_julgamento",
    "O identificador do julgamento e Resultado_Sessao_Item_Julgamento.cod (327.095 valores distintos em 327.095 linhas). " +
    "cod_julgamento NAO serve: e codigo de dominio com 224 valores; a chave (cod_sessao_item, cod_julgamento) colide em 16.383 casos.",
    { confianca: "ALTA - medido na fonte antes de escolher o grao" }));

  // 3) Contrato de identificadores.
  for (const c of CONTRATO_IDENTIFICADORES) {
    linhas.push(meta("Contrato de identificadores", c.campo, c.observacao, {
      tipo: "IDENTIFICADOR (texto opaco)",
      tabela_origem: c.origem,
      coluna_origem: c.campo,
      transformacao: "preservado como TEXTO; proibida qualquer conversao numerica",
      restricao: "Nao somar, nao ordenar aritmeticamente, nao reformatar como numero no Excel.",
      homologacao: c.campo === "cod_julgamento" ? "PENDENTE" : NA,
      observacao: `Tipo SQL declarado: ${c.tipoSql}; anulavel=${c.anulavel ? "SIM" : "NAO"}.`
    }));
  }

  // 4) Vocabulario de ausencia.
  for (const item of DICIONARIO_AUSENCIA) {
    linhas.push(meta("Vocabulario de ausencia", item.codigo, item.significado, {
      transformacao: `QUANDO USAR: ${item.quandoUsar}`,
      restricao: `QUANDO NAO USAR: ${item.quandoNaoUsar}`,
      observacao: `Exemplo: ${item.exemplo}`
    }));
  }

  // 5) Categorias de classificacao textual.
  for (const c of DICIONARIO_CATEGORIAS) {
    linhas.push(meta("Classificacao textual de julgamento", c.categoria, c.significado, {
      versao: VERSAO_EFETIVA_CLASSIFICACAO,
      confianca: "BAIXA - derivada de texto livre",
      homologacao: "PENDENTE",
      restricao: c.cuidado
    }));
  }

  // 6) Relacionamentos utilizados.
  for (const r of RELACIONAMENTOS_UTILIZADOS) {
    linhas.push(meta("Relacionamentos utilizados", `${r.origem} -> ${r.destino}`, r.observacao, {
      tabela_origem: r.origem,
      coluna_origem: r.chave,
      relacionamento: r.confianca,
      confianca: r.confianca === "FK_CONFIRMADA" ? "ALTA" : "ALTA_EMPIRICA_PENDENTE_HOMOLOGACAO",
      homologacao: r.confianca === "FK_CONFIRMADA" ? NA : "PENDENTE",
      restricao: r.confianca === "FK_CONFIRMADA" ? NA : "NUNCA documentar como FK: o esquema nao tem essa chave."
    }));
  }

  // 6-B) Relacionamentos de consolidacao.
  for (const r of RELACIONAMENTOS_CONSOLIDACAO) {
    linhas.push(meta("Relacionamentos utilizados", `${r.origem} -> ${r.destino}`, r.observacao, {
      versao: VERSAO_REGRA_CONSOLIDACAO,
      tabela_origem: r.origem,
      coluna_origem: r.chave,
      relacionamento: r.confianca,
      confianca: r.confianca === "FK_CONFIRMADA" ? "ESTRUTURAL ALTA" : "ESTRUTURAL BAIXA - sem FK declarada",
      homologacao: "PENDENTE",
      restricao:
        r.confianca === "FK_CONFIRMADA"
          ? "Integridade estrutural nao implica identidade: grupo nao e prova de mesma entidade."
          : "Sem FK, a existencia do cadastro relacionado e verificada a cada execucao (CONS-03)."
    }));
  }

  // 6-C) O que a consolidacao significa, e o que nao significa.
  const consolidacao: Array<[string, string, string]> = [
    [
      "grupo_de_consolidacao",
      "Registro do eTCM que agrupa uma pessoa PRINCIPAL e N SUBSTITUIDAS, declarando que se referem a mesma entidade.",
      "Declaracao de usuario, nao prova. Nesta replica os 9 grupos estao em status Rascunho e sao do tipo Unidade Gestora."
    ],
    [
      "pessoa_principal",
      "Cadastro marcado como principal no grupo.",
      "NAO e entidade canonica oficial: e a marcacao feita por quem montou o rascunho."
    ],
    [
      "estrutura_em_estrela",
      "A fonte declara arestas principal <-> substituida. Duas substituidas do mesmo grupo nao tem aresta entre si.",
      "O inventario percorre UM salto. Fecho transitivo afirmaria ligacao que a fonte nao declara."
    ],
    [
      "processo_candidato",
      "Processo de um cadastro do mesmo grupo, nao alcancado pelo vinculo direto do CNPJ.",
      "EXPERIMENTAL. Nao entra em total direto, nao altera cobertura confirmada e nao sustenta certidao."
    ],
    [
      "sobreposicao_direta",
      "Candidato cujo par (CNPJ, processo) ja existe no bloco direto.",
      "Registrado para IMPEDIR dupla contagem. Somar candidatos aos diretos inflaria a cobertura."
    ],
    // Nome APOSENTADO, mantido no dicionario porque e por ele que alguem
    // comparando a V5 com a V6 vai procurar. Remove-lo faria a metrica parecer
    // ter sumido, em vez de ter sido renomeada.
    [
      "cobertura_ampliada_experimental",
      `APOSENTADO na V6. Substituido por ${NOME_CENARIO}, medido por universo SEPARADO (processo, par, linha).`,
      "O nome antigo sugeria alcance efetivo da busca - algo que uma certidao pode invocar - e o valor " +
        "somava processos com pares, produzindo numero sem referente no dominio."
    ]
  ];
  for (const [coluna, descricao, restricao] of consolidacao) {
    linhas.push(meta("Consolidacao de pessoas", coluna, descricao, {
      versao: VERSAO_REGRA_CONSOLIDACAO,
      confianca: "ESTRUTURAL medida / SEMANTICA nao homologada",
      homologacao: "PENDENTE",
      restricao
    }));
  }

  // 6-D) Catalogo de evidencias e o cuidado central com severidade.
  for (const c of CATALOGO_EVIDENCIAS) {
    linhas.push(meta("Catalogo de evidencias", c.codigo, c.descricao, {
      versao: VERSAO_REGRA_EVIDENCIAS,
      confianca: `severidade ${c.severidade}`,
      homologacao: c.severidade === "PENDENTE_DECISAO" ? "PENDENTE" : NA,
      restricao: c.porQueNaoEErro ?? "Exige correcao ou conferencia."
    }));
  }

  // 6-E) Unidades de medida: o erro que a V5 cometeu.
  const unidades: Array<[string, string, string]> = [
    ["universo_processo", "Unidade: processo distinto (cod_processo).", "Nao comparar com par nem com linha."],
    ["universo_par", "Unidade: par (cnpj_normalizado, cod_processo).", "Um processo com dois CNPJs conta 2 aqui e 1 no universo de processos."],
    ["universo_linha", "Unidade: linha exportada no grao.", "Contar linhas SUPERESTIMA processos e pares."],
    ["proibicao_de_soma", "NUNCA somar medidas de universos diferentes.", "A V5 escreveu 56827 + 5104: processos somados com pares. A soma nao tem referente."],
    [NOME_CENARIO, "Uniao entre diretos e candidatos DENTRO de um mesmo universo.", AVISO_CENARIO],
    ["amostra_deterministica", `Semente fixa ${SEMENTE_AMOSTRA}; maximo de ${TAMANHO_MAXIMO_AMOSTRA} casos.`, "Mesma semente reproduz a mesma amostra. Trocar a semente e decisao, nao detalhe."]
  ];
  for (const [coluna, descricao, restricao] of unidades) {
    linhas.push(meta("Unidades e cenario", coluna, descricao, { restricao, versao: VERSAO_AMOSTRA }));
  }

  // 7) Regras gerais e limites da versao.
  linhas.push(meta("Regras gerais", "campos_nao_mapeados",
    `Endereco, municipio, UF, CEP, e-mail e telefone: ${AUSENCIA.NAO_MAPEADO}. comum.pessoa_juridica possui apenas ` +
    "cod_pessoa, cnpj, razao_social, ins_estadual, ins_municipal e Externo_ID_UNIDADE_GESTORA.",
    { restricao: "Nao existe no esquema: nao adianta procurar em outra aba." }));
  linhas.push(meta("Regras gerais", "cod_tipo_processo",
    "Coluna existe em etce.processo (smallint NOT NULL, 46 valores) e passou a ser PROJETADA nesta versao. " +
    "Ate a V3 saia vazia em 100% das linhas por nao ter sido selecionada na consulta.",
    { homologacao: "PENDENTE", restricao: "Codigo cru: a traducao para nome de tipo depende de homologacao." }));
  linhas.push(meta("Regras gerais", "outliers_temporais",
    "Anos anteriores ao inicio temporal declarado sao marcados como OUTLIER_TEMPORAL e PRESERVADOS.",
    { restricao: "NAO assumir erro de digitacao: pode ser acervo migrado legitimo. Validacao metodologica PENDENTE.", homologacao: "PENDENTE" }));
  linhas.push(meta("Regras gerais", "pendente_desta_versao",
    "Consolidacoes_Por_CNPJ, Evidencias_Criticas, Fontes_Por_CNPJ, Pendencias_Qualidade, graficos finais e a recuperacao " +
    "de vinculo VIA CONSOLIDACAO NAO fazem parte desta versao. Nenhuma aba vazia foi criada para aparentar conclusao.",
    { restricao: "A cobertura declarada e PARCIAL em toda linha." }));
  linhas.push(meta("Regras gerais", "validacao_independente",
    "As checagens internas comparam agregado contra detalhe — ambos do mesmo pipeline. Por isso os censos COUNT_BIG sao " +
    "medidos por caminho de consulta diferente, e existe um auditor externo (`npm run inventario:auditar:v6`) que le o " +
    "XLSX sem importar nenhum modulo do exportador.",
    { restricao: "Um pipeline nunca pode ser a referencia de si mesmo." }));

  return linhas;
}
