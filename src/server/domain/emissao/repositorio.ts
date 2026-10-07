/**
 * PERSISTÊNCIA da emissão (esquema `emissao`, migration 0013). Contrato +
 * implementação SQL Server. A implementação em memória (repositorioMemoria.ts)
 * segue o mesmo contrato para os testes de serviço e de rota.
 */
import type { PersistenceProvider } from "../../db/appDb/persistenceProvider";
import type { Avaliacao } from "./avaliacao";
import type { CandidatoAmpliada, ClasseEmissao, DesfechoEmissao } from "./pipeline";

export type EstadoPedido =
  | "AGUARDANDO_CONFERENCIA"
  | "PRONTO_PARA_EMITIR"
  | "EMITIDO"
  | "RECUSADO_NA_CONFERENCIA"
  | "ENCERRADO_SEM_EMISSAO"
  | "EM_SANEAMENTO"
  | "REVISAO_HUMANA";

export type Pedido = {
  id: string;
  cnpj: string;
  raiz: string;
  cnpjHash: string;
  origem: "UNITARIO" | "LOTE";
  loteId: string | null;
  solicitante: number;
  desfecho: DesfechoEmissao;
  classe: ClasseEmissao;
  estado: EstadoPedido;
  exigeConferencia: boolean;
  avaliacao: Avaliacao;
  avaliacoes: number;
  versao: number;
  criadoEm: string;
  atualizadoEm: string;
};

export type PedidoResumo = Omit<Pedido, "avaliacao"> & { razaoSocial: string | null; rfbStatus: string; numeroMinuta: string | null };

export type Conferencia = { id: string; pedidoId: string; versaoPedido: number; conferente: number; decisao: "CONFERIDO" | "RECUSADO"; checklist: string[]; justificativa: string; chave: string; criadoEm?: string };

export type Minuta = {
  id: string;
  pedidoId: string;
  conferenciaId: string | null;
  numero: string;
  natureza: "MINUTA" | "CERTIDAO";
  emitidaPor: number;
  emitidaEm: string;
  validaAte: string;
  texto: string;
  dados: unknown;
  tokenSha256: string;
};

export type Caso = {
  id: string;
  cnpj: string;
  raiz: string;
  pedidoOrigem: string;
  estado: "ABERTO" | "RESOLVIDO";
  rfb: unknown;
  candidatos: CandidatoAmpliada[];
  versao: number;
  criadoEm: string;
  atualizadoEm: string;
};

export type DecisaoCaso = { seq: number; casoId: string; raiz: string; codPessoa: number; acao: "VINCULAR" | "NAO_E_A_MESMA" | "DESFAZER" | "REFAZER"; ator: number; justificativa: string; chave: string; criadoEm: string };

export type Lote = {
  id: string;
  criadoPor: number;
  total: number;
  invalidos: number;
  duplicados: number;
  processados: number;
  estado: "PENDENTE" | "PROCESSANDO" | "CONCLUIDO";
  invalidosLista: string[];
  chave: string;
  criadoEm: string;
  atualizadoEm: string;
};

export type ItemLote = { loteId: string; seq: number; cnpj: string; estado: "PENDENTE" | "PROCESSANDO" | "CONCLUIDO" | "ERRO"; pedidoId: string | null; tentativas: number; erro: string | null };

export type Evento = { pedidoId?: string | null; loteId?: string | null; casoId?: string | null; acao: string; ator: number | null; cnpjHash?: string | null; cnpjMascara?: string | null; classe?: string | null; detalhe?: unknown };

export interface RepositorioEmissao {
  transacao<T>(fn: (r: RepositorioEmissao) => Promise<T>): Promise<T>;
  inserirPedido(p: Pedido): Promise<void>;
  /** Atualiza avaliação/estado com controle otimista; devolve false se a versão mudou. */
  atualizarPedido(id: string, versaoEsperada: number, campos: Pick<Pedido, "desfecho" | "classe" | "estado" | "exigeConferencia" | "avaliacao"> & { reavaliado: boolean }): Promise<boolean>;
  obterPedido(id: string): Promise<Pedido | null>;
  listarPedidos(f: { estado?: string; loteId?: string; limite: number; offset: number }): Promise<{ total: number; pedidos: PedidoResumo[] }>;
  pedidosPorRaizEstado(raiz: string, estado: EstadoPedido): Promise<string[]>;
  conferenciaPorChave(chave: string): Promise<Conferencia | null>;
  inserirConferencia(c: Conferencia): Promise<void>;
  proximoNumero(natureza: "MINUTA" | "CERTIDAO"): Promise<number>;
  inserirMinuta(m: Minuta): Promise<void>;
  minutaDoPedido(pedidoId: string): Promise<Minuta | null>;
  /** Verificação pelo código impresso (12 primeiros hex do SHA-256 do token). */
  minutaPorPrefixoToken(prefixo: string): Promise<Minuta | null>;
  casoAbertoPorRaiz(raiz: string): Promise<Caso | null>;
  inserirCaso(c: Caso): Promise<void>;
  atualizarCaso(id: string, versaoEsperada: number, campos: { candidatos?: CandidatoAmpliada[]; estado?: Caso["estado"]; cnpj?: string; pedidoOrigem?: string }): Promise<boolean>;
  obterCaso(id: string): Promise<Caso | null>;
  listarCasos(f: { estado?: string; limite: number; offset: number }): Promise<{ total: number; casos: Caso[] }>;
  decisoesDoCaso(raiz: string): Promise<DecisaoCaso[]>;
  decisaoPorChave(chave: string): Promise<DecisaoCaso | null>;
  inserirDecisao(d: Omit<DecisaoCaso, "seq" | "criadoEm"> & { versaoCaso: number }): Promise<void>;
  loteParChave(chave: string): Promise<Lote | null>;
  inserirLote(l: Lote, cnpjs: string[]): Promise<void>;
  obterLote(id: string): Promise<Lote | null>;
  listarLotes(limite: number): Promise<Lote[]>;
  itensDoLote(id: string): Promise<ItemLote[]>;
  /** Reserva até `n` itens PENDENTE (vira PROCESSANDO) de forma atômica. */
  reivindicarItens(loteId: string, n: number): Promise<ItemLote[]>;
  concluirItem(loteId: string, seq: number, pedidoId: string): Promise<void>;
  falharItem(loteId: string, seq: number, erro: string, definitivo: boolean): Promise<void>;
  /** Itens PROCESSANDO de execução anterior (queda) voltam a PENDENTE. */
  devolverItensOrfaos(): Promise<number>;
  lotesAbertos(): Promise<string[]>;
  atualizarLote(id: string, campos: { estado?: Lote["estado"]; processados?: number }): Promise<void>;
  conferentesAtivos(): Promise<number>;
  evento(e: Evento): Promise<void>;
  metricas(): Promise<Record<string, unknown>>;
}

type Row = Record<string, unknown>;
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const uuid = (v: unknown) => String(v).toLowerCase();

const COLS_PEDIDO =
  "p.id, p.cnpj, p.raiz, p.cnpj_hash, p.origem, p.lote_id, p.solicitante, p.desfecho, p.classe, p.estado, p.exige_conferencia, p.avaliacoes, p.versao, p.criado_em, p.atualizado_em";

function pedidoBase(r: Row): Omit<Pedido, "avaliacao"> {
  return {
    id: uuid(r.id),
    cnpj: String(r.cnpj),
    raiz: String(r.raiz),
    cnpjHash: String(r.cnpj_hash),
    origem: String(r.origem) as Pedido["origem"],
    loteId: r.lote_id ? uuid(r.lote_id) : null,
    solicitante: Number(r.solicitante),
    desfecho: String(r.desfecho) as DesfechoEmissao,
    classe: String(r.classe) as ClasseEmissao,
    estado: String(r.estado) as EstadoPedido,
    exigeConferencia: Boolean(Number(r.exige_conferencia)),
    avaliacoes: Number(r.avaliacoes),
    versao: Number(r.versao),
    criadoEm: iso(r.criado_em),
    atualizadoEm: iso(r.atualizado_em)
  };
}

function caso(r: Row): Caso {
  return {
    id: uuid(r.id),
    cnpj: String(r.cnpj),
    raiz: String(r.raiz),
    pedidoOrigem: uuid(r.pedido_origem),
    estado: String(r.estado) as Caso["estado"],
    rfb: JSON.parse(String(r.rfb_json)),
    candidatos: JSON.parse(String(r.candidatos_json)),
    versao: Number(r.versao),
    criadoEm: iso(r.criado_em),
    atualizadoEm: iso(r.atualizado_em)
  };
}

function lote(r: Row): Lote {
  return {
    id: uuid(r.id),
    criadoPor: Number(r.criado_por),
    total: Number(r.total),
    invalidos: Number(r.invalidos),
    duplicados: Number(r.duplicados),
    processados: Number(r.processados),
    estado: String(r.estado) as Lote["estado"],
    invalidosLista: JSON.parse(String(r.invalidos_json)),
    chave: String(r.chave_idempotencia),
    criadoEm: iso(r.criado_em),
    atualizadoEm: iso(r.atualizado_em)
  };
}

const item = (r: Row): ItemLote => ({
  loteId: uuid(r.lote_id),
  seq: Number(r.seq),
  cnpj: String(r.cnpj),
  estado: String(r.estado) as ItemLote["estado"],
  pedidoId: r.pedido_id ? uuid(r.pedido_id) : null,
  tentativas: Number(r.tentativas),
  erro: r.erro ? String(r.erro) : null
});

const decisao = (r: Row): DecisaoCaso => ({
  seq: Number(r.seq),
  casoId: uuid(r.caso_id),
  raiz: String(r.raiz),
  codPessoa: Number(r.cod_pessoa),
  acao: String(r.acao) as DecisaoCaso["acao"],
  ator: Number(r.ator),
  justificativa: String(r.justificativa),
  chave: String(r.chave_idempotencia),
  criadoEm: iso(r.criado_em)
});

const minuta = (r: Row): Minuta => ({
  id: uuid(r.id),
  pedidoId: uuid(r.pedido_id),
  conferenciaId: r.conferencia_id ? uuid(r.conferencia_id) : null,
  numero: String(r.numero),
  natureza: String(r.natureza) as Minuta["natureza"],
  emitidaPor: Number(r.emitida_por),
  emitidaEm: iso(r.emitida_em),
  validaAte: iso(r.valida_ate),
  texto: String(r.texto),
  dados: JSON.parse(String(r.dados_json)),
  tokenSha256: String(r.token_sha256)
});

export class RepositorioEmissaoSql implements RepositorioEmissao {
  constructor(private readonly p: PersistenceProvider) {}

  transacao<T>(fn: (r: RepositorioEmissao) => Promise<T>): Promise<T> {
    return this.p.transaction((tx) => fn(new RepositorioEmissaoSql(tx)));
  }

  async inserirPedido(x: Pedido): Promise<void> {
    const a = x.avaliacao;
    await this.p.run(
      `INSERT INTO emissao.pedido (id, cnpj, raiz, cnpj_hash, origem, lote_id, solicitante, desfecho, classe, estado, exige_conferencia,
         fonte_etcm_id, rfb_status, rfb_natureza, rfb_data_referencia, rfb_hash, avaliacao_json, avaliacoes, versao)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,1)`,
      [x.id, x.cnpj, x.raiz, x.cnpjHash, x.origem, x.loteId, x.solicitante, x.desfecho, x.classe, x.estado, x.exigeConferencia ? 1 : 0,
        a.fonteEtcm.id, a.receita.status, a.receita.fonteUsada?.natureza ?? null, a.receita.fonteUsada?.dataReferencia ?? null, a.receita.hashRegistro, JSON.stringify(a)]
    );
  }

  async atualizarPedido(id: string, versao: number, c: Pick<Pedido, "desfecho" | "classe" | "estado" | "exigeConferencia" | "avaliacao"> & { reavaliado: boolean }): Promise<boolean> {
    const a = c.avaliacao;
    const antes = await this.p.get<Row>("SELECT versao FROM emissao.pedido WHERE id = ?", [id]);
    if (!antes || Number(antes.versao) !== versao) return false;
    await this.p.run(
      `UPDATE emissao.pedido SET desfecho = ?, classe = ?, estado = ?, exige_conferencia = ?, fonte_etcm_id = ?, rfb_status = ?, rfb_natureza = ?,
         rfb_data_referencia = ?, rfb_hash = ?, avaliacao_json = ?, avaliacoes = avaliacoes + ?, versao = versao + 1, atualizado_em = SYSUTCDATETIME()
       WHERE id = ? AND versao = ?`,
      [c.desfecho, c.classe, c.estado, c.exigeConferencia ? 1 : 0, a.fonteEtcm.id, a.receita.status, a.receita.fonteUsada?.natureza ?? null,
        a.receita.fonteUsada?.dataReferencia ?? null, a.receita.hashRegistro, JSON.stringify(a), c.reavaliado ? 1 : 0, id, versao]
    );
    const depois = await this.p.get<Row>("SELECT versao FROM emissao.pedido WHERE id = ?", [id]);
    return Number(depois?.versao) === versao + 1;
  }

  async obterPedido(id: string): Promise<Pedido | null> {
    const r = await this.p.get<Row>(`SELECT ${COLS_PEDIDO}, p.avaliacao_json FROM emissao.pedido p WHERE p.id = ?`, [id]);
    return r ? { ...pedidoBase(r), avaliacao: JSON.parse(String(r.avaliacao_json)) } : null;
  }

  async listarPedidos(f: { estado?: string; loteId?: string; limite: number; offset: number }): Promise<{ total: number; pedidos: PedidoResumo[] }> {
    const filtro = "(? = '' OR p.estado = ?) AND (? = '' OR p.lote_id = TRY_CONVERT(uniqueidentifier, ?))";
    const v = [f.estado ?? "", f.estado ?? "", f.loteId ?? "", f.loteId ?? ""];
    const total = Number((await this.p.get<Row>(`SELECT COUNT(*) AS n FROM emissao.pedido p WHERE ${filtro}`, v))?.n ?? 0);
    const linhas = await this.p.all<Row>(
      `SELECT ${COLS_PEDIDO}, p.rfb_status, JSON_VALUE(p.avaliacao_json, '$.receita.registro.razaoSocial') AS razao, m.numero
         FROM emissao.pedido p LEFT JOIN emissao.minuta m ON m.pedido_id = p.id
        WHERE ${filtro} ORDER BY p.criado_em DESC, p.id OFFSET ? ROWS FETCH NEXT ? ROWS ONLY`,
      [...v, f.offset, f.limite]
    );
    return {
      total,
      pedidos: linhas.map((r) => ({ ...pedidoBase(r), razaoSocial: r.razao ? String(r.razao) : null, rfbStatus: String(r.rfb_status), numeroMinuta: r.numero ? String(r.numero) : null }))
    };
  }

  async pedidosPorRaizEstado(raiz: string, estado: EstadoPedido): Promise<string[]> {
    return (await this.p.all<Row>("SELECT TOP (200) id FROM emissao.pedido WHERE raiz = ? AND estado = ? ORDER BY criado_em", [raiz, estado])).map((r) => uuid(r.id));
  }

  async conferenciaPorChave(chave: string): Promise<Conferencia | null> {
    const r = await this.p.get<Row>("SELECT id, pedido_id, versao_pedido, conferente, decisao, checklist_json, justificativa, chave_idempotencia FROM emissao.conferencia WHERE chave_idempotencia = ?", [chave]);
    return r
      ? { id: uuid(r.id), pedidoId: uuid(r.pedido_id), versaoPedido: Number(r.versao_pedido), conferente: Number(r.conferente), decisao: String(r.decisao) as Conferencia["decisao"],
          checklist: JSON.parse(String(r.checklist_json)), justificativa: String(r.justificativa), chave: String(r.chave_idempotencia) }
      : null;
  }

  async inserirConferencia(c: Conferencia): Promise<void> {
    await this.p.run(
      "INSERT INTO emissao.conferencia (id, pedido_id, versao_pedido, conferente, decisao, checklist_json, justificativa, chave_idempotencia) VALUES (?,?,?,?,?,?,?,?)",
      [c.id, c.pedidoId, c.versaoPedido, c.conferente, c.decisao, JSON.stringify(c.checklist), c.justificativa, c.chave]
    );
  }

  async proximoNumero(natureza: "MINUTA" | "CERTIDAO"): Promise<number> {
    const r = await this.p.get<Row>(`SELECT NEXT VALUE FOR emissao.${natureza === "MINUTA" ? "seq_minuta" : "seq_certidao"} AS n`);
    return Number(r?.n);
  }

  async inserirMinuta(m: Minuta): Promise<void> {
    await this.p.run(
      `INSERT INTO emissao.minuta (id, pedido_id, conferencia_id, numero, natureza, emitida_por, emitida_em, valida_ate, texto, dados_json, token_sha256)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [m.id, m.pedidoId, m.conferenciaId, m.numero, m.natureza, m.emitidaPor, m.emitidaEm, m.validaAte, m.texto, JSON.stringify(m.dados), m.tokenSha256]
    );
  }

  async minutaDoPedido(pedidoId: string): Promise<Minuta | null> {
    const r = await this.p.get<Row>(
      "SELECT id, pedido_id, conferencia_id, numero, natureza, emitida_por, emitida_em, valida_ate, texto, dados_json, token_sha256 FROM emissao.minuta WHERE pedido_id = ?",
      [pedidoId]
    );
    return r ? minuta(r) : null;
  }

  async minutaPorPrefixoToken(prefixo: string): Promise<Minuta | null> {
    if (!/^[0-9a-f]{12}$/.test(prefixo)) return null;
    const r = await this.p.get<Row>(
      "SELECT TOP (1) id, pedido_id, conferencia_id, numero, natureza, emitida_por, emitida_em, valida_ate, texto, dados_json, token_sha256 FROM emissao.minuta WHERE token_sha256 LIKE ?",
      [`${prefixo}%`]
    );
    return r ? minuta(r) : null;
  }

  async casoAbertoPorRaiz(raiz: string): Promise<Caso | null> {
    const r = await this.p.get<Row>(
      "SELECT id, cnpj, raiz, pedido_origem, estado, rfb_json, candidatos_json, versao, criado_em, atualizado_em FROM emissao.caso_saneamento WHERE raiz = ? AND estado = 'ABERTO'",
      [raiz]
    );
    return r ? caso(r) : null;
  }

  async inserirCaso(c: Caso): Promise<void> {
    await this.p.run(
      "INSERT INTO emissao.caso_saneamento (id, cnpj, raiz, pedido_origem, estado, rfb_json, candidatos_json, versao) VALUES (?,?,?,?,?,?,?,1)",
      [c.id, c.cnpj, c.raiz, c.pedidoOrigem, c.estado, JSON.stringify(c.rfb), JSON.stringify(c.candidatos)]
    );
  }

  async atualizarCaso(id: string, versao: number, c: { candidatos?: CandidatoAmpliada[]; estado?: Caso["estado"]; cnpj?: string; pedidoOrigem?: string }): Promise<boolean> {
    const atual = await this.obterCaso(id);
    if (!atual || atual.versao !== versao) return false;
    await this.p.run(
      `UPDATE emissao.caso_saneamento SET candidatos_json = ?, estado = ?, cnpj = ?, pedido_origem = ?, versao = versao + 1, atualizado_em = SYSUTCDATETIME()
        WHERE id = ? AND versao = ?`,
      [JSON.stringify(c.candidatos ?? atual.candidatos), c.estado ?? atual.estado, c.cnpj ?? atual.cnpj, c.pedidoOrigem ?? atual.pedidoOrigem, id, versao]
    );
    return (await this.obterCaso(id))?.versao === versao + 1;
  }

  async obterCaso(id: string): Promise<Caso | null> {
    const r = await this.p.get<Row>(
      "SELECT id, cnpj, raiz, pedido_origem, estado, rfb_json, candidatos_json, versao, criado_em, atualizado_em FROM emissao.caso_saneamento WHERE id = TRY_CONVERT(uniqueidentifier, ?)",
      [id]
    );
    return r ? caso(r) : null;
  }

  async listarCasos(f: { estado?: string; limite: number; offset: number }): Promise<{ total: number; casos: Caso[] }> {
    const v = [f.estado ?? "", f.estado ?? ""];
    const total = Number((await this.p.get<Row>("SELECT COUNT(*) AS n FROM emissao.caso_saneamento WHERE (? = '' OR estado = ?)", v))?.n ?? 0);
    const linhas = await this.p.all<Row>(
      `SELECT id, cnpj, raiz, pedido_origem, estado, rfb_json, candidatos_json, versao, criado_em, atualizado_em FROM emissao.caso_saneamento
        WHERE (? = '' OR estado = ?) ORDER BY atualizado_em DESC, id OFFSET ? ROWS FETCH NEXT ? ROWS ONLY`,
      [...v, f.offset, f.limite]
    );
    return { total, casos: linhas.map(caso) };
  }

  async decisoesDoCaso(raiz: string): Promise<DecisaoCaso[]> {
    return (await this.p.all<Row>(
      "SELECT seq, caso_id, raiz, cod_pessoa, acao, ator, justificativa, chave_idempotencia, criado_em FROM emissao.caso_decisao WHERE raiz = ? ORDER BY seq",
      [raiz]
    )).map(decisao);
  }

  async decisaoPorChave(chave: string): Promise<DecisaoCaso | null> {
    const r = await this.p.get<Row>(
      "SELECT seq, caso_id, raiz, cod_pessoa, acao, ator, justificativa, chave_idempotencia, criado_em FROM emissao.caso_decisao WHERE chave_idempotencia = ?",
      [chave]
    );
    return r ? decisao(r) : null;
  }

  async inserirDecisao(d: Omit<DecisaoCaso, "seq" | "criadoEm"> & { versaoCaso: number }): Promise<void> {
    await this.p.run(
      "INSERT INTO emissao.caso_decisao (caso_id, raiz, cod_pessoa, acao, ator, justificativa, versao_caso, chave_idempotencia) VALUES (?,?,?,?,?,?,?,?)",
      [d.casoId, d.raiz, d.codPessoa, d.acao, d.ator, d.justificativa, d.versaoCaso, d.chave]
    );
  }

  async loteParChave(chave: string): Promise<Lote | null> {
    const r = await this.p.get<Row>(
      "SELECT id, criado_por, total, invalidos, duplicados, processados, estado, invalidos_json, chave_idempotencia, criado_em, atualizado_em FROM emissao.lote WHERE chave_idempotencia = ?",
      [chave]
    );
    return r ? lote(r) : null;
  }

  async inserirLote(l: Lote, cnpjs: string[]): Promise<void> {
    await this.p.run(
      "INSERT INTO emissao.lote (id, criado_por, total, invalidos, duplicados, processados, estado, invalidos_json, chave_idempotencia) VALUES (?,?,?,?,?,0,?,?,?)",
      [l.id, l.criadoPor, l.total, l.invalidos, l.duplicados, l.estado, JSON.stringify(l.invalidosLista), l.chave]
    );
    await this.p.run(
      `INSERT INTO emissao.lote_item (lote_id, seq, cnpj, estado)
       SELECT ?, CAST([key] AS int) + 1, CAST([value] AS nvarchar(14)), 'PENDENTE' FROM OPENJSON(?)`,
      [l.id, JSON.stringify(cnpjs)]
    );
  }

  async obterLote(id: string): Promise<Lote | null> {
    const r = await this.p.get<Row>(
      "SELECT id, criado_por, total, invalidos, duplicados, processados, estado, invalidos_json, chave_idempotencia, criado_em, atualizado_em FROM emissao.lote WHERE id = TRY_CONVERT(uniqueidentifier, ?)",
      [id]
    );
    return r ? lote(r) : null;
  }

  async listarLotes(limite: number): Promise<Lote[]> {
    return (await this.p.all<Row>(
      `SELECT TOP (${Math.min(Math.max(1, Math.floor(limite)), 200)}) id, criado_por, total, invalidos, duplicados, processados, estado, invalidos_json, chave_idempotencia, criado_em, atualizado_em
         FROM emissao.lote ORDER BY criado_em DESC`
    )).map(lote);
  }

  async itensDoLote(id: string): Promise<ItemLote[]> {
    return (await this.p.all<Row>("SELECT lote_id, seq, cnpj, estado, pedido_id, tentativas, erro FROM emissao.lote_item WHERE lote_id = ? ORDER BY seq", [id])).map(item);
  }

  async reivindicarItens(loteId: string, n: number): Promise<ItemLote[]> {
    // UPDATE ... OUTPUT é atômico: dois trabalhadores nunca pegam o mesmo item.
    return (await this.p.all<Row>(
      `UPDATE TOP (${Math.min(Math.max(1, Math.floor(n)), 50)}) emissao.lote_item WITH (ROWLOCK, READPAST)
          SET estado = 'PROCESSANDO', tentativas = tentativas + 1, atualizado_em = SYSUTCDATETIME()
       OUTPUT inserted.lote_id, inserted.seq, inserted.cnpj, inserted.estado, inserted.pedido_id, inserted.tentativas, inserted.erro
        WHERE lote_id = ? AND estado = 'PENDENTE'`,
      [loteId]
    )).map(item).sort((a, b) => a.seq - b.seq);
  }

  async concluirItem(loteId: string, seq: number, pedidoId: string): Promise<void> {
    await this.p.run("UPDATE emissao.lote_item SET estado = 'CONCLUIDO', pedido_id = ?, erro = NULL, atualizado_em = SYSUTCDATETIME() WHERE lote_id = ? AND seq = ?", [pedidoId, loteId, seq]);
  }

  async falharItem(loteId: string, seq: number, erro: string, definitivo: boolean): Promise<void> {
    await this.p.run("UPDATE emissao.lote_item SET estado = ?, erro = ?, atualizado_em = SYSUTCDATETIME() WHERE lote_id = ? AND seq = ?", [definitivo ? "ERRO" : "PENDENTE", erro.slice(0, 200), loteId, seq]);
  }

  async devolverItensOrfaos(): Promise<number> {
    // Transição idempotente (PROCESSANDO -> PENDENTE): repetir não causa efeito novo.
    const linhas = await this.p.all<Row>(
      "UPDATE emissao.lote_item SET estado = 'PENDENTE', atualizado_em = SYSUTCDATETIME() OUTPUT inserted.seq WHERE estado = 'PROCESSANDO'"
    );
    return linhas.length;
  }

  async lotesAbertos(): Promise<string[]> {
    return (await this.p.all<Row>("SELECT id FROM emissao.lote WHERE estado <> 'CONCLUIDO' ORDER BY criado_em")).map((r) => uuid(r.id));
  }

  async atualizarLote(id: string, c: { estado?: Lote["estado"]; processados?: number }): Promise<void> {
    await this.p.run(
      "UPDATE emissao.lote SET estado = COALESCE(?, estado), processados = COALESCE(?, processados), atualizado_em = SYSUTCDATETIME() WHERE id = ?",
      [c.estado ?? null, c.processados ?? null, id]
    );
  }

  async conferentesAtivos(): Promise<number> {
    const r = await this.p.get<Row>(
      `SELECT COUNT(DISTINCT cp.user_id) AS n FROM app.curadoria_principal cp
         JOIN app.user_perfis_curadoria up ON up.user_id = cp.user_id
        WHERE cp.estado = 'ATIVO' AND up.perfil = 'curador_pleno'`
    );
    return Number(r?.n ?? 0);
  }

  async evento(e: Evento): Promise<void> {
    await this.p.run(
      "INSERT INTO emissao.evento (pedido_id, lote_id, caso_id, acao, ator, cnpj_hash, cnpj_mascara, classe, detalhe_json) VALUES (?,?,?,?,?,?,?,?,?)",
      [e.pedidoId ?? null, e.loteId ?? null, e.casoId ?? null, e.acao, e.ator, e.cnpjHash ?? null, e.cnpjMascara ?? null, e.classe ?? null, e.detalhe === undefined ? null : JSON.stringify(e.detalhe)]
    );
  }

  async metricas(): Promise<Record<string, unknown>> {
    const porDesfecho = await this.p.all<Row>("SELECT desfecho, COUNT(*) AS n FROM emissao.pedido GROUP BY desfecho");
    const porEstado = await this.p.all<Row>("SELECT estado, COUNT(*) AS n FROM emissao.pedido GROUP BY estado");
    const conf = await this.p.all<Row>("SELECT decisao, COUNT(*) AS n FROM emissao.conferencia GROUP BY decisao");
    const casos = await this.p.get<Row>("SELECT COUNT(*) AS total, SUM(CASE WHEN estado = 'RESOLVIDO' THEN 1 ELSE 0 END) AS resolvidos FROM emissao.caso_saneamento");
    const mudaram = await this.p.get<Row>(
      "SELECT COUNT(*) AS n FROM emissao.evento WHERE acao = 'REAVALIACAO' AND JSON_VALUE(detalhe_json, '$.mudou') = 'true' AND JSON_VALUE(detalhe_json, '$.motivo') = 'SANEAMENTO'"
    );
    const tempo = await this.p.get<Row>(
      "SELECT AVG(CAST(DATEDIFF(second, p.criado_em, m.emitida_em) AS float)) AS media, COUNT(*) AS n FROM emissao.minuta m JOIN emissao.pedido p ON p.id = m.pedido_id"
    );
    const tab = (rs: Row[], k: string) => Object.fromEntries(rs.map((r) => [String(r[k]), Number(r.n)]));
    return {
      pedidosPorDesfecho: tab(porDesfecho, "desfecho"),
      pedidosPorEstado: tab(porEstado, "estado"),
      conferencias: tab(conf, "decisao"),
      casosSaneamento: { total: Number(casos?.total ?? 0), resolvidos: Number(casos?.resolvidos ?? 0) },
      casosDeCertidaoQueMudaramDesfecho: Number(mudaram?.n ?? 0),
      tempoMedioAteMinutaSegundos: tempo?.media === null || tempo?.media === undefined ? null : Math.round(Number(tempo.media)),
      minutas: Number(tempo?.n ?? 0)
    };
  }
}
