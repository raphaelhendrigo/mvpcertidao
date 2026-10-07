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

export type NoEntityMatchPolicy = "ABSTER" | "COMPAT_NADA_CONSTA" | "EMITIR_COM_RFB_E_BUSCA_AMPLIADA";

/** Versão da regra, para auditoria e reprodutibilidade científica. */
export const NO_ENTITY_MATCH_POLICY_VERSION = "no-entity-match-1.0.0";

/**
 * Versão da política ESTREITA da emissão por CNPJ (ADR-025): só a tela
 * autenticada de emissão a aplica, e só quando há (1) CNPJ confirmado na
 * Receita Federal, (2) busca forte sem cadastro e (3) busca ampliada por
 * razão social/nome fantasia sem candidato. Mesmo assim a classe resultante
 * (PJ_SEM_CADASTRO_ETCM_RFB_CONFIRMADA) exige conferência humana.
 */
export const NO_ENTITY_MATCH_POLICY_VERSION_EMISSAO = "no-entity-match-2.0.0";

/** Justificativa mínima para ligar a política da emissão (falha na inicialização sem ela). */
export const JUSTIFICATIVA_MINIMA_POLITICA_EMISSAO = 20;

/**
 * Resolve a política a partir do ambiente.
 *
 * `ABSTER` é o padrão **em qualquer ambiente**. `COMPAT_NADA_CONSTA` exige o
 * valor exato e explícito — não há como cair nele por omissão, erro de digitação
 * ou variável vazia.
 */
export function resolveNoEntityMatchPolicy(bruto: string | null | undefined): NoEntityMatchPolicy {
  const v = (bruto ?? "").trim().toUpperCase();
  if (v === "COMPAT_NADA_CONSTA") return "COMPAT_NADA_CONSTA";
  if (v === "EMITIR_COM_RFB_E_BUSCA_AMPLIADA") return "EMITIR_COM_RFB_E_BUSCA_AMPLIADA";
  return "ABSTER";
}

/**
 * Guarda de INICIALIZAÇÃO: a política da emissão sem justificativa
 * institucional registrada é configuração inválida. Devolve a mensagem de
 * recusa, ou `null` quando a configuração é aceitável.
 */
export function recusaDaPoliticaNaInicializacao(policy: NoEntityMatchPolicy, justificativa: string | null | undefined): string | null {
  if (policy !== "EMITIR_COM_RFB_E_BUSCA_AMPLIADA") return null;
  if ((justificativa ?? "").trim().length < JUSTIFICATIVA_MINIMA_POLITICA_EMISSAO) {
    return (
      "NO_ENTITY_MATCH_POLICY=EMITIR_COM_RFB_E_BUSCA_AMPLIADA exige NO_ENTITY_MATCH_JUSTIFICATIVA " +
      `(decisao, precedente e ADR; minimo de ${JUSTIFICATIVA_MINIMA_POLITICA_EMISSAO} caracteres).`
    );
  }
  return null;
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

  // A politica da emissao NAO vale fora do pipeline de emissao: a consulta
  // generica nao tem a validacao obrigatoria na Receita nem a busca ampliada
  // por razao social e nome fantasia. Aqui ela se comporta como ABSTER.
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

  const motivos = motivosDaAbstencao(params.criterio);
  if (params.policy === "EMITIR_COM_RFB_E_BUSCA_AMPLIADA") {
    motivos.push(
      "A politica EMITIR_COM_RFB_E_BUSCA_AMPLIADA so se aplica na tela autenticada de emissao por CNPJ " +
        "(validacao obrigatoria na Receita Federal e busca ampliada); nesta consulta o resultado e abstencao."
    );
  }
  return {
    ...base,
    classe: "PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO",
    podeGerarPrevia: false,
    requerValidacaoManual: true,
    modeloCertidao: null,
    decisao: "ABSTER",
    motivos,
    encaminhamento: ENCAMINHAMENTO_ABSTENCAO
  };
}
