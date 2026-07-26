/**
 * POLÍTICA PARA ENTIDADE NÃO LOCALIZADA (Fase 3).
 *
 * ## O problema científico
 *
 * O MVP tratava "cadastro não localizado" como prova de "não há processo":
 *
 *     !cadastroEncontrado → PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA → EMITIR
 *
 * O raciocínio é **inválido** numa base histórica. Ausência de *match* prova, no
 * máximo, que a **busca** não estabeleceu a identidade — não que a entidade não
 * exista nem que não tenha processos. Numa base sujeita a:
 *
 *   - cadastro de PJ **sem CNPJ** (a maioria, conforme o perfilamento do projeto);
 *   - **duplicidade** de `cod_pessoa` para o mesmo CNPJ;
 *   - **aliases** e variações de razão social;
 *   - **consolidação incompleta** de pessoas;
 *   - vínculos **migrados incorretamente**;
 *   - cadastro **apenas pelo nome**;
 *   - **cobertura temporal parcial** (corte de migração);
 *
 * ...a hipótese "não achei ⇒ não existe" confunde **falha de identificação** com
 * **ausência de fato**. É um falso negativo, e falso negativo é justamente o erro
 * que uma certidão negativa não pode cometer.
 *
 * ## Duas classes, dois fenômenos
 *
 * Usar a mesma classe para "não localizei a entidade" e para "localizei a
 * entidade e ela não tem processos" apaga a diferença entre **não saber** e
 * **saber que não**. São situações epistemicamente distintas e passam a ter
 * classes distintas.
 *
 * ## Compatibilidade
 *
 * O comportamento anterior nasceu de um precedente real (expediente 006797/2026)
 * e não é descartado em silêncio: continua disponível em
 * `COMPAT_NADA_CONSTA`, mas **nunca por padrão** e sempre marcado como regra de
 * compatibilidade, com registro em auditoria.
 */

export type NoEntityMatchPolicy = "ABSTER" | "COMPAT_NADA_CONSTA";

/** Versão da regra, para auditoria e reprodutibilidade científica. */
export const NO_ENTITY_MATCH_POLICY_VERSION = "no-entity-match-1.0.0";

/**
 * Resolve a política a partir do ambiente.
 *
 * `ABSTER` é o padrão **em qualquer ambiente**. `COMPAT_NADA_CONSTA` exige o
 * valor exato e explícito — não há como cair nele por omissão, erro de digitação
 * ou variável vazia.
 */
export function resolveNoEntityMatchPolicy(bruto: string | null | undefined): NoEntityMatchPolicy {
  return (bruto ?? "").trim().toUpperCase() === "COMPAT_NADA_CONSTA" ? "COMPAT_NADA_CONSTA" : "ABSTER";
}

/** true quando a política em vigor é a de compatibilidade (precisa ser sinalizada). */
export function ehCompatibilidade(policy: NoEntityMatchPolicy): boolean {
  return policy === "COMPAT_NADA_CONSTA";
}

export type CriterioBusca = "CNPJ" | "NOME" | "CNPJ_NOME" | null;

/**
 * Texto que acompanha a abstenção. Explica **por que** não se pode afirmar
 * ausência — o consulente precisa entender que o resultado não é um "nada
 * consta" disfarçado.
 */
export function motivosDaAbstencao(criterio: CriterioBusca): string[] {
  const oQueFalhou =
    criterio === "CNPJ"
      ? "O CNPJ informado nao foi localizado no cadastro de pessoa juridica."
      : criterio === "NOME"
        ? "O nome/razao social informado nao foi localizado no cadastro de pessoas."
        : criterio === "CNPJ_NOME"
          ? "Nem o CNPJ nem o nome/razao social informados foram localizados no cadastro de pessoas."
          : "Nao foi possivel estabelecer a identidade da pessoa juridica consultada.";

  return [
    oQueFalhou,
    "A IDENTIDADE DA PESSOA JURIDICA NAO FOI ESTABELECIDA. Nao localizar o cadastro " +
      "NAO comprova ausencia de processo: significa que a busca nao conseguiu identificar " +
      "a entidade na base consultada.",
    "A base historica admite cadastro de pessoa juridica SEM CNPJ, duplicidade de codigo " +
      "de pessoa, variacoes de razao social, consolidacao incompleta e vinculos migrados " +
      "de forma incorreta. Qualquer um desses casos produz 'nao encontrado' para uma " +
      "entidade que EXISTE e pode ter processos.",
    "Por isso o resultado e ABSTENCAO, com encaminhamento a revisao humana: um servidor " +
      "deve confirmar a identidade por outros meios antes de qualquer afirmacao negativa."
  ];
}

/** Encaminhamento operacional apresentado ao consulente. */
export const ENCAMINHAMENTO_ABSTENCAO =
  "Encaminhar a revisao humana: confirmar a identidade da pessoa juridica (CNPJ, razao " +
  "social, nomes anteriores, codigo de pessoa) antes de emitir qualquer certidao.";

/** Aviso obrigatório quando a política de compatibilidade estiver em uso. */
export const AVISO_COMPATIBILIDADE =
  "REGRA DE COMPATIBILIDADE ATIVA (NO_ENTITY_MATCH_POLICY=COMPAT_NADA_CONSTA): a ausencia " +
  "de cadastro esta sendo tratada como ausencia de processo, reproduzindo o comportamento " +
  "anterior do MVP. Cobertura PARCIAL: o resultado nao comprova inexistencia de processo. " +
  "MVP sem validade oficial.";

export type DecisaoEntidadeNaoLocalizada = {
  policy: NoEntityMatchPolicy;
  policyVersion: string;
  classe: "PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO" | "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA";
  podeGerarPrevia: boolean;
  requerValidacaoManual: boolean;
  /** `null` quando a decisão é ABSTER: não existe modelo de certidão para abstenção. */
  modeloCertidao: null | "NADA_CONSTA";
  decisao: "ABSTER" | "EMITIR";
  motivos: string[];
  /** Presente somente na política de compatibilidade. */
  avisoCompatibilidade?: string;
  encaminhamento?: string;
};

/**
 * Decide o desfecho quando a entidade não foi localizada. PURA.
 *
 * `justificativaInstitucional` só é usada (e exigida) na compatibilidade: ativar
 * a regra antiga sem registrar quem a autorizou e por quê tornaria a decisão
 * irrastreável.
 */
export function decidirEntidadeNaoLocalizada(params: {
  policy: NoEntityMatchPolicy;
  criterio: CriterioBusca;
  justificativaInstitucional?: string;
}): DecisaoEntidadeNaoLocalizada {
  const base = {
    policy: params.policy,
    policyVersion: NO_ENTITY_MATCH_POLICY_VERSION
  };

  if (params.policy === "COMPAT_NADA_CONSTA") {
    const justificativa =
      params.justificativaInstitucional?.trim() ||
      "(justificativa institucional NAO informada — registrar antes de uso)";
    return {
      ...base,
      classe: "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA",
      podeGerarPrevia: true,
      requerValidacaoManual: false,
      modeloCertidao: "NADA_CONSTA",
      decisao: "EMITIR",
      motivos: [
        "Cadastro nao localizado; por regra de COMPATIBILIDADE, tratado como ausencia de " +
          "processo autuado tendo a requerente como interessada.",
        `Justificativa institucional: ${justificativa}`,
        AVISO_COMPATIBILIDADE
      ],
      avisoCompatibilidade: AVISO_COMPATIBILIDADE
    };
  }

  return {
    ...base,
    classe: "PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO",
    podeGerarPrevia: false,
    requerValidacaoManual: true,
    modeloCertidao: null,
    decisao: "ABSTER",
    motivos: motivosDaAbstencao(params.criterio),
    encaminhamento: ENCAMINHAMENTO_ABSTENCAO
  };
}
