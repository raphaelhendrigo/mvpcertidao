/* =============================================================================
   10_irregularidade_transito_8_anos.sql
   OBJETIVO : Dimensionar julgamentos com termo de alerta forte (IRREGULAR/
              MULTA, dicionario 2026.07.02-dic-1) e transito em julgado, dentro
              e fora da janela de 8 anos — nucleo do modelo 2 de certidao.
   ESCOPO   : Resultado_Sessao_Item_Julgamento + tipo_classificacao + processo.
   LIMITES  : termos sao PROXY textual pendente de homologacao (doc 10, Q6-Q8);
              janela MOVEL de 8 anos calculada com GETDATE() no momento da
              execucao; corte de MIGRACAO dos legados = 2018-08-19 (limite de
              completude da base replicada, nao criterio da certidao).
   SEGURANCA: somente leitura; agregacoes por ano; nenhum processo identificado.
   ============================================================================= */

DECLARE @corte_migracao date    = '2018-08-19';                    -- carga migrada dos legados (FIXO, decisao 2026-07-15)
DECLARE @inicio_janela  datetime = DATEADD(year, -8, GETDATE());   -- janela MOVEL de 8 anos

WITH alertas AS (
  SELECT
    p.cod                          AS cod_processo,
    rsij.data_fim_transito_julgado AS data_fim_transito,
    UPPER(ISNULL(tc.descricao, '')) COLLATE Latin1_General_CI_AI AS julgamento_norm
  FROM etce.processo p
  INNER JOIN etce.Resultado_Sessao_Item rsi  ON rsi.cod_protocolo = p.cod_protocolo
  INNER JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod
  LEFT JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
  WHERE tc.descricao IS NOT NULL
    AND (UPPER(tc.descricao) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
      OR UPPER(tc.descricao) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
)
SELECT
  COUNT(DISTINCT cod_processo)                                                       AS processos_com_alerta_forte,
  COUNT(DISTINCT CASE WHEN data_fim_transito IS NULL THEN cod_processo END)          AS alerta_sem_transito,
  COUNT(DISTINCT CASE WHEN data_fim_transito IS NOT NULL THEN cod_processo END)      AS alerta_com_transito,
  COUNT(DISTINCT CASE WHEN data_fim_transito >= @inicio_janela
                        AND data_fim_transito <= GETDATE() THEN cod_processo END)    AS alerta_transito_janela_8_anos,
  COUNT(DISTINCT CASE WHEN data_fim_transito < @inicio_janela THEN cod_processo END) AS alerta_transito_fora_janela,
  COUNT(DISTINCT CASE WHEN data_fim_transito < @corte_migracao THEN cod_processo END) AS alerta_transito_antes_migracao
FROM alertas;

/* Distribuicao por ano de transito (ultimos 12 anos) */
WITH alertas AS (
  SELECT
    p.cod AS cod_processo,
    rsij.data_fim_transito_julgado AS data_fim_transito
  FROM etce.processo p
  INNER JOIN etce.Resultado_Sessao_Item rsi  ON rsi.cod_protocolo = p.cod_protocolo
  INNER JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod
  LEFT JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
  WHERE (UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
      OR UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
    AND rsij.data_fim_transito_julgado IS NOT NULL
    AND rsij.data_fim_transito_julgado >= DATEADD(year, -12, GETDATE())
)
SELECT YEAR(data_fim_transito) AS ano_transito, COUNT(DISTINCT cod_processo) AS processos
FROM alertas
GROUP BY YEAR(data_fim_transito)
ORDER BY ano_transito DESC;
