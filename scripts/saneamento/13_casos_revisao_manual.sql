/* =============================================================================
   13_casos_revisao_manual.sql
   OBJETIVO : Listar (mascarado, TOP 100) os casos que exigem revisao manual:
              alerta forte sem transito, processo sem julgamento, papel de
              interessado indefinido — fila preliminar para a UTPA/CP.
   ESCOPO   : mesma trilha do script 12, com saida por caso (mascarada).
   LIMITES  : versao SQL simplificada; a fila oficial e a tabela local
              saneamento_revisao_manual gerada pelo pipeline (com hash).
   SEGURANCA: somente leitura; CNPJ mascarado; sem nomes; numero de processo
              parcialmente mascarado (ano preservado, numero truncado).
   ============================================================================= */

WITH pj_valida AS (
  SELECT
    pj.cod_pessoa,
    REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '') AS cnpj_norm
  FROM comum.pessoa_juridica pj
  WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) <> ''
),
validas AS (
  SELECT cod_pessoa, cnpj_norm FROM pj_valida
  WHERE LEN(cnpj_norm) = 14 AND cnpj_norm NOT LIKE '%[^0-9]%'
),
casos AS (
  SELECT
    v.cnpj_norm,
    p.cod   AS cod_processo,
    p.ano   AS ano_processo,
    MAX(CASE WHEN rsij.cod IS NULL THEN 1 ELSE 0 END) AS sem_julgamento,
    MAX(CASE WHEN (UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
               OR  UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
              AND rsij.data_fim_transito_julgado IS NULL THEN 1 ELSE 0 END) AS alerta_sem_transito,
    MAX(CASE WHEN ip.cod_tipo_interessado IS NULL AND ip.cod_tipo_qualificacao IS NULL THEN 1 ELSE 0 END) AS papel_indefinido
  FROM validas v
  INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = v.cod_pessoa
  INNER JOIN etce.processo p ON p.cod = ip.cod_processo
  LEFT JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod_protocolo = p.cod_protocolo
  LEFT JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod
  LEFT JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
  GROUP BY v.cnpj_norm, p.cod, p.ano
)
SELECT TOP (100)
  LEFT(cnpj_norm, 2) + '.***.***/****-' + RIGHT(cnpj_norm, 2) AS cnpj_mascarado,
  'TC/****' + RIGHT('000000' + CONVERT(varchar(12), cod_processo), 2) + '/' + CONVERT(varchar(4), ano_processo) AS processo_mascarado,
  CASE
    WHEN alerta_sem_transito = 1 THEN 'ALERTA_FORTE_SEM_TRANSITO'
    WHEN sem_julgamento = 1      THEN 'PROCESSO_SEM_JULGAMENTO_LOCALIZADO'
    WHEN papel_indefinido = 1    THEN 'VINCULO_PROCESSUAL_SEM_PAPEL_CLARO'
  END AS motivo_revisao
FROM casos
WHERE alerta_sem_transito = 1 OR sem_julgamento = 1 OR papel_indefinido = 1
ORDER BY alerta_sem_transito DESC, sem_julgamento DESC, ano_processo DESC;
