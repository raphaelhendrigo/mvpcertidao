/**
 * AVALIAÇÃO de um CNPJ para emissão: reúne as evidências e chama a decisão pura.
 *
 *   1. Receita em camadas (base oficial local → espelho), regra rfb-emissao-1;
 *   2. busca FORTE: raiz do CNPJ (matriz e filiais, todos os cod_pessoa),
 *      + cadastros VINCULADOS por decisão humana de saneamento vigente,
 *      + membros de entidade da consolidação com decisão HUMANA vigente;
 *      vínculos de interessado com o filtro processual da CP já aplicado;
 *   3. busca AMPLIADA: razão social e nome fantasia da Receita (e fantasias
 *      da mesma raiz na base RFB) contra os nomes do recorte do eTCM e contra
 *      nomes corrigidos por pessoas na consolidação; grupos de consolidação do
 *      eTCM; menos os pares que um revisor já marcou "não é a mesma".
 *
 * Fusão do robô NÃO conferida não muda nada aqui: só decisões humanas
 * vigentes (pilha com DESFAZER/REFAZER) expandem a busca forte. Resultado
 * pendente não integra a certidão.
 */
import { cnpjRaiz, isValidCnpj, normalizeCnpj } from "../cnpj";
import { pilhaDecisoes } from "../consolidacao/repository";
import type { NoEntityMatchPolicy } from "../services/noEntityMatchPolicy";
import { IndiceNomes, ordenarPorEvidencia, type CorrespondenciaNome } from "./nomes";
import {
  decidirEmissao,
  type CadastroForte,
  type CandidatoAmpliada,
  type Cobertura,
  type DecisaoEmissao,
  type FonteCandidato,
  type FonteEtcmEstado,
  type ProcessosForte,
  type TipoCadastroEtcm
} from "./pipeline";
import { consultarReceitaEmCamadas, type EvidenciaReceita, type ProvedorReceitaCnpj } from "./receita";

export type CadastroEtcm = { codPessoa: number; tipo: TipoCadastroEtcm; cnpj: string | null; cnpjValido: boolean; razaoSocial: string | null; nome: string | null };
export type ProcessosPorPessoa = { codPessoa: number; incluidos: number; primeira?: string | null; ultima?: string | null };
export type DecisaoSaneamentoLinha = { seq: number; codPessoa: number; acao: "VINCULAR" | "NAO_E_A_MESMA" | "DESFAZER" | "REFAZER" };

export interface LeitorEvidencias {
  fonteAtiva(): Promise<FonteEtcmEstado>;
  cadastrosPorRaiz(fonteId: string, raiz: string): Promise<CadastroEtcm[]>;
  cadastrosPorCodigos(fonteId: string, codigos: number[]): Promise<CadastroEtcm[]>;
  /** Totais de processos DISTINTOS do conjunto e incluídos por pessoa (filtro da CP já aplicado na carga). */
  processosDe(fonteId: string, codigos: number[]): Promise<{ total: ProcessosForte; porPessoa: ProcessosPorPessoa[] }>;
  /** Nome e razão social de todos os cadastros do recorte (para o índice; cacheado por fonte). */
  indiceNomes(fonteId: string): Promise<IndiceNomes>;
  gruposEtcmDe(fonteId: string, codigos: number[]): Promise<Array<{ grupo: number; codPessoa: number; processado: boolean }>>;
  /** Membros de entidades da consolidação com decisão HUMANA vigente que contêm algum dos códigos. */
  consolidacaoHumanaDe(codigos: number[]): Promise<number[][]>;
  /** Nomes corrigidos por pessoas na consolidação (com os membros da entidade). */
  nomesCorrigidosConsolidacao(): Promise<Array<{ nome: string; membros: number[] }>>;
  publicacoesLegadasVigentes(): Promise<number>;
  decisoesSaneamento(raiz: string): Promise<DecisaoSaneamentoLinha[]>;
}

export type ConfigAvaliacao = {
  politica: NoEntityMatchPolicy;
  conferenciaCadastroEncontrado: boolean;
  semCadastroAutomatica: boolean;
  toleranciaDias: number;
  ampliadaTambemComCadastro: boolean;
  checagemEspelho: "SO_AUSENTES" | "SEMPRE";
  /** Regra PROPOSTA de termos genéricos (pendência da CP). Desligada no piloto. */
  filtroGenericos?: boolean;
};

/** Etapas medidas pela simulação (ms). */
export type EtapaAvaliacao = "receita" | "forte" | "ampliada" | "decisao" | "total";

export type FontesReceita = { local: ProvedorReceitaCnpj; espelho: ProvedorReceitaCnpj | null };

export type Avaliacao = {
  cnpj: string;
  raiz: string;
  avaliadoEm: string;
  receita: EvidenciaReceita;
  fonteEtcm: FonteEtcmEstado;
  forte: { cadastros: CadastroForte[]; processos: ProcessosForte; porPessoa: ProcessosPorPessoa[] };
  ampliada: { executada: boolean; candidatos: CandidatoAmpliada[]; descartadosPorDecisaoHumana: number[]; nomesConsultados: number };
  cobertura: Cobertura;
  decisao: DecisaoEmissao;
};

/** Vínculos humanos vigentes por cod_pessoa para a raiz (pilha com DESFAZER/REFAZER). */
export function decisoesVigentes(linhas: DecisaoSaneamentoLinha[]): Map<number, "VINCULAR" | "NAO_E_A_MESMA"> {
  const porPessoa = new Map<number, DecisaoSaneamentoLinha[]>();
  for (const l of [...linhas].sort((a, b) => a.seq - b.seq)) {
    const lista = porPessoa.get(l.codPessoa) ?? [];
    lista.push(l);
    porPessoa.set(l.codPessoa, lista);
  }
  const vigentes = new Map<number, "VINCULAR" | "NAO_E_A_MESMA">();
  for (const [cod, lista] of porPessoa) {
    const topo = pilhaDecisoes(lista).feitas.at(-1);
    if (topo && (topo.acao === "VINCULAR" || topo.acao === "NAO_E_A_MESMA")) vigentes.set(cod, topo.acao);
  }
  return vigentes;
}

const COBERTURA_PESQUISADA = [
  "Cadastro de pessoas do eTCM (comum.pessoa, comum.pessoa_juridica): todos os cod_pessoa com a mesma raiz de CNPJ (matriz e filiais)",
  "Vinculos estruturados de interessado (etce.interessado_processo) com o filtro processual da CP (exclui competencia administrativa, aposentadoria e pensao; inclui sigilosos)",
  "Cadastros vinculados por decisao humana de saneamento e entidades com decisao humana vigente na consolidacao",
  "Busca ampliada: razao social e nome fantasia da Receita (e nomes fantasia da mesma raiz) contra nomes e razoes sociais do eTCM, inclusive cadastros legados sem CNPJ, e nomes corrigidos na consolidacao",
  "Grupos de consolidacao de pessoas do eTCM (comum.tConsolidacaoPessoa)"
];
const COBERTURA_NAO_PESQUISADA = [
  "Consultar Atos/Documentos - Texto no Arquivo (respostas 33-35 da CP; integracao pendente com a Coordenadoria Processual)",
  "Sistema Visoes",
  "Fatos que existam apenas em pecas processuais, sem coluna consultavel",
  "Pessoas fisicas com CPF (fora do universo de pessoa juridica)"
];

export async function avaliarCnpj(
  cnpjEntrada: string,
  leitor: LeitorEvidencias,
  fontes: FontesReceita,
  config: ConfigAvaliacao,
  agora = new Date(),
  medir?: (etapa: EtapaAvaliacao, ms: number) => void
): Promise<Avaliacao> {
  const cnpj = normalizeCnpj(cnpjEntrada);
  if (!isValidCnpj(cnpj)) throw new Error("CNPJ_INVALIDO");
  const raiz = cnpjRaiz(cnpj);
  const t0 = performance.now();
  let marca = t0;
  const etapa = (e: EtapaAvaliacao) => {
    const agoraMs = performance.now();
    medir?.(e, agoraMs - marca);
    marca = agoraMs;
  };
  const receita = await consultarReceitaEmCamadas(cnpj, { ...fontes, checagemEspelho: config.checagemEspelho });
  etapa("receita");
  const fonteEtcm = await leitor.fonteAtiva();

  const vazio: ProcessosForte = { incluidos: 0, excluidosAdministrativos: 0, excluidosAposentadoriaPensao: 0, sigilosos: 0, anteriores1986: 0 };
  let cadastros: CadastroForte[] = [];
  let processos = vazio;
  let porPessoa: ProcessosPorPessoa[] = [];
  let candidatos: CandidatoAmpliada[] = [];
  let descartados: number[] = [];
  let nomesConsultados = 0;
  let executada = false;
  const publicacoesLegadasVigentes = fonteEtcm.disponivel ? await leitor.publicacoesLegadasVigentes() : 0;

  // Sem Receita válida ou sem base do eTCM, a decisão já é de não emitir; não há busca a fazer.
  if (receita.podeSeguir || receita.status === "RFB_SITUACAO_NAO_ATIVA") {
    if (fonteEtcm.disponivel && fonteEtcm.id) {
      const fonteId = fonteEtcm.id;
      const vigentes = decisoesVigentes(await leitor.decisoesSaneamento(raiz));
      const pelaRaiz = await leitor.cadastrosPorRaiz(fonteId, raiz);
      const vinculados = [...vigentes].filter(([, a]) => a === "VINCULAR").map(([c]) => c);
      // Cadastro com a mesma raiz mas CNPJ INVÁLIDO precisa ser saneado antes da emissão (respostas
      // 17-20 da CP): vira candidato, salvo vínculo humano vigente. Os demais formam a busca forte.
      const raizInvalida = pelaRaiz.filter((c) => !c.cnpjValido && !vinculados.includes(c.codPessoa));
      const doCnpj = pelaRaiz.filter((c) => !raizInvalida.includes(c));
      const origem = new Map<number, CadastroForte["origem"]>();
      doCnpj.forEach((c) => origem.set(c.codPessoa, "RAIZ_CNPJ"));
      vinculados.forEach((c) => !origem.has(c) && origem.set(c, "VINCULO_SANEAMENTO"));
      for (const membros of await leitor.consolidacaoHumanaDe([...origem.keys()])) {
        membros.forEach((c) => !origem.has(c) && origem.set(c, "CONSOLIDACAO_HUMANA"));
      }
      const fortes = [...doCnpj, ...(await leitor.cadastrosPorCodigos(fonteId, [...origem.keys()].filter((c) => !doCnpj.some((d) => d.codPessoa === c))))];
      cadastros = fortes.map((c) => ({ codPessoa: c.codPessoa, origem: origem.get(c.codPessoa) ?? "RAIZ_CNPJ", tipo: c.tipo, cnpj: c.cnpj, nome: c.nome, razaoSocial: c.razaoSocial }));
      if (cadastros.length) ({ total: processos, porPessoa } = await leitor.processosDe(fonteId, cadastros.map((c) => c.codPessoa)));
      etapa("forte");

      if (processos.incluidos === 0 && (cadastros.length === 0 || config.ampliadaTambemComCadastro || raizInvalida.length > 0)) {
        executada = true;
        const fortesSet = new Set(cadastros.map((c) => c.codPessoa));
        const achados = new Map<number, CandidatoAmpliada["achados"]>();
        const anotar = (cod: number, fonte: FonteCandidato, criterio: CandidatoAmpliada["achados"][number]["criterio"], m?: CorrespondenciaNome) => {
          if (fortesSet.has(cod)) return;
          const l = achados.get(cod) ?? [];
          if (!l.some((x) => x.fonte === fonte && x.criterio === criterio && x.campoCadastro === m?.campo)) {
            l.push(m ? { fonte, criterio, campoCadastro: m.campo, termosComuns: m.termosComuns, exata: m.exata } : { fonte, criterio });
          }
          achados.set(cod, l);
        };
        const opcoesBusca = { ignorarGenericos: Boolean(config.filtroGenericos) };
        raizInvalida.forEach((c) => anotar(c.codPessoa, "RAIZ_CNPJ_INVALIDO", "MESMA_RAIZ"));
        const indice = await leitor.indiceNomes(fonteId);
        const consultas: Array<{ nome: string | null; fonte: FonteCandidato }> = [
          { nome: receita.registro?.razaoSocial ?? null, fonte: "RAZAO_SOCIAL_RFB" },
          { nome: receita.registro?.nomeFantasia ?? null, fonte: "NOME_FANTASIA_RFB" },
          ...receita.nomesFantasiaMesmaRaiz.slice(0, 20).map((n) => ({ nome: n, fonte: "FANTASIA_MESMA_RAIZ_RFB" as const }))
        ];
        const nomesCorrigidos = await leitor.nomesCorrigidosConsolidacao();
        const indiceCorrigidos = new IndiceNomes(nomesCorrigidos.map((n, i) => ({ codPessoa: i, nome: n.nome })));
        for (const q of consultas) {
          if (!q.nome) continue;
          nomesConsultados++;
          indice.buscar(q.nome, opcoesBusca).forEach((m: CorrespondenciaNome) => anotar(m.codPessoa, q.fonte, m.criterio, m));
          for (const m of indiceCorrigidos.buscar(q.nome, opcoesBusca)) nomesCorrigidos[m.codPessoa].membros.forEach((c) => anotar(c, "NOME_CORRIGIDO_CONSOLIDACAO", m.criterio, m));
        }
        const basePorGrupo = [...fortesSet, ...achados.keys()];
        if (basePorGrupo.length) {
          for (const g of await leitor.gruposEtcmDe(fonteId, basePorGrupo)) anotar(g.codPessoa, "GRUPO_CONSOLIDACAO_ETCM", "MEMBRO_DO_GRUPO");
        }
        // Memória negativa: o revisor já disse que não é a mesma pessoa jurídica.
        descartados = [...achados.keys()].filter((c) => vigentes.get(c) === "NAO_E_A_MESMA");
        descartados.forEach((c) => achados.delete(c));
        if (achados.size) {
          const dados = await leitor.cadastrosPorCodigos(fonteId, [...achados.keys()]);
          const proc = await leitor.processosDe(fonteId, [...achados.keys()]);
          candidatos = ordenarPorEvidencia(dados.map((c) => {
            const ach = achados.get(c.codPessoa)!;
            const motivo: CandidatoAmpliada["motivo"] = ach.every((a) => a.fonte === "GRUPO_CONSOLIDACAO_ETCM") ? "GRUPO_CONSOLIDACAO" : !c.cnpj ? "CADASTRO_SEM_CNPJ" : !c.cnpjValido ? "CNPJ_INVALIDO" : "OUTRO_CNPJ";
            const pp = proc.porPessoa.find((p) => p.codPessoa === c.codPessoa);
            return { codPessoa: c.codPessoa, tipo: c.tipo, cnpj: c.cnpj, cnpjValido: c.cnpjValido, nome: c.razaoSocial ?? c.nome, motivo, achados: ach,
              processosIncluidos: pp?.incluidos ?? 0, processosDatas: pp?.primeira || pp?.ultima ? { primeira: pp.primeira ?? null, ultima: pp.ultima ?? null } : null };
          }));
        }
        etapa("ampliada");
      }
    }
  }

  const cobertura: Cobertura = {
    pesquisado: COBERTURA_PESQUISADA,
    naoPesquisado: COBERTURA_NAO_PESQUISADA,
    dataCorteEtcm: fonteEtcm.dataCorte,
    fonteEtcmId: fonteEtcm.id,
    dataReferenciaRfb: receita.fonteUsada?.dataReferencia ?? null,
    cadastrosPorRaiz: cadastros.filter((c) => c.origem === "RAIZ_CNPJ").length,
    candidatosPorNome: candidatos.length,
    descartadosPorDecisaoHumana: descartados.length,
    publicacoesLegadasVigentes
  };
  const decisao = decidirEmissao({
    receita,
    fonteEtcm,
    forte: { cadastros, processos },
    ampliada: { executada, candidatos },
    cobertura,
    config,
    agora
  });
  etapa("decisao");
  medir?.("total", performance.now() - t0);
  return {
    cnpj,
    raiz,
    avaliadoEm: agora.toISOString(),
    receita,
    fonteEtcm,
    forte: { cadastros, processos, porPessoa },
    ampliada: { executada, candidatos, descartadosPorDecisaoHumana: descartados, nomesConsultados },
    cobertura,
    decisao
  };
}
