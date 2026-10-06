import { describe, expect, it, vi } from "vitest";
import type { FonteIdentidadeLocal, UsuarioLocal } from "../../db/identidadeLocalRepository";
import { ACAO_BOOTSTRAP, ACAO_REDEFINICAO, REVISORES_PLENOS, VARIAVEL_SENHA_INICIAL, bootstrapRevisores, lerSenhaInicial, type DependenciasBootstrap } from "./bootstrapRevisores";
import { validarSenhaEscolhida } from "./provisionamento";

// Montada em tempo de execucao: o literal da provisoria real nao fica no repositorio.
const SENHA = ["TCM", "SANEADO"].join("");
const JUST = "Decisao do responsavel registrada na ADR-024 para fixture";

class LocalFalsa {
  usuarios: UsuarioLocal[] = []; hashes = new Map<number, string>(); sessoesEncerradas: number[] = []; escritas = 0; private id = 10;
  async buscarUsuarioPorUsername(u: string) { return this.usuarios.find(x => x.username === u) ?? null; }
  async buscarUsuarioPorId(id: number) { return this.usuarios.find(x => x.id === id) ?? null; }
  async criarUsuario(i: { username: string; passwordHash: string; role: UsuarioLocal["role"]; canViewFullCnpj: boolean; deveTrocarSenha: boolean }) {
    this.escritas++;
    const u: UsuarioLocal = { id: ++this.id, username: i.username, role: i.role, canViewFullCnpj: i.canViewFullCnpj, ativo: true, deveTrocarSenha: i.deveTrocarSenha, criadoEm: "2026-10-06T00:00:00Z" };
    this.usuarios.push(u); this.hashes.set(u.id, i.passwordHash); return u;
  }
  async definirSenha(id: number, hash: string, deve: boolean) { this.escritas++; this.hashes.set(id, hash); this.usuarios.find(x => x.id === id)!.deveTrocarSenha = deve; }
  async encerrarSessoes(id: number) { this.sessoesEncerradas.push(id); return 1; }
}
function montar(local = new LocalFalsa()) {
  const bootstrapados = new Set<number>(); const eventos: Array<{ acao: string; username: string; motivo: string }> = [];
  const provisionados: string[] = [];
  const deps: DependenciasBootstrap = {
    local: local as unknown as FonteIdentidadeLocal,
    hash: async s => `hash(${s.length})-${Buffer.from(s).toString("base64").length}`,
    jaBootstrapado: async id => bootstrapados.has(id),
    provisionar: async u => { provisionados.push(u.username); return { estadoProjecao: "ATIVO", principalUserId: u.id + 1000 }; },
    registrarEvento: async e => { eventos.push(e); if (e.acao === ACAO_BOOTSTRAP) bootstrapados.add(e.origemUserId); }
  };
  return { local, deps, eventos, provisionados };
}
const opcoes = { vincularExistente: [] as string[], redefinirSenha: [] as string[], justificativa: JUST, operador: "operador-fixture", plano: false };

describe("bootstrap dos revisores plenos (ADR-024)", () => {
  it("senha so por variavel de ambiente; ausente recusa; lida e removida", () => {
    const amb: Record<string, string | undefined> = {};
    expect(() => lerSenhaInicial(amb)).toThrow("BOOTSTRAP_SENHA_AUSENTE");
    const comValor: Record<string, string | undefined> = { [VARIAVEL_SENHA_INICIAL]: SENHA };
    expect(lerSenhaInicial(comValor)).toBe(SENHA);
    expect(VARIAVEL_SENHA_INICIAL in comValor).toBe(false);
    try { lerSenhaInicial({ [VARIAVEL_SENHA_INICIAL]: " " }); } catch (e) { expect(String(e)).not.toContain(SENHA); }
  });

  it("cria os quatro com papel analista, visao integral, ativos e troca obrigatoria, sem vazar senha nem hash", async () => {
    const { local, deps, eventos, provisionados } = montar();
    const espioes = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(process.stdout, "write"), vi.spyOn(process.stderr, "write")];
    const r = await bootstrapRevisores(deps, SENHA, opcoes);
    expect(r.map(x => x.username)).toEqual([...REVISORES_PLENOS]);
    expect(r.every(x => x.situacao === "CRIADO" && x.ativo && x.deveTrocarSenha && x.estadoProjecao === "ATIVO")).toBe(true);
    expect(local.usuarios.every(u => u.role === "analista" && u.canViewFullCnpj && u.deveTrocarSenha && u.ativo)).toBe(true);
    expect(provisionados).toEqual([...REVISORES_PLENOS]);
    expect(eventos.map(e => e.acao)).toEqual(Array(4).fill(ACAO_BOOTSTRAP));
    const hash = local.hashes.get(local.usuarios[0].id)!;
    const saida = [JSON.stringify(r), JSON.stringify(eventos), ...espioes.flatMap(s => s.mock.calls.map(c => String(c[0])))].join("\n");
    for (const segredo of [SENHA, SENHA.toLowerCase(), hash]) expect(saida).not.toContain(segredo);
    expect(eventos.every(e => e.motivo.includes("ADR-024"))).toBe(true);
    espioes.forEach(s => s.mockRestore());
  });

  it("idempotente: reexecutar nao troca senha de quem ja trocou nem duplica eventos", async () => {
    const m = montar();
    await bootstrapRevisores(m.deps, SENHA, opcoes);
    m.local.usuarios.forEach(u => { u.deveTrocarSenha = false; m.local.hashes.set(u.id, "hash-escolhido-pela-pessoa"); });
    const escritas = m.local.escritas;
    const r = await bootstrapRevisores(m.deps, SENHA, opcoes);
    expect(r.every(x => x.situacao === "JA_PROVISIONADO" && x.deveTrocarSenha === false)).toBe(true);
    expect(m.local.escritas).toBe(escritas);
    expect([...m.local.hashes.values()].every(h => h === "hash-escolhido-pela-pessoa")).toBe(true);
    expect(m.eventos).toHaveLength(4);
  });

  it("nome existente que nao veio do bootstrap recusa o lote inteiro sem escrita; vinculo explicito nao rebaixa papel", async () => {
    const m = montar();
    const admin = await m.local.criarUsuario({ username: "raphael", passwordHash: "hash-admin", role: "admin", canViewFullCnpj: false, deveTrocarSenha: false });
    const escritas = m.local.escritas;
    await expect(bootstrapRevisores(m.deps, SENHA, opcoes)).rejects.toThrow("BOOTSTRAP_NOME_EXISTENTE");
    expect(m.local.escritas).toBe(escritas);expect(m.local.usuarios).toHaveLength(1);expect(m.provisionados).toEqual([]);
    const plano = await bootstrapRevisores(m.deps, null, { ...opcoes, plano: true });
    expect(plano.find(x => x.username === "raphael")!.situacao).toBe("CONFLITO_NOME_EXISTENTE");
    const r = await bootstrapRevisores(m.deps, SENHA, { ...opcoes, vincularExistente: ["raphael"] });
    expect(r.find(x => x.username === "raphael")!.situacao).toBe("VINCULADO");
    expect(admin.role).toBe("admin");expect(m.local.hashes.get(admin.id)).toBe("hash-admin");
    expect(m.local.usuarios).toHaveLength(4);
    // reexecucao nao pede vinculo de novo
    expect((await bootstrapRevisores(m.deps, SENHA, opcoes)).every(x => x.situacao === "JA_PROVISIONADO")).toBe(true);
  });

  it("vinculo e redefinicao no mesmo ato registram os dois eventos e a conta passa a ser deste bootstrap", async () => {
    const m = montar();
    const existente = await m.local.criarUsuario({ username: "ramon", passwordHash: "hash-aleatorio-do-servidor", role: "analista", canViewFullCnpj: true, deveTrocarSenha: true });
    const r = await bootstrapRevisores(m.deps, SENHA, { ...opcoes, vincularExistente: ["ramon"], redefinirSenha: ["ramon"] });
    expect(r.find(x => x.username === "ramon")).toMatchObject({ situacao: "VINCULADO", senhaRedefinida: true, deveTrocarSenha: true });
    expect(m.local.hashes.get(existente.id)).not.toBe("hash-aleatorio-do-servidor");
    expect(m.eventos.filter(e => e.username === "ramon").map(e => e.acao)).toEqual([ACAO_BOOTSTRAP, ACAO_REDEFINICAO]);
    expect((await bootstrapRevisores(m.deps, SENHA, opcoes)).find(x => x.username === "ramon")!.situacao).toBe("JA_PROVISIONADO");
  });

  it("redefinir provisoria volta a troca obrigatoria, derruba sessoes e registra evento proprio", async () => {
    const m = montar();
    await bootstrapRevisores(m.deps, SENHA, opcoes);
    const caio = m.local.usuarios.find(u => u.username === "caio")!; caio.deveTrocarSenha = false;
    const r = await bootstrapRevisores(m.deps, SENHA, { ...opcoes, redefinirSenha: ["caio"] });
    expect(r.find(x => x.username === "caio")).toMatchObject({ senhaRedefinida: true, deveTrocarSenha: true });
    expect(m.local.sessoesEncerradas).toEqual([caio.id]);
    expect(m.eventos.filter(e => e.acao === ACAO_REDEFINICAO).map(e => e.username)).toEqual(["caio"]);
    await expect(bootstrapRevisores(m.deps, SENHA, { ...opcoes, redefinirSenha: ["outra-pessoa"] })).rejects.toThrow("FORA_DA_LISTA");
  });

  it("falha de projecao interrompe, justificativa curta recusa e sem senha nao escreve", async () => {
    const m = montar();
    await expect(bootstrapRevisores(m.deps, SENHA, { ...opcoes, justificativa: "curta" })).rejects.toThrow("JUSTIFICATIVA");
    await expect(bootstrapRevisores(m.deps, null, opcoes)).rejects.toThrow("SENHA_AUSENTE");
    expect(m.local.escritas).toBe(0);
    m.deps.provisionar = async () => ({ estadoProjecao: "PENDENTE_SINCRONIZACAO", principalUserId: null });
    await expect(bootstrapRevisores(m.deps, SENHA, opcoes)).rejects.toThrow("BOOTSTRAP_PROJECAO_PENDENTE_SINCRONIZACAO");
  });

  it("a provisoria comum nunca e aceita como senha definitiva; menos de 12 tambem nao", () => {
    expect(validarSenhaEscolhida(SENHA).valida).toBe(false);
    expect(validarSenhaEscolhida(`${SENHA}-comprida-2026`).valida).toBe(false);
    expect(validarSenhaEscolhida(`x${SENHA.toLowerCase()}yz`).valida).toBe(false);
    expect(validarSenhaEscolhida("onzecaract").valida).toBe(false);
    expect(validarSenhaEscolhida("uma frase longa qualquer").valida).toBe(true);
  });
});
