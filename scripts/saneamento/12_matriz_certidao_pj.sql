/* =============================================================================
   12_matriz_certidao_pj.sql
   OBJETIVO : Matriz executiva por CNPJ consolidado: quantos sao candidatos ao
              modelo 1 (sem processo), quantos tem processo, quantos tem alerta
              forte transitado na janela de 8 anos (bloqueio do modelo 2) e
              quantos caem em revisao (sem julgamento/sem transito).
   ESCOPO   : pessoa_juridica (CNPJ estrutural valido) -> interessado_processo
              -> processo -> julgamentos. CONSULTA PESADA: rodar em janela
              acordada com DBA; e a versao SQL do que o pipeline faz em batch.
   LIMITES  : consolida SOMENTE por CNPJ (aliases sem CNPJ: script 04/pipeline);
              termos de alerta sao proxy textual (dicionario 2026.07.02-dic-1).
   SEGURANCA: somente leitura; saida 100% agregada.
   ============================================================================= */

-- Janela MOVEL de 8 anos SEM piso no corte de MIGRACAO (2018-08-19 = carga
-- migrada; decisao 2026-07-15): evidencia com transito dentro da janela conta
-- mesmo anterior ao corte. O corte so limita AFIRMACOES de ausencia.
DECLARE @corte_migracao date     = '2018-08-19';
DECLARE @inicio_janela  datetime = DATEADD(year, -8, GETDATE());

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
proc_julg AS (
  SELECT
    v.cnpj_norm,
    ip.cod_processo,
    MAX(CASE WHEN rsij.cod IS NOT NULL THEN 1 ELSE 0 END) AS tem_julgamento,
    MAX(CASE WHEN (UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
               OR  UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
             THEN 1 ELSE 0 END) AS tem_alerta,
    MAX(CASE WHEN (UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
               OR  UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
              AND rsij.data_fim_transito_julgado >= @inicio_janela
              AND rsij.data_fim_transito_julgado <= GETDATE()
             THEN 1 ELSE 0 END) AS alerta_transito_janela,
    MAX(CASE WHEN (UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
               OR  UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
              AND rsij.data_fim_transito_julgado IS NULL
             THEN 1 ELSE 0 END) AS alerta_sem_transito
  FROM validas v
  INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = v.cod_pessoa
  INNER JOIN etce.processo p ON p.cod = ip.cod_processo
  LEFT JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod_protocolo = p.cod_protocolo
  LEFT JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod
  LEFT JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
  GROUP BY v.cnpj_norm, ip.cod_processo
),
por_cnpj AS (
  SELECT
    cnpj_norm,
    COUNT(DISTINCT cod_processo)                                    AS total_processos,
    SUM(CASE WHEN tem_julgamento = 0 THEN 1 ELSE 0 END)             AS processos_sem_julgamento,
    MAX(alerta_transito_janela)                                     AS tem_irregular_janela,
    MAX(alerta_sem_transito)                                        AS tem_alerta_sem_transito
  FROM proc_julg
  GROUP BY cnpj_norm
),
todas AS (
  SELECT v.cnpj_norm, ISNULL(pc.total_processos, 0) AS total_processos,
         ISNULL(pc.processos_sem_julgamento, 0)     AS processos_sem_julgamento,
         ISNULL(pc.tem_irregular_janela, 0)         AS tem_irregular_janela,
         ISNULL(pc.tem_alerta_sem_transito, 0)      AS tem_alerta_sem_transito
  FROM (SELECT DISTINCT cnpj_norm FROM validas) v
  LEFT JOIN por_cnpj pc ON pc.cnpj_norm = v.cnpj_norm
)
SELECT
  COUNT(*)                                                                    AS cnpjs_consolidados,
  SUM(CASE WHEN total_processos = 0 THEN 1 ELSE 0 END)                        AS candidatos_modelo_1,
  SUM(CASE WHEN total_processos > 0 THEN 1 ELSE 0 END)                        AS com_processo,
  SUM(CASE WHEN tem_irregular_janela = 1 THEN 1 ELSE 0 END)                   AS bloqueio_modelo_2_irregular_janela,
  SUM(CASE WHEN tem_alerta_sem_transito = 1 AND tem_irregular_janela = 0 THEN 1 ELSE 0 END) AS revisao_alerta_sem_transito,
  SUM(CASE WHEN total_processos > 0 AND processos_sem_julgamento = total_processos THEN 1 ELSE 0 END) AS revisao_sem_nenhum_julgamento,
  SUM(CASE WHEN total_processos > 0 AND tem_irregular_janela = 0 AND tem_alerta_sem_transito = 0
            AND processos_sem_julgamento < total_processos THEN 1 ELSE 0 END) AS potenciais_candidatos_modelo_2
FROM todas;
