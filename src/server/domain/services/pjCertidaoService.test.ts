import { describe, expect, it } from "vitest";
import { AVISO_MVP, classifyPessoaJuridicaCertidao, derivarDecisaoAutomatica, textoCertidao } from "./pjCertidaoService";
import {
  CORTE_MIGRACAO_DATE_ISO,
  avaliarJanelaMovel,
  dentroDaJanelaMovel,
  janelaCobertaPelaBaseMigrada,
  montarRegraTemporal
} from "../rules/temporalCutoff";
import type { PjCertidaoClassifyInput } from "./pjCertidaoService";

const AGORA = new Date("2026-07-02T12:00:00Z");

function input(partial: Partial<PjCertidaoClassifyInput>): PjCertidaoClassifyInput {
  return {
    modalidade: "NAO_HA_PROCESSO_AUTUADO",
    criterio: "CNPJ",
    cadastroEncontrado: true,
    totalCodPessoa: 1,
    totalProcessos: 0,
    julgamentos: [],
    agora: AGORA,
    ...partial
  };
}

describe("classifyPessoaJuridicaCertidao — modalidade 1 (nao ha processo autuado)", () => {
  it("gera texto preliminar com acentuacao em portugues", () => {
    const texto = textoCertidao("NADA_CONSTA", "Instituto Exemplo", null);
    expect(texto).toContain("não há processo");
    expect(texto).toContain("até a data da solicitação");
    expect(texto).toContain("não emite certidão oficial");
  });

  it("gera previa quando ha cadastro e nenhum vinculo processual", () => {
    const result = classifyPessoaJuridicaCertidao(input({}));
    expect(result.classe).toBe("PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA");
    expect(result.podeGerarPrevia).toBe(true);
    expect(result.requerValidacaoManual).toBe(false);
  });

  it("nega emissao diretamente quando ha vinculo estrutural como interessado", () => {
    const result = classifyPessoaJuridicaCertidao(input({ totalProcessos: 3 }));
    expect(result.classe).toBe("PJ_CONSTA_PROCESSO_INTERESSADA");
    expect(result.podeGerarPrevia).toBe(false);
    expect(result.requerValidacaoManual).toBe(false);
  });

  // MUDANCA DE REGRA (Fase 3, 2026-07-26): cadastro NAO localizado deixou de
  // gerar previa "nada consta". Nao localizar o cadastro nao prova ausencia de
  // processo — prova que a BUSCA nao estabeleceu a identidade. O comportamento
  // anterior segue testado em `noEntityMatchPolicy.test.ts` sob COMPAT.
  it("cadastro nao localizado ABSTEM na modalidade 1 (identidade nao estabelecida)", () => {
    const result = classifyPessoaJuridicaCertidao(input({ cadastroEncontrado: false }));
    expect(result.classe).toBe("PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO");
    expect(result.podeGerarPrevia).toBe(false);
    expect(result.requerValidacaoManual).toBe(true);
    expect(result.motivos.join(" ")).toContain("nao foi localizado no cadastro");
    expect(result.motivos.join(" ")).toContain("NAO comprova ausencia de processo");
    expect(result.politicaEntidadeNaoLocalizada?.decisao).toBe("ABSTER");
    expect(result.politicaEntidadeNaoLocalizada?.modeloCertidao).toBeNull();
  });

  it("cadastro nao localizado ABSTEM tambem na modalidade 2", () => {
    const result = classifyPessoaJuridicaCertidao(
      input({ cadastroEncontrado: false, modalidade: "IRREGULAR_TRANSITO_8_ANOS" })
    );
    expect(result.classe).toBe("PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO");
    expect(result.podeGerarPrevia).toBe(false);
    expect(result.requerValidacaoManual).toBe(true);
  });
});

describe("classifyPessoaJuridicaCertidao — criterio de busca (CNPJ/nome/ambos)", () => {
  it("busca por NOME nao localizada ABSTEM, com motivo especifico do criterio", () => {
    const result = classifyPessoaJuridicaCertidao(input({ criterio: "NOME", cadastroEncontrado: false }));
    expect(result.classe).toBe("PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO");
    expect(result.podeGerarPrevia).toBe(false);
    expect(result.motivos.join(" ")).toContain("nome/razao social informado nao foi localizado");
  });

  it("busca COMBINADA nao localizada ABSTEM, com motivo especifico do criterio", () => {
    const result = classifyPessoaJuridicaCertidao(
      input({ criterio: "CNPJ_NOME", cadastroEncontrado: false, modalidade: "IRREGULAR_TRANSITO_8_ANOS" })
    );
    expect(result.classe).toBe("PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO");
    expect(result.podeGerarPrevia).toBe(false);
    expect(result.motivos.join(" ")).toContain("Nem o CNPJ nem o nome/razao social");
  });

  it("propaga o total de cadastros sem CNPJ para as evidencias agregadas", () => {
    const result = classifyPessoaJuridicaCertidao(
      input({ criterio: "CNPJ_NOME", totalCodPessoa: 4, totalCadastrosSemCnpj: 3, totalProcessos: 6 })
    );
    expect(result.classe).toBe("PJ_CONSTA_PROCESSO_INTERESSADA");
    expect(result.evidenciasAgregadas.totalCadastrosSemCnpj).toBe(3);
  });

  it("sem processo, cadastro sem CNPJ ou invalido exige saneamento e abstencao", () => {
    for (const partial of [{ totalCadastrosSemCnpj: 1 }, { totalCadastrosCnpjInvalido: 1 }]) {
      const result = classifyPessoaJuridicaCertidao(input(partial));
      expect(result.classe).toBe("PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES");
      expect(result.podeGerarPrevia).toBe(false);
      expect(result.requerValidacaoManual).toBe(true);
    }
  });
});

describe("classifyPessoaJuridicaCertidao — modalidade 2 (irregular transitado, 8 anos)", () => {
  const mod2 = { modalidade: "IRREGULAR_TRANSITO_8_ANOS" as const };

  it("sem vinculo processual gera previa (nada pode ter sido julgado irregular)", () => {
    const result = classifyPessoaJuridicaCertidao(input({ ...mod2 }));
    expect(result.classe).toBe("PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(result.podeGerarPrevia).toBe(true);
  });

  it("irregular transitado DENTRO da janela bloqueia e exige revisao", () => {
    const result = classifyPessoaJuridicaCertidao(
      input({
        ...mod2,
        totalProcessos: 1,
        julgamentos: [
          { codProcesso: "TC/1/2024", julgamentoDescricao: "Contas julgadas irregulares", dataFimTransitoJulgado: "2024-05-01T00:00:00" }
        ]
      })
    );
    expect(result.classe).toBe("PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(result.requerValidacaoManual).toBe(true);
    expect(result.evidenciasAgregadas.totalIrregularesComTransitoDesdeCorte).toBe(1);
  });

  it("irregular transitado FORA da janela de 8 anos nao bloqueia a negativa", () => {
    const result = classifyPessoaJuridicaCertidao(
      input({
        ...mod2,
        totalProcessos: 1,
        julgamentos: [
          { codProcesso: "TC/1/2010", julgamentoDescricao: "IRREGULAR com multa", dataFimTransitoJulgado: "2010-01-01T00:00:00" }
        ]
      })
    );
    expect(result.classe).toBe("PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(result.evidenciasAgregadas.totalIrregularesComTransitoDesdeCorte).toBe(0);
  });

  it("processos sem nenhum julgamento localizado exigem revisao manual", () => {
    const result = classifyPessoaJuridicaCertidao(input({ ...mod2, totalProcessos: 2, julgamentos: [] }));
    expect(result.classe).toBe("PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES");
    expect(result.requerValidacaoManual).toBe(true);
  });

  it("julgamento ambiguo exige revisao manual", () => {
    const result = classifyPessoaJuridicaCertidao(
      input({
        ...mod2,
        totalProcessos: 1,
        julgamentos: [{ codProcesso: "TC/2/2024", julgamentoDescricao: "Prescricao reconhecida", dataFimTransitoJulgado: "2024-01-01T00:00:00" }]
      })
    );
    expect(result.classe).toBe("PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES");
  });

  it("termo de irregularidade sem data de transito exige revisao manual", () => {
    const result = classifyPessoaJuridicaCertidao(
      input({
        ...mod2,
        totalProcessos: 1,
        julgamentos: [{ codProcesso: "TC/3/2025", julgamentoDescricao: "Aplicada multa", dataFimTransitoJulgado: null }]
      })
    );
    expect(result.classe).toBe("PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES");
  });

  it("julgamento favoravel com transito na janela gera previa da negativa", () => {
    const result = classifyPessoaJuridicaCertidao(
      input({
        ...mod2,
        totalProcessos: 1,
        julgamentos: [{ codProcesso: "TC/4/2025", julgamentoDescricao: "Aprovado", dataFimTransitoJulgado: "2025-08-01T00:00:00" }]
      })
    );
    expect(result.classe).toBe("PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(result.evidenciasAgregadas.totalProcessosComTransitoDesdeCorte).toBe(1);
  });

  it("cobertura parcial de julgamentos nunca gera previa negativa", () => {
    const result = classifyPessoaJuridicaCertidao(
      input({
        ...mod2,
        totalProcessos: 2,
        totalProcessosSemJulgamento: 1,
        julgamentos: [
          { codProcesso: "TC/1/2025", julgamentoDescricao: "Aprovado", dataFimTransitoJulgado: "2025-08-01T00:00:00" }
        ]
      })
    );
    expect(result.classe).toBe("PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES");
    expect(result.podeGerarPrevia).toBe(false);
    expect(result.requerValidacaoManual).toBe(true);
  });

  it("truncamento ou falha de cobertura bloqueia inclusive o caso sem processos", () => {
    const truncado = classifyPessoaJuridicaCertidao(input({ ...mod2, dadosTruncados: true }));
    const incompleto = classifyPessoaJuridicaCertidao(input({ ...mod2, coberturaBuscaIncompleta: true }));
    expect(truncado.classe).toBe("PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES");
    expect(incompleto.classe).toBe("PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES");
    expect(truncado.podeGerarPrevia).toBe(false);
    expect(incompleto.podeGerarPrevia).toBe(false);
  });

  it.each(["data-invalida", "2027-01-01T00:00:00Z"])(
    "irregularidade com transito invalido/futuro exige revisao: %s",
    (data) => {
      const result = classifyPessoaJuridicaCertidao(
        input({
          ...mod2,
          totalProcessos: 1,
          julgamentos: [{ codProcesso: "TC/5/2025", julgamentoDescricao: "Aplicada multa", dataFimTransitoJulgado: data }]
        })
      );
      expect(result.classe).toBe("PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES");
    }
  );
});

describe("triade decisoria (Fundamentacao Teorica secoes 2.3 e 2.8): emitir / nao emitir / abster", () => {
  it("EMITIR quando ha previa e nenhuma exigencia de revisao manual", () => {
    expect(derivarDecisaoAutomatica("PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA", true, false)).toBe("EMITIR");
    expect(derivarDecisaoAutomatica("PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS", true, false)).toBe("EMITIR");
  });

  it("NAO_EMITIR quando ha ocorrencia inequivoca (processo/irregular definitivo)", () => {
    expect(derivarDecisaoAutomatica("PJ_CONSTA_PROCESSO_INTERESSADA", false, true)).toBe("NAO_EMITIR");
    expect(derivarDecisaoAutomatica("PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS", false, true)).toBe("NAO_EMITIR");
  });

  it("ABSTER quando a qualidade/identidade nao pode ser estabelecida ou ha trecho descoberto", () => {
    // Dados insuficientes/ambiguos.
    expect(derivarDecisaoAutomatica("PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES", false, true)).toBe("ABSTER");
    // CNPJ invalido.
    expect(derivarDecisaoAutomatica("PJ_CNPJ_INVALIDO", false, false)).toBe("ABSTER");
    // TRECHO DESCOBERTO: ha previa, porem com revisao manual obrigatoria.
    expect(derivarDecisaoAutomatica("PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS", true, true)).toBe("ABSTER");
  });

  it("coerencia com a classificacao: negativa no trecho descoberto => ABSTER", () => {
    const semVinculo = classifyPessoaJuridicaCertidao(
      input({ modalidade: "IRREGULAR_TRANSITO_8_ANOS", totalProcessos: 0, julgamentos: [], agora: AGORA })
    );
    // AGORA=2026-07-02 tem trecho descoberto => requerValidacaoManual=true.
    expect(
      derivarDecisaoAutomatica(semVinculo.classe, semVinculo.podeGerarPrevia, semVinculo.requerValidacaoManual)
    ).toBe("ABSTER");
  });
});

describe("regra temporal (decisao 2026-07-15): janela MOVEL de 8 anos + corte de migracao FIXO 19/08/2018", () => {
  const irregular = (dataFimTransitoJulgado: string | null) => ({
    modalidade: "IRREGULAR_TRANSITO_8_ANOS" as const,
    totalProcessos: 1,
    julgamentos: [{ codProcesso: "TC/000001/2018", julgamentoDescricao: "Contas julgadas irregulares", dataFimTransitoJulgado }]
  });
  // Pos-2026-08-19 a janela movel passa a comecar depois do corte (coberta).
  const AGORA_COBERTA = new Date("2026-09-02T12:00:00Z");

  it("o corte de migracao e exatamente 2018-08-19, centralizado em temporalCutoff", () => {
    expect(CORTE_MIGRACAO_DATE_ISO).toBe("2018-08-19");
    expect(AVISO_MVP).toContain("não emite certidão oficial");
    const regra = montarRegraTemporal(AGORA);
    expect(regra.tipo).toBe("JANELA_MOVEL_8_ANOS_COM_CORTE_MIGRACAO");
    expect(regra.janelaAnos).toBe(8);
    expect(regra.corteMigracao).toBe("2018-08-19");
    expect(regra.corteMigracaoExibicao).toBe("19/08/2018");
    // AGORA = 2026-07-02 => inicio da janela = 2018-07-02, ANTERIOR ao corte
    // de migracao => existe trecho descoberto (janela nao coberta).
    expect(regra.inicioJanela).toBe("2018-07-02");
    expect(regra.janelaCobertaPelaBaseMigrada).toBe(false);
    // Apos 19/08/2026 a janela passa a ser integralmente coberta.
    expect(montarRegraTemporal(AGORA_COBERTA).janelaCobertaPelaBaseMigrada).toBe(true);
    expect(regra.campoTemporalAvaliado).toContain("data_fim_transito_julgado");
  });

  it("categorias da avaliacao temporal (AGORA = 2026-07-02, janela desde 2018-07-02)", () => {
    expect(avaliarJanelaMovel("2020-01-01T00:00:00", AGORA)).toBe("DENTRO_DA_JANELA");
    // TRECHO DESCOBERTO (entre inicio da janela e corte de migracao):
    // evidencia encontrada CONTA como dentro da janela.
    expect(avaliarJanelaMovel("2018-08-01T00:00:00", AGORA)).toBe("DENTRO_DA_JANELA");
    // Anterior a janela E anterior a carga migrada: base potencialmente incompleta.
    expect(avaliarJanelaMovel("2018-01-01T00:00:00", AGORA)).toBe("ANTES_DA_MIGRACAO");
    expect(avaliarJanelaMovel("2016-08-18T00:00:00", AGORA)).toBe("ANTES_DA_MIGRACAO");
    // Com janela coberta (2026-09), entre o corte e o inicio da janela: FORA.
    expect(avaliarJanelaMovel("2018-08-20T00:00:00", AGORA_COBERTA)).toBe("FORA_DA_JANELA");
    expect(avaliarJanelaMovel("2027-01-01T00:00:00", AGORA)).toBe("TRANSITO_FUTURO");
    expect(avaliarJanelaMovel(null, AGORA)).toBe("SEM_DATA");
    expect(avaliarJanelaMovel("data-invalida", AGORA)).toBe("DATA_INVALIDA");
    expect(dentroDaJanelaMovel(null, AGORA)).toBe(false);
    expect(dentroDaJanelaMovel("2027-01-01T00:00:00", AGORA)).toBe(false);
  });

  it("fronteira aplicada a classificacao: anterior a janela nao bloqueia; dentro (inclusive trecho descoberto) bloqueia", () => {
    const antes = classifyPessoaJuridicaCertidao(input(irregular("2018-01-01T00:00:00")));
    expect(antes.classe).toBe("PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(antes.evidenciasAgregadas.totalJulgamentosTransitoForaDoCorte).toBe(1);
    expect(antes.motivos.join(" ")).toContain("FORA_DA_JANELA");

    const dentro = classifyPessoaJuridicaCertidao(input(irregular("2020-01-01T00:00:00")));
    expect(dentro.classe).toBe("PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS");

    // Evidencia POSITIVA no trecho descoberto (2018-08-01: dentro da janela,
    // anterior ao corte de migracao) BLOQUEIA normalmente.
    const noTrecho = classifyPessoaJuridicaCertidao(input(irregular("2018-08-01T00:00:00")));
    expect(noTrecho.classe).toBe("PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
  });

  it("a janela E movel: o mesmo transito muda de status conforme a data da consulta", () => {
    // Transito em 2019-01-01: dentro da janela em 2026 (2026-8=2018), fora em 2030 (2030-8=2022).
    const em2026 = classifyPessoaJuridicaCertidao(
      input({ ...irregular("2019-01-01T00:00:00"), agora: new Date("2026-07-14T12:00:00Z") })
    );
    const em2030 = classifyPessoaJuridicaCertidao(
      input({ ...irregular("2019-01-01T00:00:00"), agora: new Date("2030-01-01T12:00:00Z") })
    );
    expect(em2026.classe).toBe("PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(em2030.classe).toBe("PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(em2030.evidenciasAgregadas.totalJulgamentosTransitoForaDoCorte).toBe(1);
    // 2030: janela (2022+) inteiramente coberta pela base migrada => negativa
    // sem exigencia de revisao do trecho descoberto.
    expect(em2030.requerValidacaoManual).toBe(false);
  });

  it("TRECHO DESCOBERTO: negativa e emitida como previa, mas com revisao manual obrigatoria", () => {
    // Em 2026-07-02 a janela comeca em 2018-07-02, antes do corte 2018-08-19.
    expect(janelaCobertaPelaBaseMigrada(AGORA)).toBe(false);
    const semVinculo = classifyPessoaJuridicaCertidao(
      input({ modalidade: "IRREGULAR_TRANSITO_8_ANOS", totalProcessos: 0, julgamentos: [], agora: AGORA })
    );
    expect(semVinculo.classe).toBe("PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(semVinculo.podeGerarPrevia).toBe(true);
    expect(semVinculo.requerValidacaoManual).toBe(true);
    expect(semVinculo.motivos.join(" ")).toContain("corte de migracao");

    const negativaComProcessos = classifyPessoaJuridicaCertidao(
      input({
        modalidade: "IRREGULAR_TRANSITO_8_ANOS",
        totalProcessos: 1,
        julgamentos: [{ codProcesso: "TC/4/2025", julgamentoDescricao: "Aprovado", dataFimTransitoJulgado: "2025-08-01T00:00:00" }],
        agora: AGORA
      })
    );
    expect(negativaComProcessos.classe).toBe("PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(negativaComProcessos.podeGerarPrevia).toBe(true);
    expect(negativaComProcessos.requerValidacaoManual).toBe(true);
    expect(negativaComProcessos.motivos.join(" ")).toContain("verificado manualmente");
  });

  it("processo anterior a janela permanece rastreavel — fora da janela != inexistente", () => {
    const result = classifyPessoaJuridicaCertidao(input(irregular("2010-01-01T00:00:00")));
    expect(result.classe).toBe("PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(result.evidenciasAgregadas.totalJulgamentos).toBe(1);
    expect(result.evidenciasAgregadas.totalJulgamentosTransitoForaDoCorte).toBe(1);
    expect(result.motivos.join(" ")).toContain("fora do periodo analisado");
  });
});
