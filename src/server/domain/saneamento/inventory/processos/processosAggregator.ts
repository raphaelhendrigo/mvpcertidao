/**
 * AGREGACAO PROCESSUAL por CNPJ (Fases 3, 4 e 7).
 *
 * Modulo PURO: nao conhece SQL nem Excel. Recebe os vinculos ja lidos da replica
 * e produz (a) as linhas do grao da aba detalhada e (b) os agregados por CNPJ.
 *
 * ## O GRAO da aba `Processos_Por_CNPJ`
 *
 *   cnpj_normalizado x cod_pessoa x cod_processo x tipo_interessado
 *   x qualificacao_interessado x origem_do_vinculo
 *
 * Duas linhas so sao a MESMA quando todos esses seis componentes coincidem.
 * Isso e deliberado: a mesma pessoa pode figurar no mesmo processo com papeis e
 * qualificacoes diferentes, e essa multiplicidade e justamente objeto do
 * saneamento. Deduplicar por (pessoa, processo) apagaria a informacao.
 *
 * ## O que este modulo NAO faz
 *
 * Nao infere identidade por nome, nao conclui duplicidade por multiplos CNPJs e
 * nao trata ausencia de vinculo como prova de inexistencia de processo — apenas
 * registra que a fonte consultada nao retornou vinculo.
 */

import type { VinculoProcessualRow } from "../../cnpjInventoryRepository";

/** Origem do vinculo. Nesta versao somente `DIRETO` e produzido. */
export type OrigemVinculo = "DIRETO_INTERESSADO_PROCESSO" | "VIA_CONSOLIDACAO";

/** Uma linha no grao declarado da aba detalhada. */
export type VinculoNoGrao = {
  cnpjNormalizado: string;
  codPessoa: number;
  /**
   * Identificador TEXTUAL do processo (`SS/NNNNNN/AAAA`), nunca um inteiro.
   * Converter para numero produz `NaN` em toda linha e colapsa silenciosamente a
   * contagem de processos distintos para 1.
   */
  codProcesso: string;
  tipoInteressado: number | null;
  qualificacaoInteressado: number | null;
  origemVinculo: OrigemVinculo;
  /** Dados do processo, repetidos na linha para leitura direta na planilha. */
  numeroProcesso: number | null;
  anoProcesso: number | null;
  /** Identificador OPACO (int na origem, texto no dominio). */
  codProtocolo: string | null;
  /** Codigo de DOMINIO (smallint, 46 valores). Quantitativo por contrato. */
  codTipoProcesso: number | null;
  descricaoTipoProcesso: string | null;
  siglaTipoProcesso: string | null;
  situacaoProcessual: number | null;
  dataAutuacao: Date | string | null;
  interessadoPrincipal: boolean | null;
};

/** Agregados processuais de UM CNPJ, para a aba principal. */
export type AgregadoProcessualCnpj = {
  cnpjNormalizado: string;
  /** Linhas no grao (nao e o numero de processos). */
  linhasNoGrao: number;
  /** Pares (pessoa, processo) distintos: o "vinculo" propriamente dito. */
  vinculosPessoaProcesso: number;
  processosDistintos: number;
  codPessoasComProcesso: number;
  anoPrimeiroProcesso: number | null;
  anoUltimoProcesso: number | null;
  dataMaisAntiga: Date | null;
  dataMaisRecente: Date | null;
  tiposProcesso: Set<string>;
  siglasTipoProcesso: Set<string>;
  tiposInteressado: Set<string>;
  qualificacoes: Set<string>;
  vinculosDiretos: number;
  vinculosViaConsolidacao: number;
  /** Vinculos cujo processo nao foi resolvido (LEFT JOIN sem par em `processo`). */
  vinculosNaoAvaliaveis: number;
};

/** Chave textual do grao, usada para deduplicar exatamente no grao declarado. */
export function chaveDoGrao(v: {
  cnpjNormalizado: string;
  codPessoa: number;
  codProcesso: string;
  tipoInteressado: number | null;
  qualificacaoInteressado: number | null;
  origemVinculo: string;
}): string {
  return [
    v.cnpjNormalizado,
    v.codPessoa,
    v.codProcesso,
    v.tipoInteressado ?? "-",
    v.qualificacaoInteressado ?? "-",
    v.origemVinculo
  ].join("|");
}

/**
 * Comparador da ordenacao DETERMINISTICA das linhas.
 *
 * Exportado porque o validador confere a mesma ordem: se cada lado tivesse a sua
 * copia da regra, uma divergencia entre elas passaria como se fosse defeito dos
 * dados. `codProcesso` compara como TEXTO — e um identificador, nao um numero.
 */
export function compararLinhas(a: VinculoNoGrao, b: VinculoNoGrao): number {
  return (
    a.cnpjNormalizado.localeCompare(b.cnpjNormalizado) ||
    a.codPessoa - b.codPessoa ||
    a.codProcesso.localeCompare(b.codProcesso) ||
    (a.tipoInteressado ?? -1) - (b.tipoInteressado ?? -1) ||
    (a.qualificacaoInteressado ?? -1) - (b.qualificacaoInteressado ?? -1)
  );
}

function paraData(valor: Date | string | null | undefined): Date | null {
  if (valor === null || valor === undefined || valor === "") return null;
  const d = valor instanceof Date ? valor : new Date(String(valor));
  return Number.isNaN(d.getTime()) ? null : d;
}

function novoAgregado(cnpjNormalizado: string): AgregadoProcessualCnpj {
  return {
    cnpjNormalizado,
    linhasNoGrao: 0,
    vinculosPessoaProcesso: 0,
    processosDistintos: 0,
    codPessoasComProcesso: 0,
    anoPrimeiroProcesso: null,
    anoUltimoProcesso: null,
    dataMaisAntiga: null,
    dataMaisRecente: null,
    tiposProcesso: new Set(),
    siglasTipoProcesso: new Set(),
    tiposInteressado: new Set(),
    qualificacoes: new Set(),
    vinculosDiretos: 0,
    vinculosViaConsolidacao: 0,
    vinculosNaoAvaliaveis: 0
  };
}

export type ResultadoAgregacao = {
  /** Linhas unicas no grao, prontas para a aba detalhada, ja ordenadas. */
  linhas: VinculoNoGrao[];
  /** Agregados por CNPJ normalizado. */
  porCnpj: Map<string, AgregadoProcessualCnpj>;
  /** Quantas linhas brutas foram descartadas por serem identicas NO GRAO. */
  duplicadasNoGrao: number;
  /** Totais globais, para conferencia com a volumetria censitaria. */
  totais: {
    linhasNoGrao: number;
    vinculosPessoaProcesso: number;
    processosDistintos: number;
    cnpjsComProcesso: number;
    vinculosDiretos: number;
    vinculosViaConsolidacao: number;
    vinculosNaoAvaliaveis: number;
  };
};

/**
 * Agrega os vinculos brutos.
 *
 * @param vinculos linhas vindas do repositorio (uma por registro de interessado)
 * @param cnpjPorCodPessoa mapa cod_pessoa -> CNPJs normalizados daquele cadastro.
 *        Um cadastro pode ter um unico CNPJ, mas o mapa e de conjunto para nao
 *        assumir isso.
 */
export function agregarProcessos(
  vinculos: readonly VinculoProcessualRow[],
  cnpjPorCodPessoa: ReadonlyMap<number, ReadonlySet<string>>
): ResultadoAgregacao {
  const vistos = new Set<string>();
  const linhas: VinculoNoGrao[] = [];
  const porCnpj = new Map<string, AgregadoProcessualCnpj>();
  const processosGlobais = new Set<string>();
  const vinculosGlobais = new Set<string>();
  const pessoasPorCnpj = new Map<string, Set<number>>();
  const processosPorCnpj = new Map<string, Set<string>>();
  const vinculosPorCnpj = new Map<string, Set<string>>();
  let duplicadasNoGrao = 0;

  for (const bruto of vinculos) {
    const cnpjsDaPessoa = cnpjPorCodPessoa.get(Number(bruto.codPessoa));
    // Sem CNPJ associado, a linha nao pertence a este inventario.
    if (!cnpjsDaPessoa || cnpjsDaPessoa.size === 0) continue;

    for (const cnpj of cnpjsDaPessoa) {
      const linha: VinculoNoGrao = {
        cnpjNormalizado: cnpj,
        codPessoa: Number(bruto.codPessoa),
        // Textual: `String`, jamais `Number`. Ver a nota no tipo.
        codProcesso: String(bruto.codProcesso ?? "").trim(),
        tipoInteressado: bruto.codTipoInteressado === null ? null : Number(bruto.codTipoInteressado),
        qualificacaoInteressado:
          bruto.codTipoQualificacao === null ? null : Number(bruto.codTipoQualificacao),
        origemVinculo: "DIRETO_INTERESSADO_PROCESSO",
        numeroProcesso: bruto.numeroProcesso === null ? null : Number(bruto.numeroProcesso),
        anoProcesso: bruto.anoProcesso === null ? null : Number(bruto.anoProcesso),
        // Ja chega marcado do repositorio: aqui so se repassa, nunca se converte.
        codProtocolo: bruto.codProtocolo,
        codTipoProcesso: bruto.codTipoProcesso === null ? null : Number(bruto.codTipoProcesso),
        descricaoTipoProcesso: bruto.tipoProcessoNome ?? null,
        siglaTipoProcesso: bruto.tipoProcessoSigla ?? null,
        situacaoProcessual:
          bruto.codSituacaoProcesso === null ? null : Number(bruto.codSituacaoProcesso),
        dataAutuacao: bruto.dataAutuacao ?? null,
        interessadoPrincipal:
          bruto.interessadoPrincipal === null || bruto.interessadoPrincipal === undefined
            ? null
            : Boolean(Number(bruto.interessadoPrincipal))
      };

      const chave = chaveDoGrao(linha);
      if (vistos.has(chave)) {
        duplicadasNoGrao += 1;
        continue;
      }
      vistos.add(chave);
      linhas.push(linha);

      const agregado = porCnpj.get(cnpj) ?? novoAgregado(cnpj);
      porCnpj.set(cnpj, agregado);
      agregado.linhasNoGrao += 1;
      if (linha.origemVinculo === "DIRETO_INTERESSADO_PROCESSO") agregado.vinculosDiretos += 1;
      else agregado.vinculosViaConsolidacao += 1;

      // O processo nao resolvido (sem par em `etce.processo`) e NAO AVALIAVEL:
      // existe o vinculo, mas nao ha dado do processo para qualificar.
      if (linha.numeroProcesso === null && linha.anoProcesso === null) {
        agregado.vinculosNaoAvaliaveis += 1;
      }

      if (linha.anoProcesso !== null) {
        agregado.anoPrimeiroProcesso =
          agregado.anoPrimeiroProcesso === null
            ? linha.anoProcesso
            : Math.min(agregado.anoPrimeiroProcesso, linha.anoProcesso);
        agregado.anoUltimoProcesso =
          agregado.anoUltimoProcesso === null
            ? linha.anoProcesso
            : Math.max(agregado.anoUltimoProcesso, linha.anoProcesso);
      }

      const data = paraData(linha.dataAutuacao);
      if (data) {
        if (!agregado.dataMaisAntiga || data < agregado.dataMaisAntiga) agregado.dataMaisAntiga = data;
        if (!agregado.dataMaisRecente || data > agregado.dataMaisRecente) agregado.dataMaisRecente = data;
      }

      if (linha.descricaoTipoProcesso) agregado.tiposProcesso.add(linha.descricaoTipoProcesso.trim());
      if (linha.siglaTipoProcesso) agregado.siglasTipoProcesso.add(linha.siglaTipoProcesso.trim());
      if (linha.tipoInteressado !== null) agregado.tiposInteressado.add(String(linha.tipoInteressado));
      if (linha.qualificacaoInteressado !== null) {
        agregado.qualificacoes.add(String(linha.qualificacaoInteressado));
      }

      // Conjuntos para as contagens DISTINTAS.
      const pessoas = pessoasPorCnpj.get(cnpj) ?? new Set<number>();
      pessoas.add(linha.codPessoa);
      pessoasPorCnpj.set(cnpj, pessoas);

      const processos = processosPorCnpj.get(cnpj) ?? new Set<string>();
      processos.add(linha.codProcesso);
      processosPorCnpj.set(cnpj, processos);

      const vinc = vinculosPorCnpj.get(cnpj) ?? new Set<string>();
      vinc.add(`${linha.codPessoa}:${linha.codProcesso}`);
      vinculosPorCnpj.set(cnpj, vinc);

      processosGlobais.add(linha.codProcesso);
      vinculosGlobais.add(`${linha.codPessoa}:${linha.codProcesso}`);
    }
  }

  // Fecha as contagens distintas.
  for (const [cnpj, agregado] of porCnpj) {
    agregado.codPessoasComProcesso = pessoasPorCnpj.get(cnpj)?.size ?? 0;
    agregado.processosDistintos = processosPorCnpj.get(cnpj)?.size ?? 0;
    agregado.vinculosPessoaProcesso = vinculosPorCnpj.get(cnpj)?.size ?? 0;
  }

  // Ordenacao DETERMINISTICA: CNPJ, pessoa, processo, papel, qualificacao.
  linhas.sort(compararLinhas);

  let vinculosDiretos = 0;
  let vinculosViaConsolidacao = 0;
  let vinculosNaoAvaliaveis = 0;
  for (const a of porCnpj.values()) {
    vinculosDiretos += a.vinculosDiretos;
    vinculosViaConsolidacao += a.vinculosViaConsolidacao;
    vinculosNaoAvaliaveis += a.vinculosNaoAvaliaveis;
  }

  return {
    linhas,
    porCnpj,
    duplicadasNoGrao,
    totais: {
      linhasNoGrao: linhas.length,
      vinculosPessoaProcesso: vinculosGlobais.size,
      processosDistintos: processosGlobais.size,
      cnpjsComProcesso: porCnpj.size,
      vinculosDiretos,
      vinculosViaConsolidacao,
      vinculosNaoAvaliaveis
    }
  };
}

/** Numero de processo formatado `NNNNNN/AAAA`, sem inventar quando falta dado. */
export function formatarNumeroProcesso(numero: number | null, ano: number | null): string | null {
  if (numero === null || ano === null) return null;
  return `${String(numero).padStart(6, "0")}/${ano}`;
}
