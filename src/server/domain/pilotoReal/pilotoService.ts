/**
 * SERVIÇO DO PILOTO REAL — ficha do caso, visão ampliada, legado, simulação,
 * inventário de acessos e situação do snapshot.
 *
 * REGRAS DE ACESSO, e o motivo de cada uma:
 *
 *   - Só casos da fila `PILOTO_REAL`. Um id de caso de outra fila responde 404:
 *     a ficha do piloto não é um atalho para ver outro dado.
 *   - Ficha = nível PADRÃO de máscara, sempre. Cada abertura é registrada.
 *   - Visão AMPLIADA exige três coisas: perfil que decide (revisor, conferente
 *     ou supervisor — auditor e admin técnico não precisam do dado para decidir
 *     nada), a permissão individual `can_view_full_cnpj` concedida pelo
 *     administrador, e justificativa. As três ficam na trilha.
 *   - LEGADO só DEPOIS de decidir (ou para quem adjudica). Mostrar a
 *     classificação antiga antes ancoraria a decisão nova num resultado que
 *     nunca teve revisor nem aprovador identificados.
 *   - Inventário de acessos: supervisor, auditor e admin técnico.
 *
 * O que NÃO existe aqui: exportação, lista de CNPJs, busca por nome. O piloto
 * mostra o caso que a pessoa abriu, e só.
 */

import type { PersistenceProvider } from "../../db/appDb/persistenceProvider";
import { perfisEfetivos, possuiCapacidade, type SujeitoCuradoria } from "../curadoria/capacidades";
import { listarDecisoesDoCaso, listarPropostasDoCaso, obterCaso, type CasoCuradoria } from "../curadoria/curadoriaRepository";
import { listarPublicacoesDoCaso } from "../curadoria/publicacaoRepository";
import {
  exibirCadastros,
  mascararCnpj,
  mascararProcesso,
  sinaisDerivados,
  TAMANHO_MINIMO_JUSTIFICATIVA_AMPLIADO,
  type NivelMascara
} from "./mascaramento";
import {
  contarCasosPorEstado,
  listarAcessos,
  listarCadastros,
  listarEvidencias,
  listarLegado,
  listarOndas,
  obterEntidade,
  obterItemDoCaso,
  obterSnapshotAtivo,
  registrarAcesso,
  type AcaoAcesso
} from "./pilotoRepository";
import { montarSimulacao, type Simulacao } from "./simulacaoCertidao";

export type Falha = { ok: false; codigo: string; mensagem: string; status: number };
const falha = (codigo: string, mensagem: string, status: number): Falha => ({ ok: false, codigo, mensagem, status });

export function ehFalha(r: unknown): r is Falha {
  return (r as Falha)?.ok === false;
}

const CAPACIDADES_QUE_DECIDEM = [
  "curadoria.decisao.registrar",
  "curadoria.conferencia.registrar",
  "curadoria.divergencia.adjudicar"
] as const;

function decide(sujeito: SujeitoCuradoria): boolean {
  return CAPACIDADES_QUE_DECIDEM.some((c) => possuiCapacidade(sujeito, c));
}

async function casoDoPiloto(p: PersistenceProvider, sujeito: SujeitoCuradoria, casoId: string): Promise<CasoCuradoria | Falha> {
  if (!possuiCapacidade(sujeito, "curadoria.caso.ler")) return falha("CAPACIDADE_AUSENTE", "Perfil sem acesso aos casos.", 403);
  const caso = await obterCaso(p, casoId);
  if (!caso || caso.fila !== "PILOTO_REAL") return falha("CASO_INEXISTENTE", "Caso do piloto nao encontrado.", 404);
  return caso;
}

async function registrar(
  p: PersistenceProvider,
  sujeito: SujeitoCuradoria,
  casoId: string,
  acao: AcaoAcesso,
  justificativa: string | null,
  correlacao: string | null
): Promise<void> {
  await registrarAcesso(p, {
    casoId,
    principalUserId: sujeito.usuarioId,
    origemUserId: sujeito.origemUsuarioId,
    acao,
    justificativa,
    correlacao
  });
}

// ---------------------------------------------------------------------------
// Situação e faixa
// ---------------------------------------------------------------------------

export function idadeEmDias(isoData: string, agora: Date = new Date()): number | null {
  const t = Date.parse(isoData);
  return Number.isNaN(t) ? null : Math.floor((agora.getTime() - t) / 86_400_000);
}

export function dataBr(isoData: string): string {
  const d = new Date(isoData);
  if (Number.isNaN(d.getTime())) return "??/??/????";
  const p2 = (n: number) => String(n).padStart(2, "0");
  // Data do corte em horário de Brasília (UTC-3), que é como a CP lê a data.
  const brt = new Date(d.getTime() - 3 * 3_600_000);
  return `${p2(brt.getUTCDate())}/${p2(brt.getUTCMonth() + 1)}/${brt.getUTCFullYear()}`;
}

export async function situacaoDoPiloto(p: PersistenceProvider) {
  const snap = await obterSnapshotAtivo(p);
  if (!snap) return falha("PILOTO_SEM_SNAPSHOT", "O banco do piloto nao tem snapshot ativo registrado.", 503);
  const ondas = await listarOndas(p, snap.snapshotId);
  const porEstado = await contarCasosPorEstado(p);
  const carregados = ondas.filter((o) => o.estado === "CARREGADA").reduce((s, o) => s + o.tamanho, 0);
  const totalCasos = Object.values(porEstado).reduce((s, n) => s + n, 0);
  return {
    ok: true as const,
    snapshot: {
      snapshotId: snap.snapshotId,
      dataCorteDados: snap.dataCorteDados,
      dataCorteBr: dataBr(snap.dataCorteDados),
      coletadoEm: snap.coletadoEm,
      idadeDias: idadeEmDias(snap.dataCorteDados),
      inventarioHashAplicavel: snap.inventarioHashAplicavel.slice(0, 12),
      cobertura: snap.cobertura
    },
    fila: {
      nome: "PILOTO_REAL",
      totalCasos,
      porEstado,
      selecionadosEmOndas: carregados,
      rotuloCobertura:
        `${carregados} casos selecionados de ${snap.cobertura.entidadesUltimoRun} entidades do run mais recente ` +
        `(${snap.cobertura.evidenciasTotais} evidencias no snapshot ${snap.snapshotId})`
    },
    ondas: ondas.map((o) => ({
      numero: o.numero,
      tamanho: o.tamanho,
      estado: o.estado,
      criterio: o.criterio,
      criadaEm: o.criadaEm,
      carregadaEm: o.carregadaEm,
      universo: o.universo
    })),
    garantias: [
      "Sem efeito na certidao oficial: nada daqui e lido pela emissao.",
      "Banco de trabalho isolado; snapshot-base imutavel (READ_ONLY).",
      "Exportacao desabilitada.",
      "Revisoes legadas sao contexto nao homologado, nunca dupla revisao."
    ]
  };
}

// ---------------------------------------------------------------------------
// Ficha
// ---------------------------------------------------------------------------

async function montarFicha(p: PersistenceProvider, caso: CasoCuradoria, nivel: NivelMascara) {
  const item = await obterItemDoCaso(p, caso.id);
  if (!item) return falha("CASO_SEM_PROCEDENCIA", "O caso nao esta ligado a uma onda do snapshot.", 409);
  const entidade = await obterEntidade(p, item.runId, item.chaveEntidade);
  const cadastros = await listarCadastros(p, item.runId, item.chaveEntidade);
  const evidencias = await listarEvidencias(p, item.runId, item.chaveEntidade);
  const propostas = await listarPropostasDoCaso(p, caso.id);
  return {
    ok: true as const,
    nivel,
    caso: { id: caso.id, codigoPublico: caso.codigoPublico, estado: caso.estado, assunto: caso.assunto, prioridade: caso.prioridade },
    procedencia: {
      snapshotId: item.snapshotId,
      onda: item.ondaNumero,
      tamanhoOnda: item.tamanhoOnda,
      estrato: item.estrato,
      motivoSelecao: item.motivoSelecao,
      justificativaPrioridade: caso.motivoPrioridade
    },
    entidade: entidade
      ? {
          cnpj: nivel === "AMPLIADO" ? entidade.cnpjMasked : mascararCnpj(entidade.cnpjMasked),
          cnpjValido: entidade.cnpjValido,
          classeDoRobo: entidade.classeQualidade,
          totalCadastros: entidade.totalCodPessoa,
          totalProcessos: entidade.totalProcessos,
          totalJulgamentos: entidade.totalJulgamentos,
          motivosDoRobo: entidade.motivos
        }
      : null,
    // A proposta do ROBO: a consolidacao do saneamento. Hash nunca sai; a mascara
    // do CNPJ segue o nivel da ficha.
    propostas: propostas.map((x) => ({
      origem: x.origem,
      campo: x.campo,
      descricao: x.valorOriginalMascarado,
      entidadeProposta: nivel === "AMPLIADO" ? x.valorPropostoMascarado : mascararCnpj(x.valorPropostoMascarado)
    })),
    cadastros: exibirCadastros(cadastros, nivel),
    sinais: sinaisDerivados(cadastros),
    evidencias: evidencias.map((e) => ({
      ref: `E${e.id}`,
      tipo: e.tipo,
      severidade: e.severidade,
      origem: e.origem,
      processo: nivel === "AMPLIADO" ? e.processoMasked : mascararProcesso(e.processoMasked),
      descricao: e.descricao,
      recomendacao: e.recomendacao
    }))
  };
}

export async function fichaDoCaso(p: PersistenceProvider, sujeito: SujeitoCuradoria, casoId: string, correlacao: string | null) {
  const caso = await casoDoPiloto(p, sujeito, casoId);
  if (ehFalha(caso)) return caso;
  const ficha = await montarFicha(p, caso, "PADRAO");
  if (!ehFalha(ficha)) await registrar(p, sujeito, casoId, "VER_FICHA", null, correlacao);
  return ficha;
}

export async function fichaAmpliada(
  p: PersistenceProvider,
  sujeito: SujeitoCuradoria,
  casoId: string,
  justificativa: string,
  correlacao: string | null
) {
  const caso = await casoDoPiloto(p, sujeito, casoId);
  if (ehFalha(caso)) return caso;
  if (!decide(sujeito)) {
    return falha("AMPLIADO_SO_PARA_QUEM_DECIDE", "A visao ampliada e so para revisor, conferente ou supervisor.", 403);
  }
  if (!sujeito.podeVerCnpjIntegral) {
    return falha(
      "AMPLIADO_NAO_AUTORIZADO",
      "Seu usuario nao tem permissao de visao ampliada. O administrador concede caso a caso de necessidade.",
      403
    );
  }
  if (sujeito.usuarioId === null) return falha("USUARIO_NAO_PROVISIONADO", "Usuario sem principal projetado.", 409);
  const j = (justificativa ?? "").trim();
  if (j.length < TAMANHO_MINIMO_JUSTIFICATIVA_AMPLIADO) {
    return falha(
      "JUSTIFICATIVA_OBRIGATORIA",
      `Descreva por que a visao ampliada e indispensavel (minimo ${TAMANHO_MINIMO_JUSTIFICATIVA_AMPLIADO} caracteres).`,
      400
    );
  }
  const ficha = await montarFicha(p, caso, "AMPLIADO");
  if (!ehFalha(ficha)) await registrar(p, sujeito, casoId, "VER_AMPLIADO", j.slice(0, 400), correlacao);
  return ficha;
}

// ---------------------------------------------------------------------------
// Legado
// ---------------------------------------------------------------------------

export async function legadoDoCaso(p: PersistenceProvider, sujeito: SujeitoCuradoria, casoId: string, correlacao: string | null) {
  const caso = await casoDoPiloto(p, sujeito, casoId);
  if (ehFalha(caso)) return caso;
  const decisoes = await listarDecisoesDoCaso(p, casoId);
  const jaDecidiu = sujeito.usuarioId !== null && decisoes.some((d) => d.autorUsuarioId === sujeito.usuarioId);
  if (!jaDecidiu && !possuiCapacidade(sujeito, "curadoria.divergencia.adjudicar")) {
    return falha(
      "LEGADO_SO_APOS_DECISAO",
      "A classificacao legada so aparece depois que voce registrar a sua decisao (ou para quem adjudica): " +
        "mostrar antes ancoraria a revisao num resultado nunca homologado.",
      409
    );
  }
  const item = await obterItemDoCaso(p, casoId);
  if (!item) return falha("CASO_SEM_PROCEDENCIA", "O caso nao esta ligado a uma onda do snapshot.", 409);
  const entidade = await obterEntidade(p, item.runId, item.chaveEntidade);
  const legado = await listarLegado(p, item.chaveEntidade);
  await registrar(p, sujeito, casoId, "VER_LEGADO", null, correlacao);
  return {
    ok: true as const,
    rotulo:
      "LEGADO NAO HOMOLOGADO — classificacao e revisoes automaticas anteriores, sem revisor nem aprovador " +
      "identificados. Nao e dupla revisao e nao vale como decisao.",
    classeCertidao1: entidade?.classeCertidao1 ?? null,
    classeCertidao2: entidade?.classeCertidao2 ?? null,
    revisoes: legado.map((r) => ({
      prioridade: r.prioridade,
      status: r.status,
      motivo: r.motivo,
      revisorIdentificado: r.temRevisor,
      aprovadorIdentificado: r.temAprovador,
      criadaEm: r.criadaEm
    }))
  };
}

// ---------------------------------------------------------------------------
// Simulação
// ---------------------------------------------------------------------------

export async function simulacaoDoCaso(
  p: PersistenceProvider,
  sujeito: SujeitoCuradoria,
  casoId: string,
  correlacao: string | null
): Promise<{ ok: true; simulacao: Simulacao } | Falha> {
  const caso = await casoDoPiloto(p, sujeito, casoId);
  if (ehFalha(caso)) return caso;
  const item = await obterItemDoCaso(p, casoId);
  const snap = await obterSnapshotAtivo(p);
  if (!item || !snap) return falha("CASO_SEM_PROCEDENCIA", "Caso sem procedencia no snapshot.", 409);
  const entidade = await obterEntidade(p, item.runId, item.chaveEntidade);
  const decisoes = await listarDecisoesDoCaso(p, casoId);
  const publicacoes = await listarPublicacoesDoCaso(p, casoId);
  const vigente = publicacoes.find((x) => x.revertidaEm === null && x.entidadesAtivas > 0) ?? null;
  const conclusiva = [...decisoes].reverse().find((d) => d.rodada === "ADJUDICACAO") ?? decisoes.find((d) => d.rodada === "CONFERENCIA") ?? null;
  await registrar(p, sujeito, casoId, "VER_SIMULACAO", null, correlacao);
  return {
    ok: true,
    simulacao: montarSimulacao({
      codigoCaso: caso.codigoPublico,
      estadoCaso: caso.estado,
      snapshotId: snap.snapshotId,
      dataCorteDados: dataBr(snap.dataCorteDados),
      classeQualidadeLegado: entidade?.classeQualidade ?? null,
      classeCertidao1Legado: entidade?.classeCertidao1 ?? null,
      classeCertidao2Legado: entidade?.classeCertidao2 ?? null,
      publicacaoVigente: vigente ? { relacao: conclusiva?.relacao ?? null, publicadoEm: vigente.publicadoEm } : null,
      resultadoHumano: conclusiva?.resultado ?? null,
      relacaoHumana: conclusiva?.relacao ?? null
    })
  };
}

// ---------------------------------------------------------------------------
// Inventário de acessos
// ---------------------------------------------------------------------------

export async function acessosDoCaso(p: PersistenceProvider, sujeito: SujeitoCuradoria, casoId: string) {
  const caso = await casoDoPiloto(p, sujeito, casoId);
  if (ehFalha(caso)) return caso;
  const perfis = perfisEfetivos(sujeito);
  if (!perfis.some((x) => x === "supervisor_cp" || x === "auditor" || x === "admin_tecnico")) {
    return falha("CAPACIDADE_AUSENTE", "O inventario de acessos e visivel para supervisor, auditor e admin tecnico.", 403);
  }
  return { ok: true as const, acessos: await listarAcessos(p, casoId) };
}
