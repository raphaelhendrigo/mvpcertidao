/* =====================================================================
   CONTA DE LEITURA DA REPLICA — para execucao pelo DBA.

   ALVO: a instancia da REPLICA do e-TCM. NAO e a instancia do MVP.

   ESTE SCRIPT NAO CONCEDE ESCRITA EM NENHUMA HIPOTESE. Se a revisao
   encontrar aqui um INSERT, UPDATE, DELETE, EXECUTE ou qualquer papel
   que os contenha, o script esta adulterado: nao execute.

   BLOQUEIO B-02. Nada foi executado pela equipe tecnica.
   ===================================================================== */

SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

/* ---------------------------------------------------------------------
   ALLOWLIST — os UNICOS objetos que o detector precisa ler.

   Preencher com o DBA antes de executar. A lista e curta de proposito:
   `GRANT SELECT ON SCHEMA::` alcancaria tudo que for criado no schema no
   futuro, inclusive objetos que ninguem reviu. Conceda objeto a objeto.
   --------------------------------------------------------------------- */
DECLARE @objetos TABLE (nome SYSNAME);
INSERT INTO @objetos (nome) VALUES
    (N'<schema>.<view_ou_tabela_1>'),
    (N'<schema>.<view_ou_tabela_2>');

/* ===================================================================== */
/* 1) LOGIN e USUARIO — somente leitura                                   */
/* ===================================================================== */

IF SUSER_ID(N'mvp_source_reader') IS NULL
    CREATE LOGIN mvp_source_reader
        WITH PASSWORD = N'<TROCAR-SOURCE-READER>',
             CHECK_POLICY = ON;
GO

/* Trocar <banco_da_replica> pelo nome real antes de executar. */
USE [<banco_da_replica>];
GO

IF DATABASE_PRINCIPAL_ID(N'mvp_source_reader') IS NULL
    CREATE USER mvp_source_reader FOR LOGIN mvp_source_reader;
GO

/* ===================================================================== */
/* 2) NEGAR ESCRITA EXPLICITAMENTE                                        */
/*                                                                        */
/* DENY vence qualquer GRANT futuro, inclusive um GRANT de schema         */
/* reintroduzido por engano ou a inclusao acidental da conta num papel.   */
/* Esta e a garantia que o codigo do MVP NAO consegue dar sozinho.        */
/* ===================================================================== */

DENY INSERT, UPDATE, DELETE, ALTER, CONTROL, EXECUTE
    TO mvp_source_reader;
GO

/* Sem db_datareader: ele daria SELECT em TUDO, inclusive no que for
   criado depois. O escopo tem de ser a allowlist, e so ela. */

/* ===================================================================== */
/* 3) SELECT apenas nos objetos da allowlist                              */
/* ===================================================================== */

DECLARE @nome SYSNAME, @sql NVARCHAR(MAX);
DECLARE c CURSOR LOCAL FAST_FORWARD FOR SELECT nome FROM @objetos;
OPEN c;
FETCH NEXT FROM c INTO @nome;
WHILE @@FETCH_STATUS = 0
BEGIN
    IF @nome LIKE N'<%'
        RAISERROR(N'Allowlist nao preenchida: troque os placeholders antes de executar.', 16, 1);
    ELSE IF OBJECT_ID(@nome) IS NULL
        RAISERROR(N'Objeto da allowlist nao existe nesta instancia: %s', 16, 1, @nome);
    ELSE
    BEGIN
        SET @sql = N'GRANT SELECT ON ' + QUOTENAME(PARSENAME(@nome, 2)) + N'.' +
                   QUOTENAME(PARSENAME(@nome, 1)) + N' TO mvp_source_reader;';
        EXEC sp_executesql @sql;
        PRINT @sql;
    END
    FETCH NEXT FROM c INTO @nome;
END
CLOSE c; DEALLOCATE c;
GO

/* ===================================================================== */
/* 4) CONFERENCIA — o que tem de FALHAR                                   */
/*                                                                        */
/* Rodar CONECTADO COMO mvp_source_reader:                                */
/*                                                                        */
/*   SELECT IS_SRVROLEMEMBER('sysadmin');      -- exige 0                 */
/*   SELECT IS_MEMBER('db_owner');             -- exige 0                 */
/*   SELECT TOP (1) * FROM <objeto_allowlist>; -- exige SUCESSO           */
/*   SELECT TOP (1) * FROM <objeto_fora>;      -- exige ERRO de permissao */
/*   UPDATE <objeto_allowlist> SET ...;        -- exige ERRO de permissao */
/*                                                                        */
/* Um teste que so verifica o que FUNCIONA nao prova menor privilegio.    */
/* ===================================================================== */

PRINT N'Leitor da replica criado. Conferir os cinco testes do bloco 4.';
GO
