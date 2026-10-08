import type { AppMigration } from "../appDbMigrations";

/**
 * MIGRATION 0015 — alarga `emissao.pedido.estado` (30 → 40) e
 * `emissao.conferencia.decisao` (12 → 30).
 *
 * COMO FOI ENCONTRADO: o ensaio SQL real da emissão (transação desfeita), logo
 * depois da 0014. A 0014 ampliou os CHECKs com `NAO_EMITIR_POR_CONFERENCIA_PRODUCAO`
 * (35 caracteres) e `PROCESSO_NA_PRODUCAO` (20), mas as colunas da 0013 eram
 * NVARCHAR(30) e NVARCHAR(12): o INSERT truncaria. Os testes em memória não
 * enxergam tamanho de coluna; o ensaio contra o SQL Server enxerga.
 *
 * ADITIVA: alargar NVARCHAR não muda nenhum valor. Os CHECKs dependem da coluna e
 * por isso são recriados com a mesma lista. O índice (estado, criado_em) aceita o
 * alargamento sem ser recriado.
 */
const ESTADOS = `N'AGUARDANDO_CONFERENCIA', N'PRONTO_PARA_EMITIR', N'EMITIDO', N'RECUSADO_NA_CONFERENCIA',
       N'ENCERRADO_SEM_EMISSAO', N'EM_SANEAMENTO', N'REVISAO_HUMANA', N'NAO_EMITIR_POR_CONFERENCIA_PRODUCAO'`;

export const emissaoColunasEstado: AppMigration = {
  id: "0015_emissao_colunas_estado",
  name: "Alarga emissao.pedido.estado e emissao.conferencia.decisao para os valores da 0014",
  statements: [
    `IF COL_LENGTH(N'emissao.pedido', N'estado') < 80
     BEGIN
       IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_emissao_pedido_estado' AND parent_object_id = OBJECT_ID(N'emissao.pedido'))
         ALTER TABLE emissao.pedido DROP CONSTRAINT CK_emissao_pedido_estado;
       ALTER TABLE emissao.pedido ALTER COLUMN estado NVARCHAR(40) NOT NULL;
     END;`,
    `IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_emissao_pedido_estado' AND parent_object_id = OBJECT_ID(N'emissao.pedido'))
       ALTER TABLE emissao.pedido ADD CONSTRAINT CK_emissao_pedido_estado CHECK (estado IN (${ESTADOS}));`,
    `IF COL_LENGTH(N'emissao.conferencia', N'decisao') < 60
     BEGIN
       IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_emissao_conferencia_decisao' AND parent_object_id = OBJECT_ID(N'emissao.conferencia'))
         ALTER TABLE emissao.conferencia DROP CONSTRAINT CK_emissao_conferencia_decisao;
       ALTER TABLE emissao.conferencia ALTER COLUMN decisao NVARCHAR(30) NOT NULL;
     END;`,
    `IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_emissao_conferencia_decisao' AND parent_object_id = OBJECT_ID(N'emissao.conferencia'))
       ALTER TABLE emissao.conferencia ADD CONSTRAINT CK_emissao_conferencia_decisao CHECK (decisao IN (N'CONFERIDO', N'RECUSADO', N'PROCESSO_NA_PRODUCAO'));`,
    `IF COL_LENGTH(N'emissao.pedido', N'estado') < 80 OR COL_LENGTH(N'emissao.conferencia', N'decisao') < 60
        OR NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_emissao_pedido_estado')
        OR NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_emissao_conferencia_decisao')
       THROW 50150, 'Pos-condicao da 0015 falhou.', 1;`
  ]
};

/** Tamanhos (em caracteres) das colunas de enumeração da emissão depois da 0015. */
export const TAMANHO_COLUNAS_EMISSAO = { pedidoEstado: 40, conferenciaDecisao: 30, pedidoDesfecho: 30, pedidoClasse: 60, eventoAcao: 40, motivoRecusa: 40 } as const;
