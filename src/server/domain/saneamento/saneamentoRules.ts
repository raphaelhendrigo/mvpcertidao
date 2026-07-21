import { isValidCnpj, normalizeCnpj } from "../cnpj";
import { dentroDaJanelaMovel } from "../rules/temporalCutoff";
import {
  alertaForteTermos,
  ambiguoTermos,
  favoravelTermos,
  matchesAnyTermo,
  JULGAMENTO_DICT_VERSION
} from "../rules/julgamentoDicionario";
import type {
  EntidadeBruta,
  EvidenciaSaneamento,
  MotivoRevisaoManual,
  PessoaJuridicaAlias,
  PessoaJuridicaCanonica,
  QualidadeCnpj,
  RegraSaneamentoVersionada,
  SaneamentoClasse
} from "./saneamentoTypes";

/**
 * Regras PURAS de saneamento (testaveis sem banco). Toda ambiguidade gera
 * revisao manual — nunca decisao automatica. Alinhado a regra de certidao
 * PJ 2026.07.06-pj-3 e ao dicionario de julgamentos 2026.07.02-dic-1.
 */
export const SANEAMENTO_RULE_VERSION = "2026.07.15-san-4";

export const regraSaneamento: RegraSaneamentoVersionada = {
  version: SANEAMENTO_RULE_VERSION,
  descricao:
    "Consolidacao por CNPJ normalizado + aliases por nome; qualidade cadastral; candidaturas aos modelos 1 e 2 de certidao; ambiguidade => revisao manual. Criterio temporal do modelo 2 (decisao 2026-07-15): janela MOVEL de 8 anos (agora - 8 anos), com corte de migracao dos legados em 2018-08-19 como limite de completude; evidencia dentro da janela conta mesmo anterior ao corte (temporalCutoff).",
  // Versao da regra de certidao referenciada como literal (evita import
  // circular: pjCertidaoService consulta a camada saneada via repositorio).
  dependencias: { julgamentoDicionario: JULGAMENTO_DICT_VERSION, certidaoPj: "2026.07.15-pj-10" }
};

/** Tokens societarios que sugerem PJ num nome de cadastro "pessoa fisica". */
const TOKENS_NOME_PJ = [
  "LTDA", " S/A", "S.A.", "EIRELI", " EPP", " ME", "FUNDACAO", "ASSOCIACAO", "INSTITUTO",
  "COOPERATIVA", "COMPANHIA", " CIA", "CONSORCIO", "SOCIEDADE", "COMERCIO", "ENGENHARIA",
  "CONSTRUTORA", "SERVICOS"
];

export function normalizarNome(nome: string | null | undefined): string {
  return (nome ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

export function nomeSugerePessoaJuridica(nome: string | null | undefined): boolean {
  const norm = ` ${normalizarNome(nome)} `;
  return TOKENS_NOME_PJ.some((token) => norm.includes(token.startsWith(" ") ? token : token));
}

export function classificarQualidadeCnpj(cnpjBruto: string | null | undefined): QualidadeCnpj {
  const cnpj = normalizeCnpj(cnpjBruto ?? "");
  if (!cnpj) return "CNPJ_AUSENTE";
  return isValidCnpj(cnpj) ? "CNPJ_VALIDO" : "CNPJ_INVALIDO";
}

/**
 * Criterio temporal do modelo 2 (correcao 2026-07-14): janela MOVEL de 8
 * anos sobre data_fim_transito_julgado — inicio = `agora` - 8 anos, fim =
 * `agora`. O corte de migracao dos legados (2016-08-19) e tratado em
 * temporalCutoff como limite de completude, nao como criterio.
 */
export function dentroDaJanela8Anos(dataIso: string | null, agora: Date): boolean {
  return dentroDaJanelaMovel(dataIso, agora);
}

export function mascararProcesso(codProcesso: string | null): string | null {
  if (!codProcesso) return null;
  // Preserva prefixo e ano, mascara o miolo: TC/009632/2024 -> TC/****32/2024
  const partes = codProcesso.split("/");
  if (partes.length === 3 && partes[1].length >= 2) {
    return `${partes[0]}/****${partes[1].slice(-2)}/${partes[2]}`;
  }
  return codProcesso.length > 4 ? `****${codProcesso.slice(-4)}` : "****";
}

function categoriaJulgamento(
  descricaoNorm: string | null
): "alerta_forte" | "ambiguo" | "favoravel" | "sem_classificacao" {
  if (!descricaoNorm || descricaoNorm.trim() === "") return "sem_classificacao";
  if (matchesAnyTermo(descricaoNorm, alertaForteTermos)) return "alerta_forte";
  if (matchesAnyTermo(descricaoNorm, ambiguoTermos)) return "ambiguo";
  if (matchesAnyTermo(descricaoNorm, favoravelTermos)) return "favoravel";
  return "ambiguo"; // termo desconhecido pelo dicionario => tratar como ambiguo (conservador)
}

function motivo(codigo: SaneamentoClasse, prioridade: MotivoRevisaoManual["prioridade"], descricao: string): MotivoRevisaoManual {
  return { codigo, prioridade, descricao };
}

/**
 * Consolida uma entidade bruta (aliases + processos + julgamentos) na visao
 * canonica com classes de qualidade e candidaturas de certidao.
 */
export function consolidarEntidade(input: {
  entidade: EntidadeBruta;
  cnpjHash: string;
  cnpjMasked: string;
  cnpjRaizHash: string | null;
  hashNome: (nomeNormalizado: string) => string;
  agora?: Date;
}): PessoaJuridicaCanonica {
  const { entidade, cnpjHash, cnpjMasked, cnpjRaizHash } = input;
  const agora = input.agora ?? new Date();
  const motivos: MotivoRevisaoManual[] = [];
  const evidencias: EvidenciaSaneamento[] = [];

  // ---------- qualidade cadastral ----------
  const qualidadeCnpj = classificarQualidadeCnpj(entidade.cnpjNormalizado);
  const cnpjValido = qualidadeCnpj === "CNPJ_VALIDO";
  const temAliasSemCnpj = entidade.aliases.some((a) => !a.temCnpj);
  const temPfMigrada = entidade.aliases.some((a) => a.tipoPessoaFisica && a.cpfNulo);

  let classeQualidade: SaneamentoClasse;
  if (!entidade.cnpjNormalizado) {
    classeQualidade = "CADASTRO_SEM_CNPJ";
    motivos.push(motivo("CADASTRO_SEM_CNPJ", "alta", "Entidade sem CNPJ em nenhum alias; consolidada apenas por nome."));
  } else if (qualidadeCnpj === "CNPJ_INVALIDO") {
    classeQualidade = "CNPJ_INVALIDO";
    motivos.push(motivo("CNPJ_INVALIDO", "alta", "CNPJ presente porem estruturalmente invalido (DV/formato)."));
  } else if (qualidadeCnpj === "CNPJ_AUSENTE") {
    classeQualidade = "CNPJ_AUSENTE";
    motivos.push(motivo("CNPJ_AUSENTE", "alta", "Linha de pessoa juridica com CNPJ vazio."));
  } else if (entidade.aliases.length > 1) {
    classeQualidade = "CNPJ_VALIDO_DUPLICADO";
    motivos.push(
      motivo("MULTIPLOS_COD_PESSOA_MESMO_CNPJ", "media", `CNPJ valido associado a ${entidade.aliases.length} cod_pessoa.`)
    );
  } else {
    classeQualidade = "CNPJ_VALIDO_UNICO";
  }

  if (entidade.nomesDistintosNormalizados.length > 1) {
    motivos.push(
      motivo(
        "MULTIPLOS_NOMES_MESMO_CNPJ",
        "media",
        `${entidade.nomesDistintosNormalizados.length} nomes normalizados distintos na mesma entidade.`
      )
    );
  }
  if (temPfMigrada) {
    motivos.push(
      motivo(
        "POSSIVEL_PJ_CADASTRADA_COMO_PF",
        "alta",
        "Ha alias cadastrado como pessoa fisica com CPF nulo (padrao de migracao legada)."
      )
    );
    evidencias.push({
      tipo: "POSSIVEL_PJ_CADASTRADA_COMO_PF",
      severidade: "revisao",
      origemSchema: "comum",
      origemTabela: "pessoa_fisica",
      origemCampo: "cpf",
      processoMasked: null,
      descricao: "Alias tipo 'Fisica' com CPF nulo consolidado por equivalencia de nome.",
      recomendacao: "Propor ao NTI reclassificacao para pessoa juridica (PlanoCorrecaoCadastral).",
      payload: { totalAliasesPfMigrada: entidade.aliases.filter((a) => a.tipoPessoaFisica && a.cpfNulo).length }
    });
  }
  if (temAliasSemCnpj && entidade.cnpjNormalizado) {
    motivos.push(
      motivo("POSSIVEL_DUPLICIDADE_POR_NOME", "media", "Aliases sem CNPJ consolidados por equivalencia de nome.")
    );
  }
  if (entidade.homonimoPotencial) {
    motivos.push(
      motivo("HOMONIMO_POTENCIAL", "alta", "Match por nome pode pertencer a outra entidade; conferir manualmente.")
    );
  }
  if (!entidade.cnpjNormalizado && entidade.nomeCasaComPjValidada) {
    motivos.push(
      motivo(
        "POSSIVEL_DUPLICIDADE_POR_NOME",
        "alta",
        "Cadastro sem CNPJ cujo nome casa com PJ validada; provavel mesmo ente (preencher CNPJ via NTI)."
      )
    );
  }

  // ---------- vinculos e julgamentos ----------
  const totalProcessos = entidade.totalProcessos;
  const temPapelIndefinido = entidade.processos.some((p) => !p.papelClaro);
  if (temPapelIndefinido) {
    motivos.push(
      motivo("VINCULO_PROCESSUAL_SEM_PAPEL_CLARO", "media", "Ha vinculo processual sem tipo/qualificacao de interessado claros.")
    );
  }

  let totalJulgamentos = 0;
  let irregularJanela = 0;
  let temAlertaSemTransito = false;
  let temSemJulgamento = false;
  let temSemClassificacao = false;
  let temAmbiguo = false;
  let temTransitoForaJanela = false;

  for (const processo of entidade.processos) {
    if (processo.julgamentos.length === 0) {
      temSemJulgamento = true;
      continue;
    }
    let processoIrregularJanela = false;
    for (const julgamento of processo.julgamentos) {
      totalJulgamentos += 1;
      const categoria = categoriaJulgamento(julgamento.julgamentoDescricaoNorm);
      const temTransito = Boolean(julgamento.dataFimTransitoJulgado);
      const naJanela = dentroDaJanela8Anos(julgamento.dataFimTransitoJulgado, agora);

      if (categoria === "sem_classificacao") temSemClassificacao = true;
      if (categoria === "ambiguo") temAmbiguo = true;
      if (categoria === "alerta_forte") {
        if (!temTransito) {
          temAlertaSemTransito = true;
          evidencias.push({
            tipo: "JULGAMENTO_ALERTA_FORTE_SEM_TRANSITO",
            severidade: "revisao",
            origemSchema: "etce",
            origemTabela: "Resultado_Sessao_Item_Julgamento",
            origemCampo: "data_fim_transito_julgado",
            processoMasked: mascararProcesso(processo.codProcesso),
            descricao: "Julgamento com termo de irregularidade sem data de transito localizada.",
            recomendacao: "Verificar andamento, recurso e transito na fonte oficial.",
            payload: { categoria }
          });
        } else if (naJanela) {
          processoIrregularJanela = true;
          evidencias.push({
            tipo: "JULGAMENTO_ALERTA_FORTE_COM_TRANSITO",
            severidade: "bloqueante",
            origemSchema: "etce",
            origemTabela: "Resultado_Sessao_Item_Julgamento",
            origemCampo: "data_fim_transito_julgado",
            processoMasked: mascararProcesso(processo.codProcesso),
            descricao: "Irregularidade com transito em julgado dentro da janela de 8 anos.",
            recomendacao: "Bloquear certidao modelo 2; revisao prioritaria.",
            payload: { anoProcesso: processo.anoProcesso }
          });
        } else {
          temTransitoForaJanela = true;
        }
      } else if (!temTransito && categoria !== "favoravel") {
        // julgamento relevante sem transito e sem termo favoravel
        temAlertaSemTransito = temAlertaSemTransito || false;
      }
    }
    if (processoIrregularJanela) irregularJanela += 1;
  }

  if (temSemJulgamento && totalProcessos > 0) {
    motivos.push(
      motivo("PROCESSO_SEM_JULGAMENTO_LOCALIZADO", "media", "Ha processo vinculado sem julgamento localizado pela trilha atual.")
    );
  }
  if (temSemClassificacao) {
    motivos.push(motivo("JULGAMENTO_SEM_CLASSIFICACAO", "media", "Ha julgamento sem descricao/classificacao."));
  }
  if (temAmbiguo) {
    motivos.push(motivo("JULGAMENTO_AMBIGUO", "media", "Ha julgamento em categoria ambigua para decisao automatica."));
  }
  if (temAlertaSemTransito) {
    motivos.push(
      motivo("JULGAMENTO_ALERTA_FORTE_SEM_TRANSITO", "maxima", "Irregularidade/multa sem transito localizado; janela nao verificavel.")
    );
  }
  if (temTransitoForaJanela) {
    evidencias.push({
      tipo: "TRANSITO_FORA_JANELA_8_ANOS",
      severidade: "informativa",
      origemSchema: "etce",
      origemTabela: "Resultado_Sessao_Item_Julgamento",
      origemCampo: "data_fim_transito_julgado",
      processoMasked: null,
      descricao: "Irregularidade transitada fora da janela de 8 anos (nao bloqueia modelo 2).",
      recomendacao: "Registrar como historico; sem acao para certidao.",
      payload: {}
    });
  }

  // ---------- certidao modelo 1 ----------
  let classeCertidao1: PessoaJuridicaCanonica["classeCertidao1"];
  if (totalProcessos === 0) {
    // Sem vinculo processual em NENHUM alias: candidato — mas homonimo potencial
    // ou cadastro fragil rebaixam para revisao (ambiguidade nunca decide sozinha).
    if (entidade.homonimoPotencial || classeQualidade === "CNPJ_INVALIDO") {
      classeCertidao1 = "REVISAO_MANUAL_OBRIGATORIA";
    } else {
      classeCertidao1 = "CANDIDATO_AUTOMACAO_CERTIDAO_1";
    }
  } else {
    classeCertidao1 = "CONSTA_PROCESSO";
  }

  // ---------- certidao modelo 2 ----------
  let classeCertidao2: SaneamentoClasse;
  if (irregularJanela > 0) {
    classeCertidao2 = "IRREGULAR_TRANSITO_8_ANOS";
    motivos.push(
      motivo("IRREGULAR_TRANSITO_8_ANOS", "maxima", `${irregularJanela} processo(s) com irregularidade transitada na janela de 8 anos.`)
    );
  } else if (totalProcessos === 0) {
    classeCertidao2 = entidade.homonimoPotencial || classeQualidade === "CNPJ_INVALIDO"
      ? "REVISAO_MANUAL_OBRIGATORIA"
      : "SEM_IRREGULAR_TRANSITO_8_ANOS";
  } else if (temAlertaSemTransito || temSemJulgamento || temSemClassificacao || temAmbiguo) {
    classeCertidao2 = "REVISAO_MANUAL_OBRIGATORIA";
  } else {
    classeCertidao2 = "SEM_IRREGULAR_TRANSITO_8_ANOS";
  }

  if (classeCertidao2 === "SEM_IRREGULAR_TRANSITO_8_ANOS" && totalProcessos > 0) {
    // candidato ao modelo 2 com processos limpos na janela
    evidencias.push({
      tipo: "CANDIDATO_AUTOMACAO_CERTIDAO_2",
      severidade: "informativa",
      origemSchema: null,
      origemTabela: null,
      origemCampo: null,
      processoMasked: null,
      descricao: "Todos os julgamentos analisados sao favoraveis/fora da janela com transito localizado.",
      recomendacao: "Elegivel a previa do modelo 2 apos validacao humana.",
      payload: { totalProcessos, totalJulgamentos }
    });
  }

  const requerRevisaoManual =
    classeCertidao1 === "REVISAO_MANUAL_OBRIGATORIA" ||
    classeCertidao2 === "REVISAO_MANUAL_OBRIGATORIA" ||
    classeCertidao2 === "IRREGULAR_TRANSITO_8_ANOS" ||
    motivos.some((m) => m.prioridade === "maxima" || m.prioridade === "alta");

  const aliases: PessoaJuridicaAlias[] = entidade.aliases.map((alias) => {
    const nomeNorm = normalizarNome(alias.nome);
    return {
      codPessoa: alias.codPessoa,
      nomeHash: input.hashNome(nomeNorm),
      nomePreview: nomeNorm ? `${nomeNorm.slice(0, 20)}${nomeNorm.length > 20 ? "..." : ""}` : "(sem nome)",
      origemMatch: alias.temCnpj ? (temAliasSemCnpj ? "cnpj+nome" : "cnpj") : "nome",
      temCnpj: alias.temCnpj,
      possivelPfMigrada: alias.tipoPessoaFisica && alias.cpfNulo,
      qualidade: alias.temCnpj ? "alta" : alias.cpfNulo ? "baixa" : "media"
    };
  });

  return {
    cnpjHash,
    cnpjMasked,
    cnpjRaizHash,
    cnpjValido: cnpjValido && Boolean(entidade.cnpjNormalizado),
    totalCodPessoa: entidade.aliases.length,
    totalProcessos,
    totalJulgamentos,
    totalIrregular8Anos: irregularJanela,
    classeQualidade,
    classeCertidao1,
    classeCertidao2,
    requerRevisaoManual,
    motivos,
    aliases,
    evidencias
  };
}
