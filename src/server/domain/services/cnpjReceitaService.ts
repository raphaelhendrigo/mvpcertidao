import { env } from "../../config/env";
import { logger } from "../../utils/logger";
import { maskCnpj } from "../cnpj";

/**
 * Validacao do CNPJ contra os DADOS PUBLICOS da Receita Federal (cadastro
 * CNPJ aberto), via provedor HTTP configuravel (default: BrasilAPI).
 *
 * REGRAS (2026-07-14, pedido do autor; pendencia 9 de
 * docs/pendencias-regra-negocio.md permanece para a autorizacao
 * institucional definitiva):
 * - fonte INFORMATIVA: nunca decide sozinha; "nao encontrado" ou situacao
 *   cadastral nao-ativa marcam a consulta para revisao manual, sem suprimir
 *   a previa;
 * - LGPD: somente o CNPJ (identificador publico de pessoa juridica) e
 *   enviado ao provedor — nunca nome de busca, razao social ou qualquer
 *   outro dado; em log o CNPJ aparece apenas mascarado;
 * - indisponibilidade (timeout/erro/rede) NAO derruba a consulta: o bloco
 *   volta com status INDISPONIVEL e aviso proprio;
 * - cache em memoria com TTL para nao repetir chamadas (o cadastro RFB nao
 *   muda em minutos) e reduzir dependencia do provedor.
 */

export const CNPJ_RECEITA_RULE_VERSION = "2026.07.14-rfb-1";

const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12h

export type ReceitaValidacaoStatus = "VALIDADO" | "NAO_ENCONTRADO" | "INDISPONIVEL";

export type ReceitaValidacao = {
  status: ReceitaValidacaoStatus;
  fonte: string;
  consultadoEm: string;
  razaoSocialReceita: string | null;
  situacaoCadastral: string | null;
  dataSituacaoCadastral: string | null;
  naturezaJuridica: string | null;
  dataInicioAtividade: string | null;
  /** true quando nenhuma razao social conhecida (informada/base) confere com a RFB. */
  divergenciaRazaoSocial: boolean | null;
  /** true quando o caso deve ir para validacao humana (nao encontrado / nao ativa). */
  exigeRevisaoManual: boolean;
  avisos: string[];
  ruleVersion: string;
};

type CacheEntry = { expiraEm: number; payload: RespostaProvedor | "NAO_ENCONTRADO" };
const cache = new Map<string, CacheEntry>();

/** Campos do provedor usados pelo MVP (o restante da resposta e descartado). */
export type RespostaProvedor = {
  razao_social?: string;
  nome_fantasia?: string | null;
  situacao_cadastral?: number | string | null;
  descricao_situacao_cadastral?: string;
  data_situacao_cadastral?: string;
  descricao_motivo_situacao_cadastral?: string | null;
  natureza_juridica?: string;
  data_inicio_atividade?: string;
  identificador_matriz_filial?: number | null;
  municipio?: string | null;
  uf?: string | null;
};

export type ResultadoProvedorPublico =
  | { status: "ENCONTRADO"; payload: RespostaProvedor; consultadoEm: string; doCache: boolean }
  | { status: "NAO_ENCONTRADO"; consultadoEm: string; doCache: boolean }
  | { status: "INDISPONIVEL"; motivo: string; consultadoEm: string };

function normalizarComparacao(valor: string | null | undefined): string {
  return (valor ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

/**
 * Compara a razao social da RFB com as razoes conhecidas (informada pelo
 * requerente e/ou nomes dos cadastros da base). Divergencia e apenas AVISO
 * (abreviacoes e grafias legadas divergem legitimamente).
 */
export function compararRazaoSocial(razaoReceita: string | null, conhecidas: string[]): boolean | null {
  const rfb = normalizarComparacao(razaoReceita);
  if (!rfb) return null;
  const candidatas = conhecidas.map(normalizarComparacao).filter((n) => n.length > 0);
  if (candidatas.length === 0) return null;
  return !candidatas.some((nome) => nome === rfb || nome.includes(rfb) || rfb.includes(nome));
}

function montarResultado(
  payload: RespostaProvedor | "NAO_ENCONTRADO",
  razoesConhecidas: string[]
): ReceitaValidacao {
  const consultadoEm = new Date().toISOString();
  const fonte = `${env.CNPJ_RECEITA_PROVIDER_URL} (dados publicos do cadastro CNPJ/RFB)`;

  if (payload === "NAO_ENCONTRADO") {
    return {
      status: "NAO_ENCONTRADO",
      fonte,
      consultadoEm,
      razaoSocialReceita: null,
      situacaoCadastral: null,
      dataSituacaoCadastral: null,
      naturezaJuridica: null,
      dataInicioAtividade: null,
      divergenciaRazaoSocial: null,
      exigeRevisaoManual: true,
      avisos: [
        "CNPJ nao localizado nos dados publicos da Receita Federal; conferir a digitacao e validar manualmente antes de qualquer emissao."
      ],
      ruleVersion: CNPJ_RECEITA_RULE_VERSION
    };
  }

  const situacao = (payload.descricao_situacao_cadastral ?? "").trim() || null;
  const situacaoAtiva = (situacao ?? "").toUpperCase().includes("ATIVA");
  const divergencia = compararRazaoSocial(payload.razao_social ?? null, razoesConhecidas);

  const avisos: string[] = [];
  if (!situacaoAtiva && situacao) {
    avisos.push(
      `Situacao cadastral na Receita Federal: ${situacao} (nao ativa); confirmar a regularidade cadastral antes da emissao.`
    );
  }
  if (divergencia === true) {
    avisos.push(
      "A razao social nos dados publicos da Receita Federal difere da razao social informada/cadastrada na base; conferir se se trata da mesma pessoa juridica (abreviacoes e grafias legadas podem divergir)."
    );
  }

  return {
    status: "VALIDADO",
    fonte,
    consultadoEm,
    razaoSocialReceita: payload.razao_social ?? null,
    situacaoCadastral: situacao,
    dataSituacaoCadastral: payload.data_situacao_cadastral ?? null,
    naturezaJuridica: payload.natureza_juridica ?? null,
    dataInicioAtividade: payload.data_inicio_atividade ?? null,
    divergenciaRazaoSocial: divergencia,
    exigeRevisaoManual: !situacaoAtiva && situacao !== null,
    avisos,
    ruleVersion: CNPJ_RECEITA_RULE_VERSION
  };
}

function resultadoIndisponivel(motivo: string): ReceitaValidacao {
  return {
    status: "INDISPONIVEL",
    fonte: `${env.CNPJ_RECEITA_PROVIDER_URL} (dados publicos do cadastro CNPJ/RFB)`,
    consultadoEm: new Date().toISOString(),
    razaoSocialReceita: null,
    situacaoCadastral: null,
    dataSituacaoCadastral: null,
    naturezaJuridica: null,
    dataInicioAtividade: null,
    divergenciaRazaoSocial: null,
    exigeRevisaoManual: false,
    avisos: [
      `Validacao do CNPJ na Receita Federal indisponivel no momento (${motivo}); o resultado desta consulta NAO considera a situacao cadastral na RFB.`
    ],
    ruleVersion: CNPJ_RECEITA_RULE_VERSION
  };
}

/**
 * Consulta CRUA ao provedor publico (com cache de 12h). Envia SOMENTE o CNPJ;
 * em log, so a mascara. Usada pela validacao informativa abaixo e pelo
 * espelho da emissao (domain/emissao), sem duplicar a chamada HTTP.
 */
export async function consultarProvedorPublico(cnpj: string): Promise<ResultadoProvedorPublico> {
  const agora = Date.now();
  const emCache = cache.get(cnpj);
  if (emCache && emCache.expiraEm > agora) {
    return emCache.payload === "NAO_ENCONTRADO"
      ? { status: "NAO_ENCONTRADO", consultadoEm: new Date(emCache.expiraEm - CACHE_TTL_MS).toISOString(), doCache: true }
      : { status: "ENCONTRADO", payload: emCache.payload, consultadoEm: new Date(emCache.expiraEm - CACHE_TTL_MS).toISOString(), doCache: true };
  }
  const consultadoEm = new Date(agora).toISOString();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.CNPJ_RECEITA_TIMEOUT_MS);
  try {
    const response = await fetch(`${env.CNPJ_RECEITA_PROVIDER_URL}/${cnpj}`, {
      signal: controller.signal,
      headers: {
        accept: "application/json",
        // Sem User-Agent o provedor (Cloudflare) responde 403 ao fetch do Node.
        "user-agent": "mvp-certidoes-etcm/0.1 (TCM-SP; validacao cadastral de CNPJ)"
      }
    });
    if (response.status === 404) {
      cache.set(cnpj, { expiraEm: agora + CACHE_TTL_MS, payload: "NAO_ENCONTRADO" });
      logger.info(`Validacao RFB: CNPJ ${maskCnpj(cnpj)} nao encontrado no cadastro publico.`);
      return { status: "NAO_ENCONTRADO", consultadoEm, doCache: false };
    }
    if (!response.ok) {
      logger.warn(`Validacao RFB indisponivel (HTTP ${response.status}) para CNPJ ${maskCnpj(cnpj)}.`);
      return { status: "INDISPONIVEL", motivo: `HTTP ${response.status}`, consultadoEm };
    }
    const payload = (await response.json()) as RespostaProvedor;
    cache.set(cnpj, { expiraEm: agora + CACHE_TTL_MS, payload });
    logger.info(`Validacao RFB concluida para CNPJ ${maskCnpj(cnpj)}.`);
    return { status: "ENCONTRADO", payload, consultadoEm, doCache: false };
  } catch (error) {
    const motivo = error instanceof Error && error.name === "AbortError" ? "timeout" : "erro de rede";
    logger.warn(`Validacao RFB falhou (${motivo}) para CNPJ ${maskCnpj(cnpj)}.`);
    return { status: "INDISPONIVEL", motivo, consultadoEm };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Consulta o provedor de dados publicos da RFB para um CNPJ ja normalizado
 * (14 digitos, DV valido — validacao estrutural e pre-requisito do chamador).
 */
export async function validarCnpjNaReceita(
  cnpj: string,
  razoesConhecidas: string[]
): Promise<ReceitaValidacao> {
  const r = await consultarProvedorPublico(cnpj);
  if (r.status === "INDISPONIVEL") return resultadoIndisponivel(r.motivo);
  return montarResultado(r.status === "NAO_ENCONTRADO" ? "NAO_ENCONTRADO" : r.payload, razoesConhecidas);
}

/** Limpa o cache (uso em testes). */
export function limparCacheReceita(): void {
  cache.clear();
}
