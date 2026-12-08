import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { criarFiltroIps, normalizarIp, registrarFiltroIps } from "./ipsPermitidos";

describe("PILOTO_IPS_PERMITIDOS", () => {
  it("lista vazia: sem filtro (comportamento atual)", () => {
    expect(criarFiltroIps("")).toBeNull();
    expect(criarFiltroIps(" , ")).toBeNull();
  });

  it("IP exato e CIDR, IPv4 e IPv6; loopback sempre permitido; mapeado IPv4 normalizado", () => {
    const ok = criarFiltroIps("10.20.1.214, 10.30.0.0/16, fd00::/8")!;
    expect(ok("10.20.1.214")).toBe(true);
    expect(ok("10.20.1.215")).toBe(false);
    expect(ok("10.30.255.1")).toBe(true);
    expect(ok("10.31.0.1")).toBe(false);
    expect(ok("fd12::1")).toBe(true);
    expect(ok("2001:db8::1")).toBe(false);
    expect(ok("127.0.0.1")).toBe(true);
    expect(ok("::1")).toBe(true);
    expect(ok("::ffff:10.20.1.214")).toBe(true);
    expect(normalizarIp("::ffff:10.0.0.1")).toBe("10.0.0.1");
    expect(ok("nao-e-ip")).toBe(false);
  });

  it("item invalido derruba a partida (falha fechada)", () => {
    for (const ruim of ["10.0.0.0/33", "10.0.0.300", "intranet", "10.0.0.0/8/1", "::1/200"]) {
      expect(() => criarFiltroIps(ruim)).toThrow(/PILOTO_IPS_PERMITIDOS/);
    }
  });

  it("aplicado antes de qualquer rota: origem fora da lista recebe 403 e a rota nao executa", async () => {
    const app = Fastify();
    let executou = 0;
    const recusados: string[] = [];
    expect(registrarFiltroIps(app, "10.20.1.214", (ip) => recusados.push(ip))).toBe(1);
    app.get("/health", async () => { executou++; return { ok: true }; });
    const fora = await app.inject({ method: "GET", url: "/health", remoteAddress: "10.99.0.1" });
    expect([fora.statusCode, fora.json().error.code, executou, recusados]).toEqual([403, "IP_NAO_PERMITIDO", 0, ["10.99.0.1"]]);
    const dentro = await app.inject({ method: "GET", url: "/health", remoteAddress: "10.20.1.214" });
    expect([dentro.statusCode, executou]).toEqual([200, 1]);
    const local = await app.inject({ method: "GET", url: "/health", remoteAddress: "127.0.0.1" });
    expect(local.statusCode).toBe(200);
    await app.close();
    const semFiltro = Fastify();
    expect(registrarFiltroIps(semFiltro, "")).toBe(0);
    await semFiltro.close();
  });
});
