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
