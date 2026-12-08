import type { AppMigration } from "../appDbMigrations";

/**
 * MIGRATION 0012 — revisores plenos e operações humanas da consolidação (ADR-024).
 *
 * Aditiva: só AMPLIA domínios de CHECK e acrescenta coluna anulável. Linhas
 * existentes continuam válidas e o código anterior continua funcionando.
 *
 *   - `curador_pleno` passa a ser perfil aceito;
 *   - entidade ganha estado técnico `EXCLUIDA` (exclusão LÓGICA, reversível) e
 *     estados de revisão `SEPARADO` e `UNIDO`;
 *   - histórico ganha `chave_idempotencia` (só na linha principal de cada ato
 *     humano), única quando presente: reenvio devolve o mesmo desfecho.
 *
 * As CHECKs da 0011 foram criadas sem nome; são localizadas pela coluna e
 * recriadas com nome estável. Nada é apagado: histórico e vínculos permanecem.
 */
const recriarCheck = (coluna: string, nome: string, valores: string[]) =>
  `DECLARE @n sysname, @s nvarchar(400);
   SELECT @n = cc.name FROM sys.check_constraints cc
     JOIN sys.columns c ON c.object_id = cc.parent_object_id AND c.column_id = cc.parent_column_id
    WHERE cc.parent_object_id = OBJECT_ID(N'curated.consolidacao_entidade') AND c.name = N'${coluna}' AND cc.name <> N'${nome}';
   IF @n IS NOT NULL BEGIN SET @s = N'ALTER TABLE curated.consolidacao_entidade DROP CONSTRAINT ' + QUOTENAME(@n); EXEC(@s); END;
   IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'${nome}')
     ALTER TABLE curated.consolidacao_entidade ADD CONSTRAINT ${nome} CHECK (${coluna} IN (${valores.map(v => `N'${v}'`).join(",")}));`;

export const revisoresPlenos: AppMigration = {
  id: "0012_revisores_plenos",
  name: "Perfil curador_pleno, exclusao logica, uniao e idempotencia de atos humanos da consolidacao",
  statements: [
    `IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_app_perfis_curadoria' AND definition NOT LIKE N'%curador_pleno%')
       ALTER TABLE app.user_perfis_curadoria DROP CONSTRAINT CK_app_perfis_curadoria;`,
    `IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_app_perfis_curadoria')
       ALTER TABLE app.user_perfis_curadoria ADD CONSTRAINT CK_app_perfis_curadoria
         CHECK (perfil IN (N'revisor_cp', N'conferente_cp', N'supervisor_cp', N'admin_tecnico', N'auditor', N'robo', N'curador_pleno'));`,
    recriarCheck("estado_tecnico", "CK_consolidacao_entidade_estado_tecnico", ["ATIVO", "INATIVO", "EXCLUIDA"]),
    recriarCheck("estado_revisao", "CK_consolidacao_entidade_estado_revisao",
      ["NAO_CONFERIDO", "CONFIRMADO", "CORRIGIDO", "REJEITADO", "SEPARADO", "UNIDO"]),
    `IF COL_LENGTH(N'curated.consolidacao_historico', N'chave_idempotencia') IS NULL
       ALTER TABLE curated.consolidacao_historico ADD chave_idempotencia NVARCHAR(80) NULL;`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_consolidacao_historico_idempotencia' AND object_id = OBJECT_ID(N'curated.consolidacao_historico'))
       CREATE UNIQUE INDEX UX_consolidacao_historico_idempotencia ON curated.consolidacao_historico(chave_idempotencia)
         WHERE chave_idempotencia IS NOT NULL;`
  ]
};
