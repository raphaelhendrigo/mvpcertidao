/* =============================================================================
   11_fontes_financeiras_sis_etce.sql
   OBJETIVO : Descobrir quais fontes financeiras complementares existem na
              replica (SIS.Divida, SIS.DividaPagamento, SIS.Certidao,
              etce.multa/multas) e seus volumes, sem interpretar semantica.
   ESCOPO   : INFORMATION_SCHEMA + contagens condicionais por juncao com
              INFORMATION_SCHEMA (sem SQL dinamico, que e proibido aqui).
   LIMITES  : contagem por tabela requer que ela exista; os SELECTs de contagem
              abaixo estao separados por tabela e podem falhar individualmente
              se o objeto nao existir — rodar bloco a bloco no SSMS.
              Semantica (debito/quitacao/parcelamento) e pergunta ao DBA (Q9).
   SEGURANCA: somente leitura; apenas metadados e contagens.
   ============================================================================= */

/* Bloco A — inventario de objetos candidatos */
SELECT t.TABLE_SCHEMA, t.TABLE_NAME
FROM INFORMATION_SCHEMA.TABLES t
WHERE (t.TABLE_SCHEMA = 'SIS'  AND t.TABLE_NAME IN ('Divida', 'DividaPagamento', 'Certidao'))
   OR (t.TABLE_SCHEMA = 'etce' AND t.TABLE_NAME IN ('multa', 'multas'))
ORDER BY t.TABLE_SCHEMA, t.TABLE_NAME;

/* Bloco B — colunas dos objetos encontrados (para mapear chaves de juncao) */
SELECT c.TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME, c.DATA_TYPE
FROM INFORMATION_SCHEMA.COLUMNS c
WHERE (c.TABLE_SCHEMA = 'SIS'  AND c.TABLE_NAME IN ('Divida', 'DividaPagamento', 'Certidao'))
   OR (c.TABLE_SCHEMA = 'etce' AND c.TABLE_NAME IN ('multa', 'multas'))
ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION;

/* Bloco C — contagens (rodar somente para tabelas listadas no Bloco A)
SELECT COUNT_BIG(*) AS total_sis_divida            FROM SIS.Divida;
SELECT COUNT_BIG(*) AS total_sis_divida_pagamento  FROM SIS.DividaPagamento;
SELECT COUNT_BIG(*) AS total_sis_certidao          FROM SIS.Certidao;
SELECT COUNT_BIG(*) AS total_etce_multa            FROM etce.multa;
SELECT COUNT_BIG(*) AS total_etce_multas           FROM etce.multas;
*/
