/**
 * CONSULTAS DE CONSOLIDACAO DE PESSOAS (Fases 4 a 7).
 *
 * ## O que a consolidacao e, e o que ela NAO e
 *
 * O eTCM tem um cadastro proprio de "Consolidacao de Registros de Pessoas":
 * grupos com uma pessoa PRINCIPAL e N pessoas SUBSTITUIDAS. E uma declaracao
 * institucional de que aqueles cadastros se referem a mesma entidade.
 *
 * Declaracao nao e prova. Tres razoes medidas na propria replica impedem tratar
 * grupo como identidade confirmada:
 *
 *  1. os 9 grupos existentes estao TODOS em status `Rascunho` — nenhum foi
 *     processado, nenhum foi sequer solicitado;
 *  2. os 9 sao do tipo `Unidade Gestora`, nao `Empresa`. Existe tipo `Empresa`
 *     no dominio e ele nao tem nenhum grupo. Usar consolidacao de unidade
 *     gestora para inferir identidade empresarial seria trocar uma pergunta pela
 *     outra;
 *  3. a replica nao contem grupos criados depois do clone (ja registrado no
 *     caso Dorina).
 *
 * Por isso tudo que sai daqui e EVIDENCIA para revisao humana, marcada
 * `SEMANTICA_STATUS_PENDENTE_HOMOLOGACAO`, e nunca entra nos totais diretos.
 *
 * ## Esquema real (conferido no catalogo)
 *
 * | coluna                                          | tipo      | nulo | FK |
 * |-------------------------------------------------|-----------|------|----|
 * | `tConsolidacaoPessoa.cod`                        | `int` PK  | NAO  | —  |
 * | `tConsolidacaoPessoa.cod_pessoa_principal`       | `int`     | NAO  | `comum.pessoa.cod` |
 * | `tConsolidacaoPessoa.cod_status`                 | `int`     | NAO  | `tStatusConsolidacaoPessoa.cod` |
 * | `tConsolidacaoPessoa.cod_tipo`                   | `int`     | NAO  | `tTipoConsolidacaoPessoa.cod` |
 * | `tConsolidacaoPessoaItem.cod`                    | `int` PK  | NAO  | —  |
 * | `tConsolidacaoPessoaItem.cod_ConsolidacaoPessoa` | `int`     | NAO  | `tConsolidacaoPessoa.cod` |
 * | `tConsolidacaoPessoaItem.cod_pessoa_substituido` | `int`     | NAO  | **NENHUMA** |
 *
 * `cod_pessoa_substituido` NAO tem chave estrangeira para `comum.pessoa`. Nada
 * garante estruturalmente que o cadastro substituido exista — por isso `CONS-03`
 * verifica isso a cada execucao em vez de presumir.
 *
 * SEGURANCA: somente leitura, set-based, sempre em LOTES de `cod_pessoa`.
 */

import sql from "mssql";
import { executeReadOnlyQuery } from "../../../../db/sqlServer";

/** Papel do cadastro dentro do grupo. Nao existe terceiro valor no esquema. */
export type PapelNoGrupo = "PRINCIPAL" | "SUBSTITUIDA";

export type VinculoConsolidacaoRow = {
  codPessoa: number;
  codGrupo: number;
  papel: PapelNoGrupo;
  codPessoaPrincipal: number;
  codPessoaRelacionada: number;
  papelRelacionada: PapelNoGrupo;
  codStatus: number;
  descricaoStatus: string | null;
  codTipo: number;
  descricaoTipo: string | null;
  dataInicioProcessamento: Date | string | null;
  dataFimProcessamento: Date | string | null;
};

export type ProcessoCandidatoRow = {
  codPessoaOrigem: number;
  codGrupo: number;
  codPessoaRelacionada: number;
  papelOrigem: PapelNoGrupo;
  papelRelacionada: PapelNoGrupo;
  codProcesso: string;
  numeroProcesso: number | null;
  anoProcesso: number | null;
  codProtocolo: unknown;
  codTipoInteressado: number | null;
  codTipoQualificacao: number | null;
  codTipoProcesso: number | null;
  tipoProcessoNome: string | null;
  codSituacaoProcesso: number | null;
  dataAutuacao: Date | string | null;
};

export type CensoConsolidacao = {
  grupos: number;
  itens: number;
  principaisDistintas: number;
  substituidasDistintas: number;
  gruposSemPrincipal: number;
  gruposSemItem: number;
  gruposComMultiplasPrincipais: number;
  pessoasEmMultiplosGrupos: number;
  relacoesAutorreferentes: number;
  itensDuplicados: number;
  substituidasSemCadastro: number;
  principaisSemCadastro: number;
  statusDistintosEmUso: number;
  statusDoDominio: number;
};

/**
 * ARESTAS DECLARADAS do grupo.
 *
 * A estrutura da fonte e uma ESTRELA: principal <-> substituida. Duas
 * substituidas do mesmo grupo nao tem aresta declarada entre si — estao ligadas
 * apenas por transitividade, e afirmar essa ligacao seria ir alem do que a fonte
 * diz. Por isso o inventario percorre UM SALTO, nunca o fecho transitivo.
 */
const CTE_ARESTAS = `
  WITH arestas AS (
    SELECT cp.cod AS grupo, cp.cod_pessoa_principal AS pessoa, 'PRINCIPAL' AS papel,
           cp.cod_pessoa_principal AS principal, i.cod_pessoa_substituido AS relacionada,
           'SUBSTITUIDA' AS papelRelacionada, cp.cod_status AS status, cp.cod_tipo AS tipo,
           cp.DataHoraInicioProcessamento AS inicio, cp.DataHoraFimProcessamento AS fim
      FROM comum.tConsolidacaoPessoa cp
      JOIN comum.tConsolidacaoPessoaItem i ON i.cod_ConsolidacaoPessoa = cp.cod
    UNION ALL
    SELECT cp.cod, i.cod_pessoa_substituido, 'SUBSTITUIDA',
           cp.cod_pessoa_principal, cp.cod_pessoa_principal, 'PRINCIPAL',
           cp.cod_status, cp.cod_tipo, cp.DataHoraInicioProcessamento, cp.DataHoraFimProcessamento
      FROM comum.tConsolidacaoPessoa cp
      JOIN comum.tConsolidacaoPessoaItem i ON i.cod_ConsolidacaoPessoa = cp.cod
  )`;

const PREFIXO = "cons";

function loteParametrizado(codigos: readonly number[]): {
  fragmento: string;
  aplicar: (request: { input: (nome: string, valor: unknown) => unknown }) => void;
} {
  return {
    fragmento: codigos.map((_, i) => `(@${PREFIXO}${i})`).join(", "),
    aplicar: (request) => codigos.forEach((c, i) => request.input(`${PREFIXO}${i}`, c))
  };
}

/** Vinculos de consolidacao dos `cod_pessoa` informados, em LOTE. */
export async function buscarVinculosConsolidacao(
  codPessoas: readonly number[]
): Promise<VinculoConsolidacaoRow[]> {
  if (codPessoas.length === 0) return [];
  const lote = loteParametrizado(codPessoas);
  return executeReadOnlyQuery<VinculoConsolidacaoRow>(
    `${CTE_ARESTAS}
     SELECT a.pessoa            AS codPessoa,
            a.grupo             AS codGrupo,
            a.papel             AS papel,
            a.principal         AS codPessoaPrincipal,
            a.relacionada       AS codPessoaRelacionada,
            a.papelRelacionada  AS papelRelacionada,
            a.status            AS codStatus,
            st.Descricao        AS descricaoStatus,
            a.tipo              AS codTipo,
            tp.Descricao        AS descricaoTipo,
            a.inicio            AS dataInicioProcessamento,
            a.fim               AS dataFimProcessamento
       FROM (VALUES ${lote.fragmento}) AS alvo(cod_pessoa)
       JOIN arestas a ON a.pessoa = alvo.cod_pessoa
       LEFT JOIN comum.tStatusConsolidacaoPessoa st ON st.cod = a.status
       LEFT JOIN comum.tTipoConsolidacaoPessoa tp ON tp.cod = a.tipo
      ORDER BY a.pessoa, a.grupo, a.relacionada`,
    (request) => {
      lote.aplicar(request as never);
      return request;
    }
  );
}

/**
 * PROCESSOS DOS CADASTROS RELACIONADOS — candidatos experimentais.
 *
 * Nao ha `DISTINCT` de proposito: a deduplicacao acontece no agregador, no grao
 * declarado, para que as colisoes sejam CONTADAS em vez de sumirem no banco.
 */
export async function buscarProcessosCandidatos(
  codPessoas: readonly number[]
): Promise<ProcessoCandidatoRow[]> {
  if (codPessoas.length === 0) return [];
  const lote = loteParametrizado(codPessoas);
  return executeReadOnlyQuery<ProcessoCandidatoRow>(
    `${CTE_ARESTAS}
     SELECT alvo.cod_pessoa      AS codPessoaOrigem,
            a.grupo              AS codGrupo,
            a.relacionada        AS codPessoaRelacionada,
            a.papel              AS papelOrigem,
            a.papelRelacionada   AS papelRelacionada,
            ip.cod_processo      AS codProcesso,
            pr.numero            AS numeroProcesso,
            pr.ano               AS anoProcesso,
            pr.cod_protocolo     AS codProtocolo,
            ip.cod_tipo_interessado  AS codTipoInteressado,
            ip.cod_tipo_qualificacao AS codTipoQualificacao,
            pr.cod_tipo_processo AS codTipoProcesso,
            tp.nome              AS tipoProcessoNome,
            pr.cod_situacao      AS codSituacaoProcesso,
            pr.data_autuacao     AS dataAutuacao
       FROM (VALUES ${lote.fragmento}) AS alvo(cod_pessoa)
       JOIN arestas a ON a.pessoa = alvo.cod_pessoa
       JOIN etce.interessado_processo ip ON ip.cod_pessoa = a.relacionada
       LEFT JOIN etce.processo pr ON pr.cod = ip.cod_processo
       LEFT JOIN etce.tipo_processo tp ON tp.cod = pr.cod_tipo_processo
      ORDER BY alvo.cod_pessoa, a.grupo, a.relacionada, ip.cod_processo`,
    (request) => {
      lote.aplicar(request as never);
      return request;
    }
  );
}

/** Censo estrutural do esquema de consolidacao (Fase 4). Somente agregados. */
export async function medirCensoConsolidacao(): Promise<CensoConsolidacao> {
  const [linha] = await executeReadOnlyQuery<Record<string, number>>(
    `SELECT
       (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoa)                                AS grupos,
       (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoaItem)                            AS itens,
       (SELECT COUNT(DISTINCT cp.cod_pessoa_principal) FROM comum.tConsolidacaoPessoa cp)  AS principaisDistintas,
       (SELECT COUNT(DISTINCT i.cod_pessoa_substituido) FROM comum.tConsolidacaoPessoaItem i) AS substituidasDistintas,
       (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoa cp WHERE cp.cod_pessoa_principal IS NULL) AS gruposSemPrincipal,
       (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoa cp
          WHERE NOT EXISTS (SELECT 1 FROM comum.tConsolidacaoPessoaItem i WHERE i.cod_ConsolidacaoPessoa = cp.cod)) AS gruposSemItem,
       (SELECT COUNT_BIG(*) FROM (
          SELECT cp.cod FROM comum.tConsolidacaoPessoa cp
           GROUP BY cp.cod HAVING COUNT(DISTINCT cp.cod_pessoa_principal) > 1) a)          AS gruposComMultiplasPrincipais,
       (SELECT COUNT_BIG(*) FROM (
          SELECT p.pessoa FROM (
            SELECT cp.cod_pessoa_principal AS pessoa, cp.cod AS grupo FROM comum.tConsolidacaoPessoa cp
            UNION
            SELECT i.cod_pessoa_substituido, i.cod_ConsolidacaoPessoa FROM comum.tConsolidacaoPessoaItem i) p
           GROUP BY p.pessoa HAVING COUNT(DISTINCT p.grupo) > 1) b)                        AS pessoasEmMultiplosGrupos,
       (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoaItem i
          JOIN comum.tConsolidacaoPessoa cp ON cp.cod = i.cod_ConsolidacaoPessoa
         WHERE i.cod_pessoa_substituido = cp.cod_pessoa_principal)                         AS relacoesAutorreferentes,
       (SELECT COUNT_BIG(*) FROM (
          SELECT i.cod_ConsolidacaoPessoa, i.cod_pessoa_substituido FROM comum.tConsolidacaoPessoaItem i
           GROUP BY i.cod_ConsolidacaoPessoa, i.cod_pessoa_substituido HAVING COUNT(*) > 1) c) AS itensDuplicados,
       (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoaItem i
          LEFT JOIN comum.pessoa p ON p.cod = i.cod_pessoa_substituido WHERE p.cod IS NULL) AS substituidasSemCadastro,
       (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoa cp
          LEFT JOIN comum.pessoa p ON p.cod = cp.cod_pessoa_principal WHERE p.cod IS NULL)  AS principaisSemCadastro,
       (SELECT COUNT(DISTINCT cp.cod_status) FROM comum.tConsolidacaoPessoa cp)            AS statusDistintosEmUso,
       (SELECT COUNT_BIG(*) FROM comum.tStatusConsolidacaoPessoa)                          AS statusDoDominio`,
    (request) => request
  );
  return {
    grupos: Number(linha.grupos),
    itens: Number(linha.itens),
    principaisDistintas: Number(linha.principaisDistintas),
    substituidasDistintas: Number(linha.substituidasDistintas),
    gruposSemPrincipal: Number(linha.gruposSemPrincipal),
    gruposSemItem: Number(linha.gruposSemItem),
    gruposComMultiplasPrincipais: Number(linha.gruposComMultiplasPrincipais),
    pessoasEmMultiplosGrupos: Number(linha.pessoasEmMultiplosGrupos),
    relacoesAutorreferentes: Number(linha.relacoesAutorreferentes),
    itensDuplicados: Number(linha.itensDuplicados),
    substituidasSemCadastro: Number(linha.substituidasSemCadastro),
    principaisSemCadastro: Number(linha.principaisSemCadastro),
    statusDistintosEmUso: Number(linha.statusDistintosEmUso),
    statusDoDominio: Number(linha.statusDoDominio)
  };
}

/** Distribuicao de grupos por status e por tipo, para a aba de metadados. */
export async function distribuicaoDeGrupos(): Promise<{
  porStatus: Array<{ cod: number; descricao: string; grupos: number }>;
  porTipo: Array<{ cod: number; descricao: string; grupos: number }>;
}> {
  const porStatus = await executeReadOnlyQuery<{ cod: number; descricao: string | null; grupos: number }>(
    `SELECT TOP (50) st.cod AS cod, st.Descricao AS descricao,
            (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoa cp WHERE cp.cod_status = st.cod) AS grupos
       FROM comum.tStatusConsolidacaoPessoa st ORDER BY st.cod`,
    (request) => request
  );
  const porTipo = await executeReadOnlyQuery<{ cod: number; descricao: string | null; grupos: number }>(
    `SELECT TOP (50) tp.cod AS cod, tp.Descricao AS descricao,
            (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoa cp WHERE cp.cod_tipo = tp.cod) AS grupos
       FROM comum.tTipoConsolidacaoPessoa tp ORDER BY tp.cod`,
    (request) => request
  );
  const mapear = (l: { cod: number; descricao: string | null; grupos: number }) => ({
    cod: Number(l.cod),
    descricao: l.descricao ?? "(sem descricao)",
    grupos: Number(l.grupos)
  });
  return { porStatus: porStatus.map(mapear), porTipo: porTipo.map(mapear) };
}

/**
 * Existencia dos processos candidatos em `etce.processo` (CONS-09).
 *
 * `interessado_processo.cod_processo` nao tem FK garantida para `processo.cod`
 * em toda a base; a checagem confirma em vez de presumir.
 */
export async function contarProcessosInexistentes(codProcessos: readonly string[]): Promise<number> {
  if (codProcessos.length === 0) return 0;
  const fragmento = codProcessos.map((_, i) => `(@proc${i})`).join(", ");
  const [linha] = await executeReadOnlyQuery<{ inexistentes: number }>(
    `SELECT COUNT_BIG(*) AS inexistentes
       FROM (VALUES ${fragmento}) AS alvo(cod)
       LEFT JOIN etce.processo pr ON pr.cod = alvo.cod
      WHERE pr.cod IS NULL`,
    (request) => {
      codProcessos.forEach((c, i) =>
        (request as unknown as { input: (n: string, t: unknown, v: unknown) => void }).input(`proc${i}`, sql.VarChar(20), c)
      );
      return request;
    }
  );
  return Number(linha.inexistentes);
}

/** Um registro por GRUPO, incluindo os grupos SEM item (Fase 4). */
export type GrupoConsolidacaoRow = {
  codGrupo: number;
  codStatus: number;
  descricaoStatus: string | null;
  codTipo: number;
  descricaoTipo: string | null;
  codPessoaPrincipal: number;
  principalExiste: number | boolean;
  quantidadeItens: number;
  pessoasRelacionadasDistintas: number;
  autorreferentes: number;
  dataInicioProcessamento: Date | string | null;
  dataFimProcessamento: Date | string | null;
};

/**
 * Todos os grupos da fonte.
 *
 * `LEFT JOIN` nos itens de proposito: o grupo SEM item precisa aparecer. Um
 * `INNER JOIN` o esconderia — e o grupo vazio e justamente uma das anomalias
 * que o inventario existe para mostrar.
 */
export async function listarGrupos(): Promise<GrupoConsolidacaoRow[]> {
  return executeReadOnlyQuery<GrupoConsolidacaoRow>(
    `SELECT TOP (10000)
            cp.cod                        AS codGrupo,
            cp.cod_status                 AS codStatus,
            st.Descricao                  AS descricaoStatus,
            cp.cod_tipo                   AS codTipo,
            tp.Descricao                  AS descricaoTipo,
            cp.cod_pessoa_principal       AS codPessoaPrincipal,
            CASE WHEN pe.cod IS NULL THEN 0 ELSE 1 END AS principalExiste,
            (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoaItem i
              WHERE i.cod_ConsolidacaoPessoa = cp.cod)                  AS quantidadeItens,
            (SELECT COUNT(DISTINCT i.cod_pessoa_substituido) FROM comum.tConsolidacaoPessoaItem i
              WHERE i.cod_ConsolidacaoPessoa = cp.cod)                  AS pessoasRelacionadasDistintas,
            (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoaItem i
              WHERE i.cod_ConsolidacaoPessoa = cp.cod
                AND i.cod_pessoa_substituido = cp.cod_pessoa_principal) AS autorreferentes,
            cp.DataHoraInicioProcessamento AS dataInicioProcessamento,
            cp.DataHoraFimProcessamento    AS dataFimProcessamento
       FROM comum.tConsolidacaoPessoa cp
       LEFT JOIN comum.tStatusConsolidacaoPessoa st ON st.cod = cp.cod_status
       LEFT JOIN comum.tTipoConsolidacaoPessoa tp ON tp.cod = cp.cod_tipo
       LEFT JOIN comum.pessoa pe ON pe.cod = cp.cod_pessoa_principal
      ORDER BY cp.cod`,
    (request) => request
  );
}

/**
 * RECONCILIACAO do bloco de candidatos (Fase 3).
 *
 * Mede, no mesmo caminho de consulta que gera os candidatos, quantas linhas se
 * perdem em cada etapa. Sem isso, a diferenca entre 6.030 e 5.981 ficaria
 * "explicada" por hipotese.
 */
export async function medirReconciliacaoCandidatos(
  codPessoasElegiveis: readonly number[]
): Promise<{
  censoBruto: number;
  linhasDoUniversoElegivel: number;
  linhasComProcessoInexistente: number;
  linhasComRelacionadaInexistente: number;
}> {
  const [bruto] = await executeReadOnlyQuery<Record<string, number>>(
    `${CTE_ARESTAS},
     universo AS (
       SELECT pj.cod_pessoa FROM comum.pessoa_juridica pj
        WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(pj.cnpj)) <> ''
     ),
     candidatos AS (
       SELECT a.relacionada, ip.cod_processo
         FROM universo u
         JOIN arestas a ON a.pessoa = u.cod_pessoa
         JOIN etce.interessado_processo ip ON ip.cod_pessoa = a.relacionada
     )
     SELECT
       (SELECT COUNT_BIG(*) FROM candidatos)                                     AS censoBruto,
       (SELECT COUNT_BIG(*) FROM candidatos c
          LEFT JOIN etce.processo pr ON pr.cod = c.cod_processo
         WHERE pr.cod IS NULL)                                                   AS linhasComProcessoInexistente,
       (SELECT COUNT_BIG(*) FROM candidatos c
          LEFT JOIN comum.pessoa pe ON pe.cod = c.relacionada
         WHERE pe.cod IS NULL)                                                   AS linhasComRelacionadaInexistente`,
    (request) => request
  );

  // Recorte elegivel: cadastros com CNPJ de digito verificador VALIDO. A
  // diferenca para o bruto sao as exclusoes documentais.
  let linhasDoUniversoElegivel = 0;
  for (const lote of emLotesInterno(codPessoasElegiveis, 500)) {
    const fragmento = lote.map((_, i) => `(@rec${i})`).join(", ");
    const [linha] = await executeReadOnlyQuery<{ total: number }>(
      `${CTE_ARESTAS}
       SELECT COUNT_BIG(*) AS total
         FROM (VALUES ${fragmento}) AS alvo(cod_pessoa)
         JOIN arestas a ON a.pessoa = alvo.cod_pessoa
         JOIN etce.interessado_processo ip ON ip.cod_pessoa = a.relacionada`,
      (request) => {
        lote.forEach((c, i) =>
          (request as unknown as { input: (n: string, v: unknown) => void }).input(`rec${i}`, c)
        );
        return request;
      }
    );
    linhasDoUniversoElegivel += Number(linha.total);
  }

  return {
    censoBruto: Number(bruto.censoBruto),
    linhasDoUniversoElegivel,
    linhasComProcessoInexistente: Number(bruto.linhasComProcessoInexistente),
    linhasComRelacionadaInexistente: Number(bruto.linhasComRelacionadaInexistente)
  };
}

/** Lote local: evita import circular com o repositorio processual. */
function emLotesInterno<T>(itens: readonly T[], tamanho: number): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < itens.length; i += tamanho) lotes.push(itens.slice(i, i + tamanho));
  return lotes;
}

/** Relacionamentos declarados, para a aba de fontes. */
export const RELACIONAMENTOS_CONSOLIDACAO: ReadonlyArray<{
  origem: string;
  destino: string;
  chave: string;
  confianca: "FK_CONFIRMADA" | "SEM_FK_DECLARADA";
  observacao: string;
}> = [
  {
    origem: "comum.tConsolidacaoPessoa",
    destino: "comum.pessoa",
    chave: "cod_pessoa_principal = cod",
    confianca: "FK_CONFIRMADA",
    observacao: "A pessoa principal tem chave estrangeira declarada."
  },
  {
    origem: "comum.tConsolidacaoPessoaItem",
    destino: "comum.tConsolidacaoPessoa",
    chave: "cod_ConsolidacaoPessoa = cod",
    confianca: "FK_CONFIRMADA",
    observacao: "Item pertence ao grupo."
  },
  {
    origem: "comum.tConsolidacaoPessoaItem",
    destino: "comum.pessoa",
    chave: "cod_pessoa_substituido = cod",
    confianca: "SEM_FK_DECLARADA",
    observacao:
      "NAO existe chave estrangeira. Nada garante estruturalmente que o cadastro substituido exista; " +
      "CONS-03 verifica isso a cada execucao."
  }
];
