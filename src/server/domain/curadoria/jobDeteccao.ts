/**
 * JOB DE DETECÇÃO — lê a fonte, aplica a triagem e alimenta a fila (§9.3).
 *
 * É o que faltava para a fila de `OPERACAO` deixar de estar vazia: `deteccao.ts`
 * é puro e testado, e ninguém o chamava com dado de fonte nenhuma.
 *
 * O CICLO, e a razão de cada passo estar onde está:
 *
 *   preflight          → falha ANTES de processar, não no meio
 *   abrir/retomar      → posse do escopo pelo índice único, sem lock na origem
 *   contar total       → cobertura precisa de denominador antes do primeiro lote
 *   por lote:
 *     ler              → ordem estável, chave como texto, limite no servidor
 *     triar            → `deteccao.ts`, as mesmas regras auditáveis já testadas
 *     gravar           → só no banco próprio; a fonte nunca recebe escrita
 *     confirmar        → contagens + checkpoint + trilha numa transação
 *     heartbeat        → renova o lease e pergunta se pediram cancelamento
 *   encerrar           → `decidirDesfecho` decide; o job não escolhe o estado
 *
 * O JOB NÃO DECIDE SE CONCLUIU. Quem decide é `decidirDesfecho`, que é puro e
 * recusa `CONCLUIDO` quando houve truncamento, lote perdido ou contagem que não
 * fecha. Deixar essa escolha no job seria deixá-la no lugar onde a pressa mora.
 */

import { randomUUID } from "node:crypto";
import type { PersistenceProvider } from "../../db/appDb/persistenceProvider";
import { logger } from "../../utils/logger";
import { preflightFonte, procedenciaAtual, type LeitorRecorte, type ResultadoPreflight } from "../fonte/leitorFonte";
import type { ModoFonte } from "../fonte/contratoFonte";
import type { ProcedenciaExecucao } from "./execucaoDeteccao";
import { registrarCasoDetectado } from "./curadoriaRepository";
import { montarCaso, triarAchado, TETO_CASOS_POR_EXECUCAO } from "./deteccao";
import {
  CONTAGENS_ZERO,
  avaliarPedidoExecucao,
  decidirDesfecho,
  somarContagens,
  type Contagens,
  type DesfechoExecucao
} from "./execucaoDeteccao";
import {
  abrirExecucao,
  baterHeartbeat,
  confirmarLote,
  encerrarExecucao,
  listarLotesConfirmados,
  marcarEmExecucao,
  obterCheckpoint,
  obterExecucao,
  obterExecucaoRetomavel,
  reabrirExecucao,
  type ExecucaoDeteccao
} from "./execucaoDeteccaoRepository";
import type { FilaCuradoria } from "./politicaDuplaRevisao";

/** Versão das regras aplicadas. Muda quando a triagem ou a prioridade mudam. */
export const VERSAO_REGRAS_DETECCAO = "deteccao-v1";

export type OpcoesJob<L extends { chave: string } = { chave: string }> = {
  escopo: string;
  fila: FilaCuradoria;
  modoEsperado: ModoFonte;
  snapshotId: string | null;
  leitor: LeitorRecorte<L>;
  /**
   * Preflight PRÓPRIO da fonte. Ausente = `preflightFonte` (réplica/etcm pela
   * conexão somente leitura). O adaptador `snapshot_real` passa o seu, que
   * confere o snapshot-base congelado — e nunca toca a conexão da réplica.
   */
  preflight?: () => Promise<ResultadoPreflight>;
  /** Procedência PRÓPRIA (o snapshot registrado), em vez da derivada do `.env`. */
  procedencia?: ProcedenciaExecucao;
  executor: string;
  /** Itens por lote lidos da fonte. */
  tamanhoLote: number;
  /** Teto de lotes por execução. Limita o impacto na fonte. */
  maximoLotes: number;
  /** Teto de casos criados. `deteccao.ts` já tem o seu; este é o da execução. */
  tetoCasos: number;
  leaseMinutos: number;
  /** Retoma a última execução não concluída do escopo, se houver. */
  retomar: boolean;
  /** Lê e tria sem gravar caso nenhum. */
  dryRun: boolean;
  /** Recusa rodar se a atualidade da fonte não sustentar conclusão negativa. */
  exigirAtualidade: boolean;
};

export const OPCOES_PADRAO = {
  tamanhoLote: 200,
  maximoLotes: 50,
  tetoCasos: TETO_CASOS_POR_EXECUCAO,
  leaseMinutos: 10,
  retomar: true,
  dryRun: false,
  exigirAtualidade: false
} as const;

export type ResultadoJob =
  | {
      ok: true;
      execucaoId: string;
      desfecho: DesfechoExecucao;
      contagens: Contagens;
      lotes: number;
      dryRun: boolean;
      preflight: Extract<ResultadoPreflight, { aprovado: true }>;
    }
  | { ok: false; codigo: string; mensagem: string };

/**
 * Executa (ou retoma) o job.
 *
 * `provider` é o do banco PRÓPRIO. O leitor é quem fala com a fonte, e ele não
 * tem como escrever: o contrato `LeitorRecorte` só expõe leitura.
 */
export async function executarDeteccao<L extends { chave: string }>(
  provider: PersistenceProvider,
  opcoes: OpcoesJob<L>
): Promise<ResultadoJob> {
  // ------------------------------------------------------------- preflight
  const preflight = opcoes.preflight
    ? await opcoes.preflight()
    : await preflightFonte({
        modoEsperado: opcoes.modoEsperado,
        exigirAtualidade: opcoes.exigirAtualidade
      });
  if (!preflight.aprovado) {
    return { ok: false, codigo: preflight.codigo, mensagem: preflight.mensagem };
  }

  const procedencia = {
    ...(opcoes.procedencia ?? procedenciaAtual(opcoes.modoEsperado, opcoes.snapshotId, VERSAO_REGRAS_DETECCAO)),
    // O banco verificado vem do preflight, que perguntou DEPOIS de conectar.
    databaseVerificado: preflight.bancoConectado,
    esquemaVersao: preflight.versaoProduto
  };

  const avaliacao = avaliarPedidoExecucao({
    escopo: opcoes.escopo,
    fila: opcoes.fila,
    procedencia,
    executor: opcoes.executor
  });
  if (!avaliacao.permitido) {
    return { ok: false, codigo: avaliacao.codigo, mensagem: avaliacao.mensagem };
  }
  for (const aviso of avaliacao.avisos) logger.warn(`[deteccao] ${aviso}`);
  for (const aviso of preflight.avisos) logger.warn(`[deteccao] ${aviso}`);

  // --------------------------------------------------- abertura ou retomada
  let execucao: ExecucaoDeteccao;

  if (opcoes.retomar) {
    const retomavel = await obterExecucaoRetomavel(provider, opcoes.escopo);
    if (retomavel) {
      const reaberta = await reabrirExecucao(provider, retomavel.id, opcoes.executor, opcoes.leaseMinutos);
      if (!reaberta) {
        return {
          ok: false,
          codigo: "RETOMADA_PERDIDA",
          mensagem:
            "A execucao retomavel mudou de estado entre a leitura e a reabertura. " +
            "Outro processo provavelmente a assumiu; tente de novo."
        };
      }
      execucao = reaberta;
      logger.info(
        `[deteccao] retomando execucao ${execucao.id} do escopo ${execucao.escopo} ` +
          `(ja lidos: ${execucao.contagens.lidos}).`
      );
    } else {
      const abertura = await abrirExecucao(provider, {
        escopo: opcoes.escopo,
        fila: opcoes.fila,
        procedencia,
        executor: opcoes.executor,
        leaseMinutos: opcoes.leaseMinutos
      });
      if (!abertura.aberto) return { ok: false, codigo: abertura.codigo, mensagem: abertura.mensagem };
      execucao = abertura.execucao;
    }
  } else {
    const abertura = await abrirExecucao(provider, {
      escopo: opcoes.escopo,
      fila: opcoes.fila,
      procedencia,
      executor: opcoes.executor,
      leaseMinutos: opcoes.leaseMinutos
    });
    if (!abertura.aberto) return { ok: false, codigo: abertura.codigo, mensagem: abertura.mensagem };
    execucao = abertura.execucao;
  }

  const runId = execucao.id;
  let erroFatal: string | null = null;
  let cancelado = false;
  let truncado = execucao.truncado;
  let acumulado: Contagens = { ...CONTAGENS_ZERO };

  try {
    // --------------------------------------------- denominador da cobertura
    const total = await opcoes.leitor.contarTotal();
    await marcarEmExecucao(provider, runId, total);

    const checkpoint = await obterCheckpoint(provider, runId);
    let ultimaChave = checkpoint?.ultimaChave ?? null;
    let loteSeq = checkpoint?.loteSeq ?? 0;
    let casosCriadosNestaExecucao = 0;

    if (checkpoint) {
      // O VALOR da chave NAO vai ao log: e a chave de origem (CNPJ na replica,
      // pseudonimo no snapshot), e a politica e nenhum identificador em log.
      logger.info(
        `[deteccao] checkpoint encontrado: lote ${checkpoint.loteSeq}, ` +
          `${checkpoint.ultimaChave ? "ultima chave registrada (valor omitido)" : "(inicio)"}. A leitura continua dali.`
      );
    }

    // ------------------------------------------------------------- lotes
    for (let i = 0; i < opcoes.maximoLotes; i += 1) {
      /**
       * CANCELAMENTO e HEARTBEAT ANTES do lote.
       *
       * Antes, e não depois: verificar no fim faria o job ler mais um lote
       * inteiro depois de alguém mandar parar. Um lote já lido e não gravado é
       * trabalho perdido na fonte institucional.
       */
      const sinal = await baterHeartbeat(provider, runId, opcoes.leaseMinutos);
      if (sinal.cancelamentoSolicitado) {
        cancelado = true;
        break;
      }

      const inicio = Date.now();
      const lote = await opcoes.leitor.lerLote(ultimaChave, opcoes.tamanhoLote);

      if (lote.linhas.length === 0) break;

      let contagensDoLote: Contagens = { ...CONTAGENS_ZERO, lidos: lote.linhas.length };
      const primeiraChave = lote.linhas[0]?.chave ?? null;

      for (const [indiceNoLote, linha] of lote.linhas.entries()) {
        try {
          const achado = opcoes.leitor.paraAchado(linha, { runId, snapshotId: opcoes.snapshotId });
          const triagem = triarAchado(achado);

          if (!triagem.viraCaso) {
            contagensDoLote = { ...contagensDoLote, rejeitados: contagensDoLote.rejeitados + 1 };
            continue;
          }

          if (casosCriadosNestaExecucao >= opcoes.tetoCasos) {
            /**
             * TETO ALCANÇADO.
             *
             * O item conta como elegível e DUPLICADO? Não: ele foi elegível e
             * não virou caso. Marcar `truncado` e parar é o que impede a
             * execução de ser apresentada como concluída — e, por isso, o item
             * não é contado em nenhuma das duas colunas de desfecho.
             * Descontá-lo de `lidos` manteria a identidade de contagem.
             */
            truncado = true;
            contagensDoLote = { ...contagensDoLote, lidos: contagensDoLote.lidos - 1 };
            break;
          }

          const caso = montarCaso(achado, opcoes.fila, new Date().getUTCFullYear());

          if (!opcoes.dryRun) {
            /**
             * A gravação é IDEMPOTENTE por `fingerprint`. Reexecutar a detecção
             * não cria fila duplicada, e é por isso que a retomada pode
             * reprocessar o último lote sem estragar nada.
             */
            await registrarCasoDetectado(provider, caso);
          }

          contagensDoLote = {
            ...contagensDoLote,
            elegiveis: contagensDoLote.elegiveis + 1,
            detectados: contagensDoLote.detectados + 1
          };
          casosCriadosNestaExecucao += 1;
        } catch (erro) {
          /**
           * Erro por ITEM não derruba o lote.
           *
           * Um cadastro com dado impossível de interpretar é um item com erro,
           * e ele precisa aparecer na contagem — não sumir. Abortar o lote
           * inteiro faria um registro estranho bloquear a fila para sempre.
           */
          logger.warn(
            `[deteccao] item ${indiceNoLote + 1} do lote ${loteSeq + 1} nao pode ser avaliado (chave omitida): ` +
              `${erro instanceof Error ? erro.message : String(erro)}`
          );
          contagensDoLote = { ...contagensDoLote, comErro: contagensDoLote.comErro + 1 };
        }
      }

      await confirmarLote(provider, {
        execucaoId: runId,
        loteSeq: loteSeq + 1,
        contagens: contagensDoLote,
        primeiraChave,
        ultimaChave: lote.proximaChave,
        duracaoMs: Date.now() - inicio,
        truncado
      });

      loteSeq += 1;
      acumulado = somarContagens(acumulado, contagensDoLote);
      ultimaChave = lote.proximaChave;

      if (truncado) break;
      if (lote.linhas.length < opcoes.tamanhoLote) break;

      // Teto de lotes alcançado com a fonte ainda tendo o que entregar.
      if (i === opcoes.maximoLotes - 1) truncado = true;
    }
  } catch (erro) {
    erroFatal = erro instanceof Error ? erro.message : String(erro);
    logger.error(`[deteccao] execucao ${runId} interrompida: ${erroFatal}`);
  }

  // ------------------------------------------------------------- desfecho
  const atual = await obterExecucao(provider, runId);
  const lotes = await listarLotesConfirmados(provider, runId);

  const desfecho = decidirDesfecho({
    // As contagens vêm do BANCO, não do acumulador em memória: numa retomada o
    // acumulador só conhece esta passada, e a cobertura é da execução inteira.
    contagens: atual?.contagens ?? acumulado,
    totalDeclarado: atual?.totalDeclarado ?? null,
    truncado: atual?.truncado ?? truncado,
    cancelamentoSolicitado: cancelado,
    erroFatal,
    lotesConfirmados: lotes
  });

  await encerrarExecucao(provider, runId, desfecho.estado, desfecho.motivo);

  return {
    ok: true,
    execucaoId: runId,
    desfecho,
    contagens: atual?.contagens ?? acumulado,
    lotes: lotes.length,
    dryRun: opcoes.dryRun,
    preflight
  };
}

/** Identificador de snapshot para uma execução de laboratório. */
export function gerarSnapshotId(prefixo: string): string {
  return `${prefixo}-${new Date().toISOString().slice(0, 19).replace(/[:T-]/g, "")}-${randomUUID().slice(0, 8)}`;
}
