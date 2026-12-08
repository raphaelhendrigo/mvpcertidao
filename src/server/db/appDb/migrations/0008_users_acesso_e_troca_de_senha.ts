/**
 * MIGRATION 0008 — `ativo` e `deve_trocar_senha` em `app.users`.
 *
 * COMO ISTO FOI ENCONTRADO. Não lendo código: rodando `npm run corte:dialeto`,
 * o gate que executa o consumidor convertido contra o SQL Server **real**. O
 * `AuthService` falhou com
 *
 *     Nome de coluna 'deve_trocar_senha' inválido.
 *
 * MOTIVO. A ADR-022 acrescentou as duas colunas ao esquema do **sql.js**
 * (`garantirColuna` em `src/server/db/migrations.ts`) e nunca ao do SQL Server.
 * Enquanto a autenticação viveu só no sql.js isso não aparecia. No momento em
 * que `authService` passa a falar com o provider, `SELECT ... ativo,
 * deve_trocar_senha FROM app.users` deixa de existir no destino — e o efeito
 * não seria uma degradação discreta: **ninguém conseguiria entrar no sistema**
 * depois do corte.
 *
 * Vale registrar o que o gate evitou: `APP_PERSISTENCE_PROVIDER=sqlserver` é
 * recusado pelo startup enquanto houver pendência, então este defeito estava
 * guardado para o dia exato do corte — a pior hora possível para descobri-lo.
 *
 * SEMÂNTICA, igual à do sql.js:
 *   `ativo`             — desabilita o ACESSO sem apagar nada. Revogar é UPDATE,
 *                         nunca DELETE: a autoria histórica da pessoa continua.
 *   `deve_trocar_senha` — a senha inicial é gerada pelo servidor e entregue uma
 *                         vez; o usuário é obrigado a definir a própria antes
 *                         de trabalhar.
 *
 * ADITIVA E COM DEFAULT. As linhas existentes recebem `ativo = 1` e
 * `deve_trocar_senha = 0`, que é exatamente o que elas sempre significaram —
 * o mesmo default seguro que `toAuthUser` aplica ao ler banco antigo (`?? 1` e
 * `?? 0`). Nenhuma conta é desabilitada nem forçada a trocar senha por esta
 * migração.
 */

import type { AppMigration } from "../appDbMigrations";

export const usersAcessoETrocaDeSenha: AppMigration = {
  id: "0008_users_acesso_e_troca_de_senha",
  name: "Colunas ativo e deve_trocar_senha em app.users (paridade com a ADR-022)",
  statements: [
    // `BIT NOT NULL` com DEFAULT: o SQL Server preenche as linhas existentes
    // com o default ao adicionar a coluna, sem exigir UPDATE separado.
    `IF COL_LENGTH(N'app.users', N'ativo') IS NULL
       ALTER TABLE app.users
         ADD ativo BIT NOT NULL CONSTRAINT DF_app_users_ativo DEFAULT (1);`,

    `IF COL_LENGTH(N'app.users', N'deve_trocar_senha') IS NULL
       ALTER TABLE app.users
         ADD deve_trocar_senha BIT NOT NULL CONSTRAINT DF_app_users_troca_senha DEFAULT (0);`,

    // Índice filtrado para a listagem de usuários ATIVOS, que é o caminho
    // comum. Filtrado, e não completo: a tabela é pequena e o índice só precisa
    // cobrir o recorte que a aplicação de fato consulta.
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_app_users_ativo' AND object_id = OBJECT_ID(N'app.users'))
       CREATE INDEX IX_app_users_ativo ON app.users (username) WHERE ativo = 1;`,

    // PÓS-CONDIÇÃO: falha alto se o esquema não ficou como esta migration
    // promete. Uma migration que "aplica" sem deixar o objeto no lugar é pior
    // que uma que falha, porque marca o histórico como concluída.
    `IF COL_LENGTH(N'app.users', N'ativo') IS NULL
        OR COL_LENGTH(N'app.users', N'deve_trocar_senha') IS NULL
       THROW 50080, 'Pos-condicao da 0008 falhou: app.users continua sem ativo/deve_trocar_senha.', 1;`
  ]
};
