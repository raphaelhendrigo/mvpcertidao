/**
 * SERVIÇO da emissão por CNPJ (ADR-025): consulta, conferência, minuta, lote e
 * ponte com o saneamento. Toda regra de autorização que depende do OBJETO
 * (segregação, estado do pedido, checklist) é checada AQUI, no servidor — a
 * tela só mostra.
 */
import { createHash, randomUUID } from "node:crypto";
import { ANEXO_MAX_BYTES, detectarTipoAnexo, EXTENSAO, type ArmazemAnexos } from "./anexos";
import { AppError } from "../../utils/errors";
import { criarZip } from "../../utils/zip";
import { gerarPdfTexto } from "../../utils/pdfTexto";
import { isValidCnpj, maskCnpj, normalizeCnpj } from "../cnpj";
import { pilhaDecisoes } from "../consolidacao/repository";
import { calcularValidaAte, criarTokenEmissao, MENSAGEM_VERIFICACAO_MINUTA, verificarTokenEmissao, type VerificacaoEmissao } from "../services/certidaoAuthenticity";
import { avaliarCnpj, type Avaliacao, type ConfigAvaliacao, type FontesReceita, type LeitorEvidencias } from "./avaliacao";
import { MINUTA_TEXTO_VERSION, montarMinuta, numeroCertidao, numeroMinuta, TITULO_CERTIDAO, type DadosMinuta } from "./minuta";
import { ordenarPorEvidencia } from "./nomes";
import { checklistCompleto, EMISSAO_RULE_VERSION, type CandidatoAmpliada, type DecisaoEmissao } from "./pipeline";
import { MOTIVOS_RECUSA, type Anexo, type Caso, type DecisaoConferencia, type EstadoPedido, type Lote, type Minuta, type MotivoRecusa, type Pedido, type RepositorioEmissao, type TipoAnexo } from "./repositorio";
import { validarVerificacaoTrecho, VERIFICACAO_TRECHO_VERSION, type VerificacaoRegistrada, type VerificacaoTrecho } from "./verificacaoTrecho";

export type ConfigServico = ConfigAvaliacao & {
  segregacao: "SE_HOUVER_DOIS" | "SEMPRE" | "NUNCA";
  validadeOficial: boolean;
  loteMaximo: number;
  loteConcorrencia: number;
};

export type ContextoEmissao = {
  repo: RepositorioEmissao;
  leitor: LeitorEvidencias;
  fontes: FontesReceita;
  config: ConfigServico;
  segredo: string;
  urlBase: string;
  piloto: boolean;
  pseudonimizar: (cnpj: string) => string;
  agora?: () => Date;
  /** Pasta restrita dos comprovantes da verificação; ausente = anexo desligado. */
  anexos?: ArmazemAnexos | null;
};

const agoraDe = (ctx: ContextoEmissao) => (ctx.agora ? ctx.agora() : new Date());
const conflito = (msg: string, codigo: string): never => {
  throw new AppError(msg, 409, codigo);
};

export function estadoInicial(d: DecisaoEmissao): EstadoPedido {
  switch (d.desfecho) {
    case "EMITIR":
    case "ELEGIVEL_COM_CONFERENCIA":
      return d.exigeConferencia ? "AGUARDANDO_CONFERENCIA" : "PRONTO_PARA_EMITIR";
    case "ABSTER_SANEAMENTO":
      return "EM_SANEAMENTO";
    case "RFB_SITUACAO_NAO_ATIVA":
      return "REVISAO_HUMANA";
    default:
      return "ENCERRADO_SEM_EMISSAO";
  }
}

// ---------------------------------------------------------------------------
// Saneamento: caso por RAIZ (matriz e filiais compartilham as decisões).
// ---------------------------------------------------------------------------

function mesclarCandidatos(antigos: CandidatoAmpliada[], novos: CandidatoAmpliada[]): CandidatoAmpliada[] {
  const m = new Map(antigos.map((c) => [c.codPessoa, c]));
  for (const c of novos) m.set(c.codPessoa, c);
  return ordenarPorEvidencia([...m.values()]);
}

async function abrirOuAtualizarCaso(repo: RepositorioEmissao, pedido: Pedido, a: Avaliacao, ator: number | null): Promise<string> {
  const existente = await repo.casoAbertoPorRaiz(pedido.raiz);
  if (existente) {
    const candidatos = mesclarCandidatos(existente.candidatos, a.ampliada.candidatos);
    if (!(await repo.atualizarCaso(existente.id, existente.versao, { candidatos }))) conflito("Caso de saneamento alterado em paralelo; repita.", "CASO_CONCORRENTE");
    await repo.evento({ casoId: existente.id, pedidoId: pedido.id, acao: "CASO_REAPROVEITADO", ator, cnpjHash: pedido.cnpjHash, cnpjMascara: maskCnpj(pedido.cnpj), detalhe: { candidatos: candidatos.length } });
    return existente.id;
  }
  const caso: Caso = {
    id: randomUUID(),
    cnpj: pedido.cnpj,
    raiz: pedido.raiz,
    pedidoOrigem: pedido.id,
    estado: "ABERTO",
    rfb: { registro: a.receita.registro, fonte: a.receita.fonteUsada, status: a.receita.status },
    candidatos: a.ampliada.candidatos,
    versao: 1,
    criadoEm: agoraIso(),
    atualizadoEm: agoraIso()
  };
  await repo.inserirCaso(caso);
  await repo.evento({ casoId: caso.id, pedidoId: pedido.id, acao: "CASO_ABERTO", ator, cnpjHash: pedido.cnpjHash, cnpjMascara: maskCnpj(pedido.cnpj), detalhe: { candidatos: caso.candidatos.length } });
  return caso.id;
}

const agoraIso = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// Consulta e reavaliação
// ---------------------------------------------------------------------------

export type OpcoesConsulta = { origem?: "UNITARIO" | "LOTE"; loteId?: string | null; aoGravar?: (repo: RepositorioEmissao, pedidoId: string) => Promise<void> };

export async function consultar(ctx: ContextoEmissao, cnpjEntrada: string, ator: number, opcoes: OpcoesConsulta = {}): Promise<Pedido> {
  const cnpj = normalizeCnpj(cnpjEntrada);
  if (!isValidCnpj(cnpj)) throw new AppError("CNPJ invalido (digito verificador). Nenhuma consulta externa foi feita.", 400, "CNPJ_INVALIDO");
  const avaliacao = await avaliarCnpj(cnpj, ctx.leitor, ctx.fontes, ctx.config, agoraDe(ctx));
  const d = avaliacao.decisao;
  const pedido: Pedido = {
    id: randomUUID(),
    cnpj,
    raiz: avaliacao.raiz,
    cnpjHash: ctx.pseudonimizar(cnpj),
    origem: opcoes.origem ?? "UNITARIO",
    loteId: opcoes.loteId ?? null,
    solicitante: ator,
    desfecho: d.desfecho,
    classe: d.classe,
    estado: estadoInicial(d),
    exigeConferencia: d.exigeConferencia,
    avaliacao,
    avaliacoes: 1,
    versao: 1,
    criadoEm: agoraIso(),
    atualizadoEm: agoraIso()
  };
  await ctx.repo.transacao(async (repo) => {
    await repo.inserirPedido(pedido);
    await repo.evento({
      pedidoId: pedido.id, loteId: pedido.loteId, acao: "CONSULTA", ator, cnpjHash: pedido.cnpjHash, cnpjMascara: maskCnpj(cnpj), classe: d.classe,
      detalhe: { desfecho: d.desfecho, versoes: d.versoes, rfb: { status: avaliacao.receita.status, natureza: avaliacao.receita.fonteUsada?.natureza ?? null,
        dataReferencia: avaliacao.receita.fonteUsada?.dataReferencia ?? null, hash: avaliacao.receita.hashRegistro }, fonteEtcm: avaliacao.fonteEtcm.id }
    });
    if (d.desfecho === "ABSTER_SANEAMENTO") await abrirOuAtualizarCaso(repo, pedido, avaliacao, ator);
    if (opcoes.aoGravar) await opcoes.aoGravar(repo, pedido.id);
  });
  return pedido;
}

const ESTADOS_REAVALIAVEIS: EstadoPedido[] = [
  "EM_SANEAMENTO", "AGUARDANDO_CONFERENCIA", "PRONTO_PARA_EMITIR", "REVISAO_HUMANA", "ENCERRADO_SEM_EMISSAO", "RECUSADO_NA_CONFERENCIA", "NAO_EMITIR_POR_CONFERENCIA_PRODUCAO"
];

export type MotivoReavaliacao = "MANUAL" | "SANEAMENTO" | "CONFERENCIA" | "RECORTE";

/**
 * Estado depois de uma reavaliação. Decisões HUMANAS de conferência não são
 * desfeitas por máquina: o processo achado na produção só sai de cena quando o
 * recorte novo passa a mostrá-lo (vira "consta"); uma recusa só reabre por ato
 * manual, nunca pela troca do recorte.
 */
export function estadoAposReavaliacao(atual: EstadoPedido, d: DecisaoEmissao, motivo: MotivoReavaliacao): EstadoPedido {
  if (atual === "NAO_EMITIR_POR_CONFERENCIA_PRODUCAO") return d.desfecho === "NAO_EMITIR" ? "ENCERRADO_SEM_EMISSAO" : atual;
  if (atual === "RECUSADO_NA_CONFERENCIA" && motivo === "RECORTE") return atual;
  return estadoInicial(d);
}

export async function reavaliar(ctx: ContextoEmissao, pedidoId: string, ator: number | null, motivo: MotivoReavaliacao): Promise<Pedido> {
  const atual = await ctx.repo.obterPedido(pedidoId);
  if (!atual) throw new AppError("Pedido inexistente.", 404, "PEDIDO_INEXISTENTE");
  if (!ESTADOS_REAVALIAVEIS.includes(atual.estado)) conflito("Pedido ja emitido nao e reavaliado; faca nova consulta.", "PEDIDO_JA_EMITIDO");
  const avaliacao = await avaliarCnpj(atual.cnpj, ctx.leitor, ctx.fontes, ctx.config, agoraDe(ctx));
  const d = avaliacao.decisao;
  const estado = estadoAposReavaliacao(atual.estado, d, motivo);
  await ctx.repo.transacao(async (repo) => {
    const ok = await repo.atualizarPedido(atual.id, atual.versao, { desfecho: d.desfecho, classe: d.classe, estado, exigeConferencia: d.exigeConferencia, avaliacao, reavaliado: true });
    if (!ok) conflito("Pedido alterado em paralelo; recarregue.", "PEDIDO_CONCORRENTE");
    await repo.evento({
      pedidoId: atual.id, acao: "REAVALIACAO", ator, cnpjHash: atual.cnpjHash, cnpjMascara: maskCnpj(atual.cnpj), classe: d.classe,
      detalhe: { motivo, antes: atual.desfecho, depois: d.desfecho, mudou: atual.desfecho !== d.desfecho, estadoAntes: atual.estado, estadoDepois: estado, versoes: d.versoes,
        fonteAnterior: atual.avaliacao.fonteEtcm.id, fonteNova: avaliacao.fonteEtcm.id,
        ...(atual.estado === "NAO_EMITIR_POR_CONFERENCIA_PRODUCAO" ? { producaoConfirmadaPeloRecorte: d.desfecho === "NAO_EMITIR" } : {}) }
    });
    if (d.desfecho === "ABSTER_SANEAMENTO" && estado === "EM_SANEAMENTO") await abrirOuAtualizarCaso(repo, { ...atual, avaliacao }, avaliacao, ator);
  });
  return (await ctx.repo.obterPedido(atual.id))!;
}

// ---------------------------------------------------------------------------
// Conferência e minuta
// ---------------------------------------------------------------------------

export type EntradaConferencia = {
  versao: number;
  decisao: DecisaoConferencia;
  checklist: string[];
  justificativa: string;
  chave: string;
  /** Formulário da verificação do trecho descoberto (obrigatório com trecho descoberto). */
  verificacao?: VerificacaoTrecho | null;
  motivoRecusa?: MotivoRecusa | null;
  /** Nome de quem confere, para a minuta registrar quem verificou. Vem da sessão. */
  conferenteNome?: string | null;
};

/** Código curto para digitação humana (derivado do token; consulta no banco). */
export const codigoDoToken = (token: string) =>
  createHash("sha256").update(token).digest("hex").slice(0, 12).toUpperCase().replace(/(.{4})(?=.)/g, "$1-");

async function emitirMinutaTx(
  repo: RepositorioEmissao,
  ctx: ContextoEmissao,
  p: Pedido,
  ator: number,
  conferenciaId: string | null,
  verificacao: VerificacaoRegistrada | null = null
): Promise<Minuta> {
  const d = p.avaliacao.decisao;
  const registro = p.avaliacao.receita.registro;
  const fonte = p.avaliacao.receita.fonteUsada;
  if (!d.emissivel || !d.modelo || !registro || !fonte || !p.avaliacao.fonteEtcm.dataCorte) conflito("Pedido sem desfecho emissivel.", "PEDIDO_NAO_EMISSIVEL");
  const natureza = ctx.config.validadeOficial ? "CERTIDAO" : "MINUTA";
  const agora = agoraDe(ctx);
  const seq = await repo.proximoNumero(natureza);
  const numero = natureza === "MINUTA" ? numeroMinuta(agora.getUTCFullYear(), seq) : numeroCertidao(agora.getUTCFullYear(), seq);
  const emitidaEm = agora.toISOString();
  const validaAte = calcularValidaAte(emitidaEm);
  const token = criarTokenEmissao({ natureza, numero, pedido: p.id, modalidade: "NAO_HA_PROCESSO_AUTUADO", emitidaEm, validaAte, versaoRegra: EMISSAO_RULE_VERSION }, ctx.segredo);
  const url = new URL("/api/piloto/emissao/verificar", ctx.urlBase);
  url.searchParams.set("token", token);
  const dados: DadosMinuta = {
    modelo: d.modelo!,
    natureza,
    numero,
    cnpj: p.cnpj,
    razaoSocial: registro!.razaoSocial ?? "(razao social nao informada pela Receita)",
    nomeFantasia: registro!.nomeFantasia,
    emitidaEm,
    validaAte,
    rfb: { natureza: fonte!.natureza, dataReferencia: fonte!.dataReferencia, consultadoEm: fonte!.consultadoEm },
    dataCorteEtcm: p.avaliacao.fonteEtcm.dataCorte!,
    trechoDescobertoConferido: Boolean(d.trechoDescoberto) && conferenciaId !== null,
    verificacaoTrecho: verificacao
      ? { verificadoEm: verificacao.verificadoEm, criterios: verificacao.criterios, periodoDe: verificacao.periodoDe, periodoAte: verificacao.periodoAte, conferenteNome: verificacao.conferenteNome }
      : null,
    codigoVerificacao: codigoDoToken(token),
    urlVerificacao: url.toString(),
    piloto: ctx.piloto
  };
  const montada = montarMinuta(dados);
  const minuta: Minuta = {
    id: randomUUID(),
    pedidoId: p.id,
    conferenciaId,
    numero,
    natureza,
    emitidaPor: ator,
    emitidaEm,
    validaAte,
    texto: montada.texto,
    dados: { ...dados, versaoTexto: MINUTA_TEXTO_VERSION, versoes: d.versoes, rfbHash: p.avaliacao.receita.hashRegistro },
    tokenSha256: createHash("sha256").update(token).digest("hex")
  };
  await repo.inserirMinuta(minuta);
  return minuta;
}

/**
 * A avaliação vista por quem confere ainda é a vigente? Decisões de saneamento
 * (inclusive DESFAZER), troca do recorte do eTCM ou mudança na Receita podem
 * mudar o desfecho depois que o pedido foi aberto. Emitir sobre avaliação
 * velha seria emitir sem a evidência atual: o servidor reavalia, grava a nova
 * avaliação e recusa (409) para a pessoa olhar de novo.
 */
async function exigirAvaliacaoVigente(ctx: ContextoEmissao, p: Pedido, ator: number): Promise<void> {
  const atual = await avaliarCnpj(p.cnpj, ctx.leitor, ctx.fontes, ctx.config, agoraDe(ctx));
  const ids = (d: DecisaoEmissao) => d.checklist.map((i) => i.id).sort().join(",");
  const d = p.avaliacao.decisao;
  if (atual.decisao.desfecho !== d.desfecho || atual.decisao.classe !== d.classe || ids(atual.decisao) !== ids(d) || atual.decisao.exigeConferencia !== d.exigeConferencia) {
    await reavaliar(ctx, p.id, ator, "CONFERENCIA");
    throw new AppError("A avaliacao deste CNPJ mudou desde que o pedido foi aberto (saneamento, recorte ou Receita). Recarregue e confira de novo.", 409, "AVALIACAO_MUDOU");
  }
}

async function exigirSegregacao(ctx: ContextoEmissao, p: Pedido, ator: number): Promise<void> {
  if (ctx.config.segregacao === "NUNCA" || p.solicitante !== ator) return;
  if (ctx.config.segregacao === "SEMPRE" || (await ctx.repo.conferentesAtivos()) >= 2) {
    throw new AppError("Quem solicitou a emissao nao confere a propria emissao: outro conferente precisa conferir.", 403, "SEGREGACAO_FUNCOES");
  }
}

export async function conferir(ctx: ContextoEmissao, pedidoId: string, e: EntradaConferencia, ator: number): Promise<{ pedido: Pedido; minuta: Minuta | null; repetida: boolean }> {
  const anterior = await ctx.repo.conferenciaPorChave(e.chave);
  if (anterior) {
    if (anterior.pedidoId !== pedidoId) conflito("Chave de idempotencia ja usada em outro pedido.", "CHAVE_REUTILIZADA");
    return { pedido: (await ctx.repo.obterPedido(pedidoId))!, minuta: await ctx.repo.minutaDoPedido(pedidoId), repetida: true };
  }
  const p = await ctx.repo.obterPedido(pedidoId);
  if (!p) throw new AppError("Pedido inexistente.", 404, "PEDIDO_INEXISTENTE");
  if (p.estado !== "AGUARDANDO_CONFERENCIA") conflito(`Pedido em ${p.estado}: so pedidos aguardando conferencia sao conferidos.`, "ESTADO_INVALIDO");
  if (p.versao !== e.versao) conflito("Pedido alterado desde que foi aberto; recarregue.", "PEDIDO_CONCORRENTE");
  await exigirSegregacao(ctx, p, ator);
  if (e.justificativa.trim().length < 10) throw new AppError("Justificativa com pelo menos 10 caracteres.", 400, "JUSTIFICATIVA_CURTA");
  const motivoRecusa: MotivoRecusa | null = e.decisao === "RECUSADO" ? (e.motivoRecusa ?? "OUTRO") : null;
  if (motivoRecusa && !MOTIVOS_RECUSA.includes(motivoRecusa)) throw new AppError("Motivo de recusa invalido.", 400, "MOTIVO_RECUSA_INVALIDO");
  const verificacao = await exigirVerificacao(ctx, p, e, ator);
  if (e.decisao === "CONFERIDO") {
    const c = checklistCompleto(p.avaliacao.decisao.checklist, e.checklist);
    if (!c.completo) throw new AppError(`Checklist incompleto: ${c.faltando.join(", ")}.`, 400, "CHECKLIST_INCOMPLETO");
    await exigirAvaliacaoVigente(ctx, p, ator);
  }
  let minuta: Minuta | null = null;
  await ctx.repo.transacao(async (repo) => {
    const conferenciaId = randomUUID();
    await repo.inserirConferencia({ id: conferenciaId, pedidoId: p.id, versaoPedido: p.versao, conferente: ator, decisao: e.decisao, checklist: e.checklist,
      justificativa: e.justificativa.trim(), chave: e.chave, verificacao, motivoRecusa });
    if (e.decisao === "CONFERIDO") minuta = await emitirMinutaTx(repo, ctx, p, ator, conferenciaId, verificacao);
    const estado: EstadoPedido =
      e.decisao === "CONFERIDO" ? "EMITIDO" : e.decisao === "PROCESSO_NA_PRODUCAO" ? "NAO_EMITIR_POR_CONFERENCIA_PRODUCAO" : "RECUSADO_NA_CONFERENCIA";
    if (!(await repo.atualizarPedido(p.id, p.versao, { desfecho: p.desfecho, classe: p.classe, estado, exigeConferencia: p.exigeConferencia, avaliacao: p.avaliacao, reavaliado: false }))) {
      conflito("Pedido alterado em paralelo; recarregue.", "PEDIDO_CONCORRENTE");
    }
    await repo.evento({
      pedidoId: p.id, loteId: p.loteId,
      acao: e.decisao === "CONFERIDO" ? "CONFERIDO_E_EMITIDO" : e.decisao === "PROCESSO_NA_PRODUCAO" ? "NAO_EMITIR_POR_CONFERENCIA_PRODUCAO" : "RECUSADO_NA_CONFERENCIA", ator,
      cnpjHash: p.cnpjHash, cnpjMascara: maskCnpj(p.cnpj), classe: p.classe,
      detalhe: { solicitante: p.solicitante, conferente: ator, numero: (minuta as Minuta | null)?.numero ?? null, natureza: (minuta as Minuta | null)?.natureza ?? null, versoes: p.avaliacao.decisao.versoes,
        rfb: { natureza: p.avaliacao.receita.fonteUsada?.natureza ?? null, dataReferencia: p.avaliacao.receita.fonteUsada?.dataReferencia ?? null },
        motivoRecusa,
        verificacao: verificacao
          ? { resultado: verificacao.resultado, quantidade: verificacao.quantidade, criterios: verificacao.criterios, periodoDe: verificacao.periodoDe, periodoAte: verificacao.periodoAte,
              comAnexo: Boolean(verificacao.anexoId), versao: verificacao.versao }
          : null }
    });
  });
  return { pedido: (await ctx.repo.obterPedido(p.id))!, minuta, repetida: false };
}

/**
 * Formulário da verificação do trecho descoberto. Obrigatório para emitir
 * quando a avaliação tem trecho descoberto acima da tolerância, e sempre para
 * registrar processo achado na produção. Devolve o registro (com autoria e
 * versão) ou null quando não se aplica.
 */
async function exigirVerificacao(ctx: ContextoEmissao, p: Pedido, e: EntradaConferencia, ator: number): Promise<VerificacaoRegistrada | null> {
  const trecho = p.avaliacao.decisao.trechoDescoberto;
  const exigida = e.decisao === "PROCESSO_NA_PRODUCAO" || (e.decisao === "CONFERIDO" && trecho !== null);
  if (!exigida && !e.verificacao) return null;
  const problemas = validarVerificacaoTrecho(e.verificacao, {
    dataCorte: trecho?.dataCorte ?? p.avaliacao.fonteEtcm.dataCorte ?? p.criadoEm.slice(0, 10),
    pedidoCriadoEm: p.criadoEm,
    temNomeFantasia: Boolean(p.avaliacao.receita.registro?.nomeFantasia),
    anexosDoPedido: await ctx.repo.anexosDoPedido(p.id),
    agora: agoraDe(ctx)
  });
  if (problemas.length) {
    throw new AppError(`Verificacao do trecho descoberto incompleta: ${problemas.join(", ")}.`, 400, "VERIFICACAO_TRECHO_INCOMPLETA");
  }
  const v = e.verificacao!;
  if (e.decisao === "CONFERIDO" && v.resultado !== "NENHUM_PROCESSO") {
    throw new AppError('Com processo encontrado na producao, registre "Nao emitir: processo na producao".', 400, "VERIFICACAO_CONTRADIZ_DECISAO");
  }
  if (e.decisao === "PROCESSO_NA_PRODUCAO" && v.resultado !== "PROCESSOS_ENCONTRADOS") {
    throw new AppError('"Processo na producao" exige o resultado "processo(s) encontrado(s)" com a quantidade.', 400, "VERIFICACAO_CONTRADIZ_DECISAO");
  }
  return {
    verificadoEm: new Date(v.verificadoEm).toISOString(),
    criterios: [...new Set(v.criterios)].sort(),
    periodoDe: v.periodoDe,
    periodoAte: v.periodoAte,
    resultado: v.resultado,
    quantidade: v.resultado === "PROCESSOS_ENCONTRADOS" ? v.quantidade : null,
    anexoId: v.anexoId ?? null,
    versao: VERIFICACAO_TRECHO_VERSION,
    conferente: ator,
    conferenteNome: e.conferenteNome?.trim() || null
  };
}

// ---------------------------------------------------------------------------
// Anexo da verificação (comprovante), fora do Git e do banco
// ---------------------------------------------------------------------------

export async function enviarAnexo(ctx: ContextoEmissao, pedidoId: string, conteudo: Buffer, tipoDeclarado: TipoAnexo, ator: number): Promise<Anexo> {
  if (!ctx.anexos) throw new AppError("Anexos desligados nesta instalacao.", 503, "ANEXOS_DESABILITADOS");
  const p = await ctx.repo.obterPedido(pedidoId);
  if (!p) throw new AppError("Pedido inexistente.", 404, "PEDIDO_INEXISTENTE");
  if (p.estado !== "AGUARDANDO_CONFERENCIA") conflito("Anexo so enquanto o pedido aguarda conferencia.", "ESTADO_INVALIDO");
  if (conteudo.length === 0 || conteudo.length > ANEXO_MAX_BYTES) throw new AppError(`Anexo vazio ou acima de ${ANEXO_MAX_BYTES / 1024 / 1024} MB.`, 400, "ANEXO_TAMANHO");
  const tipo = detectarTipoAnexo(conteudo);
  if (!tipo || tipo !== tipoDeclarado) throw new AppError("Anexo deve ser PDF, PNG ou JPEG (conteudo conferido).", 400, "ANEXO_TIPO");
  const anexo: Anexo = { id: randomUUID(), pedidoId: p.id, tipo, bytes: conteudo.length, sha256: createHash("sha256").update(conteudo).digest("hex"), enviadoPor: ator, criadoEm: agoraIso() };
  await ctx.anexos.gravar(`${anexo.id}.${EXTENSAO[tipo]}`, conteudo);
  await ctx.repo.transacao(async (repo) => {
    await repo.inserirAnexo(anexo);
    await repo.evento({ pedidoId: p.id, acao: "ANEXO_ENVIADO", ator, cnpjHash: p.cnpjHash, cnpjMascara: maskCnpj(p.cnpj), detalhe: { anexoId: anexo.id, tipo, bytes: anexo.bytes, sha256: anexo.sha256 } });
  });
  return anexo;
}

export async function lerAnexo(ctx: ContextoEmissao, anexoId: string): Promise<{ anexo: Anexo; conteudo: Buffer }> {
  if (!ctx.anexos) throw new AppError("Anexos desligados nesta instalacao.", 503, "ANEXOS_DESABILITADOS");
  const anexo = await ctx.repo.obterAnexo(anexoId);
  if (!anexo) throw new AppError("Anexo inexistente.", 404, "ANEXO_INEXISTENTE");
  const conteudo = await ctx.anexos.ler(`${anexo.id}.${EXTENSAO[anexo.tipo]}`);
  if (createHash("sha256").update(conteudo).digest("hex") !== anexo.sha256) throw new AppError("Anexo alterado fora do sistema (SHA-256 diverge).", 500, "ANEXO_INTEGRIDADE");
  return { anexo, conteudo };
}

// ---------------------------------------------------------------------------
// Troca do recorte do eTCM: reavalia o que não foi emitido
// ---------------------------------------------------------------------------

/**
 * Pedidos não emitidos avaliados com outro recorte são reavaliados contra o
 * recorte ativo; os que mudaram de desfecho ficam marcados no evento
 * (REAVALIACAO, motivo RECORTE, mudou). Idempotente: depois de reavaliado, o
 * pedido carrega o id do recorte novo e não entra de novo.
 */
export async function reavaliarAposTrocaDeRecorte(ctx: ContextoEmissao, limite = 200) {
  const mudaram: Array<{ pedidoId: string; antes: string; depois: string; estado: string }> = [];
  const fonte = await ctx.leitor.fonteAtiva();
  if (!fonte.disponivel || !fonte.id) return { fonteId: null as string | null, reavaliados: 0, mudaram, falhas: 0 };
  const ids = await ctx.repo.pedidosParaReavaliarPorRecorte(fonte.id, limite);
  let falhas = 0;
  for (const id of ids) {
    const antes = (await ctx.repo.obterPedido(id))?.desfecho ?? "";
    try {
      const depois = await reavaliar(ctx, id, null, "RECORTE");
      if (depois.desfecho !== antes) mudaram.push({ pedidoId: id, antes, depois: depois.desfecho, estado: depois.estado });
    } catch {
      falhas++; // segue com o recorte antigo e entra na próxima rodada
    }
  }
  return { fonteId: fonte.id as string | null, reavaliados: ids.length - falhas, mudaram, falhas };
}

/** Emissão SEM conferência: só quando o pedido não exige (nunca para a classe nova com a flag desligada). */
export async function emitirSemConferencia(ctx: ContextoEmissao, pedidoId: string, versao: number, ator: number): Promise<{ pedido: Pedido; minuta: Minuta }> {
  const p = await ctx.repo.obterPedido(pedidoId);
  if (!p) throw new AppError("Pedido inexistente.", 404, "PEDIDO_INEXISTENTE");
  if (p.exigeConferencia || p.estado !== "PRONTO_PARA_EMITIR") {
    throw new AppError("Este pedido exige conferencia humana antes da emissao.", 409, "CONFERENCIA_OBRIGATORIA");
  }
  if (p.versao !== versao) conflito("Pedido alterado desde que foi aberto; recarregue.", "PEDIDO_CONCORRENTE");
  await exigirAvaliacaoVigente(ctx, p, ator);
  let minuta: Minuta | null = null;
  await ctx.repo.transacao(async (repo) => {
    minuta = await emitirMinutaTx(repo, ctx, p, ator, null);
    if (!(await repo.atualizarPedido(p.id, p.versao, { desfecho: p.desfecho, classe: p.classe, estado: "EMITIDO", exigeConferencia: false, avaliacao: p.avaliacao, reavaliado: false }))) {
      conflito("Pedido alterado em paralelo; recarregue.", "PEDIDO_CONCORRENTE");
    }
    await repo.evento({ pedidoId: p.id, acao: "EMITIDO_SEM_CONFERENCIA", ator, cnpjHash: p.cnpjHash, cnpjMascara: maskCnpj(p.cnpj), classe: p.classe, detalhe: { numero: (minuta as Minuta | null)?.numero } });
  });
  return { pedido: (await ctx.repo.obterPedido(p.id))!, minuta: minuta! };
}

export function pdfDaMinuta(m: Minuta): Buffer {
  const d = m.dados as DadosMinuta;
  const montada = montarMinuta(d);
  return gerarPdfTexto({
    titulo: montada.titulo,
    cabecalho: montada.cabecalho ?? undefined,
    marcaDagua: montada.marcaDagua ?? undefined,
    rodape: `${m.numero} - ${m.natureza === "MINUTA" ? "minuta, nao certidao" : "certidao"}`,
    blocos: [
      { texto: TITULO_CERTIDAO, negrito: true, tamanho: 12, centralizado: true, espacoDepois: 4 },
      { texto: m.numero, negrito: true, tamanho: 11, centralizado: true, espacoDepois: 14 },
      ...montada.paragrafos.map((t) => ({ texto: t, espacoDepois: 10 }))
    ]
  });
}

export async function verificar(ctx: ContextoEmissao, entrada: { token?: string; codigo?: string }): Promise<VerificacaoEmissao & { numero: string | null }> {
  if (entrada.token) {
    const v = verificarTokenEmissao(entrada.token, ctx.segredo, agoraDe(ctx));
    return { ...v, numero: v.dados?.numero ?? null };
  }
  const codigo = (entrada.codigo ?? "").toUpperCase().replace(/[^0-9A-F]/g, "");
  const m = codigo.length === 12 ? await ctx.repo.minutaPorPrefixoToken(codigo.toLowerCase()) : null;
  if (!m) return { autentica: false, expirada: false, natureza: null, dados: null, mensagem: "Codigo de verificacao nao localizado.", numero: null };
  const expirada = agoraDe(ctx).getTime() > Date.parse(m.validaAte);
  return {
    autentica: true,
    expirada,
    natureza: m.natureza,
    dados: null,
    numero: m.numero,
    mensagem: m.natureza === "MINUTA" ? MENSAGEM_VERIFICACAO_MINUTA : expirada ? "Certidao autentica, mas com validade expirada." : "Certidao autentica e dentro do prazo de validade."
  };
}

// ---------------------------------------------------------------------------
// Lote
// ---------------------------------------------------------------------------

export type ListaCnpjs = { validos: string[]; invalidos: string[]; duplicados: number };

/** Lê CNPJs colados ou de CSV/TXT (com ou sem máscara), deduplica e separa inválidos. */
export function lerListaCnpjs(texto: string): ListaCnpjs {
  const validos: string[] = [];
  const vistos = new Set<string>();
  const invalidos: string[] = [];
  let duplicados = 0;
  for (const bruto of texto.split(/[\r\n,;|\t ]+/)) {
    const t = bruto.trim().replace(/^"|"$/g, "");
    if (!t || !/\d/.test(t)) continue; // cabeçalho ("cnpj") e lixo sem dígitos
    const c = normalizeCnpj(t);
    if (!isValidCnpj(c)) {
      invalidos.push(c.length >= 4 ? `${c.slice(0, 2)}***${c.slice(-2)}` : "***");
      continue;
    }
    if (vistos.has(c)) {
      duplicados++;
      continue;
    }
    vistos.add(c);
    validos.push(c);
  }
  return { validos, invalidos, duplicados };
}

export async function criarLote(ctx: ContextoEmissao, texto: string, ator: number, chave: string): Promise<{ lote: Lote; repetido: boolean }> {
  const anterior = await ctx.repo.loteParChave(chave);
  if (anterior) return { lote: anterior, repetido: true };
  const lista = lerListaCnpjs(texto);
  if (lista.validos.length === 0) throw new AppError("Nenhum CNPJ valido na lista.", 400, "LOTE_VAZIO");
  if (lista.validos.length > ctx.config.loteMaximo) throw new AppError(`Lote acima do limite de ${ctx.config.loteMaximo} CNPJs validos.`, 400, "LOTE_GRANDE");
  const lote: Lote = {
    id: randomUUID(), criadoPor: ator, total: lista.validos.length, invalidos: lista.invalidos.length, duplicados: lista.duplicados, processados: 0,
    estado: "PENDENTE", invalidosLista: lista.invalidos.slice(0, 500), chave, criadoEm: agoraIso(), atualizadoEm: agoraIso()
  };
  await ctx.repo.transacao(async (repo) => {
    await repo.inserirLote(lote, lista.validos);
    await repo.evento({ loteId: lote.id, acao: "LOTE_CRIADO", ator, detalhe: { total: lote.total, invalidos: lote.invalidos, duplicados: lote.duplicados } });
  });
  return { lote, repetido: false };
}

const emProcessamento = new Set<string>();

/**
 * Processa o lote com concorrência limitada. Cada item grava pedido e
 * conclusão NA MESMA transação (idempotência por lote+CNPJ mesmo com queda).
 * Retomável: itens PROCESSANDO de uma queda voltam a PENDENTE em `retomarLotes`.
 */
export async function processarLote(ctx: ContextoEmissao, loteId: string): Promise<void> {
  if (emProcessamento.has(loteId)) return;
  emProcessamento.add(loteId);
  try {
    const lote = await ctx.repo.obterLote(loteId);
    if (!lote || lote.estado === "CONCLUIDO") return;
    await ctx.repo.atualizarLote(loteId, { estado: "PROCESSANDO" });
    for (;;) {
      const itens = await ctx.repo.transacao((repo) => repo.reivindicarItens(loteId, ctx.config.loteConcorrencia));
      if (itens.length === 0) break;
      await Promise.all(
        itens.map(async (it) => {
          try {
            await consultar(ctx, it.cnpj, lote.criadoPor, { origem: "LOTE", loteId, aoGravar: (repo, pedidoId) => repo.concluirItem(loteId, it.seq, pedidoId) });
          } catch (erro) {
            const codigo = erro instanceof AppError ? erro.code : "ERRO_TECNICO";
            await ctx.repo.falharItem(loteId, it.seq, codigo, codigo === "CNPJ_INVALIDO" || it.tentativas >= 3);
          }
        })
      );
      const todos = await ctx.repo.itensDoLote(loteId);
      await ctx.repo.atualizarLote(loteId, { processados: todos.filter((i) => i.estado === "CONCLUIDO" || i.estado === "ERRO").length });
    }
    const todos = await ctx.repo.itensDoLote(loteId);
    if (todos.every((i) => i.estado === "CONCLUIDO" || i.estado === "ERRO")) {
      await ctx.repo.atualizarLote(loteId, { estado: "CONCLUIDO", processados: todos.length });
      await ctx.repo.evento({ loteId, acao: "LOTE_CONCLUIDO", ator: null, detalhe: { itens: todos.length, erros: todos.filter((i) => i.estado === "ERRO").length } });
    }
  } finally {
    emProcessamento.delete(loteId);
  }
}

export async function retomarLotes(ctx: ContextoEmissao): Promise<{ devolvidos: number; lotes: number }> {
  const devolvidos = await ctx.repo.devolverItensOrfaos();
  const abertos = await ctx.repo.lotesAbertos();
  for (const id of abertos) await processarLote(ctx, id);
  return { devolvidos, lotes: abertos.length };
}

export type EntradaConferenciaLote = { pedidoIds: string[]; checklist: string[]; justificativa: string; confirmacao: string; chave: string };

export async function conferirLote(ctx: ContextoEmissao, loteId: string, e: EntradaConferenciaLote, ator: number) {
  if (e.confirmacao !== `EMITIR ${e.pedidoIds.length}`) throw new AppError(`Digite EMITIR ${e.pedidoIds.length} para confirmar.`, 400, "CONFIRMACAO_INVALIDA");
  const resultados: Array<{ pedidoId: string; ok: boolean; codigo?: string; numero?: string }> = [];
  for (const id of e.pedidoIds) {
    const p = await ctx.repo.obterPedido(id);
    if (!p || p.loteId !== loteId) {
      resultados.push({ pedidoId: id, ok: false, codigo: "PEDIDO_FORA_DO_LOTE" });
      continue;
    }
    try {
      const r = await conferir(ctx, id, { versao: p.versao, decisao: "CONFERIDO", checklist: e.checklist, justificativa: e.justificativa, chave: `${e.chave}:${id}` }, ator);
      resultados.push({ pedidoId: id, ok: true, numero: r.minuta?.numero });
    } catch (erro) {
      resultados.push({ pedidoId: id, ok: false, codigo: erro instanceof AppError ? erro.code : "ERRO_TECNICO" });
    }
  }
  return { resultados, emitidos: resultados.filter((r) => r.ok).length };
}

export async function zipDoLote(ctx: ContextoEmissao, loteId: string): Promise<Buffer> {
  const { pedidos } = await ctx.repo.listarPedidos({ loteId, estado: "EMITIDO", limite: 500, offset: 0 });
  const arquivos: Array<{ nome: string; conteudo: Buffer }> = [];
  for (const p of pedidos) {
    const m = await ctx.repo.minutaDoPedido(p.id);
    if (m) arquivos.push({ nome: `${m.numero}.pdf`, conteudo: pdfDaMinuta(m) });
  }
  if (!arquivos.length) throw new AppError("Nenhuma minuta emitida neste lote.", 404, "LOTE_SEM_MINUTAS");
  return criarZip(arquivos);
}

/** Relatório do lote: contagens e CNPJs MASCARADOS (a lista completa fica só na tela autenticada). */
export async function relatorioLoteCsv(ctx: ContextoEmissao, loteId: string): Promise<string> {
  const lote = await ctx.repo.obterLote(loteId);
  if (!lote) throw new AppError("Lote inexistente.", 404, "LOTE_INEXISTENTE");
  const itens = await ctx.repo.itensDoLote(loteId);
  const { pedidos } = await ctx.repo.listarPedidos({ loteId, limite: 500, offset: 0 });
  const porId = new Map(pedidos.map((p) => [p.id, p]));
  const contagem: Record<string, number> = {};
  const linhas = itens.map((i) => {
    const p = i.pedidoId ? porId.get(i.pedidoId) : undefined;
    const desfecho = p?.desfecho ?? (i.estado === "ERRO" ? `ERRO_${i.erro ?? ""}` : i.estado);
    contagem[desfecho] = (contagem[desfecho] ?? 0) + 1;
    return [i.seq, maskCnpj(i.cnpj), desfecho, p?.classe ?? "", p?.estado ?? "", p?.rfbStatus ?? "", p?.numeroMinuta ?? ""].join(";");
  });
  return [
    `lote;${lote.id}`,
    `criado_em;${lote.criadoEm}`,
    `validos;${lote.total};invalidos;${lote.invalidos};duplicados;${lote.duplicados}`,
    ...Object.entries(contagem).sort().map(([k, v]) => `desfecho;${k};${v}`),
    "",
    "seq;cnpj_mascarado;desfecho;classe;estado;rfb;minuta",
    ...linhas
  ].join("\r\n");
}

// ---------------------------------------------------------------------------
// Saneamento: decisões do revisor
// ---------------------------------------------------------------------------

export type EntradaDecisaoCaso = { codPessoa: number; acao: "VINCULAR" | "NAO_E_A_MESMA" | "DESFAZER" | "REFAZER"; justificativa: string; versao: number; chave: string };

export function vigentesDoCaso(decisoes: Array<{ codPessoa: number; acao: string; seq: number }>) {
  const porPessoa = new Map<number, Array<{ acao: string; seq: number }>>();
  for (const d of [...decisoes].sort((a, b) => a.seq - b.seq)) porPessoa.set(d.codPessoa, [...(porPessoa.get(d.codPessoa) ?? []), d]);
  const r = new Map<number, { vigente: string | null; podeDesfazer: boolean; podeRefazer: boolean }>();
  for (const [cod, lista] of porPessoa) {
    const pilha = pilhaDecisoes(lista);
    r.set(cod, { vigente: pilha.feitas.at(-1)?.acao ?? null, podeDesfazer: pilha.feitas.length > 0, podeRefazer: pilha.desfeitas.length > 0 });
  }
  return r;
}

export async function decidirCaso(ctx: ContextoEmissao, casoId: string, e: EntradaDecisaoCaso, ator: number) {
  const anterior = await ctx.repo.decisaoPorChave(e.chave);
  if (anterior) return { caso: (await ctx.repo.obterCaso(anterior.casoId))!, repetida: true, reavaliados: [] as Array<{ pedidoId: string; antes: string; depois: string }> };
  const caso = await ctx.repo.obterCaso(casoId);
  if (!caso) throw new AppError("Caso inexistente.", 404, "CASO_INEXISTENTE");
  if (caso.versao !== e.versao) conflito("Caso alterado desde que foi aberto; recarregue.", "CASO_CONCORRENTE");
  if (!caso.candidatos.some((c) => c.codPessoa === e.codPessoa)) throw new AppError("Cadastro fora dos candidatos do caso.", 400, "CANDIDATO_INVALIDO");
  if (e.justificativa.trim().length < 10) throw new AppError("Justificativa com pelo menos 10 caracteres.", 400, "JUSTIFICATIVA_CURTA");
  const atual = vigentesDoCaso(await ctx.repo.decisoesDoCaso(caso.raiz)).get(e.codPessoa) ?? { vigente: null, podeDesfazer: false, podeRefazer: false };
  if (e.acao === "DESFAZER" && !atual.podeDesfazer) conflito("Nada a desfazer para este cadastro.", "NADA_A_DESFAZER");
  if (e.acao === "REFAZER" && !atual.podeRefazer) conflito("Nada a refazer para este cadastro.", "NADA_A_REFAZER");
  if ((e.acao === "VINCULAR" || e.acao === "NAO_E_A_MESMA") && atual.vigente === e.acao) conflito("Esta decisao ja esta vigente.", "DECISAO_SEM_EFEITO");

  await ctx.repo.transacao(async (repo) => {
    await repo.inserirDecisao({ casoId: caso.id, raiz: caso.raiz, codPessoa: e.codPessoa, acao: e.acao, ator, justificativa: e.justificativa.trim(), chave: e.chave, versaoCaso: caso.versao });
    const vig = vigentesDoCaso(await repo.decisoesDoCaso(caso.raiz));
    const resolvido = caso.candidatos.every((c) => vig.get(c.codPessoa)?.vigente);
    if (!(await repo.atualizarCaso(caso.id, caso.versao, { estado: resolvido ? "RESOLVIDO" : "ABERTO" }))) conflito("Caso alterado em paralelo; recarregue.", "CASO_CONCORRENTE");
    await repo.evento({ casoId: caso.id, acao: `SANEAMENTO_${e.acao}`, ator, cnpjHash: ctx.pseudonimizar(caso.cnpj), cnpjMascara: maskCnpj(caso.cnpj), detalhe: { codPessoa: e.codPessoa, resolvido } });
  });

  // Realimenta a emissão: todo pedido NÃO emitido desta raiz é reavaliado — inclusive o que uma
  // decisão anterior tinha liberado (um DESFAZER precisa devolvê-lo ao saneamento).
  const reavaliados: Array<{ pedidoId: string; antes: string; depois: string }> = [];
  const pendentes: string[] = [];
  for (const estado of ["EM_SANEAMENTO", "AGUARDANDO_CONFERENCIA", "PRONTO_PARA_EMITIR", "REVISAO_HUMANA"] as EstadoPedido[]) {
    pendentes.push(...(await ctx.repo.pedidosPorRaizEstado(caso.raiz, estado)));
  }
  for (const id of pendentes) {
    const antes = (await ctx.repo.obterPedido(id))?.desfecho ?? "";
    try {
      const depois = await reavaliar(ctx, id, ator, "SANEAMENTO");
      reavaliados.push({ pedidoId: id, antes, depois: depois.desfecho });
    } catch {
      /* reavaliação é melhor esforço; o pedido continua reavaliável na tela */
    }
  }
  return { caso: (await ctx.repo.obterCaso(caso.id))!, repetida: false, reavaliados };
}
