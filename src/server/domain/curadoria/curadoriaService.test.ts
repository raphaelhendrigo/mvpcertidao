import { describe, expect, it } from "vitest";
import type { IdempotencyProof, PersistenceProvider, SqlParam } from "../../db/appDb/persistenceProvider";
import { toNamedParameters } from "../../db/appDb/sqlServerProvider";
import type { CasoCuradoria } from "./curadoriaRepository";
import {
  assumirCaso,
  calcularDesfecho,
  carregarSujeito,
  decidir,
  desfechoRecusado,
  inferirAcaoSemantica,
  obterCasoDetalhado,
  resumirSujeito,
  rodadaDoEstado,
  type ContextoDesfecho
} from "./curadoriaService";
import type { EntradaDecisao } from "./decisoes";
import { avaliarTransicao, ESTADOS_CASO } from "./estadosCaso";

function decisao(overrides: Partial<EntradaDecisao> = {}): EntradaDecisao {
  return {
    resultado: "CONFIRMAR_CORRECAO_PROPOSTA",
    relacao: null,
    justificativa: "Conferido no processo TC/000123/2019, fls. 12.",
    evidenciasVistas: ["ev-1"],
    propoeValor: false,
    contradizEvidencia: false,
    rodada: "PRIMEIRA",
    ...overrides
  };
}

function ctx(overrides: Partial<ContextoDesfecho> = {}): ContextoDesfecho {
  return {
    estadoAtual: "EM_ANALISE",
    acao: "FUSAO_IDENTIDADE",
    afetaCertidao: true,
    fila: "OPERACAO",
    decisao: decisao(),
    autorUsuarioId: 1,
    primeira: null,
    ...overrides
  };
}

describe("a rodada e derivada do ESTADO, nunca declarada pelo cliente", () => {
  it("mapeia os tres estados que admitem decisao", () => {
    expect(rodadaDoEstado("EM_ANALISE")).toBe("PRIMEIRA");
    expect(rodadaDoEstado("AGUARDANDO_CONFERENCIA")).toBe("CONFERENCIA");
    expect(rodadaDoEstado("DIVERGENTE")).toBe("ADJUDICACAO");
  });

  it("os demais estados nao admitem decisao", () => {
    const semDecisao = ESTADOS_CASO.filter(
      (e) => e !== "EM_ANALISE" && e !== "AGUARDANDO_CONFERENCIA" && e !== "DIVERGENTE"
    );
    for (const estado of semDecisao) {
      expect(rodadaDoEstado(estado)).toBeNull();
    }
  });

  it("recusa decidir a partir de um estado sem rodada", () => {
    const r = calcularDesfecho(ctx({ estadoAtual: "NOVO" }));
    expect(desfechoRecusado(r)).toBe(true);
    if (desfechoRecusado(r)) expect(r.codigo).toBe("ESTADO_SEM_DECISAO");
  });
});

describe("desfecho da primeira rodada", () => {
  it("acao que exige dois usuarios vai para conferencia", () => {
    const r = calcularDesfecho(ctx({ acao: "FUSAO_IDENTIDADE" }));
    expect(desfechoRecusado(r)).toBe(false);
    if (!desfechoRecusado(r)) expect(r.estadoAlvo).toBe("AGUARDANDO_CONFERENCIA");
  });

  it("acao de baixo impacto sem efeito na certidao valida direto", () => {
    const r = calcularDesfecho(
      ctx({ acao: "CLASSIFICACAO_BAIXO_IMPACTO", afetaCertidao: false })
    );
    if (!desfechoRecusado(r)) expect(r.estadoAlvo).toBe("VALIDADO");
  });

  it("rejeitar suspeita de baixo impacto vai direto para REJEITADO", () => {
    const r = calcularDesfecho(
      ctx({
        acao: "CLASSIFICACAO_BAIXO_IMPACTO",
        afetaCertidao: false,
        decisao: decisao({ resultado: "REJEITAR_SUSPEITA" })
      })
    );
    if (!desfechoRecusado(r)) expect(r.estadoAlvo).toBe("REJEITADO");
  });

  it("evidencia insuficiente leva a AGUARDANDO_EVIDENCIA", () => {
    const r = calcularDesfecho(ctx({ decisao: decisao({ resultado: "EVIDENCIA_INSUFICIENTE" }) }));
    if (!desfechoRecusado(r)) {
      expect(r.estadoAlvo).toBe("AGUARDANDO_EVIDENCIA");
      expect(r.motivo).toBe("SOLICITAR_EVIDENCIA");
    }
  });

  it("encaminhar a supervisao vai para conferencia mesmo em acao de baixo impacto", () => {
    const r = calcularDesfecho(
      ctx({
        acao: "CLASSIFICACAO_BAIXO_IMPACTO",
        afetaCertidao: false,
        decisao: decisao({ resultado: "ENCAMINHAR_SUPERVISAO" })
      })
    );
    if (!desfechoRecusado(r)) expect(r.estadoAlvo).toBe("AGUARDANDO_CONFERENCIA");
  });

  it("REABRIR nao e uma decisao de revisao", () => {
    const r = calcularDesfecho(ctx({ decisao: decisao({ resultado: "REABRIR" }) }));
    expect(desfechoRecusado(r)).toBe(true);
    if (desfechoRecusado(r)) expect(r.codigo).toBe("RESULTADO_INCOMPATIVEL");
  });
});

describe("desfecho da conferencia", () => {
  const base = ctx({ estadoAtual: "AGUARDANDO_CONFERENCIA", autorUsuarioId: 2 });

  it("concordancia leva a VALIDADO", () => {
    const r = calcularDesfecho({
      ...base,
      primeira: { autorUsuarioId: 1, decisao: decisao() }
    });
    if (!desfechoRecusado(r)) expect(r.estadoAlvo).toBe("VALIDADO");
  });

  it("divergencia leva a DIVERGENTE", () => {
    const r = calcularDesfecho({
      ...base,
      decisao: decisao({ resultado: "REJEITAR_SUSPEITA" }),
      primeira: { autorUsuarioId: 1, decisao: decisao({ resultado: "CONFIRMAR_PROBLEMA" }) }
    });
    if (!desfechoRecusado(r)) expect(r.estadoAlvo).toBe("DIVERGENTE");
  });

  it("recusa conferencia do mesmo usuario", () => {
    const r = calcularDesfecho({
      ...base,
      autorUsuarioId: 1,
      primeira: { autorUsuarioId: 1, decisao: decisao() }
    });
    expect(desfechoRecusado(r)).toBe(true);
    if (desfechoRecusado(r)) expect(r.codigo).toBe("CONFERENCIA_MESMO_USUARIO");
  });

  it("recusa conferencia sem primeira decisao", () => {
    const r = calcularDesfecho({ ...base, primeira: null });
    expect(desfechoRecusado(r)).toBe(true);
    if (desfechoRecusado(r)) expect(r.codigo).toBe("CONFERENCIA_SEM_PRIMEIRA");
  });
});

describe("desfecho da adjudicacao", () => {
  const base = ctx({ estadoAtual: "DIVERGENTE", autorUsuarioId: 9 });

  it("resolve para VALIDADO", () => {
    const r = calcularDesfecho(base);
    if (!desfechoRecusado(r)) {
      expect(r.estadoAlvo).toBe("VALIDADO");
      expect(r.motivo).toBe("ADJUDICAR");
    }
  });

  it("resolve para REJEITADO", () => {
    const r = calcularDesfecho({ ...base, decisao: decisao({ resultado: "REJEITAR_SUSPEITA" }) });
    if (!desfechoRecusado(r)) expect(r.estadoAlvo).toBe("REJEITADO");
  });

  it("nao cabe encaminhar de novo na instancia final", () => {
    const r = calcularDesfecho({ ...base, decisao: decisao({ resultado: "ENCAMINHAR_SUPERVISAO" }) });
    expect(desfechoRecusado(r)).toBe(true);
    if (desfechoRecusado(r)) expect(r.codigo).toBe("RESULTADO_INCOMPATIVEL");
  });
});

describe("todo desfecho e aceito pela maquina de estados", () => {
  /**
   * Guarda de integracao entre as duas pecas. Sem isto, `calcularDesfecho`
   * poderia devolver uma transicao que o dominio recusa, e o erro so apareceria
   * em producao no momento da gravacao.
   */
  const cenarios: Array<[string, ContextoDesfecho]> = [
    ["primeira com dupla revisao", ctx()],
    ["primeira direta", ctx({ acao: "CLASSIFICACAO_BAIXO_IMPACTO", afetaCertidao: false })],
    [
      "primeira rejeitando",
      ctx({
        acao: "CLASSIFICACAO_BAIXO_IMPACTO",
        afetaCertidao: false,
        decisao: decisao({ resultado: "REJEITAR_SUSPEITA" })
      })
    ],
    ["primeira sem evidencia", ctx({ decisao: decisao({ resultado: "EVIDENCIA_INSUFICIENTE" }) })],
    [
      "conferencia concordante",
      ctx({
        estadoAtual: "AGUARDANDO_CONFERENCIA",
        autorUsuarioId: 2,
        primeira: { autorUsuarioId: 1, decisao: decisao() }
      })
    ],
    [
      "conferencia divergente",
      ctx({
        estadoAtual: "AGUARDANDO_CONFERENCIA",
        autorUsuarioId: 2,
        decisao: decisao({ resultado: "NAO_APLICAVEL" }),
        primeira: { autorUsuarioId: 1, decisao: decisao() }
      })
    ],
    ["adjudicacao", ctx({ estadoAtual: "DIVERGENTE", autorUsuarioId: 9 })]
  ];

  it.each(cenarios)("%s produz transicao valida", (_nome, contexto) => {
    const r = calcularDesfecho(contexto);
    expect(desfechoRecusado(r)).toBe(false);
    if (desfechoRecusado(r)) return;
    const t = avaliarTransicao(contexto.estadoAtual, r.estadoAlvo, r.motivo, {
      possuiPropostaElegivel: true
    });
    expect(t.permitida).toBe(true);
  });

  it("nenhum desfecho publica direto na camada curada", () => {
    for (const [, contexto] of cenarios) {
      const r = calcularDesfecho(contexto);
      if (desfechoRecusado(r)) continue;
      expect(r.estadoAlvo).not.toBe("PUBLICADO_NA_CAMADA_CURADA");
    }
  });
});

describe("inferencia conservadora da acao semantica", () => {
  const caso = { afetaCertidao: false } as CasoCuradoria;

  it("afirmar mesmo estabelecimento e fusao de identidade", () => {
    expect(inferirAcaoSemantica(caso, decisao({ relacao: "MESMO_ESTABELECIMENTO" }))).toBe(
      "FUSAO_IDENTIDADE"
    );
  });

  it("afirmar entidades distintas e separacao de identidade", () => {
    expect(inferirAcaoSemantica(caso, decisao({ relacao: "ENTIDADES_DISTINTAS" }))).toBe(
      "SEPARACAO_IDENTIDADE"
    );
  });

  it("propor valor e associacao de identificador", () => {
    expect(inferirAcaoSemantica(caso, decisao({ propoeValor: true }))).toBe("ASSOCIACAO_CNPJ_AUSENTE");
  });

  it("caso que afeta a certidao nao cai em baixo impacto", () => {
    const afeta = { afetaCertidao: true } as CasoCuradoria;
    expect(inferirAcaoSemantica(afeta, decisao())).toBe("INCLUSAO_VINCULO");
  });
});

// ---------------------------------------------------------------------------
// Serviço com provider falso
// ---------------------------------------------------------------------------

type Linha = Record<string, unknown>;

class FakeProvider implements PersistenceProvider {
  readonly kind = "sqlserver" as const;
  chamadas: Array<{ sql: string; params: SqlParam[] }> = [];

  constructor(
    private readonly rotas: {
      caso?: Linha | null;
      decisoes?: Linha[];
      perfis?: string[];
      idempotencia?: Linha | null;
      linhasUpdateReserva?: Linha[];
      linhasUpdateVersao?: Linha[];
      /** O usuario existe em `app.users` do banco da curadoria? */
      usuarioProvisionado?: boolean;
      /**
       * Id do PRINCIPAL projetado (ADR-022). Por padrao espelha o id de origem,
       * que e o caso dos usuarios vindos da migracao *shadow*; um teste que
       * precise provar a DISTINCAO entre os dois passa um valor diferente.
       */
      principalUserId?: number;
    } = {}
  ) {}

  private registrar(sql: string, params: SqlParam[]): void {
    const { total } = toNamedParameters(sql);
    if (total !== params.length) {
      throw new Error(`Parametros incompativeis: espera ${total}, recebeu ${params.length}. ${sql.slice(0, 90)}`);
    }
    this.chamadas.push({ sql, params });
  }

  async get<T = Linha>(sql: string, params: SqlParam[] = []): Promise<T | undefined> {
    this.registrar(sql, params);
    if (sql.includes("FROM dq.curadoria_casos WHERE id")) return (this.rotas.caso ?? undefined) as T | undefined;
    if (sql.includes("FROM dq.curadoria_idempotencia")) return (this.rotas.idempotencia ?? undefined) as T | undefined;
    if (sql.includes("FROM dq.curadoria_propostas")) return { total: 0 } as T;
    /**
     * PROJECAO de principal. Vem antes de qualquer rota de `app.users`, porque
     * e a primeira pergunta que `carregarSujeito` faz agora.
     *
     * `usuarioProvisionado: false` apaga a projecao, e nao so a linha de
     * `app.users`: sem projecao o sujeito nasce sem principal e sem perfil, que
     * e o comportamento que a ADR-022 define.
     */
    if (sql.includes("FROM app.curadoria_principal")) {
      if (this.rotas.usuarioProvisionado === false) return undefined;
      return {
        user_id: this.rotas.principalUserId ?? Number(params[1]),
        origem_user_id: Number(params[1]),
        username: "projetado",
        estado: "ATIVO",
        projetado_em: "2026-09-18T10:00:00.000Z",
        reconciliado_em: null
      } as T;
    }
    // Antes do COUNT generico: a checagem de provisionamento do usuario e
    // uma consulta a `app.users`, e o default aqui e "existe".
    if (sql.includes("FROM app.users WHERE id")) {
      return { total: this.rotas.usuarioProvisionado === false ? 0 : 1 } as T;
    }
    if (sql.includes("COUNT(*)")) return { total: 0 } as T;
    return undefined;
  }

  async all<T = Linha>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    this.registrar(sql, params);
    if (sql.includes("FROM app.user_perfis_curadoria")) {
      return (this.rotas.perfis ?? []).map((p) => ({ perfil: p })) as T[];
    }
    if (sql.includes("FROM dq.curadoria_decisoes d")) return (this.rotas.decisoes ?? []) as T[];
    if (sql.includes("DISTINCT autor_user_id")) {
      return (this.rotas.decisoes ?? []).map((d) => ({ autor_user_id: d.autor_user_id })) as T[];
    }
    if (sql.includes("SET reservado_por = ?")) return (this.rotas.linhasUpdateReserva ?? []) as T[];
    if (sql.includes("SET estado = ?")) return (this.rotas.linhasUpdateVersao ?? []) as T[];
    if (sql.includes("INSERT INTO dq.curadoria_decisoes")) return [{ id: "dec-1" }] as T[];
    return [];
  }

  async run(sql: string, params: SqlParam[] = []): Promise<void> {
    this.registrar(sql, params);
  }

  async runIdempotent(sql: string, params: SqlParam[], _prova: IdempotencyProof): Promise<void> {
    this.registrar(sql, params);
  }

  async runMany(statements: Array<{ sql: string; params?: SqlParam[] }>): Promise<void> {
    for (const s of statements) await this.run(s.sql, s.params ?? []);
  }

  async transaction<T>(work: (tx: PersistenceProvider) => Promise<T>): Promise<T> {
    return work(this);
  }

  async close(): Promise<void> {}
}

const CASO: Linha = {
  id: "11111111-1111-1111-1111-111111111111",
  codigo_publico: "CUR-2026-0001",
  assunto: "CNPJ_EM_MULTIPLOS_CADASTROS",
  fila: "OPERACAO",
  estado: "AGUARDANDO_CONFERENCIA",
  prioridade: 80,
  motivo_prioridade: "",
  exige_dois_usuarios: true,
  afeta_certidao: true,
  run_id: null,
  snapshot_id: null,
  reservado_por: 7,
  reservado_ate: null,
  criado_em: "2026-09-17T10:00:00.000Z",
  atualizado_em: "2026-09-17T10:00:00.000Z",
  versao: "0x0000000000000ABC"
};

const DECISAO_DE_OUTRO: Linha = {
  id: "dec-0",
  caso_id: CASO.id,
  rodada: "PRIMEIRA",
  autor_user_id: 7,
  username: "servidor.um",
  resultado: "CONFIRMAR_CORRECAO_PROPOSTA",
  relacao: "MESMO_ESTABELECIMENTO",
  justificativa: "Conferido.",
  evidencias_json: '["ev-1"]',
  registrado_em: "2026-09-17T11:00:00.000Z"
};

const SESSAO = {
  usuarioId: 7,
  username: "servidor.um",
  papelLegado: "analista" as const,
  podeVerCnpjIntegral: false
};

describe("servico — perfis e capacidades", () => {
  it("perfil desconhecido na tabela e ignorado, nao derruba o carregamento", async () => {
    const p = new FakeProvider({ perfis: ["revisor_cp", "perfil_de_versao_futura"] });
    const sujeito = await carregarSujeito(p, SESSAO);
    expect(sujeito.perfisCuradoria).toEqual(["revisor_cp"]);
  });

  it("sem perfil atribuido cai na derivacao conservadora", async () => {
    const p = new FakeProvider({ perfis: [] });
    const sujeito = await carregarSujeito(p, SESSAO);
    const resumo = resumirSujeito(sujeito);
    expect(resumo.perfisAtribuidosExplicitamente).toBe(false);
    expect(resumo.perfis).toEqual(["auditor"]);
    expect(resumo.capacidades).not.toContain("curadoria.decisao.registrar");
  });
});

describe("servico — segregacao de funcoes ponta a ponta", () => {
  it("quem registrou a primeira decisao NAO confere o proprio caso", async () => {
    const p = new FakeProvider({
      caso: CASO,
      decisoes: [DECISAO_DE_OUTRO], // autor 7 = o mesmo da sessao
      perfis: ["revisor_cp", "conferente_cp"],
      linhasUpdateVersao: [{ versao: "0x0000000000000ABD" }]
    });
    const sujeito = await carregarSujeito(p, SESSAO);
    const r = await decidir(p, sujeito, {
      casoId: String(CASO.id),
      decisao: decisao({ rodada: "PRIMEIRA" }),
      versaoCasoVista: "0x0000000000000ABC",
      idempotencyKey: "idem-abc-123",
      proposta: null
    });
    expect((r as { ok: boolean }).ok).toBe(false);
    if ((r as { ok: boolean }).ok === false) {
      expect((r as { codigo: string }).codigo).toBe("SEGREGACAO_FUNCOES");
    }
    // Nada foi gravado.
    expect(p.chamadas.some((c) => c.sql.includes("INSERT INTO dq.curadoria_decisoes"))).toBe(false);
  });

  it("outra pessoa confere normalmente", async () => {
    const p = new FakeProvider({
      caso: { ...CASO, reservado_por: 8 },
      decisoes: [DECISAO_DE_OUTRO], // autor 7
      perfis: ["conferente_cp"],
      linhasUpdateVersao: [{ versao: "0x0000000000000ABD" }]
    });
    const sujeito = await carregarSujeito(p, { ...SESSAO, usuarioId: 8, username: "servidor.dois" });
    const r = await decidir(p, sujeito, {
      casoId: String(CASO.id),
      decisao: decisao({ relacao: "MESMO_ESTABELECIMENTO" }),
      versaoCasoVista: "0x0000000000000ABC",
      idempotencyKey: "idem-abc-124",
      proposta: null
    });
    expect((r as { ok: boolean }).ok).toBe(true);
  });
});

describe("servico — segregacao tambem na RESERVA", () => {
  it("quem decidiu nao consegue nem assumir a rodada de conferencia", async () => {
    // Sem esta guarda, o autor da 1a decisao reservaria o caso, jamais poderia
    // decidir (a segregacao bloqueia) e travaria a conferencia ate a reserva
    // expirar. Impasse encontrado pela verificacao de fluxo no banco real.
    const p = new FakeProvider({
      caso: { ...CASO, reservado_por: null },
      decisoes: [DECISAO_DE_OUTRO], // autor 7 = a propria sessao
      perfis: ["revisor_cp", "conferente_cp"],
      linhasUpdateReserva: [{ id: CASO.id, versao: "0x1", reservado_ate: "x" }]
    });
    const sujeito = await carregarSujeito(p, SESSAO);
    const r = await assumirCaso(p, sujeito, String(CASO.id), 30);
    expect((r as { ok: boolean }).ok).toBe(false);
    if ((r as { ok: boolean }).ok === false) {
      expect((r as { codigo: string }).codigo).toBe("SEGREGACAO_FUNCOES");
    }
    // Nenhum UPDATE de reserva foi emitido.
    expect(p.chamadas.some((c) => c.sql.includes("SET reservado_por = ?"))).toBe(false);
  });

  it("outra pessoa assume a conferencia normalmente", async () => {
    const p = new FakeProvider({
      caso: { ...CASO, reservado_por: null },
      decisoes: [DECISAO_DE_OUTRO], // autor 7
      perfis: ["conferente_cp"],
      linhasUpdateReserva: [{ id: CASO.id, versao: "0x1", reservado_ate: "x" }]
    });
    const sujeito = await carregarSujeito(p, { ...SESSAO, usuarioId: 8 });
    const r = await assumirCaso(p, sujeito, String(CASO.id), 30);
    expect((r as { ok: boolean }).ok).toBe(true);
  });
});

describe("servico — a rodada declarada pelo cliente e ignorada", () => {
  it("cliente diz PRIMEIRA, mas o estado manda CONFERENCIA", async () => {
    const p = new FakeProvider({
      caso: { ...CASO, reservado_por: 8 },
      decisoes: [DECISAO_DE_OUTRO],
      perfis: ["conferente_cp"],
      linhasUpdateVersao: [{ versao: "0x1" }]
    });
    const sujeito = await carregarSujeito(p, { ...SESSAO, usuarioId: 8 });
    await decidir(p, sujeito, {
      casoId: String(CASO.id),
      // O cliente MENTE aqui de proposito.
      decisao: decisao({ rodada: "PRIMEIRA", relacao: "MESMO_ESTABELECIMENTO" }),
      versaoCasoVista: "0x0000000000000ABC",
      idempotencyKey: "idem-abc-125",
      proposta: null
    });
    const insercao = p.chamadas.find((c) => c.sql.includes("INSERT INTO dq.curadoria_decisoes"));
    expect(insercao?.params).toContain("CONFERENCIA");
    expect(insercao?.params).not.toContain("PRIMEIRA");
  });
});

describe("servico — cegamento da amostra-ouro acontece no SERVIDOR", () => {
  it("o primeiro voto nao chega ao cliente que ainda nao decidiu", async () => {
    const p = new FakeProvider({
      caso: { ...CASO, fila: "AMOSTRA_OURO", reservado_por: 8 },
      decisoes: [DECISAO_DE_OUTRO],
      perfis: ["conferente_cp"]
    });
    const sujeito = await carregarSujeito(p, { ...SESSAO, usuarioId: 8 });
    const r = await obterCasoDetalhado(p, sujeito, String(CASO.id));
    expect((r as { ok: boolean }).ok).toBe(true);
    if ((r as { ok: boolean }).ok !== true) return;
    const detalhe = (r as { detalhe: { decisoes: unknown[]; primeiroVotoOculto: boolean } }).detalhe;
    expect(detalhe.decisoes).toHaveLength(0);
    expect(detalhe.primeiroVotoOculto).toBe(true);
  });

  it("na fila de operacao o voto anterior aparece", async () => {
    const p = new FakeProvider({
      caso: { ...CASO, reservado_por: 8 },
      decisoes: [DECISAO_DE_OUTRO],
      perfis: ["conferente_cp"]
    });
    const sujeito = await carregarSujeito(p, { ...SESSAO, usuarioId: 8 });
    const r = await obterCasoDetalhado(p, sujeito, String(CASO.id));
    if ((r as { ok: boolean }).ok !== true) return;
    const detalhe = (r as { detalhe: { decisoes: unknown[]; primeiroVotoOculto: boolean } }).detalhe;
    expect(detalhe.decisoes).toHaveLength(1);
    expect(detalhe.primeiroVotoOculto).toBe(false);
  });
});

describe("servico — identidade entre providers", () => {
  /**
   * A sessao vem do sql.js; as FKs da curadoria apontam para o `app.users` do
   * SQL Server. Sem esta guarda, assumir um caso produzia violacao de FOREIGN
   * KEY e 500 "erro interno" — verificado contra o banco de laboratorio.
   */
  it("usuario ausente no banco da curadoria recebe recusa explicativa, nao 500", async () => {
    const p = new FakeProvider({
      caso: { ...CASO, estado: "NOVO", reservado_por: null },
      perfis: ["revisor_cp"],
      usuarioProvisionado: false
    });
    const sujeito = await carregarSujeito(p, SESSAO);
    const r = await assumirCaso(p, sujeito, String(CASO.id), 30);
    expect((r as { ok: boolean }).ok).toBe(false);
    expect((r as { codigo: string }).codigo).toBe("USUARIO_NAO_PROVISIONADO");
    expect((r as { status: number }).status).toBe(409);
    // Nenhuma tentativa de escrita chegou a ser emitida.
    expect(p.chamadas.some((c) => c.sql.includes("SET reservado_por = ?"))).toBe(false);
  });

  it("decidir tambem recusa antes de tentar gravar", async () => {
    const p = new FakeProvider({ caso: CASO, perfis: ["revisor_cp"], usuarioProvisionado: false });
    const sujeito = await carregarSujeito(p, SESSAO);
    const r = await decidir(p, sujeito, {
      casoId: String(CASO.id),
      decisao: {
        resultado: "CONFIRMAR_PROBLEMA",
        relacao: null,
        justificativa: null,
        evidenciasVistas: [],
        propoeValor: false,
        rodada: "PRIMEIRA"
      },
      versaoCasoVista: "0x0000000000000ABC",
      idempotencyKey: "chave-de-teste-01"
    });
    expect((r as { codigo: string }).codigo).toBe("USUARIO_NAO_PROVISIONADO");
    expect(p.chamadas.some((c) => c.sql.includes("INSERT INTO dq.curadoria_decisoes"))).toBe(false);
  });
});
