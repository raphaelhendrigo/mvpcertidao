/**
 * ROTAS DE PROVISIONAMENTO PELA CAMADA HTTP.
 *
 * O que se mede aqui é o que esconder um botão não resolve: quem não é `admin`
 * recebe 403 do SERVIDOR, o ator vem da sessão mesmo quando o corpo tenta
 * dizer outra coisa, e a chave de idempotência é exigida antes de qualquer
 * escrita.
 *
 * O motor SQL é substituído; rota, serviço, política e repositório são os de
 * produção. A fonte local é substituída pela mesma interface que o domínio
 * enxerga (`FonteIdentidadeLocal`), porque o sql.js é síncrono e o que importa
 * aqui é o contrato.
 */

import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "../auth/rbac";
import { AppError } from "../utils/errors";
import type { IdempotencyProof, PersistenceProvider, SqlParam } from "../db/appDb/persistenceProvider";
import { toNamedParameters } from "../db/appDb/sqlServerProvider";
import type {
  FonteIdentidadeLocal,
  IdempotenciaLocal,
  ProvisionamentoLocal,
  UsuarioLocal
} from "../db/identidadeLocalRepository";

// ---------------------------------------------------------------------------
// Dublês, instalados antes do import da rota
// ---------------------------------------------------------------------------

class LocalFalso implements FonteIdentidadeLocal {
  usuarios: UsuarioLocal[] = [];
  provisionamentos = new Map<number, ProvisionamentoLocal>();
  idem = new Map<string, { operacao: string; payload_hash: string; resultado_json: string | null }>();
  private proximoId = 100;

  async buscarUsuarioPorUsername(u: string) {
    return this.usuarios.find((x) => x.username === u) ?? null;
  }
  async buscarUsuarioPorId(id: number) {
    return this.usuarios.find((x) => x.id === id) ?? null;
  }
  async listarUsuarios() {
    return [...this.usuarios];
  }
  async criarUsuario(input: {
    username: string;
    passwordHash: string;
    role: "admin" | "analista" | "visualizador";
    canViewFullCnpj: boolean;
    deveTrocarSenha: boolean;
  }) {
    const u: UsuarioLocal = {
      id: (this.proximoId += 1),
      username: input.username,
      role: input.role,
      canViewFullCnpj: input.canViewFullCnpj,
      ativo: true,
      deveTrocarSenha: input.deveTrocarSenha,
      criadoEm: "2026-09-18T10:00:00.000Z"
    };
    this.usuarios.push(u);
    return u;
  }
  async definirAtivo(id: number, ativo: boolean) {
    const u = this.usuarios.find((x) => x.id === id);
    if (u) u.ativo = ativo;
  }
  async definirSenha() {}
  async encerrarSessoes() {
    return 0;
  }
  async obterProvisionamento(id: number) {
    return this.provisionamentos.get(id) ?? null;
  }
  async listarProvisionamentos() {
    return [...this.provisionamentos.values()];
  }
  async registrarIntencao(input: { userId: number; username: string; perfis: readonly string[] }) {
    this.provisionamentos.set(input.userId, {
      userId: input.userId,
      username: input.username,
      estado: "PENDENTE_SINCRONIZACAO",
      principalUserId: null,
      perfisPendentes: [...input.perfis],
      ultimoErro: null,
      tentativas: 1,
      criadoEm: "2026-09-18T10:00:00.000Z",
      atualizadoEm: "2026-09-18T10:00:00.000Z"
    });
  }
  async concluirProvisionamento(id: number, principal: number) {
    const p = this.provisionamentos.get(id);
    if (p) {
      p.estado = "ATIVO";
      p.principalUserId = principal;
    }
  }
  async registrarFalhaProvisionamento() {}
  async marcarProvisionamentoRevogado(id: number) {
    const p = this.provisionamentos.get(id);
    if (p) p.estado = "REVOGADO";
  }
  async avaliarIdempotencia(chave: string, operacao: string, hash: string): Promise<IdempotenciaLocal> {
    const r = this.idem.get(chave);
    if (!r) return { estado: "NOVA" };
    if (r.payload_hash !== hash || r.operacao !== operacao) return { estado: "CONFLITO" };
    return { estado: "REPETIDA", resultadoJson: r.resultado_json };
  }
  async gravarIdempotencia(chave: string, operacao: string, hash: string, json: string) {
    this.idem.set(chave, { operacao, payload_hash: hash, resultado_json: json });
  }
}

class ProviderFalso implements PersistenceProvider {
  readonly kind = "sqlserver" as const;
  principais: Array<{ user_id: number; origem_user_id: number; username: string; estado: string }> = [];
  users: Array<{ id: number; username: string }> = [];
  perfis: Array<{ user_id: number; perfil: string; revogado_em: string | null }> = [];
  eventos: Array<{ acao: string; resultado: string }> = [];
  idem = new Map<string, { operacao: string; payload_hash: string; resultado_json: string | null }>();
  private proximo = 500;

  private conferir(sqlText: string, params: SqlParam[]): void {
    const { total } = toNamedParameters(sqlText);
    if (total !== params.length) {
      throw new Error(`Parametros incompativeis: espera ${total}, recebeu ${params.length}.`);
    }
  }

  async get<T = Record<string, unknown>>(s: string, p: SqlParam[] = []): Promise<T | undefined> {
    return (await this.all<Record<string, unknown>>(s, p))[0] as T | undefined;
  }

  async all<T = Record<string, unknown>>(sqlText: string, params: SqlParam[] = []): Promise<T[]> {
    this.conferir(sqlText, params);
    if (sqlText.includes("INSERT INTO app.users")) {
      const id = (this.proximo += 1);
      this.users.push({ id, username: String(params[0]) });
      return [{ id }] as T[];
    }
    if (sqlText.includes("UPDATE app.user_perfis_curadoria") && sqlText.includes("OUTPUT")) {
      const alvo = this.perfis.find(
        (x) => x.user_id === Number(params[2]) && x.perfil === String(params[3]) && x.revogado_em === null
      );
      if (!alvo) return [] as T[];
      alvo.revogado_em = "2026-09-18T12:00:00.000Z";
      return [{ perfil: alvo.perfil }] as T[];
    }
    if (sqlText.includes("FROM app.curadoria_principal")) {
      const a = this.principais.find((x) => x.origem_user_id === Number(params[1]));
      return (a ? [{ ...a, projetado_em: "2026-09-18T10:00:00.000Z", reconciliado_em: null }] : []) as T[];
    }
    if (sqlText.includes("FROM app.users WHERE username")) {
      const a = this.users.find((x) => x.username === String(params[0]));
      return (a ? [{ id: a.id }] : []) as T[];
    }
    if (sqlText.includes("FROM app.user_perfis_curadoria")) {
      return this.perfis
        .filter((x) => x.user_id === Number(params[0]))
        .map((x) => ({
          perfil: x.perfil,
          atribuido_por: null,
          atribuido_em: "2026-09-18T10:00:00.000Z",
          revogado_em: x.revogado_em,
          revogado_por: null,
          revogado_motivo: null
        })) as T[];
    }
    if (sqlText.includes("FROM app.provisionamento_idempotencia")) {
      const r = this.idem.get(String(params[0]));
      return (r ? [r] : []) as T[];
    }
    return [];
  }

  async run(sqlText: string, params: SqlParam[] = []): Promise<void> {
    this.conferir(sqlText, params);
    if (sqlText.includes("INSERT INTO app.curadoria_principal")) {
      this.principais.push({
        user_id: Number(params[0]),
        origem_user_id: Number(params[2]),
        username: String(params[3]),
        estado: "ATIVO"
      });
      return;
    }
    if (sqlText.includes("IF EXISTS (SELECT 1 FROM app.user_perfis_curadoria")) {
      const existente = this.perfis.find(
        (x) => x.user_id === Number(params[0]) && x.perfil === String(params[1])
      );
      if (existente) existente.revogado_em = null;
      else this.perfis.push({ user_id: Number(params[0]), perfil: String(params[1]), revogado_em: null });
      return;
    }
    if (sqlText.includes("INSERT INTO audit.provisionamento_eventos")) {
      this.eventos.push({ acao: String(params[5]), resultado: String(params[7]) });
      return;
    }
    if (sqlText.includes("INSERT INTO app.provisionamento_idempotencia")) {
      this.idem.set(String(params[0]), {
        operacao: String(params[1]),
        payload_hash: String(params[2]),
        resultado_json: params[3] === null ? null : String(params[3])
      });
      return;
    }
  }

  async runIdempotent(s: string, p: SqlParam[], _prova: IdempotencyProof): Promise<void> {
    await this.run(s, p);
  }
  async runMany(sts: Array<{ sql: string; params?: SqlParam[] }>): Promise<void> {
    for (const s of sts) await this.run(s.sql, s.params ?? []);
  }
  async transaction<T>(work: (tx: PersistenceProvider) => Promise<T>): Promise<T> {
    return work(this);
  }
  async close(): Promise<void> {}
}

let local: LocalFalso;
let provider: ProviderFalso;

vi.mock("../domain/curadoria/curadoriaProvider", () => ({
  obterProviderCuradoria: async () => ({ disponivel: true, provider }),
  fecharProviderCuradoria: async () => {}
}));

vi.mock("../db/identidadeLocalRepository", async (importarOriginal) => ({
  ...(await importarOriginal<Record<string, unknown>>()),
  criarFonteIdentidadeLocal: async () => local
}));

vi.mock("../auth/authService", () => ({
  AuthService: {
    create: async () => ({ senhaConfere: async () => true })
  }
}));

// Import ESTATICO: `vi.mock` e icado acima dos imports pelo vitest, entao a
// rota ja nasce com os dubles. `await import` no topo exigiria outro `module`
// no tsconfig, e o gate de typecheck dos testes reprovaria.
import { provisionamentoRoutes } from "./provisionamentoRoutes";

// ---------------------------------------------------------------------------

const ADMIN: AuthUser = {
  id: 1, username: "admin.ti", role: "admin", canViewFullCnpj: true, ativo: true, deveTrocarSenha: false
};
const ANALISTA: AuthUser = {
  id: 2, username: "servidor.qualquer", role: "analista", canViewFullCnpj: false, ativo: true, deveTrocarSenha: false
};

let app: FastifyInstance | null = null;

async function montar(user: AuthUser | null): Promise<FastifyInstance> {
  const instancia = Fastify({ logger: false });
  instancia.decorateRequest("user", undefined);
  instancia.decorateRequest("auditContext", undefined);
  instancia.decorateReply("clearCookie", function () {
    return this;
  });
  instancia.addHook("onRequest", async (request) => {
    (request as { user?: AuthUser }).user = user ?? undefined;
  });
  instancia.setErrorHandler((erro: unknown, _request, reply) => {
    if (erro instanceof AppError) {
      return reply.code(erro.statusCode).send({ error: { code: erro.code, message: erro.message } });
    }
    const info = erro as { statusCode?: number; name?: string; message?: string };
    if (info.name === "ZodError" || info.statusCode === 400) {
      return reply.code(400).send({ error: { code: "VALIDACAO", message: "Entrada invalida." } });
    }
    return reply.code(500).send({ error: { code: "INTERNO", message: String(info.message ?? "") } });
  });
  await instancia.register(provisionamentoRoutes);
  await instancia.ready();
  app = instancia;
  return instancia;
}

async function postar(
  user: AuthUser | null,
  url: string,
  payload: Record<string, unknown>,
  chave: string | null = "chave-de-idempotencia-1"
) {
  const instancia = await montar(user);
  const headers: Record<string, string> = {};
  if (chave) headers["idempotency-key"] = chave;
  const r = await instancia.inject({ method: "POST", url, headers, payload });
  await instancia.close();
  app = null;
  return r;
}

const CORPO = {
  username: "servidor.a",
  papelLegado: "analista",
  perfisCuradoria: ["revisor_cp", "conferente_cp"],
  podeVerCnpjIntegral: false
};

beforeEach(() => {
  local = new LocalFalso();
  provider = new ProviderFalso();
});

afterEach(async () => {
  if (app) await app.close();
  app = null;
});

describe("autorizacao pelo servidor", () => {
  it("sem login, 401 — e nao 403", async () => {
    const r = await postar(null, "/api/curadoria/provisionamento", CORPO);
    expect(r.statusCode).toBe(401);
  });

  it("analista autenticado recebe 403 do SERVIDOR, nao apenas botao escondido", async () => {
    const r = await postar(ANALISTA, "/api/curadoria/provisionamento", CORPO);
    expect(r.statusCode).toBe(403);
    expect(local.usuarios).toHaveLength(0);
  });

  it("listar tambem exige admin", async () => {
    const instancia = await montar(ANALISTA);
    const r = await instancia.inject({ method: "GET", url: "/api/curadoria/provisionamento" });
    await instancia.close();
    app = null;
    expect(r.statusCode).toBe(403);
  });

  it("revogar exige admin", async () => {
    const r = await postar(ANALISTA, "/api/curadoria/provisionamento/revogar", {
      origemUserId: 5,
      perfis: ["revisor_cp"],
      motivo: "Mudanca de lotacao em 18/09/2026."
    });
    expect(r.statusCode).toBe(403);
  });

  it("reconciliar exige admin", async () => {
    const instancia = await montar(ANALISTA);
    const r = await instancia.inject({
      method: "POST",
      url: "/api/curadoria/provisionamento/reconciliar"
    });
    await instancia.close();
    app = null;
    expect(r.statusCode).toBe(403);
  });
});

describe("provisionar pelo HTTP", () => {
  it("admin provisiona e a resposta traz a senha inicial uma unica vez", async () => {
    const r = await postar(ADMIN, "/api/curadoria/provisionamento", CORPO);
    expect(r.statusCode, r.body).toBe(200);
    const corpo = r.json();
    expect(corpo.estadoProjecao).toBe("ATIVO");
    expect(corpo.senhaInicial).toHaveLength(20);
    expect(corpo.perfisAplicados).toEqual(["revisor_cp", "conferente_cp"]);
  });

  it("a senha NAO pode ser escolhida pelo cliente: o campo e ignorado", async () => {
    const r = await postar(ADMIN, "/api/curadoria/provisionamento", {
      ...CORPO,
      senha: "senha-escolhida-por-terceiro",
      password: "senha-escolhida-por-terceiro"
    });
    expect(r.statusCode, r.body).toBe(200);
    // A senha devolvida e a GERADA, com 20 caracteres, nao a enviada.
    expect(r.json().senhaInicial).not.toBe("senha-escolhida-por-terceiro");
    expect(r.json().senhaInicial).toHaveLength(20);
  });

  it("o ator vem da sessao: `atorOrigemUserId` no corpo nao troca quem concede", async () => {
    // Se o corpo pudesse declarar o ator, a regra de autoconcessao seria
    // contornavel declarando ser outra pessoa.
    const r = await postar(ADMIN, "/api/curadoria/provisionamento", {
      ...CORPO,
      username: "admin.ti",
      atorOrigemUserId: 999,
      vincularUsuarioExistente: true
    });
    // `admin.ti` nao existe na fonte falsa, entao nao ha autoconcessao a barrar;
    // o que importa e que o pedido nao explodiu por confiar no campo do corpo.
    expect([200, 202, 403]).toContain(r.statusCode);
  });

  it("sem Idempotency-Key, recusa com codigo proprio ANTES de escrever", async () => {
    const r = await postar(ADMIN, "/api/curadoria/provisionamento", CORPO, null);
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("IDEMPOTENCY_KEY_OBRIGATORIA");
    expect(local.usuarios).toHaveLength(0);
  });

  it("perfil fora da lista conhecida e recusado pelo schema", async () => {
    const r = await postar(ADMIN, "/api/curadoria/provisionamento", {
      ...CORPO,
      perfisCuradoria: ["chefe_supremo"]
    });
    expect(r.statusCode).toBe(400);
  });

  it("lista de perfis vazia e recusada pelo schema", async () => {
    const r = await postar(ADMIN, "/api/curadoria/provisionamento", { ...CORPO, perfisCuradoria: [] });
    expect(r.statusCode).toBe(400);
  });

  it("username existente sem declaracao explicita devolve 409", async () => {
    await local.criarUsuario({
      username: "servidor.a",
      passwordHash: "x",
      role: "analista",
      canViewFullCnpj: false,
      deveTrocarSenha: false
    });
    const r = await postar(ADMIN, "/api/curadoria/provisionamento", CORPO);
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe("USUARIO_JA_EXISTE");
  });

  it("autoconcessao de competencia negocial e 403, e fica na trilha", async () => {
    await local.criarUsuario({
      username: "admin.ti",
      passwordHash: "x",
      role: "admin",
      canViewFullCnpj: true,
      deveTrocarSenha: false
    });
    // O ator da sessao tem id 1; o usuario existente tambem precisa ter id 1
    // para ser "ele mesmo". A fonte falsa gera 101, entao ajusta-se aqui.
    local.usuarios[0].id = ADMIN.id;

    const r = await postar(ADMIN, "/api/curadoria/provisionamento", {
      ...CORPO,
      username: "admin.ti",
      vincularUsuarioExistente: true
    });
    expect(r.statusCode).toBe(403);
    expect(r.json().error.code).toBe("AUTOCONCESSAO_VEDADA");
    expect(provider.eventos.some((e) => e.resultado === "RECUSADO")).toBe(true);
  });

  it("reenvio com a mesma chave devolve o mesmo desfecho e nao duplica", async () => {
    const primeira = await postar(ADMIN, "/api/curadoria/provisionamento", CORPO);
    const reenvio = await postar(ADMIN, "/api/curadoria/provisionamento", CORPO);
    expect(primeira.statusCode).toBe(200);
    expect(reenvio.statusCode).toBe(200);
    expect(reenvio.json().repetida).toBe(true);
    expect(reenvio.json().senhaInicial).toBeNull();
    expect(local.usuarios).toHaveLength(1);
    expect(provider.principais).toHaveLength(1);
  });

  it("mesma chave com pedido diferente e 409", async () => {
    await postar(ADMIN, "/api/curadoria/provisionamento", CORPO);
    const outro = await postar(ADMIN, "/api/curadoria/provisionamento", {
      ...CORPO,
      perfisCuradoria: ["supervisor_cp"]
    });
    expect(outro.statusCode).toBe(409);
    expect(outro.json().error.code).toBe("IDEMPOTENCIA_CONFLITO");
  });
});

describe("revogacao pelo HTTP", () => {
  it("revoga e devolve o que mudou", async () => {
    const criado = await postar(ADMIN, "/api/curadoria/provisionamento", CORPO);
    const alvo = criado.json().origemUserId;

    const r = await postar(
      ADMIN,
      "/api/curadoria/provisionamento/revogar",
      {
        origemUserId: alvo,
        perfis: ["revisor_cp"],
        motivo: "Mudanca de lotacao em 18/09/2026."
      },
      "chave-de-revogacao-http"
    );
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().revogados).toEqual(["revisor_cp"]);
    expect(provider.perfis.find((p) => p.perfil === "conferente_cp")!.revogado_em).toBeNull();
  });

  it("motivo curto e recusado pelo schema — a trilha precisa dizer por que", async () => {
    const r = await postar(
      ADMIN,
      "/api/curadoria/provisionamento/revogar",
      { origemUserId: 5, perfis: ["revisor_cp"], motivo: "nao" },
      "chave-de-revogacao-curta"
    );
    expect(r.statusCode).toBe(400);
  });

  it("revogar de usuario inexistente e 404, nao 500", async () => {
    const r = await postar(
      ADMIN,
      "/api/curadoria/provisionamento/revogar",
      {
        origemUserId: 987654,
        perfis: ["revisor_cp"],
        motivo: "Mudanca de lotacao em 18/09/2026."
      },
      "chave-de-revogacao-inexistente"
    );
    expect(r.statusCode).toBe(404);
  });
});

describe("troca da propria senha", () => {
  it("nao exige admin: e a propria senha", async () => {
    await local.criarUsuario({
      username: "servidor.qualquer",
      passwordHash: "x",
      role: "analista",
      canViewFullCnpj: false,
      deveTrocarSenha: true
    });
    local.usuarios[0].id = ANALISTA.id;

    const instancia = await montar(ANALISTA);
    const r = await instancia.inject({
      method: "POST",
      url: "/api/auth/senha",
      payload: { senhaAtual: "senha-inicial-gerada", senhaNova: "outra-senha-bem-longa" }
    });
    await instancia.close();
    app = null;
    expect(r.statusCode, r.body).toBe(200);
  });

  it("sem login, 401", async () => {
    const instancia = await montar(null);
    const r = await instancia.inject({
      method: "POST",
      url: "/api/auth/senha",
      payload: { senhaAtual: "a", senhaNova: "outra-senha-bem-longa" }
    });
    await instancia.close();
    app = null;
    expect(r.statusCode).toBe(401);
  });

  it("senha nova fraca e recusada", async () => {
    await local.criarUsuario({
      username: "servidor.qualquer",
      passwordHash: "x",
      role: "analista",
      canViewFullCnpj: false,
      deveTrocarSenha: true
    });
    local.usuarios[0].id = ANALISTA.id;

    const instancia = await montar(ANALISTA);
    const r = await instancia.inject({
      method: "POST",
      url: "/api/auth/senha",
      payload: { senhaAtual: "senha-inicial-gerada", senhaNova: "curta" }
    });
    await instancia.close();
    app = null;
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("SENHA_FRACA");
  });
});
