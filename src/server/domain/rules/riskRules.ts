import {
  alertaForteTermos,
  ambiguoTermos,
  favoravelTermos,
  previdenciarioPessoalTermos
} from "./julgamentoDicionario";

export const RULE_VERSION = "2026.12.08-mvp-busca-nome-1";

export type RiskClass =
  | "01_ALERTA_FORTE_COM_TRANSITO"
  | "02_ALERTA_FORTE_SEM_TRANSITO"
  | "03_REVISAO_CLASSIFICACAO_AMBIGUA"
  | "04_REVISAO_SEM_JULGAMENTO_RELEVANTE"
  | "05_APARENTEMENTE_FAVORAVEL_COM_TRANSITO"
  | "09_BAIXA_RELEVANCIA_OU_RESIDUAL"
  | "SEM_VINCULO_LOCALIZADO"
  | "CNPJ_NAO_LOCALIZADO_NO_CADASTRO";

export type RiskFlags = {
  tem_contratado: boolean;
  tem_responsavel: boolean;
  tem_consorciado: boolean;
  tem_unidade_jurisdicionada: boolean;
  tem_orgao_externo: boolean;
  tem_indefinido: boolean;
  tem_cnpj_duplicado: boolean;
  tem_alerta_forte_com_transito: boolean;
  tem_alerta_forte_sem_transito: boolean;
  tem_julgamento_sem_classificacao: boolean;
  tem_sem_julgamento_localizado: boolean;
};

export type CnpjRuleInput = {
  cadastroEncontrado: boolean;
  totalCodPessoa: number;
  totalProcessos: number;
  perfis: string[];
  tiposProcesso: string[];
  julgamentos: Array<{
    descricao: string | null;
    dataFimTransitoJulgado: string | null;
  }>;
  flags?: Partial<RiskFlags>;
};

export type ClassificationResult = {
  classe: RiskClass;
  prioridade: "maxima" | "alta" | "media" | "baixa" | "informativa";
  fila: number | null;
  acaoRecomendada: string;
  motivos: string[];
  flags: RiskFlags;
  ruleVersion: string;
};

const defaultFlags: RiskFlags = {
  tem_contratado: false,
  tem_responsavel: false,
  tem_consorciado: false,
  tem_unidade_jurisdicionada: false,
  tem_orgao_externo: false,
  tem_indefinido: false,
  tem_cnpj_duplicado: false,
  tem_alerta_forte_com_transito: false,
  tem_alerta_forte_sem_transito: false,
  tem_julgamento_sem_classificacao: false,
  tem_sem_julgamento_localizado: false
};

function normalizeText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toUpperCase();
}

function containsAny(value: string, tokens: string[]): boolean {
  return tokens.some((token) => value.includes(token));
}

function inferFlags(input: CnpjRuleInput): RiskFlags {
  const perfis = input.perfis.map(normalizeText);
  const tiposProcesso = input.tiposProcesso.map(normalizeText);
  const julgamentoTexts = input.julgamentos.map((item) => normalizeText(item.descricao));
  const hasJudgment = julgamentoTexts.some(Boolean);
  const alertJudgments = input.julgamentos.filter((item) =>
    containsAny(normalizeText(item.descricao), alertaForteTermos)
  );

  const base: RiskFlags = {
    ...defaultFlags,
    tem_contratado: perfis.some((item) => item.includes("CONTRAT")),
    tem_responsavel: perfis.some((item) => item.includes("RESPONS")),
    tem_consorciado: perfis.some((item) => item.includes("CONSORCI")),
    tem_unidade_jurisdicionada: perfis.some((item) => item.includes("UNIDADE") || item.includes("JURISDICION")),
    tem_orgao_externo: perfis.some((item) => item.includes("ORGAO") || item.includes("EXTERNO")),
    tem_indefinido: perfis.some((item) => item.includes("INDEFIN") || item.includes("NAO INFORM")),
    tem_cnpj_duplicado: input.totalCodPessoa > 1,
    tem_alerta_forte_com_transito: alertJudgments.some((item) => Boolean(item.dataFimTransitoJulgado)),
    tem_alerta_forte_sem_transito: alertJudgments.some((item) => !item.dataFimTransitoJulgado),
    tem_julgamento_sem_classificacao: julgamentoTexts.some((text) => containsAny(text, ambiguoTermos)),
    tem_sem_julgamento_localizado: !hasJudgment
  };

  const isPrevidenciarioOuPessoal = tiposProcesso.some((item) =>
    containsAny(item, previdenciarioPessoalTermos)
  );

  return {
    ...base,
    ...(input.flags ?? {}),
    tem_sem_julgamento_localizado: base.tem_sem_julgamento_localizado || Boolean(input.flags?.tem_sem_julgamento_localizado),
    tem_indefinido: base.tem_indefinido || Boolean(input.flags?.tem_indefinido) || (!isPrevidenciarioOuPessoal && input.totalProcessos > 0 && perfis.length === 0)
  };
}

export function classifyCnpjRisk(input: CnpjRuleInput): ClassificationResult {
  const flags = inferFlags(input);
  const judgmentTexts = input.julgamentos.map((item) => normalizeText(item.descricao));
  const motivos: string[] = [];

  if (!input.cadastroEncontrado) {
    return {
      classe: "CNPJ_NAO_LOCALIZADO_NO_CADASTRO",
      prioridade: "informativa",
      fila: null,
      acaoRecomendada: "Validar cadastro e trilhas alternativas antes de qualquer conclusao.",
      motivos: ["CNPJ nao localizado no cadastro analisado."],
      flags,
      ruleVersion: RULE_VERSION
    };
  }

  if (input.totalProcessos === 0) {
    return {
      classe: "SEM_VINCULO_LOCALIZADO",
      prioridade: "baixa",
      fila: 7,
      acaoRecomendada: "Registrar como sem vinculo processual localizado, mantendo rastreabilidade.",
      motivos: ["Cadastro encontrado, mas sem vinculo processual na trilha analisada."],
      flags,
      ruleVersion: RULE_VERSION
    };
  }

  if (flags.tem_alerta_forte_com_transito) {
    motivos.push("Julgamento contem IRREGULAR ou MULTA com data de fim de transito em julgado.");
    const perfilEmpresarial = flags.tem_contratado || flags.tem_responsavel || flags.tem_consorciado;
    return {
      classe: "01_ALERTA_FORTE_COM_TRANSITO",
      prioridade: "maxima",
      fila: perfilEmpresarial ? 1 : 3,
      acaoRecomendada: perfilEmpresarial
        ? "Revisao prioritaria por perfil empresarial e transito localizado."
        : "Separar orgao/unidade/indefinido de empresa privada e validar regra.",
      motivos,
      flags,
      ruleVersion: RULE_VERSION
    };
  }

  if (flags.tem_alerta_forte_sem_transito) {
    motivos.push("Julgamento contem IRREGULAR ou MULTA sem data de fim de transito em julgado.");
    const perfilEmpresarial = flags.tem_contratado || flags.tem_responsavel || flags.tem_consorciado;
    return {
      classe: "02_ALERTA_FORTE_SEM_TRANSITO",
      prioridade: "alta",
      fila: perfilEmpresarial ? 2 : 3,
      acaoRecomendada: perfilEmpresarial
        ? "Verificar andamento, decisao, recurso e transito."
        : "Separar orgao/unidade/indefinido de empresa privada e validar regra.",
      motivos,
      flags,
      ruleVersion: RULE_VERSION
    };
  }

  if (flags.tem_julgamento_sem_classificacao) {
    motivos.push("Julgamento localizado em categoria ambigua ou dicionario ainda insuficiente.");
    return {
      classe: "03_REVISAO_CLASSIFICACAO_AMBIGUA",
      prioridade: "media",
      fila: 4,
      acaoRecomendada: "Revisao orientada por dicionario de julgamento.",
      motivos,
      flags,
      ruleVersion: RULE_VERSION
    };
  }

  const favorableWithTransit = input.julgamentos.some((item) => {
    const text = normalizeText(item.descricao);
    return Boolean(item.dataFimTransitoJulgado) && containsAny(text, favoravelTermos);
  });

  if (favorableWithTransit) {
    motivos.push("Julgamento aparentemente favoravel com transito localizado.");
    return {
      classe: "05_APARENTEMENTE_FAVORAVEL_COM_TRANSITO",
      prioridade: "baixa",
      fila: 6,
      acaoRecomendada: "Candidato a automacao futura somente apos validacao.",
      motivos,
      flags,
      ruleVersion: RULE_VERSION
    };
  }

  const tipos = input.tiposProcesso.map(normalizeText);
  const previdenciarioOuPessoal = tipos.some((item) => containsAny(item, previdenciarioPessoalTermos));
  const perfilEmpresarial = flags.tem_contratado || flags.tem_responsavel || flags.tem_consorciado;

  if (flags.tem_sem_julgamento_localizado && (!previdenciarioOuPessoal || perfilEmpresarial || flags.tem_indefinido)) {
    motivos.push("Processo localizado sem julgamento suficiente pela trilha atual.");
    return {
      classe: "04_REVISAO_SEM_JULGAMENTO_RELEVANTE",
      prioridade: "media",
      fila: 5,
      acaoRecomendada: "Buscar trilha alternativa e validar andamento.",
      motivos,
      flags,
      ruleVersion: RULE_VERSION
    };
  }

  motivos.push(judgmentTexts.some(Boolean) ? "Nao caiu nas regras conservadoras anteriores." : "Vinculo residual sem alerta forte pela regra atual.");
  return {
    classe: "09_BAIXA_RELEVANCIA_OU_RESIDUAL",
    prioridade: "baixa",
    fila: 6,
    acaoRecomendada: "Manter em baixa prioridade preliminar e validar em amostra.",
    motivos,
    flags,
    ruleVersion: RULE_VERSION
  };
}
