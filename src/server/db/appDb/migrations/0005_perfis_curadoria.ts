/**
 * MIGRATION 0005 — atribuição de perfis de curadoria por usuário.
 *
 * MOTIVO: `app.users.role` guarda UM papel de uma hierarquia de três níveis
 * (`visualizador < analista < admin`). Os perfis de curadoria não são
 * hierárquicos e não são exclusivos: os dois servidores da CP alternam primeira
 * revisão e conferência, então a mesma pessoa carrega `revisor_cp` e
 * `conferente_cp` ao mesmo tempo. Isso não cabe numa coluna única.
 *
 * O que impede alguém de conferir a própria decisão NÃO é o perfil — é
 * `capacidades.autorizarNoCaso`, que olha quem já decidiu naquele caso. Esta
 * tabela apenas diz quem PODE participar do fluxo.
 *
 * DELIBERADO: nenhuma linha é criada por esta migration. §10 diz que "o
 * administrador cadastra os dois servidores e atribui permissões" — atribuir
 * competência de homologação é ato explícito, não efeito colateral de migração.
 * Enquanto a tabela estiver vazia, `perfisDerivadosDoPapelLegado` mantém todos
 * como `auditor` ou `admin_tecnico`, que não decidem.
 *
 * Aditiva.
 */

import type { AppMigration } from "../appDbMigrations";

export const perfisCuradoria: AppMigration = {
  id: "0005_perfis_curadoria",
  name: "Atribuicao de perfis de curadoria por usuario",
  statements: [
    `IF OBJECT_ID(N'app.user_perfis_curadoria', N'U') IS NULL
     CREATE TABLE app.user_perfis_curadoria (
       user_id     INT          NOT NULL,
       perfil      NVARCHAR(30) NOT NULL CONSTRAINT CK_app_perfis_curadoria
                     CHECK (perfil IN (N'revisor_cp', N'conferente_cp', N'supervisor_cp',
                                       N'admin_tecnico', N'auditor', N'robo')),
       atribuido_por INT        NULL,
       atribuido_em  DATETIME2(3) NOT NULL
                       CONSTRAINT DF_app_perfis_curadoria_em DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT PK_app_perfis_curadoria PRIMARY KEY (user_id, perfil),
       CONSTRAINT FK_app_perfis_curadoria_user FOREIGN KEY (user_id)
         REFERENCES app.users(id) ON DELETE CASCADE,
       CONSTRAINT FK_app_perfis_curadoria_autor FOREIGN KEY (atribuido_por)
         REFERENCES app.users(id)
     );`,

    `IF INDEXPROPERTY(OBJECT_ID(N'app.user_perfis_curadoria'), N'IX_app_perfis_curadoria_user', N'IndexID') IS NULL
     CREATE INDEX IX_app_perfis_curadoria_user ON app.user_perfis_curadoria(user_id);`,

    // O runtime LÊ os perfis; quem atribui é a administração, em rota própria.
    // Sem DELETE para o runtime: revogar perfil é ato administrativo auditado.
    `IF DATABASE_PRINCIPAL_ID(N'mvp_runtime') IS NOT NULL
     BEGIN
       GRANT SELECT ON app.user_perfis_curadoria TO mvp_runtime;
       DENY INSERT, UPDATE, DELETE ON app.user_perfis_curadoria TO mvp_runtime;
     END;`
  ]
};
