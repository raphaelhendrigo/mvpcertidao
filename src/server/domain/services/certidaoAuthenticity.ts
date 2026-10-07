import crypto from "node:crypto";

export const CERTIDAO_VALIDADE_DIAS = 30;
export const CERTIDAO_AUTH_VERSION = 1;

export type CertidaoAuthenticityPayload = {
  v: typeof CERTIDAO_AUTH_VERSION;
  codigoConsulta: string;
  modalidade: "NAO_HA_PROCESSO_AUTUADO";
  emitidaEm: string;
  validaAte: string;
  versaoRegra: string;
};

function assinatura(conteudo: string, segredo: string): string {
  return crypto.createHmac("sha256", segredo).update(conteudo).digest("base64url");
}

export function calcularValidaAte(emitidaEm: string): string {
  const data = new Date(emitidaEm);
  data.setUTCDate(data.getUTCDate() + CERTIDAO_VALIDADE_DIAS);
  return data.toISOString();
}

export function criarTokenAutenticidade(
  payload: Omit<CertidaoAuthenticityPayload, "v">,
  segredo: string
): string {
  const corpo = Buffer.from(JSON.stringify({ v: CERTIDAO_AUTH_VERSION, ...payload }), "utf8").toString("base64url");
  return `${corpo}.${assinatura(corpo, segredo)}`;
}

export function verificarTokenAutenticidade(
  token: string,
  segredo: string,
  agora = new Date()
): { autentica: boolean; expirada: boolean; dados: CertidaoAuthenticityPayload | null } {
  const [corpo, recebida, extra] = token.split(".");
  if (!corpo || !recebida || extra) return { autentica: false, expirada: false, dados: null };

  const esperada = assinatura(corpo, segredo);
  const a = Buffer.from(recebida);
  const b = Buffer.from(esperada);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { autentica: false, expirada: false, dados: null };
  }

  try {
    const dados = JSON.parse(Buffer.from(corpo, "base64url").toString("utf8")) as Partial<CertidaoAuthenticityPayload>;
    if (
      dados.v !== CERTIDAO_AUTH_VERSION ||
      dados.modalidade !== "NAO_HA_PROCESSO_AUTUADO" ||
      typeof dados.codigoConsulta !== "string" ||
      typeof dados.emitidaEm !== "string" ||
      typeof dados.validaAte !== "string" ||
      typeof dados.versaoRegra !== "string" ||
      Number.isNaN(new Date(dados.emitidaEm).getTime()) ||
      Number.isNaN(new Date(dados.validaAte).getTime())
    ) {
      return { autentica: false, expirada: false, dados: null };
    }
    return {
      autentica: true,
      expirada: agora.getTime() > new Date(dados.validaAte).getTime(),
      dados: dados as CertidaoAuthenticityPayload
    };
  } catch {
    return { autentica: false, expirada: false, dados: null };
  }
}

// ---------------------------------------------------------------------------
// v2 — EMISSÃO POR CNPJ (ADR-025). O token diz a NATUREZA do documento:
// MINUTA (padrão: sujeita a conferência e assinatura da Coordenadoria
// Processual, sem validade de certidão) ou CERTIDAO (só com validade oficial
// autorizada e registrada). A verificação de uma minuta responde "minuta, não
// certidão" — nunca "documento autêntico".
// ---------------------------------------------------------------------------

export const TOKEN_EMISSAO_VERSAO = 2;

export type NaturezaDocumentoEmissao = "MINUTA" | "CERTIDAO";

export type TokenEmissaoPayload = {
  v: typeof TOKEN_EMISSAO_VERSAO;
  natureza: NaturezaDocumentoEmissao;
  numero: string;
  pedido: string;
  modalidade: "NAO_HA_PROCESSO_AUTUADO";
  emitidaEm: string;
  validaAte: string;
  versaoRegra: string;
};

export function criarTokenEmissao(payload: Omit<TokenEmissaoPayload, "v">, segredo: string): string {
  const corpo = Buffer.from(JSON.stringify({ v: TOKEN_EMISSAO_VERSAO, ...payload }), "utf8").toString("base64url");
  return `${corpo}.${assinatura(corpo, segredo)}`;
}

export type VerificacaoEmissao = {
  autentica: boolean;
  expirada: boolean;
  natureza: NaturezaDocumentoEmissao | null;
  dados: TokenEmissaoPayload | null;
  mensagem: string;
};

export const MENSAGEM_VERIFICACAO_MINUTA =
  "Minuta, nao certidao: documento de trabalho sujeito a conferencia e assinatura da Coordenadoria Processual. Nao tem validade como certidao.";

export function verificarTokenEmissao(token: string, segredo: string, agora = new Date()): VerificacaoEmissao {
  const invalido: VerificacaoEmissao = { autentica: false, expirada: false, natureza: null, dados: null, mensagem: "Codigo de verificacao invalido." };
  const [corpo, recebida, extra] = token.split(".");
  if (!corpo || !recebida || extra) return invalido;
  const esperada = assinatura(corpo, segredo);
  const a = Buffer.from(recebida);
  const b = Buffer.from(esperada);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return invalido;
  try {
    const d = JSON.parse(Buffer.from(corpo, "base64url").toString("utf8")) as Partial<TokenEmissaoPayload>;
    if (
      d.v !== TOKEN_EMISSAO_VERSAO ||
      (d.natureza !== "MINUTA" && d.natureza !== "CERTIDAO") ||
      d.modalidade !== "NAO_HA_PROCESSO_AUTUADO" ||
      typeof d.numero !== "string" ||
      typeof d.pedido !== "string" ||
      typeof d.versaoRegra !== "string" ||
      Number.isNaN(new Date(d.emitidaEm ?? "").getTime()) ||
      Number.isNaN(new Date(d.validaAte ?? "").getTime())
    ) {
      return invalido;
    }
    const dados = d as TokenEmissaoPayload;
    const expirada = agora.getTime() > new Date(dados.validaAte).getTime();
    const mensagem =
      dados.natureza === "MINUTA"
        ? MENSAGEM_VERIFICACAO_MINUTA
        : expirada
          ? "Certidao autentica, mas com validade expirada."
          : "Certidao autentica e dentro do prazo de validade.";
    return { autentica: true, expirada, natureza: dados.natureza, dados, mensagem };
  } catch {
    return invalido;
  }
}
