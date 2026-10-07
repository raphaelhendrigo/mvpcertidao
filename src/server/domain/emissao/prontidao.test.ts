/**
 * Prontidão da emissão (prompt 5): frescor, verificação estruturada do trecho
 * descoberto, NAO_EMITIR_POR_CONFERENCIA_PRODUCAO, anexo com hash, reavaliação
 * na troca do recorte e indicadores sem PII. Dados sintéticos.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { cnpjSintetico } from "../cnpjSintetico";
import { ArmazemAnexosMemoria, detectarTipoAnexo } from "./anexos";
import { avaliarFrescor, compararReplicaComRecorte } from "./frescor";
import { LeitorEvidenciasMemoria } from "./leitorMemoria";
import { montarMinuta } from "./minuta";
import type { ConsultaFonteReceita, ProvedorReceitaCnpj, RegistroReceita } from "./receita";
import { RepositorioEmissaoMemoria } from "./repositorioMemoria";
import { executarRotinaFrescor } from "./rotinaFrescor";
import { conferir, consultar, enviarAnexo, estadoAposReavaliacao, lerAnexo, reavaliarAposTrocaDeRecorte, type ConfigServico, type ContextoEmissao } from "./servico";
import { validarVerificacaoTrecho, type VerificacaoTrecho } from "./verificacaoTrecho";

class Receita implements ProvedorReceitaCnpj {
  readonly natureza = "OFICIAL_ARQUIVO" as const;
  readonly fonte = "base-sintetica";
  readonly versao = "t";
  fantasia: string | null = null;
  async consultar(cnpj: string): Promise<ConsultaFonteReceita> {
    const registro: RegistroReceita = { cnpj, razaoSocial: `EMPRESA SINTETICA ${cnpj.slice(2, 8)} LTDA`, nomeFantasia: this.fantasia, situacao: "ATIVA", situacaoDescricao: "ATIVA",
      dataSituacao: "2020-01-01", motivoSituacao: null, dataInicioAtividade: "2019-01-01", naturezaJuridica: "2062", matrizFilial: "MATRIZ", municipio: "SAO PAULO", uf: "SP" };
    return { fonte: this.fonte, natureza: this.natureza, versao: this.versao, dataReferencia: "2026-09", consultadoEm: new Date().toISOString(), status: "ENCONTRADO", registro, mesmaRaiz: [] };
  }
}

const CONFIG: ConfigServico = {
  politica: "EMITIR_COM_RFB_E_BUSCA_AMPLIADA", conferenciaCadastroEncontrado: true, semCadastroAutomatica: false, toleranciaDias: 1,
  ampliadaTambemComCadastro: true, checagemEspelho: "SO_AUSENTES", segregacao: "SE_HOUVER_DOIS", validadeOficial: false, loteMaximo: 500, loteConcorrencia: 2
};
const SOLICITANTE = 201;
const CONFERENTE = 202;
const CORTE = "2026-06-23";

function cenario() {
  const repo = new RepositorioEmissaoMemoria();
  const leitor = new LeitorEvidenciasMemoria();
  leitor.fonte = { disponivel: true, id: "RECORTE-A", dataCorte: CORTE, coletadoEm: "2026-10-07T13:22:00.000Z" };
  const anexos = new ArmazemAnexosMemoria();
  const receita = new Receita();
  const ctx: ContextoEmissao = {
    repo, leitor, fontes: { local: receita, espelho: null }, config: CONFIG, segredo: "segredo-sintetico-de-teste-com-32-caracteres",
    urlBase: "http://127.0.0.1:8099", piloto: true, pseudonimizar: (c) => `h:${c.length}`, anexos
  };
  return { ctx, repo, leitor, anexos, receita };
}

const hojeSp = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const ids = (p: { avaliacao: { decisao: { checklist: Array<{ id: string }> } } }) => p.avaliacao.decisao.checklist.map((i) => i.id);
const verificacao = (o: Partial<VerificacaoTrecho> = {}): VerificacaoTrecho => ({
  verificadoEm: new Date().toISOString(), criterios: ["RAIZ_CNPJ", "RAZAO_SOCIAL"], periodoDe: "2026-06-24", periodoAte: hojeSp(),
  resultado: "NENHUM_PROCESSO", quantidade: null, ...o
});
const erroDe = async (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; message?: string }) => e);

describe("faixa de frescor (tres niveis) e comparacao com a replica", () => {
  const agora = new Date("2026-10-07T15:00:00.000Z");
  it("verde ate 7 dias, amarela acima de 7, vermelha acima de 30; sem recorte = indisponivel", () => {
    expect(avaliarFrescor("2026-10-01", agora)).toMatchObject({ nivel: "VERDE", dias: 5, texto: "Dados do eTCM até 01/10/2026 (5 dias)" });
    expect(avaliarFrescor("2026-09-29", agora)).toMatchObject({ nivel: "VERDE", dias: 7 });
    expect(avaliarFrescor("2026-09-28", agora)).toMatchObject({ nivel: "AMARELO", dias: 8 });
    expect(avaliarFrescor("2026-09-06", agora)).toMatchObject({ nivel: "AMARELO", dias: 30 });
    expect(avaliarFrescor("2026-09-05", agora)).toMatchObject({ nivel: "VERMELHO", dias: 31 });
    expect(avaliarFrescor(CORTE, agora)).toMatchObject({ nivel: "VERMELHO", dias: 105, texto: "Dados do eTCM até 23/06/2026 (105 dias)" });
    expect(avaliarFrescor(null, agora).nivel).toBe("INDISPONIVEL");
  });

  it("replica alem do recorte recomenda recoletar; igual nao; anterior manda investigar", () => {
    expect(compararReplicaComRecorte({ dataCorteReplica: "2026-10-06" }, { dataCorte: CORTE }, agora)).toMatchObject({ recomendacao: "RECOLETAR", ganhoDias: 105 });
    expect(compararReplicaComRecorte({ dataCorteReplica: CORTE }, { dataCorte: CORTE }, agora).recomendacao).toBe("SEM_NOVIDADE");
    expect(compararReplicaComRecorte({ dataCorteReplica: "2026-06-01" }, { dataCorte: CORTE }, agora).recomendacao).toBe("REPLICA_ANTERIOR_AO_RECORTE");
    expect(compararReplicaComRecorte({ dataCorteReplica: CORTE }, null, agora).recomendacao).toBe("SEM_RECORTE");
  });
});

describe("formulario da verificacao do trecho descoberto", () => {
  const ctxV = { dataCorte: CORTE, pedidoCriadoEm: "2026-10-07T14:00:00.000Z", temNomeFantasia: true, anexosDoPedido: ["a1"], agora: new Date("2026-10-07T15:00:00.000Z") };
  const base: VerificacaoTrecho = { verificadoEm: "2026-10-07T14:30:00.000Z", criterios: ["RAIZ_CNPJ", "RAZAO_SOCIAL", "NOME_FANTASIA"], periodoDe: "2026-06-24", periodoAte: "2026-10-07", resultado: "NENHUM_PROCESSO", quantidade: null };

  it("completo e coerente: sem problemas", () => {
    expect(validarVerificacaoTrecho(base, ctxV)).toEqual([]);
  });

  it("cobertura, criterios e quantidade sao exigidos", () => {
    expect(validarVerificacaoTrecho(null, ctxV)).toEqual(["FORMULARIO_AUSENTE"]);
    expect(validarVerificacaoTrecho({ ...base, periodoDe: "2026-07-10" }, ctxV)).toContain("PERIODO_NAO_COBRE_O_CORTE");
    expect(validarVerificacaoTrecho({ ...base, periodoAte: "2026-10-01" }, ctxV)).toContain("PERIODO_NAO_ALCANCA_O_PEDIDO");
    expect(validarVerificacaoTrecho({ ...base, criterios: ["RAIZ_CNPJ", "RAZAO_SOCIAL"] }, ctxV)).toContain("CRITERIO_NOME_FANTASIA_OBRIGATORIO");
    expect(validarVerificacaoTrecho({ ...base, criterios: ["NOME_FANTASIA"] }, ctxV)).toEqual(expect.arrayContaining(["CRITERIO_RAIZ_OBRIGATORIO", "CRITERIO_RAZAO_SOCIAL_OBRIGATORIO"]));
    expect(validarVerificacaoTrecho({ ...base, resultado: "PROCESSOS_ENCONTRADOS", quantidade: null }, ctxV)).toContain("QUANTIDADE_OBRIGATORIA");
    expect(validarVerificacaoTrecho({ ...base, resultado: "PROCESSOS_ENCONTRADOS", quantidade: 2, criterios: ["NOME_FANTASIA"] }, ctxV)).toEqual([]);
    expect(validarVerificacaoTrecho({ ...base, verificadoEm: "2026-10-08T15:00:00.000Z", periodoAte: "2026-10-07" }, ctxV)).toContain("DATA_HORA_NO_FUTURO");
    expect(validarVerificacaoTrecho({ ...base, anexoId: "outro" }, ctxV)).toContain("ANEXO_DE_OUTRO_PEDIDO");
  });
});

describe("conferencia com trecho descoberto", () => {
  it("sem o formulario, a conferencia e recusada no servidor; com ele, a minuta registra quem verificou e quando", async () => {
    const { ctx } = cenario();
    const p = await consultar(ctx, cnpjSintetico(701), SOLICITANTE);
    expect(p.avaliacao.decisao.trechoDescoberto?.dataCorte).toBe(CORTE);
    const semForm = await erroDe(conferir(ctx, p.id, { versao: p.versao, decisao: "CONFERIDO", checklist: ids(p), justificativa: "Conferido sem formulario.", chave: "pr-1" }, CONFERENTE));
    expect(semForm?.code).toBe("VERIFICACAO_TRECHO_INCOMPLETA");
    const contraditorio = await erroDe(conferir(ctx, p.id, { versao: p.versao, decisao: "CONFERIDO", checklist: ids(p), justificativa: "Conferido com contradicao.", chave: "pr-2",
      verificacao: verificacao({ resultado: "PROCESSOS_ENCONTRADOS", quantidade: 1 }) }, CONFERENTE));
    expect(contraditorio?.code).toBe("VERIFICACAO_CONTRADIZ_DECISAO");
    const r = await conferir(ctx, p.id, { versao: p.versao, decisao: "CONFERIDO", checklist: ids(p), justificativa: "Conferido no eTCM de producao.", chave: "pr-3",
      verificacao: verificacao(), conferenteNome: "conferente.sintetico" }, CONFERENTE);
    expect(r.pedido.estado).toBe("EMITIDO");
    expect(r.minuta?.texto).toMatch(/verificação do período não coberto.*foi feita no sistema eTCM de produção.*por conferente\.sintetico/);
    expect(r.minuta?.texto).not.toMatch(/\d{6}\/\d{4}/);
  });

  it("processo achado na producao: NAO_EMITIR_POR_CONFERENCIA_PRODUCAO, sem minuta e sem numero de processo no registro", async () => {
    const { ctx, repo } = cenario();
    const p = await consultar(ctx, cnpjSintetico(702), SOLICITANTE);
    const r = await conferir(ctx, p.id, { versao: p.versao, decisao: "PROCESSO_NA_PRODUCAO", checklist: [], justificativa: "Processo autuado depois do corte.", chave: "pr-4",
      verificacao: verificacao({ resultado: "PROCESSOS_ENCONTRADOS", quantidade: 2, criterios: ["RAZAO_SOCIAL"] }) }, CONFERENTE);
    expect(r.pedido.estado).toBe("NAO_EMITIR_POR_CONFERENCIA_PRODUCAO");
    expect(r.minuta).toBeNull();
    expect(await repo.minutaDoPedido(p.id)).toBeNull();
    const ev = repo.s.eventos.find((e) => e.acao === "NAO_EMITIR_POR_CONFERENCIA_PRODUCAO");
    expect(ev?.detalhe).toMatchObject({ verificacao: { resultado: "PROCESSOS_ENCONTRADOS", quantidade: 2 } });
    expect(repo.s.conferencias.at(-1)?.verificacao).toMatchObject({ quantidade: 2, conferente: CONFERENTE });
    const semQtd = await erroDe(conferir(ctx, (await consultar(ctx, cnpjSintetico(703), SOLICITANTE)).id, { versao: 1, decisao: "PROCESSO_NA_PRODUCAO", checklist: [],
      justificativa: "Sem quantidade informada.", chave: "pr-5", verificacao: verificacao({ resultado: "PROCESSOS_ENCONTRADOS", quantidade: null }) }, CONFERENTE));
    expect(semQtd?.code).toBe("VERIFICACAO_TRECHO_INCOMPLETA");
  });

  it("recusa guarda o motivo categorizado (padrao OUTRO)", async () => {
    const { ctx, repo } = cenario();
    const p = await consultar(ctx, cnpjSintetico(704), SOLICITANTE);
    await conferir(ctx, p.id, { versao: p.versao, decisao: "RECUSADO", checklist: [], justificativa: "Razao social nao confere.", chave: "pr-6", motivoRecusa: "DADOS_RECEITA_DIVERGENTES" }, CONFERENTE);
    expect(repo.s.conferencias.at(-1)).toMatchObject({ decisao: "RECUSADO", motivoRecusa: "DADOS_RECEITA_DIVERGENTES", verificacao: null });
  });
});

describe("anexo da verificacao", () => {
  const pdf = Buffer.from("%PDF-1.4 comprovante sintetico");

  it("grava fora do banco com SHA-256, confere o tipo pelo conteudo e a integridade na leitura", async () => {
    const { ctx, repo, anexos } = cenario();
    const p = await consultar(ctx, cnpjSintetico(705), SOLICITANTE);
    expect(detectarTipoAnexo(pdf)).toBe("application/pdf");
    expect((await erroDe(enviarAnexo(ctx, p.id, pdf, "image/png", CONFERENTE)))?.code).toBe("ANEXO_TIPO");
    const a = await enviarAnexo(ctx, p.id, pdf, "application/pdf", CONFERENTE);
    expect(a.sha256).toBe(createHash("sha256").update(pdf).digest("hex"));
    expect(repo.s.anexos).toHaveLength(1);
    expect((await lerAnexo(ctx, a.id)).conteudo.equals(pdf)).toBe(true);
    anexos.arquivos.set(`${a.id}.pdf`, Buffer.from("%PDF-adulterado"));
    expect((await erroDe(lerAnexo(ctx, a.id)))?.code).toBe("ANEXO_INTEGRIDADE");
    // O anexo entra no formulário só se for deste pedido.
    const outro = await consultar(ctx, cnpjSintetico(706), SOLICITANTE);
    const e = await erroDe(conferir(ctx, outro.id, { versao: outro.versao, decisao: "CONFERIDO", checklist: ids(outro), justificativa: "Anexo de outro pedido.", chave: "pr-7",
      verificacao: verificacao({ anexoId: a.id }) }, CONFERENTE));
    expect(e?.message).toMatch(/ANEXO_DE_OUTRO_PEDIDO/);
  });

  it("anexo desligado na instalacao responde 503", async () => {
    const { ctx } = cenario();
    const p = await consultar(ctx, cnpjSintetico(707), SOLICITANTE);
    expect((await erroDe(enviarAnexo({ ...ctx, anexos: null }, p.id, pdf, "application/pdf", CONFERENTE)))?.code).toBe("ANEXOS_DESABILITADOS");
  });
});

describe("troca do recorte reavalia os pedidos nao emitidos", () => {
  it("marca quem mudou de desfecho, preserva decisoes humanas e e idempotente", async () => {
    const { ctx, repo, leitor } = cenario();
    const aguardando = await consultar(ctx, cnpjSintetico(710), SOLICITANTE);
    const producao = await consultar(ctx, cnpjSintetico(711), SOLICITANTE);
    await conferir(ctx, producao.id, { versao: 1, decisao: "PROCESSO_NA_PRODUCAO", checklist: [], justificativa: "Processo achado na producao.", chave: "pr-8",
      verificacao: verificacao({ resultado: "PROCESSOS_ENCONTRADOS", quantidade: 1 }) }, CONFERENTE);
    const producaoSemConfirmacao = await consultar(ctx, cnpjSintetico(712), SOLICITANTE);
    await conferir(ctx, producaoSemConfirmacao.id, { versao: 1, decisao: "PROCESSO_NA_PRODUCAO", checklist: [], justificativa: "Processo achado na producao.", chave: "pr-9",
      verificacao: verificacao({ resultado: "PROCESSOS_ENCONTRADOS", quantidade: 1 }) }, CONFERENTE);
    const recusado = await consultar(ctx, cnpjSintetico(713), SOLICITANTE);
    await conferir(ctx, recusado.id, { versao: 1, decisao: "RECUSADO", checklist: [], justificativa: "Recusado por divergencia.", chave: "pr-10" }, CONFERENTE);

    // Recorte novo: os processos autuados depois do corte aparecem para 710 e 711.
    leitor.fonte = { disponivel: true, id: "RECORTE-B", dataCorte: "2026-10-06", coletadoEm: "2026-10-07T18:00:00.000Z" };
    leitor.pessoas.push({ codPessoa: 1, cnpj: cnpjSintetico(710), razaoSocial: "X" }, { codPessoa: 2, cnpj: cnpjSintetico(711), razaoSocial: "Y" });
    leitor.vinculos.push({ codPessoa: 1, processo: "P-1" }, { codPessoa: 2, processo: "P-2" });

    const r = await reavaliarAposTrocaDeRecorte(ctx);
    expect([r.fonteId, r.reavaliados, r.falhas]).toEqual(["RECORTE-B", 4, 0]);
    expect((await repo.obterPedido(aguardando.id))).toMatchObject({ desfecho: "NAO_EMITIR", estado: "ENCERRADO_SEM_EMISSAO" });
    expect((await repo.obterPedido(producao.id))?.estado).toBe("ENCERRADO_SEM_EMISSAO");
    expect((await repo.obterPedido(producaoSemConfirmacao.id))?.estado).toBe("NAO_EMITIR_POR_CONFERENCIA_PRODUCAO");
    expect((await repo.obterPedido(recusado.id))?.estado).toBe("RECUSADO_NA_CONFERENCIA");
    expect(r.mudaram.map((m) => m.pedidoId).sort()).toEqual([aguardando.id, producao.id].sort());
    const ev = repo.s.eventos.filter((e) => e.acao === "REAVALIACAO" && (e.detalhe as { motivo: string }).motivo === "RECORTE");
    expect(ev).toHaveLength(4);
    expect(ev.find((e) => e.pedidoId === producao.id)?.detalhe).toMatchObject({ producaoConfirmadaPeloRecorte: true, fonteAnterior: "RECORTE-A", fonteNova: "RECORTE-B" });
    expect((await reavaliarAposTrocaDeRecorte(ctx)).reavaliados).toBe(0);
  });

  it("regra de estado: so o recorte que mostra o processo encerra o caso de producao", () => {
    const nao = { desfecho: "NAO_EMITIR" } as Parameters<typeof estadoAposReavaliacao>[1];
    const elegivel = { desfecho: "ELEGIVEL_COM_CONFERENCIA", exigeConferencia: true } as Parameters<typeof estadoAposReavaliacao>[1];
    expect(estadoAposReavaliacao("NAO_EMITIR_POR_CONFERENCIA_PRODUCAO", nao, "RECORTE")).toBe("ENCERRADO_SEM_EMISSAO");
    expect(estadoAposReavaliacao("NAO_EMITIR_POR_CONFERENCIA_PRODUCAO", elegivel, "MANUAL")).toBe("NAO_EMITIR_POR_CONFERENCIA_PRODUCAO");
    expect(estadoAposReavaliacao("RECUSADO_NA_CONFERENCIA", elegivel, "RECORTE")).toBe("RECUSADO_NA_CONFERENCIA");
    expect(estadoAposReavaliacao("RECUSADO_NA_CONFERENCIA", elegivel, "MANUAL")).toBe("AGUARDANDO_CONFERENCIA");
  });
});

describe("indicadores e rotina de frescor", () => {
  it("indicadores so com contagens: nenhum CNPJ, razao social ou numero de processo", async () => {
    const { ctx, repo } = cenario();
    const a = await consultar(ctx, cnpjSintetico(720), SOLICITANTE);
    await conferir(ctx, a.id, { versao: 1, decisao: "CONFERIDO", checklist: ids(a), justificativa: "Conferido no eTCM de producao.", chave: "pr-11", verificacao: verificacao() }, CONFERENTE);
    const b = await consultar(ctx, cnpjSintetico(721), SOLICITANTE);
    await conferir(ctx, b.id, { versao: 1, decisao: "RECUSADO", checklist: [], justificativa: "Recusado por divergencia.", chave: "pr-12", motivoRecusa: "CADASTRO_NAO_CONFERE" }, CONFERENTE);
    await consultar(ctx, cnpjSintetico(722), SOLICITANTE);
    const ind = await repo.indicadores(new Date());
    expect(ind.pedidos.total).toBe(3);
    expect(ind.conferencias).toMatchObject({ conferidas: 1, recusadas: 1, comVerificacaoTrecho: 1, taxaRecusa: 0.5, recusasPorMotivo: { CADASTRO_NAO_CONFERE: 1 } });
    expect(ind.fila.aguardandoConferencia).toBe(1);
    expect(ind.tempoAteMinutaSegundos.n).toBe(1);
    const texto = JSON.stringify(ind);
    for (const n of [720, 721, 722]) expect(texto).not.toContain(cnpjSintetico(n));
    expect(texto).not.toMatch(/SINTETICA|\d{14}/);
  });

  it("rotina registra idade do recorte e da replica e grava o estado para o status.mjs", async () => {
    const { ctx, repo } = cenario();
    await repo.registrarMedicaoFrescor({ medidoEm: "2026-10-07T19:00:00.000Z", dataCorteReplica: CORTE, fonteAtivaId: "RECORTE-A", dataCorteRecorte: CORTE, recomendacao: "SEM_NOVIDADE", resumo: {} });
    const logs: string[] = [];
    const e = await executarRotinaFrescor(ctx, "", (m) => logs.push(m), new Date("2026-10-07T20:00:00.000Z"));
    expect(e.recorte).toMatchObject({ id: "RECORTE-A", nivel: "VERMELHO", dias: 105 });
    expect(e.replica).toMatchObject({ recomendacao: "SEM_NOVIDADE", nivel: "VERMELHO" });
    expect(montarMinuta).toBeTypeOf("function");
  });
});
