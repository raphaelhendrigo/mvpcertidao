/* =============================================================================
   03_duplicidade_cnpj_cod_pessoa.sql
   OBJETIVO : Detectar (a) CNPJs normalizados associados a mais de um
              cod_pessoa e (b) CNPJs com nomes/razoes sociais divergentes —
              insumo das classes MULTIPLOS_COD_PESSOA_MESMO_CNPJ e
              MULTIPLOS_NOMES_MESMO_CNPJ.
   ESCOPO   : comum.pessoa_juridica + comum.pessoa. Agregacoes + amostra TOP.
   LIMITES  : nomes divergentes usam comparacao normalizada simples (UPPER +
              espacos colapsados no pipeline); aqui aproximamos com UPPER/TRIM.
   SEGURANCA: somente leitura; CNPJ apenas mascarado; nome apenas em contagem
              (nenhum nome completo na saida).
   ============================================================================= */

WITH norm AS (
  SELECT
    pj.cod_pessoa,
    REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '') AS cnpj_norm,
    UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI AS nome_norm
  FROM comum.pessoa_juridica pj
  LEFT JOIN comum.pessoa pe ON pe.cod = pj.cod_pessoa
  WHERE pj.cnpj IS NOT NULL
    AND LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) <> ''
),
agrupado AS (
  SELECT
    cnpj_norm,
    COUNT(DISTINCT cod_pessoa) AS total_cod_pessoa,
    COUNT(DISTINCT nome_norm)  AS total_nomes_distintos
  FROM norm
  WHERE LEN(cnpj_norm) = 14 AND cnpj_norm NOT LIKE '%[^0-9]%'
  GROUP BY cnpj_norm
)
SELECT
  COUNT(*)                                                        AS total_cnpjs_distintos,
  SUM(CASE WHEN total_cod_pessoa > 1 THEN 1 ELSE 0 END)           AS cnpjs_com_multiplos_cod_pessoa,
  SUM(CASE WHEN total_nomes_distintos > 1 THEN 1 ELSE 0 END)      AS cnpjs_com_nomes_divergentes,
  MAX(total_cod_pessoa)                                           AS max_cod_pessoa_por_cnpj
FROM agrupado;

/* Top 50 duplicidades, com CNPJ mascarado */
WITH norm AS (
  SELECT
    pj.cod_pessoa,
    REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '') AS cnpj_norm,
    UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI AS nome_norm
  FROM comum.pessoa_juridica pj
  LEFT JOIN comum.pessoa pe ON pe.cod = pj.cod_pessoa
  WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) <> ''
)
SELECT TOP (50)
  LEFT(cnpj_norm, 2) + '.***.***/****-' + RIGHT(cnpj_norm, 2) AS cnpj_mascarado,
  COUNT(DISTINCT cod_pessoa) AS total_cod_pessoa,
  COUNT(DISTINCT nome_norm)  AS total_nomes_distintos
FROM norm
WHERE LEN(cnpj_norm) = 14 AND cnpj_norm NOT LIKE '%[^0-9]%'
GROUP BY cnpj_norm
HAVING COUNT(DISTINCT cod_pessoa) > 1 OR COUNT(DISTINCT nome_norm) > 1
ORDER BY COUNT(DISTINCT cod_pessoa) DESC, COUNT(DISTINCT nome_norm) DESC;
