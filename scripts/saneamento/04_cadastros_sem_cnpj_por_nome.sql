/* =============================================================================
   04_cadastros_sem_cnpj_por_nome.sql
   OBJETIVO : Quantificar cadastros SEM CNPJ que possuem vinculo processual —
              o "queijo suico" que faz a busca por CNPJ perder processos
              (caso Fundacao Dorina Nowill, expediente 006520/2026).
   ESCOPO   : comum.pessoa sem linha em pessoa_juridica (ou com cnpj vazio),
              cruzado com etce.interessado_processo.
   LIMITES  : nao identifica a qual PJ o cadastro pertence (isso e feito no
              pipeline via equivalencia de nome); aqui apenas dimensiona.
   SEGURANCA: somente leitura; nome sai APENAS como prefixo de 12 caracteres
              (preview minimo para triagem) na amostra TOP.
   ============================================================================= */

WITH sem_cnpj AS (
  SELECT
    pe.cod       AS cod_pessoa,
    pe.cod_tipo  AS cod_tipo,
    CASE WHEN pf.cod_pessoa IS NOT NULL AND pf.cpf IS NULL THEN 1 ELSE 0 END AS pf_cpf_nulo
  FROM comum.pessoa pe
  LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa = pe.cod
  LEFT JOIN comum.pessoa_fisica  pf ON pf.cod_pessoa = pe.cod
  WHERE pj.cod_pessoa IS NULL
     OR pj.cnpj IS NULL
     OR LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) = ''
),
com_processo AS (
  SELECT
    s.cod_pessoa,
    s.cod_tipo,
    s.pf_cpf_nulo,
    COUNT(DISTINCT ip.cod_processo) AS total_processos
  FROM sem_cnpj s
  INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = s.cod_pessoa
  GROUP BY s.cod_pessoa, s.cod_tipo, s.pf_cpf_nulo
)
SELECT
  cod_tipo,
  COUNT(*)              AS cadastros_sem_cnpj_com_processo,
  SUM(pf_cpf_nulo)      AS destes_com_cpf_nulo,
  SUM(total_processos)  AS processos_envolvidos,
  MAX(total_processos)  AS max_processos_num_cadastro
FROM com_processo
GROUP BY cod_tipo
ORDER BY cadastros_sem_cnpj_com_processo DESC;

/* Amostra TOP 50 (preview de nome truncado; sem identificador completo) */
WITH sem_cnpj AS (
  SELECT pe.cod AS cod_pessoa, pe.nome AS nome, pe.cod_tipo
  FROM comum.pessoa pe
  LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa = pe.cod
  WHERE pj.cod_pessoa IS NULL
     OR pj.cnpj IS NULL
     OR LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) = ''
)
SELECT TOP (50)
  s.cod_pessoa,
  s.cod_tipo,
  LEFT(LTRIM(RTRIM(ISNULL(s.nome, ''))), 12) + '...' AS nome_preview,
  COUNT(DISTINCT ip.cod_processo) AS total_processos
FROM sem_cnpj s
INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = s.cod_pessoa
GROUP BY s.cod_pessoa, s.cod_tipo, LEFT(LTRIM(RTRIM(ISNULL(s.nome, ''))), 12)
ORDER BY COUNT(DISTINCT ip.cod_processo) DESC;
