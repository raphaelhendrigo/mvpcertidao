/**
 * PUBLICAÇÃO E REABERTURA pelo SERVIÇO.
 *
 * Este arquivo existe por causa de um defeito encontrado ao rodar a verificação
 * contra o SQL Server real, e não ao ler o código: o serviço avaliava a
 * elegibilidade ANTES de consultar a chave de idempotência. Depois de publicar,
 * o caso sai de `VALIDADO`, então o reenvio recebia `ESTADO_NAO_VALIDADO` — o
 * supervisor concluiria que a publicação não aconteceu, quando aconteceu e só a
 * resposta se perdeu. É o achado A-01 se repetindo num caminho novo.
 *
 * O teste abaixo é o que impede esse caminho de voltar. As demais barreiras
 * (fila de treino, snapshot ausente, fonte que não sustenta) estão aqui pelo
 * mesmo motivo: cada uma já foi, em algum momento deste projeto, a barreira que
 * alguém removeria "porque estava atrapalhando o teste".
 */

import { beforeEach, describe, expect, it } from "vitest";
import type { IdempotencyProof, PersistenceProvider, SqlParam } from "../../db/appDb/persistenceProvider";
import { toNamedParameters } from "../../db/appDb/sqlServerProvider";
import type { SujeitoCuradoria } from "./capacidades";
import { publicar, reabrir, TAMANHO_MINIMO_MOTIVO_PUBLICACAO } from "./curadoriaService";

const CASO = "11111111-1111-4111-8111-111111111111";
const PRINCIPAL = 901;

type EstadoBanco = {
  estado: string;
  fila: string;
  snapshotId: string | null;
  versaoSeq: number;
  decisoes: Array<{ id: string; autor: number; rodada: string; resultado: string; relacao: string | null; evidencias: number }>;
  propostas: Array<{ id: string }>;
  publicacoes: Array<{ id: string; versao: number; revertida: boolean }>;
  entidades: Array<{ id: string; publicacaoId: string; ativa: boolean }>;
  idempotencia: Map<string, { operacao: string; payload_hash: string; resultado_json: string | null }>;
  eventos: string[];
};

function token(seq: number): string {
  return `0x${seq.toString(16).toUpperCase().padStart(16, "0")}`;
}

class ProviderFalso implements PersistenceProvider {
  readonly kind = "sqlserver" as const;
  constructor(readonly b: EstadoBanco) {}

  private conferir(sql: string, params: SqlParam[]): void {
    const { total } = toNamedParameters(sql);
    if (total !== params.length) {
      throw new Error(`Parametros incompativeis: espera ${total}, recebeu ${params.length}. ${sql.slice(0, 90)}`);
    }
  }

  async get<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | undefined> {
    return (await this.all<Record<string, unknown>>(sql, params))[0] as T | undefined;
  }

  async all<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    this.conferir(sql, params);
    const b = this.b;

    if (sql.includes("FROM app.curadoria_principal")) {
      return [
        {
          user_id: PRINCIPAL,
          origem_user_id: Number(params[1]),
          username: "supervisor",
          estado: "ATIVO",
          projetado_em: "2026-09-18T10:00:00.000Z",
          reconciliado_em: null
        }
      ] as T[];
    }

    if (sql.includes("FROM app.user_perfis_curadoria")) {
      return [{ perfil: "supervisor_cp" }] as T[];
    }

    if (sql.includes("COUNT(*) AS total FROM app.users WHERE id")) {
      return [{ total: 1 }] as T[];
    }

    if (sql.includes("FROM dq.curadoria_idempotencia")) {
      const reg = b.idempotencia.get(String(params[0]));
      return (reg ? [reg] : []) as T[];
    }

    if (sql.includes("FROM dq.curadoria_casos WHERE id")) {
      return [
        {
          id: CASO,
          codigo_publico: "CUR-2026-TESTE",
          assunto: "MESMO_CNPJ_VARIOS_CADASTROS",
          fila: b.fila,
          estado: b.estado,
          prioridade: 80,
          motivo_prioridade: "",
          exige_dois_usuarios: true,
          afeta_certidao: true,
          run_id: "run-1",
          snapshot_id: b.snapshotId,
          reservado_por: null,
          reservado_ate: null,
          criado_em: "2026-09-18T10:00:00.000Z",
          atualizado_em: "2026-09-18T10:00:00.000Z",
          versao: token(b.versaoSeq)
        }
      ] as T[];
    }

    if (sql.includes("FROM dq.curadoria_decisoes d")) {
      return b.decisoes.map((d) => ({
        id: d.id,
        caso_id: CASO,
        rodada: d.rodada,
        autor_user_id: d.autor,
        username: "x",
        resultado: d.resultado,
        relacao: d.relacao,
        justificativa: "j",
        evidencias_json: JSON.stringify(Array.from({ length: d.evidencias }, (_, i) => `ev-${i}`)),
        registrado_em: "2026-09-18T10:00:00.000Z"
      })) as T[];
    }

    if (sql.includes("FROM dq.curadoria_decisoes") && sql.includes("resultado IN")) {
      return b.decisoes
        .filter((d) => ["CONFIRMAR_CORRECAO_PROPOSTA", "PROPOR_OUTRA_CORRECAO"].includes(d.resultado))
        .map((d) => ({ id: d.id })) as T[];
    }

    if (sql.includes("FROM dq.curadoria_propostas WHERE caso_id")) {
      return b.propostas.map((p) => ({
        id: p.id,
        campo: "cnpj",
        valor_original_masc: "**.***.***/0001-**",
        valor_original_hash: "hash-nome",
        valor_proposto_masc: "11.222.333/0001-81",
        valor_proposto_hash: "hash-cnpj",
        origem: "REVISOR"
      })) as T[];
    }

    if (sql.includes("INSERT INTO curated.publicacao (")) {
      const versao = b.publicacoes.length + 1;
      const id = `pub-${versao}`;
      b.publicacoes.push({ id, versao, revertida: false });
      return [{ id, versao }] as T[];
    }

    if (sql.includes("UPDATE curated.entidade_canonica")) {
      const afetadas = b.entidades.filter((e) => e.ativa);
      for (const e of afetadas) e.ativa = false;
      return afetadas.map((e) => ({ id: e.id, criado_por_publicacao_id: e.publicacaoId })) as T[];
    }

    if (sql.includes("INSERT INTO curated.entidade_canonica")) {
      const id = `ent-${b.entidades.length + 1}`;
      b.entidades.push({ id, publicacaoId: String(params[0]), ativa: true });
      return [{ id }] as T[];
    }

    /**
     * O roteamento casa pela clausula SET, e nao por "contem
     * PUBLICADO_NA_CAMADA_CURADA": o UPDATE da REABERTURA menciona esse estado
     * no WHERE, e casava aqui por engano — a reabertura recebia zero linhas e
     * estourava `CONFLITO_VERSAO_NA_TRANSICAO`.
     */
    if (sql.includes("SET estado = N'PUBLICADO_NA_CAMADA_CURADA'")) {
      if (b.estado !== "VALIDADO") return [] as T[];
      b.estado = "PUBLICADO_NA_CAMADA_CURADA";
      b.versaoSeq += 1;
      return [{ versao: token(b.versaoSeq) }] as T[];
    }

    if (sql.includes("SET estado = N'REABERTO'")) {
      if (b.estado !== "PUBLICADO_NA_CAMADA_CURADA") return [] as T[];
      b.estado = "REABERTO";
      b.versaoSeq += 1;
      return [{ versao: token(b.versaoSeq) }] as T[];
    }

    if (sql.includes("FROM curated.publicacao p")) {
      return b.publicacoes
        .filter((p) => !p.revertida)
        .flatMap((p) =>
          b.entidades
            .filter((e) => e.publicacaoId === p.id && e.ativa)
            .map((e) => ({ publicacao_id: p.id, entidade_id: e.id }))
        ) as T[];
    }

    return [] as T[];
  }

  async run(sql: string, params: SqlParam[] = []): Promise<void> {
    this.conferir(sql, params);
    const b = this.b;

    if (sql.includes("INSERT INTO dq.curadoria_idempotencia")) {
      // A operacao vem LITERAL no SQL (`N'publicar'`), entao os parametros sao
      // [chave, payloadHash, resultadoJson] — sem a operacao no meio.
      b.idempotencia.set(String(params[0]), {
        operacao: "publicar",
        payload_hash: String(params[1]),
        resultado_json: params[2] === null ? null : String(params[2])
      });
      return;
    }
    if (sql.includes("INSERT INTO audit.curadoria_eventos")) {
      b.eventos.push(String(params[3] ?? ""));
      return;
    }
    if (sql.includes("UPDATE curated.publicacao")) {
      const alvo = b.publicacoes.find((p) => p.id === String(params[2]));
      if (alvo) alvo.revertida = true;
      return;
    }
  }

  async runIdempotent(sql: string, params: SqlParam[], _p: IdempotencyProof): Promise<void> {
    await this.run(sql, params);
  }
  async runMany(sts: Array<{ sql: string; params?: SqlParam[] }>): Promise<void> {
    for (const s of sts) await this.run(s.sql, s.params ?? []);
  }
  async transaction<T>(work: (tx: PersistenceProvider) => Promise<T>): Promise<T> {
    return work(this);
  }
  async close(): Promise<void> {}
}

const SUPERVISOR: SujeitoCuradoria = {
  usuarioId: PRINCIPAL,
  origemUsuarioId: 5,
  papelLegado: "analista",
  perfisCuradoria: ["supervisor_cp"],
  podeVerCnpjIntegral: false
};

const REVISOR_SEM_PUBLICACAO: SujeitoCuradoria = {
  ...SUPERVISOR,
  perfisCuradoria: ["revisor_cp", "conferente_cp"]
};

const FONTE_SUSTENTA = () => ({ sustenta: true, motivo: "fonte de laboratorio, injetada no teste" });
const FONTE_NAO_SUSTENTA = () => ({
  sustenta: false,
  motivo: "atualidade desconhecida: o mecanismo nao foi confirmado com o DBA"
});

let banco: EstadoBanco;
let provider: ProviderFalso;

function novoBanco(overrides: Partial<EstadoBanco> = {}): EstadoBanco {
  return {
    estado: "VALIDADO",
    fila: "OPERACAO",
    snapshotId: "snap-1",
    versaoSeq: 100,
    decisoes: [
      { id: "dec-1", autor: 901, rodada: "PRIMEIRA", resultado: "CONFIRMAR_CORRECAO_PROPOSTA", relacao: "MESMO_ESTABELECIMENTO", evidencias: 1 },
      { id: "dec-2", autor: 902, rodada: "CONFERENCIA", resultado: "CONFIRMAR_CORRECAO_PROPOSTA", relacao: "MESMO_ESTABELECIMENTO", evidencias: 1 }
    ],
    propostas: [{ id: "prop-1" }],
    publicacoes: [],
    entidades: [],
    idempotencia: new Map(),
    eventos: [],
    ...overrides
  };
}

const PEDIDO = {
  casoId: CASO,
  versaoCasoVista: token(100),
  motivo: "Publicacao homologada pela CP em 18/09/2026.",
  idempotencyKey: "chave-de-publicacao-1",
  correlacao: "req-1"
};

beforeEach(() => {
  banco = novoBanco();
  provider = new ProviderFalso(banco);
});

describe("publicacao", () => {
  it("caso VALIDADO com proposta, snapshot e fonte que sustenta publica", async () => {
    const r = await publicar(provider, SUPERVISOR, PEDIDO, FONTE_SUSTENTA);
    expect("ok" in r && r.ok).toBe(true);
    if (!("ok" in r) || !r.ok) return;
    expect(r.versao).toBe(1);
    expect(banco.estado).toBe("PUBLICADO_NA_CAMADA_CURADA");
    expect(banco.entidades).toHaveLength(1);
  });

  it("REENVIO com a mesma chave devolve a publicacao ja criada, e nao ESTADO_NAO_VALIDADO", async () => {
    const primeira = await publicar(provider, SUPERVISOR, PEDIDO, FONTE_SUSTENTA);
    if (!("ok" in primeira) || !primeira.ok) throw new Error("a primeira deveria publicar");

    // O caso ja saiu de VALIDADO. Se a elegibilidade fosse avaliada antes da
    // chave, este reenvio receberia ESTADO_NAO_VALIDADO.
    const reenvio = await publicar(provider, SUPERVISOR, PEDIDO, FONTE_SUSTENTA);
    expect("ok" in reenvio && reenvio.ok).toBe(true);
    if (!("ok" in reenvio) || !reenvio.ok) return;

    expect(reenvio.repetida).toBe(true);
    expect(reenvio.publicacaoId).toBe(primeira.publicacaoId);
    expect(banco.publicacoes).toHaveLength(1);
    expect(banco.entidades).toHaveLength(1);
  });

  it("a mesma chave com MOTIVO diferente e conflito", async () => {
    await publicar(provider, SUPERVISOR, PEDIDO, FONTE_SUSTENTA);
    const outro = await publicar(
      provider,
      SUPERVISOR,
      { ...PEDIDO, motivo: "Um motivo completamente diferente do anterior." },
      FONTE_SUSTENTA
    );
    expect("ok" in outro && outro.ok).toBe(false);
    if ("ok" in outro && outro.ok === false) expect(outro.codigo).toBe("IDEMPOTENCIA_CONFLITO");
  });

  it("fonte que NAO sustenta bloqueia a publicacao", async () => {
    const r = await publicar(provider, SUPERVISOR, PEDIDO, FONTE_NAO_SUSTENTA);
    expect("ok" in r && r.ok).toBe(false);
    if ("ok" in r && r.ok === false) expect(r.codigo).toBe("FONTE_DESATUALIZADA");
    expect(banco.publicacoes).toHaveLength(0);
  });

  it("fila de TREINO nao publica: dado sintetico nao alcanca a camada curada", async () => {
    banco = novoBanco({ fila: "INVESTIGACAO_REGRA" });
    provider = new ProviderFalso(banco);
    const r = await publicar(provider, SUPERVISOR, PEDIDO, FONTE_SUSTENTA);
    expect("ok" in r && r.ok).toBe(false);
    if ("ok" in r && r.ok === false) expect(r.codigo).toBe("FILA_NAO_PUBLICAVEL");
  });

  it("caso sem snapshot nao publica: publicacao sem procedencia nao e rastreavel", async () => {
    banco = novoBanco({ snapshotId: null });
    provider = new ProviderFalso(banco);
    const r = await publicar(provider, SUPERVISOR, PEDIDO, FONTE_SUSTENTA);
    expect("ok" in r && r.ok).toBe(false);
    if ("ok" in r && r.ok === false) expect(r.codigo).toBe("SNAPSHOT_AUSENTE");
  });

  it("perfil sem capacidade de publicar recebe 403", async () => {
    const r = await publicar(provider, REVISOR_SEM_PUBLICACAO, PEDIDO, FONTE_SUSTENTA);
    expect("ok" in r && r.ok).toBe(false);
    if ("ok" in r && r.ok === false) {
      expect(r.codigo).toBe("CAPACIDADE_AUSENTE");
      expect(r.status).toBe(403);
    }
  });

  it("motivo curto e recusado antes de qualquer escrita", async () => {
    const r = await publicar(provider, SUPERVISOR, { ...PEDIDO, motivo: "curto" }, FONTE_SUSTENTA);
    expect("ok" in r && r.ok).toBe(false);
    if ("ok" in r && r.ok === false) expect(r.codigo).toBe("MOTIVO_OBRIGATORIO");
    expect(banco.publicacoes).toHaveLength(0);
    expect(TAMANHO_MINIMO_MOTIVO_PUBLICACAO).toBeGreaterThan(5);
  });

  it("decisoes que apenas CONFIRMAM O PROBLEMA nao publicam", async () => {
    banco = novoBanco({
      decisoes: [
        { id: "dec-1", autor: 901, rodada: "PRIMEIRA", resultado: "CONFIRMAR_PROBLEMA", relacao: null, evidencias: 1 },
        { id: "dec-2", autor: 902, rodada: "CONFERENCIA", resultado: "CONFIRMAR_PROBLEMA", relacao: null, evidencias: 1 }
      ]
    });
    provider = new ProviderFalso(banco);
    const r = await publicar(provider, SUPERVISOR, PEDIDO, FONTE_SUSTENTA);
    expect("ok" in r && r.ok).toBe(false);
    if ("ok" in r && r.ok === false) expect(r.codigo).toBe("DECISAO_NAO_CONCLUSIVA");
  });

  it("aprovadoras do MESMO usuario nao satisfazem a dupla revisao", async () => {
    banco = novoBanco({
      decisoes: [
        { id: "dec-1", autor: 901, rodada: "PRIMEIRA", resultado: "CONFIRMAR_CORRECAO_PROPOSTA", relacao: "MESMO_ESTABELECIMENTO", evidencias: 1 },
        { id: "dec-2", autor: 901, rodada: "CONFERENCIA", resultado: "CONFIRMAR_CORRECAO_PROPOSTA", relacao: "MESMO_ESTABELECIMENTO", evidencias: 1 }
      ]
    });
    provider = new ProviderFalso(banco);
    const r = await publicar(provider, SUPERVISOR, PEDIDO, FONTE_SUSTENTA);
    expect("ok" in r && r.ok).toBe(false);
    if ("ok" in r && r.ok === false) expect(r.codigo).toBe("REVISORES_NAO_DISTINTOS");
  });

  it("versao desatualizada e conflito, e nada e gravado", async () => {
    const r = await publicar(
      provider,
      SUPERVISOR,
      { ...PEDIDO, versaoCasoVista: token(99) },
      FONTE_SUSTENTA
    );
    expect("ok" in r && r.ok).toBe(false);
    if ("ok" in r && r.ok === false) expect(r.codigo).toBe("CONFLITO_VERSAO");
    expect(banco.publicacoes).toHaveLength(0);
  });
});

describe("reabertura", () => {
  it("suspende a entidade sem apagar a publicacao", async () => {
    const publicada = await publicar(provider, SUPERVISOR, PEDIDO, FONTE_SUSTENTA);
    if (!("ok" in publicada) || !publicada.ok) throw new Error("deveria publicar");

    const r = await reabrir(provider, SUPERVISOR, {
      casoId: CASO,
      versaoCasoVista: publicada.versaoCaso,
      justificativa: "Evidencia nova contradiz a decisao publicada.",
      correlacao: "req-2"
    });

    expect("ok" in r && r.ok).toBe(true);
    if (!("ok" in r) || !r.ok) return;
    expect(r.entidadesSuspensas).toBe(1);
    expect(banco.estado).toBe("REABERTO");
    // A publicacao continua existindo, marcada como revertida.
    expect(banco.publicacoes).toHaveLength(1);
    expect(banco.publicacoes[0].revertida).toBe(true);
    expect(banco.entidades[0].ativa).toBe(false);
  });

  it("exige justificativa", async () => {
    const publicada = await publicar(provider, SUPERVISOR, PEDIDO, FONTE_SUSTENTA);
    if (!("ok" in publicada) || !publicada.ok) throw new Error("deveria publicar");

    const r = await reabrir(provider, SUPERVISOR, {
      casoId: CASO,
      versaoCasoVista: publicada.versaoCaso,
      justificativa: "curto",
      correlacao: "req-2"
    });
    expect("ok" in r && r.ok).toBe(false);
    if ("ok" in r && r.ok === false) expect(r.codigo).toBe("JUSTIFICATIVA_OBRIGATORIA");
  });

  it("quem nao pode publicar tambem nao pode reabrir", async () => {
    const publicada = await publicar(provider, SUPERVISOR, PEDIDO, FONTE_SUSTENTA);
    if (!("ok" in publicada) || !publicada.ok) throw new Error("deveria publicar");

    const r = await reabrir(provider, REVISOR_SEM_PUBLICACAO, {
      casoId: CASO,
      versaoCasoVista: publicada.versaoCaso,
      justificativa: "Evidencia nova contradiz a decisao publicada.",
      correlacao: "req-2"
    });
    expect("ok" in r && r.ok).toBe(false);
    if ("ok" in r && r.ok === false) expect(r.codigo).toBe("CAPACIDADE_AUSENTE");
  });

  it("caso que nao esta publicado nao e reaberto por aqui", async () => {
    const r = await reabrir(provider, SUPERVISOR, {
      casoId: CASO,
      versaoCasoVista: token(100),
      justificativa: "Evidencia nova contradiz a decisao publicada.",
      correlacao: "req-2"
    });
    expect("ok" in r && r.ok).toBe(false);
    if ("ok" in r && r.ok === false) expect(r.codigo).toBe("ESTADO_MUDOU");
  });
});
