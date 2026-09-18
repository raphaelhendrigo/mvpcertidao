/**
 * JOB DE DETECÇÃO — acionamento por linha de comando.
 *
 *   npm run curadoria:detectar -- --escopo operacao:cnpj-varios --dry-run
 *   npm run curadoria:detectar -- --escopo operacao:cnpj-varios --confirmar
 *   npm run curadoria:detectar -- --status
 *   npm run curadoria:detectar -- --cancelar <execucaoId> --motivo "..."
 *
 * POR QUE CLI, E NÃO UM BOTÃO NA TELA
 *
 * A leitura da réplica pode durar minutos e consome recurso da fonte
 * institucional. Disparar isso de dentro do Fastify, que é de processo único,
 * faria a aplicação inteira parar de responder durante a execução. O acionamento
 * é por comando; a OBSERVAÇÃO é pela tela e pela API (`/api/curadoria/deteccao`),
 * que é onde o operador precisa acompanhar.
 *
 * `--confirmar` É OBRIGATÓRIO PARA GRAVAR. Sem ele o job roda em *dry run*: lê,
 * tria, conta e não cria caso nenhum. É o modo que o DBA/NTI pode autorizar
 * primeiro, porque prova que a leitura funciona sem alimentar fila nenhuma.
 *
 * NENHUM CAMINHO DESTE SCRIPT ESCREVE NA FONTE. O leitor só expõe leitura, e o
 * preflight recusa identidade privilegiada antes do primeiro lote.
 */

import { env } from "../src/server/config/env";
import { createSqlServerProvider } from "../src/server/db/appDb/sqlServerProvider";
import { closeSqlPool } from "../src/server/db/sqlServer";
import {
  executarDeteccao,
  gerarSnapshotId,
  OPCOES_PADRAO,
  VERSAO_REGRAS_DETECCAO
} from "../src/server/domain/curadoria/jobDeteccao";
import {
  listarExecucoes,
  obterCheckpoint,
  solicitarCancelamento
} from "../src/server/domain/curadoria/execucaoDeteccaoRepository";
import { LeitorCnpjEmVariosCadastros } from "../src/server/domain/fonte/leitorFonte";
import { resolverModoConfigurado } from "../src/server/domain/fonte/fonteAtual";
import type { FilaCuradoria } from "../src/server/domain/curadoria/politicaDuplaRevisao";

function argumento(nome: string, padrao = ""): string {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")
    ? process.argv[i + 1]
    : padrao;
}

function temFlag(nome: string): boolean {
  return process.argv.includes(`--${nome}`);
}

function inteiro(nome: string, padrao: number): number {
  const bruto = argumento(nome);
  if (bruto === "") return padrao;
  const n = Number.parseInt(bruto, 10);
  return Number.isFinite(n) && n > 0 ? n : padrao;
}

async function mostrarStatus(): Promise<void> {
  const provider = await createSqlServerProvider();
  try {
    const execucoes = await listarExecucoes(provider, 15);
    if (execucoes.length === 0) {
      console.log("[deteccao] nenhuma execucao registrada.");
      return;
    }
    for (const e of execucoes) {
      const checkpoint = await obterCheckpoint(provider, e.id);
      const cobertura =
        e.totalDeclarado === null
          ? "cobertura DESCONHECIDA (a fonte nao declarou o total)"
          : `${e.contagens.lidos}/${e.totalDeclarado}`;
      console.log(
        `${e.estado.padEnd(12)} | ${e.id} | escopo=${e.escopo} | fila=${e.fila} | modo=${e.modoFonte}\n` +
          `             | ${cobertura} | detectados=${e.contagens.detectados} ` +
          `duplicados=${e.contagens.duplicados} rejeitados=${e.contagens.rejeitados} ` +
          `erro=${e.contagens.comErro}${e.truncado ? " | TRUNCADO" : ""}\n` +
          `             | checkpoint: lote ${checkpoint?.loteSeq ?? 0}, chave ${checkpoint?.ultimaChave ?? "(inicio)"}\n` +
          `             | snapshot=${e.snapshotId ?? "(nenhum)"} | ${e.motivoEncerramento ?? ""}`
      );
    }
  } finally {
    await provider.close();
  }
}

async function cancelar(execucaoId: string, motivo: string): Promise<void> {
  const provider = await createSqlServerProvider();
  try {
    const ok = await solicitarCancelamento(provider, execucaoId, motivo);
    console.log(
      ok
        ? `[deteccao] cancelamento pedido para ${execucaoId}. O job para no limite do lote seguinte, ` +
            "com checkpoint gravado."
        : `[deteccao] ${execucaoId} nao esta ativa: nao ha o que cancelar.`
    );
  } finally {
    await provider.close();
  }
}

async function main(): Promise<void> {
  if (temFlag("status")) return mostrarStatus();

  const paraCancelar = argumento("cancelar");
  if (paraCancelar !== "") {
    const motivo = argumento("motivo", "Cancelado pelo operador, sem motivo declarado.");
    return cancelar(paraCancelar, motivo);
  }

  const escopo = argumento("escopo");
  if (escopo === "") {
    console.error(
      "[deteccao] uso: --escopo <nome> [--fila OPERACAO|INVESTIGACAO_REGRA] [--confirmar]\n" +
        "            [--lote N] [--max-lotes N] [--teto N] [--snapshot <id>] [--nova]\n" +
        "            --status | --cancelar <id> --motivo <texto>"
    );
    process.exitCode = 2;
    return;
  }

  const resolucao = resolverModoConfigurado();
  if (!resolucao.permitido) {
    console.error(`[deteccao] ${resolucao.mensagem}`);
    process.exitCode = 1;
    return;
  }

  const fila = (argumento("fila", "OPERACAO") as FilaCuradoria) ?? "OPERACAO";
  const confirmar = temFlag("confirmar");
  const snapshotId = argumento("snapshot", "") || gerarSnapshotId(resolucao.modo);

  console.log(
    `[deteccao] escopo=${escopo} fila=${fila} modo=${resolucao.modo} snapshot=${snapshotId}\n` +
      `[deteccao] regras=${VERSAO_REGRAS_DETECCAO} ` +
      `${confirmar ? "MODO GRAVACAO" : "DRY RUN (nada sera gravado)"}`
  );
  for (const aviso of resolucao.avisos) console.log(`[deteccao] aviso: ${aviso}`);

  const provider = await createSqlServerProvider();
  try {
    const r = await executarDeteccao(provider, {
      ...OPCOES_PADRAO,
      escopo,
      fila,
      modoEsperado: resolucao.modo,
      snapshotId,
      leitor: new LeitorCnpjEmVariosCadastros(),
      executor: `${process.env.USERNAME ?? process.env.USER ?? "cli"}@${env.APP_ENV}`,
      tamanhoLote: inteiro("lote", OPCOES_PADRAO.tamanhoLote),
      maximoLotes: inteiro("max-lotes", OPCOES_PADRAO.maximoLotes),
      tetoCasos: inteiro("teto", OPCOES_PADRAO.tetoCasos),
      leaseMinutos: inteiro("lease", OPCOES_PADRAO.leaseMinutos),
      retomar: !temFlag("nova"),
      dryRun: !confirmar,
      exigirAtualidade: temFlag("exigir-atualidade")
    });

    if (!r.ok) {
      console.error(`[deteccao] RECUSADO (${r.codigo}): ${r.mensagem}`);
      process.exitCode = 1;
      return;
    }

    console.log(
      `\n[deteccao] execucao ${r.execucaoId} — ${r.desfecho.estado}\n` +
        `[deteccao] ${r.desfecho.motivo}\n` +
        `[deteccao] lidos=${r.contagens.lidos} elegiveis=${r.contagens.elegiveis} ` +
        `detectados=${r.contagens.detectados} duplicados=${r.contagens.duplicados} ` +
        `rejeitados=${r.contagens.rejeitados} erro=${r.contagens.comErro} lotes=${r.lotes}\n` +
        `[deteccao] cobertura: ${r.desfecho.cobertura.explicacao}`
    );
    for (const p of r.desfecho.problemas) console.error(`[deteccao] PROBLEMA ${p.codigo}: ${p.mensagem}`);

    // PARCIAL nao e sucesso silencioso: o exit code precisa refletir que a
    // execucao nao cobriu o que se propos, senao um agendador trataria as duas
    // coisas como iguais.
    if (r.desfecho.estado !== "CONCLUIDO") process.exitCode = 1;
  } finally {
    await provider.close();
    await closeSqlPool();
  }
}

main().catch((erro: unknown) => {
  console.error(`[deteccao] ERRO: ${erro instanceof Error ? erro.message : String(erro)}`);
  process.exitCode = 1;
});
