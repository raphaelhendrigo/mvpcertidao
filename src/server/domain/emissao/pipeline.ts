/**
 * DECISÃO DA EMISSÃO POR CNPJ (regra 2026.10.07-emissao-cnpj-1, ADR-025). PURA.
 *
 * Ordem, do mais grave para o menos grave:
 *   1. Receita não encontrou / indisponível       → não emite (RFB_*), falha fechada;
 *   2. fonte do eTCM indisponível                 → ABSTER;
 *   3. vínculo estruturado como interessado        → NAO_EMITIR (consta), mesmo com situação não ativa;
 *   4. situação na Receita não ativa               → revisão humana (RFB_SITUACAO_NAO_ATIVA);
 *   5. candidatos da busca ampliada                → ABSTER_SANEAMENTO (nada é emitido até um revisor decidir);
 *   6. cadastro pela raiz sem vínculo aplicável    → EMITIR (com conferência no piloto);
 *   7. nada pela raiz e nada por nome:
 *        política EMITIR_COM_RFB_E_BUSCA_AMPLIADA  → ELEGIVEL_COM_CONFERENCIA (classe nova);
 *        qualquer outra política                   → ABSTER (padrão do código).
 *
 * "Não localizei o cadastro" não prova "não há processo" (noEntityMatchPolicy):
 * a classe nova só existe com a Receita confirmando a PJ, a busca forte vazia,
 * a busca ampliada vazia e uma pessoa conferindo — e a certidão declara a
 * cobertura e a data de corte.
 */
import type { NoEntityMatchPolicy } from "../services/noEntityMatchPolicy";
import { NO_ENTITY_MATCH_POLICY_VERSION_EMISSAO } from "../services/noEntityMatchPolicy";
import { compararRazaoSocial } from "../services/cnpjReceitaService";
import { AMPLIADA_RULE_VERSION, type CriterioNome } from "./nomes";
import { RFB_EMISSAO_RULE_VERSION, type EvidenciaReceita } from "./receita";

export const EMISSAO_RULE_VERSION = "2026.10.07-emissao-cnpj-1";

export type TipoCadastroEtcm = "PJ" | "PF_SEM_CPF" | "SEM_TIPO";

export type CadastroForte = {
  codPessoa: number;
  origem: "RAIZ_CNPJ" | "VINCULO_SANEAMENTO" | "CONSOLIDACAO_HUMANA";
  tipo: TipoCadastroEtcm;
  cnpj: string | null;
  nome: string | null;
  razaoSocial: string | null;
};

export type ProcessosForte = {
  incluidos: number;
  excluidosAdministrativos: number;
  excluidosAposentadoriaPensao: number;
  sigilosos: number;
  anteriores1986: number;
};

export type FonteCandidato =
  | "RAZAO_SOCIAL_RFB"
  | "NOME_FANTASIA_RFB"
  | "FANTASIA_MESMA_RAIZ_RFB"
  | "NOME_CORRIGIDO_CONSOLIDACAO"
  | "GRUPO_CONSOLIDACAO_ETCM"
  /** Mesma raiz do CNPJ consultado, mas CNPJ inválido no cadastro: sanear antes (respostas 17-20). */
  | "RAIZ_CNPJ_INVALIDO";

export type CandidatoAmpliada = {
  codPessoa: number;
  tipo: TipoCadastroEtcm;
  cnpj: string | null;
  cnpjValido: boolean;
  nome: string | null;
  motivo: "CADASTRO_SEM_CNPJ" | "CNPJ_INVALIDO" | "OUTRO_CNPJ" | "GRUPO_CONSOLIDACAO";
  achados: Array<{
    fonte: FonteCandidato;
    criterio: CriterioNome | "MEMBRO_DO_GRUPO" | "MESMA_RAIZ";
    /** Campo do cadastro que coincidiu, termos em comum e igualdade exata (com sufixo). */
    campoCadastro?: "RAZAO_SOCIAL" | "NOME";
    termosComuns?: string[];
    exata?: boolean;
  }>;
  processosIncluidos: number;
  /** Primeira e última autuação dos processos aplicáveis (recorte v2); sem número de processo. */
  processosDatas?: { primeira: string | null; ultima: string | null } | null;
  /** Nível de evidência pela regra de ordenação versionada (menor = mais forte). */
  evidencia?: { nivel: number; rotulo: string; versao: string };
};

export type FonteEtcmEstado = {
  disponivel: boolean;
  id: string | null;
  /** Último registro evidenciado na réplica (máxima autuação/alteração), AAAA-MM-DD. */
  dataCorte: string | null;
  coletadoEm: string | null;
  motivo?: string;
};

export type Cobertura = {
  pesquisado: string[];
  naoPesquisado: string[];
  dataCorteEtcm: string | null;
  fonteEtcmId: string | null;
  dataReferenciaRfb: string | null;
  cadastrosPorRaiz: number;
  candidatosPorNome: number;
  descartadosPorDecisaoHumana: number;
  publicacoesLegadasVigentes: number;
};

export type EntradaDecisao = {
  receita: EvidenciaReceita;
  fonteEtcm: FonteEtcmEstado;
  forte: { cadastros: CadastroForte[]; processos: ProcessosForte };
  ampliada: { executada: boolean; candidatos: CandidatoAmpliada[] };
  cobertura: Cobertura;
  config: {
    politica: NoEntityMatchPolicy;
    conferenciaCadastroEncontrado: boolean;
    semCadastroAutomatica: boolean;
    toleranciaDias: number;
  };
  agora: Date;
};

export type DesfechoEmissao =
  | "NAO_EMITIR"
  | "EMITIR"
  | "ELEGIVEL_COM_CONFERENCIA"
  | "ABSTER_SANEAMENTO"
  | "ABSTER"
  | "RFB_NAO_ENCONTRADO"
  | "RFB_INDISPONIVEL"
  | "RFB_SITUACAO_NAO_ATIVA";

export type ClasseEmissao =
  | "PJ_CONSTA_PROCESSO_INTERESSADA"
  | "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA"
  | "PJ_SEM_CADASTRO_ETCM_RFB_CONFIRMADA"
  | "PJ_CANDIDATOS_EXIGEM_SANEAMENTO"
  | "PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO"
  | "PJ_FONTE_ETCM_INDISPONIVEL"
  | "PJ_RFB_NAO_ENCONTRADO"
  | "PJ_RFB_INDISPONIVEL"
  | "PJ_RFB_SITUACAO_NAO_ATIVA";

export type ItemChecklist = { id: string; texto: string };

export type ModeloMinuta = "NAO_CONSTA_CADASTRO_LOCALIZADO" | "NAO_CONSTA_SEM_CADASTRO_RFB";

export type DecisaoEmissao = {
  desfecho: DesfechoEmissao;
  classe: ClasseEmissao;
  /** Desfechos que podem virar minuta (depois da conferência, quando exigida). */
  emissivel: boolean;
  exigeConferencia: boolean;
  checklist: ItemChecklist[];
  modelo: ModeloMinuta | null;
  trechoDescoberto: { dataCorte: string; dias: number } | null;
  motivos: string[];
  avisos: string[];
  versoes: { emissao: string; rfb: string; ampliada: string; politica: string; politicaVersao: string };
};

const dataBr = (iso: string | null) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "data nao informada");

export function diasDesde(dataIso: string, agora: Date): number {
  return Math.max(0, Math.floor((agora.getTime() - Date.parse(`${dataIso.slice(0, 10)}T23:59:59Z`)) / 86_400_000));
}

export function decidirEmissao(e: EntradaDecisao): DecisaoEmissao {
  const motivos: string[] = [];
  const avisos: string[] = [...e.receita.avisos];
  const versoes = {
    emissao: EMISSAO_RULE_VERSION,
    rfb: RFB_EMISSAO_RULE_VERSION,
    ampliada: AMPLIADA_RULE_VERSION,
    politica: e.config.politica,
    politicaVersao: NO_ENTITY_MATCH_POLICY_VERSION_EMISSAO
  };
  const final = (d: Omit<DecisaoEmissao, "motivos" | "avisos" | "versoes" | "trechoDescoberto" | "checklist" | "modelo"> &
    Partial<Pick<DecisaoEmissao, "trechoDescoberto" | "checklist" | "modelo">>): DecisaoEmissao => ({
    trechoDescoberto: null,
    checklist: [],
    modelo: null,
    ...d,
    motivos,
    avisos,
    versoes
  });

  // 1. Receita é pré-requisito.
  if (e.receita.status === "RFB_NAO_ENCONTRADO") {
    motivos.push("CNPJ nao encontrado na Receita Federal; confira a digitacao.");
    return final({ desfecho: "RFB_NAO_ENCONTRADO", classe: "PJ_RFB_NAO_ENCONTRADO", emissivel: false, exigeConferencia: false });
  }
  if (e.receita.status === "RFB_INDISPONIVEL") {
    motivos.push("Sem validacao na Receita Federal nao ha emissao (falha fechada).");
    return final({ desfecho: "RFB_INDISPONIVEL", classe: "PJ_RFB_INDISPONIVEL", emissivel: false, exigeConferencia: false });
  }

  // 2. Base do eTCM.
  if (!e.fonteEtcm.disponivel || !e.fonteEtcm.dataCorte) {
    motivos.push(`Base do eTCM para a emissao indisponivel (${e.fonteEtcm.motivo ?? "sem recorte carregado"}); abstencao.`);
    return final({ desfecho: "ABSTER", classe: "PJ_FONTE_ETCM_INDISPONIVEL", emissivel: false, exigeConferencia: false });
  }
  const dias = diasDesde(e.fonteEtcm.dataCorte, e.agora);
  const trechoDescoberto = dias > e.config.toleranciaDias ? { dataCorte: e.fonteEtcm.dataCorte, dias } : null;
  if (trechoDescoberto) {
    avisos.push(
      `TRECHO DESCOBERTO: a base replicada do eTCM tem registros ate ${dataBr(trechoDescoberto.dataCorte)} (${dias} dias). ` +
        "Processos autuados depois disso nao estao nela; a conferencia humana deve cobrir o periodo no eTCM de producao."
    );
  }

  const p = e.forte.processos;
  const cadastros = e.forte.cadastros;

  // 3. Vínculo estruturado como interessado: consta.
  if (p.incluidos > 0) {
    motivos.push(
      `Ha ${p.incluidos} processo(s) de controle externo com a requerente (raiz do CNPJ e cadastros vinculados) como interessada.` +
        (p.sigilosos > 0 ? ` Inclui ${p.sigilosos} sigiloso(s), sem exposicao de identificadores.` : "")
    );
    return final({ desfecho: "NAO_EMITIR", classe: "PJ_CONSTA_PROCESSO_INTERESSADA", emissivel: false, exigeConferencia: false, trechoDescoberto });
  }

  // 4. Situação não ativa: revisão humana (regra definitiva pendente com a CP).
  if (e.receita.status === "RFB_SITUACAO_NAO_ATIVA") {
    motivos.push("Situacao cadastral nao ativa na Receita Federal: nao emite automaticamente; revisao humana com a situacao e a data visiveis.");
    return final({ desfecho: "RFB_SITUACAO_NAO_ATIVA", classe: "PJ_RFB_SITUACAO_NAO_ATIVA", emissivel: false, exigeConferencia: true, trechoDescoberto });
  }

  // 5. Candidatos por nome/grupo: saneamento antes de qualquer emissão.
  if (e.ampliada.candidatos.length > 0) {
    const comProcesso = e.ampliada.candidatos.filter((c) => c.processosIncluidos > 0).length;
    motivos.push(
      `A busca ampliada encontrou ${e.ampliada.candidatos.length} cadastro(s) candidato(s) (sem CNPJ, CNPJ invalido, outro CNPJ ou grupo de consolidacao)` +
        (comProcesso ? `, ${comProcesso} com processo como interessado` : "") +
        ". Nada e emitido ate um revisor decidir se e a mesma pessoa juridica."
    );
    return final({ desfecho: "ABSTER_SANEAMENTO", classe: "PJ_CANDIDATOS_EXIGEM_SANEAMENTO", emissivel: false, exigeConferencia: false, trechoDescoberto });
  }

  const checklist: ItemChecklist[] = [
    {
      id: "RFB_CONFERIDA",
      texto: `Conferi os dados da Receita Federal (situacao, razao social, data de abertura) e a natureza da fonte (${e.receita.fonteUsada?.natureza ?? "-"}).`
    }
  ];
  let exigeConferencia = e.receita.exigeConferencia;
  if (e.receita.status === "RFB_ESPELHO") {
    checklist.push({ id: "ESPELHO_COMPROVANTE", texto: "O dado veio de espelho de terceiro: conferi no comprovante de inscricao emitido pela Receita Federal." });
  }
  if (trechoDescoberto) {
    exigeConferencia = true;
    checklist.push({
      id: "TRECHO_DESCOBERTO",
      texto: `Conferi no eTCM de producao, pelo CNPJ (raiz) e pela razao social/nome fantasia, o periodo posterior a ${dataBr(trechoDescoberto.dataCorte)}.`
    });
  }
  if (e.cobertura.publicacoesLegadasVigentes > 0) {
    exigeConferencia = true;
    avisos.push(`Ha ${e.cobertura.publicacoesLegadasVigentes} publicacao(oes) vigente(s) da curadoria legada nao integradas a emissao.`);
    checklist.push({ id: "PUBLICACOES_LEGADAS", texto: "Conferi as publicacoes vigentes da curadoria legada para esta pessoa juridica." });
  }
  checklist.push({ id: "COBERTURA_LIDA", texto: "Li a cobertura declarada, inclusive as fontes nao pesquisadas (Texto no Arquivo e Visoes)." });

  // 6. Cadastro localizado sem vínculo aplicável.
  if (cadastros.length > 0) {
    const divergente = compararRazaoSocial(e.receita.registro?.razaoSocial ?? null, cadastros.flatMap((c) => [c.razaoSocial ?? "", c.nome ?? ""]));
    if (divergente === true) {
      exigeConferencia = true;
      avisos.push("A razao social da Receita Federal difere do nome no cadastro do eTCM; a da Receita prevalece no texto (respostas 9-10 e 21 da CP).");
      checklist.push({ id: "RAZAO_DIVERGENTE", texto: "Conferi que a razao social da Receita e o nome no eTCM sao da mesma pessoa juridica." });
    }
    checklist.push({ id: "CADASTROS_CONFERIDOS", texto: "Conferi que os cadastros localizados pela raiz pertencem a requerente e nao tem processo como interessada." });
    motivos.push(`${cadastros.length} cadastro(s) localizado(s) pela raiz do CNPJ ou por vinculo humano, sem processo de controle externo como interessado.`);
    return final({
      desfecho: "EMITIR",
      classe: "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA",
      emissivel: true,
      exigeConferencia: exigeConferencia || e.config.conferenciaCadastroEncontrado,
      checklist,
      modelo: "NAO_CONSTA_CADASTRO_LOCALIZADO",
      trechoDescoberto
    });
  }

  // 7. Sem cadastro e sem candidato.
  if (e.config.politica !== "EMITIR_COM_RFB_E_BUSCA_AMPLIADA") {
    motivos.push(
      "Nenhum cadastro pela raiz e nenhum candidato por nome. A politica vigente (" +
        e.config.politica +
        ") nao trata ausencia de cadastro como ausencia de processo: abstencao com revisao humana."
    );
    return final({ desfecho: "ABSTER", classe: "PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO", emissivel: false, exigeConferencia: false, trechoDescoberto });
  }
  checklist.splice(checklist.length - 1, 0, {
    id: "SEM_CADASTRO_PRODUCAO",
    texto: "Conferi no eTCM de producao que nao ha cadastro pela raiz do CNPJ nem pela razao social ou nome fantasia da Receita."
  });
  motivos.push(
    "CNPJ confirmado na Receita Federal; 0 cadastros pela raiz no eTCM; 0 candidatos pela razao social e pelo nome fantasia. " +
      `Classe PJ_SEM_CADASTRO_ETCM_RFB_CONFIRMADA (politica ${NO_ENTITY_MATCH_POLICY_VERSION_EMISSAO}).`
  );
  return final({
    desfecho: "ELEGIVEL_COM_CONFERENCIA",
    classe: "PJ_SEM_CADASTRO_ETCM_RFB_CONFIRMADA",
    emissivel: true,
    exigeConferencia: exigeConferencia || !e.config.semCadastroAutomatica,
    checklist,
    modelo: "NAO_CONSTA_SEM_CADASTRO_RFB",
    trechoDescoberto
  });
}

/** Itens do checklist que o servidor exige marcados na conferência. */
export function checklistCompleto(exigido: ItemChecklist[], marcados: string[]): { completo: boolean; faltando: string[] } {
  const faltando = exigido.map((i) => i.id).filter((id) => !marcados.includes(id));
  return { completo: faltando.length === 0, faltando };
}
