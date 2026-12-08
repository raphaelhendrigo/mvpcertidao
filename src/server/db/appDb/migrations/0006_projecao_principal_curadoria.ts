/**
 * MIGRATION 0006 — projeção explícita de principal e revogação auditada de perfil.
 *
 * MOTIVO (ADR-022): a autenticação vive em sql.js e as FKs da curadoria apontam
 * para o `app.users` do SQL Server. Os dois só coincidem porque a migração
 * *shadow* copiou as linhas com `IDENTITY_INSERT` — privilégio de migrator. Nada
 * mantém os dois em sincronia, e o `id` só coincide por efeito colateral de
 * sequência. Esse número é a chave de AUTORIA de uma decisão institucional.
 *
 * Esta migration substitui a coincidência acidental por um vínculo declarado.
 *
 * O QUE ELA CRIA
 *
 *   1. `app.curadoria_principal` — a projeção. Diz, explicitamente, que este
 *      principal do SQL Server corresponde àquele usuário da fonte de
 *      autenticação, identificado pelo seu id IMUTÁVEL naquela fonte. A unique
 *      é sobre `(origem, origem_user_id)`, não sobre o nome: renomear um
 *      usuário não pode fundir nem separar pessoas.
 *
 *   2. Colunas de REVOGAÇÃO em `app.user_perfis_curadoria`. Revogar passa a ser
 *      um UPDATE que marca, não um DELETE que apaga. Quem concedeu, quem
 *      revogou, quando e por quê ficam na linha; o histórico de decisões da
 *      pessoa continua intacto, porque decisão é dela e a trilha é append-only.
 *
 *   3. `audit.provisionamento_eventos` — trilha append-only dos atos
 *      administrativos de identidade. Separada de `audit.curadoria_eventos`
 *      porque aquela é indexada por CASO, e provisionamento não tem caso.
 *
 * O QUE ELA MUDA NAS PERMISSÕES, e por quê
 *
 * A `0005` negava INSERT/UPDATE/DELETE em `app.user_perfis_curadoria` ao
 * runtime, com o comentário de que "quem atribui é a administração, em rota
 * própria". Essa rota nunca existiu — e, com o DENY, não poderia existir: o
 * único escritor possível era o migrator. Isso é exatamente o que o piloto não
 * pode depender.
 *
 * Aqui o runtime recebe INSERT e UPDATE, e **continua sem DELETE**. Menor
 * privilégio não é "não escrever em lugar nenhum": é ter só o que a função
 * exige. A aplicação precisa conceder e revogar; não precisa apagar. O DENY de
 * DELETE é o que torna a revogação auditável em vez de reversível no silêncio.
 *
 * `REVOKE` antes de `GRANT` é obrigatório: um DENY existente vence qualquer
 * GRANT posterior, e `REVOKE` é o comando que remove a entrada de DENY.
 *
 * ADITIVA. Não altera nem remove objeto das migrations 0001–0005.
 */

import type { AppMigration } from "../appDbMigrations";

export const projecaoPrincipalCuradoria: AppMigration = {
  id: "0006_projecao_principal_curadoria",
  name: "Projecao explicita de principal da curadoria e revogacao auditada de perfil",
  statements: [
    // -----------------------------------------------------------------------
    // 1) PROJEÇÃO DE PRINCIPAL
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'app.curadoria_principal', N'U') IS NULL
     CREATE TABLE app.curadoria_principal (
       -- O principal DESTE banco. E o valor que as FKs da 0003/0005 exigem.
       user_id        INT NOT NULL CONSTRAINT PK_app_curadoria_principal PRIMARY KEY,
       -- Qual fonte de autenticacao. Hoje so existe uma; declarar o nome evita
       -- que uma segunda fonte futura colida silenciosamente com esta.
       origem         NVARCHAR(20) NOT NULL CONSTRAINT CK_app_curadoria_principal_origem
                        CHECK (origem IN (N'sqljs')),
       -- Identificador IMUTAVEL do usuario na fonte. Nao e o nome.
       origem_user_id INT NOT NULL,
       -- Nome no momento da projecao. Informativo: nao e chave de nada.
       username       NVARCHAR(150) NOT NULL,
       estado         NVARCHAR(30) NOT NULL CONSTRAINT CK_app_curadoria_principal_estado
                        CHECK (estado IN (N'ATIVO', N'REVOGADO')),
       projetado_por  INT NULL,
       projetado_em   DATETIME2(3) NOT NULL
                        CONSTRAINT DF_app_curadoria_principal_proj DEFAULT (SYSUTCDATETIME()),
       reconciliado_em DATETIME2(3) NULL,
       atualizado_em  DATETIME2(3) NOT NULL
                        CONSTRAINT DF_app_curadoria_principal_atual DEFAULT (SYSUTCDATETIME()),
       -- Uma pessoa da fonte projeta para UM principal, e vice-versa.
       CONSTRAINT UQ_app_curadoria_principal_origem UNIQUE (origem, origem_user_id),
       CONSTRAINT FK_app_curadoria_principal_user FOREIGN KEY (user_id) REFERENCES app.users(id),
       CONSTRAINT FK_app_curadoria_principal_autor FOREIGN KEY (projetado_por) REFERENCES app.users(id)
     );`,

    `IF INDEXPROPERTY(OBJECT_ID(N'app.curadoria_principal'), N'IX_app_curadoria_principal_origem', N'IndexID') IS NULL
     CREATE INDEX IX_app_curadoria_principal_origem ON app.curadoria_principal(origem, origem_user_id);`,

    // -----------------------------------------------------------------------
    // 2) REVOGAÇÃO AUDITADA DE PERFIL
    //
    // Colunas anulaveis e aditivas: linhas existentes continuam validas e
    // significam "concedido e nao revogado", que e o que elas sempre
    // significaram.
    // -----------------------------------------------------------------------
    `IF COL_LENGTH(N'app.user_perfis_curadoria', N'revogado_em') IS NULL
     ALTER TABLE app.user_perfis_curadoria ADD revogado_em DATETIME2(3) NULL;`,
    `IF COL_LENGTH(N'app.user_perfis_curadoria', N'revogado_por') IS NULL
     ALTER TABLE app.user_perfis_curadoria ADD revogado_por INT NULL;`,
    `IF COL_LENGTH(N'app.user_perfis_curadoria', N'revogado_motivo') IS NULL
     ALTER TABLE app.user_perfis_curadoria ADD revogado_motivo NVARCHAR(400) NULL;`,
    `IF COL_LENGTH(N'app.user_perfis_curadoria', N'atualizado_em') IS NULL
     ALTER TABLE app.user_perfis_curadoria ADD atualizado_em DATETIME2(3) NULL;`,

    `IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_app_perfis_curadoria_revogador')
     ALTER TABLE app.user_perfis_curadoria
       ADD CONSTRAINT FK_app_perfis_curadoria_revogador
       FOREIGN KEY (revogado_por) REFERENCES app.users(id);`,

    // Indice para a leitura quente: perfis VIGENTES de um usuario.
    `IF INDEXPROPERTY(OBJECT_ID(N'app.user_perfis_curadoria'), N'IX_app_perfis_curadoria_vigentes', N'IndexID') IS NULL
     CREATE INDEX IX_app_perfis_curadoria_vigentes ON app.user_perfis_curadoria(user_id)
       WHERE revogado_em IS NULL;`,

    // -----------------------------------------------------------------------
    // 3) TRILHA DOS ATOS ADMINISTRATIVOS DE IDENTIDADE
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'audit.provisionamento_eventos', N'U') IS NULL
     CREATE TABLE audit.provisionamento_eventos (
       seq            BIGINT IDENTITY(1,1) CONSTRAINT PK_audit_provisionamento_eventos PRIMARY KEY,
       -- Principal afetado. NULL quando o ato falhou ANTES de existir principal.
       alvo_user_id   INT NULL,
       alvo_origem_user_id INT NULL,
       alvo_username  NVARCHAR(150) NOT NULL,
       -- Quem executou o ato. Vem da sessao, nunca do corpo da requisicao.
       ator_user_id   INT NULL,
       ator_username  NVARCHAR(150) NULL,
       acao           NVARCHAR(60) NOT NULL,
       perfil         NVARCHAR(30) NULL,
       resultado      NVARCHAR(30) NOT NULL CONSTRAINT CK_audit_provisionamento_resultado
                        CHECK (resultado IN (N'CONCLUIDO', N'PENDENTE_SINCRONIZACAO', N'RECUSADO', N'FALHOU')),
       motivo         NVARCHAR(1000) NULL,
       correlacao     NVARCHAR(80) NULL,
       ocorrido_em    DATETIME2(3) NOT NULL
                        CONSTRAINT DF_audit_provisionamento_em DEFAULT (SYSUTCDATETIME())
     );`,

    `IF INDEXPROPERTY(OBJECT_ID(N'audit.provisionamento_eventos'), N'IX_audit_provisionamento_alvo', N'IndexID') IS NULL
     CREATE INDEX IX_audit_provisionamento_alvo ON audit.provisionamento_eventos(alvo_user_id, seq);`,

    // -----------------------------------------------------------------------
    // 4) IDEMPOTÊNCIA DOS ATOS DE PROVISIONAMENTO
    //
    // Mesmo contrato da `dq.curadoria_idempotencia`: mesma chave + mesmo
    // payload devolve o resultado original; mesma chave com payload diferente e
    // CONFLITO. Tabela separada porque o escopo e outro (identidade, nao caso) e
    // porque misturar os dois faria uma limpeza de treino apagar marcas
    // administrativas.
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'app.provisionamento_idempotencia', N'U') IS NULL
     CREATE TABLE app.provisionamento_idempotencia (
       chave          NVARCHAR(120) NOT NULL CONSTRAINT PK_app_provisionamento_idem PRIMARY KEY,
       operacao       NVARCHAR(60) NOT NULL,
       payload_hash   NVARCHAR(128) NOT NULL,
       resultado_json NVARCHAR(MAX) NULL,
       criado_em      DATETIME2(3) NOT NULL
                        CONSTRAINT DF_app_provisionamento_idem_criado DEFAULT (SYSUTCDATETIME())
     );`,

    // -----------------------------------------------------------------------
    // 5) MENOR PRIVILÉGIO
    //
    // O runtime passa a CONCEDER e REVOGAR perfil, porque e a aplicacao que faz
    // esses atos sob autorizacao e auditoria. Continua SEM DELETE em toda a
    // area: revogar marca, nao apaga.
    //
    // REVOKE antes de GRANT: DENY vence GRANT, e REVOKE e o comando que remove
    // a entrada de DENY deixada pela 0005.
    // -----------------------------------------------------------------------
    `IF DATABASE_PRINCIPAL_ID(N'mvp_runtime') IS NOT NULL
     BEGIN
       REVOKE INSERT, UPDATE ON app.user_perfis_curadoria FROM mvp_runtime;
       GRANT SELECT, INSERT, UPDATE ON app.user_perfis_curadoria TO mvp_runtime;
       DENY DELETE ON app.user_perfis_curadoria TO mvp_runtime;

       GRANT SELECT, INSERT, UPDATE ON app.curadoria_principal TO mvp_runtime;
       DENY DELETE ON app.curadoria_principal TO mvp_runtime;

       GRANT SELECT, INSERT ON audit.provisionamento_eventos TO mvp_runtime;
       DENY UPDATE, DELETE ON audit.provisionamento_eventos TO mvp_runtime;

       GRANT SELECT, INSERT ON app.provisionamento_idempotencia TO mvp_runtime;
       DENY UPDATE, DELETE ON app.provisionamento_idempotencia TO mvp_runtime;
     END;`
  ]
};
