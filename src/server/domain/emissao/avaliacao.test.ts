import { describe, expect, it } from "vitest";
import { cnpjRaiz } from "../cnpj";
import { cnpjSintetico } from "../cnpjSintetico";
import { avaliarCnpj, decisoesVigentes, type ConfigAvaliacao } from "./avaliacao";
import { LeitorEvidenciasMemoria } from "./leitorMemoria";
import { checklistCompleto } from "./pipeline";
import type { ConsultaFonteReceita, NaturezaFonteReceita, ProvedorReceitaCnpj, RegistroReceita, SituacaoCadastralRfb } from "./receita";

/** Provedor de Receita sintético: responde por CNPJ e conta chamadas. */
class ReceitaFalsa implements ProvedorReceitaCnpj {
  chamadas: string[] = [];
  registros = new Map<string, RegistroReceita>();
  mesmaRaiz = new Map<string, Array<{ cnpj: string; nomeFantasia: string | null; situacao: SituacaoCadastralRfb; matrizFilial: "MATRIZ" | "FILIAL" | null }>>();
  status: ConsultaFonteReceita["status"] | null = null;
  constructor(readonly natureza: NaturezaFonteReceita, readonly fonte = "receita-falsa", readonly versao = "t") {}
  com(cnpj: string, r: Partial<RegistroReceita> = {}): this {
    this.registros.set(cnpj, { cnpj, razaoSocial: "EMPRESA SINTETICA ALFA LTDA", nomeFantasia: null, situacao: "ATIVA", situacaoDescricao: "ATIVA", dataSituacao: "2020-01-01",
      motivoSituacao: null, dataInicioAtividade: "2019-05-02", naturezaJuridica: "Sociedade Empresaria Limitada", matrizFilial: "MATRIZ", municipio: "SAO PAULO", uf: "SP", ...r });
    return this;
  }
  async consultar(cnpj: string): Promise<ConsultaFonteReceita> {
    this.chamadas.push(cnpj);
    const base = { fonte: this.fonte, natureza: this.natureza, versao: this.versao, consultadoEm: "2026-10-07T12:00:00.000Z", dataReferencia: this.natureza === "OFICIAL_ARQUIVO" ? "2026-09" : null };
    if (this.status) return { ...base, status: this.status, registro: null, motivo: "simulado" };
    const r = this.registros.get(cnpj);
    return r ? { ...base, status: "ENCONTRADO", registro: r, mesmaRaiz: this.mesmaRaiz.get(cnpj) ?? [] } : { ...base, status: "NAO_ENCONTRADO", registro: null };
  }
}

const AGORA = new Date("2026-10-07T15:00:00.000Z");
const CFG: ConfigAvaliacao = {
  politica: "EMITIR_COM_RFB_E_BUSCA_AMPLIADA", conferenciaCadastroEncontrado: true, semCadastroAutomatica: false,
  toleranciaDias: 1, ampliadaTambemComCadastro: true, checagemEspelho: "SO_AUSENTES"
};

function cenario() {
  const leitor = new LeitorEvidenciasMemoria();
  const local = new ReceitaFalsa("OFICIAL_ARQUIVO");
  const espelho = new ReceitaFalsa("TERCEIRO_ESPELHO");
  const avaliar = (cnpj: string, cfg: Partial<ConfigAvaliacao> = {}) => avaliarCnpj(cnpj, leitor, { local, espelho }, { ...CFG, ...cfg }, AGORA);
  return { leitor, local, espelho, avaliar };
}

describe("emissao por CNPJ — tabela de casos (regra 2026.10.07-emissao-cnpj-1)", () => {
  const C = cnpjSintetico(101);

  it("DV invalido: recusa na entrada, sem nenhuma consulta externa", async () => {
    const { local, espelho, avaliar } = cenario();
    await expect(avaliar(C.slice(0, 13) + ((Number(C[13]) + 1) % 10))).rejects.toThrow("CNPJ_INVALIDO");
    expect(local.chamadas).toEqual([]);
    expect(espelho.chamadas).toEqual([]);
  });

  it("CNPJ alfanumerico valido segue o fluxo (aceito com ou sem mascara)", async () => {
    const { local, avaliar } = cenario();
    local.com(C);
    const mascarado = `${C.slice(0, 2)}.${C.slice(2, 5)}.${C.slice(5, 8)}/${C.slice(8, 12)}-${C.slice(12)}`;
    const a = await avaliar(mascarado.toLowerCase());
    expect(a.cnpj).toBe(C);
    expect(a.decisao.desfecho).toBe("ELEGIVEL_COM_CONFERENCIA");
  });

  it("RFB nao encontrado na base local e no espelho: nao emite", async () => {
    const { avaliar } = cenario();
    const a = await avaliar(C);
    expect(a.decisao).toMatchObject({ desfecho: "RFB_NAO_ENCONTRADO", emissivel: false });
  });

  it("fontes indisponiveis: falha fechada (RFB_INDISPONIVEL)", async () => {
    const { local, espelho, avaliar } = cenario();
    local.status = "INDISPONIVEL";
    espelho.status = "INDISPONIVEL";
    expect((await avaliar(C)).decisao.desfecho).toBe("RFB_INDISPONIVEL");
    espelho.status = null; // espelho "nao encontrou", mas a base oficial caiu: ainda nao comprova inexistencia
    expect((await avaliar(C)).decisao.desfecho).toBe("RFB_INDISPONIVEL");
  });

  it("baixada/inapta: revisao humana, nao emite; mas vinculo como interessado prevalece (NAO_EMITIR)", async () => {
    const { leitor, local, avaliar } = cenario();
    local.com(C, { situacao: "BAIXADA", situacaoDescricao: "BAIXADA", dataSituacao: "2024-03-01" });
    const a = await avaliar(C);
    expect(a.decisao).toMatchObject({ desfecho: "RFB_SITUACAO_NAO_ATIVA", emissivel: false });
    expect(a.receita.avisos.join(" ")).toContain("01/03/2024");
    leitor.pessoas.push({ codPessoa: 7, cnpj: C, razaoSocial: "EMPRESA SINTETICA ALFA LTDA" });
    leitor.vinculos.push({ codPessoa: 7, processo: "SINT/000001/2020" });
    expect((await avaliar(C)).decisao.desfecho).toBe("NAO_EMITIR");
  });

  it("espelho mais novo que a base local: segue com aviso e conferencia obrigatoria", async () => {
    const { local, espelho, avaliar } = cenario();
    espelho.com(C, { dataInicioAtividade: "2026-09-20" });
    const a = await avaliar(C);
    expect(a.receita.status).toBe("RFB_ESPELHO");
    expect(a.receita.avisos.join(" ")).toContain("base oficial local de 2026-09 ainda nao contem este CNPJ");
    expect(a.decisao).toMatchObject({ desfecho: "ELEGIVEL_COM_CONFERENCIA", exigeConferencia: true });
    expect(a.decisao.checklist.map((i) => i.id)).toContain("ESPELHO_COMPROVANTE");
    expect(local.chamadas).toHaveLength(1);
  });

  it("vinculo por raiz em FILIAL impede a emissao da matriz (NAO_EMITIR)", async () => {
    const { leitor, local, avaliar } = cenario();
    local.com(C);
    leitor.pessoas.push({ codPessoa: 11, cnpj: cnpjSintetico(101, { filial: 2 }), razaoSocial: "EMPRESA SINTETICA ALFA LTDA" });
    leitor.vinculos.push({ codPessoa: 11, processo: "SINT/000002/2021", sigiloso: true });
    const a = await avaliar(C);
    expect(a.decisao.desfecho).toBe("NAO_EMITIR");
    expect(a.forte.processos).toMatchObject({ incluidos: 1, sigilosos: 1 });
  });

  it("processo excluido pelo filtro da CP (aposentadoria/pensao) nao impede", async () => {
    const { leitor, local, avaliar } = cenario();
    local.com(C);
    leitor.pessoas.push({ codPessoa: 12, cnpj: C, razaoSocial: "EMPRESA SINTETICA ALFA LTDA" });
    leitor.vinculos.push({ codPessoa: 12, processo: "SINT/000003/2022", incluido: false, motivoExclusao: "APOSENTADORIA_PENSAO" });
    const a = await avaliar(C);
    expect(a.decisao.desfecho).toBe("EMITIR");
    expect(a.forte.processos.excluidosAposentadoriaPensao).toBe(1);
  });

  it("cadastro sem processo: EMITIR (com conferencia no piloto)", async () => {
    const { leitor, local, avaliar } = cenario();
    local.com(C);
    leitor.pessoas.push({ codPessoa: 13, cnpj: C, razaoSocial: "EMPRESA SINTETICA ALFA LTDA" });
    const a = await avaliar(C);
    expect(a.decisao).toMatchObject({ desfecho: "EMITIR", classe: "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA", modelo: "NAO_CONSTA_CADASTRO_LOCALIZADO", exigeConferencia: true });
    expect((await avaliar(C, { conferenciaCadastroEncontrado: false })).decisao.exigeConferencia).toBe(false);
  });

  it("zero cadastro e zero candidato: ELEGIVEL_COM_CONFERENCIA so com a politica nova; ABSTER e o padrao", async () => {
    const cenarioAtual = cenario();
    const { local, avaliar } = cenarioAtual;
    local.com(C);
    const a = await avaliar(C);
    expect(a.decisao).toMatchObject({ desfecho: "ELEGIVEL_COM_CONFERENCIA", classe: "PJ_SEM_CADASTRO_ETCM_RFB_CONFIRMADA", modelo: "NAO_CONSTA_SEM_CADASTRO_RFB", exigeConferencia: true });
    expect(a.cobertura).toMatchObject({ cadastrosPorRaiz: 0, candidatosPorNome: 0 });
    expect(a.cobertura.naoPesquisado.join(" ")).toContain("Texto no Arquivo");
    expect((await avaliar(C, { politica: "ABSTER" })).decisao.desfecho).toBe("ABSTER");
    expect((await avaliar(C, { politica: "COMPAT_NADA_CONSTA" })).decisao.desfecho).toBe("ABSTER");
    // Ligar a emissao automatica nao dispensa conferencia quando ha trecho descoberto.
    const sem = await avaliar(C, { semCadastroAutomatica: true });
    expect(sem.decisao.exigeConferencia).toBe(false);
    cenarioAtual.leitor.fonte = { ...cenarioAtual.leitor.fonte, dataCorte: "2026-06-23" };
    expect((await avaliar(C, { semCadastroAutomatica: true })).decisao.exigeConferencia).toBe(true);
  });

  it("candidato SO pelo nome fantasia (cadastro legado sem CNPJ): ABSTER_SANEAMENTO", async () => {
    const { leitor, local, avaliar } = cenario();
    local.com(C, { nomeFantasia: "PADARIA ESTRELA DO NORTE" });
    leitor.pessoas.push({ codPessoa: 21, tipo: "PF_SEM_CPF", nome: "Padaria Estrela do Norte" });
    const a = await avaliar(C);
    expect(a.decisao.desfecho).toBe("ABSTER_SANEAMENTO");
    expect(a.ampliada.candidatos[0]).toMatchObject({ codPessoa: 21, motivo: "CADASTRO_SEM_CNPJ" });
    expect(a.ampliada.candidatos[0].achados[0]).toMatchObject({ fonte: "NOME_FANTASIA_RFB", criterio: "IGUAL" });
  });

  it("candidato por nome abreviado no cadastro legado (P/ -> PARA, nome contido)", async () => {
    const { leitor, local, avaliar } = cenario();
    local.com(C, { razaoSocial: "FUNDACAO SINTETICA BETA PARA CEGOS" });
    leitor.pessoas.push({ codPessoa: 22, tipo: "PF_SEM_CPF", nome: "Fund. Sintetica Beta p/ Cegos" }, { codPessoa: 23, tipo: "PF_SEM_CPF", nome: "SINTETICA BETA" });
    const a = await avaliar(C);
    expect(a.ampliada.candidatos.map((c) => c.codPessoa).sort()).toEqual([22, 23]);
  });

  it("candidato via nome corrigido por pessoa na consolidacao e via nome alternativo de membro", async () => {
    const { leitor, local, avaliar } = cenario();
    local.com(C, { razaoSocial: "COMERCIO SINTETICO GAMA LTDA" });
    leitor.pessoas.push({ codPessoa: 31, cnpj: cnpjSintetico(902), razaoSocial: "NOME ANTIGO QUALQUER", nome: "OUTRO NOME" });
    leitor.entidades.push({ membros: [31], nome: "Comercio Sintetico Gama", estadoTecnico: "ATIVO", estadoRevisao: "CORRIGIDO", versaoHumana: 1 });
    let a = await avaliar(C);
    expect(a.ampliada.candidatos[0]).toMatchObject({ codPessoa: 31, motivo: "OUTRO_CNPJ" });
    expect(a.ampliada.candidatos[0].achados[0].fonte).toBe("NOME_CORRIGIDO_CONSOLIDACAO");
    leitor.entidades = [];
    leitor.pessoas[0].nome = "COMERCIO SINTETICO GAMA"; // nome registrado alternativo do membro
    a = await avaliar(C);
    expect(a.decisao.desfecho).toBe("ABSTER_SANEAMENTO");
  });

  it("vinculo criado pelo saneamento muda o desfecho; 'nao e a mesma' libera; DESFAZER volta ao estado anterior", async () => {
    const { leitor, local, avaliar } = cenario();
    local.com(C, { razaoSocial: "SERVICOS SINTETICOS DELTA LTDA" });
    leitor.pessoas.push({ codPessoa: 41, tipo: "PF_SEM_CPF", nome: "SERVICOS SINTETICOS DELTA" });
    const raiz = cnpjRaiz(C);
    expect((await avaliar(C)).decisao.desfecho).toBe("ABSTER_SANEAMENTO");

    leitor.decidir(raiz, 41, "VINCULAR");
    expect((await avaliar(C)).decisao.desfecho).toBe("EMITIR"); // cadastro vinculado, sem processo
    leitor.vinculos.push({ codPessoa: 41, processo: "SINT/000004/2015" });
    expect((await avaliar(C)).decisao.desfecho).toBe("NAO_EMITIR"); // vinculado e com processo

    leitor.decidir(raiz, 41, "DESFAZER");
    expect((await avaliar(C)).decisao.desfecho).toBe("ABSTER_SANEAMENTO");

    leitor.decidir(raiz, 41, "NAO_E_A_MESMA");
    const liberado = await avaliar(C);
    expect(liberado.decisao.desfecho).toBe("ELEGIVEL_COM_CONFERENCIA");
    expect(liberado.cobertura.descartadosPorDecisaoHumana).toBe(1);

    leitor.decidir(raiz, 41, "DESFAZER");
    leitor.decidir(raiz, 41, "REFAZER");
    expect((await avaliar(C)).decisao.desfecho).toBe("ELEGIVEL_COM_CONFERENCIA");
    expect(decisoesVigentes(await leitor.decisoesSaneamento(raiz)).get(41)).toBe("NAO_E_A_MESMA");
  });

  it("fusao do robo NAO conferida nao altera nada; a mesma uniao feita por pessoa altera", async () => {
    const { leitor, local, avaliar } = cenario();
    local.com(C, { razaoSocial: "INDUSTRIA SINTETICA EPSILON SA" });
    leitor.pessoas.push({ codPessoa: 51, cnpj: C, razaoSocial: "INDUSTRIA SINTETICA EPSILON SA" }, { codPessoa: 52, tipo: "PF_SEM_CPF", nome: "LEGADO SEM RELACAO" });
    leitor.vinculos.push({ codPessoa: 52, processo: "SINT/000005/2010" });
    const antes = await avaliar(C);
    leitor.entidades.push({ membros: [51, 52], nome: "X", estadoTecnico: "ATIVO", estadoRevisao: "NAO_CONFERIDO", versaoHumana: 0 });
    const comRobo = await avaliar(C);
    expect(comRobo.decisao.desfecho).toBe(antes.decisao.desfecho);
    expect(comRobo.decisao.desfecho).toBe("EMITIR");
    leitor.entidades[0] = { ...leitor.entidades[0], estadoRevisao: "UNIDO", versaoHumana: 1 };
    expect((await avaliar(C)).decisao.desfecho).toBe("NAO_EMITIR");
  });

  it("grupo de consolidacao do eTCM so localiza candidato (nunca prova identidade)", async () => {
    const { leitor, local, avaliar } = cenario();
    local.com(C);
    leitor.pessoas.push({ codPessoa: 61, cnpj: C, razaoSocial: "EMPRESA SINTETICA ALFA LTDA" }, { codPessoa: 62, tipo: "PF_SEM_CPF", nome: "SEM RELACAO NOMINAL" });
    leitor.grupos.push({ grupo: 1, codPessoa: 61, processado: true }, { grupo: 1, codPessoa: 62, processado: true });
    const a = await avaliar(C);
    expect(a.decisao.desfecho).toBe("ABSTER_SANEAMENTO");
    expect(a.ampliada.candidatos[0]).toMatchObject({ codPessoa: 62, motivo: "GRUPO_CONSOLIDACAO" });
  });

  it("trecho descoberto (base do eTCM defasada) entra no checklist e a razao social divergente pede conferencia", async () => {
    const { leitor, local, avaliar } = cenario();
    leitor.fonte = { ...leitor.fonte, dataCorte: "2026-06-23" };
    local.com(C, { razaoSocial: "RAZAO NOVA SINTETICA ZETA LTDA" });
    leitor.pessoas.push({ codPessoa: 71, cnpj: C, razaoSocial: "DENOMINACAO ANTERIOR QUALQUER" });
    const a = await avaliar(C, { conferenciaCadastroEncontrado: false });
    expect(a.decisao.trechoDescoberto).toMatchObject({ dataCorte: "2026-06-23" });
    expect(a.decisao.exigeConferencia).toBe(true);
    const ids = a.decisao.checklist.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(["TRECHO_DESCOBERTO", "RAZAO_DIVERGENTE", "CADASTROS_CONFERIDOS", "COBERTURA_LIDA"]));
    expect(checklistCompleto(a.decisao.checklist, ["RFB_CONFERIDA"]).completo).toBe(false);
    expect(checklistCompleto(a.decisao.checklist, ids).completo).toBe(true);
  });

  it("cadastro da mesma raiz com CNPJ invalido vira candidato de saneamento (respostas 17-20), ate vinculo humano", async () => {
    const { leitor, local, avaliar } = cenario();
    local.com(C);
    const invalido = C.slice(0, 12) + String((Number(C.slice(12)) + 1) % 100).padStart(2, "0");
    leitor.pessoas.push({ codPessoa: 81, cnpj: invalido, razaoSocial: "OUTRO NOME QUALQUER" });
    const a = await avaliar(C);
    expect(a.decisao.desfecho).toBe("ABSTER_SANEAMENTO");
    expect(a.ampliada.candidatos[0]).toMatchObject({ codPessoa: 81, motivo: "CNPJ_INVALIDO", achados: [{ fonte: "RAIZ_CNPJ_INVALIDO", criterio: "MESMA_RAIZ" }] });
    leitor.decidir(cnpjRaiz(C), 81, "VINCULAR");
    expect((await avaliar(C)).decisao.desfecho).toBe("EMITIR");
  });

  it("fonte do eTCM ausente: abstencao", async () => {
    const { leitor, local, avaliar } = cenario();
    local.com(C);
    leitor.fonte = { disponivel: false, id: null, dataCorte: null, coletadoEm: null, motivo: "teste" };
    expect((await avaliar(C)).decisao).toMatchObject({ desfecho: "ABSTER", classe: "PJ_FONTE_ETCM_INDISPONIVEL" });
  });

  it("carrega evidencia da Receita com hash do registro e versoes de regra", async () => {
    const { local, avaliar } = cenario();
    local.com(C);
    const a = await avaliar(C);
    expect(a.receita.hashRegistro).toMatch(/^[0-9a-f]{64}$/);
    expect(a.receita.fonteUsada).toMatchObject({ natureza: "OFICIAL_ARQUIVO", dataReferencia: "2026-09" });
    expect(a.decisao.versoes).toMatchObject({ emissao: "2026.10.07-emissao-cnpj-1", rfb: "2026.10.07-rfb-emissao-1", politicaVersao: "no-entity-match-2.0.0" });
  });
});
