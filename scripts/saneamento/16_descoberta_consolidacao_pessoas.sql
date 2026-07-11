/* ============================================================================
   16 — Descoberta (somente leitura) das estruturas do sistema
        "Consolidacao de Registros de Pessoas" do eTCM
   ----------------------------------------------------------------------------
   Contexto: a tela legada Consolidacao_Cod_Pessoa.aspx (ASP.NET WebForms +
   DevExpress) sugere um cabecalho de consolidacao (campos cod,
   cod_pessoa_principal, Status, UsuarioSolicitante, DataHoraInicio/Fim
   Processamento) e itens substituidos (colecao tConsolidacaoPessoaItem, com
   cod_pessoa por item). Ver docs/saneamento/13_analise_codigo_legado_consolidacao_pessoas.md.

   REGRAS ABSOLUTAS:
   - SOMENTE LEITURA: apenas SELECT sobre catalogos (INFORMATION_SCHEMA/sys).
   - NAO retorna dados de negocio: nada de nomes, CPF, CNPJ, apenas METADADOS
     (nomes de tabelas/colunas/tipos/relacionamentos).
   - Sem SELECT *; sem EXEC; sem escrita.
   ============================================================================ */

-- 1) Tabelas e views candidatas (consolidacao / pessoa / interessado / alias /
--    unificacao / merge / vinculo / relacionamento)
SELECT TOP (200)
  t.TABLE_SCHEMA,
  t.TABLE_NAME,
  t.TABLE_TYPE
FROM INFORMATION_SCHEMA.TABLES t
WHERE LOWER(t.TABLE_NAME) LIKE '%consolida%'
   OR LOWER(t.TABLE_NAME) LIKE '%pessoa%'
   OR LOWER(t.TABLE_NAME) LIKE '%interessado%'
   OR LOWER(t.TABLE_NAME) LIKE '%alias%'
   OR LOWER(t.TABLE_NAME) LIKE '%unifica%'
   OR LOWER(t.TABLE_NAME) LIKE '%merge%'
   OR LOWER(t.TABLE_NAME) LIKE '%vinculo%'
   OR LOWER(t.TABLE_NAME) LIKE '%relacionamento%'
ORDER BY t.TABLE_SCHEMA, t.TABLE_NAME;

-- 2) Colunas das tabelas de consolidacao (estrutura esperada: cabecalho com
--    cod + cod_pessoa_principal + status; item com cod_consolidacao_pessoa +
--    cod_pessoa)
SELECT TOP (500)
  c.TABLE_SCHEMA,
  c.TABLE_NAME,
  c.COLUMN_NAME,
  c.DATA_TYPE,
  c.CHARACTER_MAXIMUM_LENGTH,
  c.IS_NULLABLE
FROM INFORMATION_SCHEMA.COLUMNS c
WHERE LOWER(c.TABLE_NAME) LIKE '%consolida%'
ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION;

-- 3) Colunas que referenciam pessoa em qualquer tabela candidata
--    (cod_pessoa, cod_pessoa_principal, cod_pessoa_substituida...)
SELECT TOP (500)
  c.TABLE_SCHEMA,
  c.TABLE_NAME,
  c.COLUMN_NAME,
  c.DATA_TYPE
FROM INFORMATION_SCHEMA.COLUMNS c
WHERE LOWER(c.COLUMN_NAME) LIKE 'cod_pessoa%'
  AND (
        LOWER(c.TABLE_NAME) LIKE '%consolida%'
     OR LOWER(c.TABLE_NAME) LIKE '%alias%'
     OR LOWER(c.TABLE_NAME) LIKE '%unifica%'
     OR LOWER(c.TABLE_NAME) LIKE '%vinculo%'
     OR LOWER(c.TABLE_NAME) LIKE '%relacionamento%'
      )
ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION;

-- 4) Chaves estrangeiras envolvendo as tabelas candidatas (linhagem
--    cabecalho -> item -> comum.pessoa)
SELECT TOP (200)
  fk.name               AS fkName,
  sch_parent.name       AS parentSchema,
  tab_parent.name       AS parentTable,
  col_parent.name       AS parentColumn,
  sch_ref.name          AS refSchema,
  tab_ref.name          AS refTable,
  col_ref.name          AS refColumn
FROM sys.foreign_keys fk
INNER JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
INNER JOIN sys.tables tab_parent ON tab_parent.object_id = fkc.parent_object_id
INNER JOIN sys.schemas sch_parent ON sch_parent.schema_id = tab_parent.schema_id
INNER JOIN sys.columns col_parent ON col_parent.object_id = fkc.parent_object_id AND col_parent.column_id = fkc.parent_column_id
INNER JOIN sys.tables tab_ref ON tab_ref.object_id = fkc.referenced_object_id
INNER JOIN sys.schemas sch_ref ON sch_ref.schema_id = tab_ref.schema_id
INNER JOIN sys.columns col_ref ON col_ref.object_id = fkc.referenced_object_id AND col_ref.column_id = fkc.referenced_column_id
WHERE LOWER(tab_parent.name) LIKE '%consolida%'
   OR LOWER(tab_ref.name) LIKE '%consolida%'
ORDER BY sch_parent.name, tab_parent.name, fk.name;

-- 5) Volumetria segura (apenas contagem de linhas por tabela candidata; nao
--    expoe nenhum dado de negocio)
SELECT TOP (100)
  sch.name AS tableSchema,
  tab.name AS tableName,
  SUM(p.rows) AS totalRows
FROM sys.tables tab
INNER JOIN sys.schemas sch ON sch.schema_id = tab.schema_id
INNER JOIN sys.partitions p ON p.object_id = tab.object_id AND p.index_id IN (0, 1)
WHERE LOWER(tab.name) LIKE '%consolida%'
GROUP BY sch.name, tab.name
ORDER BY sch.name, tab.name;

-- 6) Distribuicao de STATUS da consolidacao (se a tabela cabecalho existir com
--    esse nome; ajustar schema/nome conforme resultado das consultas 1-2).
--    A tela legada mostra "Rascunho" e "Solicitado" — hipotese central: a
--    consolidacao da Fundacao Dorina Nowill ainda NAO foi processada, logo os
--    processos continuam espalhados pelos cod_pessoa antigos.
-- SELECT TOP (20) CONVERT(varchar(80), Status) AS statusConsolidacao, COUNT(*) AS total
-- FROM <schema>.<tabela_cabecalho_consolidacao>
-- GROUP BY CONVERT(varchar(80), Status)
-- ORDER BY total DESC;
