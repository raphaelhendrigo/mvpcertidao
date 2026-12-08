/**
 * ROTINA do servidor para o frescor do eTCM (sem tarefa agendada nem serviço
 * Windows: roda dentro do processo do piloto, ao iniciar e a cada 10 minutos).
 *
 *   1. registra no log a idade do recorte e a última medição da réplica (não
 *      recusa a partida por isso);
 *   2. reavalia os pedidos não emitidos que ainda carregam um recorte antigo
 *      (troca de recorte feita pelo CLI enquanto o piloto estava no ar);
 *   3. grava o arquivo de estado lido pelo `status.mjs` (só datas e contagens).
 */
import fs from "node:fs";
import path from "node:path";
import { avaliarFrescor, type Frescor } from "./frescor";
import { reavaliarAposTrocaDeRecorte, type ContextoEmissao } from "./servico";

export type EstadoFrescor = {
  geradoEm: string;
  recorte: Frescor & { id: string | null };
  replica: (Frescor & { medidoEm: string; recomendacao: string }) | null;
  reavaliacao: { reavaliados: number; mudaram: number; falhas: number };
};

export async function estadoDoFrescor(ctx: ContextoEmissao, agora: Date): Promise<Omit<EstadoFrescor, "reavaliacao">> {
  const fonte = await ctx.leitor.fonteAtiva();
  const medicao = await ctx.repo.ultimaMedicaoFrescor();
  return {
    geradoEm: agora.toISOString(),
    recorte: { ...avaliarFrescor(fonte.disponivel ? fonte.dataCorte : null, agora), id: fonte.id },
    replica: medicao ? { ...avaliarFrescor(medicao.dataCorteReplica, agora), medidoEm: medicao.medidoEm, recomendacao: medicao.recomendacao } : null
  };
}

export async function executarRotinaFrescor(ctx: ContextoEmissao, arquivoEstado: string, log: (m: string) => void, agora = new Date()): Promise<EstadoFrescor> {
  const r = await reavaliarAposTrocaDeRecorte(ctx);
  if (r.reavaliados || r.falhas) log(`[emissao] troca de recorte: ${r.reavaliados} pedido(s) reavaliado(s), ${r.mudaram.length} mudaram de desfecho, ${r.falhas} falha(s).`);
  const estado: EstadoFrescor = { ...(await estadoDoFrescor(ctx, agora)), reavaliacao: { reavaliados: r.reavaliados, mudaram: r.mudaram.length, falhas: r.falhas } };
  if (arquivoEstado) {
    fs.mkdirSync(path.dirname(arquivoEstado), { recursive: true });
    const tmp = `${arquivoEstado}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(estado, null, 2));
    fs.renameSync(tmp, arquivoEstado);
  }
  return estado;
}
