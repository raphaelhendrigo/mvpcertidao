/* =============================================================================
   02_qualidade_cnpj.sql
   OBJETIVO : Medir a qualidade do campo cnpj em comum.pessoa_juridica:
              nulo/vazio, tamanho apos normalizacao, caracteres nao numericos,
              digitos todos iguais (invalido classico).
   ESCOPO   : comum.pessoa_juridica. Somente agregacoes; amostra mascarada.
   LIMITES  : a validacao completa de digito verificador (DV mod 11) e feita
              no pipeline TypeScript (isValidCnpj); aqui apenas checagens
              estruturais possiveis em SQL puro.
   SEGURANCA: somente leitura; CNPJ aparece APENAS mascarado (2 primeiros e
              2 ultimos digitos) e so na amostra final limitada por TOP.
   ============================================================================= */

WITH norm AS (
  SELECT
    pj.cod_pessoa,
    REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '') AS cnpj_norm
  FROM comum.pessoa_juridica pj
),
classific AS (
  SELECT
    cod_pessoa,
    cnpj_norm,
    CASE
      WHEN cnpj_norm IS NULL OR cnpj_norm = '' THEN 'CNPJ_AUSENTE'
      WHEN cnpj_norm LIKE '%[^0-9]%'           THEN 'CNPJ_NAO_NUMERICO'
      WHEN LEN(cnpj_norm) <> 14                THEN 'CNPJ_TAMANHO_INVALIDO'
      WHEN cnpj_norm = REPLICATE(LEFT(cnpj_norm, 1), 14) THEN 'CNPJ_DIGITOS_REPETIDOS'
      ELSE 'CNPJ_ESTRUTURA_OK'
    END AS classe_estrutural
  FROM norm
)
SELECT classe_estrutural, COUNT(*) AS total
FROM classific
GROUP BY classe_estrutural
ORDER BY total DESC;

/* Amostra mascarada dos problemas estruturais (para conferencia manual) */
WITH norm AS (
  SELECT
    pj.cod_pessoa,
    REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '') AS cnpj_norm
  FROM comum.pessoa_juridica pj
)
SELECT TOP (50)
  n.cod_pessoa,
  CASE
    WHEN n.cnpj_norm IS NULL OR n.cnpj_norm = '' THEN '(vazio)'
    WHEN LEN(n.cnpj_norm) >= 4
      THEN LEFT(n.cnpj_norm, 2) + '.***.***/****-' + RIGHT(n.cnpj_norm, 2)
    ELSE '(mascara indisponivel)'
  END AS cnpj_mascarado,
  LEN(ISNULL(n.cnpj_norm, '')) AS tamanho_normalizado
FROM norm n
WHERE n.cnpj_norm IS NULL OR n.cnpj_norm = ''
   OR n.cnpj_norm LIKE '%[^0-9]%'
   OR LEN(n.cnpj_norm) <> 14
ORDER BY n.cod_pessoa;
