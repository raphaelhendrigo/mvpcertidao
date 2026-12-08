/**
 * MIGRATION 0010 — PILOTO REAL RESTRITO sobre snapshot congelado.
 *
 * MOTIVO: o piloto real roda num banco de trabalho ISOLADO que recebe uma cópia
 * dos dados reais de um snapshot imutável. O esquema 0001–0009 não sabe dizer
 * três coisas que o piloto precisa afirmar com prova:
 *
 *   1. DE QUAL SNAPSHOT o banco veio — `piloto.snapshot_registro` guarda o
 *      identificador, o instante de corte dos dados, o instante da coleta e o
 *      hash do inventário. Um caso sem esse vínculo não tem procedência.
 *   2. QUAIS casos entraram na fila humana, e POR QUÊ — `piloto.onda` e
 *      `piloto.onda_item` registram a amostra estratificada (critério, semente,
 *      denominador, motivo de cada item). Ampliar a fila é criar uma onda nova,
 *      com justificativa: nunca um "carregar tudo" silencioso.
 *   3. QUEM VIU cada caso — `audit.piloto_acesso_caso`, append-only, inclusive
 *      a visão AMPLIADA (menos mascarada), que exige justificativa.
 *
 * E separa, no próprio banco, o que é do piloto do que seria operação:
 *   - `PILOTO_REAL` entra nos CHECKs de fila, e `snapshot_real` no de modo de
 *     fonte. A regra "snapshot_real só alimenta PILOTO_REAL" é do domínio
 *     (`execucaoDeteccao.avaliarPedidoExecucao`); aqui o banco só passa a
 *     ACEITAR os valores.
 *   - `curated.publicacao.ambito` distingue publicação de piloto de publicação
 *     de operação. O banco do piloto só recebe `PILOTO_REAL`; o valor existe
 *     para que a distinção sobreviva a qualquer cópia ou exportação futura.
 *
 * Nenhuma coluna guarda CNPJ, nome ou processo: `chave_entidade` é o
 * pseudônimo (`cnpj_hash`) já existente no snapshot.
 *
 * ADITIVA. Não altera dado nem remove objeto das migrations 0001–0009; os três
 * CHECKs são recriados com o conjunto AMPLIADO (os valores antigos continuam
 * válidos).
 */

import type { AppMigration } from "../appDbMigrations";

/** Recria um CHECK só se a definição atual ainda não contiver o valor novo. */
function recriarCheck(tabela: string, constraint: string, marcador: string, definicao: string): string {
  return `IF EXISTS (SELECT 1 FROM sys.check_constraints
                  WHERE name = N'${constraint}' AND parent_object_id = OBJECT_ID(N'${tabela}')
                    AND definition NOT LIKE N'%${marcador}%')
     BEGIN
       ALTER TABLE ${tabela} DROP CONSTRAINT ${constraint};
       ALTER TABLE ${tabela} ADD CONSTRAINT ${constraint} CHECK (${definicao});
     END;`;
}

export const pilotoReal: AppMigration = {
  id: "0010_piloto_real",
  name: "Piloto real restrito: fila PILOTO_REAL, modo snapshot_real, registro de snapshot, ondas e trilha de acesso",
  statements: [
    // -----------------------------------------------------------------------
    // 1) CHECKs ampliados
    // -----------------------------------------------------------------------
    recriarCheck(
      "dq.curadoria_casos",
      "CK_dq_curadoria_casos_fila",
      "PILOTO_REAL",
      "fila IN (N'OPERACAO', N'AMOSTRA_OURO', N'INVESTIGACAO_REGRA', N'PILOTO_REAL')"
    ),
    recriarCheck(
      "dq.deteccao_execucoes",
      "CK_dq_deteccao_execucoes_fila",
      "PILOTO_REAL",
      "fila IN (N'OPERACAO', N'AMOSTRA_OURO', N'INVESTIGACAO_REGRA', N'PILOTO_REAL')"
    ),
    recriarCheck(
      "dq.deteccao_execucoes",
      "CK_dq_deteccao_execucoes_modo",
      "snapshot_real",
      "modo_fonte IN (N'demo', N'replica', N'production_readonly', N'snapshot_real')"
    ),

    // -----------------------------------------------------------------------
    // 2) Schema do piloto
    // -----------------------------------------------------------------------
    "IF SCHEMA_ID(N'piloto') IS NULL EXEC(N'CREATE SCHEMA piloto');",

    `IF OBJECT_ID(N'piloto.snapshot_registro', N'U') IS NULL
     CREATE TABLE piloto.snapshot_registro (
       snapshot_id              NVARCHAR(40)  NOT NULL CONSTRAINT PK_piloto_snapshot PRIMARY KEY,
       -- Banco do snapshot-base (imutavel) de onde a copia saiu.
       banco_snapshot           NVARCHAR(128) NOT NULL,
       instancia                NVARCHAR(128) NOT NULL,
       -- Cadeia de custodia em texto: de onde o dado veio antes do snapshot.
       origem_logica            NVARCHAR(600) NOT NULL,
       origem_sha256            NVARCHAR(64)  NULL,
       -- Ultimo instante coberto PELOS DADOS (fim do run de saneamento mais recente).
       data_corte_dados         DATETIME2(3)  NOT NULL,
       -- Quando a copia do arquivo de origem foi coletada.
       coletado_em              DATETIME2(3)  NOT NULL,
       inventario_hash_completo NVARCHAR(64)  NOT NULL,
       inventario_hash_aplicavel NVARCHAR(64) NOT NULL,
       inventario_json          NVARCHAR(MAX) NOT NULL,
       cobertura_json           NVARCHAR(MAX) NOT NULL,
       estado                   NVARCHAR(20)  NOT NULL CONSTRAINT DF_piloto_snapshot_estado DEFAULT (N'ATIVO')
                                  CONSTRAINT CK_piloto_snapshot_estado CHECK (estado IN (N'ATIVO', N'REVOGADO')),
       registrado_em            DATETIME2(3)  NOT NULL CONSTRAINT DF_piloto_snapshot_reg DEFAULT (SYSUTCDATETIME()),
       registrado_por           NVARCHAR(150) NOT NULL
     );`,
    // No maximo UM snapshot ativo por banco de piloto.
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_piloto_snapshot_ativo'
                     AND object_id = OBJECT_ID(N'piloto.snapshot_registro'))
     CREATE UNIQUE INDEX UX_piloto_snapshot_ativo ON piloto.snapshot_registro(estado) WHERE estado = N'ATIVO';`,

    `IF OBJECT_ID(N'piloto.reconciliacao_copia', N'U') IS NULL
     CREATE TABLE piloto.reconciliacao_copia (
       execucao_id    NVARCHAR(80)  NOT NULL,
       destino        NVARCHAR(160) NOT NULL,
       linhas_origem  INT           NOT NULL,
       linhas_destino INT           NOT NULL,
       hash_origem    NVARCHAR(64)  NOT NULL,
       hash_destino   NVARCHAR(64)  NOT NULL,
       bate           BIT           NOT NULL,
       verificada_em  DATETIME2(3)  NOT NULL CONSTRAINT DF_piloto_reconc_em DEFAULT (SYSUTCDATETIME()),
       CONSTRAINT PK_piloto_reconciliacao PRIMARY KEY (execucao_id, destino)
     );`,

    `IF OBJECT_ID(N'piloto.onda', N'U') IS NULL
     CREATE TABLE piloto.onda (
       id            UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_piloto_onda PRIMARY KEY
                       CONSTRAINT DF_piloto_onda_id DEFAULT (NEWID()),
       snapshot_id   NVARCHAR(40)  NOT NULL,
       numero        INT           NOT NULL,
       criterio      NVARCHAR(600) NOT NULL,
       semente       NVARCHAR(64)  NOT NULL,
       tamanho       INT           NOT NULL,
       -- Denominadores (universo, estratos, evidencias) para a tela dizer "N de M".
       universo_json NVARCHAR(MAX) NOT NULL,
       justificativa NVARCHAR(1000) NOT NULL,
       estado        NVARCHAR(20)  NOT NULL CONSTRAINT DF_piloto_onda_estado DEFAULT (N'PLANEJADA')
                       CONSTRAINT CK_piloto_onda_estado CHECK (estado IN (N'PLANEJADA', N'CARREGADA', N'CANCELADA')),
       criada_por    NVARCHAR(150) NOT NULL,
       criada_em     DATETIME2(3)  NOT NULL CONSTRAINT DF_piloto_onda_criada DEFAULT (SYSUTCDATETIME()),
       carregada_em  DATETIME2(3)  NULL,
       execucao_id   UNIQUEIDENTIFIER NULL,
       CONSTRAINT FK_piloto_onda_snapshot FOREIGN KEY (snapshot_id) REFERENCES piloto.snapshot_registro(snapshot_id),
       CONSTRAINT UQ_piloto_onda_numero UNIQUE (snapshot_id, numero)
     );`,

    `IF OBJECT_ID(N'piloto.onda_item', N'U') IS NULL
     CREATE TABLE piloto.onda_item (
       onda_id        UNIQUEIDENTIFIER NOT NULL,
       -- PSEUDONIMO da entidade no snapshot (cnpj_hash). Nunca CNPJ ou nome.
       chave_entidade NVARCHAR(128) NOT NULL,
       run_id         NVARCHAR(80)  NOT NULL,
       estrato        NVARCHAR(80)  NOT NULL,
       ordem          INT           NOT NULL,
       motivo_selecao NVARCHAR(400) NOT NULL,
       caso_id        UNIQUEIDENTIFIER NULL,
       CONSTRAINT PK_piloto_onda_item PRIMARY KEY (onda_id, chave_entidade),
       CONSTRAINT FK_piloto_onda_item_onda FOREIGN KEY (onda_id) REFERENCES piloto.onda(id),
       CONSTRAINT FK_piloto_onda_item_caso FOREIGN KEY (caso_id) REFERENCES dq.curadoria_casos(id)
     );`,
    `IF INDEXPROPERTY(OBJECT_ID(N'piloto.onda_item'), N'IX_piloto_onda_item_caso', N'IndexID') IS NULL
     CREATE INDEX IX_piloto_onda_item_caso ON piloto.onda_item(caso_id) WHERE caso_id IS NOT NULL;`,

    // -----------------------------------------------------------------------
    // 3) Trilha de ACESSO por caso — append-only
    // -----------------------------------------------------------------------
    `IF OBJECT_ID(N'audit.piloto_acesso_caso', N'U') IS NULL
     CREATE TABLE audit.piloto_acesso_caso (
       seq               BIGINT IDENTITY(1,1) CONSTRAINT PK_audit_piloto_acesso PRIMARY KEY,
       caso_id           UNIQUEIDENTIFIER NOT NULL,
       -- Principal da curadoria (NULL se o usuario ainda nao tem projecao).
       principal_user_id INT           NULL,
       -- Id na fonte de autenticacao, sempre presente.
       origem_user_id    INT           NOT NULL,
       acao              NVARCHAR(30)  NOT NULL CONSTRAINT CK_audit_piloto_acesso_acao
                           CHECK (acao IN (N'VER_FICHA', N'VER_AMPLIADO', N'VER_LEGADO', N'VER_SIMULACAO')),
       justificativa     NVARCHAR(400) NULL,
       correlacao        NVARCHAR(80)  NULL,
       ocorrido_em       DATETIME2(3)  NOT NULL CONSTRAINT DF_audit_piloto_acesso_em DEFAULT (SYSUTCDATETIME())
     );`,
    `IF INDEXPROPERTY(OBJECT_ID(N'audit.piloto_acesso_caso'), N'IX_audit_piloto_acesso_caso', N'IndexID') IS NULL
     CREATE INDEX IX_audit_piloto_acesso_caso ON audit.piloto_acesso_caso(caso_id, seq);`,

    // -----------------------------------------------------------------------
    // 4) Ambito da publicacao
    // -----------------------------------------------------------------------
    `IF COL_LENGTH(N'curated.publicacao', N'ambito') IS NULL
       ALTER TABLE curated.publicacao ADD ambito NVARCHAR(20) NOT NULL
         CONSTRAINT DF_curated_publicacao_ambito DEFAULT (N'OPERACAO')
         CONSTRAINT CK_curated_publicacao_ambito CHECK (ambito IN (N'OPERACAO', N'PILOTO_REAL'));`,

    // -----------------------------------------------------------------------
    // 5) Menor privilegio, no padrao das anteriores.
    //
    // O registro do snapshot e a reconciliacao sao escritos pelo MIGRADOR; o
    // runtime so le. Ondas: o job (runtime) planeja e marca carga, nunca apaga.
    // A trilha de acesso e append-only tambem por permissao.
    // -----------------------------------------------------------------------
    `IF DATABASE_PRINCIPAL_ID(N'mvp_runtime') IS NOT NULL
     BEGIN
       GRANT SELECT ON piloto.snapshot_registro TO mvp_runtime;
       DENY INSERT, UPDATE, DELETE ON piloto.snapshot_registro TO mvp_runtime;
       GRANT SELECT ON piloto.reconciliacao_copia TO mvp_runtime;
       DENY INSERT, UPDATE, DELETE ON piloto.reconciliacao_copia TO mvp_runtime;
       GRANT SELECT, INSERT, UPDATE ON piloto.onda TO mvp_runtime;
       DENY DELETE ON piloto.onda TO mvp_runtime;
       GRANT SELECT, INSERT, UPDATE ON piloto.onda_item TO mvp_runtime;
       DENY DELETE ON piloto.onda_item TO mvp_runtime;
       GRANT SELECT, INSERT ON audit.piloto_acesso_caso TO mvp_runtime;
       DENY UPDATE, DELETE ON audit.piloto_acesso_caso TO mvp_runtime;
     END;`
  ]
};
