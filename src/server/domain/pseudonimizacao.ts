/**
 * PSEUDONIMIZAÇÃO DE IDENTIFICADORES COM CHAVE VERSIONADA (ADR-021).
 *
 * Substitui `SHA-256(salt + ":" + cnpj)` por **HMAC-SHA256(chave, cnpj)** com
 * `key_id` embutido no valor persistido.
 *
 * Por que mudou: o sal esteve presente em um pacote compartilhado
 * (`docs/seguranca/INCIDENTE_EMPACOTAMENTO_2026_07_25.md`). Com o sal conhecido,
 * o CNPJ — que tem espaço ENUMERÁVEL e dígitos verificadores determinísticos —
 * é revertido por força bruta em tempo trivial, e o hash deixa de pseudonimizar.
 *
 * O que HMAC resolve e o que NÃO resolve:
 *   - resolve: construção correta para uso com material secreto (não sofre dos
 *     problemas de `hash(segredo || dado)`) e chave gerenciável/rotacionável;
 *   - NÃO resolve: quem tiver a chave continua conseguindo enumerar. Isso é
 *     inerente a pseudonimização de espaço pequeno. A proteção real permanece
 *     sendo minimização + controle de acesso + gestão da chave.
 *
 * FORMATO PERSISTIDO: `v<key_id>:<hex>`  (ex.: `v2:9f3a...`).
 * Valores SEM prefixo são LEGADOS (esquema `v1`, SHA-256 com sal).
 */

import crypto from "node:crypto";

/** Identificador da era legada (SHA-256 com sal). */
export const LEGACY_KEY_ID = "1";

const FORMATO = /^v([A-Za-z0-9_-]{1,32}):([0-9a-f]{64})$/;

export type HashIdentificado = {
  /** Era da chave que gerou o valor. `"1"` = legado. */
  keyId: string;
  /** Digest hexadecimal. */
  digest: string;
  /** true quando o valor veio sem prefixo (formato antigo). */
  legado: boolean;
};

/** Interpreta um hash persistido, aceitando o formato novo e o legado. */
export function parseHash(valor: string): HashIdentificado | null {
  const bruto = (valor ?? "").trim();
  if (bruto === "") return null;

  const m = FORMATO.exec(bruto);
  if (m) return { keyId: m[1], digest: m[2], legado: false };

  // Legado: 64 hex sem prefixo.
  if (/^[0-9a-f]{64}$/i.test(bruto)) {
    return { keyId: LEGACY_KEY_ID, digest: bruto.toLowerCase(), legado: true };
  }
  return null;
}

/** Monta o valor persistido a partir de era + digest. */
export function formatHash(keyId: string, digest: string): string {
  return `v${keyId}:${digest}`;
}

/** Esquema LEGADO, mantido apenas para reconhecer/comparar dados antigos. */
export function legacyHash(valorNormalizado: string, salt: string): string {
  return crypto.createHash("sha256").update(`${salt}:${valorNormalizado}`).digest("hex");
}

/** Esquema ATUAL: HMAC-SHA256 com a chave corrente. */
export function hmacHash(valorNormalizado: string, chave: string): string {
  return crypto.createHmac("sha256", chave).update(valorNormalizado).digest("hex");
}

export type ChaveDePseudonimizacao = {
  /** Era corrente (`HASH_KEY_ID`). */
  keyId: string;
  /** Material secreto corrente (`AUDIT_HASH_SALT`). NUNCA registrar/imprimir. */
  chave: string;
};

/**
 * Pseudonimiza um valor JÁ NORMALIZADO, no formato versionado.
 * O chamador é responsável pela normalização (ex.: `normalizeCnpj`), para que a
 * mesma entidade produza sempre o mesmo pseudônimo.
 */
export function pseudonimizar(valorNormalizado: string, chave: ChaveDePseudonimizacao): string {
  return formatHash(chave.keyId, hmacHash(valorNormalizado, chave.chave));
}

/**
 * Compara um valor em claro com um hash persistido de QUALQUER era.
 *
 * Necessário durante a convivência (ADR-021 §4): a base tem hashes `v1` (legado)
 * e `v2+` (HMAC). Comparar com `===` contra o hash corrente daria FALSO para todo
 * registro antigo — silenciosamente.
 *
 * Usa comparação de tempo constante para não vazar informação por timing.
 */
export function correspondeAoHash(
  valorNormalizado: string,
  hashPersistido: string,
  chave: ChaveDePseudonimizacao,
  saltLegado: string
): boolean {
  const alvo = parseHash(hashPersistido);
  if (!alvo) return false;

  const calculado =
    alvo.keyId === LEGACY_KEY_ID && alvo.legado
      ? legacyHash(valorNormalizado, saltLegado)
      : hmacHash(valorNormalizado, chave.chave);

  // Só compara o que foi calculado para a MESMA era; eras diferentes não batem.
  if (!alvo.legado && alvo.keyId !== chave.keyId) return false;

  const a = Buffer.from(calculado, "hex");
  const b = Buffer.from(alvo.digest, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** true se o valor persistido pertence à era legada (candidato a reprocessamento). */
export function precisaReprocessar(hashPersistido: string): boolean {
  const h = parseHash(hashPersistido);
  return h === null ? false : h.legado;
}
