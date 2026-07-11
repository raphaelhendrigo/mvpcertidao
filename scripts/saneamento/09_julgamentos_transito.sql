/* =============================================================================
   09_julgamentos_transito.sql
   OBJETIVO : Medir cobertura da trilha de julgamento e transito: processos com
              e sem julgamento localizado, julgamentos com/sem data de transito
              e faixa temporal — insumo para PROCESSO_SEM_JULGAMENTO_LOCALIZADO,
              JULGAMENTO_SEM_CLASSIFICACAO e TRANSITO_AUSENTE.
   ESCOPO   : etce.processo -> etce.Resultado_Sessao_Item ->
              etce.Resultado_Sessao_Item_Julgamento -> comum.tipo_classificacao.
   LIMITES  : trilha por cod_protocolo e hipotese (doc 10, Q2-Q5); processos
              multiprotocolo podem escapar. Consulta pesada: rodar em janela.
   SEGURANCA: somente leitura; apenas contagens e anos.
   ============================================================================= */

WITH jt AS (
  SELECT
    p.cod                              AS cod_processo,
    rsij.cod                           AS cod_julgamento_item,
    rsij.cod_julgamento                AS cod_julgamento,
    tc.descricao                       AS julgamento_descricao,
    rsij.data_fim_transito_julgado     AS data_fim_transito
  FROM etce.processo p
  LEFT JOIN etce.Resultado_Sessao_Item rsi  ON rsi.cod_protocolo = p.cod_protocolo
  LEFT JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod
  LEFT JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
)
SELECT
  COUNT(DISTINCT cod_processo)                                                      AS processos_total,
  COUNT(DISTINCT CASE WHEN cod_julgamento_item IS NOT NULL THEN cod_processo END)   AS processos_com_julgamento,
  COUNT(DISTINCT CASE WHEN cod_julgamento_item IS NULL THEN cod_processo END)       AS processos_sem_julgamento,
  COUNT(CASE WHEN cod_julgamento_item IS NOT NULL AND (julgamento_descricao IS NULL OR LTRIM(RTRIM(julgamento_descricao)) = '') THEN 1 END) AS julgamentos_sem_classificacao,
  COUNT(CASE WHEN cod_julgamento_item IS NOT NULL AND data_fim_transito IS NULL THEN 1 END) AS julgamentos_sem_transito,
  COUNT(CASE WHEN data_fim_transito IS NOT NULL THEN 1 END)                         AS julgamentos_com_transito,
  MIN(YEAR(data_fim_transito))                                                      AS transito_ano_min,
  MAX(YEAR(data_fim_transito))                                                      AS transito_ano_max
FROM jt;

/* Distribuicao dos textos de julgamento (dominio, sem dados pessoais) */
SELECT TOP (100)
  ISNULL(tc.descricao, '(sem classificacao)') AS julgamento_descricao,
  COUNT(*) AS total
FROM etce.Resultado_Sessao_Item_Julgamento rsij
LEFT JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
GROUP BY ISNULL(tc.descricao, '(sem classificacao)')
ORDER BY total DESC;
