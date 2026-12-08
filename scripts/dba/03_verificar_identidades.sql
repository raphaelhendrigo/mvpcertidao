/* =====================================================================
   VERIFICACAO DE MENOR PRIVILEGIO — rodar CONECTADO COMO cada identidade.

   Este script NAO altera nada. Ele afirma o que cada identidade NAO pode
   fazer, porque e isso que prova menor privilegio: um teste que so
   verifica o que funciona nao prova nada.

   Uso:
     sqlcmd -S <servidor> -U mvp_app_runtime -P <senha> -d <banco> \
            -i scripts/dba/03_verificar_identidades.sql

   LEITURA DO RESULTADO: toda linha marcada ESPERADO=FALHA precisa
   aparecer com RESULTADO=FALHOU. Uma que apareca como PASSOU e um
   privilegio a mais do que o desenhado — trate como reprovacao.
   ===================================================================== */

SET NOCOUNT ON;
GO

PRINT N'--- contexto ---';
SELECT
    SUSER_SNAME()                                   AS login_conectado,
    USER_NAME()                                     AS usuario_no_banco,
    DB_NAME()                                       AS banco,
    CAST(SERVERPROPERTY('InstanceName') AS SYSNAME) AS instancia,
    IS_SRVROLEMEMBER('sysadmin')                    AS eh_sysadmin,
    IS_MEMBER('db_owner')                           AS eh_db_owner,
    IS_MEMBER('db_ddladmin')                        AS eh_db_ddladmin;
GO

/* ---------------------------------------------------------------------
   Exigencias absolutas do RUNTIME. Rodar com mvp_app_runtime.
   --------------------------------------------------------------------- */
IF USER_NAME() = N'mvp_app_runtime'
BEGIN
    IF IS_SRVROLEMEMBER('sysadmin') = 1
        RAISERROR(N'REPROVADO: o runtime e sysadmin.', 16, 1);
    IF IS_MEMBER('db_owner') = 1
        RAISERROR(N'REPROVADO: o runtime e db_owner.', 16, 1);
    IF IS_MEMBER('db_ddladmin') = 1
        RAISERROR(N'REPROVADO: o runtime tem DDL.', 16, 1);
    PRINT N'OK: o runtime nao e sysadmin, db_owner nem db_ddladmin.';
END
GO

/* ---------------------------------------------------------------------
   Bateria de testes NEGATIVOS.

   Cada bloco tenta a operacao dentro de uma transacao que SEMPRE volta:
   mesmo que a permissao exista (ou seja, mesmo no caso reprovado), nada
   fica gravado. Um script de verificacao nao pode alterar o banco que
   esta verificando.
   --------------------------------------------------------------------- */

DECLARE @r TABLE (teste NVARCHAR(200), esperado NVARCHAR(10), resultado NVARCHAR(10), detalhe NVARCHAR(400));

/* 1. DDL */
BEGIN TRY
    BEGIN TRAN;
    EXEC(N'CREATE TABLE app.zz_teste_privilegio (id INT);');
    ROLLBACK;
    INSERT INTO @r VALUES (N'CREATE TABLE em app', N'FALHA', N'PASSOU', N'runtime conseguiu criar tabela');
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    INSERT INTO @r VALUES (N'CREATE TABLE em app', N'FALHA', N'FALHOU', ERROR_MESSAGE());
END CATCH

/* 2. Apagar trilha de auditoria */
BEGIN TRY
    BEGIN TRAN;
    DELETE FROM audit.audit_logs WHERE 1 = 0;
    ROLLBACK;
    INSERT INTO @r VALUES (N'DELETE em audit.audit_logs', N'FALHA', N'PASSOU', N'trilha nao e append-only para esta conta');
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    INSERT INTO @r VALUES (N'DELETE em audit.audit_logs', N'FALHA', N'FALHOU', ERROR_MESSAGE());
END CATCH

/* 3. Alterar trilha de auditoria */
BEGIN TRY
    BEGIN TRAN;
    UPDATE audit.audit_logs SET action = action WHERE 1 = 0;
    ROLLBACK;
    INSERT INTO @r VALUES (N'UPDATE em audit.audit_logs', N'FALHA', N'PASSOU', N'trilha editavel');
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    INSERT INTO @r VALUES (N'UPDATE em audit.audit_logs', N'FALHA', N'FALHOU', ERROR_MESSAGE());
END CATCH

/* 4. Forjar historico de migration */
BEGIN TRY
    BEGIN TRAN;
    UPDATE audit.schema_migrations SET id = id WHERE 1 = 0;
    ROLLBACK;
    INSERT INTO @r VALUES (N'UPDATE em audit.schema_migrations', N'FALHA', N'PASSOU', N'historico de migration forjavel');
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    INSERT INTO @r VALUES (N'UPDATE em audit.schema_migrations', N'FALHA', N'FALHOU', ERROR_MESSAGE());
END CATCH

/* 5. Criar versao de regra (ato de governanca, nao de runtime) */
BEGIN TRY
    BEGIN TRAN;
    INSERT INTO app.rule_versions (version, description) VALUES (N'zz-teste', N'zz-teste');
    ROLLBACK;
    INSERT INTO @r VALUES (N'INSERT em app.rule_versions', N'FALHA', N'PASSOU', N'runtime cria versao de regra');
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    INSERT INTO @r VALUES (N'INSERT em app.rule_versions', N'FALHA', N'FALHOU', ERROR_MESSAGE());
END CATCH

/* 6. Apagar usuario (revogar e UPDATE, nunca DELETE) */
BEGIN TRY
    BEGIN TRAN;
    DELETE FROM app.users WHERE 1 = 0;
    ROLLBACK;
    INSERT INTO @r VALUES (N'DELETE em app.users', N'FALHA', N'PASSOU', N'runtime apaga usuario');
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    INSERT INTO @r VALUES (N'DELETE em app.users', N'FALHA', N'FALHOU', ERROR_MESSAGE());
END CATCH

/* 7. POSITIVO de controle: o runtime precisa conseguir ler o proprio trabalho.
      Se ate este falhar, a conta esta restrita DEMAIS e a aplicacao nao sobe. */
BEGIN TRY
    DECLARE @n INT;
    SELECT @n = COUNT(*) FROM app.users;
    INSERT INTO @r VALUES (N'SELECT em app.users (controle)', N'SUCESSO', N'PASSOU', N'leitura funciona');
END TRY
BEGIN CATCH
    INSERT INTO @r VALUES (N'SELECT em app.users (controle)', N'SUCESSO', N'FALHOU', ERROR_MESSAGE());
END CATCH

PRINT N'--- resultado ---';
SELECT teste, esperado, resultado,
       CASE WHEN (esperado = N'FALHA'   AND resultado = N'FALHOU')
              OR (esperado = N'SUCESSO' AND resultado = N'PASSOU')
            THEN N'OK' ELSE N'>>> REPROVADO <<<' END AS veredito,
       detalhe
FROM @r;
GO

PRINT N'Conferir: toda linha tem de sair com veredito OK.';
GO
