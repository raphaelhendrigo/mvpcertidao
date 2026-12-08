/**
 * ROTAS da emissão por CNPJ (ADR-025) — só no piloto, só autenticado.
 *
 *   - CNPJ sempre no CORPO (nunca na URL); `zod .strict()` em todo corpo;
 *   - conta com senha provisória não passa (guarda global + checagem aqui);
 *   - capacidade específica por ato (solicitar / conferir / decidir saneamento);
 *   - autoria vem do principal da sessão, nunca do corpo;
 *   - rate limit por usuário (chave do limitador global = id do usuário);
 *   - auditoria com CNPJ só em hash e máscara; razão social nunca vai a log.
 *
 * A rota pública anônima NÃO ganha emissão: no piloto ela continua recusada
 * por `decidirRotaNoPiloto`. A única rota anônima daqui é a VERIFICAÇÃO, que
 * só diz a natureza do documento (minuta, não certidão) e o número.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import ExcelJS from "exceljs";
import { z } from "zod";
import { maskCnpj, normalizeCnpj } from "../domain/cnpj";
import { capacidadesDe, type CapacidadeCuradoria } from "../domain/curadoria/capacidades";
import { carregarSujeito } from "../domain/curadoria/curadoriaService";
import { obterProviderCuradoria } from "../domain/curadoria/curadoriaProvider";
import { obterContextoEmissao, type DisponibilidadeEmissao } from "../domain/emissao/contexto";
import { formatarCnpj } from "../domain/emissao/minuta";
import { EMISSAO_RULE_VERSION } from "../domain/emissao/pipeline";
import { MOTIVOS_RECUSA, type Pedido } from "../domain/emissao/repositorio";
import { estadoDoFrescor, executarRotinaFrescor } from "../domain/emissao/rotinaFrescor";
import { env } from "../config/env";
import {
  conferir,
  conferirLote,
  consultar,
  criarLote,
  decidirCaso,
  emitirSemConferencia,
  enviarAnexo,
  lerAnexo,
  pdfDaMinuta,
  processarLote,
  reavaliar,
  relatorioLoteCsv,
  retomarLotes,
  verificar,
  vigentesDoCaso,
  zipDoLote,
  type ContextoEmissao
} from "../domain/emissao/servico";
import { LIMITE_PUBLICO } from "../security/webSecurity";
import { AppError } from "../utils/errors";
import { logger } from "../utils/logger";

type Sujeito = { usuarioId: number | null; capacidades: readonly CapacidadeCuradoria[] };
type Dependencias = {
  contexto: () => Promise<DisponibilidadeEmissao>;
  sujeito: (request: FastifyRequest) => Promise<Sujeito>;
};

async function sujeitoDaSessao(request: FastifyRequest): Promise<Sujeito> {
  const d = await obterProviderCuradoria();
  if (!d.disponivel) throw new AppError(d.mensagem, 503, d.codigo, true);
  const u = request.user!;
  const s = await carregarSujeito(d.provider, { usuarioId: u.id, username: u.username, papelLegado: u.role, podeVerCnpjIntegral: u.canViewFullCnpj });
  return { usuarioId: s.usuarioId, capacidades: capacidadesDe(s) };
}

let deps: Dependencias = { contexto: obterContextoEmissao, sujeito: sujeitoDaSessao };

/** Somente testes: substitui contexto e sujeito por dublês. */
export function __definirDependenciasEmissao(d: Partial<Dependencias> | null): void {
  deps = d ? { ...deps, ...d } : { contexto: obterContextoEmissao, sujeito: sujeitoDaSessao };
}

const uuid = z.string().uuid();
const chave = z.string().regex(/^[A-Za-z0-9:-]{8,80}$/);
const justificativa = z.string().trim().min(10).max(1000);
const idParams = z.object({ id: uuid }).strict();
const LIMITE_CONSULTA = { max: 60, timeWindow: "15 minutes" };
const LIMITE_LOTE = { max: 10, timeWindow: "60 minutes" };

const consultaSchema = z.object({ cnpj: z.string().trim().min(14).max(32) }).strict();
const versaoSchema = z.object({ versao: z.number().int().positive() }).strict();
const dataIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const verificacaoSchema = z.object({
  verificadoEm: z.string().datetime({ offset: true }),
  criterios: z.array(z.enum(["RAIZ_CNPJ", "RAZAO_SOCIAL", "NOME_FANTASIA"])).min(1).max(3),
  periodoDe: dataIso,
  periodoAte: dataIso,
  resultado: z.enum(["NENHUM_PROCESSO", "PROCESSOS_ENCONTRADOS"]),
  quantidade: z.number().int().min(0).max(10_000).nullable(),
  anexoId: uuid.nullable().optional()
}).strict();
const conferenciaSchema = z.object({
  versao: z.number().int().positive(),
  decisao: z.enum(["CONFERIDO", "RECUSADO", "PROCESSO_NA_PRODUCAO"]),
  checklist: z.array(z.string().regex(/^[A-Z_]{3,40}$/)).max(20),
  justificativa,
  chaveIdempotencia: chave,
  verificacao: verificacaoSchema.nullable().optional(),
  motivoRecusa: z.enum(MOTIVOS_RECUSA).nullable().optional()
}).strict();
const anexoSchema = z.object({
  tipo: z.enum(["application/pdf", "image/png", "image/jpeg"]),
  // 5 MB em base64 cabem em ~7 MB de texto.
  conteudoBase64: z.string().min(8).max(7_100_000).regex(/^[A-Za-z0-9+/=\s]+$/)
}).strict();
const LIMITE_ANEXO = { max: 30, timeWindow: "60 minutes" };
const ROTINA_FRESCOR_MS = 10 * 60_000;
const loteSchema = z.object({ texto: z.string().min(14).max(60_000), chaveIdempotencia: chave }).strict();
const conferenciaLoteSchema = z.object({
  pedidoIds: z.array(uuid).min(1).max(500),
  checklist: z.array(z.string().regex(/^[A-Z_]{3,40}$/)).max(20),
  justificativa,
  confirmacao: z.string().max(20),
  chaveIdempotencia: chave
}).strict();
const decisaoCasoSchema = z.object({
  codPessoa: z.number().int().positive(),
  acao: z.enum(["VINCULAR", "NAO_E_A_MESMA", "DESFAZER", "REFAZER"]),
  justificativa,
  versao: z.number().int().positive(),
  chaveIdempotencia: chave
}).strict();
const listaQuery = z.object({ estado: z.string().regex(/^[A-Z_]{0,40}$/).optional(), lote: uuid.optional(), offset: z.coerce.number().int().min(0).max(100_000).default(0) }).strict();
const verificarSchema = z.object({ token: z.string().min(20).max(2000).optional(), codigo: z.string().max(20).optional() }).strict();

/** Visão do pedido para a tela autenticada (avaliação completa, sem hash interno). */
function visao(p: Pedido) {
  const { cnpjHash: _h, ...resto } = p;
  return { ...resto, cnpjFormatado: formatarCnpj(p.cnpj) };
}

export async function emissaoRoutes(app: FastifyInstance): Promise<void> {
  async function preparar(request: FastifyRequest, capacidade: CapacidadeCuradoria, acao: string): Promise<{ ctx: ContextoEmissao; ator: number }> {
    request.auditContext = { action: `emissao_${acao}`, ruleVersion: EMISSAO_RULE_VERSION };
    const d = await deps.contexto();
    if (!d.disponivel) throw new AppError(d.mensagem, d.status, d.codigo, d.status >= 500);
    if (!request.user) throw new AppError("Login requerido.", 401, "AUTH_REQUIRED");
    if (!request.user.ativo) throw new AppError("Conta desativada.", 403, "CONTA_INATIVA");
    if (request.user.deveTrocarSenha) throw new AppError("Troque a senha provisoria antes de usar a emissao.", 403, "TROCA_SENHA_PENDENTE");
    const s = await deps.sujeito(request);
    if (s.usuarioId === null || !s.capacidades.includes(capacidade)) {
      throw new AppError(`Acao exige a capacidade ${capacidade} e principal ativo.`, 403, "CAPACIDADE_AUSENTE");
    }
    return { ctx: d.ctx, ator: s.usuarioId };
  }
  const auditarCnpj = (request: FastifyRequest, ctx: ContextoEmissao, cnpj: string, classe?: string) => {
    request.auditContext = { ...(request.auditContext ?? {}), cnpjHash: ctx.pseudonimizar(cnpj), cnpjMasked: maskCnpj(cnpj), classReturned: classe };
  };
  const obterPedido = async (ctx: ContextoEmissao, id: string) => {
    const p = await ctx.repo.obterPedido(id);
    if (!p) throw new AppError("Pedido inexistente.", 404, "PEDIDO_INEXISTENTE");
    return p;
  };

  // Retoma lotes interrompidos por queda/reinício (sem bloquear a partida). Depois,
  // a rotina de frescor: registra a idade do recorte e da réplica, reavalia pedidos
  // de recorte trocado e grava o estado lido pelo status.mjs (a cada 10 minutos).
  let timerFrescor: NodeJS.Timeout | null = null;
  app.addHook("onReady", async () => {
    void deps.contexto().then(async (d) => {
      if (!d.disponivel) return;
      const r = await retomarLotes(d.ctx);
      if (r.lotes) logger.info(`[emissao] lotes retomados: ${r.lotes} (itens devolvidos a fila: ${r.devolvidos}).`);
      const rodar = async () => {
        try {
          const e = await executarRotinaFrescor(d.ctx, env.EMISSAO_ESTADO_ARQUIVO.trim(), (m) => logger.info(m));
          return e;
        } catch (erro) {
          logger.warn(`[emissao] rotina de frescor falhou: ${(erro as Error).message}`);
          return null;
        }
      };
      const e = await rodar();
      if (e) {
        const rep = e.replica ? `; réplica medida em ${e.replica.medidoEm.slice(0, 10)}: ${e.replica.texto} [${e.replica.nivel}], recomendação ${e.replica.recomendacao}` : "; réplica ainda não medida";
        logger.warn(`[emissao] frescor do recorte ${e.recorte.id ?? "-"}: ${e.recorte.texto} [${e.recorte.nivel}]${rep}. A partida não é recusada por isso.`);
      }
      timerFrescor = setInterval(() => void rodar(), ROTINA_FRESCOR_MS);
      timerFrescor.unref();
    }).catch((e) => logger.warn(`[emissao] retomada de lotes falhou: ${(e as Error).message}`));
  });
  app.addHook("onClose", async () => {
    if (timerFrescor) clearInterval(timerFrescor);
  });

  app.get("/api/piloto/emissao/situacao", async (request) => {
    const { ctx, ator } = await preparar(request, "certidao.emissao.solicitar", "situacao");
    const s = await deps.sujeito(request);
    const frescor = await estadoDoFrescor(ctx, new Date());
    return {
      frescor: { recorte: frescor.recorte, replica: frescor.replica },
      anexosHabilitados: Boolean(ctx.anexos),
      fonteEtcm: await ctx.leitor.fonteAtiva(),
      rfb: { local: ctx.fontes.local.fonte, espelho: ctx.fontes.espelho?.fonte ?? null },
      politica: ctx.config.politica,
      validadeOficial: ctx.config.validadeOficial,
      semCadastroAutomatica: ctx.config.semCadastroAutomatica,
      segregacao: ctx.config.segregacao,
      conferentesAtivos: await ctx.repo.conferentesAtivos(),
      voce: ator,
      capacidades: s.capacidades.filter((c) => c.startsWith("certidao."))
    };
  });

  app.post("/api/piloto/emissao/consultar", { config: { rateLimit: LIMITE_CONSULTA } }, async (request) => {
    const { ctx, ator } = await preparar(request, "certidao.emissao.solicitar", "consulta");
    const { cnpj } = consultaSchema.parse(request.body);
    const normal = normalizeCnpj(cnpj);
    auditarCnpj(request, ctx, normal);
    const p = await consultar(ctx, normal, ator);
    auditarCnpj(request, ctx, normal, p.classe);
    return { pedido: visao(p) };
  });

  app.get("/api/piloto/emissao/pedidos", async (request) => {
    const { ctx } = await preparar(request, "certidao.emissao.solicitar", "lista");
    const q = listaQuery.parse(request.query);
    const r = await ctx.repo.listarPedidos({ estado: q.estado || undefined, loteId: q.lote, limite: 50, offset: q.offset });
    return { total: r.total, pedidos: r.pedidos.map(({ cnpjHash: _h, ...p }) => ({ ...p, cnpjFormatado: formatarCnpj(p.cnpj) })) };
  });

  app.get("/api/piloto/emissao/pedidos/:id", async (request) => {
    const { ctx } = await preparar(request, "certidao.emissao.solicitar", "ficha");
    const { id } = idParams.parse(request.params);
    const p = await obterPedido(ctx, id);
    auditarCnpj(request, ctx, p.cnpj, p.classe);
    const m = await ctx.repo.minutaDoPedido(p.id);
    const dm = m?.dados as { codigoVerificacao?: string } | undefined;
    return {
      pedido: visao(p),
      minuta: m ? { numero: m.numero, natureza: m.natureza, emitidaEm: m.emitidaEm, validaAte: m.validaAte, emitidaPor: m.emitidaPor, codigoVerificacao: dm?.codigoVerificacao ?? null } : null
    };
  });

  app.post("/api/piloto/emissao/pedidos/:id/reavaliar", { config: { rateLimit: LIMITE_CONSULTA } }, async (request) => {
    const { ctx, ator } = await preparar(request, "certidao.emissao.solicitar", "reavaliacao");
    const { id } = idParams.parse(request.params);
    versaoSchema.parse(request.body);
    const p = await reavaliar(ctx, id, ator, "MANUAL");
    auditarCnpj(request, ctx, p.cnpj, p.classe);
    return { pedido: visao(p) };
  });

  app.post("/api/piloto/emissao/pedidos/:id/conferir", async (request) => {
    const { ctx, ator } = await preparar(request, "certidao.emissao.conferir", "conferencia");
    const { id } = idParams.parse(request.params);
    const b = conferenciaSchema.parse(request.body);
    const r = await conferir(ctx, id, {
      versao: b.versao, decisao: b.decisao, checklist: b.checklist, justificativa: b.justificativa, chave: b.chaveIdempotencia,
      verificacao: b.verificacao ?? null, motivoRecusa: b.motivoRecusa ?? null, conferenteNome: request.user?.username ?? null
    }, ator);
    auditarCnpj(request, ctx, r.pedido.cnpj, r.pedido.classe);
    return { pedido: visao(r.pedido), minuta: r.minuta ? { numero: r.minuta.numero, natureza: r.minuta.natureza } : null, repetida: r.repetida };
  });

  app.post("/api/piloto/emissao/pedidos/:id/emitir", async (request) => {
    const { ctx, ator } = await preparar(request, "certidao.emissao.conferir", "emissao_sem_conferencia");
    const { id } = idParams.parse(request.params);
    const { versao } = versaoSchema.parse(request.body);
    const r = await emitirSemConferencia(ctx, id, versao, ator);
    auditarCnpj(request, ctx, r.pedido.cnpj, r.pedido.classe);
    return { pedido: visao(r.pedido), minuta: { numero: r.minuta.numero, natureza: r.minuta.natureza } };
  });

  // Comprovante da verificação do trecho descoberto: só quem confere envia e lê.
  app.post("/api/piloto/emissao/pedidos/:id/anexos", { config: { rateLimit: LIMITE_ANEXO }, bodyLimit: 7_500_000 }, async (request) => {
    const { ctx, ator } = await preparar(request, "certidao.emissao.conferir", "anexo_envio");
    const { id } = idParams.parse(request.params);
    const b = anexoSchema.parse(request.body);
    const a = await enviarAnexo(ctx, id, Buffer.from(b.conteudoBase64.replace(/\s+/g, ""), "base64"), b.tipo, ator);
    return { anexo: { id: a.id, tipo: a.tipo, bytes: a.bytes, sha256: a.sha256, criadoEm: a.criadoEm } };
  });

  app.get("/api/piloto/emissao/anexos/:id", async (request, reply) => {
    const { ctx } = await preparar(request, "certidao.emissao.conferir", "anexo_leitura");
    const { id } = idParams.parse(request.params);
    const { anexo, conteudo } = await lerAnexo(ctx, id);
    reply.header("Content-Type", anexo.tipo).header("Content-Disposition", `attachment; filename="comprovante-${anexo.id.slice(0, 8)}"`).header("X-Content-SHA256", anexo.sha256);
    return reply.send(conteudo);
  });

  app.get("/api/piloto/emissao/pedidos/:id/minuta.pdf", async (request, reply) => {
    const { ctx } = await preparar(request, "certidao.emissao.solicitar", "minuta_pdf");
    const { id } = idParams.parse(request.params);
    const m = await ctx.repo.minutaDoPedido(id);
    if (!m) throw new AppError("Pedido sem minuta emitida.", 404, "SEM_MINUTA");
    reply.header("Content-Type", "application/pdf").header("Content-Disposition", `attachment; filename="${m.numero}.pdf"`);
    return reply.send(pdfDaMinuta(m));
  });

  app.post("/api/piloto/emissao/lotes", { config: { rateLimit: LIMITE_LOTE }, bodyLimit: 200_000 }, async (request) => {
    const { ctx, ator } = await preparar(request, "certidao.emissao.solicitar", "lote_criar");
    const b = loteSchema.parse(request.body);
    const r = await criarLote(ctx, b.texto, ator, b.chaveIdempotencia);
    void processarLote(ctx, r.lote.id).catch((e) => logger.warn(`[emissao] lote ${r.lote.id.slice(0, 8)} interrompido: ${(e as Error).message}`));
    return { lote: r.lote, repetido: r.repetido };
  });

  app.get("/api/piloto/emissao/lotes", async (request) => {
    const { ctx } = await preparar(request, "certidao.emissao.solicitar", "lotes");
    return { lotes: await ctx.repo.listarLotes(50) };
  });

  app.get("/api/piloto/emissao/lotes/:id", async (request) => {
    const { ctx } = await preparar(request, "certidao.emissao.solicitar", "lote");
    const { id } = idParams.parse(request.params);
    const lote = await ctx.repo.obterLote(id);
    if (!lote) throw new AppError("Lote inexistente.", 404, "LOTE_INEXISTENTE");
    const itens = await ctx.repo.itensDoLote(id);
    const { pedidos } = await ctx.repo.listarPedidos({ loteId: id, limite: 500, offset: 0 });
    const porDesfecho = pedidos.reduce<Record<string, number>>((a, p) => ({ ...a, [p.desfecho]: (a[p.desfecho] ?? 0) + 1 }), {});
    return {
      lote,
      itens: itens.map((i) => ({ seq: i.seq, estado: i.estado, pedidoId: i.pedidoId, erro: i.erro, cnpjFormatado: formatarCnpj(i.cnpj) })),
      pedidos: pedidos.map(({ cnpjHash: _h, ...p }) => ({ ...p, cnpjFormatado: formatarCnpj(p.cnpj) })),
      porDesfecho
    };
  });

  app.post("/api/piloto/emissao/lotes/:id/conferir", async (request) => {
    const { ctx, ator } = await preparar(request, "certidao.emissao.conferir", "lote_conferencia");
    const { id } = idParams.parse(request.params);
    const b = conferenciaLoteSchema.parse(request.body);
    return conferirLote(ctx, id, { pedidoIds: b.pedidoIds, checklist: b.checklist, justificativa: b.justificativa, confirmacao: b.confirmacao, chave: b.chaveIdempotencia }, ator);
  });

  app.get("/api/piloto/emissao/lotes/:id/minutas.zip", async (request, reply) => {
    const { ctx } = await preparar(request, "certidao.emissao.solicitar", "lote_zip");
    const { id } = idParams.parse(request.params);
    const zip = await zipDoLote(ctx, id);
    reply.header("Content-Type", "application/zip").header("Content-Disposition", `attachment; filename="minutas-lote-${id.slice(0, 8)}.zip"`);
    return reply.send(zip);
  });

  app.get("/api/piloto/emissao/lotes/:id/relatorio.csv", async (request, reply) => {
    const { ctx } = await preparar(request, "certidao.emissao.solicitar", "lote_relatorio");
    const { id } = idParams.parse(request.params);
    reply.header("Content-Type", "text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="relatorio-lote-${id.slice(0, 8)}.csv"`);
    return reply.send(`﻿${await relatorioLoteCsv(ctx, id)}`);
  });

  app.get("/api/piloto/emissao/lotes/:id/relatorio.xlsx", async (request, reply) => {
    const { ctx } = await preparar(request, "certidao.emissao.solicitar", "lote_relatorio");
    const { id } = idParams.parse(request.params);
    const csv = await relatorioLoteCsv(ctx, id);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Lote");
    for (const linha of csv.split("\r\n")) ws.addRow(linha.split(";"));
    reply.header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").header("Content-Disposition", `attachment; filename="relatorio-lote-${id.slice(0, 8)}.xlsx"`);
    return reply.send(Buffer.from(await wb.xlsx.writeBuffer()));
  });

  app.get("/api/piloto/emissao/casos", async (request) => {
    const { ctx } = await preparar(request, "certidao.emissao.solicitar", "casos");
    const q = listaQuery.parse(request.query);
    const r = await ctx.repo.listarCasos({ estado: q.estado || undefined, limite: 50, offset: q.offset });
    return { total: r.total, casos: r.casos.map((c) => ({ id: c.id, cnpjFormatado: formatarCnpj(c.cnpj), raiz: c.raiz, estado: c.estado, candidatos: c.candidatos.length, versao: c.versao, atualizadoEm: c.atualizadoEm, origem: "PEDIDO_DE_CERTIDAO" })) };
  });

  app.get("/api/piloto/emissao/casos/:id", async (request) => {
    const { ctx } = await preparar(request, "certidao.emissao.solicitar", "caso");
    const { id } = idParams.parse(request.params);
    const c = await ctx.repo.obterCaso(id);
    if (!c) throw new AppError("Caso inexistente.", 404, "CASO_INEXISTENTE");
    const decisoes = await ctx.repo.decisoesDoCaso(c.raiz);
    const vig = vigentesDoCaso(decisoes);
    return {
      caso: { ...c, cnpjFormatado: formatarCnpj(c.cnpj), origem: "PEDIDO_DE_CERTIDAO" },
      candidatos: c.candidatos.map((k) => ({ ...k, cnpjFormatado: k.cnpj && k.cnpj.length === 14 ? formatarCnpj(k.cnpj) : k.cnpj, ...(vig.get(k.codPessoa) ?? { vigente: null, podeDesfazer: false, podeRefazer: false }) })),
      historico: decisoes.map((d) => ({ seq: d.seq, codPessoa: d.codPessoa, acao: d.acao, ator: d.ator, justificativa: d.justificativa, criadoEm: d.criadoEm })),
      pedidosEmSaneamento: await ctx.repo.pedidosPorRaizEstado(c.raiz, "EM_SANEAMENTO")
    };
  });

  app.post("/api/piloto/emissao/casos/:id/decidir", async (request) => {
    const { ctx, ator } = await preparar(request, "certidao.saneamento.decidir", "saneamento_decisao");
    const { id } = idParams.parse(request.params);
    const b = decisaoCasoSchema.parse(request.body);
    const r = await decidirCaso(ctx, id, { codPessoa: b.codPessoa, acao: b.acao, justificativa: b.justificativa, versao: b.versao, chave: b.chaveIdempotencia }, ator);
    auditarCnpj(request, ctx, r.caso.cnpj);
    return { caso: { id: r.caso.id, estado: r.caso.estado, versao: r.caso.versao }, repetida: r.repetida, reavaliados: r.reavaliados };
  });

  app.get("/api/piloto/emissao/metricas", async (request) => {
    const { ctx } = await preparar(request, "certidao.emissao.solicitar", "metricas");
    return { metricas: await ctx.repo.metricas(), versaoRegra: EMISSAO_RULE_VERSION };
  });

  // Painel "Indicadores da emissão": só contagens, tempos e datas; nenhum CNPJ ou nome.
  app.get("/api/piloto/emissao/indicadores", async (request) => {
    const { ctx } = await preparar(request, "certidao.emissao.solicitar", "indicadores");
    const agora = new Date();
    const frescor = await estadoDoFrescor(ctx, agora);
    return {
      geradoEm: agora.toISOString(),
      versaoRegra: EMISSAO_RULE_VERSION,
      indicadores: await ctx.repo.indicadores(agora),
      frescor: { recorte: frescor.recorte, replica: frescor.replica },
      rfb: { mesReferencia: ctx.fontes.local.referencia ? await ctx.fontes.local.referencia() : null, espelhoHabilitado: Boolean(ctx.fontes.espelho) }
    };
  });

  // Verificação ANÔNIMA: só natureza, número e validade; nenhum dado da requerente.
  const verificarHandler = async (request: FastifyRequest) => {
    request.auditContext = { action: "emissao_verificacao" };
    const d = await deps.contexto();
    if (!d.disponivel) throw new AppError(d.mensagem, d.status, d.codigo);
    const entrada = request.method === "GET" ? verificarSchema.parse(request.query) : verificarSchema.parse(request.body);
    if (!entrada.token && !entrada.codigo) throw new AppError("Informe o token ou o codigo de verificacao.", 400, "VERIFICACAO_SEM_ENTRADA");
    const v = await verificar(d.ctx, entrada);
    return { autentica: v.autentica, expirada: v.expirada, natureza: v.natureza, numero: v.numero, validaAte: v.dados?.validaAte ?? null, mensagem: v.mensagem };
  };
  app.get("/api/piloto/emissao/verificar", { config: { rateLimit: LIMITE_PUBLICO } }, verificarHandler);
  app.post("/api/piloto/emissao/verificar", { config: { rateLimit: LIMITE_PUBLICO } }, verificarHandler);
}
