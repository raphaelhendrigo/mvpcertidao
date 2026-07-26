/**
 * PONTO ÚNICO de pseudonimização da APLICAÇÃO (ADR-021, Fase 7).
 *
 * PROBLEMA que isto resolve: `hashCnpj` recebe a era (`keyId`) como parâmetro, e
 * 6 dos 7 pontos de chamada **não a passavam** — usavam o default legado. Numa
 * rotação de `HASH_KEY_ID`, a rota pública passaria a gravar `v2:...` enquanto
 * saneamento, feedback, classificação e certidão continuariam gravando hash
 * legado. A base ficaria com duas eras para a MESMA entidade, sem ninguém
 * perceber, e qualquer contagem por `cnpj_hash` passaria a contar em dobro.
 *
 * Agora existe **um** lugar que decide a era, lendo o ambiente. Nenhum serviço
 * deve chamar `hashCnpj` com sal/era à mão.
 */

import crypto from "node:crypto";
import { env } from "../config/env";
import { normalizeCnpj } from "./cnpj";
import { LEGACY_KEY_ID, formatHash, hmacHash, legacyHash } from "./pseudonimizacao";
import {
  construirChaveiro,
  inventarioDeEras,
  verificarComChaveiro,
  type PseudonymizationKeyring,
  type ResultadoVerificacao
} from "./pseudonymizationKeyring";

let chaveiroCache: PseudonymizationKeyring | null = null;

/** Chaveiro da aplicação, montado uma única vez a partir do ambiente. */
export function chaveiroDaAplicacao(): PseudonymizationKeyring {
  if (!chaveiroCache) {
    chaveiroCache = construirChaveiro({
      activeKeyId: env.HASH_KEY_ID,
      activeKeyMaterial: env.AUDIT_HASH_SALT,
      chavesAnterioresJson: env.HASH_KEYS_JSON
    });
  }
  return chaveiroCache;
}

/** Somente para testes: força a remontagem do chaveiro. */
export function __resetChaveiroForTests(): void {
  chaveiroCache = null;
}

/**
 * Pseudonimiza um CNPJ com a era ATIVA da aplicação.
 * Normaliza antes, para que máscara e caixa não gerem pseudônimos diferentes.
 */
export function pseudonimizarCnpj(cnpj: string): string {
  const normalizado = normalizeCnpj(cnpj);
  const keyId = env.HASH_KEY_ID;
  if (keyId === LEGACY_KEY_ID) {
    // Era legada ativa: formato preservado byte a byte (compatibilidade).
    return legacyHash(normalizado, env.AUDIT_HASH_SALT);
  }
  return formatHash(keyId, hmacHash(normalizado, env.AUDIT_HASH_SALT));
}

/**
 * Pseudonimiza a RAIZ do CNPJ (8 primeiras posições), usada para agrupar
 * filiais. Mesma era do CNPJ completo.
 */
export function pseudonimizarRaizCnpj(cnpj: string): string {
  return pseudonimizarCnpj(normalizeCnpj(cnpj).slice(0, 8));
}

/**
 * Pseudonimiza um NOME/razão social já normalizado.
 *
 * Namespace `nome:` separa o espaço do CNPJ — sem isso, um nome que coincidisse
 * com um identificador produziria o mesmo pseudônimo. A era acompanha a do CNPJ,
 * senão a rotação deixaria os hashes de nome órfãos.
 */
export function pseudonimizarNome(nomeNormalizado: string): string {
  const keyId = env.HASH_KEY_ID;
  if (keyId === LEGACY_KEY_ID) {
    return crypto.createHash("sha256").update(`${env.AUDIT_HASH_SALT}:nome:${nomeNormalizado}`).digest("hex");
  }
  return formatHash(keyId, hmacHash(`nome:${nomeNormalizado}`, env.AUDIT_HASH_SALT));
}

/** Verifica um CNPJ contra um hash persistido de QUALQUER era do chaveiro. */
export function verificarCnpj(cnpj: string, hashPersistido: string): ResultadoVerificacao {
  return verificarComChaveiro(normalizeCnpj(cnpj), hashPersistido, chaveiroDaAplicacao());
}

/** Eras configuradas, para diagnóstico. NUNCA inclui material de chave. */
export function inventarioDeErasDaAplicacao(): ReturnType<typeof inventarioDeEras> {
  return inventarioDeEras(chaveiroDaAplicacao());
}
