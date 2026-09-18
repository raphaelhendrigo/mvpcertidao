/**
 * PERSISTÊNCIA DAS EXECUÇÕES DO DETECTOR (migration 0007).
 *
 * Tudo aqui é no banco PRÓPRIO. Nenhuma consulta deste arquivo toca a fonte; o
 * adaptador de leitura vive em `src/server/domain/fonte/leitorFonte.ts` e não
 * recebe conexão de escrita.
 *
 * PLACEHOLDERS `?` posicionais, como no resto do repositório.
 *
 * A EXCLUSIVIDADE DE ESCOPO é obtida pelo índice único filtrado
 * `UQ_dq_deteccao_escopo_ativo`, não por lock. Duas instâncias que tentem abrir
 * a mesma execução ao mesmo tempo: uma insere, a outra viola a unique e
 * descobre que perdeu. Nenhuma tabela da origem é travada — a §10.4 proíbe
 * `UPDLOCK`/`READPAST` em tabela institucional, e aqui não há nenhuma.
 */

import type { PersistenceProvider, SqlParam } from "../../db/appDb/persistenceProvider";
import type { FilaCuradoria } from "./politicaDuplaRevisao";
import type { Contagens, EstadoExecucao, ProcedenciaExecucao } from "./execucaoDeteccao";

export type ExecucaoDeteccao = {
  id: string;
  escopo: string;
  fila: FilaCuradoria;
  estado: EstadoExecucao;
  modoFonte: string;
  snapshotId: string | null;
  fonteAmbiente: string | null;
  fonteDatabase: string | null;
  fonteMecanismo: string | null;
  fonteAtualizadaEm: string | null;
  fonteQualidadeAtualidade: string | null;
  versaoRegras: string;
  leituraInicio: string | null;
  leituraFim: string | null;
  totalDeclarado: number | null;
  contagens: Contagens;
  truncado: boolean;
  cancelamentoSolicitado: boolean;
  heartbeatEm: string | null;
  executor: string | null;
  motivoEncerramento: string | null;
  criadoEm: string;
  atualizadoEm: string;
};

const COLUNAS = `id, escopo, fila, estado, modo_fonte, snapshot_id, fonte_ambiente, fonte_database,
  fonte_mecanismo, fonte_atualizada_em, fonte_qualidade_atualidade, versao_regras,
  leitura_inicio, leitura_fim, total_declarado, lidos, elegiveis, detectados, duplicados,
  rejeitados, com_erro, truncado, cancelamento_solicitado, heartbeat_em, executor,
  motivo_encerramento, criado_em, atualizado_em`;

function texto(v: unknown): string | null {
  return v === null || v === undefined ? null : String(v);
}

function mapear(row: Record<string, unknown>): ExecucaoDeteccao {
  return {
    id: String(row.id),
    escopo: String(row.escopo),
    fila: String(row.fila) as FilaCuradoria,
    estado: String(row.estado) as EstadoExecucao,
    modoFonte: String(row.modo_fonte),
    snapshotId: texto(row.snapshot_id),
    fonteAmbiente: texto(row.fonte_ambiente),
    fonteDatabase: texto(row.fonte_database),
    fonteMecanismo: texto(row.fonte_mecanismo),
    fonteAtualizadaEm: texto(row.fonte_atualizada_em),
    fonteQualidadeAtualidade: texto(row.fonte_qualidade_atualidade),
    versaoRegras: String(row.versao_regras),
    leituraInicio: texto(row.leitura_inicio),
    leituraFim: texto(row.leitura_fim),
    totalDeclarado:
      row.total_declarado === null || row.total_declarado === undefined ? null : Number(row.total_declarado),
    contagens: {
      lidos: Number(row.lidos ?? 0),
      elegiveis: Number(row.elegiveis ?? 0),
      detectados: Number(row.detectados ?? 0),
      duplicados: Number(row.duplicados ?? 0),
      rejeitados: Number(row.rejeitados ?? 0),
      comErro: Number(row.com_erro ?? 0)
    },
    truncado: Boolean(row.truncado),
    cancelamentoSolicitado: Boolean(row.cancelamento_solicitado),
    heartbeatEm: texto(row.heartbeat_em),
    executor: texto(row.executor),
    motivoEncerramento: texto(row.motivo_encerramento),
    criadoEm: String(row.criado_em),
    atualizadoEm: String(row.atualizado_em)
  };
}

export type Checkpoint = {
  execucaoId: string;
  loteSeq: number;
  ultimaChave: string | null;
  lidosAte: number;
  confirmadoEm: string;
};

// ---------------------------------------------------------------------------
// Abertura e posse do escopo
// ---------------------------------------------------------------------------

export type ResultadoAbertura =
  | { aberto: true; execucao: ExecucaoDeteccao }
  | { aberto: false; codigo: "ESCOPO_OCUPADO"; mensagem: string; emAndamento: ExecucaoDeteccao };

/**
 * Libera execuções ativas cujo *lease* expirou.
 *
 * POR QUE ISTO EXISTE: se o processo do job morrer sem encerrar a execução, o
 * índice único manteria o escopo ocupado para sempre e ninguém mais poderia
 * rodar aquele recorte. Um `lease` com renovação por heartbeat resolve: passado
 * o prazo sem sinal de vida, a execução vira `FALHOU` com motivo explícito.
 *
 * Ela NÃO vira `CONCLUIDO` nem some: o que foi confirmado até o último
 * checkpoint continua valendo, e a próxima execução retoma dali.
 */
export async function liberarExecucoesAbandonadas(provider: PersistenceProvider): Promise<number> {
  const linhas = await provider.transaction(async (tx) =>
    tx.all<{ id: string }>(
      `UPDATE dq.deteccao_execucoes
          SET estado = N'FALHOU',
              motivo_encerramento = N'Lease expirado: o processo que detinha o escopo parou de dar sinal de vida. O que foi confirmado ate o ultimo checkpoint permanece valido.',
              atualizado_em = SYSUTCDATETIME()
        OUTPUT inserted.id AS id
        WHERE estado IN (N'CRIADO', N'EM_EXECUCAO')
          AND lease_ate IS NOT NULL
          AND lease_ate < SYSUTCDATETIME();`,
      []
    )
  );
  return linhas.length;
}

/**
 * Abre uma execução, tomando posse do escopo.
 *
 * A posse é o próprio INSERT: o índice único filtrado recusa um segundo ativo
 * no mesmo escopo. Não há `SELECT` antes do `INSERT`, então não existe janela
 * entre verificar e gravar.
 */
export async function abrirExecucao(
  provider: PersistenceProvider,
  pedido: {
    escopo: string;
    fila: FilaCuradoria;
    procedencia: ProcedenciaExecucao;
    executor: string;
    leaseMinutos: number;
  }
): Promise<ResultadoAbertura> {
  await liberarExecucoesAbandonadas(provider);

  const params: SqlParam[] = [
    pedido.escopo,
    pedido.fila,
    pedido.procedencia.modoFonte,
    pedido.procedencia.snapshotId,
    pedido.procedencia.ambiente,
    pedido.procedencia.databaseVerificado,
    pedido.procedencia.esquemaVersao,
    pedido.procedencia.mecanismo,
    pedido.procedencia.atualizadaEm,
    pedido.procedencia.qualidadeAtualidade,
    JSON.stringify(pedido.procedencia.limitacoes),
    pedido.procedencia.versaoRegras,
    pedido.executor,
    pedido.leaseMinutos
  ];

  try {
    const linhas = await provider.transaction(async (tx) =>
      tx.all<Record<string, unknown>>(
        `INSERT INTO dq.deteccao_execucoes
           (escopo, fila, estado, modo_fonte, snapshot_id, fonte_ambiente, fonte_database,
            fonte_esquema_versao, fonte_mecanismo, fonte_atualizada_em, fonte_qualidade_atualidade,
            fonte_limitacoes, versao_regras, executor, lease_ate, heartbeat_em)
         OUTPUT ${COLUNAS
           .split(",")
           .map((c) => `inserted.${c.trim()}`)
           .join(", ")}
         VALUES (?, ?, N'CRIADO', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                 DATEADD(minute, ?, SYSUTCDATETIME()), SYSUTCDATETIME());`,
        params
      )
    );
    return { aberto: true, execucao: mapear(linhas[0]) };
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    const ehUnique = /UQ_dq_deteccao_escopo_ativo|duplicate key|chave duplicada/i.test(mensagem);
    if (!ehUnique) throw erro;

    const atual = await obterExecucaoAtivaDoEscopo(provider, pedido.escopo);
    if (!atual) throw erro;
    return {
      aberto: false,
      codigo: "ESCOPO_OCUPADO",
      mensagem:
        `Ja existe execucao ativa no escopo "${pedido.escopo}" (${atual.id}, ${atual.estado}). ` +
        "Duas execucoes do mesmo recorte produziriam contagens que nao reconciliam. " +
        "Aguarde, cancele a atual, ou use outro escopo.",
      emAndamento: atual
    };
  }
}

export async function obterExecucao(
  provider: PersistenceProvider,
  id: string
): Promise<ExecucaoDeteccao | null> {
  const row = await provider.get<Record<string, unknown>>(
    `SELECT ${COLUNAS} FROM dq.deteccao_execucoes WHERE id = ?;`,
    [id]
  );
  return row ? mapear(row) : null;
}

export async function obterExecucaoAtivaDoEscopo(
  provider: PersistenceProvider,
  escopo: string
): Promise<ExecucaoDeteccao | null> {
  const row = await provider.get<Record<string, unknown>>(
    `SELECT ${COLUNAS} FROM dq.deteccao_execucoes
      WHERE escopo = ? AND estado IN (N'CRIADO', N'EM_EXECUCAO');`,
    [escopo]
  );
  return row ? mapear(row) : null;
}

export async function listarExecucoes(
  provider: PersistenceProvider,
  limite: number
): Promise<ExecucaoDeteccao[]> {
  const linhas = await provider.all<Record<string, unknown>>(
    `SELECT TOP (${Math.max(1, Math.min(200, Math.trunc(limite)))}) ${COLUNAS}
       FROM dq.deteccao_execucoes ORDER BY criado_em DESC;`
  );
  return linhas.map(mapear);
}

// ---------------------------------------------------------------------------
// Ciclo de vida
// ---------------------------------------------------------------------------

export async function marcarEmExecucao(
  provider: PersistenceProvider,
  execucaoId: string,
  totalDeclarado: number | null
): Promise<void> {
  await provider.run(
    `UPDATE dq.deteccao_execucoes
        SET estado = N'EM_EXECUCAO',
            total_declarado = ?,
            leitura_inicio = COALESCE(leitura_inicio, SYSUTCDATETIME()),
            heartbeat_em = SYSUTCDATETIME(),
            atualizado_em = SYSUTCDATETIME()
      WHERE id = ? AND estado IN (N'CRIADO', N'EM_EXECUCAO');`,
    [totalDeclarado, execucaoId]
  );
}

/**
 * Renova o *lease* e informa se alguém pediu cancelamento.
 *
 * As duas coisas juntas de propósito: o job chama isto entre lotes, e é o mesmo
 * momento em que ele precisa saber se deve parar. Duas consultas separadas
 * dobrariam o custo e abririam janela entre uma e outra.
 */
export async function baterHeartbeat(
  provider: PersistenceProvider,
  execucaoId: string,
  leaseMinutos: number
): Promise<{ cancelamentoSolicitado: boolean }> {
  const linhas = await provider.transaction(async (tx) =>
    tx.all<{ cancelamento_solicitado: number | boolean }>(
      `UPDATE dq.deteccao_execucoes
          SET heartbeat_em = SYSUTCDATETIME(),
              lease_ate = DATEADD(minute, ?, SYSUTCDATETIME()),
              atualizado_em = SYSUTCDATETIME()
        OUTPUT inserted.cancelamento_solicitado AS cancelamento_solicitado
        WHERE id = ?;`,
      [leaseMinutos, execucaoId]
    )
  );
  return { cancelamentoSolicitado: Boolean(linhas[0]?.cancelamento_solicitado) };
}

/** Pede cancelamento. Não mata nada: o job para no limite de lote seguinte. */
export async function solicitarCancelamento(
  provider: PersistenceProvider,
  execucaoId: string,
  motivo: string
): Promise<boolean> {
  const linhas = await provider.transaction(async (tx) =>
    tx.all<{ id: string }>(
      `UPDATE dq.deteccao_execucoes
          SET cancelamento_solicitado = 1,
              motivo_encerramento = ?,
              atualizado_em = SYSUTCDATETIME()
        OUTPUT inserted.id AS id
        WHERE id = ? AND estado IN (N'CRIADO', N'EM_EXECUCAO');`,
      [motivo.slice(0, 1000), execucaoId]
    )
  );
  return linhas.length > 0;
}

/**
 * Confirma um lote: contagens, checkpoint e trilha numa ÚNICA transação.
 *
 * A ordem não importa dentro da transação; a atomicidade importa muito. Se o
 * checkpoint avançasse sem a trilha, um lote perdido ficaria invisível; se a
 * trilha avançasse sem o checkpoint, a retomada reprocessaria e as contagens
 * somariam duas vezes.
 */
export async function confirmarLote(
  provider: PersistenceProvider,
  entrada: {
    execucaoId: string;
    loteSeq: number;
    contagens: Contagens;
    primeiraChave: string | null;
    ultimaChave: string | null;
    duracaoMs: number;
    truncado: boolean;
  }
): Promise<void> {
  await provider.transaction(async (tx) => {
    await tx.run(
      `UPDATE dq.deteccao_execucoes
          SET lidos = lidos + ?, elegiveis = elegiveis + ?, detectados = detectados + ?,
              duplicados = duplicados + ?, rejeitados = rejeitados + ?, com_erro = com_erro + ?,
              truncado = CASE WHEN ? = 1 THEN 1 ELSE truncado END,
              heartbeat_em = SYSUTCDATETIME(), atualizado_em = SYSUTCDATETIME()
        WHERE id = ?;`,
      [
        entrada.contagens.lidos,
        entrada.contagens.elegiveis,
        entrada.contagens.detectados,
        entrada.contagens.duplicados,
        entrada.contagens.rejeitados,
        entrada.contagens.comErro,
        entrada.truncado,
        entrada.execucaoId
      ]
    );

    await tx.run(
      `IF EXISTS (SELECT 1 FROM dq.deteccao_checkpoints WHERE execucao_id = ?)
         UPDATE dq.deteccao_checkpoints
            SET lote_seq = ?, ultima_chave = ?, lidos_ate = lidos_ate + ?, confirmado_em = SYSUTCDATETIME()
          WHERE execucao_id = ?;
       ELSE
         INSERT INTO dq.deteccao_checkpoints (execucao_id, lote_seq, ultima_chave, lidos_ate)
         VALUES (?, ?, ?, ?);`,
      [
        entrada.execucaoId,
        entrada.loteSeq,
        entrada.ultimaChave,
        entrada.contagens.lidos,
        entrada.execucaoId,
        entrada.execucaoId,
        entrada.loteSeq,
        entrada.ultimaChave,
        entrada.contagens.lidos
      ]
    );

    await tx.run(
      `INSERT INTO audit.deteccao_lotes
         (execucao_id, lote_seq, lidos, elegiveis, detectados, duplicados, rejeitados, com_erro,
          primeira_chave, ultima_chave, duracao_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        entrada.execucaoId,
        entrada.loteSeq,
        entrada.contagens.lidos,
        entrada.contagens.elegiveis,
        entrada.contagens.detectados,
        entrada.contagens.duplicados,
        entrada.contagens.rejeitados,
        entrada.contagens.comErro,
        entrada.primeiraChave,
        entrada.ultimaChave,
        entrada.duracaoMs
      ]
    );
  });
}

export async function obterCheckpoint(
  provider: PersistenceProvider,
  execucaoId: string
): Promise<Checkpoint | null> {
  const row = await provider.get<Record<string, unknown>>(
    `SELECT execucao_id, lote_seq, ultima_chave, lidos_ate, confirmado_em
       FROM dq.deteccao_checkpoints WHERE execucao_id = ?;`,
    [execucaoId]
  );
  if (!row) return null;
  return {
    execucaoId: String(row.execucao_id),
    loteSeq: Number(row.lote_seq ?? 0),
    ultimaChave: texto(row.ultima_chave),
    lidosAte: Number(row.lidos_ate ?? 0),
    confirmadoEm: String(row.confirmado_em)
  };
}

export async function listarLotesConfirmados(
  provider: PersistenceProvider,
  execucaoId: string
): Promise<number[]> {
  const linhas = await provider.all<{ lote_seq: number }>(
    `SELECT lote_seq FROM audit.deteccao_lotes WHERE execucao_id = ? ORDER BY lote_seq;`,
    [execucaoId]
  );
  return linhas.map((l) => Number(l.lote_seq));
}

export async function encerrarExecucao(
  provider: PersistenceProvider,
  execucaoId: string,
  estado: EstadoExecucao,
  motivo: string
): Promise<void> {
  await provider.run(
    `UPDATE dq.deteccao_execucoes
        SET estado = ?, motivo_encerramento = ?, leitura_fim = SYSUTCDATETIME(),
            lease_ate = NULL, atualizado_em = SYSUTCDATETIME()
      WHERE id = ?;`,
    [estado, motivo.slice(0, 1000), execucaoId]
  );
}

/**
 * Execução retomável de um escopo: a última que parou sem concluir.
 *
 * `FALHOU` e `PARCIAL` são retomáveis; `CANCELADO` não é retomado
 * automaticamente — alguém mandou parar, e reabrir sozinho contrariaria a
 * decisão. Quem quiser retomar um cancelado abre execução nova, explicitamente.
 */
export async function obterExecucaoRetomavel(
  provider: PersistenceProvider,
  escopo: string
): Promise<ExecucaoDeteccao | null> {
  const row = await provider.get<Record<string, unknown>>(
    `SELECT TOP (1) ${COLUNAS} FROM dq.deteccao_execucoes
      WHERE escopo = ? AND estado IN (N'FALHOU', N'PARCIAL')
      ORDER BY criado_em DESC;`,
    [escopo]
  );
  return row ? mapear(row) : null;
}

/**
 * Reabre uma execução retomável, devolvendo-a ao estado ativo.
 *
 * Continua sendo a MESMA execução: mesmo id, mesmas contagens acumuladas, mesmo
 * checkpoint. Criar uma execução nova a cada retomada faria a cobertura de um
 * recorte ficar espalhada por várias linhas e impossível de reconciliar.
 */
export async function reabrirExecucao(
  provider: PersistenceProvider,
  execucaoId: string,
  executor: string,
  leaseMinutos: number
): Promise<ExecucaoDeteccao | null> {
  const linhas = await provider.transaction(async (tx) =>
    tx.all<Record<string, unknown>>(
      `UPDATE dq.deteccao_execucoes
          SET estado = N'EM_EXECUCAO', executor = ?, cancelamento_solicitado = 0,
              motivo_encerramento = NULL, leitura_fim = NULL,
              lease_ate = DATEADD(minute, ?, SYSUTCDATETIME()),
              heartbeat_em = SYSUTCDATETIME(), atualizado_em = SYSUTCDATETIME()
        OUTPUT ${COLUNAS
          .split(",")
          .map((c) => `inserted.${c.trim()}`)
          .join(", ")}
        WHERE id = ? AND estado IN (N'FALHOU', N'PARCIAL');`,
      [executor, leaseMinutos, execucaoId]
    )
  );
  return linhas.length > 0 ? mapear(linhas[0]) : null;
}
