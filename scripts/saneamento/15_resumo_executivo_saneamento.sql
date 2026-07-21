/* =============================================================================
   15_resumo_executivo_saneamento.sql
   OBJETIVO : Painel executivo em uma unica saida: volumes de cadastro,
              qualidade de CNPJ, cadastros sem CNPJ com processo, possiveis
              PJ-como-PF e cobertura de julgamento/transito. Consolida os
              indicadores dos scripts 01-10 para apresentacao (CP/NTI/DBA).
   ESCOPO   : subconsultas agregadas independentes; rodar em janela (varre
              tabelas grandes mais de uma vez — preferir o relatorio do
              pipeline `saneamento:profile` no dia a dia).
   LIMITES  : mesmos dos scripts de origem (trilha/termos nao homologados).
   SEGURANCA: somente leitura; saida 100% agregada, sem identificaveis.
   ============================================================================= */

-- Janela MOVEL de 8 anos SEM piso no corte de MIGRACAO (2018-08-19 = carga
-- migrada; decisao 2026-07-15): evidencia com transito dentro da janela conta
-- mesmo anterior ao corte. O corte so limita AFIRMACOES de ausencia.
DECLARE @corte_migracao date     = '2018-08-19';
DECLARE @inicio_janela  datetime = DATEADD(year, -8, GETDATE());

SELECT
  (SELECT COUNT(*) FROM comum.pessoa)                                            AS pessoas_total,
  (SELECT COUNT(*) FROM comum.pessoa_juridica)                                   AS pessoas_juridicas_total,
  (SELECT COUNT(*) FROM comum.pessoa_fisica)                                     AS pessoas_fisicas_total,
  (SELECT COUNT(*) FROM comum.pessoa_fisica pf WHERE pf.cpf IS NULL)             AS pf_com_cpf_nulo,
  (SELECT COUNT(*)
     FROM comum.pessoa_juridica pj
    WHERE pj.cnpj IS NULL OR LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) = '')   AS pj_com_cnpj_ausente,
  (SELECT COUNT(DISTINCT REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', ''))
     FROM comum.pessoa_juridica pj
    WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) <> '') AS cnpjs_distintos_normalizados,
  (SELECT COUNT(*) FROM etce.processo)                                           AS processos_total,
  (SELECT COUNT(*) FROM etce.interessado_processo)                               AS vinculos_interessado_total,
  (SELECT COUNT(*) FROM etce.Resultado_Sessao_Item_Julgamento)                   AS julgamentos_total,
  (SELECT COUNT(*)
     FROM etce.Resultado_Sessao_Item_Julgamento rsij
    WHERE rsij.data_fim_transito_julgado IS NOT NULL)                            AS julgamentos_com_transito,
  (SELECT COUNT(*)
     FROM etce.Resultado_Sessao_Item_Julgamento rsij
    INNER JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
    WHERE (UPPER(tc.descricao) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
        OR UPPER(tc.descricao) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
      AND rsij.data_fim_transito_julgado >= @inicio_janela
      AND rsij.data_fim_transito_julgado <= GETDATE())                           AS julgamentos_alerta_janela_8_anos;
