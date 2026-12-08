/**
 * ESCRITA NA CAMADA CURADA (§7 da revisão independente; achado 2.C).
 *
 * Antes desta rodada o esquema existia, o avaliador de elegibilidade existia, e
 * **nenhum código de produção escrevia em `curated.*`**. A rota `/publicacao`
 * avaliava e não publicava. Este arquivo fecha essa lacuna.
 *
 * A TRANSAÇÃO ÚNICA, e o que cada parte impede de acontecer sozinha:
 *
 *   revalidar estado + versão   → ninguém publica sobre um caso que mudou
 *   gravar a publicação         → o registro do ato, com quem e quando
 *   vincular as DECISÕES        → `curated.publicacao_decisao`, que é o lastro
 *   gravar a entidade canônica  → `criado_por_publicacao_id` é NOT NULL, então
 *                                 não existe entidade sem decisão humana atrás
 *   marcar a anterior superada  → versionamento sem apagar o passado
 *   mudar o estado do caso      → `PUBLICADO_NA_CAMADA_CURADA`
 *   evento de auditoria         → append-only
 *   marca de idempotência       → o reenvio reproduz, não republica
 *
 * Se qualquer um falhar, nenhum acontece. Um caso publicado sem auditoria, ou
 * uma auditoria de publicação sem conteúdo, seriam os dois piores desfechos
 * possíveis — e a transação é o que os torna impossíveis.
 *
 * PLACEHOLDERS `?` posicionais. Um valor usado duas vezes entra duas vezes.
 */

import { createHash } from "node:crypto";
import type { PersistenceProvider } from "../../db/appDb/persistenceProvider";
import type { RelacaoCadastral } from "./decisoes";
import type { TokenVersao } from "./curadoriaRepository";

export type PublicacaoRegistrada = {
  publicacaoId: string;
  versao: number;
  entidadeId: string;
  /** Publicação anterior marcada como superada, quando havia. */
  supersededPublicacaoId: string | null;
  estadoNovo: string;
  versaoCaso: TokenVersao;
};

export type CodigoRecusaEscrita =
  | "CASO_INEXISTENTE"
  | "CONFLITO_VERSAO"
  | "ESTADO_MUDOU"
  | "IDEMPOTENCIA_CONFLITO"
  | "SEM_DECISAO_APROVADORA"
  | "SEM_PROPOSTA_PUBLICAVEL";

export type ResultadoEscritaPublicacao =
  | ({ publicado: true; repetida: boolean } & PublicacaoRegistrada)
  | { publicado: false; codigo: CodigoRecusaEscrita; mensagem: string };

export type EntradaPublicacao = {
  casoId: string;
  /** Token que o supervisor tinha na tela. Concorrência otimista. */
  versaoCasoVista: TokenVersao;
  publicadoPorPrincipalId: number;
  motivo: string;
  runId: string | null;
  snapshotId: string | null;
  versaoRegras: string;
  /** Identificadores protegidos. Nunca o CNPJ completo em claro. */
  cnpjHash: string | null;
  cnpjRaizHash: string | null;
  cnpjMascarado: string | null;
  nomePreview: string;
  nomeHash: string | null;
  relacao: RelacaoCadastral;
  fonte: string;
  tabelaOrigem: string;
  /** Chaves da origem, preservadas como STRING OPACA. */
  chavesOrigem: readonly string[];
  idempotencyKey: string;
  correlacao: string | null;
  /**
   * Ambito da publicacao (migration 0010). Ausente = OPERACAO, e o INSERT fica
   * IDENTICO ao anterior — bancos sem a 0010 continuam funcionando. So o piloto
   * real passa `PILOTO_REAL`, e isso so acontece no banco do piloto.
   */
  ambito?: "OPERACAO" | "PILOTO_REAL";
};

const VERSAO_COMO_TOKEN = "CONVERT(VARCHAR(34), CAST(versao AS BINARY(8)), 1)";

/**
 * Hash canonico do pedido de publicacao.
 *
 * ESCOPO: ator + caso + o que o CLIENTE enviou. Nada derivado do estado do
 * servidor entra aqui — e essa e a licao inteira do achado A-01. A `relacao` e
 * as `chavesOrigem` sao lidas do caso e da proposta, ou seja, MUDAM depois da
 * publicacao; inclui-las faria o reenvio da mesma requisicao produzir outro
 * hash, e a acusacao seria `IDEMPOTENCIA_CONFLITO` — exatamente o oposto do que
 * aconteceu.
 *
 * `versaoCasoVista` tambem fica de fora, pelo mesmo motivo que na decisao: o
 * reenvio carrega a versao ANTIGA, e e isso que se espera dele.
 */
export function hashPedidoPublicacao(pedido: {
  casoId: string;
  atorPrincipalId: number;
  motivo: string;
}): string {
  const canonico = {
    atorPrincipalId: pedido.atorPrincipalId,
    casoId: pedido.casoId,
    motivo: pedido.motivo.trim()
  };
  return createHash("sha256").update(JSON.stringify(canonico), "utf8").digest("hex");
}

export type EstadoIdempotenciaPublicacao =
  | { estado: "NOVA" }
  | { estado: "REPETIDA"; resultado: PublicacaoRegistrada }
  | { estado: "CONFLITO" };

/**
 * Consulta a chave ANTES de qualquer guarda.
 *
 * Mesma lição do achado A-01: avaliar estado, versão ou autorização antes da
 * chave faz o reenvio legítimo receber a recusa errada. Depois de publicar, o
 * caso está em `PUBLICADO_NA_CAMADA_CURADA` e a transição
 * `PUBLICADO → PUBLICADO` não existe — o reenvio levaria `ESTADO_MUDOU` e o
 * supervisor concluiria que a publicação não aconteceu.
 */
export async function avaliarIdempotenciaPublicacao(
  provider: PersistenceProvider,
  chave: string,
  payloadHash: string
): Promise<EstadoIdempotenciaPublicacao> {
  const row = await provider.get<{ operacao: string; payload_hash: string; resultado_json: string | null }>(
    `SELECT operacao, payload_hash, resultado_json FROM dq.curadoria_idempotencia WHERE chave = ?;`,
    [chave]
  );
  if (!row) return { estado: "NOVA" };
  if (row.operacao !== "publicar" || row.payload_hash !== payloadHash) return { estado: "CONFLITO" };
  if (!row.resultado_json) return { estado: "CONFLITO" };
  return { estado: "REPETIDA", resultado: JSON.parse(row.resultado_json) as PublicacaoRegistrada };
}

/**
 * Publica na camada curada.
 *
 * A REVALIDAÇÃO acontece DENTRO da transação, contra o estado e a versão do
 * caso naquele instante. Validar fora e gravar depois deixa a janela em que o
 * caso pode ser reaberto entre uma coisa e outra.
 */
export async function publicarNaCamadaCurada(
  provider: PersistenceProvider,
  entrada: EntradaPublicacao,
  payloadHash: string
): Promise<ResultadoEscritaPublicacao> {
  const repetida = await avaliarIdempotenciaPublicacao(provider, entrada.idempotencyKey, payloadHash);
  if (repetida.estado === "CONFLITO") {
    return {
      publicado: false,
      codigo: "IDEMPOTENCIA_CONFLITO",
      mensagem:
        "Esta chave de idempotencia ja foi usada para uma publicacao DIFERENTE. Gere uma chave nova."
    };
  }
  if (repetida.estado === "REPETIDA") {
    return { publicado: true, repetida: true, ...repetida.resultado };
  }

  return provider.transaction(async (tx) => {
    // ------------------------------------------------- revalidação atômica
    const caso = await tx.get<{ estado: string; versao: string; run_id: string | null; snapshot_id: string | null }>(
      `SELECT estado, run_id, snapshot_id, ${VERSAO_COMO_TOKEN} AS versao
         FROM dq.curadoria_casos WHERE id = ?;`,
      [entrada.casoId]
    );
    if (!caso) {
      return { publicado: false, codigo: "CASO_INEXISTENTE", mensagem: "Caso nao encontrado." } as const;
    }
    if (caso.estado !== "VALIDADO") {
      return {
        publicado: false,
        codigo: "ESTADO_MUDOU",
        mensagem:
          `O caso esta em ${caso.estado}; a publicacao exige VALIDADO. Alguem reabriu ou publicou ` +
          "enquanto esta tela estava aberta."
      } as const;
    }
    if (caso.versao.toUpperCase() !== entrada.versaoCasoVista.toUpperCase()) {
      return {
        publicado: false,
        codigo: "CONFLITO_VERSAO",
        mensagem:
          "O caso mudou desde que voce o abriu. Recarregue e confira o que mudou antes de publicar."
      } as const;
    }

    /**
     * DECISÕES APROVADORAS, lidas do banco na mesma transação.
     *
     * Não vêm do cliente nem de uma leitura anterior: a publicação precisa
     * apontar para as decisões que existem AGORA. Uma decisão registrada entre
     * a avaliação e a gravação mudaria o lastro.
     */
    const decisoes = await tx.all<{ id: string }>(
      `SELECT id FROM dq.curadoria_decisoes
        WHERE caso_id = ?
          AND resultado IN (N'CONFIRMAR_CORRECAO_PROPOSTA', N'PROPOR_OUTRA_CORRECAO')
        ORDER BY registrado_em;`,
      [entrada.casoId]
    );
    if (decisoes.length === 0) {
      return {
        publicado: false,
        codigo: "SEM_DECISAO_APROVADORA",
        mensagem:
          "Nenhuma decisao aprovadora com valor proposto. Confirmar que existe um problema nao " +
          "produz valor a gravar."
      } as const;
    }

    const proposta = await tx.get<{ id: string }>(
      `SELECT TOP (1) id FROM dq.curadoria_propostas WHERE caso_id = ? ORDER BY criado_em;`,
      [entrada.casoId]
    );
    if (!proposta) {
      return {
        publicado: false,
        codigo: "SEM_PROPOSTA_PUBLICAVEL",
        mensagem: "Nao ha proposta registrada para este caso."
      } as const;
    }

    // ------------------------------------------------------- publicação
    /**
     * A VERSÃO da publicação é global e crescente, calculada aqui dentro.
     *
     * `MAX + 1` numa transação serializada pela unique de `versao`: duas
     * publicações concorrentes fazem a segunda violar a unique e falhar
     * inteira, em vez de as duas receberem o mesmo número.
     *
     * O `WITH (UPDLOCK, HOLDLOCK)` aqui é sobre `curated.publicacao`, que é uma
     * tabela do banco PRÓPRIO. A proibição da §10.4 é de usar `UPDLOCK`/
     * `READPAST` em tabela INSTITUCIONAL — nenhuma tabela da origem aparece
     * nesta transação, e o lock dura o tempo de um `MAX`.
     */
    const publicacao =
      entrada.ambito === "PILOTO_REAL"
        ? await tx.all<{ id: string; versao: number }>(
            `INSERT INTO curated.publicacao (versao, publicado_por, run_id, snapshot_id, motivo, ambito)
             OUTPUT inserted.id AS id, inserted.versao AS versao
             SELECT ISNULL(MAX(versao), 0) + 1, ?, ?, ?, ?, N'PILOTO_REAL' FROM curated.publicacao WITH (UPDLOCK, HOLDLOCK);`,
            [entrada.publicadoPorPrincipalId, entrada.runId, entrada.snapshotId, entrada.motivo.slice(0, 400)]
          )
        : await tx.all<{ id: string; versao: number }>(
            `INSERT INTO curated.publicacao (versao, publicado_por, run_id, snapshot_id, motivo)
             OUTPUT inserted.id AS id, inserted.versao AS versao
             SELECT ISNULL(MAX(versao), 0) + 1, ?, ?, ?, ? FROM curated.publicacao WITH (UPDLOCK, HOLDLOCK);`,
            [entrada.publicadoPorPrincipalId, entrada.runId, entrada.snapshotId, entrada.motivo.slice(0, 400)]
          );
    if (publicacao.length !== 1) {
      throw new Error("A publicacao nao devolveu exatamente uma linha.");
    }
    const publicacaoId = String(publicacao[0].id);
    const versaoPublicacao = Number(publicacao[0].versao);

    for (const d of decisoes) {
      await tx.run(
        `INSERT INTO curated.publicacao_decisao (publicacao_id, decisao_id) VALUES (?, ?);`,
        [publicacaoId, d.id]
      );
    }

    // ------------------------------------------------- entidade canônica
    /**
     * VERSIONAMENTO: a entidade anterior do mesmo identificador é DESATIVADA,
     * não apagada. `ativa = 0` é o que os consumidores usam para distinguir a
     * versão vigente da superada, e a linha antiga continua respondendo
     * "o que valia naquela data".
     */
    let supersededPublicacaoId: string | null = null;
    if (entrada.cnpjHash !== null) {
      const anteriores = await tx.all<{ id: string; criado_por_publicacao_id: string }>(
        `UPDATE curated.entidade_canonica
            SET ativa = 0, atualizado_em = SYSUTCDATETIME()
          OUTPUT inserted.id AS id, inserted.criado_por_publicacao_id AS criado_por_publicacao_id
          WHERE cnpj_hash = ? AND ativa = 1;`,
        [entrada.cnpjHash]
      );
      supersededPublicacaoId = anteriores[0]?.criado_por_publicacao_id
        ? String(anteriores[0].criado_por_publicacao_id)
        : null;
    }

    const entidade = await tx.all<{ id: string }>(
      `INSERT INTO curated.entidade_canonica
         (criado_por_publicacao_id, cnpj_hash, cnpj_raiz_hash, cnpj_masked, nome_preview)
       OUTPUT inserted.id AS id
       VALUES (?, ?, ?, ?, ?);`,
      [
        publicacaoId,
        entrada.cnpjHash,
        entrada.cnpjRaizHash,
        entrada.cnpjMascarado,
        entrada.nomePreview.slice(0, 120)
      ]
    );
    const entidadeId = String(entidade[0].id);

    /**
     * VÍNCULO COM A ORIGEM, um por chave.
     *
     * A decisão vinculada é a PRIMEIRA aprovadora. O vínculo aponta para uma
     * decisão humana concreta: sem `decisao_id`, "esta entidade veio daquele
     * cadastro" seria uma afirmação sem autor.
     */
    for (const chave of entrada.chavesOrigem) {
      await tx.run(
        `INSERT INTO curated.entidade_origem
           (entidade_id, fonte, tabela_origem, chave_origem, relacao, decisao_id)
         VALUES (?, ?, ?, ?, ?, ?);`,
        [entidadeId, entrada.fonte, entrada.tabelaOrigem, chave, entrada.relacao, decisoes[0].id]
      );
    }

    /**
     * ÍNDICE DE BLOCKING por nome. 1:N DE PROPÓSITO.
     *
     * Um hash de nome aponta para várias entidades, porque homônimos existem.
     * Não há unique sobre `nome_hash` sozinho, e acrescentá-la reintroduziria
     * o achado 2.B.
     */
    if (entrada.nomeHash !== null) {
      await tx.run(
        `IF NOT EXISTS (
           SELECT 1 FROM curated.indice_blocking_nome
            WHERE nome_hash = ? AND entidade_id = ? AND estrategia = N'HASH_NOME_NORMALIZADO')
         INSERT INTO curated.indice_blocking_nome (nome_hash, entidade_id, estrategia)
         VALUES (?, ?, N'HASH_NOME_NORMALIZADO');`,
        [entrada.nomeHash, entidadeId, entrada.nomeHash, entidadeId]
      );
    }

    // ------------------------------------------------------ estado do caso
    const casoAtualizado = await tx.all<{ versao: string }>(
      `UPDATE dq.curadoria_casos
          SET estado = N'PUBLICADO_NA_CAMADA_CURADA',
              reservado_por = NULL, reservado_ate = NULL,
              atualizado_em = SYSUTCDATETIME()
        OUTPUT ${VERSAO_COMO_TOKEN.replace(/versao/g, "inserted.versao")} AS versao
        WHERE id = ? AND estado = N'VALIDADO';`,
      [entrada.casoId]
    );
    if (casoAtualizado.length !== 1) {
      // Alguem mudou o caso entre a revalidacao e este UPDATE. A transacao
      // inteira volta atras.
      throw new Error("CONFLITO_VERSAO_NA_TRANSICAO");
    }

    await tx.run(
      `INSERT INTO audit.curadoria_eventos
         (caso_id, ator_user_id, ator_tipo, acao, estado_anterior, estado_posterior, correlacao, detalhe_json)
       VALUES (?, ?, N'USUARIO', N'PUBLICAR', N'VALIDADO', N'PUBLICADO_NA_CAMADA_CURADA', ?, ?);`,
      [
        entrada.casoId,
        entrada.publicadoPorPrincipalId,
        entrada.correlacao,
        JSON.stringify({
          publicacaoId,
          versaoPublicacao,
          entidadeId,
          supersededPublicacaoId,
          decisoes: decisoes.map((d) => d.id),
          snapshotId: entrada.snapshotId,
          versaoRegras: entrada.versaoRegras,
          motivo: entrada.motivo
        })
      ]
    );

    const resultado: PublicacaoRegistrada = {
      publicacaoId,
      versao: versaoPublicacao,
      entidadeId,
      supersededPublicacaoId,
      estadoNovo: "PUBLICADO_NA_CAMADA_CURADA",
      versaoCaso: String(casoAtualizado[0].versao)
    };

    await tx.run(
      `INSERT INTO dq.curadoria_idempotencia (chave, operacao, payload_hash, resultado_json)
       VALUES (?, N'publicar', ?, ?);`,
      [entrada.idempotencyKey, payloadHash, JSON.stringify(resultado)]
    );

    return { publicado: true, repetida: false, ...resultado } as const;
  });
}

// ---------------------------------------------------------------------------
// Reabertura
// ---------------------------------------------------------------------------

export type ResultadoReabertura =
  | {
      reaberto: true;
      versaoCaso: TokenVersao;
      entidadesSuspensas: number;
      publicacaoAnteriorId: string | null;
    }
  | { reaberto: false; codigo: "CASO_INEXISTENTE" | "ESTADO_MUDOU" | "CONFLITO_VERSAO"; mensagem: string };

/**
 * Reabre um caso publicado.
 *
 * O QUE ACONTECE COM A PUBLICAÇÃO ANTERIOR, e por quê:
 *
 * Ela **não é apagada**. A entidade canônica que ela criou é marcada
 * `ativa = 0` — SUSPENSA, no vocabulário da tela — e a publicação registra
 * `revertida_em` / `revertida_por` / `revertida_justificativa`. Os consumidores
 * distinguem os dois estados por `ativa`: quem lê só o que está ativo deixa de
 * ver aquele conteúdo imediatamente; quem audita continua encontrando tudo.
 *
 * A alternativa — deixar a entidade ativa até uma nova publicação — manteria em
 * circulação um dado que a CP acabou de declarar duvidoso. A alternativa oposta
 * — apagar — destruiria a resposta de "o que a certidão afirmava naquela data".
 */
export async function reabrirCasoPublicado(
  provider: PersistenceProvider,
  entrada: {
    casoId: string;
    versaoCasoVista: TokenVersao;
    solicitantePrincipalId: number;
    justificativa: string;
    correlacao: string | null;
  }
): Promise<ResultadoReabertura> {
  return provider.transaction(async (tx) => {
    const caso = await tx.get<{ estado: string; versao: string }>(
      `SELECT estado, ${VERSAO_COMO_TOKEN} AS versao FROM dq.curadoria_casos WHERE id = ?;`,
      [entrada.casoId]
    );
    if (!caso) {
      return { reaberto: false, codigo: "CASO_INEXISTENTE", mensagem: "Caso nao encontrado." } as const;
    }
    if (caso.estado !== "PUBLICADO_NA_CAMADA_CURADA") {
      return {
        reaberto: false,
        codigo: "ESTADO_MUDOU",
        mensagem: `O caso esta em ${caso.estado}; so um caso publicado e reaberto por aqui.`
      } as const;
    }
    if (caso.versao.toUpperCase() !== entrada.versaoCasoVista.toUpperCase()) {
      return {
        reaberto: false,
        codigo: "CONFLITO_VERSAO",
        mensagem: "O caso mudou desde que voce o abriu. Recarregue antes de reabrir."
      } as const;
    }

    const publicacoes = await tx.all<{ publicacao_id: string; entidade_id: string }>(
      `SELECT p.id AS publicacao_id, e.id AS entidade_id
         FROM curated.publicacao p
         INNER JOIN curated.publicacao_decisao pd ON pd.publicacao_id = p.id
         INNER JOIN dq.curadoria_decisoes d ON d.id = pd.decisao_id
         INNER JOIN curated.entidade_canonica e ON e.criado_por_publicacao_id = p.id
        WHERE d.caso_id = ? AND e.ativa = 1 AND p.revertida_em IS NULL;`,
      [entrada.casoId]
    );

    const idsPublicacao = [...new Set(publicacoes.map((p) => String(p.publicacao_id)))];
    let suspensas = 0;

    for (const publicacaoId of idsPublicacao) {
      const afetadas = await tx.all<{ id: string }>(
        `UPDATE curated.entidade_canonica
            SET ativa = 0, atualizado_em = SYSUTCDATETIME()
          OUTPUT inserted.id AS id
          WHERE criado_por_publicacao_id = ? AND ativa = 1;`,
        [publicacaoId]
      );
      suspensas += afetadas.length;

      await tx.run(
        `UPDATE curated.publicacao
            SET revertida_em = SYSUTCDATETIME(), revertida_por = ?, revertida_justificativa = ?
          WHERE id = ? AND revertida_em IS NULL;`,
        [entrada.solicitantePrincipalId, entrada.justificativa.slice(0, 1000), publicacaoId]
      );
    }

    const atualizado = await tx.all<{ versao: string }>(
      `UPDATE dq.curadoria_casos
          SET estado = N'REABERTO', atualizado_em = SYSUTCDATETIME()
        OUTPUT ${VERSAO_COMO_TOKEN.replace(/versao/g, "inserted.versao")} AS versao
        WHERE id = ? AND estado = N'PUBLICADO_NA_CAMADA_CURADA';`,
      [entrada.casoId]
    );
    if (atualizado.length !== 1) throw new Error("CONFLITO_VERSAO_NA_TRANSICAO");

    await tx.run(
      `INSERT INTO audit.curadoria_eventos
         (caso_id, ator_user_id, ator_tipo, acao, estado_anterior, estado_posterior, correlacao, detalhe_json)
       VALUES (?, ?, N'USUARIO', N'REABRIR', N'PUBLICADO_NA_CAMADA_CURADA', N'REABERTO', ?, ?);`,
      [
        entrada.casoId,
        entrada.solicitantePrincipalId,
        entrada.correlacao,
        JSON.stringify({
          justificativa: entrada.justificativa,
          publicacoesSuspensas: idsPublicacao,
          entidadesSuspensas: suspensas
        })
      ]
    );

    return {
      reaberto: true,
      versaoCaso: String(atualizado[0].versao),
      entidadesSuspensas: suspensas,
      publicacaoAnteriorId: idsPublicacao[0] ?? null
    } as const;
  });
}

// ---------------------------------------------------------------------------
// Leitura do conteúdo aprovado
// ---------------------------------------------------------------------------

export type EntidadeAprovada = {
  entidadeId: string;
  publicacaoId: string;
  versaoPublicacao: number;
  cnpjMascarado: string | null;
  nomePreview: string;
  publicadoEm: string;
  snapshotId: string | null;
};

/**
 * CONTRATO DE LEITURA DO CONTEÚDO APROVADO — separado do legado.
 *
 * O legado `buscarCanonicaPorHash()` seleciona por `run.status = 'concluido'`,
 * que significa "o robô terminou sem exceção". Esta consulta seleciona por
 * `curated.entidade_canonica.ativa = 1` com `criado_por_publicacao_id` NOT NULL
 * e a publicação não revertida — ou seja, por DECISÃO HUMANA vigente.
 *
 * São contratos diferentes de propósito, e nenhum deles cai no outro. Não há
 * *fallback* aqui: quando não há publicação aprovada, a resposta é "não há",
 * nunca "então use o último run concluído".
 */
export async function buscarAprovadaPorCnpjHash(
  provider: PersistenceProvider,
  cnpjHash: string
): Promise<EntidadeAprovada | null> {
  const row = await provider.get<Record<string, unknown>>(
    `SELECT TOP (1)
            e.id AS entidade_id, p.id AS publicacao_id, p.versao AS versao_publicacao,
            e.cnpj_masked, e.nome_preview, p.publicado_em, p.snapshot_id
       FROM curated.entidade_canonica e
       INNER JOIN curated.publicacao p ON p.id = e.criado_por_publicacao_id
      WHERE e.cnpj_hash = ? AND e.ativa = 1 AND p.revertida_em IS NULL
      ORDER BY p.versao DESC;`,
    [cnpjHash]
  );
  if (!row) return null;
  return {
    entidadeId: String(row.entidade_id),
    publicacaoId: String(row.publicacao_id),
    versaoPublicacao: Number(row.versao_publicacao),
    cnpjMascarado: row.cnpj_masked === null || row.cnpj_masked === undefined ? null : String(row.cnpj_masked),
    nomePreview: String(row.nome_preview),
    publicadoEm: String(row.publicado_em),
    snapshotId: row.snapshot_id === null || row.snapshot_id === undefined ? null : String(row.snapshot_id)
  };
}

/** Publicações de um caso, vigentes e revertidas. A tela mostra as duas. */
export async function listarPublicacoesDoCaso(
  provider: PersistenceProvider,
  casoId: string
): Promise<
  Array<{
    publicacaoId: string;
    versao: number;
    publicadoEm: string;
    revertidaEm: string | null;
    entidadesAtivas: number;
  }>
> {
  const linhas = await provider.all<Record<string, unknown>>(
    `SELECT DISTINCT p.id AS publicacao_id, p.versao, p.publicado_em, p.revertida_em,
            (SELECT COUNT(*) FROM curated.entidade_canonica e2
              WHERE e2.criado_por_publicacao_id = p.id AND e2.ativa = 1) AS entidades_ativas
       FROM curated.publicacao p
       INNER JOIN curated.publicacao_decisao pd ON pd.publicacao_id = p.id
       INNER JOIN dq.curadoria_decisoes d ON d.id = pd.decisao_id
      WHERE d.caso_id = ?
      ORDER BY p.versao DESC;`,
    [casoId]
  );
  return linhas.map((row) => ({
    publicacaoId: String(row.publicacao_id),
    versao: Number(row.versao),
    publicadoEm: String(row.publicado_em),
    revertidaEm: row.revertida_em === null || row.revertida_em === undefined ? null : String(row.revertida_em),
    entidadesAtivas: Number(row.entidades_ativas ?? 0)
  }));
}
