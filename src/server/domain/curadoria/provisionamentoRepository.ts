/**
 * PERSISTÊNCIA DA PROJEÇÃO DE PRINCIPAL (ADR-022), lado SQL Server.
 *
 * Tudo aqui fala com o banco PRÓPRIO da curadoria. A fonte da identidade
 * continua sendo o sql.js; este módulo só materializa o principal que as FKs da
 * `0003`/`0005` exigem e a atribuição de perfil que a `0006` tornou possível.
 *
 * PLACEHOLDERS: `?` posicional, como no resto do repositório. `@pN` escrito à
 * mão faz o provider contar zero parâmetros e recusar com
 * `APP_DB_PARAM_MISMATCH`. Um valor usado duas vezes na consulta entra duas
 * vezes na lista.
 *
 * ATOMICIDADE: projetar o principal, aplicar os perfis e gravar a trilha são
 * **uma transação** no SQL Server. O que NÃO é atômico — e o desenho não finge
 * que seja — é a fronteira com o sql.js: ver `provisionamentoService`.
 */

import { createHash } from "node:crypto";
import type { PersistenceProvider, SqlParam } from "../../db/appDb/persistenceProvider";
import type { PerfilCuradoria } from "./capacidades";

/**
 * Marcador gravado em `app.users.password_hash` do SQL Server quando a linha
 * nasce como PROJEÇÃO.
 *
 * A coluna é `NOT NULL` e as FKs exigem a linha, mas a linha não é credencial:
 * a aplicação autentica exclusivamente contra o sql.js. O valor não é um hash
 * bcrypt válido, então `verifyPassword` devolve `false` para qualquer senha —
 * propriedade fixada por teste, para não se perder numa refatoração.
 */
export const MARCADOR_PROJECAO_SEM_CREDENCIAL = "!projecao-curadoria-sem-credencial!";

/** Única fonte de autenticação existente hoje. Declarada, não implícita. */
export const ORIGEM_IDENTIDADE = "sqljs";

export type PrincipalCuradoria = {
  /** Id no banco da curadoria. É o valor usado como autoria de decisão. */
  userId: number;
  origemUserId: number;
  username: string;
  estado: "ATIVO" | "REVOGADO";
  projetadoEm: string;
  reconciliadoEm: string | null;
};

export type PerfilAtribuido = {
  perfil: PerfilCuradoria;
  atribuidoPor: number | null;
  atribuidoEm: string;
  revogadoEm: string | null;
  revogadoPor: number | null;
  revogadoMotivo: string | null;
};

function mapearPrincipal(row: Record<string, unknown>): PrincipalCuradoria {
  return {
    userId: Number(row.user_id),
    origemUserId: Number(row.origem_user_id),
    username: String(row.username),
    estado: String(row.estado) as "ATIVO" | "REVOGADO",
    projetadoEm: String(row.projetado_em),
    reconciliadoEm:
      row.reconciliado_em === null || row.reconciliado_em === undefined ? null : String(row.reconciliado_em)
  };
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

/**
 * Resolve o principal a partir do id IMUTÁVEL do usuário na fonte.
 *
 * É esta função que substitui a coincidência de `id` entre os dois bancos por
 * um vínculo declarado. Devolve `null` quando o usuário ainda não foi
 * projetado — que é diferente de "não existe".
 */
export async function obterPrincipalPorOrigem(
  provider: PersistenceProvider,
  origemUserId: number
): Promise<PrincipalCuradoria | null> {
  const row = await provider.get<Record<string, unknown>>(
    `SELECT user_id, origem_user_id, username, estado, projetado_em, reconciliado_em
       FROM app.curadoria_principal
      WHERE origem = ? AND origem_user_id = ?;`,
    [ORIGEM_IDENTIDADE, origemUserId]
  );
  return row ? mapearPrincipal(row) : null;
}

/** Todos os principais projetados, para a tela administrativa. */
export async function listarPrincipais(provider: PersistenceProvider): Promise<PrincipalCuradoria[]> {
  const linhas = await provider.all<Record<string, unknown>>(
    `SELECT user_id, origem_user_id, username, estado, projetado_em, reconciliado_em
       FROM app.curadoria_principal
      ORDER BY username;`
  );
  return linhas.map(mapearPrincipal);
}

/**
 * Perfis de um principal, VIGENTES e revogados.
 *
 * A tela administrativa precisa dos dois: esconder o revogado faria a revogação
 * parecer um apagamento, que é justamente o que a `0006` evita.
 */
export async function listarPerfisDetalhados(
  provider: PersistenceProvider,
  userId: number
): Promise<PerfilAtribuido[]> {
  const linhas = await provider.all<Record<string, unknown>>(
    `SELECT perfil, atribuido_por, atribuido_em, revogado_em, revogado_por, revogado_motivo
       FROM app.user_perfis_curadoria
      WHERE user_id = ?
      ORDER BY perfil;`,
    [userId]
  );
  return linhas.map((row) => ({
    perfil: String(row.perfil) as PerfilCuradoria,
    atribuidoPor: row.atribuido_por === null || row.atribuido_por === undefined ? null : Number(row.atribuido_por),
    atribuidoEm: String(row.atribuido_em),
    revogadoEm: row.revogado_em === null || row.revogado_em === undefined ? null : String(row.revogado_em),
    revogadoPor: row.revogado_por === null || row.revogado_por === undefined ? null : Number(row.revogado_por),
    revogadoMotivo:
      row.revogado_motivo === null || row.revogado_motivo === undefined ? null : String(row.revogado_motivo)
  }));
}

// ---------------------------------------------------------------------------
// Idempotência
// ---------------------------------------------------------------------------

export type EstadoIdempotenciaProvisionamento =
  | { estado: "NOVA" }
  | { estado: "REPETIDA"; resultadoJson: string | null }
  | { estado: "CONFLITO" };

export async function avaliarIdempotenciaProvisionamento(
  provider: PersistenceProvider,
  chave: string,
  operacao: string,
  payloadHash: string
): Promise<EstadoIdempotenciaProvisionamento> {
  const row = await provider.get<{ payload_hash: string; resultado_json: string | null; operacao: string }>(
    `SELECT operacao, payload_hash, resultado_json FROM app.provisionamento_idempotencia WHERE chave = ?;`,
    [chave]
  );
  if (!row) return { estado: "NOVA" };
  if (row.payload_hash !== payloadHash || row.operacao !== operacao) return { estado: "CONFLITO" };
  return { estado: "REPETIDA", resultadoJson: row.resultado_json ?? null };
}

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------

export type EventoProvisionamento = {
  alvoUserId: number | null;
  alvoOrigemUserId: number | null;
  alvoUsername: string;
  atorUserId: number | null;
  atorUsername: string | null;
  acao: string;
  perfil: string | null;
  resultado: "CONCLUIDO" | "PENDENTE_SINCRONIZACAO" | "RECUSADO" | "FALHOU";
  motivo: string | null;
  correlacao: string | null;
};

const SQL_EVENTO = `INSERT INTO audit.provisionamento_eventos
   (alvo_user_id, alvo_origem_user_id, alvo_username, ator_user_id, ator_username,
    acao, perfil, resultado, motivo, correlacao)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`;

function paramsEvento(e: EventoProvisionamento): SqlParam[] {
  return [
    e.alvoUserId,
    e.alvoOrigemUserId,
    e.alvoUsername,
    e.atorUserId,
    e.atorUsername,
    e.acao,
    e.perfil,
    e.resultado,
    e.motivo,
    e.correlacao
  ];
}

/**
 * Registra um ato administrativo FORA de transação.
 *
 * Usado quando o ato foi RECUSADO: não há nada a gravar junto, e a recusa
 * precisa aparecer na trilha mesmo assim. Uma recusa que não deixa rastro é
 * indistinguível de uma tentativa que nunca aconteceu.
 */
export async function registrarEventoProvisionamento(
  provider: PersistenceProvider,
  evento: EventoProvisionamento
): Promise<void> {
  await provider.run(SQL_EVENTO, paramsEvento(evento));
}

export type PedidoProjecao = {
  origemUserId: number;
  username: string;
  papelLegado: string;
  podeVerCnpjIntegral: boolean;
  perfis: readonly PerfilCuradoria[];
  /** Principal do ator, já resolvido. `null` quando o ator não tem projeção. */
  atorPrincipalId: number | null;
  atorUsername: string;
  correlacao: string | null;
  /** Chave e hash gravados na mesma transação, para o reenvio reproduzir. */
  idempotencyKey: string;
  payloadHash: string;
};

export type ResultadoProjecao = {
  principalUserId: number;
  /** A linha de `app.users` já existia (reconciliação) ou foi criada agora? */
  reconciliouLinhaExistente: boolean;
  perfisAplicados: readonly PerfilCuradoria[];
};

/**
 * Projeta o principal e aplica os perfis — TUDO numa transação.
 *
 * A ordem de resolução do principal, e o motivo de cada degrau:
 *
 *   1. Já existe projeção para `(origem, origem_user_id)`? Então é retomada:
 *      reaproveita o mesmo principal. É isto que torna a operação repetível
 *      depois de uma falha, sem criar uma segunda identidade para a mesma
 *      pessoa.
 *
 *   2. Existe linha em `app.users` com o mesmo `username`? Então é
 *      RECONCILIAÇÃO das linhas que a migração *shadow* copiou. Vincula-se a
 *      ela, e o histórico de decisões daquele id continua sendo da pessoa
 *      certa. Perder este degrau órfanaria a trilha existente.
 *
 *   3. Caso contrário, cria a linha de projeção. `password_hash` recebe o
 *      marcador que não é hash válido (ver `MARCADOR_PROJECAO_SEM_CREDENCIAL`).
 *
 * Um perfil já concedido e depois revogado é REATIVADO por UPDATE, não por uma
 * segunda linha: a PK é `(user_id, perfil)`, e reativar limpando `revogado_em`
 * preserva a linha — e a trilha em `audit.provisionamento_eventos` preserva a
 * história dos dois atos.
 */
export async function projetarPrincipalEAtribuirPerfis(
  provider: PersistenceProvider,
  pedido: PedidoProjecao
): Promise<ResultadoProjecao> {
  return provider.transaction(async (tx) => {
    // ---------------------------------------------------------------- 1
    const existente = await tx.get<Record<string, unknown>>(
      `SELECT user_id FROM app.curadoria_principal WHERE origem = ? AND origem_user_id = ?;`,
      [ORIGEM_IDENTIDADE, pedido.origemUserId]
    );

    let principalId: number;
    let reconciliou = false;

    if (existente) {
      principalId = Number(existente.user_id);
      await tx.run(
        `UPDATE app.curadoria_principal
            SET username = ?, estado = N'ATIVO', reconciliado_em = SYSUTCDATETIME(),
                atualizado_em = SYSUTCDATETIME()
          WHERE origem = ? AND origem_user_id = ?;`,
        [pedido.username, ORIGEM_IDENTIDADE, pedido.origemUserId]
      );
    } else {
      // ---------------------------------------------------------------- 2
      const porNome = await tx.get<Record<string, unknown>>(
        `SELECT id FROM app.users WHERE username = ?;`,
        [pedido.username]
      );

      if (porNome) {
        principalId = Number(porNome.id);
        reconciliou = true;
      } else {
        // -------------------------------------------------------------- 3
        const criado = await tx.all<{ id: number }>(
          `INSERT INTO app.users (username, password_hash, role, can_view_full_cnpj)
           OUTPUT inserted.id AS id
           VALUES (?, ?, ?, ?);`,
          [pedido.username, MARCADOR_PROJECAO_SEM_CREDENCIAL, pedido.papelLegado, pedido.podeVerCnpjIntegral]
        );
        if (criado.length !== 1) {
          throw new Error("A projecao do principal nao devolveu exatamente uma linha.");
        }
        principalId = Number(criado[0].id);
      }

      await tx.run(
        `INSERT INTO app.curadoria_principal
           (user_id, origem, origem_user_id, username, estado, projetado_por, reconciliado_em)
         VALUES (?, ?, ?, ?, N'ATIVO', ?, SYSUTCDATETIME());`,
        [principalId, ORIGEM_IDENTIDADE, pedido.origemUserId, pedido.username, pedido.atorPrincipalId]
      );
    }

    // ------------------------------------------------------------- perfis
    for (const perfil of pedido.perfis) {
      await tx.run(
        `IF EXISTS (SELECT 1 FROM app.user_perfis_curadoria WHERE user_id = ? AND perfil = ?)
           UPDATE app.user_perfis_curadoria
              SET revogado_em = NULL, revogado_por = NULL, revogado_motivo = NULL,
                  atribuido_por = ?, atribuido_em = SYSUTCDATETIME(), atualizado_em = SYSUTCDATETIME()
            WHERE user_id = ? AND perfil = ?;
         ELSE
           INSERT INTO app.user_perfis_curadoria (user_id, perfil, atribuido_por, atualizado_em)
           VALUES (?, ?, ?, SYSUTCDATETIME());`,
        [
          principalId,
          perfil,
          pedido.atorPrincipalId,
          principalId,
          perfil,
          principalId,
          perfil,
          pedido.atorPrincipalId
        ]
      );

      await tx.run(
        SQL_EVENTO,
        paramsEvento({
          alvoUserId: principalId,
          alvoOrigemUserId: pedido.origemUserId,
          alvoUsername: pedido.username,
          atorUserId: pedido.atorPrincipalId,
          atorUsername: pedido.atorUsername,
          acao: "PERFIL_CONCEDIDO",
          perfil,
          resultado: "CONCLUIDO",
          motivo: null,
          correlacao: pedido.correlacao
        })
      );
    }

    await tx.run(
      SQL_EVENTO,
      paramsEvento({
        alvoUserId: principalId,
        alvoOrigemUserId: pedido.origemUserId,
        alvoUsername: pedido.username,
        atorUserId: pedido.atorPrincipalId,
        atorUsername: pedido.atorUsername,
        acao: reconciliou ? "PRINCIPAL_RECONCILIADO" : "PRINCIPAL_PROJETADO",
        perfil: null,
        resultado: "CONCLUIDO",
        motivo: reconciliou
          ? "Vinculado a linha ja existente em app.users, preservando a autoria historica."
          : null,
        correlacao: pedido.correlacao
      })
    );

    /**
     * A MARCA DE IDEMPOTÊNCIA entra na MESMA transação do efeito.
     *
     * Se entrasse depois, uma queda entre o commit e a marca faria o reenvio ser
     * tratado como pedido novo — e um pedido novo de projeção encontraria o
     * principal já criado, o que aqui até seria inofensivo, mas na revogação não
     * seria. Marcar junto é a regra, não a exceção.
     */
    await tx.run(
      `INSERT INTO app.provisionamento_idempotencia (chave, operacao, payload_hash, resultado_json)
       VALUES (?, ?, ?, ?);`,
      [
        pedido.idempotencyKey,
        "provisionar",
        pedido.payloadHash,
        JSON.stringify({
          principalUserId: principalId,
          reconciliouLinhaExistente: reconciliou,
          perfisAplicados: pedido.perfis
        })
      ]
    );

    return {
      principalUserId: principalId,
      reconciliouLinhaExistente: reconciliou,
      perfisAplicados: pedido.perfis
    };
  });
}

export type PedidoRevogacaoPerfis = {
  principalUserId: number;
  origemUserId: number;
  username: string;
  perfis: readonly PerfilCuradoria[];
  motivo: string;
  atorPrincipalId: number | null;
  atorUsername: string;
  correlacao: string | null;
  idempotencyKey: string;
  payloadHash: string;
};

export type ResultadoRevogacaoPerfis = {
  /** Perfis que estavam vigentes e passaram a revogados agora. */
  revogados: readonly PerfilCuradoria[];
  /** Perfis pedidos que já não estavam vigentes. Não é erro; é informação. */
  jaRevogados: readonly PerfilCuradoria[];
};

/**
 * Revoga perfis por UPDATE, nunca por DELETE.
 *
 * O runtime não tem DELETE nesta tabela (migration `0006`), então esta é a
 * única forma possível — por construção, e não por disciplina de quem escreve
 * o código.
 */
export async function revogarPerfis(
  provider: PersistenceProvider,
  pedido: PedidoRevogacaoPerfis
): Promise<ResultadoRevogacaoPerfis> {
  return provider.transaction(async (tx) => {
    const revogados: PerfilCuradoria[] = [];
    const jaRevogados: PerfilCuradoria[] = [];

    for (const perfil of pedido.perfis) {
      const afetadas = await tx.all<{ perfil: string }>(
        `UPDATE app.user_perfis_curadoria
            SET revogado_em = SYSUTCDATETIME(), revogado_por = ?, revogado_motivo = ?,
                atualizado_em = SYSUTCDATETIME()
          OUTPUT inserted.perfil AS perfil
          WHERE user_id = ? AND perfil = ? AND revogado_em IS NULL;`,
        [pedido.atorPrincipalId, pedido.motivo, pedido.principalUserId, perfil]
      );

      if (afetadas.length > 0) {
        revogados.push(perfil);
        await tx.run(
          SQL_EVENTO,
          paramsEvento({
            alvoUserId: pedido.principalUserId,
            alvoOrigemUserId: pedido.origemUserId,
            alvoUsername: pedido.username,
            atorUserId: pedido.atorPrincipalId,
            atorUsername: pedido.atorUsername,
            acao: "PERFIL_REVOGADO",
            perfil,
            resultado: "CONCLUIDO",
            motivo: pedido.motivo,
            correlacao: pedido.correlacao
          })
        );
      } else {
        jaRevogados.push(perfil);
      }
    }

    await tx.run(
      `INSERT INTO app.provisionamento_idempotencia (chave, operacao, payload_hash, resultado_json)
       VALUES (?, ?, ?, ?);`,
      [
        pedido.idempotencyKey,
        "revogar",
        pedido.payloadHash,
        JSON.stringify({ revogados, jaRevogados })
      ]
    );

    return { revogados, jaRevogados };
  });
}

/**
 * Marca o principal como revogado — o acesso à curadoria cessa, as decisões
 * permanecem.
 *
 * Não apaga a linha nem as decisões: elas são o registro de que uma pessoa
 * decidiu algo num certo momento, e esse fato não deixa de ser verdade porque a
 * pessoa saiu da equipe.
 */
export async function revogarPrincipal(
  provider: PersistenceProvider,
  pedido: {
    principalUserId: number;
    origemUserId: number;
    username: string;
    motivo: string;
    atorPrincipalId: number | null;
    atorUsername: string;
    correlacao: string | null;
  }
): Promise<void> {
  await provider.transaction(async (tx) => {
    await tx.run(
      `UPDATE app.curadoria_principal
          SET estado = N'REVOGADO', atualizado_em = SYSUTCDATETIME()
        WHERE user_id = ?;`,
      [pedido.principalUserId]
    );
    await tx.run(
      `UPDATE app.user_perfis_curadoria
          SET revogado_em = SYSUTCDATETIME(), revogado_por = ?, revogado_motivo = ?,
              atualizado_em = SYSUTCDATETIME()
        WHERE user_id = ? AND revogado_em IS NULL;`,
      [pedido.atorPrincipalId, pedido.motivo, pedido.principalUserId]
    );
    await tx.run(
      SQL_EVENTO,
      paramsEvento({
        alvoUserId: pedido.principalUserId,
        alvoOrigemUserId: pedido.origemUserId,
        alvoUsername: pedido.username,
        atorUserId: pedido.atorPrincipalId,
        atorUsername: pedido.atorUsername,
        acao: "PRINCIPAL_REVOGADO",
        perfil: null,
        resultado: "CONCLUIDO",
        motivo: pedido.motivo,
        correlacao: pedido.correlacao
      })
    );
  });
}

/** Hash de payload, delegado para manter uma única implementação de canonização. */
export function hashResultado(valor: unknown): string {
  return createHash("sha256").update(JSON.stringify(valor), "utf8").digest("hex");
}
