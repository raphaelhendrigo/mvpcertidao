/**
 * CATALOGO DE ABAS E COLUNAS do inventario restrito de CNPJs (Fases 1, 2, 5 e 7).
 *
 * Extraido do servico para que o nome da aba, a ordem das colunas e a descricao de
 * cada coluna tenham UMA fonte unica — a mesma que alimenta a aba
 * `Dicionario_Dados`. Enquanto isso morava dentro do exportador, acrescentar uma
 * coluna sem documenta-la era possivel; aqui nao e.
 *
 * ## Correcao semantica dos nomes (Fase 2)
 *
 * Os nomes anteriores afirmavam mais do que os dados sustentam. `cod_pessoa` e um
 * CADASTRO, nao uma empresa: dois cadastros podem ser a mesma empresa e nada no
 * esquema prova o contrario. Da mesma forma, "CNPJs duplicados" prejulgava o
 * resultado do saneamento — o fato observavel e que o CNPJ aparece em multiplos
 * cadastros.
 *
 *   CNPJs                    -> CNPJs_Distintos
 *   Empresas_por_CNPJ        -> Cadastros_Por_CNPJ
 *   Empresas_sem_CNPJ        -> Cadastros_Sem_CNPJ
 *   CNPJs_duplicados         -> CNPJs_Multiplos_Cadastros
 *   Empresas_multiplos_CNPJs -> Nomes_Multiplos_CNPJs
 *   Dicionario               -> Dicionario_Dados
 */

import {
  COLUNAS_AGREGADO_PROCESSUAL,
  COLUNAS_PROCESSOS,
  type DefinicaoColuna
} from "./processos/processosSheetBuilder";
import {
  COLUNAS_AGREGADO_JULGAMENTOS,
  COLUNAS_JULGAMENTOS
} from "./julgamentos/julgamentosSheetBuilder";
import {
  COLUNAS_AGREGADO_CANDIDATOS,
  COLUNAS_CANDIDATOS,
  COLUNAS_CONSOLIDACOES
} from "./consolidacao/consolidacaoSheetBuilder";
import { COLUNAS_GRUPOS } from "./diagnostico/gruposBuilder";
import { COLUNAS_EVIDENCIAS } from "./diagnostico/evidenciasBuilder";
import { COLUNAS_FONTES, COLUNAS_PENDENCIAS } from "./diagnostico/fontesPendenciasBuilder";
import { COLUNAS_MATRIZ } from "./diagnostico/homologacaoBuilder";
import { COLUNAS_AMOSTRA } from "./diagnostico/amostraBuilder";
import { COLUNAS_GRAFICOS } from "./diagnostico/graficosBuilder";
import { COLUNAS_LEIA_ME } from "./leiaMeBuilder";
import { COLUNAS_METADADOS } from "./metadadosExecucaoBuilder";

export type ColumnDefinition = DefinicaoColuna;

/**
 * Abas do inventario, na ordem em que aparecem na pasta de trabalho.
 *
 * `LEIA_ME` vem PRIMEIRO de proposito: e a aba que o Excel abre, e um artefato
 * restrito precisa apresentar os seus limites antes dos seus numeros.
 */
export const INVENTORY_SHEET_NAMES = [
  "LEIA_ME",
  "Resumo",
  "CNPJs_Distintos",
  "Cadastros_Por_CNPJ",
  "Cadastros_Sem_CNPJ",
  "Processos_Por_CNPJ",
  "Julgamentos_Por_CNPJ",
  "Grupos_Consolidacao",
  "Consolidacoes_Por_CNPJ",
  "Candidatos_Via_Consolidacao",
  "CNPJs_Multiplos_Cadastros",
  "Nomes_Multiplos_CNPJs",
  "CNPJs_invalidos",
  "Evidencias_Criticas",
  "Fontes_Por_CNPJ",
  "Pendencias_Qualidade",
  "Matriz_Homologacao_Negocial",
  "Amostra_Validacao_Candidata",
  "Graficos_Diagnosticos",
  "Metadados_Execucao",
  "Dicionario_Dados"
] as const;

export type InventorySheetName = (typeof INVENTORY_SHEET_NAMES)[number];

/**
 * LIMITE DO EXCEL: nome de aba tem no maximo 31 caracteres.
 *
 * Isso custou uma geracao inteira. `Processos_Via_Consolidacao_Candidatos` tem
 * 37: o ExcelJS TRUNCOU em silencio na gravacao e so quebrou na releitura, com a
 * mensagem enganosa "Worksheet name already exists". O nome adotado e
 * `Candidatos_Via_Consolidacao`; o nome completo fica documentado no LEIA_ME e
 * no dicionario.
 *
 * A verificacao roda no carregamento do modulo — antes de qualquer consulta ao
 * banco — porque descobrir isso depois de 2 minutos de exportacao e caro.
 */
export const LIMITE_NOME_ABA_EXCEL = 31;

const abasLongas = INVENTORY_SHEET_NAMES.filter((n) => n.length > LIMITE_NOME_ABA_EXCEL);
if (abasLongas.length > 0) {
  throw new Error(
    `Nome de aba excede o limite de ${LIMITE_NOME_ABA_EXCEL} caracteres do Excel: ` +
      abasLongas.map((n) => `${n} (${n.length})`).join(", ")
  );
}
const abasDuplicadas = INVENTORY_SHEET_NAMES.filter((n, i) => INVENTORY_SHEET_NAMES.indexOf(n) !== i);
if (abasDuplicadas.length > 0) {
  throw new Error(`Nome de aba repetido: ${abasDuplicadas.join(", ")}`);
}

/** Colunas identificadoras da aba `CNPJs_Distintos`, antes do bloco processual. */
const COLUNAS_CNPJ_CADASTRAL: ColumnDefinition[] = [
  { header: "cnpj_original", key: "cnpjOriginal", width: 24, description: "Valor original restrito; somente nesta planilha." },
  { header: "cnpj_formatado", key: "cnpjFormatado", width: 22, description: "CNPJ formatado; dado restrito." },
  { header: "cnpj_normalizado", key: "cnpjNormalizado", width: 20, description: "CNPJ com 14 digitos; dado restrito. Chave desta aba." },
  { header: "cnpj_valido", key: "cnpjValido", width: 14, description: "Validacao dos digitos verificadores." },
  {
    header: "quantidade_nomes_normalizados",
    key: "quantidadeNomes",
    width: 30,
    description: "Nomes NORMALIZADOS distintos vinculados. Mais de um nao prova duplicidade nem identidade: e sinal de revisao."
  },
  {
    header: "quantidade_cadastros_vinculados",
    key: "quantidadeCadastros",
    width: 32,
    description: "cod_pessoa distintos vinculados a este CNPJ. Cadastro, NAO empresa."
  },
  { header: "nomes_vinculados", key: "nomesEmpresas", width: 70, description: "Nomes empresariais vinculados; dado restrito." },
  { header: "cod_pessoas_vinculados", key: "codPessoas", width: 48, description: "Codigos tecnicos de cadastro vinculados." },
  { header: "situacoes_encontradas", key: "situacoes", width: 35, description: "Situacoes encontradas, quando mapeadas." },
  { header: "origens_encontradas", key: "origens", width: 35, description: "Origens encontradas, quando mapeadas." },
  { header: "data_primeiro_registro", key: "dataPrimeiro", width: 24, description: "Menor data de criacao mapeada." },
  { header: "data_ultimo_registro", key: "dataUltimo", width: 24, description: "Maior data de criacao mapeada." },
  { header: "requer_revisao_manual", key: "requerRevisao", width: 24, description: "Indica necessidade de revisao humana." },
  { header: "motivo_revisao", key: "motivoRevisao", width: 55, description: "Motivo da revisao cadastral." }
];

export const COLUMNS: Record<InventorySheetName, ColumnDefinition[]> = {
  LEIA_ME: [...COLUNAS_LEIA_ME],
  Resumo: [
    { header: "campo", key: "campo", width: 52, description: "Nome do indicador ou metadado." },
    { header: "valor", key: "valor", width: 96, description: "Valor do indicador ou metadado." }
  ],
  // Uma linha por CNPJ distinto: cadastral + processual DIRETO + julgamentos +
  // candidatos EXPERIMENTAIS. Os blocos ficam nesta ordem de proposito: o
  // experimental vem por ultimo e nunca se mistura com os totais diretos.
  CNPJs_Distintos: [
    ...COLUNAS_CNPJ_CADASTRAL,
    ...COLUNAS_AGREGADO_PROCESSUAL,
    ...COLUNAS_AGREGADO_JULGAMENTOS,
    ...COLUNAS_AGREGADO_CANDIDATOS
  ],
  Cadastros_Por_CNPJ: [
    { header: "cnpj_original", key: "cnpjOriginal", width: 24, description: "Valor original restrito." },
    { header: "cnpj_formatado", key: "cnpjFormatado", width: 22, description: "CNPJ formatado restrito." },
    { header: "cnpj_normalizado", key: "cnpjNormalizado", width: 20, description: "CNPJ normalizado restrito." },
    { header: "cnpj_valido", key: "cnpjValido", width: 14, description: "Validacao do CNPJ." },
    { header: "cod_pessoa", key: "codPessoa", width: 16, description: "comum.pessoa.cod. Identificador do CADASTRO." },
    { header: "nome_cadastral", key: "nomeEmpresa", width: 55, description: "Nome do cadastro; dado restrito." },
    { header: "nome_cadastral_normalizado", key: "nomeNormalizado", width: 55, description: "Nome normalizado para comparacao heuristica." },
    { header: "sigla", key: "sigla", width: 18, description: "Sigla, se mapeada." },
    { header: "situacao", key: "situacao", width: 22, description: "Situacao, se mapeada." },
    { header: "tipo_pessoa", key: "tipoPessoa", width: 32, description: "Tipo/classificacao do cadastro." },
    { header: "confianca_classificacao", key: "tipoClassificacao", width: 34, description: "Confianca da classificacao como pessoa juridica." },
    { header: "ug", key: "ug", width: 18, description: "Unidade gestora, se mapeada." },
    { header: "origem", key: "origem", width: 22, description: "Origem cadastral, se mapeada." },
    { header: "externo_id", key: "externoId", width: 22, description: "Identificador externo, se mapeado." },
    { header: "data_criacao", key: "dataCriacao", width: 24, description: "Data de criacao, se mapeada." },
    { header: "data_extincao", key: "dataExtincao", width: 24, description: "Data de extincao, se mapeada." },
    { header: "dt_processo_mais_velho", key: "dtProcessoMaisVelho", width: 26, description: "Data do processo mais antigo, se mapeada." },
    { header: "dt_processo_mais_novo", key: "dtProcessoMaisNovo", width: 26, description: "Data do processo mais novo, se mapeada." },
    { header: "cod_pessoa_principal", key: "codPessoaPrincipal", width: 24, description: "Pessoa principal do grupo, se confirmada." },
    { header: "indicador_pessoa_principal", key: "indicadorPrincipal", width: 28, description: "Indica cadastro principal." },
    { header: "indicador_pessoa_substituida", key: "indicadorSubstituida", width: 30, description: "Indica cadastro substituido." },
    { header: "grupo_consolidacao", key: "grupoConsolidacao", width: 28, description: "Grupo(s) de consolidacao." },
    { header: "fonte_tabela", key: "fonteTabela", width: 42, description: "Tabelas fisicas usadas." },
    { header: "observacoes", key: "observacoes", width: 65, description: "Observacoes de classificacao/consolidacao." }
  ],
  Cadastros_Sem_CNPJ: [
    { header: "cod_pessoa", key: "codPessoa", width: 16, description: "comum.pessoa.cod. Identificador do CADASTRO." },
    { header: "nome_cadastral", key: "nomeEmpresa", width: 55, description: "Nome do cadastro; dado restrito." },
    { header: "nome_cadastral_normalizado", key: "nomeNormalizado", width: 55, description: "Nome normalizado." },
    { header: "sigla", key: "sigla", width: 18, description: "Sigla, se mapeada." },
    { header: "situacao", key: "situacao", width: 22, description: "Situacao, se mapeada." },
    { header: "tipo_pessoa", key: "tipoPessoa", width: 32, description: "Tipo cadastral." },
    { header: "confianca_classificacao", key: "tipoClassificacao", width: 34, description: "Confianca da classificacao como pessoa juridica." },
    { header: "ug", key: "ug", width: 18, description: "Unidade gestora, se mapeada." },
    { header: "origem", key: "origem", width: 22, description: "Origem cadastral, se mapeada." },
    { header: "externo_id", key: "externoId", width: 22, description: "Identificador externo, se mapeado." },
    { header: "possui_documento_nao_cnpj", key: "possuiDocumentoNaoCnpj", width: 32, description: "Indica documento nao-CNPJ sem revelar o valor." },
    { header: "motivo_sem_cnpj", key: "motivoSemCnpj", width: 45, description: "Motivo da ausencia de CNPJ valido." },
    { header: "data_criacao", key: "dataCriacao", width: 24, description: "Data de criacao, se mapeada." },
    { header: "data_extincao", key: "dataExtincao", width: 24, description: "Data de extincao, se mapeada." },
    { header: "dt_processo_mais_velho", key: "dtProcessoMaisVelho", width: 26, description: "Data do processo mais antigo, se mapeada." },
    { header: "dt_processo_mais_novo", key: "dtProcessoMaisNovo", width: 26, description: "Data do processo mais novo, se mapeada." },
    { header: "cod_pessoa_principal", key: "codPessoaPrincipal", width: 24, description: "Pessoa principal, se confirmada." },
    { header: "indicador_pessoa_principal", key: "indicadorPrincipal", width: 28, description: "Indica cadastro principal." },
    { header: "indicador_pessoa_substituida", key: "indicadorSubstituida", width: 30, description: "Indica cadastro substituido." },
    { header: "grupo_consolidacao", key: "grupoConsolidacao", width: 28, description: "Grupo(s) de consolidacao." },
    { header: "requer_revisao_manual", key: "requerRevisao", width: 24, description: "Indica revisao humana." },
    {
      header: "cobertura_processual",
      key: "coberturaProcessual",
      width: 70,
      description: "Declara que a agregacao processual usa o CNPJ como chave: sem CNPJ valido, NAO houve consulta processual para este cadastro."
    },
    { header: "observacoes", key: "observacoes", width: 65, description: "Observacoes." }
  ],
  Processos_Por_CNPJ: [...COLUNAS_PROCESSOS],
  Julgamentos_Por_CNPJ: [...COLUNAS_JULGAMENTOS],
  Grupos_Consolidacao: [...COLUNAS_GRUPOS],
  Consolidacoes_Por_CNPJ: [...COLUNAS_CONSOLIDACOES],
  Candidatos_Via_Consolidacao: [...COLUNAS_CANDIDATOS],
  CNPJs_Multiplos_Cadastros: [
    { header: "cnpj_formatado", key: "cnpjFormatado", width: 22, description: "CNPJ formatado restrito." },
    { header: "cnpj_normalizado", key: "cnpjNormalizado", width: 20, description: "CNPJ normalizado restrito." },
    { header: "quantidade_nomes_normalizados", key: "quantidadeNomes", width: 30, description: "Nomes normalizados distintos." },
    { header: "quantidade_cadastros", key: "quantidadeCadastros", width: 26, description: "cod_pessoa distintos." },
    { header: "nomes_vinculados", key: "nomesEmpresas", width: 70, description: "Nomes vinculados; dado restrito." },
    { header: "cod_pessoas", key: "codPessoas", width: 48, description: "Codigos tecnicos vinculados." },
    { header: "situacoes", key: "situacoes", width: 35, description: "Situacoes encontradas." },
    {
      header: "possivel_consolidacao",
      key: "possivelConsolidacao",
      width: 24,
      description: "Sinal de possivel consolidacao cadastral. NAO e conclusao de duplicidade."
    },
    { header: "requer_revisao_manual", key: "requerRevisao", width: 24, description: "Indica revisao humana." },
    { header: "recomendacao_saneamento", key: "recomendacao", width: 65, description: "Recomendacao de saneamento." }
  ],
  Nomes_Multiplos_CNPJs: [
    {
      header: "nome_cadastral_normalizado",
      key: "nomeNormalizado",
      width: 55,
      description: "Nome usado no agrupamento HEURISTICO. Igualdade de nome NAO estabelece identidade."
    },
    { header: "quantidade_cnpjs", key: "quantidadeCnpjs", width: 22, description: "CNPJs validos distintos sob o mesmo nome normalizado." },
    { header: "cnpjs_formatados", key: "cnpjsFormatados", width: 70, description: "CNPJs associados; dado restrito." },
    { header: "cod_pessoas", key: "codPessoas", width: 48, description: "Cadastros associados." },
    { header: "nomes_originais", key: "nomesOriginais", width: 70, description: "Nomes originais associados." },
    {
      header: "sinal_heuristico_duplicidade",
      key: "possivelDuplicidade",
      width: 32,
      description: "Sinal heuristico. Multiplos CNPJs podem ser filiais, homonimos ou duplicidade — a planilha nao decide."
    },
    { header: "requer_revisao_manual", key: "requerRevisao", width: 24, description: "Indica revisao humana." },
    { header: "recomendacao_saneamento", key: "recomendacao", width: 65, description: "Recomendacao de saneamento." }
  ],
  CNPJs_invalidos: [
    { header: "documento_original_mascarado", key: "documentoOriginalMascarado", width: 32, description: "Documento mascarado ou marcador; nunca CPF." },
    { header: "documento_normalizado_mascarado", key: "documentoNormalizadoMascarado", width: 36, description: "Normalizado mascarado ou marcador." },
    { header: "cod_pessoa", key: "codPessoa", width: 16, description: "comum.pessoa.cod do cadastro." },
    { header: "nome_cadastral", key: "nomeEmpresa", width: 55, description: "Nome do cadastro; dado restrito." },
    { header: "motivo_invalidade", key: "motivoInvalidade", width: 42, description: "Motivo da invalidade." },
    { header: "fonte_tabela", key: "fonteTabela", width: 38, description: "Fonte do documento." },
    { header: "requer_revisao_manual", key: "requerRevisao", width: 24, description: "Sempre verdadeiro nesta aba." }
  ],
  Evidencias_Criticas: [...COLUNAS_EVIDENCIAS],
  Fontes_Por_CNPJ: [...COLUNAS_FONTES],
  Pendencias_Qualidade: [...COLUNAS_PENDENCIAS],
  Matriz_Homologacao_Negocial: [...COLUNAS_MATRIZ],
  Amostra_Validacao_Candidata: [...COLUNAS_AMOSTRA],
  Graficos_Diagnosticos: [...COLUNAS_GRAFICOS],
  Metadados_Execucao: [...COLUNAS_METADADOS],
  // Dicionario AMPLIADO (Fase 14): alem da descricao, cada coluna declara a sua
  // procedencia e os seus limites. Um dicionario que so repete o nome da coluna
  // nao ajuda ninguem a decidir se pode confiar no numero.
  Dicionario_Dados: [
    { header: "aba", key: "aba", width: 28, description: "Aba ou bloco documentado." },
    { header: "coluna", key: "coluna", width: 44, description: "Nome da coluna, codigo ou regra." },
    { header: "tipo", key: "tipo", width: 18, description: "Tipo do valor na planilha: TEXTO, NUMERO, DATA ou IDENTIFICADOR." },
    { header: "descricao", key: "descricao", width: 100, description: "Definicao e criterio de uso." },
    { header: "unidade_analise", key: "unidade_analise", width: 24, description: "Cadastro, CNPJ, vinculo processual, julgamento ou metadado." },
    { header: "tabela_origem", key: "tabela_origem", width: 44, description: "Tabela fisica de origem." },
    { header: "coluna_origem", key: "coluna_origem", width: 34, description: "Coluna fisica de origem." },
    { header: "relacionamento", key: "relacionamento", width: 34, description: "Caminho percorrido ate o dado." },
    { header: "transformacao", key: "transformacao", width: 44, description: "O que foi feito com o valor bruto." },
    { header: "regra", key: "regra", width: 40, description: "Regra de negocio ou de montagem aplicada." },
    { header: "versao", key: "versao", width: 30, description: "Versao da regra ou do dicionario." },
    { header: "significado_ausencia", key: "significado_ausencia", width: 56, description: "O que significa a celula vazia ou o codigo de ausencia nesta coluna." },
    { header: "confianca", key: "confianca", width: 34, description: "ALTA, MEDIA, BAIXA ou empirica pendente." },
    { header: "homologacao", key: "homologacao", width: 18, description: "Se a semantica foi homologada institucionalmente." },
    { header: "restricao", key: "restricao", width: 46, description: "Restricao de uso: o que NAO se pode concluir com esta coluna." },
    { header: "observacao", key: "observacao", width: 80, description: "Ressalva adicional." }
  ]
};
