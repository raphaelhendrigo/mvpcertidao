/**
 * Tipos da frente de saneamento da base historica do eTCM.
 *
 * REGRA ABSOLUTA: a base `etcm` e somente leitura. Tudo que estes tipos
 * descrevem vive no SQLite local (`saneamento_*`) ou em arquivos de
 * `data/saneamento/`. Nenhum campo armazena CNPJ completo, CPF ou razao
 * social completa — apenas hash, mascara e preview truncado.
 */

export const SANEAMENTO_CLASSES = [
  "CNPJ_VALIDO_UNICO",
  "CNPJ_VALIDO_DUPLICADO",
  "CNPJ_INVALIDO",
  "CNPJ_AUSENTE",
  "CADASTRO_SEM_CNPJ",
  "POSSIVEL_PJ_CADASTRADA_COMO_PF",
  "MULTIPLOS_COD_PESSOA_MESMO_CNPJ",
  "MULTIPLOS_NOMES_MESMO_CNPJ",
  "POSSIVEL_DUPLICIDADE_POR_NOME",
  "HOMONIMO_POTENCIAL",
  "VINCULO_PROCESSUAL_VALIDO",
  "VINCULO_PROCESSUAL_SEM_PAPEL_CLARO",
  "PROCESSO_SEM_JULGAMENTO_LOCALIZADO",
  "JULGAMENTO_SEM_CLASSIFICACAO",
  "JULGAMENTO_AMBIGUO",
  "JULGAMENTO_ALERTA_FORTE_COM_TRANSITO",
  "JULGAMENTO_ALERTA_FORTE_SEM_TRANSITO",
  "TRANSITO_AUSENTE",
  "TRANSITO_FORA_JANELA_8_ANOS",
  "IRREGULAR_TRANSITO_8_ANOS",
  "SEM_IRREGULAR_TRANSITO_8_ANOS",
  "REVISAO_MANUAL_OBRIGATORIA",
  "CANDIDATO_AUTOMACAO_CERTIDAO_1",
  "CANDIDATO_AUTOMACAO_CERTIDAO_2"
] as const;

export type SaneamentoClasse = (typeof SANEAMENTO_CLASSES)[number];

export type SaneamentoRunStatus = "executando" | "concluido" | "erro" | "cancelado";
export type SaneamentoRunMode = "mock" | "dry_run" | "real";

export type SaneamentoRun = {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  status: SaneamentoRunStatus;
  mode: SaneamentoRunMode;
  sourceDatabase: string;
  ruleVersion: string;
  totalRecords: number;
  totalErrors: number;
  notes: string | null;
};

export type SaneamentoMetrica = {
  runId: string;
  metricKey: string;
  metricValue: number;
  metricGroup: "qualidade_cnpj" | "vinculos" | "julgamentos" | "certidao" | "execucao";
  description: string;
};

/** Qualidade estrutural do CNPJ de um cadastro individual. */
export type QualidadeCnpj =
  | "CNPJ_VALIDO"
  | "CNPJ_INVALIDO"
  | "CNPJ_AUSENTE";

export type QualidadeCadastroPessoa = "alta" | "media" | "baixa";

/** Alias = um cod_pessoa consolidado numa entidade canonica. */
export type PessoaJuridicaAlias = {
  codPessoa: number;
  nomeHash: string;
  nomePreview: string;
  origemMatch: "cnpj" | "nome" | "cnpj+nome" | "mock";
  temCnpj: boolean;
  possivelPfMigrada: boolean;
  qualidade: QualidadeCadastroPessoa;
};

export type PessoaJuridicaPossivelDuplicidade = {
  cnpjHash: string;
  totalCodPessoa: number;
  totalNomesDistintos: number;
  classes: SaneamentoClasse[];
};

export type PessoaJuridicaSemCnpj = {
  codPessoa: number;
  nomeHash: string;
  nomePreview: string;
  totalProcessos: number;
  nomeCasaComPjValidada: boolean;
};

export type PessoaJuridicaPossivelmentePfMigrada = {
  codPessoa: number;
  nomeHash: string;
  nomePreview: string;
  cpfNulo: boolean;
  nomeSugerePj: boolean;
  totalProcessos: number;
};

export type VinculoProcessualSaneado = {
  codProcesso: string;
  anoProcesso: number | null;
  papelClaro: boolean;
  totalJulgamentos: number;
};

export type JulgamentoSaneado = {
  codProcesso: string;
  julgamentoNorm: string | null;
  categoriaDicionario: "alerta_forte" | "ambiguo" | "favoravel" | "sem_classificacao";
  dataFimTransitoJulgado: string | null;
};

export type TransitoSaneado = {
  codProcesso: string;
  temTransito: boolean;
  dentroJanela8Anos: boolean;
};

export type IrregularidadeSaneada = {
  codProcesso: string;
  comTransito: boolean;
  dentroJanela8Anos: boolean;
};

export type MotivoRevisaoManual = {
  codigo: SaneamentoClasse;
  prioridade: "maxima" | "alta" | "media" | "baixa";
  descricao: string;
};

export type EvidenciaSaneamento = {
  tipo: SaneamentoClasse | string;
  severidade: "bloqueante" | "revisao" | "informativa";
  origemSchema: string | null;
  origemTabela: string | null;
  origemCampo: string | null;
  processoMasked: string | null;
  descricao: string;
  recomendacao: string;
  payload: Record<string, unknown>;
};

/** Resultado consolidado por entidade (1 linha de saneamento_pj_canonica). */
export type PessoaJuridicaCanonica = {
  cnpjHash: string;
  cnpjMasked: string;
  cnpjRaizHash: string | null;
  cnpjValido: boolean;
  totalCodPessoa: number;
  totalProcessos: number;
  totalJulgamentos: number;
  totalIrregular8Anos: number;
  classeQualidade: SaneamentoClasse;
  classeCertidao1: SaneamentoClasse | "CONSTA_PROCESSO";
  classeCertidao2: SaneamentoClasse;
  requerRevisaoManual: boolean;
  motivos: MotivoRevisaoManual[];
  aliases: PessoaJuridicaAlias[];
  evidencias: EvidenciaSaneamento[];
};

export type ResultadoCertidaoSaneado = {
  certidao1: PessoaJuridicaCanonica["classeCertidao1"];
  certidao2: PessoaJuridicaCanonica["classeCertidao2"];
  requerRevisaoManual: boolean;
  motivos: MotivoRevisaoManual[];
};

export type RegraSaneamentoVersionada = {
  version: string;
  descricao: string;
  dependencias: { julgamentoDicionario: string; certidaoPj: string };
};

/** Proposta de correcao cadastral para o NTI — NUNCA aplicada automaticamente. */
export type PlanoCorrecaoCadastral = {
  tipo:
    | "RECLASSIFICAR_PF_PARA_PJ"
    | "PREENCHER_CNPJ_FALTANTE"
    | "UNIFICAR_COD_PESSOA"
    | "PADRONIZAR_RAZAO_SOCIAL";
  cnpjHash: string | null;
  codPessoa: number | null;
  justificativa: string;
  evidencias: string[];
};

/** Entrada bruta (por entidade) vinda do repositorio — real ou mock. */
export type EntidadeBruta = {
  cnpjNormalizado: string | null;
  aliases: Array<{
    codPessoa: number;
    nome: string | null;
    temCnpj: boolean;
    cpfNulo: boolean;
    tipoPessoaFisica: boolean;
    papelIndefinido: boolean;
  }>;
  nomesDistintosNormalizados: string[];
  totalProcessos: number;
  processos: Array<{
    codProcesso: string;
    anoProcesso: number | null;
    papelClaro: boolean;
    julgamentos: Array<{
      julgamentoDescricaoNorm: string | null;
      dataFimTransitoJulgado: string | null;
    }>;
  }>;
  nomeCasaComPjValidada: boolean;
  homonimoPotencial: boolean;
};

export type SaneamentoRunOptions = {
  maxRows?: number;
  batchSize?: number;
  notas?: string;
  disparadoPor?: string;
};

export type SaneamentoRunResultado = {
  run: SaneamentoRun;
  metricas: SaneamentoMetrica[];
};
