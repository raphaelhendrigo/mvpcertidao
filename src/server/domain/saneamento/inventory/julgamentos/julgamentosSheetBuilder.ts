/**
 * MONTAGEM da aba `Julgamentos_Por_CNPJ` e dos agregados de julgamento da aba
 * principal (Fases 9 e 12).
 *
 * Modulo PURO. Regras de ouro repetidas aqui porque valem por linha:
 *
 *  - datas vao TIPADAS, com o motivo da ausencia em coluna `_status` adjacente;
 *  - identificadores vao como TEXTO, jamais convertidos;
 *  - ausencia de julgamento nunca vira "regular", "favoravel" ou "nada consta".
 */

import { AUSENCIA, textoOu } from "../../cnpjInventoryMissingValues";
import type { DefinicaoColuna } from "../processos/processosSheetBuilder";
import {
  CONFIANCA_RELACIONAMENTO_JULGAMENTO,
  METODO_RELACIONAMENTO_JULGAMENTO
} from "../censo/censoRepository";
import type { AgregadoJulgamentosCnpj, JulgamentoNoGrao } from "./julgamentosAggregator";
import { VERSAO_EFETIVA_CLASSIFICACAO } from "./julgamentosClassifier";

const FORMATO_DATA = "yyyy-mm-dd hh:mm:ss";
const FONTE_TABELAS =
  "etce.interessado_processo + etce.processo + etce.Resultado_Sessao_Item + etce.Resultado_Sessao_Item_Julgamento";

/** Cobertura declarada em TODA linha e em TODO agregado desta aba. */
export const COBERTURA_JULGAMENTOS =
  "PARCIAL - caminho unico: processo -> protocolo -> item de sessao -> julgamento. " +
  "Sem FK; ausencia de julgamento NAO significa regularidade.";

function formatarCnpj(n: string): string {
  if (n.length !== 14) return n;
  return `${n.slice(0, 2)}.${n.slice(2, 5)}.${n.slice(5, 8)}/${n.slice(8, 12)}-${n.slice(12)}`;
}

function formatarNumeroProcesso(numero: number | null, ano: number | null): string | null {
  if (numero === null || ano === null) return null;
  return `${String(numero).padStart(6, "0")}/${ano}`;
}

/** Faixa plausivel para data processual. Fora dela o dado e PRESERVADO e sinalizado. */
const ANO_MINIMO_PLAUSIVEL = 1900;

function statusDeData(data: Date | null, rotulo: string): string {
  if (data === null) return AUSENCIA.NAO_INFORMADO;
  const ano = data.getFullYear();
  if (ano < ANO_MINIMO_PLAUSIVEL || ano > new Date().getFullYear() + 1) {
    // Preservar e sinalizar: descartar seria decidir que a fonte esta errada.
    return `OUTLIER_TEMPORAL - ${rotulo} em ${ano}, fora da faixa plausivel; valor PRESERVADO para verificacao.`;
  }
  return `OK - ${rotulo} MAPEADA`;
}

export type LinhaJulgamentoPlanilha = Record<string, string | number | Date | null>;

/** Monta UMA linha da aba detalhada de julgamentos. */
export function construirLinhaJulgamento(
  julgamento: JulgamentoNoGrao,
  nomeCadastral: string | null
): LinhaJulgamentoPlanilha {
  const c = julgamento.classificacao;
  const numeroFormatado = formatarNumeroProcesso(julgamento.numeroProcesso, julgamento.anoProcesso);

  return {
    cnpj_normalizado: julgamento.cnpjNormalizado,
    cnpj_formatado: formatarCnpj(julgamento.cnpjNormalizado),
    cod_pessoa: julgamento.codPessoa,
    nome_cadastral: textoOu(nomeCadastral, AUSENCIA.NAO_INFORMADO),
    cod_processo: julgamento.codProcesso,
    numero_processo: julgamento.numeroProcesso,
    ano_processo: julgamento.anoProcesso,
    numero_processo_formatado: textoOu(numeroFormatado, AUSENCIA.NAO_LOCALIZADO),
    cod_protocolo: textoOu(julgamento.codProtocolo, AUSENCIA.NAO_INFORMADO),
    cod_sessao_item: julgamento.codSessaoItem,
    cod_registro_julgamento: julgamento.codRegistroJulgamento,
    // Codigo de DOMINIO, nao identificador. 5.202 registros da fonte o tem nulo.
    cod_julgamento:
      julgamento.codJulgamento === null
        ? AUSENCIA.NAO_INFORMADO
        : `COD ${julgamento.codJulgamento} (${AUSENCIA.PENDENTE_HOMOLOGACAO})`,
    descricao_julgamento: textoOu(julgamento.descricaoJulgamento, AUSENCIA.NAO_INFORMADO),
    data_decisao: julgamento.dataDecisao,
    data_decisao_status: statusDeData(julgamento.dataDecisao, "data da decisao"),
    data_inicio_transito: julgamento.dataInicioTransito,
    data_inicio_transito_status: julgamento.transitoInvertido
      ? `${AUSENCIA.CONFLITANTE} - inicio do transito POSTERIOR ao fim, na propria fonte. Valor PRESERVADO.`
      : statusDeData(julgamento.dataInicioTransito, "data de inicio do transito"),
    data_fim_transito: julgamento.dataFimTransito,
    data_fim_transito_status: julgamento.transitoInvertido
      ? `${AUSENCIA.CONFLITANTE} - fim do transito ANTERIOR ao inicio, na propria fonte. Valor PRESERVADO.`
      : statusDeData(julgamento.dataFimTransito, "data de fim do transito"),
    possui_transito_mapeado: julgamento.possuiTransito ? "SIM" : "NAO",
    classificacao_textual: c.categoria,
    regra_classificacao: c.regra,
    versao_dicionario_classificacao: c.versao,
    evidencia_classificacao: c.evidencia,
    confianca_classificacao: c.confianca,
    metodo_relacionamento: METODO_RELACIONAMENTO_JULGAMENTO,
    confianca_relacionamento: CONFIANCA_RELACIONAMENTO_JULGAMENTO,
    semantica_homologada: `NAO - ${c.homologacao}`,
    relacionamento_ambiguo: julgamento.relacionamentoAmbiguo ? AUSENCIA.CONFLITANTE : "NAO",
    status_julgamento: julgamento.relacionamentoAmbiguo
      ? "REGISTRO PRESERVADO COM ATRIBUICAO CONFLITANTE - conferir manualmente"
      : julgamento.transitoInvertido
        ? "REGISTRO PRESERVADO COM DATAS DE TRANSITO INVERTIDAS NA FONTE - conferir manualmente"
        : "OK - JULGAMENTO LOCALIZADO",
    fonte_schema: "etce",
    fonte_tabela: FONTE_TABELAS,
    observacao: julgamento.possuiTransito
      ? "Ha data de fim de transito em julgado mapeada. Isso NAO substitui a leitura do acordao."
      : "Sem data de fim de transito mapeada: a decisao pode nao ser definitiva. NAO interpretar como regularidade."
  };
}

export type AgregadoJulgamentosPlanilha = Record<string, string | number | Date | null>;

/**
 * Agregados de julgamento de UM CNPJ.
 *
 * Tres estados, como no bloco processual:
 *  a) ha julgamento;
 *  b) CNPJ consultado e sem julgamento -> `0` + SEM JULGAMENTO LOCALIZADO;
 *  c) CNPJ nao consultado (DV invalido) -> nulo + NAO APLICAVEL.
 */
export function construirAgregadoJulgamentos(
  agregado: AgregadoJulgamentosCnpj | undefined,
  contexto: { consultado: boolean; processosDoCnpj: number }
): AgregadoJulgamentosPlanilha {
  if (!contexto.consultado) {
    return {
      quantidade_julgamentos: null,
      quantidade_processos_com_julgamento: null,
      quantidade_processos_sem_julgamento_localizado: null,
      quantidade_itens_sessao: null,
      data_primeira_decisao: null,
      data_primeira_decisao_status: AUSENCIA.NAO_APLICAVEL,
      data_ultima_decisao: null,
      data_ultima_decisao_status: AUSENCIA.NAO_APLICAVEL,
      quantidade_com_transito_mapeado: null,
      data_primeiro_transito: null,
      data_primeiro_transito_status: AUSENCIA.NAO_APLICAVEL,
      data_ultimo_transito: null,
      data_ultimo_transito_status: AUSENCIA.NAO_APLICAVEL,
      quantidade_alertas_com_transito: null,
      quantidade_alertas_sem_transito: null,
      quantidade_favoraveis_com_transito: null,
      quantidade_ambiguos: null,
      cobertura_julgamentos: "NAO CONSULTADO - a agregacao usa o CNPJ com digito verificador valido como chave",
      status_julgamentos: AUSENCIA.NAO_APLICAVEL,
      motivos_revisao_julgamentos:
        "Documento com digito verificador invalido: fora da chave de agregacao. A ausencia de numero aqui NAO " +
        "significa ausencia de julgamento."
    };
  }

  if (!agregado) {
    return {
      quantidade_julgamentos: 0,
      quantidade_processos_com_julgamento: 0,
      quantidade_processos_sem_julgamento_localizado: contexto.processosDoCnpj,
      quantidade_itens_sessao: 0,
      data_primeira_decisao: null,
      data_primeira_decisao_status: AUSENCIA.SEM_JULGAMENTO,
      data_ultima_decisao: null,
      data_ultima_decisao_status: AUSENCIA.SEM_JULGAMENTO,
      quantidade_com_transito_mapeado: 0,
      data_primeiro_transito: null,
      data_primeiro_transito_status: AUSENCIA.SEM_JULGAMENTO,
      data_ultimo_transito: null,
      data_ultimo_transito_status: AUSENCIA.SEM_JULGAMENTO,
      quantidade_alertas_com_transito: 0,
      quantidade_alertas_sem_transito: 0,
      quantidade_favoraveis_com_transito: 0,
      quantidade_ambiguos: 0,
      cobertura_julgamentos: COBERTURA_JULGAMENTOS,
      status_julgamentos: AUSENCIA.SEM_JULGAMENTO,
      motivos_revisao_julgamentos:
        contexto.processosDoCnpj > 0
          ? `Ha ${contexto.processosDoCnpj} processo(s) localizado(s) e nenhum julgamento pelo caminho do protocolo. ` +
            "Isso NAO significa regularidade: pode ser processo ainda nao julgado, ou julgamento nao alcancado pelo join."
          : "Nenhum processo localizado, portanto nenhum julgamento a localizar. NAO e prova de inexistencia."
    };
  }

  const cat = (c: string) => agregado.porCategoria.get(c as never) ?? 0;
  const motivos: string[] = [];
  if (agregado.relacionamentosAmbiguos > 0) {
    motivos.push(
      `${agregado.relacionamentosAmbiguos} julgamento(s) com atribuicao CONFLITANTE pelo protocolo: conferir manualmente.`
    );
  }
  if (cat("ALERTA_COM_TRANSITO") > 0) {
    motivos.push(`${cat("ALERTA_COM_TRANSITO")} registro(s) com termo de alerta E transito mapeado.`);
  }
  if (cat("ALERTA_SEM_TRANSITO") > 0) {
    motivos.push(
      `${cat("ALERTA_SEM_TRANSITO")} registro(s) com termo de alerta SEM transito: pode haver recurso pendente.`
    );
  }
  if (cat("NAO_AVALIAVEL") > 0) {
    motivos.push(`${cat("NAO_AVALIAVEL")} registro(s) sem texto de julgamento (nao avaliaveis).`);
  }
  if (cat("AMBIGUO") > 0) motivos.push(`${cat("AMBIGUO")} registro(s) de leitura ambigua.`);

  const semJulgamento = Math.max(0, contexto.processosDoCnpj - agregado.processosComJulgamento);

  return {
    quantidade_julgamentos: agregado.julgamentosDistintos,
    quantidade_processos_com_julgamento: agregado.processosComJulgamento,
    quantidade_processos_sem_julgamento_localizado: semJulgamento,
    quantidade_itens_sessao: agregado.itensSessaoDistintos,
    data_primeira_decisao: agregado.dataPrimeiraDecisao,
    data_primeira_decisao_status: statusDeData(agregado.dataPrimeiraDecisao, "primeira decisao"),
    data_ultima_decisao: agregado.dataUltimaDecisao,
    data_ultima_decisao_status: statusDeData(agregado.dataUltimaDecisao, "ultima decisao"),
    quantidade_com_transito_mapeado: agregado.comTransitoMapeado,
    data_primeiro_transito: agregado.dataPrimeiroTransito,
    data_primeiro_transito_status: statusDeData(agregado.dataPrimeiroTransito, "primeiro transito"),
    data_ultimo_transito: agregado.dataUltimoTransito,
    data_ultimo_transito_status: statusDeData(agregado.dataUltimoTransito, "ultimo transito"),
    quantidade_alertas_com_transito: cat("ALERTA_COM_TRANSITO"),
    quantidade_alertas_sem_transito: cat("ALERTA_SEM_TRANSITO"),
    quantidade_favoraveis_com_transito: cat("FAVORAVEL_COM_TRANSITO"),
    quantidade_ambiguos: cat("AMBIGUO"),
    cobertura_julgamentos: COBERTURA_JULGAMENTOS,
    status_julgamentos: "OK - JULGAMENTOS LOCALIZADOS",
    motivos_revisao_julgamentos: motivos.length === 0 ? AUSENCIA.NAO_APLICAVEL : motivos.join(" ")
  };
}

/** Colunas de agregado de julgamento acrescentadas a `CNPJs_Distintos`. */
export const COLUNAS_AGREGADO_JULGAMENTOS: ReadonlyArray<DefinicaoColuna> = [
  { header: "quantidade_julgamentos", key: "quantidade_julgamentos", width: 26, vazioExplicadoPor: "status_julgamentos", description: "Registros DISTINTOS de julgamento (Resultado_Sessao_Item_Julgamento.cod) ligados a este CNPJ." },
  { header: "quantidade_processos_com_julgamento", key: "quantidade_processos_com_julgamento", width: 34, vazioExplicadoPor: "status_julgamentos", description: "Processos deste CNPJ que alcancaram ao menos um julgamento pelo caminho do protocolo." },
  { header: "quantidade_processos_sem_julgamento_localizado", key: "quantidade_processos_sem_julgamento_localizado", width: 44, vazioExplicadoPor: "status_julgamentos", description: "Processos sem julgamento LOCALIZADO. NAO significa ausencia de julgamento nem regularidade." },
  { header: "quantidade_itens_sessao", key: "quantidade_itens_sessao", width: 26, vazioExplicadoPor: "status_julgamentos", description: "Itens de pauta distintos. Um processo pode ter varios itens (9.572 casos na base)." },
  { header: "data_primeira_decisao", key: "data_primeira_decisao", width: 24, numFmt: FORMATO_DATA, vazioExplicadoPor: "data_primeira_decisao_status", description: "Menor data_decisao localizada. Data TIPADA." },
  { header: "data_primeira_decisao_status", key: "data_primeira_decisao_status", width: 40, description: "Motivo da ausencia, ou marcacao de OUTLIER_TEMPORAL." },
  { header: "data_ultima_decisao", key: "data_ultima_decisao", width: 24, numFmt: FORMATO_DATA, vazioExplicadoPor: "data_ultima_decisao_status", description: "Maior data_decisao localizada. Data TIPADA." },
  { header: "data_ultima_decisao_status", key: "data_ultima_decisao_status", width: 40, description: "Motivo da ausencia, ou marcacao de OUTLIER_TEMPORAL." },
  { header: "quantidade_com_transito_mapeado", key: "quantidade_com_transito_mapeado", width: 32, vazioExplicadoPor: "status_julgamentos", description: "Registros com data_fim_transito_julgado preenchida." },
  { header: "data_primeiro_transito", key: "data_primeiro_transito", width: 24, numFmt: FORMATO_DATA, vazioExplicadoPor: "data_primeiro_transito_status", description: "Menor data de fim de transito. Data TIPADA." },
  { header: "data_primeiro_transito_status", key: "data_primeiro_transito_status", width: 40, description: "Motivo da ausencia, ou marcacao de OUTLIER_TEMPORAL." },
  { header: "data_ultimo_transito", key: "data_ultimo_transito", width: 24, numFmt: FORMATO_DATA, vazioExplicadoPor: "data_ultimo_transito_status", description: "Maior data de fim de transito. Data TIPADA." },
  { header: "data_ultimo_transito_status", key: "data_ultimo_transito_status", width: 40, description: "Motivo da ausencia, ou marcacao de OUTLIER_TEMPORAL." },
  { header: "quantidade_alertas_com_transito", key: "quantidade_alertas_com_transito", width: 32, vazioExplicadoPor: "status_julgamentos", description: "Classificacao textual ALERTA_COM_TRANSITO. Rotulo de triagem, NAO conclusao juridica." },
  { header: "quantidade_alertas_sem_transito", key: "quantidade_alertas_sem_transito", width: 32, vazioExplicadoPor: "status_julgamentos", description: "Classificacao textual ALERTA_SEM_TRANSITO. Decisao possivelmente nao definitiva." },
  { header: "quantidade_favoraveis_com_transito", key: "quantidade_favoraveis_com_transito", width: 34, vazioExplicadoPor: "status_julgamentos", description: "Classificacao textual FAVORAVEL_COM_TRANSITO. Confianca BAIXA; nunca sustenta negativa isoladamente." },
  { header: "quantidade_ambiguos", key: "quantidade_ambiguos", width: 24, vazioExplicadoPor: "status_julgamentos", description: "Registros de leitura ambigua; exigem revisao humana." },
  { header: "cobertura_julgamentos", key: "cobertura_julgamentos", width: 80, description: "Ate onde a busca de julgamentos foi. Ler antes de concluir qualquer coisa." },
  { header: "status_julgamentos", key: "status_julgamentos", width: 48, description: "Situacao da agregacao de julgamentos deste CNPJ." },
  { header: "motivos_revisao_julgamentos", key: "motivos_revisao_julgamentos", width: 90, description: "Motivos que exigem conferencia humana no bloco de julgamentos." }
];

/** Colunas da aba detalhada de julgamentos, na ordem exigida. */
export const COLUNAS_JULGAMENTOS: ReadonlyArray<DefinicaoColuna> = [
  { header: "cnpj_normalizado", key: "cnpj_normalizado", width: 20, description: "CNPJ com 14 posicoes. Dado RESTRITO." },
  { header: "cnpj_formatado", key: "cnpj_formatado", width: 22, description: "CNPJ com mascara. Dado RESTRITO." },
  { header: "cod_pessoa", key: "cod_pessoa", width: 14, description: "comum.pessoa.cod. Identificador do CADASTRO, nao da empresa." },
  { header: "nome_cadastral", key: "nome_cadastral", width: 50, description: "Nome do cadastro. Dado RESTRITO." },
  { header: "cod_processo", key: "cod_processo", width: 20, description: "etce.processo.cod — varchar(20), formato SS/NNNNNN/AAAA. TEXTO: nao converter." },
  { header: "numero_processo", key: "numero_processo", width: 16, vazioExplicadoPor: "numero_processo_formatado", description: "etce.processo.numero (int). Quantitativo." },
  { header: "ano_processo", key: "ano_processo", width: 12, vazioExplicadoPor: "numero_processo_formatado", description: "etce.processo.ano (smallint). Quantitativo." },
  { header: "numero_processo_formatado", key: "numero_processo_formatado", width: 24, description: "NNNNNN/AAAA quando numero e ano existem." },
  { header: "cod_protocolo", key: "cod_protocolo", width: 18, description: "etce.processo.cod_protocolo (int). Identificador OPACO: texto, sem aritmetica." },
  { header: "cod_sessao_item", key: "cod_sessao_item", width: 18, description: "etce.Resultado_Sessao_Item.cod (int). Identificador OPACO. Compoe o GRAO." },
  { header: "cod_registro_julgamento", key: "cod_registro_julgamento", width: 24, description: "etce.Resultado_Sessao_Item_Julgamento.cod (int). Identificador REAL do julgamento. Compoe o GRAO." },
  { header: "cod_julgamento", key: "cod_julgamento", width: 34, description: "Codigo de DOMINIO (224 valores, 5.202 nulos). Apesar do nome, NAO identifica o julgamento." },
  { header: "descricao_julgamento", key: "descricao_julgamento", width: 70, description: "resumo_julgamento, ou observacao quando aquele esta vazio. Texto livre, qualidade irregular." },
  { header: "data_decisao", key: "data_decisao", width: 22, numFmt: FORMATO_DATA, vazioExplicadoPor: "data_decisao_status", description: "rsij.data_decisao. Data TIPADA." },
  { header: "data_decisao_status", key: "data_decisao_status", width: 44, description: "Motivo da ausencia, ou OUTLIER_TEMPORAL com valor preservado." },
  { header: "data_inicio_transito", key: "data_inicio_transito", width: 22, numFmt: FORMATO_DATA, vazioExplicadoPor: "data_inicio_transito_status", description: "rsij.data_inicio_transito_julgado. Data TIPADA." },
  { header: "data_inicio_transito_status", key: "data_inicio_transito_status", width: 44, description: "Motivo da ausencia, ou OUTLIER_TEMPORAL." },
  { header: "data_fim_transito", key: "data_fim_transito", width: 22, numFmt: FORMATO_DATA, vazioExplicadoPor: "data_fim_transito_status", description: "rsij.data_fim_transito_julgado. Campo decisivo da regra temporal. Data TIPADA." },
  { header: "data_fim_transito_status", key: "data_fim_transito_status", width: 44, description: "Motivo da ausencia, ou OUTLIER_TEMPORAL." },
  { header: "possui_transito_mapeado", key: "possui_transito_mapeado", width: 26, description: "SIM quando ha data de fim de transito. NAO significa que a decisao nao transitou: significa que nao foi mapeado." },
  { header: "classificacao_textual", key: "classificacao_textual", width: 28, description: "Rotulo de TRIAGEM derivado de texto livre. NAO e decisao juridica." },
  { header: "regra_classificacao", key: "regra_classificacao", width: 50, description: "Regra que produziu o rotulo." },
  { header: "versao_dicionario_classificacao", key: "versao_dicionario_classificacao", width: 40, description: "Versao da composicao + versao do vocabulario." },
  { header: "evidencia_classificacao", key: "evidencia_classificacao", width: 70, description: "Trecho que sustentou o rotulo, com identificadores citados substituidos por marcador." },
  { header: "confianca_classificacao", key: "confianca_classificacao", width: 24, description: "BAIXA/MEDIA/NAO_APLICAVEL. Nunca ALTA: o vocabulario nao foi homologado." },
  { header: "metodo_relacionamento", key: "metodo_relacionamento", width: 26, description: "JOIN_POR_PROTOCOLO. NAO existe FK entre processo e julgamento." },
  { header: "confianca_relacionamento", key: "confianca_relacionamento", width: 40, description: "ALTA_EMPIRICA_PENDENTE_HOMOLOGACAO: sustentada por medicao, nao por chave declarada." },
  { header: "semantica_homologada", key: "semantica_homologada", width: 50, description: "Sempre NAO nesta versao." },
  { header: "relacionamento_ambiguo", key: "relacionamento_ambiguo", width: 30, description: "DADO CONFLITANTE quando o item de sessao alcanca mais de um processo." },
  { header: "status_julgamento", key: "status_julgamento", width: 52, description: "Situacao do registro apos a leitura." },
  { header: "fonte_schema", key: "fonte_schema", width: 14, description: "Schema de origem." },
  { header: "fonte_tabela", key: "fonte_tabela", width: 90, description: "Tabelas fisicas percorridas." },
  { header: "observacao", key: "observacao", width: 80, description: "Observacao por linha, com o alerta sobre transito." }
];

/** Exportado para o dicionario: versao vigente da classificacao. */
export const VERSAO_CLASSIFICACAO_VIGENTE = VERSAO_EFETIVA_CLASSIFICACAO;
