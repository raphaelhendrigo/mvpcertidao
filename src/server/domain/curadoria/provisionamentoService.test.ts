/**
 * PROVISIONAMENTO ATRAVESSANDO OS DOIS ARMAZENAMENTOS (ADR-022).
 *
 * O que este arquivo mede é a coisa que nenhum teste de módulo puro consegue
 * medir: o que acontece quando um dos dois lados cai no meio. É a "costura" que
 * a revisão independente apontou como o lugar onde os defeitos moram.
 *
 * Os dois dublês são deliberadamente diferentes:
 *
 *   - `FonteLocalFalsa` implementa a INTERFACE `FonteIdentidadeLocal`, que é o
 *     contrato que o domínio enxerga. Nenhum SQL, porque o lado local é síncrono
 *     e a interface é o que importa.
 *   - `ProviderFalso` roteia pelo TEXTO do SQL que o repositório emite, e valida
 *     a contagem de `?` com a MESMA função do provider real. É substituto do
 *     motor, não do repositório: o SQL continua sendo escrito e conferido.
 */

import { beforeEach, describe, expect, it } from "vitest";
import type { IdempotencyProof, PersistenceProvider, SqlParam } from "../../db/appDb/persistenceProvider";
import { toNamedParameters } from "../../db/appDb/sqlServerProvider";
import type {
  FonteIdentidadeLocal,
  IdempotenciaLocal,
  ProvisionamentoLocal,
  UsuarioLocal
} from "../../db/identidadeLocalRepository";
import { verifyPassword } from "../../auth/password";
import { MARCADOR_PROJECAO_SEM_CREDENCIAL } from "./provisionamentoRepository";
import {
  provisionarUsuario,
  reconciliarProvisionamentos,
  revogarCompetencia,
  trocarPropriaSenha,
  ehFalhaProvisionamento,
  type AtorAdministrativo
} from "./provisionamentoService";

// ---------------------------------------------------------------------------
// Dublê do lado LOCAL (fonte da identidade)
// ---------------------------------------------------------------------------

class FonteLocalFalsa implements FonteIdentidadeLocal {
  usuarios: UsuarioLocal[] = [];
  provisionamentos = new Map<number, ProvisionamentoLocal>();
  idem = new Map<string, { operacao: string; payload_hash: string; resultado_json: string | null }>();
  sessoesPorUsuario = new Map<number, number>();
  senhas = new Map<number, string>();
  private proximoId = 100;

  async buscarUsuarioPorUsername(username: string): Promise<UsuarioLocal | null> {
    return this.usuarios.find((u) => u.username === username) ?? null;
  }
  async buscarUsuarioPorId(id: number): Promise<UsuarioLocal | null> {
    return this.usuarios.find((u) => u.id === id) ?? null;
  }
  async listarUsuarios(): Promise<UsuarioLocal[]> {
    return [...this.usuarios];
  }
  async criarUsuario(input: {
    username: string;
    passwordHash: string;
    role: "admin" | "analista" | "visualizador";
    canViewFullCnpj: boolean;
    deveTrocarSenha: boolean;
  }): Promise<UsuarioLocal> {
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
    this.senhas.set(u.id, input.passwordHash);
    return u;
  }
  async definirAtivo(userId: number, ativo: boolean): Promise<void> {
    const u = this.usuarios.find((x) => x.id === userId);
    if (u) u.ativo = ativo;
  }
  async definirSenha(userId: number, passwordHash: string, deveTrocarSenha: boolean): Promise<void> {
    this.senhas.set(userId, passwordHash);
    const u = this.usuarios.find((x) => x.id === userId);
    if (u) u.deveTrocarSenha = deveTrocarSenha;
  }
  async encerrarSessoes(userId: number): Promise<number> {
    const n = this.sessoesPorUsuario.get(userId) ?? 0;
    this.sessoesPorUsuario.set(userId, 0);
    return n;
  }
  async obterProvisionamento(userId: number): Promise<ProvisionamentoLocal | null> {
    return this.provisionamentos.get(userId) ?? null;
  }
  async listarProvisionamentos(): Promise<ProvisionamentoLocal[]> {
    return [...this.provisionamentos.values()];
  }
  async registrarIntencao(input: {
    userId: number;
    username: string;
    perfis: readonly string[];
  }): Promise<void> {
    const anterior = this.provisionamentos.get(input.userId);
    this.provisionamentos.set(input.userId, {
      userId: input.userId,
      username: input.username,
      estado: "PENDENTE_SINCRONIZACAO",
      principalUserId: anterior?.principalUserId ?? null,
      perfisPendentes: [...input.perfis],
      ultimoErro: anterior?.ultimoErro ?? null,
      tentativas: (anterior?.tentativas ?? 0) + 1,
      criadoEm: anterior?.criadoEm ?? "2026-09-18T10:00:00.000Z",
      atualizadoEm: "2026-09-18T10:00:00.000Z"
    });
  }
  async concluirProvisionamento(userId: number, principalUserId: number): Promise<void> {
    const p = this.provisionamentos.get(userId);
    if (p) {
      p.estado = "ATIVO";
      p.principalUserId = principalUserId;
      p.perfisPendentes = [];
      p.ultimoErro = null;
    }
  }
  async registrarFalhaProvisionamento(userId: number, erro: string): Promise<void> {
    const p = this.provisionamentos.get(userId);
    if (p) {
      p.estado = "PENDENTE_SINCRONIZACAO";
      p.ultimoErro = erro;
    }
  }
  async marcarProvisionamentoRevogado(userId: number): Promise<void> {
    const p = this.provisionamentos.get(userId);
    if (p) p.estado = "REVOGADO";
  }
  async avaliarIdempotencia(chave: string, operacao: string, payloadHash: string): Promise<IdempotenciaLocal> {
    const r = this.idem.get(chave);
    if (!r) return { estado: "NOVA" };
    if (r.payload_hash !== payloadHash || r.operacao !== operacao) return { estado: "CONFLITO" };
    return { estado: "REPETIDA", resultadoJson: r.resultado_json };
  }
  async gravarIdempotencia(
    chave: string,
    operacao: string,
    payloadHash: string,
    resultadoJson: string
  ): Promise<void> {
    this.idem.set(chave, { operacao, payload_hash: payloadHash, resultado_json: resultadoJson });
  }
}

// ---------------------------------------------------------------------------
// Dublê do lado SQL SERVER
// ---------------------------------------------------------------------------

type LinhaPrincipal = {
  user_id: number;
  origem_user_id: number;
  username: string;
  estado: "ATIVO" | "REVOGADO";
};

class ProviderFalso implements PersistenceProvider {
  readonly kind = "sqlserver" as const;
  principais: LinhaPrincipal[] = [];
  usersSqlServer: Array<{ id: number; username: string; password_hash: string }> = [];
  perfis: Array<{ user_id: number; perfil: string; revogado_em: string | null; motivo: string | null }> = [];
  eventos: Array<{ acao: string; resultado: string; perfil: string | null; motivo: string | null }> = [];
  idem = new Map<string, { operacao: string; payload_hash: string; resultado_json: string | null }>();
  /** Liga para simular o SQL Server fora do ar a partir do proximo comando. */
  indisponivel = false;
  private proximoUserId = 500;

  private conferir(sqlText: string, params: SqlParam[]): void {
    const { total } = toNamedParameters(sqlText);
    if (total !== params.length) {
      throw new Error(
        `Parametros incompativeis: consulta espera ${total}, recebeu ${params.length}. SQL: ${sqlText.slice(0, 120)}`
      );
    }
    if (this.indisponivel) throw new Error("ECONNRESET: o banco da curadoria nao respondeu.");
  }

  async get<T = Record<string, unknown>>(sqlText: string, params: SqlParam[] = []): Promise<T | undefined> {
    const linhas = await this.all<Record<string, unknown>>(sqlText, params);
    return linhas[0] as T | undefined;
  }

  async all<T = Record<string, unknown>>(sqlText: string, params: SqlParam[] = []): Promise<T[]> {
    this.conferir(sqlText, params);

    if (sqlText.includes("INSERT INTO app.users")) {
      const id = (this.proximoUserId += 1);
      this.usersSqlServer.push({
        id,
        username: String(params[0]),
        password_hash: String(params[1])
      });
      return [{ id }] as T[];
    }

    if (sqlText.includes("UPDATE app.user_perfis_curadoria") && sqlText.includes("OUTPUT")) {
      const alvo = this.perfis.find(
        (p) => p.user_id === Number(params[2]) && p.perfil === String(params[3]) && p.revogado_em === null
      );
      if (!alvo) return [] as T[];
      alvo.revogado_em = "2026-09-18T12:00:00.000Z";
      alvo.motivo = String(params[1]);
      return [{ perfil: alvo.perfil }] as T[];
    }

    if (sqlText.includes("FROM app.curadoria_principal")) {
      const achado = this.principais.find((p) => p.origem_user_id === Number(params[1]));
      return (achado
        ? [{ ...achado, projetado_em: "2026-09-18T10:00:00.000Z", reconciliado_em: null }]
        : []) as T[];
    }

    if (sqlText.includes("FROM app.users WHERE username")) {
      const achado = this.usersSqlServer.find((u) => u.username === String(params[0]));
      return (achado ? [{ id: achado.id }] : []) as T[];
    }

    if (sqlText.includes("FROM app.user_perfis_curadoria")) {
      return this.perfis
        .filter((p) => p.user_id === Number(params[0]))
        .map((p) => ({
          perfil: p.perfil,
          atribuido_por: null,
          atribuido_em: "2026-09-18T10:00:00.000Z",
          revogado_em: p.revogado_em,
          revogado_por: null,
          revogado_motivo: p.motivo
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

    if (sqlText.includes("UPDATE app.curadoria_principal") && sqlText.includes("N'REVOGADO'")) {
      const p = this.principais.find((x) => x.user_id === Number(params[0]));
      if (p) p.estado = "REVOGADO";
      return;
    }

    if (sqlText.includes("IF EXISTS (SELECT 1 FROM app.user_perfis_curadoria")) {
      const userId = Number(params[0]);
      const perfil = String(params[1]);
      const existente = this.perfis.find((p) => p.user_id === userId && p.perfil === perfil);
      if (existente) {
        existente.revogado_em = null;
        existente.motivo = null;
      } else {
        this.perfis.push({ user_id: userId, perfil, revogado_em: null, motivo: null });
      }
      return;
    }

    if (sqlText.includes("UPDATE app.user_perfis_curadoria") && sqlText.includes("revogado_em IS NULL")) {
      for (const p of this.perfis) {
        if (p.user_id === Number(params[2]) && p.revogado_em === null) {
          p.revogado_em = "2026-09-18T12:00:00.000Z";
          p.motivo = String(params[1]);
        }
      }
      return;
    }

    if (sqlText.includes("INSERT INTO audit.provisionamento_eventos")) {
      this.eventos.push({
        acao: String(params[5]),
        perfil: params[6] === null ? null : String(params[6]),
        resultado: String(params[7]),
        motivo: params[8] === null ? null : String(params[8])
      });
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

  async runIdempotent(sqlText: string, params: SqlParam[], _p: IdempotencyProof): Promise<void> {
    await this.run(sqlText, params);
  }
  async runMany(statements: Array<{ sql: string; params?: SqlParam[] }>): Promise<void> {
    for (const s of statements) await this.run(s.sql, s.params ?? []);
  }
  async transaction<T>(work: (tx: PersistenceProvider) => Promise<T>): Promise<T> {
    return work(this);
  }
  async close(): Promise<void> {}
}

// ---------------------------------------------------------------------------

const ATOR: AtorAdministrativo = { origemUserId: 1, username: "admin.ti", papelLegado: "admin" };

const PEDIDO = {
  username: "servidor.a",
  papelLegado: "analista" as const,
  perfisCuradoria: ["revisor_cp", "conferente_cp"],
  podeVerCnpjIntegral: false,
  vincularUsuarioExistente: false,
  idempotencyKey: "chave-de-provisionamento-1",
  correlacao: "req-1"
};

let local: FonteLocalFalsa;
let provider: ProviderFalso;

beforeEach(() => {
  local = new FonteLocalFalsa();
  provider = new ProviderFalso();
});

describe("provisionamento — caminho feliz", () => {
  it("cria na fonte, projeta o principal e aplica os perfis", async () => {
    const r = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    expect(ehFalhaProvisionamento(r)).toBe(false);
    if (ehFalhaProvisionamento(r)) return;

    expect(r.estadoProjecao).toBe("ATIVO");
    expect(r.usuarioCriadoAgora).toBe(true);
    expect(r.perfisAplicados).toEqual(["revisor_cp", "conferente_cp"]);
    expect(provider.principais).toHaveLength(1);
    expect(provider.perfis.filter((p) => p.revogado_em === null)).toHaveLength(2);
  });

  it("o PRINCIPAL nao precisa ter o mesmo id do usuario da fonte", async () => {
    const r = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    if (ehFalhaProvisionamento(r)) throw new Error("nao deveria falhar");
    // A fonte comeca em 101; o SQL Server em 501. Se o codigo dependesse da
    // coincidencia de id — como dependia antes da ADR-022 — isto quebraria.
    expect(r.principalUserId).not.toBe(r.origemUserId);
  });

  it("a senha inicial sai UMA vez, e a linha do SQL Server NAO e credencial", async () => {
    const r = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    if (ehFalhaProvisionamento(r)) throw new Error("nao deveria falhar");

    expect(r.senhaInicial).toBeTruthy();
    expect(r.senhaInicial).toHaveLength(20);

    // A senha real vive na fonte de autenticacao...
    const hashLocal = local.senhas.get(r.origemUserId)!;
    expect(await verifyPassword(r.senhaInicial!, hashLocal)).toBe(true);

    // ...e a linha projetada no SQL Server nao valida senha nenhuma.
    const projetado = provider.usersSqlServer[0];
    expect(projetado.password_hash).toBe(MARCADOR_PROJECAO_SEM_CREDENCIAL);
    expect(await verifyPassword(r.senhaInicial!, projetado.password_hash)).toBe(false);
    expect(await verifyPassword(MARCADOR_PROJECAO_SEM_CREDENCIAL, projetado.password_hash)).toBe(false);
  });

  it("o usuario nasce obrigado a trocar a senha", async () => {
    const r = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    if (ehFalhaProvisionamento(r)) throw new Error("nao deveria falhar");
    expect((await local.buscarUsuarioPorId(r.origemUserId))!.deveTrocarSenha).toBe(true);
  });

  it("a trilha registra a projecao e cada perfil concedido", async () => {
    await provisionarUsuario(local, provider, ATOR, PEDIDO);
    const acoes = provider.eventos.map((e) => e.acao);
    expect(acoes).toContain("PRINCIPAL_PROJETADO");
    expect(acoes.filter((a) => a === "PERFIL_CONCEDIDO")).toHaveLength(2);
  });
});

describe("provisionamento — dois revisores e um sem competencia", () => {
  it("dois revisores distintos recebem principais distintos", async () => {
    const a = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    const b = await provisionarUsuario(local, provider, ATOR, {
      ...PEDIDO,
      username: "servidor.b",
      idempotencyKey: "chave-de-provisionamento-2"
    });
    if (ehFalhaProvisionamento(a) || ehFalhaProvisionamento(b)) throw new Error("nao deveria falhar");
    expect(a.principalUserId).not.toBe(b.principalUserId);
  });

  it("um usuario sem competencia negocial fica so com auditor", async () => {
    const r = await provisionarUsuario(local, provider, ATOR, {
      ...PEDIDO,
      username: "curioso",
      perfisCuradoria: ["auditor"],
      idempotencyKey: "chave-de-provisionamento-3"
    });
    if (ehFalhaProvisionamento(r)) throw new Error("nao deveria falhar");
    expect(r.perfisAplicados).toEqual(["auditor"]);
  });
});

describe("idempotencia", () => {
  it("o reenvio com a MESMA chave nao cria segundo usuario nem segundo principal", async () => {
    const primeira = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    const reenvio = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    if (ehFalhaProvisionamento(primeira) || ehFalhaProvisionamento(reenvio)) {
      throw new Error("nao deveria falhar");
    }

    expect(reenvio.repetida).toBe(true);
    expect(reenvio.principalUserId).toBe(primeira.principalUserId);
    expect(local.usuarios).toHaveLength(1);
    expect(provider.principais).toHaveLength(1);
  });

  it("o reenvio NAO devolve a senha de novo, e explica por que", async () => {
    await provisionarUsuario(local, provider, ATOR, PEDIDO);
    const reenvio = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    if (ehFalhaProvisionamento(reenvio)) throw new Error("nao deveria falhar");
    expect(reenvio.senhaInicial).toBeNull();
    expect(reenvio.aviso).toMatch(/nunca foi armazenada/i);
  });

  it("a mesma chave com pedido DIFERENTE e conflito", async () => {
    await provisionarUsuario(local, provider, ATOR, PEDIDO);
    const outro = await provisionarUsuario(local, provider, ATOR, {
      ...PEDIDO,
      perfisCuradoria: ["supervisor_cp"]
    });
    expect(ehFalhaProvisionamento(outro)).toBe(true);
    if (ehFalhaProvisionamento(outro)) expect(outro.codigo).toBe("IDEMPOTENCIA_CONFLITO");
  });
});

describe("falha parcial entre os dois bancos", () => {
  it("SQL Server fora do ar DEPOIS de o usuario existir: fica PENDENTE, nao erro perdido", async () => {
    provider.indisponivel = true;
    const r = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    if (ehFalhaProvisionamento(r)) throw new Error("deveria devolver estado, nao falha");

    expect(r.estadoProjecao).toBe("PENDENTE_SINCRONIZACAO");
    expect(r.perfisAplicados).toEqual([]);
    // O usuario EXISTE e pode autenticar; a competencia e que nao foi concedida.
    expect(local.usuarios).toHaveLength(1);
    expect(r.senhaInicial).toBeTruthy();
    expect((await local.obterProvisionamento(r.origemUserId))!.estado).toBe("PENDENTE_SINCRONIZACAO");
  });

  it("a reconciliacao retoma e conclui, sem duplicar usuario nem principal", async () => {
    provider.indisponivel = true;
    const parcial = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    if (ehFalhaProvisionamento(parcial)) throw new Error("deveria devolver estado");

    provider.indisponivel = false;
    const r = await reconciliarProvisionamentos(local, provider, ATOR, "req-reconc");

    expect(r.avaliados).toBe(1);
    expect(r.concluidos).toBe(1);
    expect(r.aindaPendentes).toBe(0);
    expect(local.usuarios).toHaveLength(1);
    expect(provider.principais).toHaveLength(1);
    expect(provider.perfis.filter((p) => p.revogado_em === null)).toHaveLength(2);
    expect((await local.obterProvisionamento(parcial.origemUserId))!.estado).toBe("ATIVO");
  });

  it("reconciliar DUAS vezes nao cria nada a mais", async () => {
    provider.indisponivel = true;
    await provisionarUsuario(local, provider, ATOR, PEDIDO);
    provider.indisponivel = false;

    await reconciliarProvisionamentos(local, provider, ATOR, "req-a");
    const segunda = await reconciliarProvisionamentos(local, provider, ATOR, "req-b");

    // Nada pendente na segunda passada: a primeira ja concluiu.
    expect(segunda.avaliados).toBe(0);
    expect(provider.principais).toHaveLength(1);
  });

  it("se o SQL Server continuar fora, a reconciliacao diz isso em vez de fingir sucesso", async () => {
    provider.indisponivel = true;
    await provisionarUsuario(local, provider, ATOR, PEDIDO);

    const r = await reconciliarProvisionamentos(local, provider, ATOR, "req-c");
    expect(r.concluidos).toBe(0);
    expect(r.aindaPendentes).toBe(1);
    expect(r.detalhes[0].estado).toBe("PENDENTE_SINCRONIZACAO");
  });

  it("projecao ja feita e conclusao local perdida: reconcilia sem projetar de novo", async () => {
    // Simula a queda ENTRE o commit do SQL Server e a conclusao local.
    const r = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    if (ehFalhaProvisionamento(r)) throw new Error("nao deveria falhar");
    const p = await local.obterProvisionamento(r.origemUserId);
    p!.estado = "PENDENTE_SINCRONIZACAO";
    p!.perfisPendentes = [];

    const antes = provider.principais.length;
    const rec = await reconciliarProvisionamentos(local, provider, ATOR, "req-d");

    expect(rec.concluidos).toBe(1);
    expect(provider.principais).toHaveLength(antes);
    expect(rec.detalhes[0].motivo).toMatch(/ja existia/i);
  });
});

describe("revogacao", () => {
  it("revoga o perfil sem apagar a linha e sem apagar o principal", async () => {
    const criado = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    if (ehFalhaProvisionamento(criado)) throw new Error("nao deveria falhar");

    const r = await revogarCompetencia(local, provider, ATOR, {
      origemUserId: criado.origemUserId,
      perfis: ["revisor_cp"],
      motivo: "Mudanca de lotacao em 18/09/2026.",
      desabilitarAcesso: false,
      idempotencyKey: "chave-de-revogacao-1",
      correlacao: "req-r"
    });
    if (ehFalhaProvisionamento(r)) throw new Error("nao deveria falhar");

    expect(r.revogados).toEqual(["revisor_cp"]);
    // A LINHA continua existindo, marcada. Nada foi apagado.
    expect(provider.perfis).toHaveLength(2);
    expect(provider.perfis.find((p) => p.perfil === "revisor_cp")!.revogado_em).not.toBeNull();
    expect(provider.perfis.find((p) => p.perfil === "conferente_cp")!.revogado_em).toBeNull();
    expect(provider.principais[0].estado).toBe("ATIVO");
  });

  it("revogar de novo o mesmo perfil informa, nao erra", async () => {
    const criado = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    if (ehFalhaProvisionamento(criado)) throw new Error("nao deveria falhar");

    const base = {
      origemUserId: criado.origemUserId,
      perfis: ["revisor_cp"],
      motivo: "Mudanca de lotacao em 18/09/2026.",
      desabilitarAcesso: false,
      correlacao: "req-r"
    };
    await revogarCompetencia(local, provider, ATOR, { ...base, idempotencyKey: "rev-chave-1" });
    const segunda = await revogarCompetencia(local, provider, ATOR, { ...base, idempotencyKey: "rev-chave-2" });
    if (ehFalhaProvisionamento(segunda)) throw new Error("nao deveria falhar");

    expect(segunda.revogados).toEqual([]);
    expect(segunda.jaRevogados).toEqual(["revisor_cp"]);
  });

  it("desabilitar o acesso encerra as sessoes e revoga tudo, sem apagar decisao", async () => {
    const criado = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    if (ehFalhaProvisionamento(criado)) throw new Error("nao deveria falhar");
    local.sessoesPorUsuario.set(criado.origemUserId, 2);

    const r = await revogarCompetencia(local, provider, ATOR, {
      origemUserId: criado.origemUserId,
      perfis: ["revisor_cp", "conferente_cp"],
      motivo: "Desligamento em 18/09/2026.",
      desabilitarAcesso: true,
      idempotencyKey: "chave-de-revogacao-total",
      correlacao: "req-r"
    });
    if (ehFalhaProvisionamento(r)) throw new Error("nao deveria falhar");

    expect(r.acessoDesabilitado).toBe(true);
    expect(r.sessoesEncerradas).toBe(2);
    expect((await local.buscarUsuarioPorId(criado.origemUserId))!.ativo).toBe(false);
    expect(provider.principais[0].estado).toBe("REVOGADO");
    // Nenhuma linha de perfil foi removida.
    expect(provider.perfis).toHaveLength(2);
  });

  it("revogar competencia de quem nunca foi projetado e recusa explicita", async () => {
    const u = await local.criarUsuario({
      username: "orfao",
      passwordHash: "x",
      role: "analista",
      canViewFullCnpj: false,
      deveTrocarSenha: false
    });

    const r = await revogarCompetencia(local, provider, ATOR, {
      origemUserId: u.id,
      perfis: ["revisor_cp"],
      motivo: "Limpeza cadastral de 18/09/2026.",
      desabilitarAcesso: false,
      idempotencyKey: "chave-de-revogacao-orfa",
      correlacao: "req-r"
    });
    expect(ehFalhaProvisionamento(r)).toBe(true);
    if (ehFalhaProvisionamento(r)) expect(r.codigo).toBe("USUARIO_NAO_PROVISIONADO");
  });
});

describe("troca da propria senha", () => {
  it("exige a senha atual", async () => {
    const criado = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    if (ehFalhaProvisionamento(criado)) throw new Error("nao deveria falhar");

    const r = await trocarPropriaSenha(
      local,
      criado.origemUserId,
      "errada",
      "uma-senha-nova-bem-longa",
      async () => false
    );
    expect(ehFalhaProvisionamento(r)).toBe(true);
    if (ehFalhaProvisionamento(r)) expect(r.codigo).toBe("SENHA_ATUAL_INVALIDA");
  });

  it("limpa a obrigacao de trocar e encerra as sessoes", async () => {
    const criado = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    if (ehFalhaProvisionamento(criado)) throw new Error("nao deveria falhar");
    local.sessoesPorUsuario.set(criado.origemUserId, 3);

    const r = await trocarPropriaSenha(
      local,
      criado.origemUserId,
      criado.senhaInicial!,
      "uma-senha-nova-bem-longa",
      async () => true
    );
    if (ehFalhaProvisionamento(r)) throw new Error("nao deveria falhar");

    expect(r.sessoesEncerradas).toBe(3);
    expect((await local.buscarUsuarioPorId(criado.origemUserId))!.deveTrocarSenha).toBe(false);
  });

  it("recusa repetir a senha atual", async () => {
    const criado = await provisionarUsuario(local, provider, ATOR, PEDIDO);
    if (ehFalhaProvisionamento(criado)) throw new Error("nao deveria falhar");

    const r = await trocarPropriaSenha(
      local,
      criado.origemUserId,
      "mesma-senha-longa-1",
      "mesma-senha-longa-1",
      async () => true
    );
    expect(ehFalhaProvisionamento(r)).toBe(true);
  });
});

describe("reconciliacao com linha *shadow* existente", () => {
  it("vincula a linha ja existente em app.users em vez de criar outra", async () => {
    // Simula o usuario que veio da migracao *shadow*: existe nos dois lados,
    // com o mesmo nome, e sem projecao declarada.
    provider.usersSqlServer.push({ id: 7, username: "servidor.legado", password_hash: "hash-antigo" });
    await local.criarUsuario({
      username: "servidor.legado",
      passwordHash: "hash-antigo",
      role: "analista",
      canViewFullCnpj: false,
      deveTrocarSenha: false
    });

    const r = await provisionarUsuario(local, provider, ATOR, {
      ...PEDIDO,
      username: "servidor.legado",
      vincularUsuarioExistente: true,
      idempotencyKey: "chave-legado"
    });
    if (ehFalhaProvisionamento(r)) throw new Error("nao deveria falhar");

    expect(r.reconciliouLinhaExistente).toBe(true);
    expect(r.principalUserId).toBe(7);
    // Nenhuma linha nova em app.users: a autoria historica daquele id continua
    // sendo da mesma pessoa.
    expect(provider.usersSqlServer).toHaveLength(1);
    expect(provider.eventos.map((e) => e.acao)).toContain("PRINCIPAL_RECONCILIADO");
  });
});
