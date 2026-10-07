import { describe, expect, it } from "vitest";
import { cnpjSintetico } from "../cnpjSintetico";
import { verificarTokenEmissao } from "../services/certidaoAuthenticity";
import type { ConsultaFonteReceita, ProvedorReceitaCnpj, RegistroReceita } from "./receita";
import { LeitorEvidenciasMemoria } from "./leitorMemoria";
import { RepositorioEmissaoMemoria } from "./repositorioMemoria";
import {
  conferir,
  conferirLote,
  consultar,
  criarLote,
  decidirCaso,
  emitirSemConferencia,
  lerListaCnpjs,
  pdfDaMinuta,
  processarLote,
  relatorioLoteCsv,
  retomarLotes,
  verificar,
  zipDoLote,
  type ConfigServico,
  type ContextoEmissao
} from "./servico";

const SEGREDO = "segredo-sintetico-de-teste-com-32-caracteres";

/** Receita sintética: todo CNPJ da faixa sintética existe e está ativo, exceto os marcados. */
class ReceitaSintetica implements ProvedorReceitaCnpj {
  readonly natureza = "OFICIAL_ARQUIVO" as const;
  readonly fonte = "base-sintetica";
  readonly versao = "t";
  ausentes = new Set<string>();
  chamadas = 0;
  async consultar(cnpj: string): Promise<ConsultaFonteReceita> {
    this.chamadas++;
    const base = { fonte: this.fonte, natureza: this.natureza, versao: this.versao, dataReferencia: "2026-09", consultadoEm: "2026-10-07T12:00:00.000Z" };
    if (this.ausentes.has(cnpj)) return { ...base, status: "NAO_ENCONTRADO", registro: null };
    const registro: RegistroReceita = { cnpj, razaoSocial: `EMPRESA SINTETICA ${cnpj.slice(2, 8)} LTDA`, nomeFantasia: null, situacao: "ATIVA", situacaoDescricao: "ATIVA",
      dataSituacao: "2020-01-01", motivoSituacao: null, dataInicioAtividade: "2019-01-01", naturezaJuridica: "2062", matrizFilial: "MATRIZ", municipio: "SAO PAULO", uf: "SP" };
    return { ...base, status: "ENCONTRADO", registro, mesmaRaiz: [] };
  }
}

const CONFIG: ConfigServico = {
  politica: "EMITIR_COM_RFB_E_BUSCA_AMPLIADA", conferenciaCadastroEncontrado: true, semCadastroAutomatica: false, toleranciaDias: 1,
  ampliadaTambemComCadastro: true, checagemEspelho: "SO_AUSENTES", segregacao: "SE_HOUVER_DOIS", validadeOficial: false, loteMaximo: 500, loteConcorrencia: 4
};

function contexto(config: Partial<ConfigServico> = {}) {
  const repo = new RepositorioEmissaoMemoria();
  const leitor = new LeitorEvidenciasMemoria();
  const receita = new ReceitaSintetica();
  leitor.fonteDecisoes = async (raiz) => (await repo.decisoesDoCaso(raiz)).map((d) => ({ seq: d.seq, codPessoa: d.codPessoa, acao: d.acao }));
  const ctx: ContextoEmissao = {
    repo, leitor, fontes: { local: receita, espelho: null }, config: { ...CONFIG, ...config }, segredo: SEGREDO,
    urlBase: "http://127.0.0.1:8099", piloto: true, pseudonimizar: (c) => `h:${c}`, agora: () => new Date("2026-10-07T15:00:00.000Z")
  };
  return { ctx, repo, leitor, receita };
}

const SOLICITANTE = 101;
const CONFERENTE = 102;
const tudo = (p: { avaliacao: { decisao: { checklist: Array<{ id: string }> } } }) => p.avaliacao.decisao.checklist.map((i) => i.id);

describe("conferencia e minuta", () => {
  it("classe nova aguarda conferencia; conferente diferente emite MINUTA numerada com verificacao 'minuta, nao certidao'", async () => {
    const { ctx } = contexto();
    const p = await consultar(ctx, cnpjSintetico(1), SOLICITANTE);
    expect(p).toMatchObject({ desfecho: "ELEGIVEL_COM_CONFERENCIA", estado: "AGUARDANDO_CONFERENCIA", exigeConferencia: true });
    const r = await conferir(ctx, p.id, { versao: p.versao, decisao: "CONFERIDO", checklist: tudo(p), justificativa: "Conferido no eTCM de producao.", chave: "k-1" }, CONFERENTE);
    expect(r.pedido.estado).toBe("EMITIDO");
    expect(r.minuta).toMatchObject({ numero: "MINUTA-2026-000001", natureza: "MINUTA", conferenciaId: expect.any(String) });
    const texto = r.minuta!.texto;
    expect(texto).toContain("MINUTA — sujeita a conferência e assinatura da Coordenadoria Processual");
    expect(texto).toContain("SEM VALIDADE — PILOTO");
    expect(texto).toContain("pela raiz do CNPJ");
    expect(texto.toLowerCase()).not.toContain("nada consta");
    expect(texto).toContain("Validade: 30 dias");
    expect(texto).toContain("Coordenador(a) Processual, Secretário(a)-Geral e Presidência");
    // Verificação: token e código digitado respondem "minuta, não certidão".
    const token = new URL(String((r.minuta!.dados as { urlVerificacao: string }).urlVerificacao)).searchParams.get("token")!;
    expect(verificarTokenEmissao(token, SEGREDO)).toMatchObject({ autentica: true, natureza: "MINUTA" });
    expect((await verificar(ctx, { token })).mensagem).toContain("Minuta, nao certidao");
    const codigo = (r.minuta!.dados as { codigoVerificacao: string }).codigoVerificacao;
    expect((await verificar(ctx, { codigo })).mensagem).toContain("Minuta, nao certidao");
    // PDF traz a marca de minuta.
    const pdf = pdfDaMinuta(r.minuta!).toString("latin1");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("MINUTA");
    expect(pdf).toContain("sujeita a confer");
  });

  it("autoconferencia bloqueada com dois ou mais conferentes; permitida com um so; SEMPRE bloqueia", async () => {
    const { ctx, repo } = contexto();
    const p = await consultar(ctx, cnpjSintetico(2), SOLICITANTE);
    const pedido = { versao: p.versao, decisao: "CONFERIDO" as const, checklist: tudo(p), justificativa: "Conferencia propria." };
    await expect(conferir(ctx, p.id, { ...pedido, chave: "k-a" }, SOLICITANTE)).rejects.toMatchObject({ code: "SEGREGACAO_FUNCOES", statusCode: 403 });
    repo.conferentes = 1;
    expect((await conferir(ctx, p.id, { ...pedido, chave: "k-b" }, SOLICITANTE)).pedido.estado).toBe("EMITIDO");
    const { ctx: ctx2, repo: repo2 } = contexto({ segregacao: "SEMPRE" });
    repo2.conferentes = 1;
    const q = await consultar(ctx2, cnpjSintetico(3), SOLICITANTE);
    await expect(conferir(ctx2, q.id, { ...pedido, versao: q.versao, checklist: tudo(q), chave: "k-c" }, SOLICITANTE)).rejects.toMatchObject({ code: "SEGREGACAO_FUNCOES" });
  });

  it("emissao sem conferencia e recusada NO SERVIDOR quando o pedido exige conferencia", async () => {
    const { ctx } = contexto();
    const p = await consultar(ctx, cnpjSintetico(4), SOLICITANTE);
    await expect(emitirSemConferencia(ctx, p.id, p.versao, SOLICITANTE)).rejects.toMatchObject({ code: "CONFERENCIA_OBRIGATORIA", statusCode: 409 });
  });

  it("checklist incompleto, versao velha e pedido nao emissivel sao recusados; chave repetida devolve o mesmo desfecho", async () => {
    const { ctx, receita } = contexto();
    const p = await consultar(ctx, cnpjSintetico(5), SOLICITANTE);
    await expect(conferir(ctx, p.id, { versao: p.versao, decisao: "CONFERIDO", checklist: ["RFB_CONFERIDA"], justificativa: "faltou item", chave: "x1" }, CONFERENTE)).rejects.toMatchObject({ code: "CHECKLIST_INCOMPLETO" });
    await expect(conferir(ctx, p.id, { versao: 99, decisao: "CONFERIDO", checklist: tudo(p), justificativa: "versao errada", chave: "x2" }, CONFERENTE)).rejects.toMatchObject({ code: "PEDIDO_CONCORRENTE" });
    const ok = await conferir(ctx, p.id, { versao: p.versao, decisao: "CONFERIDO", checklist: tudo(p), justificativa: "agora completo", chave: "x3" }, CONFERENTE);
    const de_novo = await conferir(ctx, p.id, { versao: p.versao, decisao: "CONFERIDO", checklist: tudo(p), justificativa: "agora completo", chave: "x3" }, CONFERENTE);
    expect(de_novo).toMatchObject({ repetida: true });
    expect(de_novo.minuta?.numero).toBe(ok.minuta?.numero);
    receita.ausentes.add(cnpjSintetico(6));
    const nf = await consultar(ctx, cnpjSintetico(6), SOLICITANTE);
    expect(nf).toMatchObject({ desfecho: "RFB_NAO_ENCONTRADO", estado: "ENCERRADO_SEM_EMISSAO" });
    await expect(conferir(ctx, nf.id, { versao: nf.versao, decisao: "CONFERIDO", checklist: [], justificativa: "nao deveria", chave: "x4" }, CONFERENTE)).rejects.toMatchObject({ code: "ESTADO_INVALIDO" });
  });

  it("avaliacao mudou depois de aberta (ex.: candidato novo no recorte): conferencia recusada e pedido reavaliado", async () => {
    const { ctx, leitor, repo } = contexto();
    const c = cnpjSintetico(88);
    const p = await consultar(ctx, c, SOLICITANTE);
    leitor.pessoas.push({ codPessoa: 600, tipo: "PF_SEM_CPF", nome: `EMPRESA SINTETICA ${c.slice(2, 8)}` });
    await expect(conferir(ctx, p.id, { versao: p.versao, decisao: "CONFERIDO", checklist: tudo(p), justificativa: "conferindo avaliacao velha", chave: "mv1" }, CONFERENTE))
      .rejects.toMatchObject({ code: "AVALIACAO_MUDOU", statusCode: 409 });
    expect((await repo.obterPedido(p.id))).toMatchObject({ desfecho: "ABSTER_SANEAMENTO", estado: "EM_SANEAMENTO" });
    expect(repo.s.minutas).toHaveLength(0);
  });

  it("recusa na conferencia nao gera minuta e entra nas metricas de divergencia", async () => {
    const { ctx, repo } = contexto();
    const p = await consultar(ctx, cnpjSintetico(7), SOLICITANTE);
    const r = await conferir(ctx, p.id, { versao: p.versao, decisao: "RECUSADO", checklist: [], justificativa: "Achei cadastro no eTCM de producao.", chave: "r1" }, CONFERENTE);
    expect(r).toMatchObject({ minuta: null, pedido: { estado: "RECUSADO_NA_CONFERENCIA" } });
    expect((await repo.metricas()).conferencias).toEqual({ RECUSADO: 1 });
  });

  it("com CERTIDAO_VALIDADE_OFICIAL=true a numeracao e a verificacao mudam (so com ato registrado, checado na inicializacao)", async () => {
    const { ctx } = contexto({ validadeOficial: true });
    ctx.piloto = false;
    const p = await consultar(ctx, cnpjSintetico(8), SOLICITANTE);
    const r = await conferir(ctx, p.id, { versao: p.versao, decisao: "CONFERIDO", checklist: tudo(p), justificativa: "conferido ok", chave: "v1" }, CONFERENTE);
    expect(r.minuta).toMatchObject({ natureza: "CERTIDAO", numero: "CERT-PJ-000001/2026" });
    expect(r.minuta!.texto).not.toContain("MINUTA");
  });
});

describe("modo lote", () => {
  it("le lista colada/CSV com mascara, deduplica e separa invalidos", () => {
    const a = cnpjSintetico(10);
    const masc = `${a.slice(0, 2)}.${a.slice(2, 5)}.${a.slice(5, 8)}/${a.slice(8, 12)}-${a.slice(12)}`;
    const r = lerListaCnpjs(`cnpj\n${masc}\n${a}; ZQ12345600019X\n${cnpjSintetico(11)}`);
    expect(r).toMatchObject({ validos: [a, cnpjSintetico(11)], duplicados: 1 });
    expect(r.invalidos).toHaveLength(1);
    expect(r.invalidos[0]).not.toContain("345678");
  });

  it("500 itens sinteticos: processa com concorrencia limitada, separa desfechos, relatorio mascarado e ZIP das minutas", async () => {
    const { ctx, leitor, receita, repo } = contexto();
    const lista = Array.from({ length: 500 }, (_, i) => cnpjSintetico(1000 + i));
    leitor.pessoas.push({ codPessoa: 1, cnpj: lista[0], razaoSocial: "X" });
    leitor.vinculos.push({ codPessoa: 1, processo: "SINT/1/2020" });
    receita.ausentes.add(lista[1]);
    const { lote } = await criarLote(ctx, lista.join("\n"), SOLICITANTE, "lote-500");
    expect(lote.total).toBe(500);
    await processarLote(ctx, lote.id);
    const fim = await repo.obterLote(lote.id);
    expect(fim).toMatchObject({ estado: "CONCLUIDO", processados: 500 });
    const { pedidos, total } = await repo.listarPedidos({ loteId: lote.id, limite: 500, offset: 0 });
    expect(total).toBe(500);
    expect(pedidos.filter((p) => p.desfecho === "NAO_EMITIR")).toHaveLength(1);
    expect(pedidos.filter((p) => p.desfecho === "RFB_NAO_ENCONTRADO")).toHaveLength(1);
    expect(pedidos.filter((p) => p.desfecho === "ELEGIVEL_COM_CONFERENCIA")).toHaveLength(498);
    expect(receita.chamadas).toBe(500);

    const elegiveis = pedidos.filter((p) => p.estado === "AGUARDANDO_CONFERENCIA").slice(0, 3);
    const checklist = tudo((await repo.obterPedido(elegiveis[0].id))!);
    await expect(conferirLote(ctx, lote.id, { pedidoIds: elegiveis.map((p) => p.id), checklist, justificativa: "Conferencia em massa", confirmacao: "EMITIR 2", chave: "m" }, CONFERENTE))
      .rejects.toMatchObject({ code: "CONFIRMACAO_INVALIDA" });
    const em = await conferirLote(ctx, lote.id, { pedidoIds: elegiveis.map((p) => p.id), checklist, justificativa: "Conferencia em massa", confirmacao: "EMITIR 3", chave: "m" }, CONFERENTE);
    expect(em.emitidos).toBe(3);
    const zip = await zipDoLote(ctx, lote.id);
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    const csv = await relatorioLoteCsv(ctx, lote.id);
    expect(csv).toContain("desfecho;ELEGIVEL_COM_CONFERENCIA;498");
    for (const c of lista) expect(csv).not.toContain(c);
  }, 60_000);

  it("idempotente por chave e por (lote, CNPJ); retoma apos queda sem duplicar pedidos", async () => {
    const { ctx, repo } = contexto();
    const lista = Array.from({ length: 30 }, (_, i) => cnpjSintetico(3000 + i));
    const { lote } = await criarLote(ctx, lista.join(","), SOLICITANTE, "lote-q");
    expect((await criarLote(ctx, lista.join(","), SOLICITANTE, "lote-q")).repetido).toBe(true);
    // Simula queda: 8 itens reservados (PROCESSANDO) e 3 ja gravados com pedido.
    const reservados = await repo.reivindicarItens(lote.id, 8);
    for (const it of reservados.slice(0, 3)) {
      await consultar(ctx, it.cnpj, SOLICITANTE, { origem: "LOTE", loteId: lote.id, aoGravar: (r, id) => r.concluirItem(lote.id, it.seq, id) });
    }
    const r = await retomarLotes(ctx);
    expect(r).toMatchObject({ devolvidos: 5, lotes: 1 });
    const { total } = await repo.listarPedidos({ loteId: lote.id, limite: 100, offset: 0 });
    expect(total).toBe(30);
    expect((await repo.obterLote(lote.id))?.estado).toBe("CONCLUIDO");
  });

  it("recusa lote acima do limite e lote sem CNPJ valido", async () => {
    const { ctx } = contexto({ loteMaximo: 3 });
    await expect(criarLote(ctx, [1, 2, 3, 4].map((i) => cnpjSintetico(i)).join(" "), SOLICITANTE, "g")).rejects.toMatchObject({ code: "LOTE_GRANDE" });
    await expect(criarLote(ctx, "abc 123", SOLICITANTE, "v")).rejects.toMatchObject({ code: "LOTE_VAZIO" });
  });
});

describe("ponte com o saneamento", () => {
  it("ABSTER_SANEAMENTO abre caso por raiz; 'nao e a mesma' resolve e realimenta o pedido; DESFAZER reabre", async () => {
    const { ctx, leitor, repo } = contexto();
    const c = cnpjSintetico(77);
    leitor.pessoas.push({ codPessoa: 501, tipo: "PF_SEM_CPF", nome: `EMPRESA SINTETICA ${c.slice(2, 8)}` });
    const p = await consultar(ctx, c, SOLICITANTE);
    expect(p).toMatchObject({ desfecho: "ABSTER_SANEAMENTO", estado: "EM_SANEAMENTO" });
    const { casos } = await repo.listarCasos({ limite: 10, offset: 0 });
    expect(casos).toHaveLength(1);
    const caso = casos[0];
    // Segundo pedido da mesma raiz (filial) reaproveita o caso.
    await consultar(ctx, cnpjSintetico(77, { filial: 2 }), SOLICITANTE);
    expect((await repo.listarCasos({ limite: 10, offset: 0 })).total).toBe(1);

    const atual = (await repo.obterCaso(caso.id))!;
    const r = await decidirCaso(ctx, caso.id, { codPessoa: 501, acao: "NAO_E_A_MESMA", justificativa: "Outra entidade, endereco distinto.", versao: atual.versao, chave: "d1" }, CONFERENTE);
    expect(r.caso.estado).toBe("RESOLVIDO");
    expect(r.reavaliados.map((x) => x.depois)).toEqual(["ELEGIVEL_COM_CONFERENCIA", "ELEGIVEL_COM_CONFERENCIA"]);
    expect((await repo.obterPedido(p.id))?.estado).toBe("AGUARDANDO_CONFERENCIA");
    expect((await repo.metricas()).casosDeCertidaoQueMudaramDesfecho).toBe(2);
    await expect(decidirCaso(ctx, caso.id, { codPessoa: 501, acao: "NAO_E_A_MESMA", justificativa: "repetindo a decisao", versao: r.caso.versao, chave: "d2" }, CONFERENTE)).rejects.toMatchObject({ code: "DECISAO_SEM_EFEITO" });
    const liberado = (await repo.obterPedido(p.id))!;
    const desf = await decidirCaso(ctx, caso.id, { codPessoa: 501, acao: "DESFAZER", justificativa: "Decisao precipitada, reabrir.", versao: r.caso.versao, chave: "d3" }, CONFERENTE);
    expect(desf.caso.estado).toBe("ABERTO");
    // O pedido que a decisao tinha liberado volta ao saneamento: nao pode virar minuta com avaliacao velha.
    expect((await repo.obterPedido(p.id))?.estado).toBe("EM_SANEAMENTO");
    await expect(conferir(ctx, p.id, { versao: liberado.versao, decisao: "CONFERIDO", checklist: tudo(liberado), justificativa: "conferindo versao antiga", chave: "d5" }, SOLICITANTE + 50))
      .rejects.toMatchObject({ code: "ESTADO_INVALIDO" });
    await expect(decidirCaso(ctx, caso.id, { codPessoa: 999, acao: "VINCULAR", justificativa: "cadastro inexistente", versao: desf.caso.versao, chave: "d4" }, CONFERENTE)).rejects.toMatchObject({ code: "CANDIDATO_INVALIDO" });
  });
});
