/* =============================================================================
   05_possiveis_pj_como_pf_cpf_nulo.sql
   OBJETIVO : Dimensionar pessoas cadastradas como "Fisica" (cod_tipo 27) com
              CPF NULO cujo nome sugere pessoa juridica — achado verificado em
              2026-07-06 (cadastros legados da Fundacao Dorina Nowill).
   ESCOPO   : comum.pessoa + comum.pessoa_fisica. Heuristica por tokens
              societarios no nome; agregacao + amostra truncada.
   LIMITES  : heuristica textual gera falsos positivos/negativos; a
              consolidacao definitiva e por equivalencia de nome com PJ
              validada (pipeline). Tokens a homologar com CP/NTI.
   SEGURANCA: somente leitura; CPF usado APENAS em predicado IS NULL (conteudo
              jamais lido); nome apenas como preview truncado na amostra.
   ============================================================================= */

WITH pf_cpf_nulo AS (
  SELECT
    pe.cod  AS cod_pessoa,
    UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI AS nome_norm
  FROM comum.pessoa pe
  INNER JOIN comum.pessoa_fisica pf ON pf.cod_pessoa = pe.cod
  WHERE pf.cpf IS NULL
),
heuristica AS (
  SELECT
    cod_pessoa,
    nome_norm,
    CASE WHEN nome_norm LIKE '%LTDA%'      OR nome_norm LIKE '% S/A%'
      OR nome_norm LIKE '%S.A.%'           OR nome_norm LIKE '%EIRELI%'
      OR nome_norm LIKE '% EPP%'           OR nome_norm LIKE '% ME'
      OR nome_norm LIKE '%FUNDACAO%'       OR nome_norm LIKE '%FUNDAÇÃO%'
      OR nome_norm LIKE '%ASSOCIACAO%'     OR nome_norm LIKE '%ASSOCIAÇÃO%'
      OR nome_norm LIKE '%INSTITUTO%'      OR nome_norm LIKE '%COOPERATIVA%'
      OR nome_norm LIKE '%COMPANHIA%'      OR nome_norm LIKE '% CIA%'
      OR nome_norm LIKE '%CONSORCIO%'      OR nome_norm LIKE '%SOCIEDADE%'
      OR nome_norm LIKE '%COMERCIO%'       OR nome_norm LIKE '%ENGENHARIA%'
      OR nome_norm LIKE '%CONSTRUTORA%'    OR nome_norm LIKE '%SERVICOS%'
    THEN 1 ELSE 0 END AS nome_sugere_pj
  FROM pf_cpf_nulo
)
SELECT
  COUNT(*)                 AS pf_com_cpf_nulo_total,
  SUM(nome_sugere_pj)      AS possiveis_pj_por_token_nome
FROM heuristica;

/* Quantas dessas tem vinculo processual (impacto direto em certidao) */
WITH pf_cpf_nulo AS (
  SELECT pe.cod AS cod_pessoa,
         UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI AS nome_norm
  FROM comum.pessoa pe
  INNER JOIN comum.pessoa_fisica pf ON pf.cod_pessoa = pe.cod
  WHERE pf.cpf IS NULL
)
SELECT TOP (50)
  p.cod_pessoa,
  LEFT(p.nome_norm, 12) + '...'      AS nome_preview,
  COUNT(DISTINCT ip.cod_processo)    AS total_processos
FROM pf_cpf_nulo p
INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = p.cod_pessoa
WHERE p.nome_norm LIKE '%LTDA%' OR p.nome_norm LIKE '%FUNDACAO%' OR p.nome_norm LIKE '%FUNDAÇÃO%'
   OR p.nome_norm LIKE '%ASSOCIACAO%' OR p.nome_norm LIKE '%ASSOCIAÇÃO%' OR p.nome_norm LIKE '%INSTITUTO%'
   OR p.nome_norm LIKE '% S/A%' OR p.nome_norm LIKE '%EIRELI%' OR p.nome_norm LIKE '%COOPERATIVA%'
GROUP BY p.cod_pessoa, LEFT(p.nome_norm, 12)
ORDER BY COUNT(DISTINCT ip.cod_processo) DESC;
