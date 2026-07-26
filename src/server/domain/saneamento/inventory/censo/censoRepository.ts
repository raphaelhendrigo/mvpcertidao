/**
 * CENSOS POPULACIONAIS do inventario (Fases 2, 3 e 7).
 *
 * ## Por que medir o censo DENTRO da exportacao
 *
 * Ate a V3, a checagem `PROC-10` ("o lido nao excede o censo") ficava como
 * ATENCAO porque o censo nao era consultado na execucao. Isso deixava a
 * validacao presa ao proprio pipeline: agregado contra detalhe, ambos gerados
 * pelo mesmo codigo. Quando a chave textual foi destruida por `Number()`, os
 * dois ficaram igualmente errados e todas as checagens aprovaram.
 *
 * O censo e a REFERENCIA EXTERNA: `COUNT_BIG` sobre a fonte, por um caminho de
 * consulta diferente do que monta as linhas. Se as duas contas nao fecharem, algo
 * se perdeu no meio — e a exportacao para.
 *
 * ## Equacoes que precisam fechar
 *
 *   censo_bruto  = linhas_de_documento_invalido + linhas_elegiveis
 *   elegiveis    = duplicidades_no_grao         + linhas_exportadas
 *
 * Os numeros NAO sao fixados em codigo: cada execucao mede de novo.
 *
 * SEGURANCA: somente agregados. Nenhum CNPJ, nome, processo ou protocolo e
 * lido por estas consultas.
 */

import { executeReadOnlyQuery } from "../../../../db/sqlServer";

/**
 * Universo: cadastros de pessoa juridica com documento preenchido.
 *
 * De proposito NAO valida digito verificador. O exportador agrega apenas por CNPJ
 * valido; a diferenca entre este bruto e o exportado e exatamente o que precisa
 * ser explicado linha a linha, e nao pode ser escondida medindo so o que sobra.
 */
const CTE_UNIVERSO = `
  WITH universo AS (
    SELECT pj.cod_pessoa AS cod_pessoa, LTRIM(RTRIM(pj.cnpj)) AS documento
      FROM comum.pessoa_juridica pj
     WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(pj.cnpj)) <> ''
  )`;

export type CensoProcessual = {
  vinculosBrutos: number;
  processosDistintosBrutos: number;
  documentosComProcesso: number;
  cadastrosComDocumento: number;
  anoMinimo: number | null;
  anoMaximo: number | null;
};

export type CensoJulgamentos = {
  julgamentosBrutos: number;
  registrosJulgamentoDistintos: number;
  itensSessaoDistintos: number;
  processosComJulgamento: number;
  documentosComJulgamento: number;
  dataDecisaoMinima: Date | null;
  dataDecisaoMaxima: Date | null;
};

export type InventarioJoinProtocolo = {
  processosComProtocoloNulo: number;
  protocolosEmMaisDeUmProcesso: number;
  itensEmMaisDeUmProcesso: number;
  processosComMultiplosItens: number;
  itensSemProcesso: number;
  julgamentosSemItemSessao: number;
  itensSemJulgamento: number;
};

/** Vinculos processuais do universo, por `COUNT_BIG`. */
export async function medirCensoProcessual(): Promise<CensoProcessual> {
  const [linha] = await executeReadOnlyQuery<{
    vinculosBrutos: number;
    processosDistintosBrutos: number;
    documentosComProcesso: number;
    cadastrosComDocumento: number;
    anoMinimo: number | null;
    anoMaximo: number | null;
  }>(
    `${CTE_UNIVERSO}
     SELECT COUNT_BIG(*)                    AS vinculosBrutos,
            COUNT(DISTINCT ip.cod_processo) AS processosDistintosBrutos,
            COUNT(DISTINCT u.documento)     AS documentosComProcesso,
            COUNT(DISTINCT u.cod_pessoa)    AS cadastrosComDocumento,
            MIN(pr.ano)                     AS anoMinimo,
            MAX(pr.ano)                     AS anoMaximo
       FROM universo u
       JOIN etce.interessado_processo ip ON ip.cod_pessoa = u.cod_pessoa
       LEFT JOIN etce.processo pr ON pr.cod = ip.cod_processo`,
    (request) => request
  );
  return {
    vinculosBrutos: Number(linha.vinculosBrutos),
    processosDistintosBrutos: Number(linha.processosDistintosBrutos),
    documentosComProcesso: Number(linha.documentosComProcesso),
    cadastrosComDocumento: Number(linha.cadastrosComDocumento),
    anoMinimo: linha.anoMinimo === null ? null : Number(linha.anoMinimo),
    anoMaximo: linha.anoMaximo === null ? null : Number(linha.anoMaximo)
  };
}

/**
 * Recorte do censo restrito aos cadastros informados — tipicamente os que TEM
 * CNPJ com digito verificador valido. E o outro lado da equacao de reconciliacao.
 *
 * Recebe a lista ja apurada em memoria e a materializa como `VALUES`
 * PARAMETRIZADO. O prefixo `censo` evita a colisao com os `@p<N>` internos do
 * `msnodesqlv8`, armadilha ja registrada duas vezes neste projeto.
 */
export async function medirCensoElegivel(codPessoas: readonly number[]): Promise<{
  vinculosElegiveis: number;
  processosDistintos: number;
  cadastrosComVinculo: number;
}> {
  if (codPessoas.length === 0) {
    return { vinculosElegiveis: 0, processosDistintos: 0, cadastrosComVinculo: 0 };
  }
  const fragmento = codPessoas.map((_, i) => `(@censo${i})`).join(", ");
  const [linha] = await executeReadOnlyQuery<{
    vinculosElegiveis: number;
    processosDistintos: number;
    cadastrosComVinculo: number;
  }>(
    `SELECT COUNT_BIG(*)                    AS vinculosElegiveis,
            COUNT(DISTINCT ip.cod_processo) AS processosDistintos,
            COUNT(DISTINCT ip.cod_pessoa)   AS cadastrosComVinculo
       FROM (VALUES ${fragmento}) AS alvo(cod_pessoa)
       JOIN etce.interessado_processo ip ON ip.cod_pessoa = alvo.cod_pessoa`,
    (request) => {
      codPessoas.forEach((codigo, i) => (request as unknown as { input: (n: string, v: unknown) => void }).input(`censo${i}`, codigo));
      return request;
    }
  );
  return {
    vinculosElegiveis: Number(linha.vinculosElegiveis),
    processosDistintos: Number(linha.processosDistintos),
    cadastrosComVinculo: Number(linha.cadastrosComVinculo)
  };
}

/** Julgamentos do universo, pelo caminho do PROTOCOLO. */
export async function medirCensoJulgamentos(): Promise<CensoJulgamentos> {
  const [linha] = await executeReadOnlyQuery<{
    julgamentosBrutos: number;
    registrosJulgamentoDistintos: number;
    itensSessaoDistintos: number;
    processosComJulgamento: number;
    documentosComJulgamento: number;
    dataDecisaoMinima: Date | string | null;
    dataDecisaoMaxima: Date | string | null;
  }>(
    `${CTE_UNIVERSO}
     SELECT COUNT_BIG(*)                    AS julgamentosBrutos,
            COUNT(DISTINCT rsij.cod)        AS registrosJulgamentoDistintos,
            COUNT(DISTINCT rsi.cod)         AS itensSessaoDistintos,
            COUNT(DISTINCT pr.cod)          AS processosComJulgamento,
            COUNT(DISTINCT u.documento)     AS documentosComJulgamento,
            MIN(rsij.data_decisao)          AS dataDecisaoMinima,
            MAX(rsij.data_decisao)          AS dataDecisaoMaxima
       FROM universo u
       JOIN etce.interessado_processo ip ON ip.cod_pessoa = u.cod_pessoa
       JOIN etce.processo pr ON pr.cod = ip.cod_processo
       JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod_protocolo = pr.cod_protocolo
       JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod`,
    (request) => request
  );
  const data = (v: Date | string | null): Date | null => {
    if (v === null) return null;
    const d = v instanceof Date ? v : new Date(String(v));
    return Number.isNaN(d.getTime()) ? null : d;
  };
  return {
    julgamentosBrutos: Number(linha.julgamentosBrutos),
    registrosJulgamentoDistintos: Number(linha.registrosJulgamentoDistintos),
    itensSessaoDistintos: Number(linha.itensSessaoDistintos),
    processosComJulgamento: Number(linha.processosComJulgamento),
    documentosComJulgamento: Number(linha.documentosComJulgamento),
    dataDecisaoMinima: data(linha.dataDecisaoMinima),
    dataDecisaoMaxima: data(linha.dataDecisaoMaxima)
  };
}

/** Recorte elegivel dos julgamentos, para fechar a equacao tambem aqui. */
export async function medirCensoJulgamentosElegiveis(codPessoas: readonly number[]): Promise<{
  julgamentosElegiveis: number;
  registrosDistintos: number;
}> {
  if (codPessoas.length === 0) return { julgamentosElegiveis: 0, registrosDistintos: 0 };
  const fragmento = codPessoas.map((_, i) => `(@censoJ${i})`).join(", ");
  const [linha] = await executeReadOnlyQuery<{ julgamentosElegiveis: number; registrosDistintos: number }>(
    `SELECT COUNT_BIG(*)             AS julgamentosElegiveis,
            COUNT(DISTINCT rsij.cod) AS registrosDistintos
       FROM (VALUES ${fragmento}) AS alvo(cod_pessoa)
       JOIN etce.interessado_processo ip ON ip.cod_pessoa = alvo.cod_pessoa
       JOIN etce.processo pr ON pr.cod = ip.cod_processo
       JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod_protocolo = pr.cod_protocolo
       JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod`,
    (request) => {
      codPessoas.forEach((codigo, i) => (request as unknown as { input: (n: string, v: unknown) => void }).input(`censoJ${i}`, codigo));
      return request;
    }
  );
  return {
    julgamentosElegiveis: Number(linha.julgamentosElegiveis),
    registrosDistintos: Number(linha.registrosDistintos)
  };
}

/**
 * INVENTARIO DO JOIN POR PROTOCOLO (Fase 7).
 *
 * O caminho processo -> julgamento nao tem FK: passa por
 * `processo.cod_protocolo = Resultado_Sessao_Item.cod_protocolo`. Um join por
 * protocolo e mais fraco que uma chave estrangeira e pode atribuir julgamento ao
 * processo errado. Estas medidas quantificam esse risco EM CADA EXECUCAO, em vez
 * de repetir um numero medido uma vez no passado.
 */
export async function inventariarJoinProtocolo(): Promise<InventarioJoinProtocolo> {
  const [linha] = await executeReadOnlyQuery<Record<string, number>>(
    `SELECT
       (SELECT COUNT_BIG(*) FROM etce.processo pr WHERE pr.cod_protocolo IS NULL) AS processosComProtocoloNulo,
       (SELECT COUNT_BIG(*) FROM (
          SELECT pr.cod_protocolo FROM etce.processo pr
           WHERE pr.cod_protocolo IS NOT NULL
           GROUP BY pr.cod_protocolo HAVING COUNT(*) > 1) a)                      AS protocolosEmMaisDeUmProcesso,
       (SELECT COUNT_BIG(*) FROM (
          SELECT rsi.cod FROM etce.Resultado_Sessao_Item rsi
            JOIN etce.processo pr ON pr.cod_protocolo = rsi.cod_protocolo
           GROUP BY rsi.cod HAVING COUNT(DISTINCT pr.cod) > 1) b)                 AS itensEmMaisDeUmProcesso,
       (SELECT COUNT_BIG(*) FROM (
          SELECT pr.cod FROM etce.processo pr
            JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod_protocolo = pr.cod_protocolo
           GROUP BY pr.cod HAVING COUNT(*) > 1) c)                                AS processosComMultiplosItens,
       (SELECT COUNT_BIG(*) FROM etce.Resultado_Sessao_Item rsi
          LEFT JOIN etce.processo pr ON pr.cod_protocolo = rsi.cod_protocolo
         WHERE pr.cod IS NULL)                                                    AS itensSemProcesso,
       (SELECT COUNT_BIG(*) FROM etce.Resultado_Sessao_Item_Julgamento rsij
          LEFT JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod = rsij.cod_sessao_item
         WHERE rsi.cod IS NULL)                                                   AS julgamentosSemItemSessao,
       (SELECT COUNT_BIG(*) FROM etce.Resultado_Sessao_Item rsi
          LEFT JOIN etce.Resultado_Sessao_Item_Julgamento j ON j.cod_sessao_item = rsi.cod
         WHERE j.cod IS NULL)                                                     AS itensSemJulgamento`,
    (request) => request
  );
  return {
    processosComProtocoloNulo: Number(linha.processosComProtocoloNulo),
    protocolosEmMaisDeUmProcesso: Number(linha.protocolosEmMaisDeUmProcesso),
    itensEmMaisDeUmProcesso: Number(linha.itensEmMaisDeUmProcesso),
    processosComMultiplosItens: Number(linha.processosComMultiplosItens),
    itensSemProcesso: Number(linha.itensSemProcesso),
    julgamentosSemItemSessao: Number(linha.julgamentosSemItemSessao),
    itensSemJulgamento: Number(linha.itensSemJulgamento)
  };
}

/**
 * Classificacao do relacionamento por protocolo.
 *
 * NUNCA `FK_CONFIRMADA`: o esquema nao tem essa chave estrangeira. O que existe
 * e evidencia empirica de que, hoje, nenhum item de sessao aponta para mais de um
 * processo — o que sustenta o join, mas nao o homologa.
 */
export const METODO_RELACIONAMENTO_JULGAMENTO = "JOIN_POR_PROTOCOLO";
export const CONFIANCA_RELACIONAMENTO_JULGAMENTO = "ALTA_EMPIRICA_PENDENTE_HOMOLOGACAO";
