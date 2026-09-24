/**
 * SUPERFÍCIE HTTP DO PILOTO REAL — o mínimo, e nada em cache.
 *
 * Com dados reais na mesa, cada rota que existe e não é necessária é uma porta
 * a mais. No piloto a API responde SÓ a:
 *
 *   - autenticação (`/api/auth/*`) — login, troca de senha, sessão;
 *   - curadoria (`/api/curadoria/*`) — fila, decisão, publicação na camada do
 *     piloto, provisionamento dos servidores;
 *   - piloto (`/api/piloto/*`) — faixa, situação, ficha, simulação;
 *   - trilha de auditoria do administrador (`/api/audit`).
 *
 * Todo o resto da API é recusado com código próprio — inclusive consulta de
 * CNPJ, lote, dashboard, saneamento e EXPORTAÇÃO (as rotas de exportação estão
 * fora desta lista; `PILOTO_EXPORTACAO_HABILITADA` fica `false` no manifesto).
 * A emissão pública de certidão recebe um código específico, para a tela
 * explicar que ela não existe neste ambiente.
 *
 * Cabeçalhos: `no-store` em toda resposta de API e em toda página (não em
 * `/assets/`, que são o bundle estático e não carregam dado).
 *
 * Módulo PURO (decisão), aplicado por hooks em `app.ts`.
 */

export const PREFIXOS_API_DO_PILOTO = ["/api/auth/", "/api/curadoria/", "/api/piloto/", "/api/audit"] as const;

export type DecisaoRota =
  | { permitida: true }
  | { permitida: false; status: number; codigo: string; mensagem: string };

export function caminhoDe(url: string): string {
  const semQuery = url.split("?")[0] ?? "";
  return semQuery.replace(/\/{2,}/g, "/");
}

export function decidirRotaNoPiloto(url: string): DecisaoRota {
  const caminho = caminhoDe(url);
  if (!caminho.startsWith("/api/") && caminho !== "/api") return { permitida: true };
  if (caminho.startsWith("/api/public/certidoes")) {
    return {
      permitida: false,
      status: 403,
      codigo: "EMISSAO_DESABILITADA_NO_PILOTO",
      mensagem:
        "Este e o PILOTO com dados reais em snapshot: a emissao de certidao nao existe aqui. " +
        "A certidao oficial continua sendo emitida so pelo servico oficial."
    };
  }
  if (PREFIXOS_API_DO_PILOTO.some((p) => caminho === p.replace(/\/$/, "") || caminho.startsWith(p))) {
    return { permitida: true };
  }
  return {
    permitida: false,
    status: 403,
    codigo: "PILOTO_ROTA_DESABILITADA",
    mensagem: "Funcionalidade desabilitada no piloto real restrito (so curadoria, autenticacao e auditoria)."
  };
}

export function cabecalhosDoPiloto(url: string): Record<string, string> {
  const caminho = caminhoDe(url);
  const base: Record<string, string> = {
    "X-Robots-Tag": "noindex, nofollow",
    "X-MVP-Ambiente": "piloto-real-snapshot"
  };
  if (caminho.startsWith("/assets/")) return base;
  // `Cache-Control: no-store` basta nos navegadores atuais; o cabecalho HTTP/1.0
  // equivalente fica de fora (o detector de dialeto SQL o confunde com a diretiva do SQLite).
  return { ...base, "Cache-Control": "no-store, max-age=0", Expires: "0" };
}
