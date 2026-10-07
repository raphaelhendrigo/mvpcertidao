/**
 * Repositório da emissão EM MEMÓRIA (mesmo contrato do SQL). Testes e ensaio
 * sintético; transação = cópia do estado restaurada em caso de erro.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { montarIndicadores, type Anexo, type Caso, type Conferencia, type DecisaoCaso, type Evento, type ItemLote, type Lote, type MedicaoFrescor, type Minuta, type Pedido, type PedidoResumo, type RepositorioEmissao, type EstadoPedido } from "./repositorio";
import type { CandidatoAmpliada } from "./pipeline";

type Estado = {
  pedidos: Map<string, Pedido>;
  conferencias: Conferencia[];
  minutas: Minuta[];
  casos: Map<string, Caso>;
  decisoes: DecisaoCaso[];
  lotes: Map<string, Lote>;
  itens: ItemLote[];
  eventos: Array<Evento & { criadoEm: string }>;
  seq: { MINUTA: number; CERTIDAO: number };
  anexos: Anexo[];
  frescor: MedicaoFrescor[];
};

const clonar = <T>(v: T): T => structuredClone(v);

export class RepositorioEmissaoMemoria implements RepositorioEmissao {
  s: Estado = { pedidos: new Map(), conferencias: [], minutas: [], casos: new Map(), decisoes: [], lotes: new Map(), itens: [], eventos: [], seq: { MINUTA: 0, CERTIDAO: 0 }, anexos: [], frescor: [] };
  conferentes = 4;
  private fila: Promise<unknown> = Promise.resolve();
  private readonly contexto = new AsyncLocalStorage<boolean>();

  /** Serializa as transações (como o bloqueio do banco) e desfaz em caso de erro; aninhada reaproveita a corrente. */
  transacao<T>(fn: (r: RepositorioEmissao) => Promise<T>): Promise<T> {
    if (this.contexto.getStore()) return fn(this);
    const exec = this.fila.then(() => this.contexto.run(true, async () => {
      const copia = this.instantaneo();
      try {
        return await fn(this);
      } catch (e) {
        this.s = copia;
        throw e;
      }
    }));
    this.fila = exec.catch(() => undefined);
    return exec;
  }
  /** Instantâneo raso: os objetos guardados são substituídos (nunca mutados), exceto itens, copiados um a um. */
  private instantaneo(): Estado {
    const s = this.s;
    return { pedidos: new Map(s.pedidos), conferencias: [...s.conferencias], minutas: [...s.minutas], casos: new Map(s.casos), decisoes: [...s.decisoes],
      lotes: new Map(s.lotes), itens: s.itens.map((i) => ({ ...i })), eventos: [...s.eventos], seq: { ...s.seq }, anexos: [...s.anexos], frescor: [...s.frescor] };
  }
  async inserirPedido(p: Pedido) {
    if (this.s.pedidos.has(p.id)) throw new Error("PK");
    this.s.pedidos.set(p.id, clonar({ ...p, avaliacoes: 1, versao: 1 }));
  }
  async atualizarPedido(id: string, versao: number, c: Pick<Pedido, "desfecho" | "classe" | "estado" | "exigeConferencia" | "avaliacao"> & { reavaliado: boolean }) {
    const p = this.s.pedidos.get(id);
    if (!p || p.versao !== versao) return false;
    const { reavaliado, ...campos } = c;
    this.s.pedidos.set(id, clonar({ ...p, ...campos, avaliacoes: p.avaliacoes + (reavaliado ? 1 : 0), versao: versao + 1, atualizadoEm: new Date().toISOString() }));
    return true;
  }
  async obterPedido(id: string) {
    const p = this.s.pedidos.get(id);
    return p ? clonar(p) : null;
  }
  async listarPedidos(f: { estado?: string; loteId?: string; limite: number; offset: number }) {
    const todos = [...this.s.pedidos.values()].filter((p) => (!f.estado || p.estado === f.estado) && (!f.loteId || p.loteId === f.loteId)).sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
    const pedidos: PedidoResumo[] = todos.slice(f.offset, f.offset + f.limite).map(({ avaliacao, ...r }) => ({
      ...r,
      razaoSocial: avaliacao.receita.registro?.razaoSocial ?? null,
      rfbStatus: avaliacao.receita.status,
      numeroMinuta: this.s.minutas.find((m) => m.pedidoId === r.id)?.numero ?? null
    }));
    return { total: todos.length, pedidos };
  }
  async pedidosPorRaizEstado(raiz: string, estado: EstadoPedido) {
    return [...this.s.pedidos.values()].filter((p) => p.raiz === raiz && p.estado === estado).map((p) => p.id);
  }
  async conferenciaPorChave(chave: string) {
    return clonar(this.s.conferencias.find((c) => c.chave === chave) ?? null);
  }
  async inserirConferencia(c: Conferencia) {
    if (this.s.conferencias.some((x) => x.chave === c.chave)) throw new Error("UQ_conferencia_chave");
    this.s.conferencias.push(clonar(c));
  }
  async proximoNumero(natureza: "MINUTA" | "CERTIDAO") {
    this.s.seq[natureza] += 1;
    return this.s.seq[natureza];
  }
  async inserirMinuta(m: Minuta) {
    if (this.s.minutas.some((x) => x.pedidoId === m.pedidoId || x.numero === m.numero)) throw new Error("UQ_minuta");
    this.s.minutas.push(clonar(m));
  }
  async minutaDoPedido(pedidoId: string) {
    return clonar(this.s.minutas.find((m) => m.pedidoId === pedidoId) ?? null);
  }
  async minutaPorPrefixoToken(prefixo: string) {
    return clonar(this.s.minutas.find((m) => m.tokenSha256.startsWith(prefixo)) ?? null);
  }
  async casoAbertoPorRaiz(raiz: string) {
    return clonar([...this.s.casos.values()].find((c) => c.raiz === raiz && c.estado === "ABERTO") ?? null);
  }
  async inserirCaso(c: Caso) {
    if (c.estado === "ABERTO" && [...this.s.casos.values()].some((x) => x.raiz === c.raiz && x.estado === "ABERTO")) throw new Error("UX_caso_aberto_raiz");
    this.s.casos.set(c.id, clonar({ ...c, versao: 1 }));
  }
  async atualizarCaso(id: string, versao: number, c: { candidatos?: CandidatoAmpliada[]; estado?: Caso["estado"]; cnpj?: string; pedidoOrigem?: string }) {
    const atual = this.s.casos.get(id);
    if (!atual || atual.versao !== versao) return false;
    this.s.casos.set(id, clonar({ ...atual, ...Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)), versao: versao + 1, atualizadoEm: new Date().toISOString() }));
    return true;
  }
  async obterCaso(id: string) {
    return clonar(this.s.casos.get(id) ?? null);
  }
  async listarCasos(f: { estado?: string; limite: number; offset: number }) {
    const todos = [...this.s.casos.values()].filter((c) => !f.estado || c.estado === f.estado);
    return { total: todos.length, casos: clonar(todos.slice(f.offset, f.offset + f.limite)) };
  }
  async decisoesDoCaso(raiz: string) {
    return clonar(this.s.decisoes.filter((d) => d.raiz === raiz));
  }
  async decisaoPorChave(chave: string) {
    return clonar(this.s.decisoes.find((d) => d.chave === chave) ?? null);
  }
  async inserirDecisao(d: Omit<DecisaoCaso, "seq" | "criadoEm"> & { versaoCaso: number }) {
    if (this.s.decisoes.some((x) => x.chave === d.chave)) throw new Error("UQ_decisao_chave");
    const { versaoCaso: _v, ...resto } = d;
    this.s.decisoes.push({ ...resto, seq: this.s.decisoes.length + 1, criadoEm: new Date().toISOString() });
  }
  async loteParChave(chave: string) {
    return clonar([...this.s.lotes.values()].find((l) => l.chave === chave) ?? null);
  }
  async inserirLote(l: Lote, cnpjs: string[]) {
    if ([...this.s.lotes.values()].some((x) => x.chave === l.chave)) throw new Error("UQ_lote_chave");
    if (new Set(cnpjs).size !== cnpjs.length) throw new Error("UQ_lote_item_cnpj");
    this.s.lotes.set(l.id, clonar(l));
    cnpjs.forEach((cnpj, i) => this.s.itens.push({ loteId: l.id, seq: i + 1, cnpj, estado: "PENDENTE", pedidoId: null, tentativas: 0, erro: null }));
  }
  async obterLote(id: string) {
    return clonar(this.s.lotes.get(id) ?? null);
  }
  async listarLotes(limite: number) {
    return clonar([...this.s.lotes.values()].slice(0, limite));
  }
  async itensDoLote(id: string) {
    return clonar(this.s.itens.filter((i) => i.loteId === id));
  }
  async reivindicarItens(loteId: string, n: number) {
    const livres = this.s.itens.filter((i) => i.loteId === loteId && i.estado === "PENDENTE").slice(0, n);
    for (const i of livres) {
      i.estado = "PROCESSANDO";
      i.tentativas += 1;
    }
    return clonar(livres);
  }
  async concluirItem(loteId: string, seq: number, pedidoId: string) {
    const i = this.s.itens.find((x) => x.loteId === loteId && x.seq === seq)!;
    Object.assign(i, { estado: "CONCLUIDO", pedidoId, erro: null });
  }
  async falharItem(loteId: string, seq: number, erro: string, definitivo: boolean) {
    const i = this.s.itens.find((x) => x.loteId === loteId && x.seq === seq)!;
    Object.assign(i, { estado: definitivo ? "ERRO" : "PENDENTE", erro });
  }
  async devolverItensOrfaos() {
    const orfaos = this.s.itens.filter((i) => i.estado === "PROCESSANDO");
    orfaos.forEach((i) => (i.estado = "PENDENTE"));
    return orfaos.length;
  }
  async lotesAbertos() {
    return [...this.s.lotes.values()].filter((l) => l.estado !== "CONCLUIDO").map((l) => l.id);
  }
  async atualizarLote(id: string, c: { estado?: Lote["estado"]; processados?: number }) {
    const l = this.s.lotes.get(id)!;
    this.s.lotes.set(id, { ...l, ...(c.estado ? { estado: c.estado } : {}), ...(c.processados !== undefined ? { processados: c.processados } : {}) });
  }
  async conferentesAtivos() {
    return this.conferentes;
  }
  async evento(e: Evento) {
    this.s.eventos.push({ ...clonar(e), criadoEm: new Date().toISOString() });
  }
  async metricas() {
    const contar = <T,>(xs: T[], k: (x: T) => string) => xs.reduce<Record<string, number>>((a, x) => ({ ...a, [k(x)]: (a[k(x)] ?? 0) + 1 }), {});
    const pedidos = [...this.s.pedidos.values()];
    return {
      pedidosPorDesfecho: contar(pedidos, (p) => p.desfecho),
      pedidosPorEstado: contar(pedidos, (p) => p.estado),
      conferencias: contar(this.s.conferencias, (c) => c.decisao),
      casosSaneamento: { total: this.s.casos.size, resolvidos: [...this.s.casos.values()].filter((c) => c.estado === "RESOLVIDO").length },
      casosDeCertidaoQueMudaramDesfecho: this.s.eventos.filter((e) => e.acao === "REAVALIACAO" && (e.detalhe as { mudou?: boolean; motivo?: string })?.mudou && (e.detalhe as { motivo?: string }).motivo === "SANEAMENTO").length,
      tempoMedioAteMinutaSegundos: null,
      minutas: this.s.minutas.length
    };
  }
  async inserirAnexo(a: Anexo) {
    if (this.s.anexos.some((x) => x.id === a.id)) throw new Error("PK_anexo");
    if (!this.s.pedidos.has(a.pedidoId)) throw new Error("FK_anexo_pedido");
    this.s.anexos.push(clonar(a));
  }
  async obterAnexo(id: string) {
    return clonar(this.s.anexos.find((a) => a.id === id) ?? null);
  }
  async anexosDoPedido(pedidoId: string) {
    return this.s.anexos.filter((a) => a.pedidoId === pedidoId).map((a) => a.id);
  }
  async registrarMedicaoFrescor(m: MedicaoFrescor) {
    this.s.frescor.push(clonar(m));
  }
  async ultimaMedicaoFrescor() {
    return clonar([...this.s.frescor].sort((a, b) => a.medidoEm.localeCompare(b.medidoEm)).at(-1) ?? null);
  }
  async pedidosParaReavaliarPorRecorte(fonteId: string, limite: number) {
    return [...this.s.pedidos.values()]
      .filter((p) => p.estado !== "EMITIDO" && p.avaliacao.fonteEtcm.id !== fonteId)
      .sort((a, b) => a.criadoEm.localeCompare(b.criadoEm) || a.id.localeCompare(b.id))
      .slice(0, limite)
      .map((p) => p.id);
  }
  async indicadores(agora: Date) {
    const contar = <T,>(xs: T[], k: (x: T) => string) => xs.reduce<Record<string, number>>((a, x) => ({ ...a, [k(x)]: (a[k(x)] ?? 0) + 1 }), {});
    const pedidos = [...this.s.pedidos.values()];
    const desde = agora.getTime() - 30 * 86_400_000;
    const dias = new Map<string, number>();
    for (const p of pedidos.filter((x) => Date.parse(x.criadoEm) >= desde)) {
      const k = `${p.criadoEm.slice(0, 10)}|${p.desfecho}`;
      dias.set(k, (dias.get(k) ?? 0) + 1);
    }
    const fila = pedidos.filter((p) => p.estado === "AGUARDANDO_CONFERENCIA");
    const reav = this.s.eventos.filter((e) => e.acao === "REAVALIACAO").map((e) => e.detalhe as { motivo?: string; mudou?: boolean });
    const casos = [...this.s.casos.values()];
    return montarIndicadores(
      {
        porDesfecho: contar(pedidos, (p) => p.desfecho),
        porEstado: contar(pedidos, (p) => p.estado),
        dias: [...dias].map(([k, n]) => ({ dia: k.split("|")[0], desfecho: k.split("|")[1], n })),
        fila: { n: fila.length, maisAntigo: fila.map((p) => p.criadoEm).sort()[0] ?? null },
        conf: contar(this.s.conferencias, (c) => c.decisao),
        motivos: contar(this.s.conferencias.filter((c) => c.decisao === "RECUSADO"), (c) => c.motivoRecusa ?? "SEM_MOTIVO"),
        comVerif: this.s.conferencias.filter((c) => c.verificacao).length,
        casos: { abertos: casos.filter((c) => c.estado === "ABERTO").length, resolvidos: casos.filter((c) => c.estado === "RESOLVIDO").length },
        decisoes: this.s.decisoes.filter((d) => d.acao === "VINCULAR" || d.acao === "NAO_E_A_MESMA").length,
        desfeitas: this.s.decisoes.filter((d) => d.acao === "DESFAZER").length,
        reav: {
          saneamento: reav.filter((d) => d?.motivo === "SANEAMENTO" && d.mudou).length,
          recorte: reav.filter((d) => d?.motivo === "RECORTE").length,
          recorteMudou: reav.filter((d) => d?.motivo === "RECORTE" && d.mudou).length
        },
        tempos: this.s.minutas.map((m) => (Date.parse(m.emitidaEm) - Date.parse(this.s.pedidos.get(m.pedidoId)?.criadoEm ?? m.emitidaEm)) / 1000),
        espelho: {
          com: pedidos.filter((p) => p.avaliacao.receita.fonteUsada?.natureza).length,
          espelho: pedidos.filter((p) => p.avaliacao.receita.fonteUsada?.natureza === "TERCEIRO_ESPELHO").length
        }
      },
      agora
    );
  }
}
