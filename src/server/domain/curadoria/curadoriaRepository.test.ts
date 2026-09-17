import { describe, expect, it } from "vitest";
import type {
  IdempotencyProof,
  PersistenceProvider,
  SqlParam
} from "../../db/appDb/persistenceProvider";
import { toNamedParameters } from "../../db/appDb/sqlServerProvider";
import type { EntradaDecisao } from "./decisoes";
import {
  avaliarIdempotencia,
  ehTokenVersaoValido,
  hashPayload,
  hashPedidoDecisao,
  liberarReserva,
  listarFila,
  registrarCasoDetectado,
  registrarDecisao,
  renovarReserva,
  reservarCaso,
  type RegistroDecisao
} from "./curadoriaRepository";

type Chamada = { sql: string; params: SqlParam[]; emTransacao: boolean };

/**
 * Provider FALSO com roteador de respostas. Verifica o que o repositorio EMITE
 * (SQL, parametros, agrupamento transacional) sem servidor.
 *
 * Ele valida a CONTAGEM DE PARAMETROS com `toNamedParameters`, a MESMA funcao
 * que o `SqlServerPersistenceProvider` usa. Isso nao e zelo decorativo: a
 * primeira versao deste repositorio escrevia `@p0` a mao, o provider real conta
 * apenas `?`, e o erro so apareceu ao rodar contra o banco. Com esta checagem, a
 * classe inteira de erro cai aqui.
 *
 * O que ele NAO verifica: a semantica do T-SQL. Isso exige o banco vivo —
 * `npm run curadoria:verificar`.
 */
class FakeProvider implements PersistenceProvider {
  readonly kind = "sqlserver" as const;
  chamadas: Chamada[] = [];
  transacoes = 0;
  rollbacks = 0;
  provasIdempotencia: IdempotencyProof[] = [];

  constructor(
    private readonly rotas: {
      caso?: Record<string, unknown> | null;
      idempotencia?: Record<string, unknown> | null;
      linhasUpdateReserva?: Record<string, unknown>[];
      linhasUpdateVersao?: Record<string, unknown>[];
      total?: number;
      itensFila?: Record<string, unknown>[];
      autores?: number[];
    } = {},
    private readonly emTransacao = false
  ) {}

  private registrar(sql: string, params: SqlParam[]): void {
    const { total } = toNamedParameters(sql);
    if (total !== params.length) {
      throw new Error(
        `Numero de parametros incompativel: a consulta espera ${total} e recebeu ${params.length}. SQL: ${sql.slice(0, 120)}`
      );
    }
    this.chamadas.push({ sql, params, emTransacao: this.emTransacao });
  }

  async get<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | undefined> {
    this.registrar(sql, params);
    if (sql.includes("FROM dq.curadoria_casos WHERE id")) {
      return (this.rotas.caso ?? undefined) as T | undefined;
    }
    if (sql.includes("FROM dq.curadoria_idempotencia")) {
      return (this.rotas.idempotencia ?? undefined) as T | undefined;
    }
    if (sql.includes("COUNT(*)")) {
      return { total: this.rotas.total ?? 0 } as T;
    }
    return undefined;
  }

  async all<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    this.registrar(sql, params);
    if (sql.includes("SET reservado_por = ?")) {
      return (this.rotas.linhasUpdateReserva ?? []) as T[];
    }
    if (sql.includes("SET estado = ?")) {
      return (this.rotas.linhasUpdateVersao ?? []) as T[];
    }
    if (sql.includes("UPDATE dq.curadoria_casos")) {
      return (this.rotas.linhasUpdateReserva ?? []) as T[];
    }
    if (sql.includes("INSERT INTO dq.curadoria_decisoes")) {
      return [{ id: "decisao-1" }] as T[];
    }
    if (sql.includes("DISTINCT autor_user_id")) {
      return (this.rotas.autores ?? []).map((id) => ({ autor_user_id: id })) as T[];
    }
    if (sql.includes("FROM dq.curadoria_casos WHERE")) {
      return (this.rotas.itensFila ?? []) as T[];
    }
    return [];
  }

  async run(sql: string, params: SqlParam[] = []): Promise<void> {
    this.registrar(sql, params);
  }

  async runIdempotent(sql: string, params: SqlParam[], prova: IdempotencyProof): Promise<void> {
    this.provasIdempotencia.push(prova);
    this.registrar(sql, params);
  }

  async runMany(statements: Array<{ sql: string; params?: SqlParam[] }>): Promise<void> {
    await this.transaction(async (tx) => {
      for (const s of statements) await tx.run(s.sql, s.params ?? []);
    });
  }

  async transaction<T>(work: (tx: PersistenceProvider) => Promise<T>): Promise<T> {
    this.transacoes += 1;
    const filho = new FakeProvider(this.rotas, true);
    filho.chamadas = this.chamadas;
    filho.provasIdempotencia = this.provasIdempotencia;
    const antes = this.chamadas.length;
    try {
      return await work(filho);
    } catch (erro) {
      this.rollbacks += 1;
      // Simula o rollback: o que foi emitido dentro da transacao nao vale.
      this.chamadas = this.chamadas.slice(0, antes);
      throw erro;
    }
  }

  async close(): Promise<void> {}
}

const CASO_BASE: Record<string, unknown> = {
  id: "11111111-1111-1111-1111-111111111111",
  codigo_publico: "CUR-2026-0001",
  assunto: "CNPJ_EM_MULTIPLOS_CADASTROS",
  fila: "OPERACAO",
  estado: "EM_ANALISE",
  prioridade: 80,
  motivo_prioridade: "Pode ocultar vinculo processual",
  exige_dois_usuarios: true,
  afeta_certidao: true,
  run_id: "run-1",
  snapshot_id: "snap-1",
  reservado_por: 5,
  reservado_ate: "2026-09-17T12:00:00.000Z",
  criado_em: "2026-09-17T10:00:00.000Z",
  atualizado_em: "2026-09-17T10:00:00.000Z",
  versao: "0x0000000000000ABC"
};

function decisao(overrides: Partial<EntradaDecisao> = {}): EntradaDecisao {
  return {
    resultado: "CONFIRMAR_PROBLEMA",
    relacao: null,
    justificativa: null,
    evidenciasVistas: ["ev-1"],
    propoeValor: false,
    contradizEvidencia: false,
    rodada: "PRIMEIRA",
    ...overrides
  };
}

function registro(overrides: Partial<RegistroDecisao> = {}): RegistroDecisao {
  return {
    casoId: String(CASO_BASE.id),
    autorUsuarioId: 5,
    rodada: "PRIMEIRA",
    decisao: decisao(),
    versaoCasoVista: "0x0000000000000ABC",
    estadoAlvo: "AGUARDANDO_CONFERENCIA",
    motivoTransicao: "REGISTRAR_DECISAO",
    proposta: null,
    idempotencyKey: "idem-1",
    correlacao: "req-1",
    ...overrides
  };
}

describe("contrato de placeholders do provider", () => {
  /**
   * Guarda de regressao explicita: o provider converte `?` posicional em
   * `@mvpPn`. Escrever `@p0` a mao faz `toNamedParameters` contar zero e a
   * chamada falhar com APP_DB_PARAM_MISMATCH.
   */
  it("o repositorio nao usa placeholders nomeados a mao", async () => {
    const p = new FakeProvider({ caso: CASO_BASE, linhasUpdateVersao: [{ versao: "0x1" }] });
    await registrarDecisao(p, registro());
    await listarFila(p, { fila: "OPERACAO", pagina: 1, tamanhoPagina: 10 });
    expect(p.chamadas.length).toBeGreaterThan(0);
    for (const c of p.chamadas) {
      expect(c.sql).not.toMatch(/@p\d+/);
    }
  });

  it("toda chamada tem a contagem de parametros que o provider real espera", async () => {
    // O FakeProvider lanca quando a contagem diverge; chegar ao fim ja prova.
    const p = new FakeProvider({
      caso: CASO_BASE,
      linhasUpdateVersao: [{ versao: "0x1" }],
      linhasUpdateReserva: [{ id: "x", versao: "0x1", reservado_ate: "y" }],
      total: 1,
      itensFila: [CASO_BASE]
    });
    await reservarCaso(p, String(CASO_BASE.id), 5, 30);
    await renovarReserva(p, String(CASO_BASE.id), 5, 30);
    await liberarReserva(p, String(CASO_BASE.id), 5);
    await listarFila(p, {
      fila: "OPERACAO",
      estados: ["NOVO", "REABERTO"],
      reservadoPor: 5,
      pagina: 2,
      tamanhoPagina: 10
    });
    await registrarDecisao(p, registro());
    expect(p.chamadas.length).toBeGreaterThan(5);
  });
});

describe("token de versao (rowversion opaco)", () => {
  it("aceita o formato hexadecimal de 8 bytes", () => {
    expect(ehTokenVersaoValido("0x0000000000000ABC")).toBe(true);
  });

  it("recusa numero, vazio e tamanho errado", () => {
    expect(ehTokenVersaoValido("2748")).toBe(false);
    expect(ehTokenVersaoValido("")).toBe(false);
    expect(ehTokenVersaoValido("0xABC")).toBe(false);
  });

  it("nunca e convertido para numero pelo repositorio", async () => {
    const p = new FakeProvider({ caso: CASO_BASE, linhasUpdateVersao: [{ versao: "0x0000000000000ABD" }] });
    await registrarDecisao(p, registro());
    const todos = p.chamadas.flatMap((c) => c.params);
    expect(todos).toContain("0x0000000000000ABC");
    expect(todos).not.toContain(2748);
  });
});

describe("reserva de tarefa — atomicidade", () => {
  it("reserva com sucesso quando o UPDATE condicional afeta a linha", async () => {
    const p = new FakeProvider({
      linhasUpdateReserva: [
        { id: CASO_BASE.id, versao: "0x0000000000000ABD", reservado_ate: "2026-09-17T12:30:00.000Z" }
      ]
    });
    const r = await reservarCaso(p, String(CASO_BASE.id), 5, 30);
    expect(r.reservado).toBe(true);
  });

  it("a escrita com OUTPUT roda DENTRO de transacao (desliga o retry de leitura)", async () => {
    const p = new FakeProvider({ linhasUpdateReserva: [{ id: CASO_BASE.id, versao: "0x1", reservado_ate: "x" }] });
    await reservarCaso(p, String(CASO_BASE.id), 5, 30);
    const update = p.chamadas.find((c) => c.sql.includes("UPDATE dq.curadoria_casos"));
    expect(update?.emTransacao).toBe(true);
    expect(p.transacoes).toBe(1);
  });

  it("distingue 'ja reservado' de 'estado incompativel'", async () => {
    const jaReservado = new FakeProvider({
      linhasUpdateReserva: [],
      caso: { ...CASO_BASE, estado: "NOVO" }
    });
    const r1 = await reservarCaso(jaReservado, String(CASO_BASE.id), 5, 30);
    expect(r1.reservado).toBe(false);
    if (!r1.reservado) expect(r1.codigo).toBe("JA_RESERVADO");

    const estadoRuim = new FakeProvider({
      linhasUpdateReserva: [],
      caso: { ...CASO_BASE, estado: "PUBLICADO_NA_CAMADA_CURADA" }
    });
    const r2 = await reservarCaso(estadoRuim, String(CASO_BASE.id), 5, 30);
    expect(r2.reservado).toBe(false);
    if (!r2.reservado) expect(r2.codigo).toBe("ESTADO_INCOMPATIVEL");
  });

  it("a condicao de reserva reaproveita reserva expirada", async () => {
    const p = new FakeProvider({ linhasUpdateReserva: [{ id: "x", versao: "0x1", reservado_ate: "y" }] });
    await reservarCaso(p, String(CASO_BASE.id), 5, 30);
    const sql = p.chamadas.find((c) => c.sql.includes("UPDATE dq.curadoria_casos"))?.sql ?? "";
    expect(sql).toContain("reservado_por IS NULL OR reservado_ate < SYSUTCDATETIME()");
  });

  it("so o dono renova e so o dono libera", async () => {
    const p = new FakeProvider({ linhasUpdateReserva: [{ id: "x" }] });
    await renovarReserva(p, String(CASO_BASE.id), 5, 30);
    await liberarReserva(p, String(CASO_BASE.id), 5);
    for (const c of p.chamadas.filter((x) => x.sql.includes("UPDATE dq.curadoria_casos"))) {
      expect(c.sql).toContain("reservado_por = ?");
    }
  });

  it("assumir NAO rebaixa um caso que aguarda conferencia", async () => {
    // Regressao: rebaixar para EM_ANALISE apagaria o fato de ja existir uma
    // primeira decisao, e a rodada seguinte seria calculada como PRIMEIRA —
    // destruindo a dupla revisao.
    const p = new FakeProvider({ linhasUpdateReserva: [{ id: "x", versao: "0x1", reservado_ate: "y" }] });
    await reservarCaso(p, String(CASO_BASE.id), 5, 30);
    const sql = p.chamadas.find((c) => c.sql.includes("SET reservado_por = ?"))?.sql ?? "";
    expect(sql).toContain("CASE WHEN estado IN");
    expect(sql).toContain("THEN N'EM_ANALISE' ELSE estado END");
  });

  it("a conferencia e a divergencia tambem podem ser assumidas", async () => {
    const p = new FakeProvider({ linhasUpdateReserva: [{ id: "x", versao: "0x1", reservado_ate: "y" }] });
    await reservarCaso(p, String(CASO_BASE.id), 5, 30);
    const chamada = p.chamadas.find((c) => c.sql.includes("SET reservado_por = ?"));
    expect(chamada?.params).toContain("AGUARDANDO_CONFERENCIA");
    expect(chamada?.params).toContain("DIVERGENTE");
  });

  it("liberar nao rebaixa um caso que aguarda conferencia", async () => {
    const p = new FakeProvider({ linhasUpdateReserva: [{ id: "x" }] });
    await liberarReserva(p, String(CASO_BASE.id), 5);
    const sql = p.chamadas.find((c) => c.sql.includes("reservado_por = NULL"))?.sql ?? "";
    expect(sql).toContain("CASE WHEN estado = N'EM_ANALISE' THEN N'NOVO' ELSE estado END");
  });

  it("a reserva nunca usa UPDLOCK nem READPAST", async () => {
    const p = new FakeProvider({ linhasUpdateReserva: [{ id: "x", versao: "0x1", reservado_ate: "y" }] });
    await reservarCaso(p, String(CASO_BASE.id), 5, 30);
    for (const c of p.chamadas) {
      expect(c.sql).not.toContain("UPDLOCK");
      expect(c.sql).not.toContain("READPAST");
    }
  });
});

describe("registro de decisao — guardas antes de tocar o banco", () => {
  it("recusa token de versao invalido sem emitir SQL", async () => {
    const p = new FakeProvider({ caso: CASO_BASE });
    const r = await registrarDecisao(p, registro({ versaoCasoVista: "2748" }));
    expect(r.registrado).toBe(false);
    if (!r.registrado) expect(r.codigo).toBe("TOKEN_VERSAO_INVALIDO");
    expect(p.chamadas).toHaveLength(0);
  });

  it("recusa decisao incoerente sem emitir SQL", async () => {
    const p = new FakeProvider({ caso: CASO_BASE });
    const r = await registrarDecisao(
      p,
      registro({ decisao: decisao({ resultado: "CONFIRMAR_PROBLEMA", propoeValor: true }) })
    );
    expect(r.registrado).toBe(false);
    if (!r.registrado) expect(r.codigo).toBe("DECISAO_INVALIDA");
    expect(p.chamadas).toHaveLength(0);
  });

  it("recusa caso inexistente", async () => {
    const p = new FakeProvider({ caso: null });
    const r = await registrarDecisao(p, registro());
    expect(r.registrado).toBe(false);
    if (!r.registrado) expect(r.codigo).toBe("CASO_INEXISTENTE");
  });

  it("recusa transicao invalida (nao publica de EM_ANALISE)", async () => {
    const p = new FakeProvider({ caso: CASO_BASE });
    const r = await registrarDecisao(
      p,
      registro({ estadoAlvo: "PUBLICADO_NA_CAMADA_CURADA", motivoTransicao: "PUBLICAR" })
    );
    expect(r.registrado).toBe(false);
    if (!r.registrado) expect(r.codigo).toBe("TRANSICAO_INVALIDA");
    expect(p.transacoes).toBe(0);
  });
});

describe("registro de decisao — atomicidade e concorrencia", () => {
  it("grava decisao, evento e idempotencia na MESMA transacao", async () => {
    const p = new FakeProvider({ caso: CASO_BASE, linhasUpdateVersao: [{ versao: "0x0000000000000ABD" }] });
    const r = await registrarDecisao(p, registro());
    expect(r.registrado).toBe(true);
    expect(p.transacoes).toBe(1);

    const dentro = p.chamadas.filter((c) => c.emTransacao).map((c) => c.sql);
    expect(dentro.some((s) => s.includes("UPDATE dq.curadoria_casos"))).toBe(true);
    expect(dentro.some((s) => s.includes("INSERT INTO dq.curadoria_decisoes"))).toBe(true);
    expect(dentro.some((s) => s.includes("INSERT INTO audit.curadoria_eventos"))).toBe(true);
    expect(dentro.some((s) => s.includes("INSERT INTO dq.curadoria_idempotencia"))).toBe(true);
  });

  it("conflito de versao devolve CONFLITO_VERSAO e nada persiste", async () => {
    const p = new FakeProvider({ caso: CASO_BASE, linhasUpdateVersao: [] });
    const r = await registrarDecisao(p, registro());
    expect(r.registrado).toBe(false);
    if (!r.registrado) expect(r.codigo).toBe("CONFLITO_VERSAO");
    expect(p.rollbacks).toBe(1);
    expect(p.chamadas.some((c) => c.sql.includes("INSERT INTO dq.curadoria_decisoes"))).toBe(false);
  });

  it("a decisao LIBERA a reserva na mesma transacao", async () => {
    // Regressao encontrada pela verificacao de fluxo contra o banco real: sem
    // liberar, o caso ia para AGUARDANDO_CONFERENCIA ainda reservado por quem
    // acabou de decidir, e o segundo revisor recebia RESERVA_DE_OUTRO_USUARIO.
    // A dupla revisao simplesmente nao acontecia.
    const p = new FakeProvider({ caso: CASO_BASE, linhasUpdateVersao: [{ versao: "0x1" }] });
    await registrarDecisao(p, registro());
    const update = p.chamadas.find((c) => c.sql.includes("SET estado = ?"));
    expect(update?.sql).toContain("reservado_por = NULL");
    expect(update?.sql).toContain("reservado_ate = NULL");
    expect(update?.emTransacao).toBe(true);
  });

  it("a trava de versao converte o token no banco, nao no TypeScript", async () => {
    const p = new FakeProvider({ caso: CASO_BASE, linhasUpdateVersao: [{ versao: "0x1" }] });
    await registrarDecisao(p, registro());
    const update = p.chamadas.find((c) => c.sql.includes("SET estado = ?"));
    expect(update?.sql).toContain("versao = CONVERT(BINARY(8), ?, 1)");
  });

  it("a proposta so e elegivel quando o estado alvo e VALIDADO", async () => {
    const p = new FakeProvider({ caso: CASO_BASE, linhasUpdateVersao: [{ versao: "0x1" }] });
    await registrarDecisao(
      p,
      registro({
        decisao: decisao({
          resultado: "PROPOR_OUTRA_CORRECAO",
          propoeValor: true,
          justificativa: "Conferido no processo TC/000123/2019, fls. 12.",
          evidenciasVistas: ["ev-1"]
        }),
        estadoAlvo: "AGUARDANDO_CONFERENCIA",
        proposta: {
          campo: "cnpj",
          valorOriginalMascarado: null,
          valorOriginalHash: null,
          valorPropostoMascarado: "12.***.***/0001-**",
          valorPropostoHash: "hash",
          origem: "REVISOR"
        }
      })
    );
    const insercao = p.chamadas.find((c) => c.sql.includes("INSERT INTO dq.curadoria_propostas"));
    expect(insercao?.params).toContain(false);
  });

  it("nenhum valor viaja interpolado no SQL: tudo e parametro", async () => {
    const p = new FakeProvider({ caso: CASO_BASE, linhasUpdateVersao: [{ versao: "0x1" }] });
    await registrarDecisao(p, registro({ correlacao: "req-injecao'; DROP TABLE app.users; --" }));
    for (const c of p.chamadas) {
      expect(c.sql).not.toContain("DROP TABLE");
    }
  });
});

describe("idempotencia", () => {
  it("chave nova e reportada como NOVA", async () => {
    const p = new FakeProvider({ idempotencia: null });
    expect((await avaliarIdempotencia(p, "k", "h")).situacao).toBe("NOVA");
  });

  it("mesma chave com mesmo payload e REPETIDA", async () => {
    const p = new FakeProvider({ idempotencia: { payload_hash: "h", resultado_json: "{}" } });
    expect((await avaliarIdempotencia(p, "k", "h")).situacao).toBe("REPETIDA");
  });

  it("mesma chave com payload diferente e CONFLITO", async () => {
    const p = new FakeProvider({ idempotencia: { payload_hash: "outro", resultado_json: null } });
    expect((await avaliarIdempotencia(p, "k", "h")).situacao).toBe("CONFLITO");
  });

  it("requisicao repetida nao grava de novo", async () => {
    const hash = hashPedidoDecisao(registro());
    const p = new FakeProvider({
      caso: CASO_BASE,
      idempotencia: { payload_hash: hash, resultado_json: "{}" }
    });
    const r = await registrarDecisao(p, registro());
    expect(r.registrado).toBe(true);
    expect(p.transacoes).toBe(0);
    expect(p.chamadas.some((c) => c.sql.includes("INSERT INTO dq.curadoria_decisoes"))).toBe(false);
  });

  /**
   * O CENARIO REAL DA RESPOSTA PERDIDA.
   *
   * O teste anterior repete a requisicao com o caso AINDA em `EM_ANALISE` — ou
   * seja, simula um reenvio que nao chegou a gravar. Nao e esse o caso que a
   * idempotencia existe para resolver.
   *
   * O caso que importa e o outro: o servidor GRAVOU, o commit passou, e a
   * resposta se perdeu na rede. Quando o cliente reenvia, o caso ja mudou de
   * estado e o `rowversion` ja e outro. Se a idempotencia nao for consultada
   * ANTES das guardas de transicao e de versao, o reenvio recebe um erro — e o
   * revisor conclui que a decisao nao foi registrada.
   */
  it("resposta perdida APOS o commit: o reenvio devolve o desfecho original", async () => {
    const hash = hashPedidoDecisao(registro());
    // O caso como ele esta DEPOIS do commit: estado avancado e versao nova.
    const casoDepois = {
      ...CASO_BASE,
      estado: "AGUARDANDO_CONFERENCIA",
      reservado_por: null,
      reservado_ate: null,
      versao: "0x0000000000000ABD"
    };
    const p = new FakeProvider({
      caso: casoDepois,
      idempotencia: {
        payload_hash: hash,
        resultado_json: JSON.stringify({ casoId: String(CASO_BASE.id), estadoNovo: "AGUARDANDO_CONFERENCIA" })
      }
    });

    // O cliente reenvia exatamente o que enviou antes, inclusive o token velho.
    const r = await registrarDecisao(p, registro());

    expect(r.registrado, JSON.stringify(r)).toBe(true);
    if (r.registrado) expect(r.estadoNovo).toBe("AGUARDANDO_CONFERENCIA");
    // E nada e gravado de novo.
    expect(p.transacoes).toBe(0);
    expect(p.chamadas.some((c) => c.sql.includes("INSERT INTO dq.curadoria_decisoes"))).toBe(false);
  });

  /**
   * DUPLO CLIQUE: as duas requisicoes leem a idempotencia como NOVA antes de
   * qualquer uma gravar. A perdedora bate na trava de versao. O desfecho
   * correto e reproduzir o resultado da gemea, nao acusar conflito.
   */
  it("envio duplo simultaneo: a perdedora da corrida reproduz o desfecho, nao acusa conflito", async () => {
    const hash = hashPedidoDecisao(registro());
    let jaGravou = false;
    const p = new FakeProvider({ caso: CASO_BASE, linhasUpdateVersao: [] });
    const getOriginal = p.get.bind(p);
    // 1a leitura: NOVA (a gemea ainda nao commitou). 2a leitura (apos o
    // ConflitoVersaoError): REPETIDA, porque a gemea ja gravou.
    p.get = (async (sql: string, params: SqlParam[] = []) => {
      if (sql.includes("FROM dq.curadoria_idempotencia")) {
        const resposta = jaGravou
          ? {
              payload_hash: hash,
              resultado_json: JSON.stringify({
                casoId: String(CASO_BASE.id),
                estadoAnterior: "EM_ANALISE",
                estadoNovo: "AGUARDANDO_CONFERENCIA",
                versao: "0x0000000000000ABD"
              })
            }
          : undefined;
        jaGravou = true;
        return resposta;
      }
      return getOriginal(sql, params);
    }) as typeof p.get;

    const r = await registrarDecisao(p, registro());
    expect(r.registrado, JSON.stringify(r)).toBe(true);
    if (r.registrado) {
      expect(r.estadoNovo).toBe("AGUARDANDO_CONFERENCIA");
      expect(r.versao).toBe("0x0000000000000ABD");
    }
  });

  it("o hash do payload e CANONICO: a ordem das chaves nao altera a chave", () => {
    const a = hashPayload({ casoId: "c", autor: 5, decisao: { resultado: "X", relacao: null } });
    const b = hashPayload({ decisao: { relacao: null, resultado: "X" }, autor: 5, casoId: "c" });
    expect(a).toBe(b);
    // ...e conteudo diferente continua produzindo hash diferente.
    expect(hashPayload({ casoId: "c", autor: 6 })).not.toBe(hashPayload({ casoId: "c", autor: 5 }));
  });

  it("chave reusada com decisao diferente e recusada", async () => {
    const p = new FakeProvider({ caso: CASO_BASE, idempotencia: { payload_hash: "outro", resultado_json: null } });
    const r = await registrarDecisao(p, registro());
    expect(r.registrado).toBe(false);
    if (!r.registrado) expect(r.codigo).toBe("IDEMPOTENCIA_CONFLITO");
  });
});

describe("deteccao e fila", () => {
  it("o robo registra candidato com prova de idempotencia explicita", async () => {
    const p = new FakeProvider();
    await registrarCasoDetectado(p, {
      codigoPublico: "CUR-2026-0002",
      assunto: "NOME_EM_CNPJS_DIFERENTES",
      fila: "OPERACAO",
      prioridade: 60,
      motivoPrioridade: "Homonimia possivel",
      exigeDoisUsuarios: true,
      afetaCertidao: false,
      runId: "run-1",
      snapshotId: "snap-1",
      fingerprint: "fp-abc"
    });
    expect(p.provasIdempotencia).toHaveLength(1);
    expect(p.provasIdempotencia[0]).toEqual({
      kind: "unique-constraint",
      constraint: "UQ_dq_curadoria_casos_fp"
    });
  });

  it("o fingerprint e passado duas vezes, porque ? e posicional", async () => {
    const p = new FakeProvider();
    await registrarCasoDetectado(p, {
      codigoPublico: "CUR-2026-0003",
      assunto: "CNPJ_AUSENTE",
      fila: "OPERACAO",
      prioridade: 10,
      motivoPrioridade: "",
      exigeDoisUsuarios: false,
      afetaCertidao: false,
      runId: null,
      snapshotId: null,
      fingerprint: "fp-def"
    });
    const chamada = p.chamadas[0];
    expect(chamada.params.filter((v) => v === "fp-def")).toHaveLength(2);
  });

  it("o caso detectado nasce em NOVO e sem decisao", async () => {
    const p = new FakeProvider();
    await registrarCasoDetectado(p, {
      codigoPublico: "CUR-2026-0004",
      assunto: "CNPJ_AUSENTE",
      fila: "OPERACAO",
      prioridade: 10,
      motivoPrioridade: "",
      exigeDoisUsuarios: false,
      afetaCertidao: false,
      runId: null,
      snapshotId: null,
      fingerprint: "fp-ghi"
    });
    expect(p.chamadas[0]?.sql).toContain("N'NOVO'");
    expect(p.chamadas[0]?.sql).not.toContain("curadoria_decisoes");
  });

  it("a fila devolve total explicito e respeita o teto de pagina", async () => {
    const p = new FakeProvider({ total: 4321, itensFila: [CASO_BASE] });
    const pagina = await listarFila(p, { fila: "OPERACAO", pagina: 1, tamanhoPagina: 5000 });
    expect(pagina.total).toBe(4321);
    expect(pagina.tamanhoPagina).toBe(100);
    expect(pagina.itens).toHaveLength(1);
    expect(pagina.itens[0].versao).toBe("0x0000000000000ABC");
  });

  it("a fila pagina no servidor, nao no cliente", async () => {
    const p = new FakeProvider({ total: 10, itensFila: [] });
    await listarFila(p, { fila: "OPERACAO", pagina: 3, tamanhoPagina: 20 });
    const select = p.chamadas.find((c) => c.sql.includes("OFFSET"));
    expect(select?.sql).toContain("FETCH NEXT");
    expect(select?.params).toContain(40);
  });
});
