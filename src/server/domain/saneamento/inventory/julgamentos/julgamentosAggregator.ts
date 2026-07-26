/**
 * AGREGACAO DE JULGAMENTOS por CNPJ (Fases 8 e 12).
 *
 * Modulo PURO: nao conhece SQL nem Excel.
 *
 * ## O GRAO, e por que ele e este
 *
 *   cnpj_normalizado x cod_pessoa x cod_processo x cod_sessao_item
 *   x cod_registro_julgamento
 *
 * O grao NAO foi escolhido por tentativa. As cardinalidades foram medidas na
 * fonte ANTES de montar a planilha:
 *
 *   - `Resultado_Sessao_Item_Julgamento` tem 327.095 linhas e 327.095 valores
 *     distintos de `cod` -> `cod` e chave unica da tabela;
 *   - `(cod_sessao_item, cod_julgamento)` REPETE em 16.383 casos -> nao serve;
 *   - `cod_julgamento` tem 224 valores distintos e 5.202 nulos -> e codigo de
 *     DOMINIO, nao identificador, apesar do nome;
 *   - `cod_sessao_item` distintos: 304.969 para 327.095 julgamentos -> um item de
 *     sessao pode ter mais de um registro de julgamento.
 *
 * Por isso o identificador do julgamento no grao e `cod_registro_julgamento`
 * (`rsij.cod`), e nao `cod_julgamento`.
 *
 * Os tres primeiros componentes existem porque a mesma decisao pode alcancar o
 * inventario por caminhos diferentes: dois cadastros do mesmo CNPJ ligados ao
 * mesmo processo produzem duas linhas legitimas — pessoas distintas, nao
 * duplicata.
 *
 * ## O que este modulo NAO faz
 *
 * Nao conclui regularidade. Ausencia de julgamento nao e decisao favoravel, e a
 * classificacao textual e rotulo de triagem, nunca conclusao juridica.
 */

import { compararIdentificadores } from "../identificadores";
import type { JulgamentoRow } from "../../cnpjInventoryRepository";
import { classificarJulgamento, type CategoriaJulgamento, type ClassificacaoJulgamento } from "./julgamentosClassifier";

export type JulgamentoNoGrao = {
  cnpjNormalizado: string;
  codPessoa: number;
  codProcesso: string;
  codSessaoItem: string;
  codRegistroJulgamento: string;
  codProtocolo: string | null;
  codJulgamento: string | null;
  numeroProcesso: number | null;
  anoProcesso: number | null;
  descricaoJulgamento: string | null;
  dataDecisao: Date | null;
  dataInicioTransito: Date | null;
  dataFimTransito: Date | null;
  possuiTransito: boolean;
  classificacao: ClassificacaoJulgamento;
  /** true quando o item de sessao aponta para mais de um processo. */
  relacionamentoAmbiguo: boolean;
  /**
   * true quando `data_inicio_transito > data_fim_transito` na propria fonte.
   *
   * E inconsistencia do dado institucional, nao do inventario. O registro e
   * PRESERVADO e sinalizado: descartar seria decidir qual das duas datas esta
   * errada, e nao ha como saber isso daqui.
   */
  transitoInvertido: boolean;
};

export type AgregadoJulgamentosCnpj = {
  cnpjNormalizado: string;
  linhasNoGrao: number;
  julgamentosDistintos: number;
  itensSessaoDistintos: number;
  processosComJulgamento: number;
  comTransitoMapeado: number;
  dataPrimeiraDecisao: Date | null;
  dataUltimaDecisao: Date | null;
  dataPrimeiroTransito: Date | null;
  dataUltimoTransito: Date | null;
  porCategoria: Map<CategoriaJulgamento, number>;
  ambiguos: number;
  relacionamentosAmbiguos: number;
  transitosInvertidos: number;
};

export type ResultadoAgregacaoJulgamentos = {
  linhas: JulgamentoNoGrao[];
  porCnpj: Map<string, AgregadoJulgamentosCnpj>;
  duplicadasNoGrao: number;
  totais: {
    linhasNoGrao: number;
    julgamentosDistintos: number;
    itensSessaoDistintos: number;
    processosComJulgamento: number;
    cnpjsComJulgamento: number;
    comTransitoMapeado: number;
    relacionamentosAmbiguos: number;
    transitosInvertidos: number;
    porCategoria: Map<CategoriaJulgamento, number>;
    dataDecisaoMinima: Date | null;
    dataDecisaoMaxima: Date | null;
  };
};

/** Chave textual do grao de julgamentos. */
export function chaveDoGraoJulgamento(j: {
  cnpjNormalizado: string;
  codPessoa: number;
  codProcesso: string;
  codSessaoItem: string;
  codRegistroJulgamento: string;
}): string {
  return [j.cnpjNormalizado, j.codPessoa, j.codProcesso, j.codSessaoItem, j.codRegistroJulgamento].join("|");
}

function paraData(valor: Date | string | null | undefined): Date | null {
  if (valor === null || valor === undefined || valor === "") return null;
  const d = valor instanceof Date ? valor : new Date(String(valor));
  return Number.isNaN(d.getTime()) ? null : d;
}

function novoAgregado(cnpjNormalizado: string): AgregadoJulgamentosCnpj {
  return {
    cnpjNormalizado,
    linhasNoGrao: 0,
    julgamentosDistintos: 0,
    itensSessaoDistintos: 0,
    processosComJulgamento: 0,
    comTransitoMapeado: 0,
    dataPrimeiraDecisao: null,
    dataUltimaDecisao: null,
    dataPrimeiroTransito: null,
    dataUltimoTransito: null,
    porCategoria: new Map(),
    ambiguos: 0,
    relacionamentosAmbiguos: 0,
    transitosInvertidos: 0
  };
}

/** Ordem DETERMINISTICA. Identificadores comparam como TEXTO, nunca como numero. */
export function compararJulgamentos(a: JulgamentoNoGrao, b: JulgamentoNoGrao): number {
  return (
    a.cnpjNormalizado.localeCompare(b.cnpjNormalizado) ||
    a.codPessoa - b.codPessoa ||
    compararIdentificadores(a.codProcesso, b.codProcesso) ||
    compararIdentificadores(a.codSessaoItem, b.codSessaoItem) ||
    compararIdentificadores(a.codRegistroJulgamento, b.codRegistroJulgamento)
  );
}

/**
 * Agrega os julgamentos brutos.
 *
 * @param julgamentos linhas vindas do repositorio
 * @param cnpjPorCodPessoa cod_pessoa -> CNPJs validos daquele cadastro
 * @param itensAmbiguos itens de sessao que alcancam mais de um processo; a
 *        atribuicao do julgamento a UM processo fica marcada como conflitante
 *        em vez de silenciosamente aceita
 */
export function agregarJulgamentos(
  julgamentos: readonly JulgamentoRow[],
  cnpjPorCodPessoa: ReadonlyMap<number, ReadonlySet<string>>,
  itensAmbiguos: ReadonlySet<string> = new Set()
): ResultadoAgregacaoJulgamentos {
  const vistos = new Set<string>();
  const linhas: JulgamentoNoGrao[] = [];
  const porCnpj = new Map<string, AgregadoJulgamentosCnpj>();
  const julgamentosGlobais = new Set<string>();
  const itensGlobais = new Set<string>();
  const processosGlobais = new Set<string>();
  const julgPorCnpj = new Map<string, Set<string>>();
  const itensPorCnpj = new Map<string, Set<string>>();
  const processosPorCnpj = new Map<string, Set<string>>();
  const porCategoriaGlobal = new Map<CategoriaJulgamento, number>();
  let duplicadasNoGrao = 0;
  let comTransitoTotal = 0;
  let ambiguosTotal = 0;
  let invertidosTotal = 0;
  let dataDecisaoMinima: Date | null = null;
  let dataDecisaoMaxima: Date | null = null;

  for (const bruto of julgamentos) {
    const cnpjs = cnpjPorCodPessoa.get(Number(bruto.codPessoa));
    if (!cnpjs || cnpjs.size === 0) continue;

    for (const cnpj of cnpjs) {
      const dataFim = paraData(bruto.dataFimTransito);
      const dataInicio = paraData(bruto.dataInicioTransito);
      const possuiTransito = dataFim !== null;
      const linha: JulgamentoNoGrao = {
        cnpjNormalizado: cnpj,
        codPessoa: Number(bruto.codPessoa),
        codProcesso: bruto.codProcesso,
        codSessaoItem: bruto.codSessaoItem,
        codRegistroJulgamento: bruto.codRegistroJulgamento,
        codProtocolo: bruto.codProtocolo,
        codJulgamento: bruto.codJulgamento,
        numeroProcesso: bruto.numeroProcesso === null ? null : Number(bruto.numeroProcesso),
        anoProcesso: bruto.anoProcesso === null ? null : Number(bruto.anoProcesso),
        descricaoJulgamento: bruto.descricaoJulgamento ?? null,
        dataDecisao: paraData(bruto.dataDecisao),
        dataInicioTransito: dataInicio,
        dataFimTransito: dataFim,
        possuiTransito,
        classificacao: classificarJulgamento(bruto.descricaoJulgamento, possuiTransito),
        relacionamentoAmbiguo: itensAmbiguos.has(bruto.codSessaoItem),
        transitoInvertido: dataInicio !== null && dataFim !== null && dataInicio > dataFim
      };

      const chave = chaveDoGraoJulgamento(linha);
      if (vistos.has(chave)) {
        duplicadasNoGrao += 1;
        continue;
      }
      vistos.add(chave);
      linhas.push(linha);

      const agregado = porCnpj.get(cnpj) ?? novoAgregado(cnpj);
      porCnpj.set(cnpj, agregado);
      agregado.linhasNoGrao += 1;
      if (possuiTransito) {
        agregado.comTransitoMapeado += 1;
        comTransitoTotal += 1;
      }
      if (linha.relacionamentoAmbiguo) {
        agregado.relacionamentosAmbiguos += 1;
        ambiguosTotal += 1;
      }
      if (linha.transitoInvertido) {
        agregado.transitosInvertidos += 1;
        invertidosTotal += 1;
      }

      const categoria = linha.classificacao.categoria;
      agregado.porCategoria.set(categoria, (agregado.porCategoria.get(categoria) ?? 0) + 1);
      porCategoriaGlobal.set(categoria, (porCategoriaGlobal.get(categoria) ?? 0) + 1);
      if (categoria === "AMBIGUO") agregado.ambiguos += 1;

      if (linha.dataDecisao) {
        if (!agregado.dataPrimeiraDecisao || linha.dataDecisao < agregado.dataPrimeiraDecisao) {
          agregado.dataPrimeiraDecisao = linha.dataDecisao;
        }
        if (!agregado.dataUltimaDecisao || linha.dataDecisao > agregado.dataUltimaDecisao) {
          agregado.dataUltimaDecisao = linha.dataDecisao;
        }
        if (!dataDecisaoMinima || linha.dataDecisao < dataDecisaoMinima) dataDecisaoMinima = linha.dataDecisao;
        if (!dataDecisaoMaxima || linha.dataDecisao > dataDecisaoMaxima) dataDecisaoMaxima = linha.dataDecisao;
      }
      if (dataFim) {
        if (!agregado.dataPrimeiroTransito || dataFim < agregado.dataPrimeiroTransito) {
          agregado.dataPrimeiroTransito = dataFim;
        }
        if (!agregado.dataUltimoTransito || dataFim > agregado.dataUltimoTransito) {
          agregado.dataUltimoTransito = dataFim;
        }
      }

      const j = julgPorCnpj.get(cnpj) ?? new Set<string>();
      j.add(linha.codRegistroJulgamento);
      julgPorCnpj.set(cnpj, j);
      const i = itensPorCnpj.get(cnpj) ?? new Set<string>();
      i.add(linha.codSessaoItem);
      itensPorCnpj.set(cnpj, i);
      const p = processosPorCnpj.get(cnpj) ?? new Set<string>();
      p.add(linha.codProcesso);
      processosPorCnpj.set(cnpj, p);

      julgamentosGlobais.add(linha.codRegistroJulgamento);
      itensGlobais.add(linha.codSessaoItem);
      processosGlobais.add(linha.codProcesso);
    }
  }

  for (const [cnpj, agregado] of porCnpj) {
    agregado.julgamentosDistintos = julgPorCnpj.get(cnpj)?.size ?? 0;
    agregado.itensSessaoDistintos = itensPorCnpj.get(cnpj)?.size ?? 0;
    agregado.processosComJulgamento = processosPorCnpj.get(cnpj)?.size ?? 0;
  }

  linhas.sort(compararJulgamentos);

  return {
    linhas,
    porCnpj,
    duplicadasNoGrao,
    totais: {
      linhasNoGrao: linhas.length,
      julgamentosDistintos: julgamentosGlobais.size,
      itensSessaoDistintos: itensGlobais.size,
      processosComJulgamento: processosGlobais.size,
      cnpjsComJulgamento: porCnpj.size,
      comTransitoMapeado: comTransitoTotal,
      relacionamentosAmbiguos: ambiguosTotal,
      transitosInvertidos: invertidosTotal,
      porCategoria: porCategoriaGlobal,
      dataDecisaoMinima,
      dataDecisaoMaxima
    }
  };
}
