/**
 * CONSULTAS DETALHADAS do inventario de CNPJs — vinculos processuais,
 * julgamentos e consolidacao de pessoas (Fases 1, 6 e 7).
 *
 * ## Desempenho: por que em LOTES e nao por CNPJ
 *
 * Uma consulta por CNPJ produziria o problema N+1: com ~3 mil CNPJs seriam ~3 mil
 * idas ao banco por dimensao. Aqui cada dimensao e resolvida em consultas
 * SET-BASED sobre LOTES de `cod_pessoa`, montados com `VALUES` PARAMETRIZADO —
 * nunca por concatenacao de SQL.
 *
 * Volumetria real da replica (medida em `sys.partitions`, sem varredura):
 * `etce.interessado_processo` 476.919 · `etce.processo` 319.599 ·
 * `etce.Resultado_Sessao_Item` 306.305 · `Resultado_Sessao_Item_Julgamento` 327.095.
 *
 * ## Ligacao processo -> julgamento
 *
 * Nao ha FK direta de julgamento para processo. O caminho confirmado no esquema e
 * pelo PROTOCOLO: `etce.processo.cod_protocolo` = `etce.Resultado_Sessao_Item.cod_protocolo`,
 * e dai para `Resultado_Sessao_Item_Julgamento.cod_sessao_item`. Isso e registrado
 * como relacionamento utilizado na aba de fontes, porque um join por protocolo e
 * mais fraco que uma FK e precisa ficar explicito para quem analisa.
 *
 * ## Seguranca
 *
 * Toda consulta passa por `executeReadOnlyQuery` (guarda anti-escrita), lista
 * colunas EXPLICITAMENTE (nunca `SELECT *`) e **jamais** seleciona
 * `pessoa_fisica.cpf` — o CPF so aparece em predicado `IS NULL`, sem retorno.
 */

import { executeReadOnlyQuery } from "../../db/sqlServer";
import {
  identificadorObrigatorio,
  identificadorOpcional,
  type JulgamentoId,
  type ProcessoId,
  type ProtocoloId,
  type SessaoItemId
} from "./inventory/identificadores";

/** Tamanho de lote de `cod_pessoa` por consulta. Configuravel por ambiente. */
export const DEFAULT_PROCESS_BATCH_SIZE = 500;

/**
 * ATENCAO AO TIPO DOS IDENTIFICADORES.
 *
 * `etce.interessado_processo.cod_processo` (e `etce.processo.cod`) e
 * `varchar(20)` — identificador TEXTUAL no formato `SS/NNNNNN/AAAA`. Trata-lo
 * como numero produz `NaN` em toda linha e colapsa a contagem de processos
 * distintos para 1 sem lancar erro algum.
 *
 * Protocolo, item de sessao e registro de julgamento sao `int` no banco, mas
 * entram aqui como identificadores OPACOS (texto marcado): ser inteiro no
 * armazenamento nao os torna quantidades. Ver `inventory/identificadores.ts`.
 */
export type VinculoProcessualRow = {
  codPessoa: number;
  codProcesso: ProcessoId;
  numeroProcesso: number | null;
  anoProcesso: number | null;
  codProtocolo: ProtocoloId | null;
  interessadoPrincipal: number | boolean | null;
  codTipoInteressado: number | null;
  codTipoQualificacao: number | null;
  /** `etce.processo.cod_tipo_processo` — `smallint NOT NULL`, 46 valores. */
  codTipoProcesso: number | null;
  tipoProcessoNome: string | null;
  tipoProcessoSigla: string | null;
  codSituacaoProcesso: number | null;
  dataAutuacao: Date | string | null;
};

export type JulgamentoRow = {
  codPessoa: number;
  codProcesso: ProcessoId;
  numeroProcesso: number | null;
  anoProcesso: number | null;
  codProtocolo: ProtocoloId | null;
  codSessaoItem: SessaoItemId;
  /**
   * `Resultado_Sessao_Item_Julgamento.cod` — o identificador REAL do registro de
   * julgamento. Unico: 327.095 valores distintos em 327.095 linhas.
   */
  codRegistroJulgamento: JulgamentoId;
  /**
   * `cod_julgamento` NAO identifica o julgamento, apesar do nome: e codigo de
   * DOMINIO (224 valores distintos, 5.202 nulos). Usar `(cod_sessao_item,
   * cod_julgamento)` como chave produziria 16.383 colisoes — medido.
   */
  codJulgamento: string | null;
  descricaoJulgamento: string | null;
  dataDecisao: Date | string | null;
  dataInicioTransito: Date | string | null;
  dataFimTransito: Date | string | null;
};

export type ConsolidacaoRow = {
  codPessoa: number;
  codGrupo: number;
  codPessoaPrincipal: number | null;
  codPessoaSubstituido: number | null;
  codStatus: number | null;
  descricaoStatus: string | null;
};

/**
 * Prefixo dos parametros do lote.
 *
 * NAO usar `@p<N>`: o `msnodesqlv8` (usado na conexao Windows com a replica)
 * declara internamente os seus proprios `@p1`, `@p2`, ... e a colisao faz o SQL
 * Server recusar o lote com "The variable name '@p1' has already been declared".
 * Mesma armadilha ja registrada para o banco gravavel do MVP.
 */
const PREFIXO_PARAM_LOTE = "invLote";

/**
 * Monta a clausula `VALUES` parametrizada para um lote de codigos.
 * Devolve o fragmento e o aplicador de parametros — nada e concatenado como valor.
 */
function loteParametrizado(codigos: readonly number[]): {
  fragmento: string;
  aplicar: (request: { input: (nome: string, valor: unknown) => unknown }) => void;
} {
  const partes = codigos.map((_, i) => `(@${PREFIXO_PARAM_LOTE}${i})`).join(", ");
  return {
    fragmento: partes,
    aplicar: (request) => {
      codigos.forEach((codigo, i) => request.input(`${PREFIXO_PARAM_LOTE}${i}`, codigo));
    }
  };
}

/** Divide uma lista em lotes de tamanho fixo. PURA. */
export function emLotes<T>(itens: readonly T[], tamanho: number): T[][] {
  if (tamanho <= 0) throw new Error("Tamanho de lote deve ser positivo.");
  const lotes: T[][] = [];
  for (let i = 0; i < itens.length; i += tamanho) lotes.push(itens.slice(i, i + tamanho));
  return lotes;
}

/**
 * VINCULOS PROCESSUAIS por `cod_pessoa`.
 *
 * Uma linha por (pessoa, processo, papel): NAO deduplica papeis distintos, porque
 * a mesma pessoa pode figurar no mesmo processo com qualificacoes diferentes e
 * essa distincao e justamente objeto do saneamento.
 */
export async function buscarVinculosProcessuais(
  codPessoas: readonly number[]
): Promise<VinculoProcessualRow[]> {
  if (codPessoas.length === 0) return [];
  const lote = loteParametrizado(codPessoas);
  type Bruto = Omit<VinculoProcessualRow, "codProcesso" | "codProtocolo"> & {
    codProcesso: unknown;
    codProtocolo: unknown;
  };
  const linhas = await executeReadOnlyQuery<Bruto>(
    // `pr.cod_tipo_processo` passa a ser PROJETADO: ate a V3 a coluna existia no
    // esquema (smallint NOT NULL, 46 valores) mas nao era selecionada, o que
    // deixava a celula vazia em 100% das linhas sem motivo real.
    `SELECT ip.cod_pessoa        AS codPessoa,
            ip.cod_processo      AS codProcesso,
            pr.numero            AS numeroProcesso,
            pr.ano               AS anoProcesso,
            pr.cod_protocolo     AS codProtocolo,
            ip.interessado_principal AS interessadoPrincipal,
            ip.cod_tipo_interessado  AS codTipoInteressado,
            ip.cod_tipo_qualificacao AS codTipoQualificacao,
            pr.cod_tipo_processo AS codTipoProcesso,
            tp.nome              AS tipoProcessoNome,
            tp.sigla             AS tipoProcessoSigla,
            pr.cod_situacao      AS codSituacaoProcesso,
            pr.data_autuacao     AS dataAutuacao
       FROM etce.interessado_processo ip
       JOIN (VALUES ${lote.fragmento}) AS alvo(cod_pessoa) ON alvo.cod_pessoa = ip.cod_pessoa
       LEFT JOIN etce.processo pr ON pr.cod = ip.cod_processo
       LEFT JOIN etce.tipo_processo tp ON tp.cod = pr.cod_tipo_processo
      ORDER BY ip.cod_pessoa, ip.cod_processo, ip.cod`,
    (request) => {
      lote.aplicar(request as never);
      return request;
    }
  );

  // A marcacao acontece na FRONTEIRA com o driver: dali para dentro, ninguem mais
  // ve o valor cru e o compilador impede tratar identificador como quantidade.
  return linhas.map((linha) => ({
    ...linha,
    codProcesso: identificadorObrigatorio<"ProcessoId">(linha.codProcesso, "interessado_processo.cod_processo"),
    codProtocolo: identificadorOpcional<"ProtocoloId">(linha.codProtocolo)
  }));
}

/**
 * JULGAMENTOS por `cod_pessoa`, via PROTOCOLO do processo.
 *
 * A descricao textual do julgamento vem de `observacao`/`resumo_julgamento` do
 * proprio registro: nao existe tabela de dominio de `cod_julgamento` confirmada,
 * entao o codigo e devolvido cru e a classificacao fica a cargo do dicionario
 * textual versionado do dominio — nunca inferida aqui.
 */
export async function buscarJulgamentos(codPessoas: readonly number[]): Promise<JulgamentoRow[]> {
  if (codPessoas.length === 0) return [];
  const lote = loteParametrizado(codPessoas);
  type Bruto = Omit<
    JulgamentoRow,
    "codProcesso" | "codProtocolo" | "codSessaoItem" | "codRegistroJulgamento" | "codJulgamento"
  > & {
    codProcesso: unknown;
    codProtocolo: unknown;
    codSessaoItem: unknown;
    codRegistroJulgamento: unknown;
    codJulgamento: unknown;
  };
  const linhas = await executeReadOnlyQuery<Bruto>(
    `SELECT ip.cod_pessoa      AS codPessoa,
            pr.cod             AS codProcesso,
            pr.numero          AS numeroProcesso,
            pr.ano             AS anoProcesso,
            pr.cod_protocolo   AS codProtocolo,
            rsi.cod            AS codSessaoItem,
            rsij.cod           AS codRegistroJulgamento,
            rsij.cod_julgamento AS codJulgamento,
            LEFT(ISNULL(NULLIF(LTRIM(RTRIM(ISNULL(rsij.resumo_julgamento, ''))), ''), ISNULL(rsij.observacao, '')), 400) AS descricaoJulgamento,
            rsij.data_decisao  AS dataDecisao,
            rsij.data_inicio_transito_julgado AS dataInicioTransito,
            rsij.data_fim_transito_julgado    AS dataFimTransito
       FROM etce.interessado_processo ip
       JOIN (VALUES ${lote.fragmento}) AS alvo(cod_pessoa) ON alvo.cod_pessoa = ip.cod_pessoa
       JOIN etce.processo pr ON pr.cod = ip.cod_processo
       JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod_protocolo = pr.cod_protocolo
       JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod
      ORDER BY ip.cod_pessoa, pr.cod, rsij.cod`,
    (request) => {
      lote.aplicar(request as never);
      return request;
    }
  );

  return linhas.map((linha) => ({
    ...linha,
    codProcesso: identificadorObrigatorio<"ProcessoId">(linha.codProcesso, "processo.cod"),
    codProtocolo: identificadorOpcional<"ProtocoloId">(linha.codProtocolo),
    codSessaoItem: identificadorObrigatorio<"SessaoItemId">(linha.codSessaoItem, "Resultado_Sessao_Item.cod"),
    codRegistroJulgamento: identificadorObrigatorio<"JulgamentoId">(
      linha.codRegistroJulgamento,
      "Resultado_Sessao_Item_Julgamento.cod"
    ),
    // Codigo de dominio anulavel: `null` e valor legitimo (5.202 registros).
    codJulgamento: identificadorOpcional<"CodigoJulgamento">(linha.codJulgamento)
  }));
}

/**
 * CONSOLIDACAO de pessoas por `cod_pessoa`.
 *
 * Traz tanto o papel de PRINCIPAL quanto o de SUBSTITUIDO. A consolidacao e
 * EVIDENCIA, nao verdade: o status vem cru e a interpretacao permanece pendente
 * de homologacao institucional.
 */
export async function buscarConsolidacoes(codPessoas: readonly number[]): Promise<ConsolidacaoRow[]> {
  if (codPessoas.length === 0) return [];
  const lote = loteParametrizado(codPessoas);
  return executeReadOnlyQuery<ConsolidacaoRow>(
    `SELECT alvo.cod_pessoa            AS codPessoa,
            cp.cod                     AS codGrupo,
            cp.cod_pessoa_principal    AS codPessoaPrincipal,
            cpi.cod_pessoa_substituido AS codPessoaSubstituido,
            cp.cod_status              AS codStatus,
            st.Descricao               AS descricaoStatus
       FROM (VALUES ${lote.fragmento}) AS alvo(cod_pessoa)
       JOIN comum.tConsolidacaoPessoa cp
         ON cp.cod_pessoa_principal = alvo.cod_pessoa
       LEFT JOIN comum.tConsolidacaoPessoaItem cpi ON cpi.cod_ConsolidacaoPessoa = cp.cod
       LEFT JOIN comum.tStatusConsolidacaoPessoa st ON st.cod = cp.cod_status
      UNION ALL
      SELECT alvo.cod_pessoa            AS codPessoa,
            cp.cod                     AS codGrupo,
            cp.cod_pessoa_principal    AS codPessoaPrincipal,
            cpi.cod_pessoa_substituido AS codPessoaSubstituido,
            cp.cod_status              AS codStatus,
            st.Descricao               AS descricaoStatus
       FROM (VALUES ${lote.fragmento}) AS alvo(cod_pessoa)
       JOIN comum.tConsolidacaoPessoaItem cpi
         ON cpi.cod_pessoa_substituido = alvo.cod_pessoa
       JOIN comum.tConsolidacaoPessoa cp ON cp.cod = cpi.cod_ConsolidacaoPessoa
       LEFT JOIN comum.tStatusConsolidacaoPessoa st ON st.cod = cp.cod_status`,
    (request) => {
      // O mesmo lote alimenta os dois lados do UNION; os nomes @invLote<N> sao unicos
      // por request, entao um unico `aplicar` cobre as duas ocorrencias.
      lote.aplicar(request as never);
      return request;
    }
  );
}

/** Relacionamentos usados, para registrar na aba de fontes (transparencia). */
export const RELACIONAMENTOS_UTILIZADOS: ReadonlyArray<{
  origem: string;
  destino: string;
  chave: string;
  confianca: "FK_CONFIRMADA" | "JOIN_POR_PROTOCOLO" | "JOIN_POR_CODIGO";
  observacao: string;
}> = [
  {
    origem: "comum.pessoa",
    destino: "comum.pessoa_juridica",
    chave: "cod = cod_pessoa",
    confianca: "FK_CONFIRMADA",
    observacao: "Origem do CNPJ."
  },
  {
    origem: "etce.interessado_processo",
    destino: "etce.processo",
    chave: "cod_processo = cod",
    confianca: "FK_CONFIRMADA",
    observacao: "Vinculo pessoa-processo."
  },
  {
    origem: "etce.processo",
    destino: "etce.Resultado_Sessao_Item",
    chave: "cod_protocolo = cod_protocolo",
    confianca: "JOIN_POR_PROTOCOLO",
    observacao:
      "NAO ha FK direta processo->julgamento. O caminho e o protocolo, o que e mais fraco que uma FK: " +
      "protocolos reaproveitados ou divergentes podem gerar associacao indevida. Confianca declarada " +
      "ALTA_EMPIRICA_PENDENTE_HOMOLOGACAO: a ambiguidade e medida a cada execucao, mas o relacionamento " +
      "nunca deve ser documentado como FK_CONFIRMADA."
  },
  {
    origem: "etce.Resultado_Sessao_Item",
    destino: "etce.Resultado_Sessao_Item_Julgamento",
    chave: "cod = cod_sessao_item",
    confianca: "FK_CONFIRMADA",
    observacao: "Itens de julgamento da sessao."
  },
  {
    origem: "comum.tConsolidacaoPessoa",
    destino: "comum.tConsolidacaoPessoaItem",
    chave: "cod = cod_ConsolidacaoPessoa",
    confianca: "FK_CONFIRMADA",
    observacao: "Grupo de consolidacao e seus substituidos."
  }
];
