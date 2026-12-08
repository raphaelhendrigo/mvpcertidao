/**
 * LISTA DE IPs PERMITIDOS (`PILOTO_IPS_PERMITIDOS`).
 *
 * O piloto escuta em 0.0.0.0:8099 (configuração anterior; mudar o bind é
 * decisão do responsável). Esta opção permite restringir quem fala com o
 * servidor SEM mexer no bind: lista separada por vírgula de IPs e CIDRs
 * (IPv4/IPv6). Vazia = comportamento atual (qualquer origem).
 *
 *   - Loopback (127.0.0.0/8 e ::1) é sempre permitido: status, smoke e o
 *     operador local dependem dele.
 *   - Entrada inválida derruba a partida (falha fechada): ignorar um item mal
 *     escrito abriria o acesso que a lista pretendia fechar.
 *   - O IP é o do socket (`trustProxy=false` no piloto): X-Forwarded-For não
 *     entra.
 */
import net from "node:net";
import type { FastifyInstance } from "fastify";

export const CODIGO_IP_NAO_PERMITIDO = "IP_NAO_PERMITIDO";

/** `::ffff:10.0.0.1` → `10.0.0.1`. */
export function normalizarIp(ip: string): string {
  const s = ip.trim();
  const m = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(s);
  return m ? m[1] : s;
}

/** Devolve o verificador, ou `null` quando a lista está vazia (sem filtro). */
export function criarFiltroIps(lista: string): ((ip: string) => boolean) | null {
  const itens = lista.split(",").map((x) => x.trim()).filter(Boolean);
  if (itens.length === 0) return null;
  const permitidos = new net.BlockList();
  permitidos.addSubnet("127.0.0.0", 8, "ipv4");
  permitidos.addAddress("::1", "ipv6");
  for (const item of itens) {
    const [endereco, prefixo, sobra] = item.split("/");
    const tipo = net.isIPv4(endereco) ? "ipv4" : net.isIPv6(endereco) ? "ipv6" : null;
    const max = tipo === "ipv4" ? 32 : 128;
    if (!tipo || sobra !== undefined || (prefixo !== undefined && !/^\d{1,3}$/.test(prefixo)) || Number(prefixo ?? max) > max) {
      throw new Error(`PILOTO_IPS_PERMITIDOS: item invalido "${item}" (use IP ou CIDR, separados por virgula).`);
    }
    if (prefixo === undefined) permitidos.addAddress(endereco, tipo);
    else permitidos.addSubnet(endereco, Number(prefixo), tipo);
  }
  return (ip: string) => {
    const n = normalizarIp(ip);
    const tipo = net.isIPv4(n) ? "ipv4" : net.isIPv6(n) ? "ipv6" : null;
    return tipo !== null && permitidos.check(n, tipo);
  };
}

/**
 * Registra o filtro como hook `onRequest`. Chame ANTES de qualquer outro hook
 * ou rota. Devolve quantos itens a lista tem (0 = nada registrado).
 */
export function registrarFiltroIps(app: FastifyInstance, lista: string, aoRecusar?: (ip: string, metodo: string) => void): number {
  const permitido = criarFiltroIps(lista);
  if (!permitido) return 0;
  app.addHook("onRequest", async (request, reply) => {
    if (permitido(request.ip)) return;
    aoRecusar?.(request.ip, request.method);
    return reply.status(403).send({ error: { code: CODIGO_IP_NAO_PERMITIDO, message: "Origem de rede nao autorizada para este servidor." } });
  });
  return lista.split(",").filter((x) => x.trim()).length;
}
