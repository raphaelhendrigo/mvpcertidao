/**
 * ABA `Evidencias_Criticas` (Fase 5).
 *
 * Uma linha por evidencia individual, com o identificador completo — porque o
 * proposito e permitir a conferencia caso a caso. Este e o unico artefato onde o
 * CNPJ aparece; MANIFESTO, relatorio e auditoria continuam agregados.
 *
 * ## O cuidado central
 *
 * Nem toda ausencia e erro. `CNPJ valido sem processo localizado` nao e defeito
 * do cadastro: e a situacao esperada da maioria das entidades. A coluna
 * `severidade` separa o que exige correcao (`ERRO`) do que exige leitura
 * (`INFORMATIVO`) e do que exige decisao (`PENDENTE_DECISAO`).
 *
 * Classificar tudo como erro produziria 22 mil "problemas" e nenhuma prioridade.
 */

import { AUSENCIA } from "../../cnpjInventoryMissingValues";
import type { DefinicaoColuna } from "../processos/processosSheetBuilder";

export const VERSAO_REGRA_EVIDENCIAS = "evidencias-criticas-1.0.0";

/** Dimensoes classicas de qualidade de dados. */
export type Dimensao =
  | "completude" | "validade" | "consistencia" | "unicidade"
  | "integridade_referencial" | "atualidade" | "cobertura"
  | "rastreabilidade" | "semantica" | "governanca";

export type Severidade = "ERRO" | "ALERTA" | "PENDENTE_DECISAO" | "INFORMATIVO";

export type Evidencia = {
  dimensao: Dimensao;
  regraId: string;
  severidade: Severidade;
  universo: string;
  unidadeAnalise: string;
  cnpj: string | null;
  codPessoa: number | null;
  processo: string | null;
  julgamento: string | null;
  grupo: number | null;
  codigo: string;
  descricao: string;
  valorObservado: string;
  valorEsperado: string;
  fonte: string;
  acaoRecomendada: string;
  observacao: string;
};

const NA = AUSENCIA.NAO_APLICAVEL;

export function construirLinhaEvidencia(e: Evidencia, indice: number): Record<string, string | number | null> {
  return {
    evidencia_id: `EV-${String(indice + 1).padStart(6, "0")}`,
    dimensao_qualidade: e.dimensao,
    regra_id: e.regraId,
    versao_regra: VERSAO_REGRA_EVIDENCIAS,
    severidade: e.severidade,
    universo: e.universo,
    unidade_analise: e.unidadeAnalise,
    cnpj: e.cnpj ?? NA,
    cod_pessoa: e.codPessoa,
    processo: e.processo ?? NA,
    julgamento: e.julgamento ?? NA,
    grupo: e.grupo,
    codigo_evidencia: e.codigo,
    descricao: e.descricao,
    valor_observado: e.valorObservado,
    valor_esperado: e.valorEsperado,
    fonte: e.fonte,
    acao_recomendada: e.acaoRecomendada,
    // Toda evidencia vai para revisao humana: a planilha nao decide qualidade.
    requer_revisao: "SIM",
    status: "ABERTA",
    observacao: e.observacao
  };
}

export const COLUNAS_EVIDENCIAS: ReadonlyArray<DefinicaoColuna> = [
  { header: "evidencia_id", key: "evidencia_id", width: 16, description: "Identificador sequencial da evidencia nesta execucao." },
  { header: "dimensao_qualidade", key: "dimensao_qualidade", width: 26, description: "completude, validade, consistencia, unicidade, integridade_referencial, atualidade, cobertura, rastreabilidade, semantica, governanca." },
  { header: "regra_id", key: "regra_id", width: 22, description: "Regra que gerou a evidencia." },
  { header: "versao_regra", key: "versao_regra", width: 26, description: "Versao do conjunto de regras." },
  { header: "severidade", key: "severidade", width: 20, description: "ERRO exige correcao; ALERTA exige conferencia; PENDENTE_DECISAO exige homologacao; INFORMATIVO e leitura de contexto. Nem toda ausencia e erro." },
  { header: "universo", key: "universo", width: 40, description: "Conjunto onde a evidencia foi medida." },
  { header: "unidade_analise", key: "unidade_analise", width: 24, description: "cadastro, CNPJ, vinculo, julgamento, grupo ou fonte." },
  { header: "cnpj", key: "cnpj", width: 20, description: "CNPJ normalizado. Dado RESTRITO; existe SOMENTE nesta planilha." },
  { header: "cod_pessoa", key: "cod_pessoa", width: 14, description: "comum.pessoa.cod, quando a evidencia e de cadastro." },
  { header: "processo", key: "processo", width: 20, description: "cod_processo (texto), quando aplicavel." },
  { header: "julgamento", key: "julgamento", width: 20, description: "cod_registro_julgamento, quando aplicavel." },
  { header: "grupo", key: "grupo", width: 14, description: "Grupo de consolidacao, quando aplicavel." },
  { header: "codigo_evidencia", key: "codigo_evidencia", width: 38, description: "Codigo estavel da categoria de evidencia." },
  { header: "descricao", key: "descricao", width: 80, description: "O que foi observado." },
  { header: "valor_observado", key: "valor_observado", width: 40, description: "Valor encontrado." },
  { header: "valor_esperado", key: "valor_esperado", width: 44, description: "Valor esperado, ou o criterio que nao foi atendido." },
  { header: "fonte", key: "fonte", width: 56, description: "Tabela ou aba de origem." },
  { header: "acao_recomendada", key: "acao_recomendada", width: 80, description: "Proximo passo sugerido. NAO e decisao." },
  { header: "requer_revisao", key: "requer_revisao", width: 16, description: "Sempre SIM: a planilha nao decide qualidade." },
  { header: "status", key: "status", width: 14, description: "Sempre ABERTA na geracao. Coluna para preenchimento humano." },
  { header: "observacao", key: "observacao", width: 90, description: "Ressalva de leitura." }
];

/** Catalogo de categorias, para o dicionario e para a aba de pendencias. */
export const CATALOGO_EVIDENCIAS: ReadonlyArray<{
  codigo: string;
  dimensao: Dimensao;
  severidade: Severidade;
  descricao: string;
  porQueNaoEErro?: string;
}> = [
  { codigo: "CNPJ_DIGITO_VERIFICADOR_INVALIDO", dimensao: "validade", severidade: "ERRO",
    descricao: "Documento de 14 digitos que reprova no digito verificador." },
  { codigo: "CNPJ_EM_MULTIPLOS_CADASTROS", dimensao: "unicidade", severidade: "ALERTA",
    descricao: "Mesmo CNPJ presente em mais de um cod_pessoa.",
    porQueNaoEErro: "Pode ser fragmentacao legitima do cadastro; so a analise decide." },
  { codigo: "NOME_EM_MULTIPLOS_CNPJS", dimensao: "unicidade", severidade: "ALERTA",
    descricao: "Nome normalizado associado a mais de um CNPJ.",
    porQueNaoEErro: "Filiais e homonimos produzem o mesmo sinal." },
  { codigo: "CADASTRO_PF_COM_INDICIO_EMPRESARIAL", dimensao: "consistencia", severidade: "ALERTA",
    descricao: "Cadastro classificado como pessoa fisica com nome de aparencia empresarial e CPF nulo." },
  { codigo: "CNPJ_VALIDO_SEM_PROCESSO_LOCALIZADO", dimensao: "cobertura", severidade: "INFORMATIVO",
    descricao: "CNPJ valido cuja consulta processual nao retornou vinculo.",
    porQueNaoEErro: "E a situacao esperada da maioria das entidades. NAO prova inexistencia de processo." },
  { codigo: "PROCESSO_SEM_JULGAMENTO_LOCALIZADO", dimensao: "cobertura", severidade: "INFORMATIVO",
    descricao: "Processo sem julgamento alcancado pelo caminho do protocolo.",
    porQueNaoEErro: "Processo em curso nao tem julgamento. NAO significa regularidade." },
  { codigo: "TRANSITO_INVERTIDO", dimensao: "consistencia", severidade: "ERRO",
    descricao: "Data de inicio do transito posterior a de fim, na propria fonte." },
  { codigo: "DATA_FUTURA_EXTREMA", dimensao: "validade", severidade: "ALERTA",
    descricao: "Data de julgamento alem do ano seguinte ao corrente." },
  { codigo: "PROCESSO_ANTERIOR_AO_ESCOPO", dimensao: "atualidade", severidade: "PENDENTE_DECISAO",
    descricao: "Processo com ano anterior ao inicio declarado do inventario.",
    porQueNaoEErro: "Pode ser acervo migrado legitimo; a decisao de escopo e institucional." },
  { codigo: "ITEM_SESSAO_SEM_PROCESSO", dimensao: "integridade_referencial", severidade: "ALERTA",
    descricao: "Item de sessao cujo protocolo nao encontra processo." },
  { codigo: "ITEM_SESSAO_SEM_JULGAMENTO", dimensao: "completude", severidade: "INFORMATIVO",
    descricao: "Item pautado e ainda sem registro de julgamento.",
    porQueNaoEErro: "Item pautado e nao julgado e estado normal do processo." },
  { codigo: "CLASSIFICACAO_TEXTUAL_NAO_AVALIAVEL", dimensao: "completude", severidade: "INFORMATIVO",
    descricao: "Registro de julgamento sem resumo nem observacao textual.",
    porQueNaoEErro: "E o caso mais comum na base. NUNCA interpretar como regularidade." },
  { codigo: "CLASSIFICACAO_TEXTUAL_AMBIGUA", dimensao: "semantica", severidade: "ALERTA",
    descricao: "Texto com termos ambiguos ou sinais conflitantes." },
  { codigo: "GRUPO_SEM_ITEM", dimensao: "completude", severidade: "PENDENTE_DECISAO",
    descricao: "Grupo de consolidacao sem nenhum cadastro relacionado." },
  { codigo: "GRUPO_EM_RASCUNHO", dimensao: "governanca", severidade: "PENDENTE_DECISAO",
    descricao: "Grupo em status Rascunho: nao processado na origem." },
  { codigo: "GRUPO_TIPO_NAO_EMPRESARIAL", dimensao: "semantica", severidade: "PENDENTE_DECISAO",
    descricao: "Grupo de tipo que nao trata de identidade empresarial." },
  { codigo: "PROCESSO_CANDIDATO_NAO_HOMOLOGADO", dimensao: "rastreabilidade", severidade: "PENDENTE_DECISAO",
    descricao: "Processo alcancado por consolidacao nao homologada." },
  { codigo: "COLUNA_OU_FONTE_NAO_MAPEADA", dimensao: "completude", severidade: "INFORMATIVO",
    descricao: "Campo esperado que nao existe no esquema consultado.",
    porQueNaoEErro: "Ausencia de coluna no esquema nao e defeito de dado." }
];
