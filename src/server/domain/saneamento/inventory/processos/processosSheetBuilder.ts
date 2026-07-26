/**
 * MONTAGEM DAS LINHAS da aba `Processos_Por_CNPJ` e dos agregados processuais da
 * aba principal (Fases 5, 6 e 7).
 *
 * Modulo PURO: nao executa consulta e nao escreve arquivo. Recebe o resultado da
 * agregacao e devolve objetos prontos para `addCommittedRow`.
 *
 * REGRA DE OURO desta aba: nenhuma celula textual relevante fica vazia, e a
 * ausencia nunca vira afirmacao. Datas permanecem TIPADAS (Date), com o motivo da
 * ausencia na coluna `_status` adjacente — assim o Excel continua ordenando e
 * filtrando por data, sem perder a explicacao.
 */

import { AUSENCIA, listaOu, textoOu } from "../../cnpjInventoryMissingValues";
import {
  formatarNumeroProcesso,
  type AgregadoProcessualCnpj,
  type VinculoNoGrao
} from "./processosAggregator";

/** Metodo pelo qual o vinculo foi obtido. */
export const METODO_RELACIONAMENTO_DIRETO = "FK_INTERESSADO_PROCESSO";
/** Versao da regra de montagem desta aba, para rastreabilidade. */
export const VERSAO_REGRA_PROCESSOS = "processos-por-cnpj-1.0.0";

const FONTE_SCHEMA = "etce";
const FONTE_TABELAS = "etce.interessado_processo + etce.processo + etce.tipo_processo";

/** Formata o CNPJ; entrada sempre com 14 posicoes normalizadas. */
function formatarCnpj(normalizado: string): string {
  if (normalizado.length !== 14) return normalizado;
  return `${normalizado.slice(0, 2)}.${normalizado.slice(2, 5)}.${normalizado.slice(5, 8)}/${normalizado.slice(8, 12)}-${normalizado.slice(12)}`;
}

function paraData(valor: Date | string | null | undefined): Date | null {
  if (valor === null || valor === undefined || valor === "") return null;
  const d = valor instanceof Date ? valor : new Date(String(valor));
  return Number.isNaN(d.getTime()) ? null : d;
}

export type LinhaProcessoPlanilha = Record<string, string | number | Date | null>;

/**
 * Monta UMA linha da aba detalhada.
 *
 * @param nomeCadastral nome do cadastro (dado restrito, so vai para o XLSX)
 * @param statusValidacaoCnpj status ja calculado pela camada de CNPJ
 */
export function construirLinhaProcesso(
  vinculo: VinculoNoGrao,
  nomeCadastral: string | null,
  statusValidacaoCnpj: string
): LinhaProcessoPlanilha {
  const dataAutuacao = paraData(vinculo.dataAutuacao);
  const numeroFormatado = formatarNumeroProcesso(vinculo.numeroProcesso, vinculo.anoProcesso);

  // Nesta versao a unica data processual mapeada e a autuacao. Declarar isso e
  // melhor que repetir a mesma data em tres colunas fingindo cobertura maior.
  const temData = dataAutuacao !== null;

  return {
    cnpj_normalizado: vinculo.cnpjNormalizado,
    cnpj_formatado: formatarCnpj(vinculo.cnpjNormalizado),
    status_validacao_cnpj: statusValidacaoCnpj,
    cod_pessoa: vinculo.codPessoa,
    nome_cadastral: textoOu(nomeCadastral, AUSENCIA.NAO_INFORMADO),
    cod_processo: vinculo.codProcesso,
    numero_processo: vinculo.numeroProcesso,
    ano_processo: vinculo.anoProcesso,
    numero_processo_formatado: textoOu(numeroFormatado, AUSENCIA.NAO_LOCALIZADO),
    // Identificador OPACO: vai como TEXTO. `int` no banco nao o torna quantidade.
    cod_protocolo: textoOu(vinculo.codProtocolo, AUSENCIA.NAO_INFORMADO),
    cod_tipo_processo: vinculo.codTipoProcesso,
    cod_tipo_processo_status:
      vinculo.codTipoProcesso === null
        ? `${AUSENCIA.NAO_LOCALIZADO} - vinculo sem par em etce.processo`
        : `OK - COD ${vinculo.codTipoProcesso} (${AUSENCIA.PENDENTE_HOMOLOGACAO})`,
    descricao_tipo_processo: textoOu(vinculo.descricaoTipoProcesso, AUSENCIA.NAO_LOCALIZADO),
    sigla_tipo_processo: textoOu(vinculo.siglaTipoProcesso, AUSENCIA.NAO_LOCALIZADO),
    // O codigo de situacao existe, mas nao ha tabela de dominio confirmada para
    // traduzi-lo: o codigo cru vai para a planilha e a traducao fica pendente.
    situacao_processual:
      vinculo.situacaoProcessual === null
        ? AUSENCIA.NAO_INFORMADO
        : `COD ${vinculo.situacaoProcessual} (${AUSENCIA.PENDENTE_HOMOLOGACAO})`,
    tipo_interessado:
      vinculo.tipoInteressado === null
        ? AUSENCIA.NAO_INFORMADO
        : `COD ${vinculo.tipoInteressado} (${AUSENCIA.PENDENTE_HOMOLOGACAO})`,
    qualificacao_interessado:
      vinculo.qualificacaoInteressado === null
        ? AUSENCIA.NAO_INFORMADO
        : `COD ${vinculo.qualificacaoInteressado} (${AUSENCIA.PENDENTE_HOMOLOGACAO})`,
    origem_vinculo: vinculo.origemVinculo,
    vinculo_direto_ou_consolidado:
      vinculo.origemVinculo === "DIRETO_INTERESSADO_PROCESSO" ? "DIRETO" : "VIA_CONSOLIDACAO",
    // A recuperacao de vinculo POR CONSOLIDACAO nao foi implementada nesta
    // versao; declarar isso evita que a coluna vazia seja lida como "nao ha".
    cod_grupo_consolidacao: AUSENCIA.NAO_APLICAVEL,
    data_autuacao: dataAutuacao,
    data_autuacao_status: temData ? "OK - DATA MAPEADA" : AUSENCIA.NAO_INFORMADO,
    primeira_data_processual_mapeada: dataAutuacao,
    primeira_data_processual_status: temData
      ? "OK - UNICA DATA MAPEADA NESTA VERSAO (autuacao)"
      : AUSENCIA.NAO_INFORMADO,
    ultima_data_processual_mapeada: dataAutuacao,
    ultima_data_processual_status: temData
      ? "OK - UNICA DATA MAPEADA NESTA VERSAO (autuacao)"
      : AUSENCIA.NAO_INFORMADO,
    metodo_relacionamento: METODO_RELACIONAMENTO_DIRETO,
    confianca_relacionamento: "ALTA - CHAVE ESTRANGEIRA CONFIRMADA",
    semantica_homologada: "NAO - CODIGOS DE TIPO E SITUACAO PENDENTES DE HOMOLOGACAO",
    status_vinculo:
      vinculo.numeroProcesso === null && vinculo.anoProcesso === null
        ? AUSENCIA.NAO_AVALIAVEL
        : "OK - VINCULO LOCALIZADO",
    fonte_schema: FONTE_SCHEMA,
    fonte_tabela: FONTE_TABELAS,
    observacao:
      vinculo.interessadoPrincipal === true
        ? "Cadastro marcado como interessado PRINCIPAL neste processo."
        : vinculo.interessadoPrincipal === false
          ? "Cadastro NAO marcado como interessado principal neste processo."
          : AUSENCIA.NAO_INFORMADO
  };
}

/** Colunas de agregado processual acrescentadas a aba principal (Fase 7). */
export type AgregadoProcessualPlanilha = Record<string, string | number | null>;

const COBERTURA_PARCIAL =
  "PARCIAL - etce.interessado_processo consultada; recuperacao via consolidacao NAO implementada";

/**
 * Monta os agregados processuais de um CNPJ para a aba principal.
 *
 * Tres situacoes DISTINTAS, que a planilha nao pode confundir:
 *
 *   a) ha agregado                  -> quantidades reais;
 *   b) `consultado` e a consulta nao retornou vinculo -> quantidades `0` e o codigo
 *      `SEM PROCESSO LOCALIZADO NA FONTE CONSULTADA` (nunca "nao possui processo");
 *   c) NAO consultado (documento com digito verificador invalido, fora da chave de
 *      agregacao) -> quantidades NULAS e `NAO APLICAVEL`. Escrever `0` aqui seria
 *      afirmar ausencia de processo sem ter olhado.
 */
export function construirAgregadoProcessual(
  agregado: AgregadoProcessualCnpj | undefined,
  opcoes: { consultado: boolean } = { consultado: true }
): AgregadoProcessualPlanilha {
  if (!opcoes.consultado) {
    return {
      quantidade_processos_distintos: null,
      quantidade_vinculos_pessoa_processo: null,
      quantidade_cod_pessoa_com_processo: null,
      possui_processo_localizado: AUSENCIA.NAO_AVALIAVEL,
      ano_primeiro_processo: null,
      ano_primeiro_processo_status: AUSENCIA.NAO_APLICAVEL,
      ano_ultimo_processo: null,
      ano_ultimo_processo_status: AUSENCIA.NAO_APLICAVEL,
      tipos_processos_encontrados: AUSENCIA.NAO_APLICAVEL,
      siglas_tipos_processos: AUSENCIA.NAO_APLICAVEL,
      tipos_interessado_encontrados: AUSENCIA.NAO_APLICAVEL,
      qualificacoes_encontradas: AUSENCIA.NAO_APLICAVEL,
      quantidade_vinculos_diretos: null,
      quantidade_vinculos_via_consolidacao: null,
      cobertura_processual:
        "NAO CONSULTADO - a agregacao processual usa como chave o CNPJ com digito verificador valido",
      status_processual: AUSENCIA.NAO_APLICAVEL,
      processos_detalhe_truncado: AUSENCIA.NAO_APLICAVEL,
      motivos_revisao_processual:
        "Documento de 14 digitos com digito verificador INVALIDO: nao serve como chave de agregacao. " +
        "Corrigir o cadastro e reprocessar. A ausencia de numero aqui NAO significa ausencia de processo."
    };
  }

  if (!agregado) {
    return {
      quantidade_processos_distintos: 0,
      quantidade_vinculos_pessoa_processo: 0,
      quantidade_cod_pessoa_com_processo: 0,
      possui_processo_localizado: "NAO",
      ano_primeiro_processo: null,
      ano_primeiro_processo_status: AUSENCIA.SEM_PROCESSO,
      ano_ultimo_processo: null,
      ano_ultimo_processo_status: AUSENCIA.SEM_PROCESSO,
      tipos_processos_encontrados: AUSENCIA.SEM_PROCESSO,
      siglas_tipos_processos: AUSENCIA.SEM_PROCESSO,
      tipos_interessado_encontrados: AUSENCIA.SEM_PROCESSO,
      qualificacoes_encontradas: AUSENCIA.SEM_PROCESSO,
      quantidade_vinculos_diretos: 0,
      quantidade_vinculos_via_consolidacao: 0,
      cobertura_processual: COBERTURA_PARCIAL,
      status_processual: AUSENCIA.SEM_PROCESSO,
      processos_detalhe_truncado: "NAO",
      motivos_revisao_processual:
        "Nenhum vinculo retornado pela fonte consultada. Isso NAO comprova ausencia de processo: " +
        "a identidade pode estar em outro cadastro, sem CNPJ ou com grafia divergente."
    };
  }

  const tipos = listaOu(agregado.tiposProcesso, AUSENCIA.NAO_LOCALIZADO);
  const siglas = listaOu(agregado.siglasTipoProcesso, AUSENCIA.NAO_LOCALIZADO);
  const tiposInteressado = listaOu(agregado.tiposInteressado, AUSENCIA.NAO_INFORMADO);
  const qualificacoes = listaOu(agregado.qualificacoes, AUSENCIA.NAO_INFORMADO);
  const truncou = tipos.truncado || siglas.truncado || tiposInteressado.truncado || qualificacoes.truncado;

  const motivos: string[] = [];
  if (agregado.vinculosNaoAvaliaveis > 0) {
    motivos.push(
      `${agregado.vinculosNaoAvaliaveis} vinculo(s) sem dado do processo correspondente (NAO AVALIAVEL).`
    );
  }
  if (agregado.codPessoasComProcesso > 1) {
    motivos.push(
      `Vinculos distribuidos em ${agregado.codPessoasComProcesso} cadastros distintos: confirmar se sao a mesma entidade.`
    );
  }
  if (truncou) motivos.push("Listas agregadas truncadas: consultar a aba Processos_Por_CNPJ.");

  return {
    quantidade_processos_distintos: agregado.processosDistintos,
    quantidade_vinculos_pessoa_processo: agregado.vinculosPessoaProcesso,
    quantidade_cod_pessoa_com_processo: agregado.codPessoasComProcesso,
    possui_processo_localizado: "SIM",
    ano_primeiro_processo: agregado.anoPrimeiroProcesso,
    ano_primeiro_processo_status:
      agregado.anoPrimeiroProcesso === null ? AUSENCIA.NAO_INFORMADO : "OK - ANO MAPEADO",
    ano_ultimo_processo: agregado.anoUltimoProcesso,
    ano_ultimo_processo_status:
      agregado.anoUltimoProcesso === null ? AUSENCIA.NAO_INFORMADO : "OK - ANO MAPEADO",
    tipos_processos_encontrados: tipos.texto,
    siglas_tipos_processos: siglas.texto,
    tipos_interessado_encontrados: tiposInteressado.texto,
    qualificacoes_encontradas: qualificacoes.texto,
    quantidade_vinculos_diretos: agregado.vinculosDiretos,
    quantidade_vinculos_via_consolidacao: agregado.vinculosViaConsolidacao,
    cobertura_processual: COBERTURA_PARCIAL,
    status_processual: "OK - VINCULOS LOCALIZADOS",
    processos_detalhe_truncado: truncou ? "SIM" : "NAO",
    motivos_revisao_processual: motivos.length === 0 ? AUSENCIA.NAO_APLICAVEL : motivos.join(" ")
  };
}

export type DefinicaoColuna = {
  header: string;
  key: string;
  width: number;
  description: string;
  /** Formato numerico do Excel. Usado nas colunas de DATA, que vao tipadas. */
  numFmt?: string;
  /**
   * Nome da coluna que EXPLICA a celula vazia.
   *
   * Colunas numericas e de data ficam tipadas para o Excel poder ordenar,
   * filtrar e somar — e por isso podem ficar vazias. Declarar aqui quem carrega
   * o motivo e o que impede o vazio silencioso: uma coluna sem este campo NAO
   * pode ficar vazia, e o teste falha se ficar.
   */
  vazioExplicadoPor?: string;
};

const FORMATO_DATA = "yyyy-mm-dd hh:mm:ss";

/**
 * Colunas de agregado processual da aba `CNPJs_Distintos` (Fase 7).
 *
 * `key` e `header` sao IGUAIS de proposito: as chaves aqui precisam casar
 * exatamente com as devolvidas por `construirAgregadoProcessual`, e manter os dois
 * nomes identicos torna a divergencia impossivel de passar despercebida.
 */
export const COLUNAS_AGREGADO_PROCESSUAL: ReadonlyArray<DefinicaoColuna> = [
  {
    header: "quantidade_processos_distintos",
    key: "quantidade_processos_distintos",
    vazioExplicadoPor: "status_processual",
    width: 30,
    description:
      "cod_processo DISTINTOS ligados a este CNPJ. NAO e a contagem de linhas da aba detalhada: um processo pode gerar varias linhas quando ha papeis diferentes."
  },
  {
    header: "quantidade_vinculos_pessoa_processo",
    key: "quantidade_vinculos_pessoa_processo",
    vazioExplicadoPor: "status_processual",
    width: 34,
    description: "Pares (cod_pessoa, cod_processo) distintos. Sempre >= quantidade_processos_distintos."
  },
  {
    header: "quantidade_cod_pessoa_com_processo",
    key: "quantidade_cod_pessoa_com_processo",
    vazioExplicadoPor: "status_processual",
    width: 34,
    description: "Cadastros distintos por onde os vinculos deste CNPJ chegaram. Mais de um exige confirmar identidade."
  },
  {
    header: "possui_processo_localizado",
    key: "possui_processo_localizado",
    width: 28,
    description: "SIM/NAO referente a LOCALIZACAO na fonte consultada. NAO significa inexistencia de processo."
  },
  { header: "ano_primeiro_processo", key: "ano_primeiro_processo", width: 22, vazioExplicadoPor: "ano_primeiro_processo_status", description: "Menor etce.processo.ano localizado. Numerico." },
  {
    header: "ano_primeiro_processo_status",
    key: "ano_primeiro_processo_status",
    width: 34,
    description: "Motivo da ausencia do ano, quando a celula numerica esta vazia."
  },
  { header: "ano_ultimo_processo", key: "ano_ultimo_processo", width: 22, vazioExplicadoPor: "ano_ultimo_processo_status", description: "Maior etce.processo.ano localizado. Numerico." },
  {
    header: "ano_ultimo_processo_status",
    key: "ano_ultimo_processo_status",
    width: 34,
    description: "Motivo da ausencia do ano, quando a celula numerica esta vazia."
  },
  {
    header: "tipos_processos_encontrados",
    key: "tipos_processos_encontrados",
    width: 60,
    description: "etce.tipo_processo.nome distintos, separados por ' | '. TRUNCADO remete a aba detalhada."
  },
  { header: "siglas_tipos_processos", key: "siglas_tipos_processos", width: 30, description: "etce.tipo_processo.sigla distintas." },
  {
    header: "tipos_interessado_encontrados",
    key: "tipos_interessado_encontrados",
    width: 32,
    description: "Codigos de cod_tipo_interessado distintos. Semantica PENDENTE DE HOMOLOGACAO."
  },
  {
    header: "qualificacoes_encontradas",
    key: "qualificacoes_encontradas",
    width: 32,
    description: "Codigos de cod_tipo_qualificacao distintos. Semantica PENDENTE DE HOMOLOGACAO."
  },
  {
    header: "quantidade_vinculos_diretos",
    key: "quantidade_vinculos_diretos",
    vazioExplicadoPor: "status_processual",
    width: 30,
    description: "Linhas obtidas por FK em etce.interessado_processo."
  },
  {
    header: "quantidade_vinculos_via_consolidacao",
    key: "quantidade_vinculos_via_consolidacao",
    vazioExplicadoPor: "status_processual",
    width: 36,
    description: "Linhas obtidas por grupo de consolidacao. Sempre 0 nesta versao: o caminho NAO foi implementado."
  },
  {
    header: "cobertura_processual",
    key: "cobertura_processual",
    width: 70,
    description: "Declara ate onde a busca foi. Ler antes de concluir qualquer coisa a partir das quantidades."
  },
  { header: "status_processual", key: "status_processual", width: 48, description: "Situacao da agregacao processual deste CNPJ." },
  {
    header: "processos_detalhe_truncado",
    key: "processos_detalhe_truncado",
    width: 28,
    description: "SIM quando alguma lista agregada excedeu a celula; o detalhe integral esta em Processos_Por_CNPJ."
  },
  {
    header: "motivos_revisao_processual",
    key: "motivos_revisao_processual",
    width: 80,
    description: "Motivos que exigem conferencia humana no bloco processual."
  }
];

/** Definicao das colunas da aba detalhada, na ordem exigida. */
export const COLUNAS_PROCESSOS: ReadonlyArray<DefinicaoColuna> = [
  { header: "cnpj_normalizado", key: "cnpj_normalizado", width: 20, description: "CNPJ com 14 posicoes. Dado RESTRITO. Texto." },
  { header: "cnpj_formatado", key: "cnpj_formatado", width: 22, description: "CNPJ com mascara. Dado RESTRITO." },
  { header: "status_validacao_cnpj", key: "status_validacao_cnpj", width: 26, description: "Resultado da validacao do CNPJ." },
  { header: "cod_pessoa", key: "cod_pessoa", width: 14, description: "comum.pessoa.cod. Identificador tecnico, NAO e empresa." },
  { header: "nome_cadastral", key: "nome_cadastral", width: 50, description: "Nome do cadastro. Dado RESTRITO." },
  {
    header: "cod_processo",
    key: "cod_processo",
    width: 20,
    description: "etce.processo.cod. Identificador TEXTUAL no formato SS/NNNNNN/AAAA (sigla, numero, ano). NAO e numero: nao converter."
  },
  {
    header: "numero_processo",
    key: "numero_processo",
    width: 16,
    vazioExplicadoPor: "numero_processo_formatado",
    description: "etce.processo.numero. NUMERICO: vazio quando o processo nao foi resolvido; o motivo esta em numero_processo_formatado."
  },
  {
    header: "ano_processo",
    key: "ano_processo",
    width: 12,
    vazioExplicadoPor: "numero_processo_formatado",
    description: "etce.processo.ano. NUMERICO: vazio quando o processo nao foi resolvido."
  },
  { header: "numero_processo_formatado", key: "numero_processo_formatado", width: 24, description: "NNNNNN/AAAA quando numero e ano existem; codigo de ausencia quando nao." },
  {
    header: "cod_protocolo",
    key: "cod_protocolo",
    width: 18,
    description: "etce.processo.cod_protocolo (int). Identificador OPACO: exportado como TEXTO, sem aritmetica."
  },
  {
    header: "cod_tipo_processo",
    key: "cod_tipo_processo",
    width: 18,
    vazioExplicadoPor: "cod_tipo_processo_status",
    description: "etce.processo.cod_tipo_processo — smallint NOT NULL, 46 valores distintos. Ate a V3 a coluna nao era projetada e saia vazia em 100% das linhas; agora vem da fonte."
  },
  {
    header: "cod_tipo_processo_status",
    key: "cod_tipo_processo_status",
    width: 40,
    description: "Explica a celula vazia. So fica vazia quando o vinculo nao resolveu o processo (LEFT JOIN sem par)."
  },
  { header: "descricao_tipo_processo", key: "descricao_tipo_processo", width: 40, description: "etce.tipo_processo.nome." },
  { header: "sigla_tipo_processo", key: "sigla_tipo_processo", width: 18, description: "etce.tipo_processo.sigla." },
  { header: "situacao_processual", key: "situacao_processual", width: 34, description: "etce.processo.cod_situacao (codigo cru; dominio pendente)." },
  { header: "tipo_interessado", key: "tipo_interessado", width: 34, description: "cod_tipo_interessado (codigo cru; dominio pendente)." },
  { header: "qualificacao_interessado", key: "qualificacao_interessado", width: 34, description: "cod_tipo_qualificacao (codigo cru; dominio pendente)." },
  { header: "origem_vinculo", key: "origem_vinculo", width: 30, description: "Como o vinculo foi obtido. Compoe o GRAO." },
  { header: "vinculo_direto_ou_consolidado", key: "vinculo_direto_ou_consolidado", width: 30, description: "DIRETO ou VIA_CONSOLIDACAO." },
  { header: "cod_grupo_consolidacao", key: "cod_grupo_consolidacao", width: 28, description: "Grupo de consolidacao. NAO APLICAVEL nesta versao." },
  {
    header: "data_autuacao",
    key: "data_autuacao",
    width: 22,
    numFmt: FORMATO_DATA,
    vazioExplicadoPor: "data_autuacao_status",
    description: "etce.processo.data_autuacao. Data TIPADA (ordenavel); vazia quando ausente, com o motivo na coluna de status ao lado."
  },
  { header: "data_autuacao_status", key: "data_autuacao_status", width: 30, description: "Motivo da ausencia da data de autuacao, quando aplicavel." },
  {
    header: "primeira_data_processual_mapeada",
    key: "primeira_data_processual_mapeada",
    width: 30,
    numFmt: FORMATO_DATA,
    vazioExplicadoPor: "primeira_data_processual_status",
    description: "Menor data processual MAPEADA nesta versao. Hoje a unica data mapeada e a autuacao."
  },
  { header: "primeira_data_processual_status", key: "primeira_data_processual_status", width: 42, description: "Status e limite da primeira data." },
  {
    header: "ultima_data_processual_mapeada",
    key: "ultima_data_processual_mapeada",
    width: 30,
    numFmt: FORMATO_DATA,
    vazioExplicadoPor: "ultima_data_processual_status",
    description: "Maior data processual MAPEADA nesta versao. Hoje a unica data mapeada e a autuacao."
  },
  { header: "ultima_data_processual_status", key: "ultima_data_processual_status", width: 42, description: "Status e limite da ultima data." },
  { header: "metodo_relacionamento", key: "metodo_relacionamento", width: 28, description: "FK_INTERESSADO_PROCESSO." },
  { header: "confianca_relacionamento", key: "confianca_relacionamento", width: 34, description: "Confianca do caminho utilizado." },
  { header: "semantica_homologada", key: "semantica_homologada", width: 50, description: "Se os codigos de dominio foram homologados." },
  { header: "status_vinculo", key: "status_vinculo", width: 26, description: "Situacao do vinculo apos a leitura." },
  { header: "fonte_schema", key: "fonte_schema", width: 14, description: "Schema de origem." },
  { header: "fonte_tabela", key: "fonte_tabela", width: 56, description: "Tabelas fisicas utilizadas." },
  { header: "observacao", key: "observacao", width: 60, description: "Observacao por linha." }
];
