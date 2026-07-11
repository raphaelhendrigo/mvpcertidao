/* =============================================================================
   08_perfil_tipo_processo_situacao.sql
   OBJETIVO : Distribuicao de processos por tipo e situacao — insumo para as
              perguntas de negocio "arquivado conta?", "em andamento?",
              "Extrapauta?" (doc 10, Q10-Q12).
   ESCOPO   : etce.processo + etce.tipo_processo. Contagens por dominio.
   LIMITES  : cod_situacao sem tabela de dominio confirmada — levantar rotulos
              com DBA; aqui saem apenas codigos e volumes.
   SEGURANCA: somente leitura; nenhum numero de processo individual na saida.
   ============================================================================= */

SELECT TOP (100)
  ISNULL(tp.sigla, '(nulo)')  AS tipo_sigla,
  ISNULL(tp.nome, '(nulo)')   AS tipo_nome,
  COUNT(*)                    AS total_processos,
  MIN(p.ano)                  AS ano_min,
  MAX(p.ano)                  AS ano_max
FROM etce.processo p
LEFT JOIN etce.tipo_processo tp ON tp.cod = p.cod_tipo_processo
GROUP BY ISNULL(tp.sigla, '(nulo)'), ISNULL(tp.nome, '(nulo)')
ORDER BY total_processos DESC;

/* Situacoes (codigos a homologar com DBA) */
SELECT TOP (50)
  ISNULL(CONVERT(varchar(12), p.cod_situacao), '(nulo)') AS cod_situacao,
  COUNT(*) AS total_processos
FROM etce.processo p
GROUP BY ISNULL(CONVERT(varchar(12), p.cod_situacao), '(nulo)')
ORDER BY total_processos DESC;
