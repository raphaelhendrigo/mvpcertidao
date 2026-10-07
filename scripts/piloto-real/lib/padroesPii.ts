/**
 * PADRÕES GENÉRICOS da varredura de PII e as convenções SINTÉTICAS que não
 * contam como achado. Módulo puro (testado em padroesPii.test.ts).
 *
 * Não é achado:
 *   - sequência de 14 dígitos com DV inválido: não é CNPJ;
 *   - CNPJ numérico com raiz "99" (`cnpjSintetico(n, { numerico: true })` e as
 *     fixtures trocadas em 07/10/2026, conferidas ausentes da base RFB);
 *   - número de processo com ano 2099 (exemplo fictício) ou totalmente mascarado.
 *
 * O que continua achado: qualquer CNPJ com DV válido fora da convenção, CPF
 * formatado, processo com ano plausível e e-mail institucional. A camada de
 * VALORES REAIS (hashes, prévias e máscaras lidas do banco) não passa por aqui.
 */
import { isValidCnpj } from "../../../src/server/domain/cnpj";

export type PadraoPii = { categoria: string; re: RegExp; falsoPositivo?: (trecho: string) => boolean };

const cnpjNaoReal = (trecho: string): boolean => {
  const digitos = trecho.replace(/\D/g, "");
  return !isValidCnpj(digitos) || digitos.startsWith("99");
};

export const PADROES_PII: PadraoPii[] = [
  { categoria: "cnpj-formatado", re: /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, falsoPositivo: cnpjNaoReal },
  // `_` fora: carimbos de data em nomes de banco temporario (mvp_..._20260924081707) nao sao CNPJ.
  { categoria: "cnpj-14-digitos", re: /(?<![\d._])\d{14}(?![\d._])/g, falsoPositivo: cnpjNaoReal },
  { categoria: "cpf-formatado", re: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g },
  { categoria: "processo-etcm", re: /\b(?:TC|TCM|TCA)\s*\/?\s*\d{6}\s*\/\s*(\d{4})\b/gi, falsoPositivo: (t) => /2099\s*$/.test(t) },
  { categoria: "email-institucional", re: /\b[\w.+-]+@tcm\.sp\.gov\.br\b/gi }
];

/** Categorias com ocorrência real na linha (cada categoria conta uma vez por linha). */
export function categoriasNaLinha(linha: string): string[] {
  const r: string[] = [];
  for (const p of PADROES_PII) {
    for (const m of linha.matchAll(p.re)) {
      if (p.falsoPositivo?.(m[0])) continue;
      r.push(p.categoria);
      break;
    }
  }
  return r;
}
