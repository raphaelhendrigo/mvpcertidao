/* =============================================================================
   07_perfil_tipo_interessado_qualificacao.sql
   OBJETIVO : Distribuicao dos papeis do interessado (tipo/qualificacao) nos
              vinculos processuais — dimensiona VINCULO_PROCESSUAL_SEM_PAPEL_CLARO
              e perfis institucionais (unidade/orgao) vs empresa privada.
   ESCOPO   : etce.interessado_processo + comum.tipo_classificacao.
   LIMITES  : descricoes vem de dominio generico (tipo_classificacao); nulos e
              rotulos "indefinido"/"nao ha" exigem homologacao (doc 10, Q13).
   SEGURANCA: somente leitura; apenas descricoes de dominio e contagens.
   ============================================================================= */

SELECT TOP (100)
  ISNULL(ti.descricao, '(nulo)') AS tipo_interessado,
  ISNULL(tq.descricao, '(nulo)') AS tipo_qualificacao,
  COUNT(*)                       AS total_vinculos,
  COUNT(DISTINCT ip.cod_pessoa)  AS pessoas_distintas,
  COUNT(DISTINCT ip.cod_processo) AS processos_distintos
FROM etce.interessado_processo ip
LEFT JOIN comum.tipo_classificacao ti ON ti.cod = ip.cod_tipo_interessado
LEFT JOIN comum.tipo_classificacao tq ON tq.cod = ip.cod_tipo_qualificacao
GROUP BY ISNULL(ti.descricao, '(nulo)'), ISNULL(tq.descricao, '(nulo)')
ORDER BY total_vinculos DESC;

/* Papel indefinido/ausente (candidatos a revisao) */
SELECT
  SUM(CASE WHEN ip.cod_tipo_interessado IS NULL THEN 1 ELSE 0 END)  AS vinculos_sem_tipo_interessado,
  SUM(CASE WHEN ip.cod_tipo_qualificacao IS NULL THEN 1 ELSE 0 END) AS vinculos_sem_qualificacao,
  COUNT(*)                                                          AS total_vinculos
FROM etce.interessado_processo ip;
