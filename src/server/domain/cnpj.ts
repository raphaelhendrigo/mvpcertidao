import crypto from "node:crypto";
import { LEGACY_KEY_ID, legacyHash, pseudonimizar } from "./pseudonimizacao";

/**
 * Identificacao de Pessoa Juridica pelo CNPJ.
 *
 * FORMATO APLICAVEL NO TEMPO (Fundamentacao Teorica, secao 2.5, p.11-12;
 * Receita Federal, IN RFB 2.229/2024): o CNPJ passa a admitir o formato
 * ALFANUMERICO nas NOVAS inscricoes - 12 posicoes de base alfanumericas
 * (A-Z e 0-9) + 2 digitos verificadores que permanecem NUMERICOS. O
 * cronograma oficial consultado em 21/07/2026 preve producao em 27/07/2026 e
 * o primeiro identificador alfanumerico em 31/07/2026. Os CNPJs numericos
 * existentes CONTINUAM validos e coexistem com os alfanumericos.
 *
 * Consequencia tecnica registrada na fundamentacao: "regras exclusivamente
 * numericas se tornarao insuficientes para novos cadastros. O perfilamento e
 * a validacao precisam considerar o formato aplicavel no tempo, SEM modificar
 * identificadores historicos validos." Por isso:
 * - a validacao aceita numerico (14 digitos) E alfanumerico (12 alfanum. + 2
 *   digitos), preservando exatamente o resultado anterior para os numericos;
 * - o calculo do digito verificador usa o valor RFB de cada caractere
 *   (codigo ASCII - 48: '0'..'9' => 0..9, 'A'..'Z' => 17..42), que coincide
 *   com o valor numerico simples quando o caractere e um digito;
 * - `cnpjFormato` classifica o identificador para que a UI/queries possam
 *   avisar sobre o formato sem alterar o dado historico.
 */

/** Valor RFB do caractere no calculo do DV do CNPJ (ASCII - 48). */
function valorCaractereCnpj(caractere: string): number {
  return caractere.charCodeAt(0) - 48;
}

export function normalizeCnpj(input: string): string {
  // Remove mascara/espacos e mantem apenas caracteres validos de CNPJ:
  // digitos e, no formato alfanumerico da RFB, letras A-Z (maiusculas).
  // Para um CNPJ numerico mascarado o resultado e identico ao anterior.
  return input.toUpperCase().replace(/[^0-9A-Z]/g, "");
}

/**
 * Identificador da pessoa juridica para a certidao de "nao consta como
 * interessado". Matriz e filiais compartilham as oito primeiras posicoes e,
 * por decisao da Coordenadoria Processual, devem ser pesquisadas em conjunto.
 */
export function cnpjRaiz(input: string): string {
  return normalizeCnpj(input).slice(0, 8);
}

export type CnpjFormato = "NUMERICO" | "ALFANUMERICO";

/**
 * Classifica o formato do identificador ja normalizado. NUMERICO = 14
 * digitos (padrao historico); ALFANUMERICO = qualquer CNPJ valido com pelo
 * menos uma letra na base (novo padrao RFB a partir de 31/07/2026).
 */
export function cnpjFormato(input: string): CnpjFormato {
  return /^\d{14}$/.test(normalizeCnpj(input)) ? "NUMERICO" : "ALFANUMERICO";
}

function digitosVerificadores(base12: string): string {
  const calcDigit = (base: string, weights: number[]): number => {
    const sum = base
      .split("")
      .reduce((acc, caractere, index) => acc + valorCaractereCnpj(caractere) * weights[index], 0);
    const mod = sum % 11;
    return mod < 2 ? 0 : 11 - mod;
  };

  const firstDigit = calcDigit(base12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const secondDigit = calcDigit(base12 + firstDigit, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${firstDigit}${secondDigit}`;
}

/** CNPJ completo a partir das 12 posições de base (numéricas ou alfanuméricas). */
export function completarCnpj(base12: string): string {
  const base = normalizeCnpj(base12);
  if (!/^[0-9A-Z]{12}$/.test(base)) throw new Error("Base de CNPJ deve ter 12 caracteres A-Z/0-9.");
  return base + digitosVerificadores(base);
}

export function isValidCnpj(input: string): boolean {
  const cnpj = normalizeCnpj(input);
  // 14 posicoes: base alfanumerica (12, A-Z ou 0-9) + DV numerico (2).
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(cnpj)) return false;
  // Sequencia de um unico caractere repetido permanece invalida.
  if (/^(.)\1{13}$/.test(cnpj)) return false;
  return cnpj.endsWith(digitosVerificadores(cnpj.slice(0, 12)));
}

export function maskCnpj(input: string): string {
  const cnpj = normalizeCnpj(input).padStart(14, "*");
  const prefix = cnpj.slice(0, 2);
  const suffix = cnpj.slice(-2);
  return `${prefix}.***.***/****-${suffix}`;
}

/**
 * Pseudonimiza o CNPJ (ADR-021).
 *
 * COMPATIBILIDADE DELIBERADA: enquanto `HASH_KEY_ID` for `1` (padrao), o
 * resultado e BYTE A BYTE o esquema legado `SHA-256(salt:cnpj)` - nada muda na
 * base existente. Definir `HASH_KEY_ID` para outro valor ativa
 * `HMAC-SHA256(chave, cnpj)` com a era embutida (`v<id>:<hex>`).
 *
 * A troca NAO e automatica porque e irreversivel na pratica: o MVP nao guarda o
 * CNPJ original, entao hashes antigos nao podem ser recalculados. Ver ADR-021 sec.3.
 */
export function hashCnpj(input: string, salt: string, keyId: string = LEGACY_KEY_ID): string {
  const cnpj = normalizeCnpj(input);
  if (keyId === LEGACY_KEY_ID) {
    return legacyHash(cnpj, salt);
  }
  return pseudonimizar(cnpj, { keyId, chave: salt });
}

export function assertValidCnpj(input: string): string {
  const cnpj = normalizeCnpj(input);
  if (!isValidCnpj(cnpj)) {
    throw new Error("CNPJ invalido. Informe 14 caracteres validos (numerico ou alfanumerico da RFB).");
  }
  return cnpj;
}
