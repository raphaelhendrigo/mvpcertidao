/**
 * GUARDA GLOBAL DE TROCA DE SENHA (ADR-024).
 *
 * A interface já mostra a troca como porta, mas a interface não é fronteira de
 * segurança: com a senha provisória (conhecida por quem provisionou), uma
 * chamada direta à API alcançaria dados e mutações. Aqui o SERVIDOR decide:
 * conta autenticada com `deveTrocarSenha` só alcança o mínimo para trocar a
 * senha ou sair. O resto da API responde 403 `TROCA_SENHA_PENDENTE`.
 *
 * Fora de `/api/` (SPA, assets, /health, /version) nada muda: a tela de troca
 * precisa carregar. Rotas públicas de emissão também passam: não dependem de
 * conta e não podem quebrar porque o navegador tem um cookie pendente.
 */
import type { FastifyInstance } from "fastify";

const PERMITIDAS = new Set([
  "GET /api/auth/me",
  "POST /api/auth/senha",
  "POST /api/auth/logout",
  "POST /api/auth/login",
  // Faixa do piloto: metadados do snapshot, sem dado cadastral; envolve a tela de troca.
  "GET /api/piloto/banner"
]);

export function permitidaComSenhaPendente(metodo: string, url: string): boolean {
  const caminho = url.split("?")[0].replace(/\/+$/, "") || "/";
  if (!caminho.startsWith("/api/")) return true;
  if (caminho.startsWith("/api/public/")) return true;
  return PERMITIDAS.has(`${metodo.toUpperCase()} ${caminho}`);
}

export function registrarGuardaTrocaSenha(app: FastifyInstance): void {
  app.addHook("onRequest", async (request, reply) => {
    if (!request.user?.deveTrocarSenha) return;
    if (permitidaComSenhaPendente(request.method, request.url)) return;
    request.auditContext = { action: "troca_senha_pendente_recusada" };
    return reply.status(403).send({
      error: { code: "TROCA_SENHA_PENDENTE", message: "Troque a senha provisoria antes de usar o sistema." }
    });
  });
}
