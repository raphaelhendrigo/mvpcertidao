/**
 * ENSAIO do fluxo completo da emissão com dados SINTÉTICOS, no banco do piloto,
 * dentro de UMA transação sempre desfeita. Exercita o SQL real (migration 0013,
 * leitor, repositório) sem deixar resíduo: as contagens de todas as tabelas
 * `emissao.*` são conferidas antes e depois, e a numeração usa contador local
 * (a SEQUENCE não é transacional e seria consumida).
 *
 * Atores sintéticos 900001 (solicita) e 900002 (confere): números fora da faixa
 * de principais reais; o pedido grava só o número, sem FK para usuário.
 */
import type { PersistenceProvider } from "../../src/server/db/appDb/persistenceProvider";
import { ArmazemAnexosMemoria } from "../../src/server/domain/emissao/anexos";
import { cnpjSintetico } from "../../src/server/domain/cnpjSintetico";
import { LeitorEvidenciasSql } from "../../src/server/domain/emissao/leitorSql";
import type { FonteEtcmEstado } from "../../src/server/domain/emissao/pipeline";
import type { ConsultaFonteReceita, ProvedorReceitaCnpj } from "../../src/server/domain/emissao/receita";
import { RepositorioEmissaoSql } from "../../src/server/domain/emissao/repositorio";
import {
  conferir,
  conferirLote,
  consultar,
  criarLote,
  decidirCaso,
  emitirSemConferencia,
  enviarAnexo,
  lerAnexo,
  pdfDaMinuta,
  processarLote,
  reavaliarAposTrocaDeRecorte,
  verificar,
  zipDoLote,
  type ContextoEmissao
} from "../../src/server/domain/emissao/servico";

const SOLICITANTE = 900001;
const CONFERENTE = 900002;
const FONTE = "ENSAIO-EMISSAO-SINTETICO";
const TABELAS = ["fonte_etcm", "fonte_pessoa", "fonte_vinculo", "fonte_grupo_etcm", "pedido", "conferencia", "minuta", "lote", "lote_item", "caso_saneamento", "caso_decisao", "evento", "anexo", "frescor_medicao"];
const FONTE_DEFASADA = "ENSAIO-EMISSAO-DEFASADO";
const FONTE_NOVA = "ENSAIO-EMISSAO-RECORTE-NOVO";

class ReceitaSintetica implements ProvedorReceitaCnpj {
  readonly natureza = "OFICIAL_ARQUIVO" as const;
  readonly fonte = "receita-sintetica-ensaio";
  readonly versao = "ensaio";
  async consultar(cnpj: string): Promise<ConsultaFonteReceita> {
    return { fonte: this.fonte, natureza: this.natureza, versao: this.versao, dataReferencia: "2026-09", consultadoEm: new Date().toISOString(), status: "ENCONTRADO", mesmaRaiz: [],
      registro: { cnpj, razaoSocial: `ENSAIO SINTETICO ${cnpj.slice(2, 8)} LTDA`, nomeFantasia: null, situacao: "ATIVA", situacaoDescricao: "ATIVA", dataSituacao: null,
        motivoSituacao: null, dataInicioAtividade: "2020-01-01", naturezaJuridica: null, matrizFilial: "MATRIZ", municipio: null, uf: "SP" } };
  }
}

class LeitorEnsaio extends LeitorEvidenciasSql {
  fonte: FonteEtcmEstado = { disponivel: true, id: FONTE, dataCorte: new Date().toISOString().slice(0, 10), coletadoEm: new Date().toISOString() };
  async fonteAtiva(): Promise<FonteEtcmEstado> {
    return this.fonte;
  }
}

class RepositorioEnsaio extends RepositorioEmissaoSql {
  private n = 900_000;
  /** Só os pedidos criados pelo ensaio entram na reavaliação por troca de recorte. */
  readonly doEnsaio = new Set<string>();
  async pedidosParaReavaliarPorRecorte(fonteId: string, limite: number): Promise<string[]> {
    return (await super.pedidosParaReavaliarPorRecorte(fonteId, 1000)).filter((id) => this.doEnsaio.has(id)).slice(0, limite);
  }
  async proximoNumero(): Promise<number> {
    this.n += 1;
    return this.n;
  }
  transacao<T>(fn: (r: RepositorioEmissaoSql) => Promise<T>): Promise<T> {
    return fn(this);
  }
}

async function contagens(p: PersistenceProvider): Promise<Record<string, number>> {
  const r: Record<string, number> = {};
  for (const t of TABELAS) r[t] = Number((await p.get<{ n: number }>(`SELECT COUNT_BIG(*) AS n FROM emissao.${t}`))?.n ?? -1);
  return r;
}

export async function ensaiarEmissao(p: PersistenceProvider, Desfazer: new (m?: string) => Error) {
  const antes = await contagens(p);
  const provas: Record<string, unknown> = {};
  const esperar = (cond: boolean, nome: string) => {
    if (!cond) throw new Error(`ENSAIO_FALHOU ${nome}`);
    provas[nome] = true;
  };
  try {
    await p.transaction(async (tx) => {
      await tx.run(
        "INSERT INTO emissao.fonte_etcm (id, coletado_em, data_corte, arquivo_sha256, consulta_sha256, manifesto_json, estado, ativa) VALUES (?, SYSUTCDATETIME(), CAST(SYSUTCDATETIME() AS date), ?, ?, '{}', 'PRONTA', 0)",
        [FONTE, "0".repeat(64), "0".repeat(64)]
      );
      const comVinculo = cnpjSintetico(902);
      await tx.run("INSERT INTO emissao.fonte_pessoa (fonte_id, cod_pessoa, tipo, cnpj, raiz, cnpj_valido, razao_social, nome) VALUES (?, -1, 'PJ', ?, ?, 1, 'ENSAIO COM VINCULO', 'ENSAIO COM VINCULO')",
        [FONTE, comVinculo, comVinculo.slice(0, 8)]);
      await tx.run("INSERT INTO emissao.fonte_vinculo (fonte_id, cod_pessoa, cod_processo, incluido, motivo_exclusao, sigiloso, anterior_1986) VALUES (?, -1, 'ENSAIO/000001/2026', 1, NULL, 0, 0)", [FONTE]);
      const comCandidato = cnpjSintetico(903);
      await tx.run("INSERT INTO emissao.fonte_pessoa (fonte_id, cod_pessoa, tipo, cnpj, raiz, cnpj_valido, razao_social, nome) VALUES (?, -2, 'PF_SEM_CPF', NULL, NULL, 0, NULL, ?)",
        [FONTE, `ENSAIO SINTETICO ${comCandidato.slice(2, 8)}`]);

      const repo = new RepositorioEnsaio(tx);
      const ctx: ContextoEmissao = {
        repo, leitor: new LeitorEnsaio(tx), fontes: { local: new ReceitaSintetica(), espelho: null }, segredo: "segredo-do-ensaio-sintetico-com-32-caracteres",
        urlBase: "http://127.0.0.1:8099", piloto: true, pseudonimizar: (c) => `ensaio:${c.length}`,
        config: { politica: "EMITIR_COM_RFB_E_BUSCA_AMPLIADA", conferenciaCadastroEncontrado: true, semCadastroAutomatica: false, toleranciaDias: 1, ampliadaTambemComCadastro: true,
          checagemEspelho: "SO_AUSENTES", segregacao: "SE_HOUVER_DOIS", validadeOficial: false, loteMaximo: 500, loteConcorrencia: 1 }
      };

      // A) sem cadastro e sem candidato: elegível com conferência; segregação; minuta; verificação.
      const a = await consultar(ctx, cnpjSintetico(901), SOLICITANTE);
      esperar(a.desfecho === "ELEGIVEL_COM_CONFERENCIA" && a.estado === "AGUARDANDO_CONFERENCIA", "A_elegivel_aguardando_conferencia");
      const ids = a.avaliacao.decisao.checklist.map((i) => i.id);
      let segregado = false;
      try {
        await conferir(ctx, a.id, { versao: a.versao, decisao: "CONFERIDO", checklist: ids, justificativa: "Autoconferencia do ensaio.", chave: "ensaio-auto-001" }, SOLICITANTE);
      } catch (e) {
        segregado = (e as { code?: string }).code === "SEGREGACAO_FUNCOES";
      }
      esperar(segregado, "B_autoconferencia_bloqueada");
      let semConferencia = false;
      try {
        await emitirSemConferencia(ctx, a.id, a.versao, CONFERENTE);
      } catch (e) {
        semConferencia = (e as { code?: string }).code === "CONFERENCIA_OBRIGATORIA";
      }
      esperar(semConferencia, "F_emissao_sem_conferencia_recusada");
      const conf = await conferir(ctx, a.id, { versao: a.versao, decisao: "CONFERIDO", checklist: ids, justificativa: "Conferencia sintetica do ensaio.", chave: "ensaio-conf-001" }, CONFERENTE);
      esperar(conf.pedido.estado === "EMITIDO" && conf.minuta?.natureza === "MINUTA", "A_minuta_emitida_por_outra_conta");
      const token = new URL((conf.minuta!.dados as { urlVerificacao: string }).urlVerificacao).searchParams.get("token")!;
      const v = await verificar(ctx, { token });
      esperar(v.natureza === "MINUTA" && v.mensagem.startsWith("Minuta, nao certidao"), "A_verificacao_minuta_nao_certidao");
      const pc = await verificar(ctx, { codigo: (conf.minuta!.dados as { codigoVerificacao: string }).codigoVerificacao });
      esperar(pc.autentica && pc.natureza === "MINUTA", "A_verificacao_por_codigo_no_banco");
      esperar(pdfDaMinuta(conf.minuta!).toString("latin1").includes("MINUTA"), "A_pdf_com_marca_de_minuta");

      // C) vínculo como interessado: não emite.
      const c = await consultar(ctx, comVinculo, SOLICITANTE);
      esperar(c.desfecho === "NAO_EMITIR" && c.estado === "ENCERRADO_SEM_EMISSAO", "C_vinculo_nao_emite");

      // D) candidato por nome: saneamento; "não é a mesma" libera; desfazer volta.
      const d = await consultar(ctx, comCandidato, SOLICITANTE);
      esperar(d.desfecho === "ABSTER_SANEAMENTO", "D_candidato_vai_a_saneamento");
      const caso = await repo.casoAbertoPorRaiz(d.raiz);
      esperar(Boolean(caso && caso.candidatos.some((k) => k.codPessoa === -2)), "D_caso_aberto_com_candidato");
      const dec = await decidirCaso(ctx, caso!.id, { codPessoa: -2, acao: "NAO_E_A_MESMA", justificativa: "Ensaio: outra pessoa juridica.", versao: caso!.versao, chave: "ensaio-dec-001" }, CONFERENTE);
      esperar(dec.reavaliados.some((r) => r.depois === "ELEGIVEL_COM_CONFERENCIA"), "D_nao_e_a_mesma_realimenta_emissao");
      const desf = await decidirCaso(ctx, caso!.id, { codPessoa: -2, acao: "DESFAZER", justificativa: "Ensaio: desfazer a decisao.", versao: dec.caso.versao, chave: "ensaio-dec-002" }, CONFERENTE);
      esperar(desf.caso.estado === "ABERTO", "D_desfazer_reabre_caso");
      const vinc = await decidirCaso(ctx, caso!.id, { codPessoa: -2, acao: "VINCULAR", justificativa: "Ensaio: mesma pessoa juridica.", versao: desf.caso.versao, chave: "ensaio-dec-003" }, CONFERENTE);
      const reav = await repo.obterPedido(d.id);
      esperar(vinc.caso.estado === "RESOLVIDO" && (reav?.desfecho === "EMITIR" || reav?.desfecho === "ABSTER_SANEAMENTO"), "D_vincular_resolve_caso");

      // E) lote sintético: processamento, idempotência e emissão em massa.
      const lista = Array.from({ length: 20 }, (_, i) => cnpjSintetico(920 + i)).join("\n");
      const l = await criarLote(ctx, lista, SOLICITANTE, "ensaio-lote-0001");
      esperar((await criarLote(ctx, lista, SOLICITANTE, "ensaio-lote-0001")).repetido, "E_lote_idempotente_por_chave");
      await processarLote(ctx, l.lote.id);
      const fim = await repo.obterLote(l.lote.id);
      esperar(fim?.estado === "CONCLUIDO" && fim.processados === 20, "E_lote_concluido_20_itens");
      const { pedidos } = await repo.listarPedidos({ loteId: l.lote.id, limite: 50, offset: 0 });
      esperar(pedidos.length === 20 && pedidos.every((x) => x.desfecho === "ELEGIVEL_COM_CONFERENCIA"), "E_lote_desfechos");
      const alvo = pedidos.slice(0, 2).map((x) => x.id);
      const massa = await conferirLote(ctx, l.lote.id, { pedidoIds: alvo, checklist: ids, justificativa: "Conferencia em massa do ensaio.", confirmacao: "EMITIR 2", chave: "ensaio-massa-01" }, CONFERENTE);
      esperar(massa.emitidos === 2, "E_conferencia_em_massa");
      esperar((await zipDoLote(ctx, l.lote.id)).readUInt32LE(0) === 0x04034b50, "E_zip_das_minutas");

      // G) Trecho descoberto: recorte defasado (corte 23/06/2026) exige o formulário estruturado.
      await tx.run(
        "INSERT INTO emissao.fonte_etcm (id, coletado_em, data_corte, arquivo_sha256, consulta_sha256, manifesto_json, estado, ativa) VALUES (?, SYSUTCDATETIME(), '2026-06-23', ?, ?, '{}', 'PRONTA', 0)",
        [FONTE_DEFASADA, "0".repeat(64), "0".repeat(64)]
      );
      const leitorDefasado = new LeitorEnsaio(tx);
      leitorDefasado.fonte = { disponivel: true, id: FONTE_DEFASADA, dataCorte: "2026-06-23", coletadoEm: new Date().toISOString() };
      const anexos = new ArmazemAnexosMemoria();
      const ctxD: ContextoEmissao = { ...ctx, leitor: leitorDefasado, anexos };
      const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
      const formulario = (o: Record<string, unknown> = {}) => ({ verificadoEm: new Date().toISOString(), criterios: ["RAIZ_CNPJ", "RAZAO_SOCIAL"] as Array<"RAIZ_CNPJ" | "RAZAO_SOCIAL">,
        periodoDe: "2026-06-24", periodoAte: hoje, resultado: "NENHUM_PROCESSO" as const, quantidade: null, ...o });
      const g = await consultar(ctxD, cnpjSintetico(940), SOLICITANTE);
      repo.doEnsaio.add(g.id);
      esperar(g.avaliacao.decisao.trechoDescoberto?.dataCorte === "2026-06-23", "G_trecho_descoberto_detectado");
      let semForm = "";
      try {
        await conferir(ctxD, g.id, { versao: g.versao, decisao: "CONFERIDO", checklist: g.avaliacao.decisao.checklist.map((i) => i.id), justificativa: "Conferencia sem formulario.", chave: "ensaio-g-001" }, CONFERENTE);
      } catch (e) {
        semForm = (e as { code?: string }).code ?? "";
      }
      esperar(semForm === "VERIFICACAO_TRECHO_INCOMPLETA", "G_conferencia_sem_formulario_recusada");
      const pdf = Buffer.from("%PDF-1.4 comprovante do ensaio");
      const anexo = await enviarAnexo(ctxD, g.id, pdf, "application/pdf", CONFERENTE);
      const linhaAnexo = await tx.get<{ sha256: string; bytes: number }>("SELECT sha256, bytes FROM emissao.anexo WHERE id = ?", [anexo.id]);
      esperar(linhaAnexo?.sha256 === anexo.sha256 && Number(linhaAnexo?.bytes) === pdf.length && (await lerAnexo(ctxD, anexo.id)).conteudo.equals(pdf), "I_anexo_com_sha256_no_banco");
      const gConf = await conferir(ctxD, g.id, { versao: g.versao, decisao: "CONFERIDO", checklist: g.avaliacao.decisao.checklist.map((i) => i.id), justificativa: "Conferido no eTCM de producao.",
        chave: "ensaio-g-002", verificacao: formulario({ anexoId: anexo.id }), conferenteNome: "conferente.ensaio" }, CONFERENTE);
      const vj = await tx.get<{ v: string }>("SELECT verificacao_json AS v FROM emissao.conferencia WHERE chave_idempotencia = 'ensaio-g-002'");
      esperar(gConf.pedido.estado === "EMITIDO" && /foi feita no sistema eTCM de produção/.test(gConf.minuta?.texto ?? "") && JSON.parse(vj?.v ?? "{}").anexoId === anexo.id,
        "G_formulario_completo_emite_e_minuta_registra_verificacao");

      // H) Processo achado na produção: não emite; estado e decisão novos aceitos pelos CHECKs da 0014.
      const h = await consultar(ctxD, cnpjSintetico(941), SOLICITANTE);
      repo.doEnsaio.add(h.id);
      const hConf = await conferir(ctxD, h.id, { versao: h.versao, decisao: "PROCESSO_NA_PRODUCAO", checklist: [], justificativa: "Processo autuado depois do corte.", chave: "ensaio-h-001",
        verificacao: formulario({ resultado: "PROCESSOS_ENCONTRADOS", quantidade: 1 }) }, CONFERENTE);
      const hm = await tx.get<{ n: number }>("SELECT COUNT(*) AS n FROM emissao.minuta WHERE pedido_id = ?", [h.id]);
      esperar(hConf.pedido.estado === "NAO_EMITIR_POR_CONFERENCIA_PRODUCAO" && Number(hm?.n) === 0, "H_processo_na_producao_nao_emite");

      // J) Troca do recorte: vínculo aparece no recorte novo; pedidos não emitidos são reavaliados e marcados.
      const j = await consultar(ctxD, cnpjSintetico(942), SOLICITANTE);
      repo.doEnsaio.add(j.id);
      await tx.run(
        "INSERT INTO emissao.fonte_etcm (id, coletado_em, data_corte, arquivo_sha256, consulta_sha256, manifesto_json, estado, ativa) VALUES (?, SYSUTCDATETIME(), CAST(SYSUTCDATETIME() AS date), ?, ?, '{}', 'PRONTA', 0)",
        [FONTE_NOVA, "0".repeat(64), "0".repeat(64)]
      );
      for (const [cod, cnpj] of [[-11, cnpjSintetico(941)], [-12, cnpjSintetico(942)]] as Array<[number, string]>) {
        await tx.run("INSERT INTO emissao.fonte_pessoa (fonte_id, cod_pessoa, tipo, cnpj, raiz, cnpj_valido, razao_social, nome) VALUES (?, ?, 'PJ', ?, ?, 1, 'ENSAIO RECORTE NOVO', NULL)", [FONTE_NOVA, cod, cnpj, cnpj.slice(0, 8)]);
        await tx.run("INSERT INTO emissao.fonte_vinculo (fonte_id, cod_pessoa, cod_processo, incluido, motivo_exclusao, sigiloso, anterior_1986, data_autuacao) VALUES (?, ?, ?, 1, NULL, 0, 0, '2026-08-10')",
          [FONTE_NOVA, cod, `ENSAIO/${-cod}/2026`]);
      }
      leitorDefasado.fonte = { disponivel: true, id: FONTE_NOVA, dataCorte: new Date().toISOString().slice(0, 10), coletadoEm: new Date().toISOString() };
      const troca = await reavaliarAposTrocaDeRecorte(ctxD);
      const jDepois = await repo.obterPedido(j.id);
      const hDepois = await repo.obterPedido(h.id);
      const evRecorte = await tx.get<{ n: number }>("SELECT COUNT(*) AS n FROM emissao.evento WHERE acao = 'REAVALIACAO' AND JSON_VALUE(detalhe_json, '$.motivo') = 'RECORTE' AND JSON_VALUE(detalhe_json, '$.mudou') = 'true'");
      esperar(troca.reavaliados === 2 && jDepois?.desfecho === "NAO_EMITIR" && hDepois?.estado === "ENCERRADO_SEM_EMISSAO" && Number(evRecorte?.n) === 2, "J_troca_de_recorte_reavalia_e_marca");
      esperar((await reavaliarAposTrocaDeRecorte(ctxD)).reavaliados === 0, "J_troca_de_recorte_idempotente");
      const proc = await new LeitorEvidenciasSql(tx).processosDe(FONTE_NOVA, [-12]);
      esperar(proc.porPessoa[0]?.primeira === "2026-08-10" && proc.porPessoa[0]?.ultima === "2026-08-10", "M_recorte_v2_data_de_autuacao");

      // K/L) Indicadores sem PII e medição de frescor da réplica.
      const ind = await repo.indicadores(new Date());
      esperar(ind.conferencias.processoNaProducao >= 1 && ind.conferencias.comVerificacaoTrecho >= 2 && !/\d{14}/.test(JSON.stringify(ind)), "K_indicadores_so_contagens");
      await repo.registrarMedicaoFrescor({ medidoEm: new Date().toISOString(), dataCorteReplica: "2026-06-23", fonteAtivaId: FONTE, dataCorteRecorte: "2026-06-23", recomendacao: "SEM_NOVIDADE", resumo: { ensaio: true } });
      esperar((await repo.ultimaMedicaoFrescor())?.recomendacao === "SEM_NOVIDADE", "L_medicao_de_frescor_registrada");

      provas.contagensDentroDaTransacao = await contagens(tx);
      throw new Desfazer("ensaio sempre desfeito");
    });
  } catch (e) {
    if (!(e instanceof Desfazer)) throw e;
  }
  const depois = await contagens(p);
  const residuo = TABELAS.filter((t) => antes[t] !== depois[t]);
  if (residuo.length) throw new Error(`ENSAIO_DEIXOU_RESIDUO ${residuo.join(",")}`);
  return { provas: Object.keys(provas).filter((k) => provas[k] === true).length, detalhe: provas, residuo: 0, antes, depois };
}
