import crypto from "node:crypto";
import { env, shouldUseDemoMode } from "../../config/env";
import { logger } from "../../utils/logger";
import { cnpjFormato, cnpjRaiz, isValidCnpj, maskCnpj, normalizeCnpj } from "../cnpj";
import { pseudonimizarCnpj } from "../pseudonimizacaoApp";
import {
  decidirEntidadeNaoLocalizada,
  resolveNoEntityMatchPolicy,
  type NoEntityMatchPolicy
} from "./noEntityMatchPolicy";
import { getCnpjCadastro, MAX_NOMES_BUSCA_AUTOMATICA, normalizeNomeBusca } from "../repositories/cnpjRepository";
import type { CnpjCadastro, CnpjJudgment } from "../repositories/cnpjRepository";
import { alertaForteTermos, ambiguoTermos, matchesAnyTermo } from "../rules/julgamentoDicionario";
import {
  avaliarJanelaMovel,
  CORTE_MIGRACAO_DATE_BR,
  dentroDaJanelaMovel,
  inicioJanelaMovelBr,
  janelaCobertaPelaBaseMigrada,
  montarRegraTemporal,
  type RegraTemporalAplicada
} from "../rules/temporalCutoff";
import { executarBuscaAmpliadaPj } from "./pjBuscaAmpliadaService";
import type { PjBuscaAmpliada } from "./pjBuscaAmpliadaService";
import { validarCnpjNaReceita } from "./cnpjReceitaService";
import type { ReceitaValidacao } from "./cnpjReceitaService";
import { consultarCamadaSaneada } from "../saneamento/saneamentoService";
import type { CanonicaLookup } from "../saneamento/saneamentoRepository";
import type { PessoaJuridicaSearchOptions } from "../saneamento/pessoaJuridicaSearchTerms";
import { CERTIDAO_NAO_CONSTA_SCOPE_VERSION } from "../rules/certidaoNaoConstaScope";
import {
  calcularValidaAte,
  CERTIDAO_VALIDADE_DIAS,
  criarTokenAutenticidade
} from "./certidaoAuthenticity";

/**
 * Certidao preliminar de Pessoa Juridica — regras validadas com Ramon
 * (Coordenadoria Processual, 2026-07):
 *
 * MODALIDADE 1 (70-80% dos pedidos de OS/PJ):
 *   "nao ha processo autuado tendo como interessada a requerente"
 * MODALIDADE 2 (foco real para OSs):
 *   "nao constam contas julgadas irregulares em processos transitados em
 *    julgado nos ultimos oito anos"
 *
 * REGRA ABSOLUTA: este servico NUNCA emite certidao oficial. Toda saida e
 * "previa para validacao"; casos com vinculo, irregularidade, ambiguidade ou
 * dado insuficiente vao para revisao manual.
 *
 * REGRA VALIDADA (autor/CP, 2026-07-02): na modalidade 1, cadastro nao
 * localizado TAMBEM gera a previa — sem cadastro nao ha vinculo processual
 * possivel, logo "nao ha processo autuado" e afirmavel. A ausencia de
 * cadastro segue registrada como aviso. Na modalidade 2 (janela de 8 anos)
 * o nao localizado continua indo para revisao manual.
 *
 * REGRA NOVA (Marcelo/UTPA, expediente 006520/2026, 2026-07-06): cadastros
 * antigos ("nao validados") podem nao ter CNPJ preenchido, entao a busca
 * somente por CNPJ perde processos (caso Fundacao Dorina Nowill: 6 por CNPJ
 * vs 14+ por nome). A consulta passa a aceitar CNPJ, nome/razao social ou
 * ambos (uniao). Nome NAO e chave confiavel (homonimos, variacoes de grafia),
 * por isso toda busca que usa nome carrega aviso explicito de conferencia.
 *
 * REGRA NOVA (2026-07-10, caso 36 x 37 da Fundacao Dorina Nowill): a busca
 * passou a ser AMPLIADA em camadas (CNPJ -> consolidacao de pessoas -> nome
 * normalizado -> abreviacoes controladas como "PARA" <-> "P/") com
 * explicabilidade por processo (pjBuscaAmpliadaService). A resposta carrega
 * `buscaAmpliada` com totais por origem de match, avisos e nivel de
 * confianca; matches por abreviacao sempre exigem conferencia manual.
 */

/*
 * REGRA CORRIGIDA (2026-07-14, definicao do autor com o DBA): o criterio
 * temporal da modalidade 2 volta a ser a JANELA MOVEL de "ultimos 8 anos"
 * (inicio = data da consulta - 8 anos; a duracao/ancoragem segue em discussao
 * institucional). A data FIXA e outra coisa: CORTE DE MIGRACAO dos sistemas
 * legados em 19/08/2016 (inclusive) — limite de COMPLETUDE da base replicada,
 * com fonte unica em domain/rules/temporalCutoff.ts (env
 * CERTIDAO_CNPJ_CUTOFF_DATE). Se o inicio da janela cair antes do corte de
 * migracao, a negativa nao pode ser afirmada automaticamente (parte da janela
 * nao e coberta) -> revisao manual. Julgamentos anteriores ao inicio da
 * janela permanecem rastreaveis (FORA_DA_JANELA/ANTES_DA_MIGRACAO), nunca
 * tratados como inexistentes.
 */

/*
 * REGRA NOVA (2026-07-14, pedido do autor com base nos expedientes reais
 * 006797/2026 e 006520/2026): o MODELO do texto da certidao passa a seguir a
 * OCORRENCIA, replicando o padrao institucional:
 * - nenhum vinculo processual localizado -> modelo "NADA_CONSTA" ("nao ha
 *   processo autuado neste Tribunal, tendo como interessada a requerente" —
 *   CERT-195/2026 do 006797/2026);
 * - vinculos localizados sem decisao definitiva irregular na janela ->
 *   modelo "SEM_IRREGULAR_TRANSITO_8_ANOS" ("nao ha processo de controle
 *   externo ... decisao definitiva com resultado irregular ... nos ultimos
 *   oito anos" — CERT-199/2026 do 006520/2026);
 * - irregular/ambiguo/cobertura incompleta -> sem previa (revisao manual).
 *
 * REGRA NOVA (2026-07-14, pedido do autor): validacao do CNPJ nos dados
 * publicos da Receita Federal (cnpjReceitaService, flag
 * ENABLE_CNPJ_RECEITA_VALIDATION). Fonte informativa: acrescenta avisos e
 * pode marcar revisao manual (nao encontrado/situacao nao ativa), mas nunca
 * suprime a previa sozinha.
 *
 * REGRA NOVA (2026-07-14, pedido do autor — parte 3): quando a validacao RFB
 * retorna a razao social oficial, ELA e a impressa na certidao
 * (razaoSocialCertidao), no lugar da digitada pelo requerente; a digitada
 * permanece como fallback (demo/flag desligada/indisponibilidade). O PDF
 * gerado pelo cliente traz os dados da validacao RFB e um DISCLAIMER de MVP
 * ao final do documento.
 *
 * DECISAO REGISTRADA (2026-07-15, autor — encerra o conflito P0 de
 * docs/REGRAS_NEGOCIO.md §2): criterio temporal = janela MOVEL de 8 anos;
 * corte de MIGRACAO fixo = 2018-08-19. Enquanto o inicio da janela preceder
 * o corte (ate 2026-08-19 existe um TRECHO DESCOBERTO de ate ~35 dias):
 * evidencia positiva no trecho CONTA (bloqueia); a negativa e emitida como
 * previa, porem com REVISAO MANUAL OBRIGATORIA do trecho descoberto — em vez
 * do bloqueio total anterior, que tornaria a modalidade 2 inoperante.
 */

export const PJ_CERTIDAO_RULE_VERSION = "2026.12.08-pj-busca-nome-1";
export const NOME_BUSCA_MIN_CARACTERES = 5;

export const AVISO_MVP = "Prévia gerada para validação. Este MVP não emite certidão oficial.";
export const AVISO_BUSCA_NOME =
  "A busca por nome/razão social é sensível a variações de grafia (abreviações, acentos) e pode alcançar homônimos; confira os resultados manualmente.";

export type PjCertidaoModalidade = "NAO_HA_PROCESSO_AUTUADO" | "IRREGULAR_TRANSITO_8_ANOS";

/**
 * Modelo do texto/PDF da previa, decidido pela OCORRENCIA (padrao dos
 * expedientes 006797/2026 e 006520/2026), independente da modalidade pedida.
 */
export type PjCertidaoModelo = "NADA_CONSTA" | "SEM_IRREGULAR_TRANSITO_8_ANOS";

export type PjCertidaoCriterioBusca = "CNPJ" | "NOME" | "CNPJ_NOME";

/**
 * TRIADE DECISORIA da Fundamentacao Teorica (secoes 2.3, p.8-9, e 2.8, p.17):
 * "a automacao confiavel deve ser capaz de EMITIR, NEGAR ou ABSTER-SE conforme
 * a qualidade da evidencia" — emissao automatica quando todos os criterios
 * sao satisfeitos; NAO emissao quando ha ocorrencia inequivoca; ABSTENCAO com
 * encaminhamento humano quando a qualidade ou a identidade nao pode ser
 * estabelecida. Deriva das flags ja existentes (podeGerarPrevia,
 * requerValidacaoManual e classe), tornando a decisao explicita e auditavel.
 */
export type PjCertidaoDecisao = "EMITIR" | "NAO_EMITIR" | "ABSTER";

/**
 * ESCOPO DECLARADO da consulta (Fundamentacao Teorica, secao 2.8, p.16-17): a
 * certidao "nada consta" nao pode significar inexistencia absoluta; o proprio
 * documento precisa declarar finalidade, identificador consultado, data e
 * hora, universo pesquisado, referencia temporal e meios de autenticacao. A
 * secao 2.9 (e a pendencia 8 do projeto) exige tambem declarar as fontes NAO
 * cobertas — toda pesquisa e parcial.
 */
export type PjCertidaoEscopo = {
  finalidade: string;
  identificadorConsultado: string | null;
  criterioBusca: PjCertidaoCriterioBusca | null;
  dataHoraConsulta: string;
  universoPesquisado: string[];
  referenciaTemporal: string;
  fontesNaoCobertas: string[];
  meioAutenticacao: string;
};

export type PjCertidaoClasse =
  | "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA"
  | "PJ_CONSTA_PROCESSO_INTERESSADA"
  | "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS"
  | "PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS"
  | "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES"
  // Fase 3: entidade NAO LOCALIZADA. Distinta de
  // PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA, que significa "entidade localizada
  // E sem processos". Uma e "nao sei", a outra e "sei que nao".
  | "PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO"
  | "PJ_CADASTRO_NAO_LOCALIZADO"
  | "PJ_CNPJ_INVALIDO"
  | "PJ_PARAMETRO_BUSCA_INVALIDO";

export type PjCertidaoEvidenciasAgregadas = {
  totalCodPessoa: number;
  totalCadastrosSemCnpj: number;
  totalProcessos: number;
  totalJulgamentos: number;
  /** Processos com transito em julgado DENTRO da janela movel de 8 anos. */
  totalProcessosComTransitoDesdeCorte: number;
  /** Processos com registro irregular transitado DENTRO da janela movel. */
  totalIrregularesComTransitoDesdeCorte: number;
  /**
   * Julgamentos com transito ANTERIOR ao inicio da janela (inclui os
   * anteriores ao corte de migracao de 19/08/2016): rastreaveis e exibidos
   * como FORA_DA_JANELA — nunca confundidos com inexistencia.
   */
  totalJulgamentosTransitoForaDoCorte: number;
  totalCadastrosCnpjInvalido: number;
  totalProcessosExcluidosCompetenciaAdministrativa: number;
  totalProcessosExcluidosAposentadoriaPensao: number;
  totalProcessosSigilososConsiderados: number;
  totalProcessosDataHistoricaInconsistente: number;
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
  classe: PjCertidaoClasse;
  tituloResultado: string;
  mensagemUsuario: string;
  /**
   * Decisao automatica explicita (triade da Fundamentacao Teorica, secoes 2.3
   * e 2.8): EMITIR (criterios satisfeitos), NAO_EMITIR (ocorrencia
   * inequivoca) ou ABSTER (qualidade/identidade nao estabelecida -> humano).
   */
  decisaoAutomatica: PjCertidaoDecisao;
  /**
   * Escopo declarado da pesquisa (secao 2.8): finalidade, identificador,
   * data/hora, universo pesquisado, referencia temporal, fontes NAO cobertas
   * e meio de autenticacao — para que a resposta nunca sugira inexistencia
   * absoluta. Null apenas em consultas com parametro/CNPJ invalido.
   */
  escopoPesquisa: PjCertidaoEscopo | null;
  /**
   * Modelo aplicado ao texto/PDF da previa (padrao institucional): sem
   * ocorrencia -> NADA_CONSTA; com processos sem irregular definitivo na
   * janela -> SEM_IRREGULAR_TRANSITO_8_ANOS. Null quando nao ha previa.
   */
  modeloCertidao: PjCertidaoModelo | null;
  /**
   * Razao social impressa na certidao: a OFICIAL dos dados publicos da RFB
   * quando a validacao retornou; caso contrario, a informada pelo requerente.
   * Null quando nenhuma das duas existe.
   */
  razaoSocialCertidao: string | null;
  textoCertidaoPreliminar: string | null;
  podeGerarPrevia: boolean;
  requerValidacaoManual: boolean;
  /**
   * Validacao do CNPJ nos dados publicos da Receita Federal (fonte
   * informativa; flag ENABLE_CNPJ_RECEITA_VALIDATION). Null quando
   * desabilitada, em modo demo ou em busca sem CNPJ.
   */
  validacaoReceita: ReceitaValidacao | null;
  evidenciasAgregadas: PjCertidaoEvidenciasAgregadas;
  /** Presente quando a identidade da PJ nao foi estabelecida (Fase 3). */
  politicaEntidadeNaoLocalizada?: {
    policy: NoEntityMatchPolicy;
    versao: string;
    decisao: "ABSTER" | "EMITIR";
    modeloCertidao: null | "NADA_CONSTA";
  };
  avisos: string[];
  versaoRegra: string;
  /** Origem efetiva da resposta quando ENABLE_SANEAMENTO_LAYER esta ativa. */
  origemConsulta: "saneamento" | "direta" | "mock";
  saneamentoRunId: string | null;
  saneamentoVersao: string | null;
  /**
   * Explicabilidade da busca ampliada (totais por origem de match, uso de
   * consolidacao/normalizacao/abreviacoes, processos com motivo e confianca).
   * Null quando a consulta e invalida ou respondida pela camada saneada.
   */
  buscaAmpliada: PjBuscaAmpliada | null;
  /**
   * Auditoria da regra temporal aplicada (janela movel de 8 anos + corte de
   * migracao 19/08/2016): inicio da janela, corte de migracao, campo temporal
   * avaliado, comparacao e versao — permite reconstruir a analise. Null
   * apenas em consultas invalidas.
   */
  regraTemporal: RegraTemporalAplicada | null;
};

export type PjCertidaoClassifyInput = {
  modalidade: PjCertidaoModalidade;
  criterio: PjCertidaoCriterioBusca;
  cadastroEncontrado: boolean;
  totalCodPessoa: number;
  totalCadastrosSemCnpj?: number;
  totalCadastrosCnpjInvalido?: number;
  totalProcessos: number;
  totalProcessosExcluidosCompetenciaAdministrativa?: number;
  totalProcessosExcluidosAposentadoriaPensao?: number;
  totalProcessosSigilososConsiderados?: number;
  totalProcessosDataHistoricaInconsistente?: number;
  julgamentos: Array<Pick<CnpjJudgment, "codProcesso" | "julgamentoDescricao" | "dataFimTransitoJulgado">>;
  totalProcessosSemJulgamento?: number;
  dadosTruncados?: boolean;
  coberturaBuscaIncompleta?: boolean;
  agora?: Date;
};

export type PjCertidaoClassifyResult = {
  classe: PjCertidaoClasse;
  podeGerarPrevia: boolean;
  requerValidacaoManual: boolean;
  motivos: string[];
  evidenciasAgregadas: PjCertidaoEvidenciasAgregadas;
  /** Presente quando a identidade da PJ nao foi estabelecida (Fase 3). */
  politicaEntidadeNaoLocalizada?: {
    policy: NoEntityMatchPolicy;
    versao: string;
    decisao: "ABSTER" | "EMITIR";
    modeloCertidao: null | "NADA_CONSTA";
  };
};

function formatCnpj(cnpj: string): string {
  return `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12, 14)}`;
}

/**
 * Regra pura de classificacao (testavel sem banco). Versao PJ_CERTIDAO_RULE_VERSION.
 *
 * Criterio temporal da modalidade 2: JANELA MOVEL de 8 anos calculada a
 * partir de `agora` (inicio = agora - 8 anos), com o corte de migracao
 * 19/08/2016 como limite de completude — se o inicio da janela preceder o
 * corte, a negativa vai para revisao manual (parte da janela nao e coberta
 * pela base migrada). Transito com data futura e inconsistencia de dado e
 * tambem cai em revisao manual.
 */
export function classifyPessoaJuridicaCertidao(input: PjCertidaoClassifyInput): PjCertidaoClassifyResult {
  const agora = input.agora ?? new Date();
  const inicioJanelaBr = inicioJanelaMovelBr(agora);
  const motivos: string[] = [];

  const julgamentosValidos = input.julgamentos.filter(
    (item) => item.julgamentoDescricao || item.dataFimTransitoJulgado
  );
  const processosComTransitoDesdeCorte = new Set(
    julgamentosValidos
      .filter((item) => dentroDaJanelaMovel(item.dataFimTransitoJulgado, agora))
      .map((item) => item.codProcesso)
  );
  const irregularesComTransitoDesdeCorte = new Set(
    julgamentosValidos
      .filter(
        (item) =>
          matchesAnyTermo(item.julgamentoDescricao, alertaForteTermos) &&
          dentroDaJanelaMovel(item.dataFimTransitoJulgado, agora)
      )
      .map((item) => item.codProcesso)
  );
  const julgamentosTransitoForaDoCorte = julgamentosValidos.filter((item) => {
    const avaliacao = avaliarJanelaMovel(item.dataFimTransitoJulgado, agora);
    return avaliacao === "FORA_DA_JANELA" || avaliacao === "ANTES_DA_MIGRACAO";
  });

  const evidenciasAgregadas: PjCertidaoEvidenciasAgregadas = {
    totalCodPessoa: input.totalCodPessoa,
    totalCadastrosSemCnpj: input.totalCadastrosSemCnpj ?? 0,
    totalProcessos: input.totalProcessos,
    totalJulgamentos: julgamentosValidos.length,
    totalProcessosComTransitoDesdeCorte: processosComTransitoDesdeCorte.size,
    totalIrregularesComTransitoDesdeCorte: irregularesComTransitoDesdeCorte.size,
    totalJulgamentosTransitoForaDoCorte: julgamentosTransitoForaDoCorte.length,
    totalCadastrosCnpjInvalido: input.totalCadastrosCnpjInvalido ?? 0,
    totalProcessosExcluidosCompetenciaAdministrativa:
      input.totalProcessosExcluidosCompetenciaAdministrativa ?? 0,
    totalProcessosExcluidosAposentadoriaPensao: input.totalProcessosExcluidosAposentadoriaPensao ?? 0,
    totalProcessosSigilososConsiderados: input.totalProcessosSigilososConsiderados ?? 0,
    totalProcessosDataHistoricaInconsistente: input.totalProcessosDataHistoricaInconsistente ?? 0
  };

  const revisao = (classe: PjCertidaoClasse, motivo: string): PjCertidaoClassifyResult => {
    motivos.push(motivo);
    return { classe, podeGerarPrevia: false, requerValidacaoManual: true, motivos, evidenciasAgregadas };
  };

  const chaveDescricao =
    input.criterio === "CNPJ"
      ? "CNPJ nao localizado no cadastro de pessoa juridica"
      : input.criterio === "NOME"
        ? "Nome/razao social nao localizado no cadastro de pessoas"
        : "CNPJ e nome/razao social nao localizados no cadastro de pessoas";

  if (!input.cadastroEncontrado) {
    // ATENCAO — MUDANCA DE REGRA (Fase 3, 2026-07-26).
    //
    // HISTORICO: de 2026-07-02 (modalidade 1) e 2026-07-14 (extensao a
    // modalidade 2, padrao do expediente 006797/2026), este caminho produzia
    // PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA e EMITIA a previa.
    //
    // POR QUE MUDOU: "nao localizei o cadastro" nao prova "nao ha processo".
    // Prova apenas que a BUSCA nao estabeleceu a identidade. Numa base com
    // cadastro de PJ sem CNPJ, duplicidade de cod_pessoa, aliases,
    // consolidacao incompleta e vinculos migrados incorretamente, o mesmo
    // "nao encontrado" ocorre para entidades que EXISTEM e tem processos.
    // Confundir falha de identificacao com ausencia de fato produz falso
    // negativo — exatamente o erro que uma certidao negativa nao pode cometer.
    //
    // O comportamento anterior NAO foi apagado: segue disponivel em
    // NO_ENTITY_MATCH_POLICY=COMPAT_NADA_CONSTA, nunca por padrao e sempre
    // marcado como regra de compatibilidade. Ver noEntityMatchPolicy.ts.
    const decisao = decidirEntidadeNaoLocalizada({
      policy: resolveNoEntityMatchPolicy(env.NO_ENTITY_MATCH_POLICY),
      criterio: input.criterio,
      justificativaInstitucional: env.NO_ENTITY_MATCH_JUSTIFICATIVA
    });

    motivos.push(...decisao.motivos);
    if (decisao.encaminhamento) motivos.push(decisao.encaminhamento);

    return {
      classe: decisao.classe,
      podeGerarPrevia: decisao.podeGerarPrevia,
      requerValidacaoManual: decisao.requerValidacaoManual,
      motivos,
      evidenciasAgregadas,
      politicaEntidadeNaoLocalizada: {
        policy: decisao.policy,
        versao: decisao.policyVersion,
        decisao: decisao.decisao,
        modeloCertidao: decisao.modeloCertidao
      }
    };
  }

  if (input.modalidade === "NAO_HA_PROCESSO_AUTUADO") {
    if (input.totalProcessos > 0) {
      motivos.push(
        `Foram localizados ${input.totalProcessos} processos de controle externo em que a requerente consta estruturalmente como interessada.`
      );
      return {
        classe: "PJ_CONSTA_PROCESSO_INTERESSADA",
        podeGerarPrevia: false,
        requerValidacaoManual: false,
        motivos,
        evidenciasAgregadas
      };
    }
    if (input.dadosTruncados || input.coberturaBuscaIncompleta) {
      return revisao(
        "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
        "A cobertura da pesquisa foi truncada; o sistema deve se abster e encaminhar o pedido para analise humana."
      );
    }
    if (input.criterio === "NOME") {
      return revisao(
        "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
        "Correspondencia somente por nome/razao social nao produz efeito automatico e exige analise humana."
      );
    }
    if ((input.totalCadastrosSemCnpj ?? 0) > 0 || (input.totalCadastrosCnpjInvalido ?? 0) > 0) {
      return revisao(
        "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
        "Ha cadastro associado sem CNPJ ou com CNPJ invalido; o cadastro precisa ser saneado antes da emissao."
      );
    }
    motivos.push("Cadastro localizado sem vinculo em interessado_processo.");
    return {
      classe: "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA",
      podeGerarPrevia: true,
      requerValidacaoManual: false,
      motivos,
      evidenciasAgregadas
    };
  }

  // MODALIDADE 2 — contas julgadas irregulares transitadas em julgado na
  // JANELA MOVEL de 8 anos (inicio = agora - 8 anos). Corte de migracao dos
  // legados: 19/08/2018 (limite de completude, nao criterio).
  if (input.dadosTruncados || input.coberturaBuscaIncompleta) {
    return revisao(
      "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
      "A cobertura da busca esta incompleta (falha de camada ou limite tecnico); a negativa nao pode ser gerada automaticamente."
    );
  }
  // TRECHO DESCOBERTO: quando o inicio da janela precede o corte de migracao
  // (ocorre ate 2026-08-19), a ausencia de registro nesse trecho nao e
  // afirmavel automaticamente. A negativa ainda e emitida como previa, porem
  // com revisao manual OBRIGATORIA do trecho nos sistemas de origem.
  // Evidencia positiva encontrada no trecho conta normalmente (a janela e
  // verificada antes do corte em avaliarJanelaMovel).
  const janelaCoberta = janelaCobertaPelaBaseMigrada(agora);
  const motivoTrechoDescoberto = `O inicio da janela de 8 anos (${inicioJanelaBr}) e ANTERIOR ao corte de migracao dos sistemas legados (${CORTE_MIGRACAO_DATE_BR}); o trecho entre as duas datas nao e coberto pela base migrada e DEVE ser verificado manualmente nos sistemas de origem antes da emissao.`;
  if (input.totalProcessos === 0) {
    motivos.push(
      `Sem vinculo processual; por consequencia, sem contas julgadas irregulares nos ultimos 8 anos (desde ${inicioJanelaBr}).`
    );
    if (!janelaCoberta) motivos.push(motivoTrechoDescoberto);
    return {
      classe: "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS",
      podeGerarPrevia: true,
      requerValidacaoManual: !janelaCoberta,
      motivos,
      evidenciasAgregadas
    };
  }

  if (irregularesComTransitoDesdeCorte.size > 0) {
    return revisao(
      "PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS",
      `${irregularesComTransitoDesdeCorte.size} processo(s) com registro compativel com conta julgada irregular transitada em julgado nos ultimos 8 anos (desde ${inicioJanelaBr}).`
    );
  }

  const processosComJulgamento = new Set(julgamentosValidos.map((item) => item.codProcesso));
  if (
    (input.totalProcessosSemJulgamento ?? 0) > 0 ||
    processosComJulgamento.size < input.totalProcessos
  ) {
    return revisao(
      "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
      "Nem todos os processos vinculados possuem julgamento coberto pela trilha consultada; exige validacao manual."
    );
  }

  // Dados insuficientes/ambiguos: nao se pode AFIRMAR a negativa.
  if (julgamentosValidos.length === 0) {
    return revisao(
      "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
      "Ha processos vinculados, mas nenhum julgamento foi localizado pela trilha atual; cobertura insuficiente para afirmar a negativa."
    );
  }

  const temAmbiguo = julgamentosValidos.some(
    (item) => !item.julgamentoDescricao || matchesAnyTermo(item.julgamentoDescricao, ambiguoTermos)
  );
  if (temAmbiguo) {
    return revisao(
      "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
      "Ha julgamento sem classificacao ou em categoria ambigua; exige validacao manual."
    );
  }

  const temAlertaSemTransito = julgamentosValidos.some((item) => {
    if (!matchesAnyTermo(item.julgamentoDescricao, alertaForteTermos)) return false;
    if (!item.dataFimTransitoJulgado) return true;
    const data = new Date(item.dataFimTransitoJulgado);
    return Number.isNaN(data.getTime()) || data > agora;
  });
  if (temAlertaSemTransito) {
    return revisao(
      "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
      "Ha julgamento com termo de irregularidade sem data de transito localizada; nao e possivel afirmar a negativa na janela de 8 anos."
    );
  }

  // Rastreabilidade: julgamentos anteriores a janela NAO bloqueiam a negativa,
  // mas ficam registrados — fora da janela != inexistente.
  if (julgamentosTransitoForaDoCorte.length > 0) {
    motivos.push(
      `${julgamentosTransitoForaDoCorte.length} julgamento(s) com transito ANTERIOR a ${inicioJanelaBr} (FORA_DA_JANELA): localizados e rastreaveis, porem fora do periodo analisado (inclui julgamentos anteriores ao corte de migracao de ${CORTE_MIGRACAO_DATE_BR}).`
    );
  }

  motivos.push(
    `Nenhum registro compativel com conta julgada irregular transitada em julgado nos ultimos 8 anos (desde ${inicioJanelaBr}).`
  );
  if (!janelaCoberta) motivos.push(motivoTrechoDescoberto);
  return {
    classe: "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS",
    podeGerarPrevia: true,
    requerValidacaoManual: !janelaCoberta,
    motivos,
    evidenciasAgregadas
  };
}

function tituloPorClasse(classe: PjCertidaoClasse): string {
  switch (classe) {
    case "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA":
      return "Certidão de Não Consta como Interessada em Processo de Controle Externo";
    case "PJ_CONSTA_PROCESSO_INTERESSADA":
      return "Atencao: constam processos em que a requerente figura como interessada";
    case "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS":
      return "Resultado preliminar: não constam contas julgadas irregulares nos últimos oito anos";
    case "PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS":
      return "Atencao: registro compativel com conta julgada irregular na janela de oito anos";
    case "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES":
      return "Não foi possível concluir automaticamente";
    case "PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO":
      return "Identidade da pessoa jurídica não estabelecida: abstenção";
    case "PJ_CADASTRO_NAO_LOCALIZADO":
      return "Cadastro não localizado na base analisada";
    case "PJ_CNPJ_INVALIDO":
      return "CNPJ inválido";
    case "PJ_PARAMETRO_BUSCA_INVALIDO":
      return "Parâmetros de busca insuficientes";
  }
}

function mensagemPorClasse(classe: PjCertidaoClasse): string {
  switch (classe) {
    case "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA":
      return "Não foi localizado processo de controle externo autuado neste Tribunal tendo como interessada a requerente. Foi gerada uma prévia de certidão para validação humana.";
    case "PJ_CONSTA_PROCESSO_INTERESSADA":
      return "A certidão não pode ser emitida: foi localizado ao menos um processo de controle externo em que a requerente consta cadastrada como interessada.";
    case "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS":
      return "Não foi localizado registro compatível com contas julgadas irregulares em processos transitados em julgado nos últimos oito anos. Foi gerada uma prévia de certidão para validação humana.";
    case "PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS":
      return "Atenção! Não foi possível emitir automaticamente esta certidão para o CNPJ informado, pois há registro compatível com conta julgada irregular em processo transitado em julgado nos últimos oito anos. Encaminhar para análise manual.";
    case "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES":
      return "Não foi possível concluir automaticamente. Existem dados insuficientes, incompletos ou ambíguos que exigem validação manual.";
    case "PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO":
      return (
        "A identidade da pessoa jurídica não foi estabelecida na base consultada. " +
        "Não localizar o cadastro não comprova ausência de processo: a base histórica admite " +
        "cadastro sem CNPJ, duplicidade, variação de razão social e consolidação incompleta. " +
        "Nenhuma prévia foi gerada; o caso vai para revisão humana."
      );
    case "PJ_CADASTRO_NAO_LOCALIZADO":
      return "Os dados informados não foram localizados no cadastro de pessoas da base analisada. Encaminhar para análise manual antes de qualquer conclusão.";
    case "PJ_CNPJ_INVALIDO":
      return "O CNPJ informado não é válido. Confira os 14 dígitos e tente novamente.";
    case "PJ_PARAMETRO_BUSCA_INVALIDO":
      return `Informe um CNPJ válido e/ou um nome/razão social com pelo menos ${NOME_BUSCA_MIN_CARACTERES} caracteres para realizar a consulta.`;
  }
}

/**
 * Texto da previa fiel aos modelos oficiais (Cod. 042):
 * - NADA_CONSTA: CERT-195/2026 (expediente 006797/2026);
 * - SEM_IRREGULAR_TRANSITO_8_ANOS: CERT-199/2026 (expediente 006520/2026).
 */
export function textoCertidao(modelo: PjCertidaoModelo, razaoSocial: string, cnpjFormatado: string | null): string {
  const requerente = razaoSocial.trim() || "a requerente";
  const identificacao = cnpjFormatado ? `${requerente}, inscrita no CNPJ ${cnpjFormatado},` : `${requerente},`;
  if (modelo === "NADA_CONSTA") {
    return (
      `CERTIFICO, a pedido de ${identificacao} que, até a data da solicitação, ` +
      `não há processo de controle externo autuado neste Tribunal, tendo como interessada a requerente. ` +
      `A pesquisa foi realizada com base nos dados informados pela requerente e abrangeu os estabelecimentos ` +
      `vinculados à mesma raiz de CNPJ. Não abrange processos administrativos internos do TCMSP, inclusive ` +
      `contratações e licitações promovidas pelo próprio Tribunal. Validade: ${CERTIDAO_VALIDADE_DIAS} dias. ` +
      `${AVISO_MVP}`
    );
  }
  return (
    `CERTIFICO, a pedido de ${identificacao} que, até a data da solicitação, ` +
    `não há processo de controle externo em que a requerente conste como interessada ` +
    `contendo decisão definitiva com resultado irregular no âmbito deste E. Tribunal, ` +
    `nos últimos oito anos. ` +
    `${AVISO_MVP}`
  );
}

/**
 * Padrao institucional (006797/2026 x 006520/2026): o modelo do texto segue a
 * OCORRENCIA — sem vinculo processual, certifica-se "nada consta"; com
 * vinculos (e sem irregular definitivo na janela), certifica-se a ausencia de
 * resultado irregular nos ultimos oito anos.
 */
function escolherModeloCertidao(podeGerarPrevia: boolean, totalProcessos: number): PjCertidaoModelo | null {
  if (!podeGerarPrevia) return null;
  return totalProcessos === 0 ? "NADA_CONSTA" : "SEM_IRREGULAR_TRANSITO_8_ANOS";
}

/**
 * Triade decisoria explicita (Fundamentacao Teorica, secoes 2.3 e 2.8): deriva
 * das flags ja calculadas. NAO_EMITIR e reservada a ocorrencia INEQUIVOCA
 * (processo/irregular definitivo); EMITIR exige criterios satisfeitos SEM
 * revisao manual; qualquer outro caso (dado insuficiente, ambiguidade,
 * identidade nao estabelecida, CNPJ invalido, trecho descoberto) e ABSTENCAO
 * com encaminhamento humano.
 */
export function derivarDecisaoAutomatica(
  classe: PjCertidaoClasse,
  podeGerarPrevia: boolean,
  requerValidacaoManual: boolean,
  ocorrenciaEstruturalConfirmada = true
): PjCertidaoDecisao {
  if (
    (classe === "PJ_CONSTA_PROCESSO_INTERESSADA" || classe === "PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS") &&
    ocorrenciaEstruturalConfirmada
  ) {
    return "NAO_EMITIR";
  }
  if (podeGerarPrevia && !requerValidacaoManual) {
    return "EMITIR";
  }
  return "ABSTER";
}

/** Fontes reconhecidamente NAO cobertas por esta consulta (secao 2.9 + pendencia 8). */
const FONTES_NAO_COBERTAS: string[] = [
  "Consultar Atos/Documentos - Texto no Arquivo (relatorios de auditoria/fiscalizacao) — nao integrado ao MVP",
  "Sistema Visoes — nao integrado ao MVP",
  "Documentos processuais (fato relevante que exista apenas em peca, sem coluna consultavel)"
];

/**
 * Monta o escopo declarado da pesquisa (secao 2.8): garante que a resposta
 * informe finalidade, identificador, data/hora, universo pesquisado,
 * referencia temporal, fontes NAO cobertas e meio de autenticacao — nunca
 * deixando "nada consta" implicar inexistencia absoluta.
 */
function montarEscopoPesquisa(params: {
  modalidade: PjCertidaoModalidade;
  criterioBusca: PjCertidaoCriterioBusca | null;
  cnpjMascarado: string | null;
  nomeBuscado: string | null;
  dataHora: string;
  codigoConsulta: string;
  regraTemporal: RegraTemporalAplicada | null;
}): PjCertidaoEscopo {
  const modalidade2 = params.modalidade === "IRREGULAR_TRANSITO_8_ANOS";
  const finalidade = modalidade2
    ? "Inexistencia de contas julgadas irregulares em processos transitados em julgado nos ultimos oito anos (certidao negativa de contas julgadas irregulares)."
    : "Atender necessidade de usuario externo, inclusive apresentacao em licitacao, certificando a inexistencia de processo de controle externo autuado tendo a requerente como interessada.";

  const universoPesquisado = [
    "Cadastro de pessoas da base replicada do eTCM (comum.pessoa e extensoes de pessoa juridica)",
    "Todos os cadastros e estabelecimentos com a mesma raiz de CNPJ",
    "Vinculos estruturados de interessado em processo (interessado_processo)",
    "Processos de controle externo, inclusive sigilosos (sem exposicao publica de seus identificadores)",
    `Excluidos: competencia administrativa e tipos aposentadoria e pensao (regra ${CERTIDAO_NAO_CONSTA_SCOPE_VERSION})`
  ];
  if (modalidade2) {
    universoPesquisado.push(
      "Julgamentos com transito em julgado (Resultado_Sessao_Item_Julgamento), classificados por dicionario textual de proxy"
    );
  }

  let referenciaTemporal: string;
  if (modalidade2 && params.regraTemporal) {
    referenciaTemporal =
      `Janela movel de ${params.regraTemporal.janelaAnos} anos (transito em julgado desde ${params.regraTemporal.inicioJanelaExibicao} ate a data da consulta). ` +
      `A base migrada dos sistemas legados so e completa a partir do corte de migracao de ${params.regraTemporal.corteMigracaoExibicao}` +
      (params.regraTemporal.janelaCobertaPelaBaseMigrada
        ? "; a janela atual e integralmente coberta."
        : "; ha trecho da janela anterior ao corte, com cobertura potencialmente incompleta (revisao manual).");
  } else {
    referenciaTemporal =
      "Sem recorte temporal proprio: verifica a existencia de vinculo processual em qualquer periodo coberto pela base replicada do eTCM.";
  }

  const fontesNaoCobertas = [
    ...FONTES_NAO_COBERTAS,
    modalidade2
      ? "Periodos anteriores ao corte de migracao dos legados podem ter cobertura incompleta (ausencia de registro nao prova ausencia de fato)."
      : "Cadastros antigos podem nao ter CNPJ preenchido; a busca so por CNPJ e parcial."
  ];
  if (!modalidade2) {
    fontesNaoCobertas.push(
      "Incorporacoes, fusoes, cisoes, sucessoes e mudancas de CNPJ sem vinculo cadastral homologado exigem analise do caso concreto."
    );
  }

  return {
    finalidade,
    identificadorConsultado: params.cnpjMascarado ?? params.nomeBuscado,
    criterioBusca: params.criterioBusca,
    dataHoraConsulta: params.dataHora,
    universoPesquisado,
    referenciaTemporal,
    fontesNaoCobertas,
    meioAutenticacao:
      `MVP sem validade oficial. Codigo de consulta ${params.codigoConsulta}. A certidao definitiva depende de validacao humana e de assinatura da unidade competente (Lei 14.063/2020); a versao de regra e a versao da base ficam gravadas para reproducao.`
  };
}

export type PjCertidaoConsultaInput = {
  cnpj?: string;
  nome?: string;
  razaoSocial?: string;
  modalidade: PjCertidaoModalidade;
  opcoesBusca?: PessoaJuridicaSearchOptions;
};

const EVIDENCIAS_VAZIAS: PjCertidaoEvidenciasAgregadas = {
  totalCodPessoa: 0,
  totalCadastrosSemCnpj: 0,
  totalProcessos: 0,
  totalJulgamentos: 0,
  totalProcessosComTransitoDesdeCorte: 0,
  totalIrregularesComTransitoDesdeCorte: 0,
  totalJulgamentosTransitoForaDoCorte: 0,
  totalCadastrosCnpjInvalido: 0,
  totalProcessosExcluidosCompetenciaAdministrativa: 0,
  totalProcessosExcluidosAposentadoriaPensao: 0,
  totalProcessosSigilososConsiderados: 0,
  totalProcessosDataHistoricaInconsistente: 0
};

/**
 * Traduz a visao canonica da camada saneada para a resposta publica de
 * certidao. Mesmas classes/textos do fluxo direto; acrescenta origem, run e
 * aviso de validacao da camada.
 */
function montarRespostaDaCamadaSaneada(
  base: Omit<PjCertidaoResponse, "success" | "classe" | "tituloResultado" | "mensagemUsuario" | "decisaoAutomatica" | "escopoPesquisa" | "modeloCertidao" | "razaoSocialCertidao" | "textoCertidaoPreliminar" | "podeGerarPrevia" | "requerValidacaoManual" | "evidenciasAgregadas" | "avisos">,
  modalidade: PjCertidaoModalidade,
  razaoSocial: string,
  cnpj: string,
  saneada: CanonicaLookup
): PjCertidaoResponse {
  let classe: PjCertidaoClasse;
  if (modalidade === "NAO_HA_PROCESSO_AUTUADO") {
    classe =
      saneada.classeCertidao1 === "CANDIDATO_AUTOMACAO_CERTIDAO_1"
        ? "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA"
        : saneada.classeCertidao1 === "CONSTA_PROCESSO"
          ? "PJ_CONSTA_PROCESSO_INTERESSADA"
          : "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES";
  } else {
    classe =
      saneada.classeCertidao2 === "SEM_IRREGULAR_TRANSITO_8_ANOS"
        ? "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS"
        : saneada.classeCertidao2 === "IRREGULAR_TRANSITO_8_ANOS"
          ? "PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS"
          : "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES";
  }
  const podeGerarPrevia =
    classe === "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA" || classe === "PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS";
  const avisos = [
    AVISO_MVP,
    "Camada de saneamento em validacao. Nao usar como certidao oficial.",
    `Resposta obtida da camada saneada (run ${saneada.runId.slice(0, 8)}, regra ${saneada.ruleVersion}, gerada em ${saneada.createdAt}). Agregados detalhados disponiveis na consulta direta.`,
    "A camada saneada nao detalha a origem de cada match (busca ampliada); para explicabilidade por processo, repita a consulta com a camada desligada."
  ];
  if (saneada.ruleVersion < "2026.07.15-san-4") {
    avisos.push(
      `ATENCAO: este run da camada saneada foi gerado com regra temporal anterior — a regra vigente (decisao 2026-07-15) e janela MOVEL de 8 anos com corte de migracao em ${CORTE_MIGRACAO_DATE_BR}; re-executar o saneamento antes de confiar no criterio temporal.`
    );
  }
  if (env.APP_ENV !== "production") {
    avisos.push("Instancia de desenvolvimento/homologacao do MVP.");
  }
  const modeloCertidao = escolherModeloCertidao(podeGerarPrevia, saneada.totalProcessos);
  return {
    ...base,
    origemConsulta: "saneamento",
    saneamentoRunId: saneada.runId,
    saneamentoVersao: saneada.ruleVersion,
    success: true,
    classe,
    tituloResultado: tituloPorClasse(classe),
    mensagemUsuario: mensagemPorClasse(classe),
    decisaoAutomatica: derivarDecisaoAutomatica(
      classe,
      podeGerarPrevia,
      !podeGerarPrevia || saneada.requerRevisaoManual
    ),
    escopoPesquisa: montarEscopoPesquisa({
      modalidade,
      criterioBusca: base.criterioBusca,
      cnpjMascarado: base.cnpjMascarado,
      nomeBuscado: base.nomeBuscado,
      dataHora: base.dataHora,
      codigoConsulta: base.codigoConsulta,
      regraTemporal: base.regraTemporal
    }),
    modeloCertidao,
    razaoSocialCertidao: razaoSocial.trim() || null,
    textoCertidaoPreliminar: modeloCertidao ? textoCertidao(modeloCertidao, razaoSocial, formatCnpj(cnpj)) : null,
    podeGerarPrevia,
    requerValidacaoManual: !podeGerarPrevia || saneada.requerRevisaoManual,
    evidenciasAgregadas: {
      totalCodPessoa: saneada.totalCodPessoa,
      totalCadastrosSemCnpj: 0,
      totalProcessos: saneada.totalProcessos,
      totalJulgamentos: saneada.totalJulgamentos,
      totalProcessosComTransitoDesdeCorte: 0,
      totalIrregularesComTransitoDesdeCorte: saneada.totalIrregular8Anos,
      totalJulgamentosTransitoForaDoCorte: 0,
      totalCadastrosCnpjInvalido: 0,
      totalProcessosExcluidosCompetenciaAdministrativa: 0,
      totalProcessosExcluidosAposentadoriaPensao: 0,
      totalProcessosSigilososConsiderados: 0,
      totalProcessosDataHistoricaInconsistente: 0
    },
    avisos
  };
}

/**
 * Orquestra a consulta publica: valida as chaves de busca (CNPJ e/ou nome),
 * agrega dados (demo ou SQL Server somente leitura), classifica e monta a
 * resposta. Nunca persiste razao social/nome nem CNPJ em claro; a auditoria e
 * responsabilidade da rota (hash + mascara do CNPJ; nome jamais e logado).
 */
export async function consultarCertidaoPj(input: PjCertidaoConsultaInput): Promise<PjCertidaoResponse> {
  const codigoConsulta = crypto.randomUUID();
  const dataHora = new Date().toISOString();
  const validaAte = calcularValidaAte(dataHora);
  const ambiente: "mock" | "real" = shouldUseDemoMode() ? "mock" : "real";
  const cnpj = normalizeCnpj(input.cnpj ?? "");
  const nomeBusca = normalizeNomeBusca(input.nome ?? "");
  const razaoSocial = (input.razaoSocial ?? input.nome ?? "").slice(0, 200);

  const usaCnpj = cnpj.length > 0;
  const usaNome = nomeBusca.length > 0;
  const criterioBusca: PjCertidaoCriterioBusca | null =
    usaCnpj && usaNome ? "CNPJ_NOME" : usaCnpj ? "CNPJ" : usaNome ? "NOME" : null;

  const base = {
    codigoConsulta,
    dataHora,
    validadeDias: CERTIDAO_VALIDADE_DIAS,
    validaAte: null as string | null,
    urlVerificacaoAutenticidade: null as string | null,
    ambiente,
    modalidade: input.modalidade,
    criterioBusca,
    cnpjMascarado: usaCnpj ? maskCnpj(cnpj) : null,
    nomeBuscado: usaNome ? nomeBusca : null,
    versaoRegra: PJ_CERTIDAO_RULE_VERSION,
    origemConsulta: (ambiente === "mock" ? "mock" : "direta") as "saneamento" | "direta" | "mock",
    saneamentoRunId: null as string | null,
    saneamentoVersao: null as string | null,
    buscaAmpliada: null as PjBuscaAmpliada | null,
    validacaoReceita: null as ReceitaValidacao | null,
    // A primeira etapa nao possui recorte temporal de pesquisa.
    regraTemporal: (input.modalidade === "IRREGULAR_TRANSITO_8_ANOS" ? montarRegraTemporal() : null) as RegraTemporalAplicada | null
  };

  const respostaInvalida = (classe: PjCertidaoClasse): PjCertidaoResponse => ({
    ...base,
    regraTemporal: null,
    success: false,
    classe,
    tituloResultado: tituloPorClasse(classe),
    mensagemUsuario: mensagemPorClasse(classe),
    // CNPJ invalido/parametro insuficiente: nao ha como concluir pela
    // inexistencia (secao 2.8) -> abstencao com encaminhamento humano.
    decisaoAutomatica: "ABSTER",
    escopoPesquisa: null,
    modeloCertidao: null,
    razaoSocialCertidao: null,
    textoCertidaoPreliminar: null,
    podeGerarPrevia: false,
    requerValidacaoManual: false,
    evidenciasAgregadas: EVIDENCIAS_VAZIAS,
    avisos: [AVISO_MVP],
    versaoRegra: PJ_CERTIDAO_RULE_VERSION
  });

  // A consulta pode ser iniciada por CNPJ ou por nome. Nome isolado serve para
  // localizar cadastros/processos, mas nao produz certidao negativa automatica:
  // a classificacao abaixo preserva a abstencao e a revisao humana.
  if (!criterioBusca || (usaNome && nomeBusca.length < NOME_BUSCA_MIN_CARACTERES)) {
    return respostaInvalida("PJ_PARAMETRO_BUSCA_INVALIDO");
  }
  if (usaCnpj && !isValidCnpj(cnpj)) {
    return respostaInvalida("PJ_CNPJ_INVALIDO");
  }

  const buscaAutomaticaPorNome = usaCnpj && input.modalidade === "NAO_HA_PROCESSO_AUTUADO";
  let nomesAlternativos: string[] = [];
  let coberturaNomesAlternativosIncompleta = false;
  let validacaoReceita: ReceitaValidacao | null = null;

  if (buscaAutomaticaPorNome) {
    const cadastrosPorCnpj = await getCnpjCadastro({ cnpj, nome: null });
    const nomesCadastro = cadastrosPorCnpj.flatMap((cadastro) => [cadastro.nome, cadastro.razaoSocial]);
    const nomesNormalizados = new Map<string, string>();
    for (const valor of nomesCadastro) {
      const nome = (valor ?? "").trim();
      if (!nome || nome.length < NOME_BUSCA_MIN_CARACTERES) continue;
      const nomeLimitado = nome.slice(0, 200);
      if (nomeLimitado !== nome) coberturaNomesAlternativosIncompleta = true;
      nomesNormalizados.set(normalizeNomeBusca(nomeLimitado), nomeLimitado);
    }
    coberturaNomesAlternativosIncompleta ||= Boolean(
      (cadastrosPorCnpj as CnpjCadastro[] & { truncado?: boolean }).truncado
    );

    if (env.ENABLE_CNPJ_RECEITA_VALIDATION && ambiente === "real") {
      const nomesConhecidos = [...nomesNormalizados.values()];
      validacaoReceita = await validarCnpjNaReceita(cnpj, nomesConhecidos);
      const nomeReceita = validacaoReceita.razaoSocialReceita?.trim();
      if (nomeReceita && nomeReceita.length >= NOME_BUSCA_MIN_CARACTERES) {
        const nomeLimitado = nomeReceita.slice(0, 200);
        if (nomeLimitado !== nomeReceita) coberturaNomesAlternativosIncompleta = true;
        nomesNormalizados.set(normalizeNomeBusca(nomeLimitado), nomeLimitado);
      }
    }

    const nomesCandidatos = [...nomesNormalizados.values()];
    nomesAlternativos = nomesCandidatos.slice(0, MAX_NOMES_BUSCA_AUTOMATICA);
    coberturaNomesAlternativosIncompleta ||= nomesCandidatos.length > MAX_NOMES_BUSCA_AUTOMATICA;
  }

  // Camada saneada (feature flag): responde primeiro pela visao consolidada
  // do ultimo run concluido; sem hit, cai para a consulta direta e registra
  // o fallback. Buscas que incluem NOME sempre vao direto (a camada e
  // indexada por hash de CNPJ).
  let avisoFallbackSaneamento: string | null = env.ENABLE_SANEAMENTO_LAYER
    ? "A camada saneada indexada pelo CNPJ completo foi ignorada nesta etapa; a consulta direta e necessaria para abranger toda a raiz (matriz e filiais)."
    : null;
  if (env.ENABLE_SANEAMENTO_LAYER && usaCnpj && input.modalidade !== "NAO_HA_PROCESSO_AUTUADO") {
    const saneada = await consultarCamadaSaneada(pseudonimizarCnpj(cnpj));
    if (saneada && !usaNome && !buscaAutomaticaPorNome) {
      return montarRespostaDaCamadaSaneada(base, input.modalidade, razaoSocial, cnpj, saneada);
    }
    if (!saneada) {
      avisoFallbackSaneamento =
        "Camada saneada nao continha este CNPJ; a consulta foi respondida pela base direta (fallback registrado).";
      logger.info("Saneamento fallback: CNPJ (hash) ausente da camada saneada; consulta direta executada.");
    }
  }

  // Busca ampliada em camadas: CNPJ -> consolidacao de pessoas -> nome
  // normalizado -> abreviacoes controladas, com explicabilidade por processo.
  const { aggregate, busca, escopoProcessual } = await executarBuscaAmpliadaPj({
    cnpj: usaCnpj ? cnpj : null,
    nome: usaNome ? nomeBusca : null,
    nomesAlternativos,
    opcoesBusca: input.opcoesBusca
  });
  const totalCadastrosSemCnpj = aggregate.cadastro.filter((item) => !item.cnpj).length;
  const totalCadastrosCnpjInvalido = aggregate.cadastro.filter(
    (item) => Boolean(item.cnpj) && !isValidCnpj(item.cnpj ?? "")
  ).length;
  let result = classifyPessoaJuridicaCertidao({
    modalidade: input.modalidade,
    criterio: criterioBusca,
    cadastroEncontrado: aggregate.cadastro.length > 0,
    totalCodPessoa: aggregate.decisionFacts.totalCodPessoa || aggregate.cadastro.length,
    totalCadastrosSemCnpj,
    totalCadastrosCnpjInvalido,
    totalProcessos: aggregate.decisionFacts.totalProcessos,
    totalProcessosExcluidosCompetenciaAdministrativa:
      escopoProcessual.totalProcessosExcluidosCompetenciaAdministrativa,
    totalProcessosExcluidosAposentadoriaPensao: escopoProcessual.totalProcessosExcluidosAposentadoriaPensao,
    totalProcessosSigilososConsiderados: escopoProcessual.totalProcessosSigilososIncluidos,
    totalProcessosDataHistoricaInconsistente: escopoProcessual.totalProcessosDataHistoricaInconsistente,
    totalProcessosSemJulgamento: aggregate.decisionFacts.totalProcessosSemJulgamento,
    dadosTruncados: Boolean(aggregate.truncamentos && Object.values(aggregate.truncamentos).some(Boolean)),
    coberturaBuscaIncompleta: !busca.coberturaCompleta,
    julgamentos: aggregate.judgments
  });

  const codigosCadastroCnpj = new Set(
    aggregate.cadastro.filter((item) => item.matchPorCnpj).map((item) => item.codPessoa)
  );
  const codigosCadastroNome = new Set(
    aggregate.cadastro
      .filter((item) => item.matchPorNome || item.matchPorNomeExato || item.matchPorNomeVariante)
      .filter((item) => !item.matchPorCnpj)
      .map((item) => item.codPessoa)
  );
  const processosCnpj = new Set(
    aggregate.links.filter((item) => codigosCadastroCnpj.has(item.codPessoa)).map((item) => item.codProcesso)
  );
  const processosNome = new Set(
    aggregate.links.filter((item) => codigosCadastroNome.has(item.codPessoa)).map((item) => item.codProcesso)
  );
  const processosSomentePorNome = [...processosNome].filter((processo) => !processosCnpj.has(processo)).length;
  const motivoAbstencaoBuscaNome = buscaAutomaticaPorNome
    ? nomesAlternativos.length === 0
      ? "Nao foi possivel obter nome pesquisavel do cadastro associado ao CNPJ ou da Receita Federal; resultado encaminhado para conferencia humana."
      : coberturaNomesAlternativosIncompleta
        ? "A lista de nomes para busca ficou incompleta; resultado encaminhado para conferencia humana."
        : processosSomentePorNome > 0
          ? `${processosSomentePorNome} processo(s) foram localizados somente por nome; resultado encaminhado para conferencia humana.`
          : null
    : null;
  if (motivoAbstencaoBuscaNome) {
    result = {
      ...result,
      classe: "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES",
      podeGerarPrevia: false,
      requerValidacaoManual: true,
      motivos: [...result.motivos, motivoAbstencaoBuscaNome]
    };
  }

  const avisos: string[] = [AVISO_MVP];
  if (input.modalidade === "IRREGULAR_TRANSITO_8_ANOS") {
    const inicioJanelaBr = base.regraTemporal?.inicioJanelaExibicao ?? inicioJanelaMovelBr(new Date());
    avisos.push(
      `Criterio temporal aplicado: janela MOVEL de 8 anos (transito em julgado entre ${inicioJanelaBr} e a data da consulta), sobre a data de fim do transito em julgado. A base migrada dos sistemas legados so e completa a partir do corte de migracao de ${CORTE_MIGRACAO_DATE_BR} (decisao registrada em 2026-07-15).`
    );
    if (base.regraTemporal && !base.regraTemporal.janelaCobertaPelaBaseMigrada) {
      avisos.push(
        `TRECHO DESCOBERTO: o inicio da janela (${inicioJanelaBr}) precede o corte de migracao (${CORTE_MIGRACAO_DATE_BR}). Registros encontrados nesse trecho foram considerados; a AUSENCIA de registros nele nao e verificavel automaticamente e exige conferencia manual nos sistemas de origem (situacao normaliza em 19/08/2026).`
      );
    }
    if (result.evidenciasAgregadas.totalJulgamentosTransitoForaDoCorte > 0) {
      avisos.push(
        `${result.evidenciasAgregadas.totalJulgamentosTransitoForaDoCorte} julgamento(s) com transito anterior a ${inicioJanelaBr}: fora da janela de 8 anos, porem localizados e rastreaveis (nao significam ausencia de processo).`
      );
    }
  }
  if (ambiente === "mock") {
    avisos.push("Ambiente de demonstracao: os dados exibidos sao ficticios.");
  }
  if (usaNome) {
    avisos.push(AVISO_BUSCA_NOME);
  }
  if (criterioBusca === "NOME") {
    avisos.push("Consulta realizada somente por nome, sem CNPJ; recomenda-se repetir a consulta informando o CNPJ.");
  }
  if (criterioBusca === "CNPJ") {
    avisos.push(
      "Cadastros antigos sem CNPJ exigem saneamento; correspondencia apenas por nome/razao social nunca autoriza emissao automatica."
    );
  }
  // Formato aplicavel no tempo (secao 2.5 + IN RFB 2.229/2024): identificador
  // alfanumerico e valido, porem novo — a base historica do eTCM nao possui
  // registros nesse formato, logo a recuperacao por CNPJ tende a ser parcial.
  if (usaCnpj && cnpjFormato(cnpj) === "ALFANUMERICO") {
    avisos.push(
      "CNPJ no novo formato ALFANUMERICO da Receita Federal (valido). A base historica do eTCM ainda nao contem registros nesse formato; a busca por nome/razao social e essencial para nao perder vinculos."
    );
  }
  if (result.evidenciasAgregadas.totalCodPessoa > 1) {
    avisos.push(
      `A raiz ${cnpjRaiz(cnpj)} foi associada a ${result.evidenciasAgregadas.totalCodPessoa} registro(s) cadastral(is) (matriz, filiais e/ou cod_pessoa duplicados); todos foram pesquisados em conjunto.`
    );
  }
  if (totalCadastrosSemCnpj > 0) {
    avisos.push(
      `${totalCadastrosSemCnpj} cadastro(s) localizado(s) por nome sem CNPJ preenchido; conferir se pertencem a requerente.`
    );
  }
  if (totalCadastrosCnpjInvalido > 0) {
    avisos.push(
      `${totalCadastrosCnpjInvalido} cadastro(s) associado(s) possui(em) CNPJ invalido; saneamento e revisao humana obrigatorios.`
    );
  }
  if (escopoProcessual.totalProcessosExcluidosCompetenciaAdministrativa > 0) {
    avisos.push(
      `${escopoProcessual.totalProcessosExcluidosCompetenciaAdministrativa} processo(s) de competencia administrativa foram excluidos do universo da certidao.`
    );
  }
  if (escopoProcessual.totalProcessosExcluidosAposentadoriaPensao > 0) {
    avisos.push(
      `${escopoProcessual.totalProcessosExcluidosAposentadoriaPensao} processo(s) de aposentadoria/pensao foram excluidos do universo da certidao.`
    );
  }
  if (escopoProcessual.totalProcessosSigilososIncluidos > 0) {
    avisos.push(
      `${escopoProcessual.totalProcessosSigilososIncluidos} processo(s) sigiloso(s) foi(ram) considerado(s) na decisao, sem exposicao de identificadores na consulta publica.`
    );
  }
  if (escopoProcessual.totalProcessosDataHistoricaInconsistente > 0) {
    avisos.push(
      `${escopoProcessual.totalProcessosDataHistoricaInconsistente} processo(s) anterior(es) a 1986 foi(ram) mantido(s) na decisao e sinalizado(s) para saneamento.`
    );
  }
  if (aggregate.truncamentos && Object.values(aggregate.truncamentos).some(Boolean)) {
    avisos.push("Um limite tecnico foi atingido; a cobertura e incompleta e a previa foi bloqueada.");
  }
  if (avisoFallbackSaneamento) {
    avisos.push(avisoFallbackSaneamento);
  }
  // Avisos de explicabilidade da busca ampliada (abreviacoes, consolidacao,
  // indisponibilidade da tabela oficial, diferenca busca simples x ampliada).
  avisos.push(...busca.avisos);

  // Validacao do CNPJ nos dados publicos da Receita Federal (informativa;
  // nunca em modo demo). Compara a razao social da RFB com a informada e com
  // os nomes dos cadastros localizados na base.
  if (env.ENABLE_CNPJ_RECEITA_VALIDATION && usaCnpj && ambiente === "real") {
    if (!validacaoReceita) {
      const razoesConhecidas = [
        razaoSocial,
        ...aggregate.cadastro.flatMap((item) => [item.nome ?? "", item.razaoSocial ?? ""])
      ].filter((nome) => nome.trim().length > 0);
      validacaoReceita = await validarCnpjNaReceita(cnpj, razoesConhecidas);
    }
    avisos.push(...validacaoReceita.avisos);
    if (validacaoReceita.status === "VALIDADO" && !validacaoReceita.exigeRevisaoManual) {
      avisos.push(
        `CNPJ validado nos dados publicos da Receita Federal (situacao cadastral: ${validacaoReceita.situacaoCadastral ?? "nao informada"}).`
      );
    }
  }

  // Razao social impressa na certidao: a OFICIAL da RFB quando disponivel;
  // a informada pelo requerente e fallback (demo/flag desligada/indisponivel).
  const razaoSocialCertidao = validacaoReceita?.razaoSocialReceita?.trim() || razaoSocial.trim() || null;
  if (validacaoReceita?.razaoSocialReceita) {
    avisos.push(
      "A razao social impressa na previa foi obtida dos dados publicos da Receita Federal (fonte oficial do cadastro CNPJ)."
    );
  }

  if (env.APP_ENV !== "production") {
    avisos.push("Instancia de desenvolvimento/homologacao do MVP.");
  }

  const podeGerarPrevia = result.podeGerarPrevia && !busca.requerRevisaoManual;
  const bloqueadaPelaBusca = Boolean(motivoAbstencaoBuscaNome) || (result.podeGerarPrevia && busca.requerRevisaoManual);
  // Modelo do texto segue a OCORRENCIA (padrao 006797/2026 x 006520/2026).
  const modeloCertidao = escolherModeloCertidao(podeGerarPrevia, result.evidenciasAgregadas.totalProcessos);
  if (modeloCertidao === "NADA_CONSTA") {
    avisos.push(
      'Nenhum vinculo processual localizado: a previa segue o modelo "nada consta" (nao ha processo autuado tendo como interessada a requerente).'
    );
  } else if (modeloCertidao === "SEM_IRREGULAR_TRANSITO_8_ANOS") {
    avisos.push(
      `Foram localizados ${result.evidenciasAgregadas.totalProcessos} processo(s), nenhum com decisao definitiva de resultado irregular na janela de 8 anos: a previa segue o modelo de certidao negativa de contas julgadas irregulares.`
    );
  }
  const requerValidacaoManual =
    result.requerValidacaoManual || busca.requerRevisaoManual || Boolean(validacaoReceita?.exigeRevisaoManual);
  const ocorrenciaEstruturalConfirmada = busca.processos.some((processo) => processo.fontesMatch.includes("CNPJ"));
  const autenticidadeToken =
    modeloCertidao && input.modalidade === "NAO_HA_PROCESSO_AUTUADO"
      ? criarTokenAutenticidade(
          {
            codigoConsulta,
            modalidade: "NAO_HA_PROCESSO_AUTUADO",
            emitidaEm: dataHora,
            validaAte,
            versaoRegra: PJ_CERTIDAO_RULE_VERSION
          },
          env.SESSION_SECRET
        )
      : null;
  return {
    ...base,
    success: true,
    validadeDias: CERTIDAO_VALIDADE_DIAS,
    validaAte: modeloCertidao ? validaAte : null,
    urlVerificacaoAutenticidade: autenticidadeToken
      ? (() => {
          const url = new URL("/api/public/certidoes/verificar", env.APP_BASE_URL);
          url.searchParams.set("token", autenticidadeToken);
          return url.toString();
        })()
      : null,
    classe: result.classe,
    tituloResultado: bloqueadaPelaBusca ? "Nao foi possivel concluir automaticamente" : tituloPorClasse(result.classe),
    mensagemUsuario: bloqueadaPelaBusca
      ? motivoAbstencaoBuscaNome
        ? "A busca automática exige conferência humana. Nenhuma prévia foi disponibilizada."
        : "A busca encontrou risco de cobertura, ambiguidade ou camada heuristica. Nenhuma previa foi disponibilizada; encaminhe para validacao manual."
      : mensagemPorClasse(result.classe),
    decisaoAutomatica: derivarDecisaoAutomatica(
      result.classe,
      podeGerarPrevia,
      requerValidacaoManual,
      ocorrenciaEstruturalConfirmada
    ),
    escopoPesquisa: montarEscopoPesquisa({
      modalidade: input.modalidade,
      criterioBusca,
      cnpjMascarado: base.cnpjMascarado,
      nomeBuscado: base.nomeBuscado,
      dataHora: base.dataHora,
      codigoConsulta: base.codigoConsulta,
      regraTemporal: base.regraTemporal
    }),
    modeloCertidao,
    razaoSocialCertidao,
    textoCertidaoPreliminar: modeloCertidao
      ? textoCertidao(modeloCertidao, razaoSocialCertidao ?? "", usaCnpj ? formatCnpj(cnpj) : null)
      : null,
    podeGerarPrevia,
    requerValidacaoManual,
    evidenciasAgregadas: result.evidenciasAgregadas,
    avisos: [...avisos, ...result.motivos],
    versaoRegra: PJ_CERTIDAO_RULE_VERSION,
    buscaAmpliada: busca,
    validacaoReceita
  };
}
