/**
 * MIGRATION 0002 — menor privilégio REAL por tabela, papéis e segregação de função.
 *
 * MOTIVO (docs/REVISAO_POS_AF13.md D2): a `0001` concedeu CRUD por **schema**.
 * `GRANT ... ON SCHEMA::` alcança TODAS as tabelas do schema — inclusive as
 * administrativas. Medição das permissões efetivas com o processo não elevado
 * mostrou que o runtime podia:
 *   - `INSERT` em `audit.schema_migrations`  → forjar histórico de migration;
 *   - `DELETE` em `dq.*` e `curated.*`       → apagar qualidade e cadastro canônico;
 *   - `UPDATE`/`DELETE` em `app.rule_versions` → alterar regra aprovada.
 *
 * Esta migration NÃO edita a `0001` (proibido). Ela **corrige por cima**:
 *   1. cria papéis por função;
 *   2. revoga os GRANTs amplos por schema dos usuários existentes;
 *   3. concede por TABELA, no papel certo;
 *   4. aplica `DENY` explícito nos objetos críticos (DENY vence GRANT);
 *   5. move os usuários existentes para `mvp_runtime`;
 *   6. cria a segregação revisor × aprovador via stored procedures.
 *
 * `sysadmin` (a identidade de MIGRAÇÃO, em terminal elevado) ignora GRANT/DENY —
 * portanto migrations e administração continuam funcionando normalmente.
 */

import type { AppMigration } from "../appDbMigrations";

export const hardenRuntimePermissions: AppMigration = {
  id: "0002_harden_runtime_permissions",
  name: "Menor privilegio por tabela, papeis por funcao e segregacao revisor x aprovador",
  statements: [
    // ---------------------------------------------------------------------
    // 1) Papéis por função
    // ---------------------------------------------------------------------
    `IF DATABASE_PRINCIPAL_ID(N'mvp_runtime')    IS NULL CREATE ROLE mvp_runtime;`,
    `IF DATABASE_PRINCIPAL_ID(N'mvp_saneamento') IS NULL CREATE ROLE mvp_saneamento;`,
    `IF DATABASE_PRINCIPAL_ID(N'mvp_reviewer')   IS NULL CREATE ROLE mvp_reviewer;`,
    `IF DATABASE_PRINCIPAL_ID(N'mvp_approver')   IS NULL CREATE ROLE mvp_approver;`,
    `IF DATABASE_PRINCIPAL_ID(N'mvp_migrator')   IS NULL CREATE ROLE mvp_migrator;`,

    // ---------------------------------------------------------------------
    // 2) Colunas de RASTREIO da revisão humana (necessárias à segregação).
    //    Aditivas e anuláveis: não quebram dados existentes.
    // ---------------------------------------------------------------------
    `IF COL_LENGTH(N'dq.saneamento_revisao_manual', N'revisor') IS NULL
       ALTER TABLE dq.saneamento_revisao_manual ADD revisor NVARCHAR(150) NULL;`,
    `IF COL_LENGTH(N'dq.saneamento_revisao_manual', N'revisado_em') IS NULL
       ALTER TABLE dq.saneamento_revisao_manual ADD revisado_em DATETIME2(3) NULL;`,
    `IF COL_LENGTH(N'dq.saneamento_revisao_manual', N'aprovador') IS NULL
       ALTER TABLE dq.saneamento_revisao_manual ADD aprovador NVARCHAR(150) NULL;`,
    `IF COL_LENGTH(N'dq.saneamento_revisao_manual', N'aprovado_em') IS NULL
       ALTER TABLE dq.saneamento_revisao_manual ADD aprovado_em DATETIME2(3) NULL;`,

    // ---------------------------------------------------------------------
    // 3) Revogar os GRANTs AMPLOS por schema de todos os usuários não-sistema.
    //    Sem isso, o grant de schema continuaria alcançando as tabelas
    //    administrativas e o endurecimento por tabela seria inócuo.
    // ---------------------------------------------------------------------
    `DECLARE @sql NVARCHAR(MAX) = N'';
     SELECT @sql = @sql + N'REVOKE ' + dp.permission_name COLLATE DATABASE_DEFAULT +
                          N' ON SCHEMA::' + QUOTENAME(s.name) +
                          N' FROM ' + QUOTENAME(pr.name) + N';' + CHAR(10)
     FROM sys.database_permissions dp
     JOIN sys.schemas s          ON s.schema_id = dp.major_id
     JOIN sys.database_principals pr ON pr.principal_id = dp.grantee_principal_id
     WHERE dp.class = 3                                  -- SCHEMA
       AND dp.state_desc = 'GRANT'
       AND s.name IN (N'app', N'dq', N'stage', N'curated', N'audit')
       AND pr.type IN ('S', 'U', 'G')                    -- usuários, não papéis
       AND pr.name NOT IN (N'dbo', N'guest', N'sys', N'INFORMATION_SCHEMA');
     IF @sql <> N'' EXEC sp_executesql @sql;`,

    // ---------------------------------------------------------------------
    // 4) GRANTs por TABELA no papel mvp_runtime (o que a aplicação faz).
    // ---------------------------------------------------------------------
    // app — identidade e uso funcional
    `GRANT SELECT, INSERT, UPDATE ON app.users TO mvp_runtime;`, // tentativas/lockout
    `GRANT SELECT, INSERT, UPDATE, DELETE ON app.sessions TO mvp_runtime;`, // logout/expiração
    `GRANT SELECT, INSERT ON app.query_history TO mvp_runtime;`,
    `GRANT SELECT, INSERT, UPDATE ON app.feedback TO mvp_runtime;`,
    `GRANT SELECT, INSERT, UPDATE ON app.suggestions TO mvp_runtime;`,
    // regra versionada: runtime apenas LÊ. Criar/alterar versão é ato de governança.
    `GRANT SELECT ON app.rule_versions TO mvp_runtime;`,

    // audit — append-only para a aplicação
    `GRANT SELECT, INSERT ON audit.audit_logs TO mvp_runtime;`,
    `GRANT SELECT, INSERT ON audit.incidents TO mvp_runtime;`,
    // histórico de migration: leitura (diagnóstico) e NADA mais.
    `GRANT SELECT ON audit.schema_migrations TO mvp_runtime;`,

    // dq — qualidade de dados
    `GRANT SELECT, INSERT, UPDATE ON dq.saneamento_runs TO mvp_runtime;`,
    `GRANT SELECT, INSERT ON dq.saneamento_metrics TO mvp_runtime;`,
    `GRANT SELECT, INSERT ON dq.saneamento_evidencias TO mvp_runtime;`,
    `GRANT SELECT, INSERT ON dq.saneamento_revisao_manual TO mvp_runtime;`,
    `GRANT SELECT, INSERT ON dq.saneamento_feedback_validacao TO mvp_runtime;`,

    // curated — cadastro canônico: acrescenta e corrige, nunca apaga
    `GRANT SELECT, INSERT, UPDATE ON curated.saneamento_pj_canonica TO mvp_runtime;`,
    `GRANT SELECT, INSERT, UPDATE ON curated.saneamento_pj_alias TO mvp_runtime;`,

    // stage — área descartável: CRUD completo é adequado aqui
    `GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::stage TO mvp_runtime;`,

    // ---------------------------------------------------------------------
    // 5) DENY explícito nos objetos críticos. DENY vence qualquer GRANT futuro,
    //    inclusive um GRANT de schema reintroduzido por engano.
    // ---------------------------------------------------------------------
    `DENY INSERT, UPDATE, DELETE ON audit.schema_migrations TO mvp_runtime;`,
    `DENY UPDATE, DELETE ON audit.audit_logs TO mvp_runtime;`,
    `DENY UPDATE, DELETE ON audit.incidents TO mvp_runtime;`,
    `DENY UPDATE, DELETE ON app.rule_versions TO mvp_runtime;`,
    `DENY INSERT ON app.rule_versions TO mvp_runtime;`,
    `DENY DELETE ON app.users TO mvp_runtime;`,
    `DENY DELETE ON app.query_history TO mvp_runtime;`,
    `DENY DELETE ON app.feedback TO mvp_runtime;`,
    `DENY DELETE ON app.suggestions TO mvp_runtime;`,
    `DENY DELETE ON dq.saneamento_runs TO mvp_runtime;`,
    `DENY UPDATE, DELETE ON dq.saneamento_metrics TO mvp_runtime;`,
    `DENY UPDATE, DELETE ON dq.saneamento_evidencias TO mvp_runtime;`,
    `DENY UPDATE, DELETE ON dq.saneamento_feedback_validacao TO mvp_runtime;`,
    `DENY DELETE ON curated.saneamento_pj_canonica TO mvp_runtime;`,
    `DENY DELETE ON curated.saneamento_pj_alias TO mvp_runtime;`,
    // A transição de estado da revisão humana só ocorre pelas procedures (§6).
    `DENY UPDATE, DELETE ON dq.saneamento_revisao_manual TO mvp_runtime;`,

    // ---------------------------------------------------------------------
    // 6) Segregação de função: revisor registra, APROVADOR aprova — e ninguém
    //    aprova a própria análise. Isso não se expressa em GRANT: exige lógica.
    //    O caminho único de transição são estas procedures.
    // ---------------------------------------------------------------------
    `CREATE OR ALTER PROCEDURE dq.sp_registrar_revisao
       @id INT,
       @revisor NVARCHAR(150),
       @observacao NVARCHAR(2000) = NULL
     AS
     BEGIN
       SET NOCOUNT ON;
       IF @revisor IS NULL OR LTRIM(RTRIM(@revisor)) = N''
         THROW 50010, 'Revisor obrigatorio.', 1;
       IF NOT EXISTS (SELECT 1 FROM dq.saneamento_revisao_manual WHERE id = @id)
         THROW 50011, 'Caso de revisao inexistente.', 1;
       IF EXISTS (SELECT 1 FROM dq.saneamento_revisao_manual
                  WHERE id = @id AND status IN (N'validado', N'rejeitado'))
         THROW 50012, 'Caso ja decidido: reabertura exige governanca.', 1;

       UPDATE dq.saneamento_revisao_manual
          SET status = N'em_analise',
              observacao = @observacao,
              revisor = @revisor,
              revisado_em = SYSUTCDATETIME()
        WHERE id = @id;
     END;`,

    `CREATE OR ALTER PROCEDURE dq.sp_decidir_revisao
       @id INT,
       @aprovador NVARCHAR(150),
       @decisao NVARCHAR(20),          -- 'validado' | 'rejeitado'
       @observacao NVARCHAR(2000) = NULL
     AS
     BEGIN
       SET NOCOUNT ON;
       IF @decisao NOT IN (N'validado', N'rejeitado')
         THROW 50020, 'Decisao invalida: use validado ou rejeitado.', 1;
       IF @aprovador IS NULL OR LTRIM(RTRIM(@aprovador)) = N''
         THROW 50021, 'Aprovador obrigatorio.', 1;

       DECLARE @revisor NVARCHAR(150);
       SELECT @revisor = revisor FROM dq.saneamento_revisao_manual WHERE id = @id;
       IF @@ROWCOUNT = 0 THROW 50022, 'Caso de revisao inexistente.', 1;

       -- SEGREGACAO DE FUNCAO: quem analisou nao homologa a propria analise.
       IF @revisor IS NOT NULL AND @revisor = @aprovador
         THROW 50023, 'Segregacao de funcao: o revisor nao pode aprovar a propria analise.', 1;

       UPDATE dq.saneamento_revisao_manual
          SET status = @decisao,
              aprovador = @aprovador,
              aprovado_em = SYSUTCDATETIME(),
              observacao = COALESCE(@observacao, observacao)
        WHERE id = @id;
     END;`,

    // Papéis de revisão: acesso apenas pelo caminho autorizado.
    `GRANT SELECT ON dq.saneamento_revisao_manual TO mvp_reviewer;`,
    `GRANT EXECUTE ON dq.sp_registrar_revisao TO mvp_reviewer;`,
    `DENY UPDATE, DELETE ON dq.saneamento_revisao_manual TO mvp_reviewer;`,
    `DENY EXECUTE ON dq.sp_decidir_revisao TO mvp_reviewer;`,

    `GRANT SELECT ON dq.saneamento_revisao_manual TO mvp_approver;`,
    `GRANT EXECUTE ON dq.sp_decidir_revisao TO mvp_approver;`,
    `GRANT INSERT, SELECT ON app.rule_versions TO mvp_approver;`,
    `DENY UPDATE, DELETE ON dq.saneamento_revisao_manual TO mvp_approver;`,

    // Papel do pipeline de saneamento (execuções em lote).
    `GRANT SELECT, INSERT, UPDATE ON dq.saneamento_runs TO mvp_saneamento;`,
    `GRANT SELECT, INSERT ON dq.saneamento_metrics TO mvp_saneamento;`,
    `GRANT SELECT, INSERT ON dq.saneamento_evidencias TO mvp_saneamento;`,
    `GRANT SELECT, INSERT ON dq.saneamento_revisao_manual TO mvp_saneamento;`,
    `GRANT SELECT, INSERT, UPDATE ON curated.saneamento_pj_canonica TO mvp_saneamento;`,
    `GRANT SELECT, INSERT, UPDATE ON curated.saneamento_pj_alias TO mvp_saneamento;`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::stage TO mvp_saneamento;`,
    `DENY INSERT, UPDATE, DELETE ON audit.schema_migrations TO mvp_saneamento;`,

    // ---------------------------------------------------------------------
    // 7) Mover os usuários existentes para `mvp_runtime`.
    //    O nome do usuário depende da máquina, então não é fixado aqui.
    // ---------------------------------------------------------------------
    `DECLARE @add NVARCHAR(MAX) = N'';
     SELECT @add = @add + N'ALTER ROLE mvp_runtime ADD MEMBER ' + QUOTENAME(name) + N';' + CHAR(10)
     FROM sys.database_principals
     WHERE type IN ('S', 'U', 'G')
       AND name NOT IN (N'dbo', N'guest', N'sys', N'INFORMATION_SCHEMA')
       AND IS_ROLEMEMBER(N'mvp_runtime', name) = 0;
     IF @add <> N'' EXEC sp_executesql @add;`
  ]
};
