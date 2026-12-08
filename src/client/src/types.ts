export type Role = "admin" | "analista" | "visualizador";

export type User = {
  id: number;
  username: string;
  role: Role;
  canViewFullCnpj: boolean;
  /** Acesso habilitado. Desabilitar NAO apaga decisao historica (ADR-022). */
  ativo: boolean;
  /** Ainda usa a senha inicial gerada pelo servidor (ADR-022). */
  deveTrocarSenha: boolean;
};

export type Classification = {
  classe: string;
  prioridade: string;
  fila: number | null;
  acaoRecomendada: string;
  motivos: string[];
  flags: Record<string, boolean>;
  ruleVersion: string;
};

export type RelatedProcess = {
  numeroProcesso: string;
  codProcesso: string;
  codProtocolo: number | null;
  codPessoa: number;
  tipoProcesso: string;
  codSituacao: number | null;
  perfilProcessual: string;
  qualificacao: string;
  julgamentos: string[];
  statusTransito: string[];
  origemBusca?: "CNPJ" | "NOME" | "CONSOLIDACAO";
  requerConferenciaHumana?: boolean;
  relator?: string | null;
  localizacaoAtual?: string | null;
  dataUltimaTramitacao?: string | null;
};

export type PedidoCertidaoAnterior = {
  codPessoa: number;
  codProtocolo: number;
  expediente: string | null;
  dataEntrada: string | null;
  tipoDocumento: string | null;
  resultado: "NAO DISPONIVEL NA REPLICA";
};

export type ReviewEvidence = {
  severidade: "bloqueante" | "revisao" | "informativa";
  codigo: string;
  processo?: string;
  codProtocolo?: number | null;
  motivo: string;
  julgamento?: string;
  transito?: string;
  acao: string;
};

export type AutomaticFlow = {
  status:
    | "AUTO_PRE_APROVADO"
    | "CANDIDATO_A_LIBERACAO_PRELIMINAR"
    | "SEM_VINCULO_PRELIMINAR_LOCALIZADO"
    | "REVISAO_OBRIGATORIA"
    | "ALERTA_FORTE_REVISAO_PRIORITARIA"
    | "DADOS_INSUFICIENTES";
  titulo: string;
  revisaoManualObrigatoria: boolean;
  podeSeguirAutomaticamente: boolean;
  confiancaAutomacao: number;
  acaoAutomatica: string;
  resumo: string;
  escopoDecisao: string;
  criteriosAutomaticos: string[];
  totalEvidencias: number;
  evidencias: ReviewEvidence[];
};

export type PjCertidaoModalidade = "NAO_HA_PROCESSO_AUTUADO";

export type PjCertidaoCriterioBusca = "CNPJ" | "NOME" | "CNPJ_NOME";

export type PjOrigemMatch =
  | "CNPJ"
  | "PESSOA_PRINCIPAL"
  | "PESSOA_SUBSTITUIDA"
  | "NOME_EXATO"
  | "NOME_NORMALIZADO"
  | "ABREVIACAO"
  | "TERMOS_E"
  | "TERMOS_OU"
  | "CONSOLIDACAO";

export type PjOperadorTermos = "E" | "OU";

export type PjOpcoesBusca = {
  modoExato?: boolean;
  operadorTermos?: PjOperadorTermos;
  /** Quando ausente, o backend deriva os termos do nome pesquisado. */
  termos?: string[];
  exceto?: string[];
};

export type PjMatchEvidencia = {
  codigo:
    | "MATCH_CNPJ"
    | "MATCH_PESSOA_PRINCIPAL"
    | "MATCH_PESSOA_SUBSTITUIDA"
    | "MATCH_NOME_EXATO"
    | "MATCH_NOME_NORMALIZADO"
    | "MATCH_ABREVIACAO"
    | "MATCH_TERMOS_E"
    | "MATCH_TERMOS_OU"
    | "MATCH_CONSOLIDACAO";
  origem: PjOrigemMatch;
  confianca: "alta" | "media" | "baixa";
  codPessoaOrigem: number | null;
  nomeMatchPreview: string | null;
  motivo: string;
  requerRevisaoManual: boolean;
  statusConsolidacao: string | null;
};

export type PjBuscaTruncamentos = {
  cadastros: boolean;
  cadastrosConsolidados: boolean;
  consolidacao: boolean;
  processos: boolean;
  julgamentos: boolean;
};

export type PjOpcoesBuscaAplicadas = {
  modoExato: boolean;
  operadorTermos: PjOperadorTermos;
  termos: string[];
  exceto: string[];
  termosAutomaticos: boolean;
};

export type PjProcessoMatch = {
  processo: string;
  sigiloso: boolean;
  origemMatch: PjOrigemMatch;
  /** Todas as camadas que alcançaram o processo; podem se sobrepor. */
  fontesMatch: PjOrigemMatch[];
  confiancaMatch: "alta" | "media" | "baixa";
  codPessoaOrigem: number | null;
  nomeMatchPreview: string | null;
  motivoMatch: string;
  requerRevisaoManual: boolean;
  evidencias: PjMatchEvidencia[];
};

export type PjBuscaAmpliada = {
  versaoRegraBusca: string;
  versaoDicionarioAbreviacoes: string;
  origemBusca: "mock" | "real-readonly";
  totalProcessosEncontrados: number;
  totalProcessosUnicos: number;
  totalProcessosBuscaSimples: number;
  fontesMatch: {
    porCnpj: number;
    porPessoaPrincipal: number;
    porPessoaSubstituida: number;
    porConsolidacao: number;
    porNomeExato: number;
    porNomeNormalizado: number;
    porAbreviacao: number;
    porTermosE: number;
    porTermosOu: number;
  };
  usouConsolidacaoPessoas: boolean;
  usouPessoaPrincipal: boolean;
  usouPessoasSubstituidas: boolean;
  consolidacaoDisponivel: boolean;
  usouNormalizacaoNome: boolean;
  usouAbreviacoes: boolean;
  usouBuscaTermos: boolean;
  usouBuscaExata: boolean;
  chavesBuscaDivergentes?: boolean;
  coberturaCompleta?: boolean;
  requerRevisaoManual: boolean;
  variantesNomeGeradas: string[];
  opcoesBuscaAplicadas?: PjOpcoesBuscaAplicadas;
  truncamentos?: PjBuscaTruncamentos;
  /** Aliases opcionais mantidos durante a transição do contrato. */
  termosUsados?: string[];
  termosExceto?: string[];
  operadorTermos?: PjOperadorTermos | null;
  avisos: string[];
  processos: PjProcessoMatch[];
  processosTruncados: boolean;
  cadastrosTruncados?: boolean;
  linksTruncados?: boolean;
  julgamentosTruncados?: boolean;
};

export type PjCertidaoResponse = {
  success: boolean;
  codigoConsulta: string;
  dataHora: string;
  validadeDias: number;
  validaAte: string | null;
  urlVerificacaoAutenticidade: string | null;
  ambiente: "mock" | "real";
  modalidade: PjCertidaoModalidade;
  criterioBusca: PjCertidaoCriterioBusca | null;
  cnpjMascarado: string | null;
  nomeBuscado: string | null;
  classe:
    | "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA"
    | "PJ_CONSTA_PROCESSO_INTERESSADA"
    | "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS"
    | "PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS"
    | "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES"
    | "PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO"
    | "PJ_CADASTRO_NAO_LOCALIZADO"
    | "PJ_CNPJ_INVALIDO"
    | "PJ_PARAMETRO_BUSCA_INVALIDO";
  tituloResultado: string;
  mensagemUsuario: string;
  /** Tríade decisória (§2.3/§2.8): EMITIR / NAO_EMITIR / ABSTER. */
  decisaoAutomatica: "EMITIR" | "NAO_EMITIR" | "ABSTER";
  /** Escopo declarado da pesquisa (§2.8/§2.9); null em consulta inválida. */
  escopoPesquisa: {
    finalidade: string;
    identificadorConsultado: string | null;
    criterioBusca: PjCertidaoCriterioBusca | null;
    dataHoraConsulta: string;
    universoPesquisado: string[];
    referenciaTemporal: string;
    fontesNaoCobertas: string[];
    meioAutenticacao: string;
  } | null;
  /** Modelo do texto/PDF: sem ocorrência -> NADA_CONSTA; com processos -> SEM_IRREGULAR. */
  modeloCertidao: "NADA_CONSTA" | "SEM_IRREGULAR_TRANSITO_8_ANOS" | null;
  /** Razão social impressa na certidão (oficial da RFB quando validada; senão a informada). */
  razaoSocialCertidao: string | null;
  textoCertidaoPreliminar: string | null;
  podeGerarPrevia: boolean;
  requerValidacaoManual: boolean;
  /** Validação nos dados públicos da Receita Federal (informativa; null quando desligada/demo/sem CNPJ). */
  validacaoReceita: {
    status: "VALIDADO" | "NAO_ENCONTRADO" | "INDISPONIVEL";
    fonte: string;
    consultadoEm: string;
    razaoSocialReceita: string | null;
    situacaoCadastral: string | null;
    dataSituacaoCadastral: string | null;
    naturezaJuridica: string | null;
    dataInicioAtividade: string | null;
    divergenciaRazaoSocial: boolean | null;
    exigeRevisaoManual: boolean;
    avisos: string[];
    ruleVersion: string;
  } | null;
  evidenciasAgregadas: {
    totalCodPessoa: number;
    totalCadastrosSemCnpj: number;
    totalProcessos: number;
    totalJulgamentos: number;
    totalProcessosComTransitoDesdeCorte: number;
    totalIrregularesComTransitoDesdeCorte: number;
    totalJulgamentosTransitoForaDoCorte: number;
    totalCadastrosCnpjInvalido: number;
    totalProcessosExcluidosCompetenciaAdministrativa: number;
    totalProcessosExcluidosAposentadoriaPensao: number;
    totalProcessosSigilososConsiderados: number;
    totalProcessosDataHistoricaInconsistente: number;
  };
  avisos: string[];
  versaoRegra: string;
  origemConsulta: "saneamento" | "direta" | "mock";
  saneamentoRunId: string | null;
  saneamentoVersao: string | null;
  buscaAmpliada: PjBuscaAmpliada | null;
  regraTemporal: {
    tipo: "JANELA_MOVEL_8_ANOS_COM_CORTE_MIGRACAO";
    janelaAnos: number;
    inicioJanela: string;
    inicioJanelaExibicao: string;
    corteMigracao: string;
    corteMigracaoExibicao: string;
    janelaCobertaPelaBaseMigrada: boolean;
    campoTemporalAvaliado: string;
    comparacao: string;
    origem: string;
    ruleVersion: string;
  } | null;
};

export type FinanceiroFonte = {
  fonte: string;
  papel: "pendencia" | "informativa";
  status: string;
  observacao: string;
  totalRegistros: number;
  registros: Array<{
    referencia: string | null;
    situacao: string | null;
    valor: number | null;
    dataReferencia: string | null;
  }>;
};

export type FinanceiroConsulta = {
  version: string;
  habilitado: boolean;
  consultadoEm: string;
  statusGeral: "sem_pendencia_localizada" | "possivel_pendencia" | "fontes_indisponiveis" | "desativado";
  totalPossiveisPendencias: number;
  fontes: FinanceiroFonte[];
};

export type DataQualityIssue = {
  code: string;
  severidade: "critica" | "alta" | "media" | "baixa";
  descricao: string;
  recomendacao: string;
};

export type DataQuality = {
  nivel: "alta" | "media" | "baixa" | "critica";
  score: number;
  version: string;
  issues: DataQualityIssue[];
  resumo: string;
};

export type ResultadoPreliminar = {
  classificacao:
    | "NADA_ENCONTRADO"
    | "SEM_EVIDENCIA_RELEVANTE"
    | "POSSIVEL_PENDENCIA"
    | "POSSIVEL_IMPEDIMENTO"
    | "DADOS_INCONSISTENTES"
    | "NECESSITA_VALIDACAO_HUMANA";
  nivelRisco: "informativo" | "baixo" | "medio" | "alto" | "critico";
  justificativa: string;
  evidenciasUtilizadas: string[];
  limitacoes: string[];
  recomendacaoOperacional: string;
  versaoRegra: string;
  classificacaoInterna: string;
  statusOperacional: AutomaticFlow["status"];
};

export type EvidenciaPadronizada = {
  id: string;
  tipo: "cadastro" | "processual" | "financeira" | "qualidade_dados" | "sistema";
  origem: "sqlserver" | "demo" | "mvp";
  schema: string | null;
  tabela: string | null;
  campo: string | null;
  valorMascarado: string | null;
  descricao: string;
  data: string | null;
  peso: number;
  qualidade: "alta" | "media" | "baixa" | "critica";
  observacoes: string[];
};

export type CnpjResult = {
  cnpj: string;
  cnpjMasked: string;
  cnpjHash: string;
  source: "sqlserver" | "demo";
  demoMode: boolean;
  elapsedMs: number;
  summary: Record<string, unknown>;
  classification: Classification;
  resultadoPreliminar: ResultadoPreliminar;
  dataQuality: DataQuality;
  financeiro?: FinanceiroConsulta;
  fluxoAutomatico: AutomaticFlow;
  evidenciasPadronizadas: EvidenciaPadronizada[];
  relatorioInternoMarkdown: string;
  processosRelacionados: {
    limit: number;
    totalReturned: number;
    truncated: boolean;
    items: RelatedProcess[];
  };
  validacaoReceita?: {
    status: "VALIDADO" | "NAO_ENCONTRADO" | "INDISPONIVEL";
    fonte: string;
    consultadoEm: string;
    razaoSocialReceita: string | null;
    situacaoCadastral: string | null;
    dataSituacaoCadastral: string | null;
    naturezaJuridica: string | null;
    dataInicioAtividade: string | null;
    divergenciaRazaoSocial: boolean | null;
    exigeRevisaoManual: boolean;
    avisos: string[];
    ruleVersion: string;
  } | null;
  pedidosCertidaoAnteriores?: PedidoCertidaoAnterior[];
  pedidosCertidaoAnterioresTruncados?: boolean;
  aggregates: Record<string, Array<{ chave: string; total: number }>>;
};
