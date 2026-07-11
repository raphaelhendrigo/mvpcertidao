/* =============================================================================
   06_vinculo_pj_processo.sql
   OBJETIVO : Medir vinculo processual das PJs com CNPJ estrutural valido:
              quantas nao tem processo (candidatas ao modelo 1) e distribuicao
              de processos por PJ (consolidado por CNPJ normalizado).
   ESCOPO   : comum.pessoa_juridica -> etce.interessado_processo -> etce.processo.
   LIMITES  : consolida apenas por CNPJ; aliases sem CNPJ entram no script 04
              e no pipeline. DV completo validado no TypeScript.
   SEGURANCA: somente leitura; sem identificadores na saida (faixas apenas).
   ============================================================================= */

WITH pj_norm AS (
  SELECT
    pj.cod_pessoa,
    REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '') AS cnpj_norm
  FROM comum.pessoa_juridica pj
  WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) <> ''
),
validas AS (
  SELECT cod_pessoa, cnpj_norm
  FROM pj_norm
  WHERE LEN(cnpj_norm) = 14 AND cnpj_norm NOT LIKE '%[^0-9]%'
),
por_cnpj AS (
  SELECT
    v.cnpj_norm,
    COUNT(DISTINCT v.cod_pessoa)     AS total_cod_pessoa,
    COUNT(DISTINCT ip.cod_processo)  AS total_processos
  FROM validas v
  LEFT JOIN etce.interessado_processo ip ON ip.cod_pessoa = v.cod_pessoa
  GROUP BY v.cnpj_norm
)
SELECT
  COUNT(*)                                                    AS cnpjs_consolidados,
  SUM(CASE WHEN total_processos = 0 THEN 1 ELSE 0 END)        AS sem_processo_candidatos_modelo1,
  SUM(CASE WHEN total_processos > 0 THEN 1 ELSE 0 END)        AS com_processo,
  SUM(CASE WHEN total_processos BETWEEN 1 AND 5   THEN 1 ELSE 0 END) AS faixa_1_a_5,
  SUM(CASE WHEN total_processos BETWEEN 6 AND 20  THEN 1 ELSE 0 END) AS faixa_6_a_20,
  SUM(CASE WHEN total_processos BETWEEN 21 AND 100 THEN 1 ELSE 0 END) AS faixa_21_a_100,
  SUM(CASE WHEN total_processos > 100 THEN 1 ELSE 0 END)      AS faixa_acima_100,
  MAX(total_processos)                                        AS max_processos
FROM por_cnpj;
