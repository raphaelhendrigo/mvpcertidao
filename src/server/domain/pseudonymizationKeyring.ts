/**
 * CHAVEIRO DE PSEUDONIMIZAÇÃO (ADR-021, Fase 7).
 *
 * PROBLEMA que isto resolve: o comparador anterior conhecia exatamente duas
 * eras — o legado (`SHA-256(sal:cnpj)`) e a chave HMAC *corrente*. Depois de uma
 * SEGUNDA rotação, os hashes gerados pela primeira era HMAC deixariam de ser
 * verificáveis: `correspondeAoHash` compararia com a chave nova e devolveria
 * `false` **silenciosamente**, como se o CNPJ não correspondesse. Um falso
 * negativo silencioso em pseudônimo é o pior resultado possível — a consulta
 * simplesmente "não acha" o registro e ninguém percebe.
 *
 * O chaveiro admite N eras: uma ATIVA (a única que gera hashes novos) e as
 * demais apenas para VERIFICAÇÃO, até o reprocessamento autorizado.
 *
 * Regras não negociáveis:
 *   - a chave é escolhida pelo `key_id` presente no hash, nunca por tentativa;
 *   - chave desconhecida devolve estado EXPLÍCITO, nunca `false` disfarçado;
 *   - jamais há fallback para a chave ativa;
 *   - comparação em tempo constante;
 *   - nada de chave em log, em erro ou no banco.
 */

import crypto from "node:crypto";
import { LEGACY_KEY_ID, formatHash, hmacHash, legacyHash, parseHash } from "./pseudonimizacao";

/** Tamanho mínimo de material aleatório para uma chave HMAC (256 bits). */
export const TAMANHO_MINIMO_CHAVE = 32;

export type SecretKey = {
  /** Material secreto. NUNCA registrar, imprimir ou serializar. */
  readonly material: string;
  /** Só a chave ativa gera hashes novos; as demais apenas verificam. */
  readonly somenteVerificacao: boolean;
};

export type PseudonymizationKeyring = {
  activeKeyId: string;
  keys: Record<string, SecretKey>;
  /** Eras mantidas apenas para verificar dados antigos. */
  verificationOnlyKeyIds: string[];
};

export type ResultadoVerificacao =
  | { situacao: "corresponde"; keyId: string }
  | { situacao: "nao_corresponde"; keyId: string }
  | { situacao: "hash_invalido" }
  /** A era do hash não está no chaveiro: NÃO é "não corresponde". */
  | { situacao: "era_desconhecida"; keyId: string };

/**
 * Monta o chaveiro a partir do ambiente.
 *
 * `AUDIT_HASH_SALT` é a chave da era ativa. Eras anteriores entram por
 * `HASH_KEYS_JSON` (mapa `{ "<key_id>": "<material>" }`) — mantido fora do
 * código e fora do banco. A era legada (`1`) é sempre verificável enquanto o
 * reprocessamento não for autorizado.
 */
export function construirChaveiro(params: {
  activeKeyId: string;
  activeKeyMaterial: string;
  /** JSON com eras antigas: `{"2":"...","3":"..."}`. Opcional. */
  chavesAnterioresJson?: string;
}): PseudonymizationKeyring {
  const keys: Record<string, SecretKey> = {};
  const verificationOnlyKeyIds: string[] = [];

  if (params.chavesAnterioresJson && params.chavesAnterioresJson.trim() !== "") {
    let bruto: unknown;
    try {
      bruto = JSON.parse(params.chavesAnterioresJson);
    } catch {
      // Não inclui o conteúdo na mensagem: ele É material secreto.
      throw new Error("HASH_KEYS_JSON invalido: nao e JSON. Nenhum valor foi registrado.");
    }
    if (typeof bruto !== "object" || bruto === null || Array.isArray(bruto)) {
      throw new Error("HASH_KEYS_JSON invalido: esperado um objeto {key_id: material}.");
    }
    for (const [keyId, material] of Object.entries(bruto as Record<string, unknown>)) {
      if (typeof material !== "string" || material.length < TAMANHO_MINIMO_CHAVE) {
        throw new Error(
          `HASH_KEYS_JSON: a era '${keyId}' tem material menor que ${TAMANHO_MINIMO_CHAVE} caracteres.`
        );
      }
      if (keyId === params.activeKeyId) continue; // a ativa vem do campo próprio
      keys[keyId] = { material, somenteVerificacao: true };
      verificationOnlyKeyIds.push(keyId);
    }
  }

  keys[params.activeKeyId] = { material: params.activeKeyMaterial, somenteVerificacao: false };

  return { activeKeyId: params.activeKeyId, keys, verificationOnlyKeyIds };
}

/**
 * Valida o chaveiro para GERAÇÃO de hashes novos.
 *
 * A era legada (`1`) é exceção: seu "material" é o sal antigo, que não atende ao
 * mínimo de entropia — é justamente por isso que ela está sendo abandonada.
 */
export function assertChaveiroAptoParaGerar(chaveiro: PseudonymizationKeyring): void {
  const ativa = chaveiro.keys[chaveiro.activeKeyId];
  if (!ativa) {
    throw new Error(`Chaveiro invalido: a era ativa '${chaveiro.activeKeyId}' nao tem chave.`);
  }
  if (ativa.somenteVerificacao) {
    throw new Error(`Chaveiro invalido: a era ativa '${chaveiro.activeKeyId}' esta marcada como somente verificacao.`);
  }
  if (chaveiro.activeKeyId === LEGACY_KEY_ID) {
    // Compatibilidade deliberada: a era legada segue ativa até o reprocessamento.
    return;
  }
  if (ativa.material.length < TAMANHO_MINIMO_CHAVE) {
    throw new Error(
      `Chave da era ativa '${chaveiro.activeKeyId}' tem menos de ${TAMANHO_MINIMO_CHAVE} caracteres. ` +
        "Gere material aleatorio novo; nao reutilize senha nem SESSION_SECRET."
    );
  }
}

/** Gera o pseudônimo com a era ATIVA. Nunca usa era de verificação. */
export function pseudonimizarComChaveiro(
  valorNormalizado: string,
  chaveiro: PseudonymizationKeyring
): string {
  assertChaveiroAptoParaGerar(chaveiro);
  const ativa = chaveiro.keys[chaveiro.activeKeyId];
  if (chaveiro.activeKeyId === LEGACY_KEY_ID) {
    // Formato legado preservado byte a byte enquanto a era 1 estiver ativa.
    return legacyHash(valorNormalizado, ativa.material);
  }
  return formatHash(chaveiro.activeKeyId, hmacHash(valorNormalizado, ativa.material));
}

function iguaisEmTempoConstante(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifica um hash de QUALQUER era presente no chaveiro.
 *
 * Distingue explicitamente `nao_corresponde` de `era_desconhecida`: no segundo
 * caso o dado pode até corresponder, mas não há chave para provar — tratar isso
 * como "não corresponde" produziria falso negativo silencioso.
 */
export function verificarComChaveiro(
  valorNormalizado: string,
  hashPersistido: string,
  chaveiro: PseudonymizationKeyring
): ResultadoVerificacao {
  const alvo = parseHash(hashPersistido);
  if (!alvo) return { situacao: "hash_invalido" };

  const chave = chaveiro.keys[alvo.keyId];
  if (!chave) return { situacao: "era_desconhecida", keyId: alvo.keyId };

  const calculado = alvo.legado
    ? legacyHash(valorNormalizado, chave.material)
    : hmacHash(valorNormalizado, chave.material);

  return iguaisEmTempoConstante(calculado, alvo.digest)
    ? { situacao: "corresponde", keyId: alvo.keyId }
    : { situacao: "nao_corresponde", keyId: alvo.keyId };
}

/** Eras presentes no chaveiro, para diagnóstico. NUNCA inclui material. */
export function inventarioDeEras(chaveiro: PseudonymizationKeyring): Array<{
  keyId: string;
  ativa: boolean;
  somenteVerificacao: boolean;
  legado: boolean;
}> {
  return Object.entries(chaveiro.keys)
    .map(([keyId, chave]) => ({
      keyId,
      ativa: keyId === chaveiro.activeKeyId,
      somenteVerificacao: chave.somenteVerificacao,
      legado: keyId === LEGACY_KEY_ID
    }))
    .sort((a, b) => a.keyId.localeCompare(b.keyId));
}
