/**
 * BANCO EM MEMORIA da curadoria, para testes que atravessam a pilha inteira.
 *
 * POR QUE ISTO EXISTE: os testes de rota existentes rodavam com
 * `CURADORIA_ENABLED=false`, então só exercitavam o caminho 503. Nenhum teste
 * chegava a `curadoriaService` pela camada HTTP — ou seja, autorização por
 * capacidade, segregação de funções por objeto, derivação da rodada pelo estado
 * e recusa de campos protegidos do cliente não tinham cobertura nenhuma acima
 * do domínio.
 *
 * Este módulo implementa `PersistenceProvider` roteando pelo TEXTO das
 * consultas que `curadoriaRepository` emite. É um substituto do MOTOR, não do
 * repositório: o SQL real continua sendo escrito, os parâmetros continuam sendo
 * posicionais, e a semântica de T-SQL continua sendo verificada só contra o
 * servidor (`npm run curadoria:verificar`).
 *
 * Vive em `src/` e não em `__tests__` porque `curadoriaRoutes.test.ts` e
 * `curadoriaService.test.ts` o compartilham.
 */

import type { IdempotencyProof, PersistenceProvider, SqlParam } from "../../db/appDb/persistenceProvider";
import { toNamedParameters } from "../../db/appDb/sqlServerProvider";

export type LinhaCaso = {
  id: string;
  codigo_publico: string;
  assunto: string;
  fila: string;
  estado: string;
  prioridade: number;
  motivo_prioridade: string;
  exige_dois_usuarios: boolean;
  afeta_certidao: boolean;
  run_id: string | null;
  snapshot_id: string | null;
  fingerprint: string;
  reservado_por: number | null;
  reservado_ate: string | null;
  criado_em: string;
  atualizado_em: string;
  /** Contador que faz as vezes do `rowversion`: muda a cada escrita na linha. */
  versaoSeq: number;
};

export type LinhaDecisao = {
  id: string;
  caso_id: string;
  rodada: string;
  autor_user_id: number;
  resultado: string;
  relacao: string | null;
  justificativa: string | null;
  evidencias_json: string;
  registrado_em: string;
};

function token(seq: number): string {
  return `0x${seq.toString(16).toUpperCase().padStart(16, "0")}`;
}

export class BancoFalsoCuradoria {
  casos: LinhaCaso[] = [];
  decisoes: LinhaDecisao[] = [];
  propostas: Array<{ caso_id: string; decisao_id: string | null; elegivel_publicacao: boolean }> = [];
  eventos: Array<{ caso_id: string; ator_user_id: number | null; acao: string; estado_anterior: string; estado_posterior: string }> = [];
  idempotencia = new Map<string, { payload_hash: string; resultado_json: string | null }>();
  perfis = new Map<number, string[]>();
  usuarios = new Map<number, string>();
  /**
   * PROJECAO de principal (ADR-022), por id de ORIGEM.
   *
   * O duble precisa disto porque `carregarSujeito` deixou de usar o id da
   * sessao como autoria: ele resolve o principal. Um duble que respondesse
   * sempre "existe" esconderia justamente o caso que a projecao existe para
   * tornar visivel — o usuario sem principal.
   */
  principais = new Map<number, { user_id: number; estado: "ATIVO" | "REVOGADO"; username: string }>();
  private seq = 100;

  /** Registra usuario, projecao e perfis de uma vez. Atalho para os testes. */
  provisionar(
    origemUserId: number,
    username: string,
    perfis: string[] = [],
    principalUserId: number = origemUserId
  ): void {
    this.usuarios.set(principalUserId, username);
    this.principais.set(origemUserId, { user_id: principalUserId, estado: "ATIVO", username });
    if (perfis.length > 0) this.perfis.set(principalUserId, perfis);
  }

  proximaVersao(): number {
    this.seq += 1;
    return this.seq;
  }

  novoCaso(parcial: Partial<LinhaCaso> & { id: string }): LinhaCaso {
    const caso: LinhaCaso = {
      codigo_publico: `CUR-${parcial.id.slice(0, 6)}`,
      assunto: "CNPJ_EM_MULTIPLOS_CADASTROS",
      fila: "OPERACAO",
      estado: "NOVO",
      prioridade: 50,
      motivo_prioridade: "teste",
      exige_dois_usuarios: true,
      afeta_certidao: true,
      run_id: null,
      snapshot_id: null,
      fingerprint: `fp-${parcial.id}`,
      reservado_por: null,
      reservado_ate: null,
      criado_em: "2026-09-17T10:00:00.000Z",
      atualizado_em: "2026-09-17T10:00:00.000Z",
      versaoSeq: this.proximaVersao(),
      ...parcial
    };
    this.casos.push(caso);
    return caso;
  }

  tokenDe(id: string): string {
    const c = this.casos.find((x) => x.id === id);
    return token(c?.versaoSeq ?? 0);
  }
}

function linhaCaso(c: LinhaCaso): Record<string, unknown> {
  return {
    id: c.id,
    codigo_publico: c.codigo_publico,
    assunto: c.assunto,
    fila: c.fila,
    estado: c.estado,
    prioridade: c.prioridade,
    motivo_prioridade: c.motivo_prioridade,
    exige_dois_usuarios: c.exige_dois_usuarios,
    afeta_certidao: c.afeta_certidao,
    run_id: c.run_id,
    snapshot_id: c.snapshot_id,
    reservado_por: c.reservado_por,
    reservado_ate: c.reservado_ate,
    criado_em: c.criado_em,
    atualizado_em: c.atualizado_em,
    versao: token(c.versaoSeq)
  };
}

/** Provider em memória. Valida a contagem de `?` como o provider real faz. */
export class ProviderFalsoCuradoria implements PersistenceProvider {
  readonly kind = "sqlserver" as const;

  constructor(
    readonly banco: BancoFalsoCuradoria,
    private readonly dentroDeTransacao = false
  ) {}

  private conferirParametros(sqlText: string, params: SqlParam[]): void {
    const { total } = toNamedParameters(sqlText);
    if (total !== params.length) {
      throw new Error(
        `Parametros incompativeis: consulta espera ${total}, recebeu ${params.length}. SQL: ${sqlText.slice(0, 120)}`
      );
    }
  }

  async get<T = Record<string, unknown>>(sqlText: string, params: SqlParam[] = []): Promise<T | undefined> {
    const linhas = await this.all<Record<string, unknown>>(sqlText, params);
    return linhas[0] as T | undefined;
  }

  async all<T = Record<string, unknown>>(sqlText: string, params: SqlParam[] = []): Promise<T[]> {
    this.conferirParametros(sqlText, params);
    const b = this.banco;

    if (sqlText.includes("FROM dq.curadoria_casos WHERE id =")) {
      const c = b.casos.find((x) => x.id === params[0]);
      return (c ? [linhaCaso(c)] : []) as T[];
    }

    if (sqlText.includes("COUNT(*) AS total FROM dq.curadoria_casos")) {
      return [{ total: this.filtrarFila(sqlText, params).length }] as T[];
    }

    if (sqlText.includes("FROM dq.curadoria_casos WHERE") && sqlText.includes("OFFSET")) {
      const filtrados = this.filtrarFila(sqlText, params);
      const offset = Number(params[params.length - 2]);
      const tamanho = Number(params[params.length - 1]);
      return filtrados
        .sort((x, y) => y.prioridade - x.prioridade || x.id.localeCompare(y.id))
        .slice(offset, offset + tamanho)
        .map(linhaCaso) as T[];
    }

    if (sqlText.includes("FROM dq.curadoria_idempotencia")) {
      const reg = b.idempotencia.get(String(params[0]));
      return (reg ? [reg] : []) as T[];
    }

    if (sqlText.includes("DISTINCT autor_user_id")) {
      const ids = [...new Set(b.decisoes.filter((d) => d.caso_id === params[0]).map((d) => d.autor_user_id))];
      return ids.map((id) => ({ autor_user_id: id })) as T[];
    }

    if (sqlText.includes("FROM dq.curadoria_decisoes d")) {
      return b.decisoes
        .filter((d) => d.caso_id === params[0])
        .map((d) => ({ ...d, username: b.usuarios.get(d.autor_user_id) ?? null })) as T[];
    }

    if (sqlText.includes("FROM app.curadoria_principal")) {
      // params: [origem, origem_user_id]
      const p = b.principais.get(Number(params[1]));
      return (p
        ? [
            {
              user_id: p.user_id,
              origem_user_id: Number(params[1]),
              username: p.username,
              estado: p.estado,
              projetado_em: "2026-09-18T10:00:00.000Z",
              reconciliado_em: null
            }
          ]
        : []) as T[];
    }

    if (sqlText.includes("COUNT(*) AS total FROM app.users WHERE id =")) {
      return [{ total: b.usuarios.has(Number(params[0])) ? 1 : 0 }] as T[];
    }

    if (sqlText.includes("FROM app.user_perfis_curadoria")) {
      return (b.perfis.get(Number(params[0])) ?? []).map((perfil) => ({ perfil })) as T[];
    }

    if (sqlText.includes("COUNT(*) AS total FROM dq.curadoria_propostas")) {
      return [{ total: b.propostas.filter((p) => p.caso_id === params[0]).length }] as T[];
    }

    // ---- ESCRITAS COM OUTPUT -------------------------------------------------

    if (sqlText.includes("UPDATE dq.curadoria_casos") && sqlText.includes("SET reservado_por = ?")) {
      return this.reservar(params) as T[];
    }

    if (sqlText.includes("SET reserva_heartbeat = SYSUTCDATETIME()") && sqlText.includes("reservado_por = ?")) {
      const c = b.casos.find((x) => x.id === params[1] && x.reservado_por === Number(params[2]));
      if (!c) return [] as T[];
      c.versaoSeq = b.proximaVersao();
      return [{ id: c.id }] as T[];
    }

    if (sqlText.includes("SET reservado_por = NULL")) {
      const c = b.casos.find((x) => x.id === params[0] && x.reservado_por === Number(params[1]));
      if (!c) return [] as T[];
      c.reservado_por = null;
      c.reservado_ate = null;
      if (c.estado === "EM_ANALISE") c.estado = "NOVO";
      c.versaoSeq = b.proximaVersao();
      return [{ id: c.id }] as T[];
    }

    if (sqlText.includes("UPDATE dq.curadoria_casos") && sqlText.includes("SET estado = ?")) {
      const [estadoAlvo, casoId, tokenVisto] = params as [string, string, string];
      const c = b.casos.find((x) => x.id === casoId);
      if (!c || token(c.versaoSeq) !== tokenVisto) return [] as T[];
      c.estado = estadoAlvo;
      c.reservado_por = null;
      c.reservado_ate = null;
      c.versaoSeq = b.proximaVersao();
      return [{ versao: token(c.versaoSeq) }] as T[];
    }

    if (sqlText.includes("INSERT INTO dq.curadoria_decisoes")) {
      const id = `decisao-${b.decisoes.length + 1}`;
      b.decisoes.push({
        id,
        caso_id: String(params[0]),
        rodada: String(params[1]),
        autor_user_id: Number(params[2]),
        resultado: String(params[3]),
        relacao: params[4] === null ? null : String(params[4]),
        justificativa: params[5] === null ? null : String(params[5]),
        evidencias_json: String(params[6]),
        registrado_em: new Date().toISOString()
      });
      return [{ id }] as T[];
    }

    return [] as T[];
  }

  private filtrarFila(sqlText: string, params: SqlParam[]): LinhaCaso[] {
    const b = this.banco;
    let i = 0;
    const fila = String(params[i++]);
    let estados: string[] | null = null;
    const m = sqlText.match(/estado IN \(([^)]*)\)/);
    if (m) {
      const qtd = (m[1].match(/\?/g) ?? []).length;
      estados = params.slice(i, i + qtd).map(String);
      i += qtd;
    }
    const reservadoPor = sqlText.includes("reservado_por = ?") ? Number(params[i++]) : null;
    return b.casos.filter(
      (c) =>
        c.fila === fila &&
        (estados === null || estados.includes(c.estado)) &&
        (reservadoPor === null || c.reservado_por === reservadoPor)
    );
  }

  private reservar(params: SqlParam[]): Array<Record<string, unknown>> {
    const b = this.banco;
    const usuarioId = Number(params[0]);
    // params: usuarioId, duracao, ...ESTADOS_QUE_VIRAM_EM_ANALISE, casoId, ...ESTADOS_ASSUMIVEIS
    const casoId = String(params[5]);
    const viramEmAnalise = params.slice(2, 5).map(String);
    const assumiveis = params.slice(6).map(String);
    const c = b.casos.find((x) => x.id === casoId);
    if (!c) return [];
    if (!assumiveis.includes(c.estado)) return [];
    if (c.reservado_por !== null && (c.reservado_ate ?? "") >= new Date().toISOString()) return [];
    c.reservado_por = usuarioId;
    c.reservado_ate = new Date(Date.now() + Number(params[1]) * 60_000).toISOString();
    if (viramEmAnalise.includes(c.estado)) c.estado = "EM_ANALISE";
    c.versaoSeq = b.proximaVersao();
    return [{ id: c.id, versao: token(c.versaoSeq), reservado_ate: c.reservado_ate }];
  }

  async run(sqlText: string, params: SqlParam[] = []): Promise<void> {
    this.conferirParametros(sqlText, params);
    const b = this.banco;

    if (sqlText.includes("INSERT INTO dq.curadoria_propostas")) {
      b.propostas.push({
        caso_id: String(params[0]),
        decisao_id: params[1] === null ? null : String(params[1]),
        elegivel_publicacao: Boolean(params[8])
      });
      return;
    }
    if (sqlText.includes("INSERT INTO audit.curadoria_eventos")) {
      b.eventos.push({
        caso_id: String(params[0]),
        ator_user_id: params[1] === null ? null : Number(params[1]),
        acao: String(params[2]),
        estado_anterior: String(params[3]),
        estado_posterior: String(params[4])
      });
      return;
    }
    if (sqlText.includes("INSERT INTO dq.curadoria_idempotencia")) {
      const chave = String(params[0]);
      if (b.idempotencia.has(chave)) throw new Error("PK violada em dq.curadoria_idempotencia");
      b.idempotencia.set(chave, {
        payload_hash: String(params[1]),
        resultado_json: params[2] === null ? null : String(params[2])
      });
      return;
    }
  }

  async runIdempotent(sqlText: string, params: SqlParam[], _prova: IdempotencyProof): Promise<void> {
    await this.run(sqlText, params);
  }

  async runMany(statements: Array<{ sql: string; params?: SqlParam[] }>): Promise<void> {
    await this.transaction(async (tx) => {
      for (const s of statements) await tx.run(s.sql, s.params ?? []);
    });
  }

  async transaction<T>(work: (tx: PersistenceProvider) => Promise<T>): Promise<T> {
    if (this.dentroDeTransacao) return work(this);
    // Snapshot grosseiro para simular rollback: basta para os casos de teste.
    const snapshot = JSON.stringify({
      casos: this.banco.casos,
      decisoes: this.banco.decisoes,
      propostas: this.banco.propostas,
      eventos: this.banco.eventos,
      idem: [...this.banco.idempotencia.entries()]
    });
    try {
      return await work(new ProviderFalsoCuradoria(this.banco, true));
    } catch (erro) {
      const antes = JSON.parse(snapshot) as {
        casos: LinhaCaso[];
        decisoes: LinhaDecisao[];
        propostas: BancoFalsoCuradoria["propostas"];
        eventos: BancoFalsoCuradoria["eventos"];
        idem: Array<[string, { payload_hash: string; resultado_json: string | null }]>;
      };
      this.banco.casos = antes.casos;
      this.banco.decisoes = antes.decisoes;
      this.banco.propostas = antes.propostas;
      this.banco.eventos = antes.eventos;
      this.banco.idempotencia = new Map(antes.idem);
      throw erro;
    }
  }

  async close(): Promise<void> {}
}
