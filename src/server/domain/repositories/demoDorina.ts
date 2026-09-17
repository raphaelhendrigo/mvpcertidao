import type { ConsolidacaoExpansao } from "../saneamento/pessoaConsolidationRepository";
import type {
  CnpjAggregateData,
  CnpjCadastro,
  CnpjDecisionFacts,
  CnpjProcessLink,
  PjBuscaChaves
} from "./cnpjRepository";
import {
  expandCommonAbbreviations,
  normalizePessoaJuridicaName
} from "../saneamento/pessoaJuridicaNameNormalizer";
import { normalizarOpcoesBuscaPessoaJuridica } from "../saneamento/pessoaJuridicaSearchTerms";

/**
 * Caso de validacao/golden test da FUNDACAO DORINA NOWILL PARA CEGOS
 * reproduzido no MODO DEMONSTRACAO (dados ficticios, apenas a estrutura do
 * problema real e preservada):
 *
 * - 4 cadastros (cod_pessoa) para a mesma PJ: 1 validado com CNPJ e 3 legados
 *   sem CNPJ, sendo 1 grafado com a abreviacao "P/" no lugar de "PARA";
 * - 36 processos alcancaveis por CNPJ + nome exato/normalizado ("busca
 *   simples") e 1 processo adicional alcancavel apenas pela variante de
 *   abreviacao OU pela consolidacao de pessoas => TOTAL ESPERADO: 37;
 * - grupo de consolidacao com status "Solicitado" (como na tela legada do
 *   eTCM em 2026-07: a consolidacao foi pedida mas ainda nao processada).
 *
 * Numeros de processo sao FICTICIOS (faixa TC/93xxxx). Nao ha dado pessoal.
 */

export const DEMO_DORINA_CNPJ = "60507100000130";

export const DEMO_DORINA_COD_PESSOA_PRINCIPAL = 900001;
export const DEMO_DORINA_COD_PESSOAS_LEGADOS = [900002, 900003];
export const DEMO_DORINA_COD_PESSOA_ABREVIADO = 900004;

const NOME_VALIDADO = "FUNDACAO DORINA NOWILL PARA CEGOS";
const NOME_ACENTUADO = "FUNDAÇÃO DORINA NOWILL PARA CEGOS";
const NOME_LEGADO = "FUNDACAO DORINA NOWILL PARA CEGOS - CADASTRO LEGADO";
const NOME_ABREVIADO = "FUNDACAO DORINA NOWILL P/ CEGOS";

/** Total de processos por cadastro (6 + 15 + 15 + 1 = 37). */
const PROCESSOS_POR_PESSOA: Record<number, number> = {
  [DEMO_DORINA_COD_PESSOA_PRINCIPAL]: 6,
  900002: 15,
  900003: 15,
  [DEMO_DORINA_COD_PESSOA_ABREVIADO]: 1
};

export function isDemoDorinaChaves(chaves: PjBuscaChaves): boolean {
  if (chaves.cnpj === DEMO_DORINA_CNPJ) return true;
  const nome = (chaves.nome ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase();
  return nome.includes("DORINA");
}

function grupoConsolidacaoDemo(codPessoasEncontrados: number[]): ConsolidacaoExpansao {
  const grupo = new Set([
    DEMO_DORINA_COD_PESSOA_PRINCIPAL,
    ...DEMO_DORINA_COD_PESSOAS_LEGADOS,
    DEMO_DORINA_COD_PESSOA_ABREVIADO
  ]);
  const encontrados = new Set(codPessoasEncontrados);
  return {
    origem: "demo",
    disponivel: true,
    codPessoasAdicionais: [...grupo].filter((cod) => !encontrados.has(cod)),
    grupos: [
      {
        codConsolidacao: 999001,
        codPessoaPrincipal: DEMO_DORINA_COD_PESSOA_PRINCIPAL,
        codPessoasSubstituidas: [...DEMO_DORINA_COD_PESSOAS_LEGADOS, DEMO_DORINA_COD_PESSOA_ABREVIADO],
        status: "Solicitado"
      }
    ],
    aviso:
      "Grupo de consolidacao de pessoas com status 'Solicitado' (ainda nao processado no eTCM); os processos seguem espalhados pelos cod_pessoa antigos."
  };
}

function linksDaPessoa(codPessoa: number, quantidade: number, baseNumero: number): CnpjProcessLink[] {
  return Array.from({ length: quantidade }, (_, index) => {
    const numero = baseNumero + index;
    const codProcesso = `TC/${String(numero).padStart(6, "0")}/2019`;
    return {
      codPessoa,
      codProcesso,
      numeroProcesso: codProcesso,
      processoNumero: numero,
      processoAno: 2019,
      codProtocolo: 80_000 + numero,
      codTipoProcesso: 12,
      tipoProcessoSigla: "TC",
      tipoProcessoNome: "Contrato",
      codCompetencia: 1,
      competenciaDescricao: "Controle Externo",
      codNivelSigilo: null,
      codSituacao: 4,
      codTipoInteressado: 1,
      tipoInteressadoDescricao: "Interessado",
      codTipoQualificacao: 2,
      tipoQualificacaoDescricao: "Contratado"
    };
  });
}

function contemVarianteAbreviada(chaves: PjBuscaChaves): boolean {
  const candidatos = [chaves.nome ?? "", ...(chaves.nomeVariantes ?? [])];
  return candidatos.some((valor) => valor.toUpperCase().includes("P/"));
}

/**
 * Monta o agregado demo do caso Dorina respeitando as chaves informadas:
 * - somente CNPJ: acha 1 cadastro direto; os demais chegam via consolidacao;
 * - nome com "PARA" SEM variantes: acha 3 cadastros por nome (36 processos)
 *   — e a "busca simples" que motivou o caso 36 x 37;
 * - nome com variantes de abreviacao (ou digitado com "P/"): alcanca tambem o
 *   cadastro "P/ CEGOS" (37 processos).
 */
export function getDemoDorinaAggregate(chaves: PjBuscaChaves): CnpjAggregateData {
  const opcoes = normalizarOpcoesBuscaPessoaJuridica(chaves.nome, chaves.opcoesBusca);
  const usaCnpj = chaves.cnpj === DEMO_DORINA_CNPJ;
  const usaNome = Boolean(chaves.nome);
  const nomeConsultaCanonico = expandCommonAbbreviations(normalizePessoaJuridicaName(chaves.nome ?? ""));
  const matchTermos = (nome: string) => {
    if (opcoes.modoExato || opcoes.termos.length === 0) return false;
    const canonico = expandCommonAbbreviations(normalizePessoaJuridicaName(nome));
    if (opcoes.exceto.some((termo) => canonico.includes(termo))) return false;
    return opcoes.operadorTermos === "E"
      ? opcoes.termos.every((termo) => canonico.includes(termo))
      : opcoes.termos.some((termo) => canonico.includes(termo));
  };
  const exactMatch = (nome: string) =>
    opcoes.modoExato && expandCommonAbbreviations(normalizePessoaJuridicaName(nome)) === nomeConsultaCanonico;
  const termosFlag = (nome: string) => matchTermos(nome);
  const alcancaAbreviado = usaNome && !opcoes.modoExato && (contemVarianteAbreviada(chaves) || termosFlag(NOME_ABREVIADO));

  const cadastro: CnpjCadastro[] = [];
  if (usaCnpj || (usaNome && (!opcoes.modoExato || exactMatch(NOME_VALIDADO)))) {
    cadastro.push({
      codPessoa: DEMO_DORINA_COD_PESSOA_PRINCIPAL,
      cnpj: "60.507.100/0001-30",
      nome: NOME_VALIDADO,
      matchPorCnpj: usaCnpj,
      matchPorNome: usaNome && !opcoes.modoExato,
      matchPorNomeExato: exactMatch(NOME_VALIDADO),
      matchPorNomeVariante: false,
      matchPorTermosE: termosFlag(NOME_VALIDADO) && opcoes.operadorTermos === "E",
      matchPorTermosOu: termosFlag(NOME_VALIDADO) && opcoes.operadorTermos === "OU",
      viaConsolidacao: false
    });
  }
  if (usaNome && !opcoes.modoExato) {
    cadastro.push(
      {
        codPessoa: 900002,
        cnpj: null,
        nome: NOME_ACENTUADO,
        matchPorCnpj: false,
        matchPorNome: true,
        matchPorNomeExato: false,
        matchPorNomeVariante: false,
        matchPorTermosE: termosFlag(NOME_ACENTUADO) && opcoes.operadorTermos === "E",
        matchPorTermosOu: termosFlag(NOME_ACENTUADO) && opcoes.operadorTermos === "OU",
        viaConsolidacao: false
      },
      {
        codPessoa: 900003,
        cnpj: null,
        nome: NOME_LEGADO,
        matchPorCnpj: false,
        matchPorNome: true,
        matchPorNomeExato: false,
        matchPorNomeVariante: false,
        matchPorTermosE: termosFlag(NOME_LEGADO) && opcoes.operadorTermos === "E",
        matchPorTermosOu: termosFlag(NOME_LEGADO) && opcoes.operadorTermos === "OU",
        viaConsolidacao: false
      }
    );
  }
  if (alcancaAbreviado) {
    cadastro.push({
      codPessoa: DEMO_DORINA_COD_PESSOA_ABREVIADO,
      cnpj: null,
      nome: NOME_ABREVIADO,
      matchPorCnpj: false,
      // "P/" digitado pelo usuario = match literal; senao, so pela variante.
      matchPorNome: (chaves.nome ?? "").toUpperCase().includes("P/"),
      matchPorNomeExato: false,
      matchPorNomeVariante: !(chaves.nome ?? "").toUpperCase().includes("P/"),
      matchPorTermosE: termosFlag(NOME_ABREVIADO) && opcoes.operadorTermos === "E",
      matchPorTermosOu: termosFlag(NOME_ABREVIADO) && opcoes.operadorTermos === "OU",
      viaConsolidacao: false
    });
  }

  // Camada de consolidacao: completa o grupo com os cod_pessoa nao alcancados
  // pelas chaves diretas (ex.: busca so por CNPJ puxa os 3 legados).
  const consolidacao = grupoConsolidacaoDemo(cadastro.map((item) => item.codPessoa));
  for (const codPessoa of consolidacao.codPessoasAdicionais) {
    cadastro.push({
      codPessoa,
      cnpj: codPessoa === DEMO_DORINA_COD_PESSOA_PRINCIPAL ? "60.507.100/0001-30" : null,
      nome:
        codPessoa === DEMO_DORINA_COD_PESSOA_PRINCIPAL
          ? NOME_VALIDADO
          : codPessoa === 900002
            ? NOME_ACENTUADO
            : codPessoa === 900003
              ? NOME_LEGADO
              : NOME_ABREVIADO,
      matchPorCnpj: false,
      matchPorNome: false,
      matchPorNomeExato: false,
      matchPorNomeVariante: false,
      matchPorTermosE: false,
      matchPorTermosOu: false,
      viaConsolidacao: true
    });
  }

  for (const item of cadastro) {
    item.papeisConsolidacao =
      item.codPessoa === DEMO_DORINA_COD_PESSOA_PRINCIPAL ? ["PESSOA_PRINCIPAL"] : ["PESSOA_SUBSTITUIDA"];
    item.statusConsolidacao = ["Solicitado"];
  }

  const links: CnpjProcessLink[] = [];
  let baseNumero = 930_001;
  for (const item of cadastro) {
    const quantidade = PROCESSOS_POR_PESSOA[item.codPessoa] ?? 0;
    links.push(...linksDaPessoa(item.codPessoa, quantidade, baseNumero));
    baseNumero += quantidade;
  }

  const totalProcessos = new Set(links.map((link) => link.codProcesso)).size;
  const decisionFacts: CnpjDecisionFacts = {
    totalCodPessoa: cadastro.length,
    totalProcessos,
    totalJulgamentos: 0,
    totalAlertasComTransito: 0,
    totalAlertasSemTransito: 0,
    totalJulgamentosAmbiguos: 0,
    totalFavoraveisComTransito: 0,
    totalProcessosSemJulgamento: totalProcessos,
    totalPerfilInstitucionalOuIndefinido: 0,
    temContratado: true,
    temResponsavel: false,
    temConsorciado: false,
    temUnidadeJurisdicionada: false,
    temOrgaoExterno: false,
    temIndefinido: false,
    temPerfilPrevidenciarioOuPessoal: false,
    decisaoUsouTodosVinculos: true
  };

  return {
    cadastro,
    links,
    judgments: [],
    decisionFacts,
    criticalEvidence: [],
    source: "demo",
    consolidacao
  };
}
