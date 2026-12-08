/**
 * JOB DE DETECÇÃO — retomada, cancelamento, truncamento e cobertura.
 *
 * O que só se prova aqui: que uma queda no meio da leitura não duplica caso e
 * não perde o que já foi confirmado, e que uma execução truncada NÃO é
 * apresentada como concluída.
 *
 * O leitor da fonte é um dublê que serve linhas de uma lista. Isso é deliberado
 * e é a razão de `LeitorRecorte` ser uma interface: o job inteiro — posse do
 * escopo, checkpoint, heartbeat, reconciliação — fica exercitável sem réplica
 * nenhuma, que é exatamente a parte que o DBA/NTI ainda não liberou.
 *
 * O `preflight` é substituído porque ele fala com o SQL Server institucional. O
 * que ele decide está coberto em `leitorFonte.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IdempotencyProof, PersistenceProvider, SqlParam } from "../../db/appDb/persistenceProvider";
import { toNamedParameters } from "../../db/appDb/sqlServerProvider";
import type { Achado } from "./deteccao";
import type { LeitorRecorte, LinhaRecorte, LoteLido } from "../fonte/leitorFonte";

vi.mock("../fonte/leitorFonte", async (original) => {
  const real = await original<Record<string, unknown>>();
  return {
    ...real,
    preflightFonte: async () => ({
      aprovado: true,
      modo: "replica",
      bancoConectado: "etcm",
      instancia: "LAB",
      versaoProduto: "16.0.1000",
      atualidade: "ATUAL",
      avisos: []
    }),
    procedenciaAtual: (modo: string, snapshotId: string | null, versaoRegras: string) => ({
      modoFonte: modo,
      snapshotId,
      ambiente: "etcm-replica-teste",
      databaseVerificado: null,
      esquemaVersao: null,
      mecanismo: "CDC",
      atualizadaEm: "2026-09-18T00:00:00.000Z",
      qualidadeAtualidade: "MEDIDA",
      limitacoes: [],
      versaoRegras
    })
  };
});

// Import ESTATICO: `vi.mock` e icado acima dos imports, entao o job ja nasce
// com o preflight substituido. `await import` no topo exigiria outro `module`
// no tsconfig e o gate de typecheck dos testes reprovaria.
import { executarDeteccao, OPCOES_PADRAO } from "./jobDeteccao";

// ---------------------------------------------------------------------------
// Banco em memória do lado PRÓPRIO
// ---------------------------------------------------------------------------

type LinhaExecucao = {
  id: string;
  escopo: string;
  fila: string;
  estado: string;
  modo_fonte: string;
  snapshot_id: string | null;
  fonte_ambiente: string | null;
  fonte_database: string | null;
  fonte_mecanismo: string | null;
  fonte_atualizada_em: string | null;
  fonte_qualidade_atualidade: string | null;
  versao_regras: string;
  leitura_inicio: string | null;
  leitura_fim: string | null;
  total_declarado: number | null;
  lidos: number;
  elegiveis: number;
  detectados: number;
  duplicados: number;
  rejeitados: number;
  com_erro: number;
  truncado: boolean;
  cancelamento_solicitado: boolean;
  heartbeat_em: string | null;
  executor: string | null;
  motivo_encerramento: string | null;
  criado_em: string;
  atualizado_em: string;
};

class BancoProprio {
  execucoes: LinhaExecucao[] = [];
  checkpoints = new Map<string, { lote_seq: number; ultima_chave: string | null; lidos_ate: number }>();
  lotes: Array<{ execucao_id: string; lote_seq: number }> = [];
  casosPorFingerprint = new Map<string, { codigo_publico: string; fila: string; snapshot_id: string | null }>();
  private seq = 0;

  novoId(): string {
    this.seq += 1;
    return `exec-${String(this.seq).padStart(4, "0")}`;
  }
}

class ProviderProprio implements PersistenceProvider {
  readonly kind = "sqlserver" as const;
  constructor(readonly banco: BancoProprio) {}

  private conferir(sqlText: string, params: SqlParam[]): void {
    const { total } = toNamedParameters(sqlText);
    if (total !== params.length) {
      throw new Error(
        `Parametros incompativeis: espera ${total}, recebeu ${params.length}. SQL: ${sqlText.slice(0, 100)}`
      );
    }
  }

  async get<T = Record<string, unknown>>(s: string, p: SqlParam[] = []): Promise<T | undefined> {
    return (await this.all<Record<string, unknown>>(s, p))[0] as T | undefined;
  }

  async all<T = Record<string, unknown>>(sqlText: string, params: SqlParam[] = []): Promise<T[]> {
    this.conferir(sqlText, params);
    const b = this.banco;

    /**
     * Liberacao de execucoes abandonadas. O roteamento casa pelo TEXTO do
     * motivo, e nao por "UPDATE + FALHOU + lease_ate": aquele padrao tambem
     * casava com a REABERTURA, que menciona os dois — e a reabertura passava a
     * devolver zero linhas, dando `RETOMADA_PERDIDA` numa retomada valida.
     */
    if (sqlText.includes("Lease expirado")) {
      return [] as T[]; // nenhuma abandonada nos testes
    }

    if (sqlText.includes("INSERT INTO dq.deteccao_execucoes")) {
      const escopo = String(params[0]);
      if (b.execucoes.some((e) => e.escopo === escopo && ["CRIADO", "EM_EXECUCAO"].includes(e.estado))) {
        throw new Error("Violation of UNIQUE KEY constraint 'UQ_dq_deteccao_escopo_ativo'.");
      }
      const linha: LinhaExecucao = {
        id: b.novoId(),
        escopo,
        fila: String(params[1]),
        estado: "CRIADO",
        modo_fonte: String(params[2]),
        snapshot_id: params[3] === null ? null : String(params[3]),
        fonte_ambiente: params[4] === null ? null : String(params[4]),
        fonte_database: params[5] === null ? null : String(params[5]),
        fonte_mecanismo: params[7] === null ? null : String(params[7]),
        fonte_atualizada_em: params[8] === null ? null : String(params[8]),
        fonte_qualidade_atualidade: params[9] === null ? null : String(params[9]),
        versao_regras: String(params[11]),
        leitura_inicio: null,
        leitura_fim: null,
        total_declarado: null,
        lidos: 0,
        elegiveis: 0,
        detectados: 0,
        duplicados: 0,
        rejeitados: 0,
        com_erro: 0,
        truncado: false,
        cancelamento_solicitado: false,
        heartbeat_em: "2026-09-18T10:00:00.000Z",
        executor: String(params[12]),
        motivo_encerramento: null,
        criado_em: `2026-09-18T10:00:0${b.execucoes.length}.000Z`,
        atualizado_em: "2026-09-18T10:00:00.000Z"
      };
      b.execucoes.push(linha);
      return [linha] as unknown as T[];
    }

    if (sqlText.includes("OUTPUT inserted.cancelamento_solicitado")) {
      const e = b.execucoes.find((x) => x.id === String(params[1]));
      return [{ cancelamento_solicitado: e?.cancelamento_solicitado ?? false }] as T[];
    }

    if (sqlText.includes("cancelamento_solicitado = 1")) {
      const e = b.execucoes.find((x) => x.id === String(params[1]));
      if (!e || !["CRIADO", "EM_EXECUCAO"].includes(e.estado)) return [] as T[];
      e.cancelamento_solicitado = true;
      e.motivo_encerramento = String(params[0]);
      return [{ id: e.id }] as T[];
    }

    if (sqlText.includes("SET estado = N'EM_EXECUCAO', executor")) {
      const e = b.execucoes.find((x) => x.id === String(params[2]));
      if (!e || !["FALHOU", "PARCIAL"].includes(e.estado)) return [] as T[];
      e.estado = "EM_EXECUCAO";
      e.executor = String(params[0]);
      e.cancelamento_solicitado = false;
      e.motivo_encerramento = null;
      e.leitura_fim = null;
      return [e] as unknown as T[];
    }

    if (sqlText.includes("FROM dq.deteccao_execucoes") && sqlText.includes("WHERE id =")) {
      const e = b.execucoes.find((x) => x.id === String(params[0]));
      return (e ? [e] : []) as unknown as T[];
    }

    if (sqlText.includes("FROM dq.deteccao_execucoes") && sqlText.includes("N'FALHOU', N'PARCIAL'")) {
      const encontradas = b.execucoes
        .filter((x) => x.escopo === String(params[0]) && ["FALHOU", "PARCIAL"].includes(x.estado))
        .sort((a, c) => (a.criado_em < c.criado_em ? 1 : -1));
      return (encontradas.length > 0 ? [encontradas[0]] : []) as unknown as T[];
    }

    if (sqlText.includes("FROM dq.deteccao_execucoes") && sqlText.includes("N'CRIADO', N'EM_EXECUCAO'")) {
      const e = b.execucoes.find(
        (x) => x.escopo === String(params[0]) && ["CRIADO", "EM_EXECUCAO"].includes(x.estado)
      );
      return (e ? [e] : []) as unknown as T[];
    }

    if (sqlText.includes("FROM dq.deteccao_checkpoints")) {
      const c = b.checkpoints.get(String(params[0]));
      return (c
        ? [
            {
              execucao_id: String(params[0]),
              lote_seq: c.lote_seq,
              ultima_chave: c.ultima_chave,
              lidos_ate: c.lidos_ate,
              confirmado_em: "2026-09-18T10:00:00.000Z"
            }
          ]
        : []) as T[];
    }

    if (sqlText.includes("FROM audit.deteccao_lotes")) {
      return b.lotes
        .filter((l) => l.execucao_id === String(params[0]))
        .map((l) => ({ lote_seq: l.lote_seq })) as T[];
    }

    return [] as T[];
  }

  async run(sqlText: string, params: SqlParam[] = []): Promise<void> {
    this.conferir(sqlText, params);
    const b = this.banco;

    if (sqlText.includes("SET estado = N'EM_EXECUCAO'") && sqlText.includes("total_declarado")) {
      const e = b.execucoes.find((x) => x.id === String(params[1]));
      if (e) {
        e.estado = "EM_EXECUCAO";
        e.total_declarado = params[0] === null ? null : Number(params[0]);
        e.leitura_inicio = e.leitura_inicio ?? "2026-09-18T10:00:00.000Z";
      }
      return;
    }

    if (sqlText.includes("SET lidos = lidos + ?")) {
      const e = b.execucoes.find((x) => x.id === String(params[7]));
      if (e) {
        e.lidos += Number(params[0]);
        e.elegiveis += Number(params[1]);
        e.detectados += Number(params[2]);
        e.duplicados += Number(params[3]);
        e.rejeitados += Number(params[4]);
        e.com_erro += Number(params[5]);
        if (params[6] === true || params[6] === 1) e.truncado = true;
      }
      return;
    }

    if (sqlText.includes("dq.deteccao_checkpoints")) {
      b.checkpoints.set(String(params[0]), {
        lote_seq: Number(params[1]),
        ultima_chave: params[2] === null ? null : String(params[2]),
        lidos_ate: (b.checkpoints.get(String(params[0]))?.lidos_ate ?? 0) + Number(params[3])
      });
      return;
    }

    if (sqlText.includes("INSERT INTO audit.deteccao_lotes")) {
      b.lotes.push({ execucao_id: String(params[0]), lote_seq: Number(params[1]) });
      return;
    }

    if (sqlText.includes("SET estado = ?, motivo_encerramento = ?")) {
      const e = b.execucoes.find((x) => x.id === String(params[2]));
      if (e) {
        e.estado = String(params[0]);
        e.motivo_encerramento = String(params[1]);
        e.leitura_fim = "2026-09-18T11:00:00.000Z";
      }
      return;
    }

    if (sqlText.includes("INSERT INTO dq.curadoria_casos")) {
      // `registrarCasoDetectado`: IF NOT EXISTS por fingerprint.
      const fingerprint = String(params[0]);
      if (b.casosPorFingerprint.has(fingerprint)) return;
      b.casosPorFingerprint.set(fingerprint, {
        codigo_publico: String(params[1]),
        fila: String(params[3]),
        snapshot_id: params[9] === null ? null : String(params[9])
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

// ---------------------------------------------------------------------------
// Leitor dublê
// ---------------------------------------------------------------------------

class LeitorFixture implements LeitorRecorte {
  readonly nome = "fixture";
  lotesLidos = 0;
  /** Lança neste número de lote (1-based). 0 = nunca. */
  falharNoLote = 0;

  constructor(
    private readonly linhas: LinhaRecorte[],
    private readonly totalDeclarado: number | null = linhas.length
  ) {}

  async contarTotal(): Promise<number | null> {
    return this.totalDeclarado;
  }

  async lerLote(ultimaChave: string | null, tamanho: number): Promise<LoteLido> {
    this.lotesLidos += 1;
    if (this.falharNoLote > 0 && this.lotesLidos === this.falharNoLote) {
      throw new Error("ECONNRESET: a fonte caiu no meio da leitura.");
    }
    const inicio = ultimaChave === null ? 0 : this.linhas.findIndex((l) => l.chave === ultimaChave) + 1;
    const pagina = this.linhas.slice(inicio, inicio + tamanho);
    return {
      linhas: pagina,
      proximaChave: pagina.length > 0 ? pagina[pagina.length - 1].chave : null
    };
  }

  paraAchado(linha: LinhaRecorte, contexto: { runId: string; snapshotId: string | null }): Achado {
    return {
      categoria: "MESMO_CNPJ_VARIOS_CADASTROS",
      chavesOrigem: [`cnpj:${linha.chave}`],
      alcanceCadastros: linha.cadastros,
      processosPotencialmenteAfetados: 0,
      evidenciasDisponiveis: linha.cadastros,
      diasPendente: 0,
      incerteza: 0.5,
      podeAfetarCertidao: true,
      runId: contexto.runId,
      snapshotId: contexto.snapshotId,
      observacao: null
    };
  }
}

function linhas(quantidade: number): LinhaRecorte[] {
  return Array.from({ length: quantidade }, (_, i) => ({
    chave: `1122233300${String(i).padStart(4, "0")}`,
    cadastros: 2,
    nomeExemplo: `EMPRESA ${i}`,
    razoesSociaisDistintas: 1
  }));
}

const OPCOES = (leitor: LeitorRecorte, extras: Partial<Parameters<typeof executarDeteccao>[1]> = {}) => ({
  ...OPCOES_PADRAO,
  escopo: "operacao:cnpj-varios",
  fila: "OPERACAO" as const,
  modoEsperado: "replica" as const,
  snapshotId: "snap-teste-1",
  leitor,
  executor: "teste",
  tamanhoLote: 10,
  maximoLotes: 50,
  ...extras
});

let banco: BancoProprio;
let provider: ProviderProprio;

beforeEach(() => {
  banco = new BancoProprio();
  provider = new ProviderProprio(banco);
});

describe("execucao completa", () => {
  it("le tudo, grava os casos e conclui", async () => {
    const leitor = new LeitorFixture(linhas(25));
    const r = await executarDeteccao(provider, OPCOES(leitor));

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.desfecho.estado).toBe("CONCLUIDO");
    expect(r.contagens.lidos).toBe(25);
    expect(r.contagens.detectados).toBe(25);
    expect(banco.casosPorFingerprint.size).toBe(25);
  });

  it("os casos nascem na fila pedida e com o snapshot da execucao", async () => {
    const leitor = new LeitorFixture(linhas(3));
    await executarDeteccao(provider, OPCOES(leitor));
    for (const caso of banco.casosPorFingerprint.values()) {
      expect(caso.fila).toBe("OPERACAO");
      expect(caso.snapshot_id).toBe("snap-teste-1");
    }
  });

  it("reexecutar do zero NAO duplica caso: o fingerprint reencontra o existente", async () => {
    const leitor = new LeitorFixture(linhas(10));
    await executarDeteccao(provider, OPCOES(leitor, { retomar: false }));
    const depoisDaPrimeira = banco.casosPorFingerprint.size;

    const outroLeitor = new LeitorFixture(linhas(10));
    await executarDeteccao(provider, OPCOES(outroLeitor, { retomar: false }));

    expect(banco.casosPorFingerprint.size).toBe(depoisDaPrimeira);
  });
});

describe("cobertura declarada", () => {
  it("total desconhecido produz PARCIAL, nao CONCLUIDO", async () => {
    const leitor = new LeitorFixture(linhas(5), null);
    const r = await executarDeteccao(provider, OPCOES(leitor));
    if (!r.ok) throw new Error("deveria rodar");
    expect(r.desfecho.estado).toBe("PARCIAL");
    expect(r.desfecho.cobertura.fracao).toBeNull();
  });

  it("teto de casos trunca e a execucao NAO e concluida", async () => {
    const leitor = new LeitorFixture(linhas(50));
    const r = await executarDeteccao(provider, OPCOES(leitor, { tetoCasos: 12 }));
    if (!r.ok) throw new Error("deveria rodar");

    expect(r.desfecho.estado).toBe("PARCIAL");
    expect(r.desfecho.cobertura.completa).toBe(false);
    expect(banco.casosPorFingerprint.size).toBe(12);
  });

  it("teto de lotes trunca e declara", async () => {
    const leitor = new LeitorFixture(linhas(100));
    const r = await executarDeteccao(provider, OPCOES(leitor, { maximoLotes: 2 }));
    if (!r.ok) throw new Error("deveria rodar");
    expect(r.desfecho.estado).toBe("PARCIAL");
    expect(r.contagens.lidos).toBe(20);
  });
});

describe("retomada", () => {
  it("a fonte cai no meio: a execucao FALHA e o que foi confirmado permanece", async () => {
    const leitor = new LeitorFixture(linhas(50));
    leitor.falharNoLote = 3;

    const r = await executarDeteccao(provider, OPCOES(leitor));
    if (!r.ok) throw new Error("deveria devolver desfecho");

    expect(r.desfecho.estado).toBe("FALHOU");
    // Dois lotes confirmados antes da queda.
    expect(r.contagens.lidos).toBe(20);
    expect(banco.casosPorFingerprint.size).toBe(20);
    expect(banco.checkpoints.get(r.execucaoId)?.lote_seq).toBe(2);
  });

  it("retomar continua do checkpoint, na MESMA execucao, e conclui", async () => {
    const primeiro = new LeitorFixture(linhas(50));
    primeiro.falharNoLote = 3;
    const parcial = await executarDeteccao(provider, OPCOES(primeiro));
    if (!parcial.ok) throw new Error("deveria devolver desfecho");

    const segundo = new LeitorFixture(linhas(50));
    const retomada = await executarDeteccao(provider, OPCOES(segundo));
    if (!retomada.ok) throw new Error(`deveria devolver desfecho: ${retomada.codigo} ${retomada.mensagem}`);


    // MESMA execucao: a cobertura de um recorte nao pode ficar espalhada.
    expect(retomada.execucaoId).toBe(parcial.execucaoId);
    expect(retomada.desfecho.estado).toBe("CONCLUIDO");
    expect(retomada.contagens.lidos).toBe(50);
    expect(banco.casosPorFingerprint.size).toBe(50);
    expect(banco.execucoes).toHaveLength(1);
  });

  it("a retomada NAO relê desde o inicio: o primeiro lote continua de onde parou", async () => {
    const primeiro = new LeitorFixture(linhas(50));
    primeiro.falharNoLote = 2;
    await executarDeteccao(provider, OPCOES(primeiro));

    const segundo = new LeitorFixture(linhas(50));
    await executarDeteccao(provider, OPCOES(segundo));

    // 50 linhas, lote 10: sem retomada seriam 5 leituras completas; com
    // retomada a segunda passada le so os 4 lotes restantes (+1 vazio final).
    expect(segundo.lotesLidos).toBeLessThanOrEqual(5);
  });

  it("nao retomar abre execucao NOVA", async () => {
    const primeiro = new LeitorFixture(linhas(20));
    primeiro.falharNoLote = 2;
    const a = await executarDeteccao(provider, OPCOES(primeiro));
    if (!a.ok) throw new Error("deveria devolver desfecho");

    const segundo = new LeitorFixture(linhas(20));
    const b = await executarDeteccao(provider, OPCOES(segundo, { retomar: false }));
    if (!b.ok) throw new Error("deveria devolver desfecho");

    expect(b.execucaoId).not.toBe(a.execucaoId);
    expect(banco.execucoes).toHaveLength(2);
  });
});

describe("cancelamento", () => {
  it("cancelamento pedido no meio para no limite de lote, com checkpoint", async () => {
    const leitor = new LeitorFixture(linhas(100));
    // Marca o cancelamento assim que a execucao existir: o job le o sinal antes
    // de cada lote, entao ele para no primeiro ponto seguro.
    const original = leitor.lerLote.bind(leitor);
    leitor.lerLote = async (chave, tamanho) => {
      const r = await original(chave, tamanho);
      const execucao = banco.execucoes[0];
      if (execucao) execucao.cancelamento_solicitado = true;
      return r;
    };

    const r = await executarDeteccao(provider, OPCOES(leitor));
    if (!r.ok) throw new Error("deveria devolver desfecho");

    expect(r.desfecho.estado).toBe("CANCELADO");
    // O primeiro lote foi confirmado antes do sinal ser lido.
    expect(banco.lotes.length).toBeGreaterThanOrEqual(1);
    expect(banco.checkpoints.has(r.execucaoId)).toBe(true);
  });
});

describe("exclusividade de escopo", () => {
  it("segunda execucao no MESMO escopo e recusada enquanto a primeira esta ativa", async () => {
    // Uma execucao ativa e fabricada diretamente: o job real encerra a sua
    // antes de retornar, entao a colisao so acontece entre processos.
    banco.execucoes.push({
      id: banco.novoId(),
      escopo: "operacao:cnpj-varios",
      fila: "OPERACAO",
      estado: "EM_EXECUCAO",
      modo_fonte: "replica",
      snapshot_id: "snap-antigo",
      fonte_ambiente: null,
      fonte_database: null,
      fonte_mecanismo: null,
      fonte_atualizada_em: null,
      fonte_qualidade_atualidade: null,
      versao_regras: "deteccao-v1",
      leitura_inicio: null,
      leitura_fim: null,
      total_declarado: null,
      lidos: 0,
      elegiveis: 0,
      detectados: 0,
      duplicados: 0,
      rejeitados: 0,
      com_erro: 0,
      truncado: false,
      cancelamento_solicitado: false,
      heartbeat_em: null,
      executor: "outro-processo",
      motivo_encerramento: null,
      criado_em: "2026-09-18T09:00:00.000Z",
      atualizado_em: "2026-09-18T09:00:00.000Z"
    });

    const leitor = new LeitorFixture(linhas(10));
    const r = await executarDeteccao(provider, OPCOES(leitor, { retomar: false }));

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.codigo).toBe("ESCOPO_OCUPADO");
    expect(r.mensagem).toMatch(/contagens que nao reconciliam/i);
  });
});

describe("dry run", () => {
  it("le e tria sem gravar caso nenhum", async () => {
    const leitor = new LeitorFixture(linhas(15));
    const r = await executarDeteccao(provider, OPCOES(leitor, { dryRun: true }));
    if (!r.ok) throw new Error("deveria rodar");

    expect(r.dryRun).toBe(true);
    expect(r.contagens.lidos).toBe(15);
    expect(r.contagens.detectados).toBe(15);
    // Nenhum caso foi criado: o ensaio mede a triagem, nao alimenta a fila.
    expect(banco.casosPorFingerprint.size).toBe(0);
  });
});

describe("guardas de procedencia", () => {
  it("fila OPERACAO sem snapshot e recusada antes de ler qualquer lote", async () => {
    const leitor = new LeitorFixture(linhas(10));
    const r = await executarDeteccao(provider, OPCOES(leitor, { snapshotId: null }));

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.codigo).toBe("SNAPSHOT_AUSENTE");
    expect(leitor.lotesLidos).toBe(0);
  });
});
