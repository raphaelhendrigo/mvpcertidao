/**
 * ENDURECIMENTO DA SUPERFÍCIE WEB (Fase 10).
 *
 * Reúne, em módulo puro e testável, as decisões que antes estavam implícitas em
 * `app.ts`: política de CSP, limites de taxa por tipo de rota e validação de
 * origem para requisições mutáveis (CSRF).
 *
 * Módulo PURO: monta configurações e decide; não registra plugin nem faz I/O.
 */

export type CspDirectives = Record<string, string[]>;

/**
 * Content-Security-Policy do MVP.
 *
 * O cliente é um bundle React gerado pelo Vite: os scripts saem como arquivos
 * externos com `src`, então `script-src 'self'` basta e **não** é preciso
 * `'unsafe-inline'` nem `'unsafe-eval'` para script — os dois vetores clássicos
 * de XSS ficam fechados.
 *
 * `style-src` mantém `'unsafe-inline'` por uma razão concreta: React aplica
 * estilos via atributo `style=`, e bloqueá-los quebraria a interface. O risco
 * residual de CSS injection é muito menor que o de script, e a alternativa
 * (nonce por requisição em cada atributo) não é praticável aqui. Registrado
 * como limitação consciente.
 */
export function buildCspDirectives(): CspDirectives {
  return {
    "default-src": ["'self'"],
    "base-uri": ["'self'"],
    "object-src": ["'none'"],
    "frame-ancestors": ["'none'"], // impede clickjacking
    "form-action": ["'self'"],
    "script-src": ["'self'"], // sem unsafe-inline e sem unsafe-eval
    "style-src": ["'self'", "'unsafe-inline'"], // atributos style do React
    "img-src": ["'self'", "data:"],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'"],
    "manifest-src": ["'self'"],
    "worker-src": ["'self'"],
    // Bloqueia handlers inline em atributo (onclick=...), outro vetor de XSS.
    "script-src-attr": ["'none'"]
  };
}

/**
 * Diretivas do helmet que precisam ser DESLIGADAS explicitamente.
 *
 * `upgrade-insecure-requests` entra por padrão no helmet e manda o navegador
 * trocar `http://` por `https://` nas subrequisições. O MVP é servido em HTTP
 * (`http://10.20.1.214:8081`), então isso faria o navegador buscar os assets em
 * HTTPS numa porta que não fala TLS — a interface quebraria, embora um `curl`
 * (que não aplica CSP) continuasse passando.
 *
 * **Reativar quando o MVP passar a ser servido por HTTPS.**
 */
export const DIRETIVAS_DESLIGADAS = { upgradeInsecureRequests: null } as const;

/** Serializa as diretivas para conferência em teste e documentação. */
export function cspToString(directives: CspDirectives): string {
  return Object.entries(directives)
    .map(([nome, valores]) => `${nome} ${valores.join(" ")}`)
    .join("; ");
}

// ---------------------------------------------------------------------------
// Limites de taxa
// ---------------------------------------------------------------------------

export type RateLimitConfig = { max: number; timeWindow: string };

/**
 * Limites por natureza da rota. O limite global não serve para tudo:
 *   - LOGIN é alvo de força bruta ⇒ limite baixo por janela curta;
 *   - a CONSULTA PÚBLICA é anônima e serve de vetor de enumeração ⇒ o mais
 *     restritivo, já que não há usuário para responsabilizar;
 *   - rotas AUTENTICADAS podem ser mais generosas: há identidade e auditoria.
 */
function inteiroDoAmbiente(nome: string, padrao: number): number {
  const bruto = process.env[nome];
  const n = Number.parseInt(bruto ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : padrao;
}

export const LIMITE_LOGIN: RateLimitConfig = {
  max: inteiroDoAmbiente("RATE_LIMIT_LOGIN_MAX", 5),
  timeWindow: "5 minutes"
};
export const LIMITE_PUBLICO: RateLimitConfig = {
  max: inteiroDoAmbiente("RATE_LIMIT_PUBLIC_MAX", 20),
  timeWindow: "10 minutes"
};

/**
 * Chave do limitador.
 *
 * DEFEITO CORRIGIDO: a chave usava `request.user?.id`, mas `@fastify/rate-limit`
 * roda em `onRequest` e o usuário só era resolvido depois, em `preHandler` —
 * logo `user` era SEMPRE `undefined` e a chave caía em `anon:<ip>`. O limite
 * "por usuário" nunca existiu. Agora o usuário é resolvido em `onRequest`,
 * ANTES do limitador, e esta função passa a receber o valor de fato.
 *
 * Sem usuário, cai no IP — e é por isso que `trustProxy` importa: com confiança
 * indevida em `X-Forwarded-For`, o cliente escolhe o próprio IP e escapa do limite.
 */
export function rateLimitKey(userId: number | string | undefined, ip: string): string {
  return userId === undefined || userId === null || userId === "" ? `anon:${ip}` : `user:${userId}`;
}

// ---------------------------------------------------------------------------
// CSRF — validação de origem
// ---------------------------------------------------------------------------

export const METODOS_MUTAVEIS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export type ChecagemOrigem = {
  method: string;
  origin?: string;
  referer?: string;
  /** Requisição traz cookie de sessão? Sem sessão não há CSRF a explorar. */
  temCookieSessao: boolean;
};

export type ResultadoOrigem = { permitido: boolean; motivo: string };

/**
 * Valida Origin/Referer em requisições mutáveis autenticadas por cookie.
 *
 * `SameSite` sozinho não basta: o atributo é aplicado pelo navegador e há
 * situações em que não protege (navegadores antigos, `SameSite=Lax` com
 * navegação de topo, e qualquer cliente que não seja navegador). A verificação
 * de origem no servidor é a defesa que não depende do cliente.
 *
 * Regras:
 *   - método não mutável ⇒ irrelevante;
 *   - sem cookie de sessão ⇒ não há o que sequestrar;
 *   - com cookie: exige Origin (ou, na falta dele, Referer) na allowlist.
 *     Ausência de ambos é RECUSADA — é o caso do formulário forjado clássico.
 */
export function validarOrigem(check: ChecagemOrigem, origensPermitidas: string[]): ResultadoOrigem {
  if (!METODOS_MUTAVEIS.has(check.method.toUpperCase())) {
    return { permitido: true, motivo: "metodo nao mutavel" };
  }
  if (!check.temCookieSessao) {
    return { permitido: true, motivo: "sem cookie de sessao: sem risco de CSRF" };
  }

  const permitidas = origensPermitidas.map((o) => o.trim().replace(/\/$/, "")).filter((o) => o !== "");

  const origem = (check.origin ?? "").trim().replace(/\/$/, "");
  if (origem !== "") {
    return permitidas.includes(origem)
      ? { permitido: true, motivo: "Origin na allowlist" }
      : { permitido: false, motivo: "Origin fora da allowlist" };
  }

  const referer = (check.referer ?? "").trim();
  if (referer !== "") {
    let base = "";
    try {
      const u = new URL(referer);
      base = `${u.protocol}//${u.host}`;
    } catch {
      return { permitido: false, motivo: "Referer malformado" };
    }
    return permitidas.includes(base)
      ? { permitido: true, motivo: "Referer na allowlist" }
      : { permitido: false, motivo: "Referer fora da allowlist" };
  }

  return { permitido: false, motivo: "requisicao mutavel autenticada sem Origin nem Referer" };
}
