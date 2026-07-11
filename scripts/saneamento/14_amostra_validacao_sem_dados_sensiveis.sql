/* =============================================================================
   14_amostra_validacao_sem_dados_sensiveis.sql
   OBJETIVO : Gerar amostra estratificada (TOP 20 por estrato) para o protocolo
              de validacao humana (doc 07), SEM dados sensiveis: CNPJ mascarado,
              contagens e estrato. O validador confere na fonte oficial (eTCM)
              usando meios proprios.
   ESCOPO   : consolidacao por CNPJ (trilha dos scripts 06/12).
   LIMITES  : amostra por TOP (nao aleatoria); para sorteio real usar o export
              do pipeline com ORDER BY NEWID() e autorizado pelo DBA (custo).
   SEGURANCA: somente leitura; nenhuma coluna identificavel alem da mascara.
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
consolidado AS (
  SELECT
    v.cnpj_norm,
    COUNT(DISTINCT v.cod_pessoa)    AS total_cod_pessoa,
    COUNT(DISTINCT ip.cod_processo) AS total_processos
  FROM validas v
  LEFT JOIN etce.interessado_processo ip ON ip.cod_pessoa = v.cod_pessoa
  GROUP BY v.cnpj_norm
),
amostra AS (
  SELECT TOP (20) 'SEM_PROCESSO_CANDIDATO_MODELO_1' AS estrato, cnpj_norm, total_cod_pessoa, total_processos
  FROM consolidado WHERE total_processos = 0
  UNION ALL
  SELECT TOP (20) 'COM_PROCESSO', cnpj_norm, total_cod_pessoa, total_processos
  FROM consolidado WHERE total_processos BETWEEN 1 AND 10
  UNION ALL
  SELECT TOP (20) 'MULTIPLOS_COD_PESSOA', cnpj_norm, total_cod_pessoa, total_processos
  FROM consolidado WHERE total_cod_pessoa > 1
)
SELECT
  estrato,
  LEFT(cnpj_norm, 2) + '.***.***/****-' + RIGHT(cnpj_norm, 2) AS cnpj_mascarado,
  total_cod_pessoa,
  total_processos
FROM amostra
ORDER BY estrato, total_processos DESC;
