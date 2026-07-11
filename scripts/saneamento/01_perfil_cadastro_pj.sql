/* =============================================================================
   01_perfil_cadastro_pj.sql
   OBJETIVO : Perfil geral do cadastro de pessoas na base clonada etcm:
              distribuicao por tipo, presenca em pessoa_juridica/pessoa_fisica,
              CPF nulo (apenas contagem — conteudo de CPF NUNCA e lido).
   ESCOPO   : comum.pessoa, comum.pessoa_juridica, comum.pessoa_fisica,
              comum.tipo_classificacao. Somente agregacoes.
   LIMITES  : nomes de tabelas/colunas sao hipotese tecnica (doc 02); validar
              com DBA. Executar em janela combinada — varre tabelas inteiras.
   SEGURANCA: somente leitura; sem SELECT *; nenhum dado identificavel na saida.
   ============================================================================= */

WITH base AS (
  SELECT
    pe.cod            AS cod_pessoa,
    pe.cod_tipo       AS cod_tipo,
    CASE WHEN pj.cod_pessoa IS NOT NULL THEN 1 ELSE 0 END AS tem_pj,
    CASE WHEN pf.cod_pessoa IS NOT NULL THEN 1 ELSE 0 END AS tem_pf,
    CASE WHEN pf.cod_pessoa IS NOT NULL AND pf.cpf IS NULL THEN 1 ELSE 0 END AS pf_cpf_nulo,
    CASE WHEN pj.cnpj IS NULL OR LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) = '' THEN 1 ELSE 0 END AS pj_cnpj_vazio
  FROM comum.pessoa pe
  LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa = pe.cod
  LEFT JOIN comum.pessoa_fisica  pf ON pf.cod_pessoa = pe.cod
)
SELECT
  b.cod_tipo,
  tc.descricao                                   AS tipo_descricao,
  COUNT(*)                                       AS total_pessoas,
  SUM(b.tem_pj)                                  AS com_pessoa_juridica,
  SUM(b.tem_pf)                                  AS com_pessoa_fisica,
  SUM(b.pf_cpf_nulo)                             AS pf_com_cpf_nulo,
  SUM(CASE WHEN b.tem_pj = 1 AND b.pj_cnpj_vazio = 1 THEN 1 ELSE 0 END) AS pj_com_cnpj_vazio,
  SUM(CASE WHEN b.tem_pj = 0 AND b.tem_pf = 0 THEN 1 ELSE 0 END)        AS sem_extensao_pf_pj
FROM base b
LEFT JOIN comum.tipo_classificacao tc ON tc.cod = b.cod_tipo
GROUP BY b.cod_tipo, tc.descricao
ORDER BY total_pessoas DESC;
