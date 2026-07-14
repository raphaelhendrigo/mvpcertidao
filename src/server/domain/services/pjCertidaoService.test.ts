import { describe, expect, it } from "vitest";
import { AVISO_MVP, classifyPessoaJuridicaCertidao } from "./pjCertidaoService";
import { CERTIDAO_CUTOFF_DATE_ISO, avaliarCorteFixo, dentroDoCorteFixo, montarRegraTemporal } from "../rules/temporalCutoff";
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
  it("gera previa quando ha cadastro e nenhum vinculo processual", () => {
    const result = classifyPessoaJuridicaCertidao(input({}));
    expect(result.classe).toBe("PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA");
    expect(result.podeGerarPrevia).toBe(true);
    expect(result.requerValidacaoManual).toBe(false);
  });

  it("bloqueia emissao e exige revisao quando ha vinculo processual", () => {
    const result = classifyPessoaJuridicaCertidao(input({ totalProcessos: 3 }));
    expect(result.classe).toBe("PJ_CONSTA_PROCESSO_INTERESSADA");
    expect(result.podeGerarPrevia).toBe(false);
    expect(result.requerValidacaoManual).toBe(true);
  });

  it("cadastro nao localizado gera previa na modalidade 1 (regra validada em 2026-07-02)", () => {
    const result = classifyPessoaJuridicaCertidao(input({ cadastroEncontrado: false }));
    expect(result.classe).toBe("PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA");
    expect(result.podeGerarPrevia).toBe(true);
    expect(result.requerValidacaoManual).toBe(false);
    expect(result.motivos.join(" ")).toContain("nao localizado no cadastro");
  });

  it("cadastro nao localizado na modalidade 2 segue para revisao manual", () => {
    const result = classifyPessoaJuridicaCertidao(
      input({ cadastroEncontrado: false, modalidade: "IRREGULAR_TRANSITO_8_ANOS" })
    );
    expect(result.classe).toBe("PJ_CADASTRO_NAO_LOCALIZADO");
    expect(result.podeGerarPrevia).toBe(false);
    expect(result.requerValidacaoManual).toBe(true);
  });
});

describe("classifyPessoaJuridicaCertidao — criterio de busca (CNPJ/nome/ambos)", () => {
  it("busca por nome nao localizada na modalidade 1 gera previa com motivo especifico", () => {
    const result = classifyPessoaJuridicaCertidao(input({ criterio: "NOME", cadastroEncontrado: false }));
    expect(result.classe).toBe("PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA");
    expect(result.podeGerarPrevia).toBe(true);
    expect(result.motivos.join(" ")).toContain("Nome/razao social nao localizado");
  });

  it("busca combinada nao localizada na modalidade 2 vai para revisao manual", () => {
    const result = classifyPessoaJuridicaCertidao(
      input({ criterio: "CNPJ_NOME", cadastroEncontrado: false, modalidade: "IRREGULAR_TRANSITO_8_ANOS" })
    );
    expect(result.classe).toBe("PJ_CADASTRO_NAO_LOCALIZADO");
    expect(result.motivos.join(" ")).toContain("CNPJ e nome/razao social nao localizados");
  });

  it("propaga o total de cadastros sem CNPJ para as evidencias agregadas", () => {
    const result = classifyPessoaJuridicaCertidao(
      input({ criterio: "CNPJ_NOME", totalCodPessoa: 4, totalCadastrosSemCnpj: 3, totalProcessos: 6 })
    );
    expect(result.classe).toBe("PJ_CONSTA_PROCESSO_INTERESSADA");
    expect(result.evidenciasAgregadas.totalCadastrosSemCnpj).toBe(3);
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

describe("corte temporal FIXO 19/08/2018 (DECISAO 2 — regra operacional definida com o DBA)", () => {
  const irregular = (dataFimTransitoJulgado: string | null) => ({
    modalidade: "IRREGULAR_TRANSITO_8_ANOS" as const,
    totalProcessos: 1,
    julgamentos: [{ codProcesso: "TC/000001/2018", julgamentoDescricao: "Contas julgadas irregulares", dataFimTransitoJulgado }]
  });

  it("a data de corte e exatamente 2018-08-19, centralizada em temporalCutoff", () => {
    expect(CERTIDAO_CUTOFF_DATE_ISO).toBe("2018-08-19");
    expect(AVISO_MVP).toContain("nao emite certidao oficial");
    const regra = montarRegraTemporal();
    expect(regra.tipo).toBe("CORTE_FIXO");
    expect(regra.cutoffDate).toBe("2018-08-19");
    expect(regra.cutoffDateExibicao).toBe("19/08/2018");
    expect(regra.campoTemporalAvaliado).toContain("data_fim_transito_julgado");
  });

  it("fronteira: 18/08/2018 e ANTERIOR ao corte; 19/08 e 20/08 estao DENTRO (inclusive)", () => {
    expect(avaliarCorteFixo("2018-08-18T00:00:00")).toBe("FORA_DO_CORTE");
    expect(avaliarCorteFixo("2018-08-19T00:00:00")).toBe("DENTRO_DO_CORTE");
    expect(avaliarCorteFixo("2018-08-20T00:00:00")).toBe("DENTRO_DO_CORTE");
    expect(dentroDoCorteFixo(null)).toBe(false);
    expect(avaliarCorteFixo(null)).toBe("SEM_DATA");
    expect(avaliarCorteFixo("data-invalida")).toBe("DATA_INVALIDA");
  });

  it("fronteira aplicada a classificacao: transito em 18/08/2018 nao bloqueia; em 19/08/2018 bloqueia", () => {
    const antes = classifyPessoaJuridicaCertidao(input(irregular("2018-08-18T00:00:00")));
    expect(antes.classe).toBe("PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(antes.evidenciasAgregadas.totalJulgamentosTransitoForaDoCorte).toBe(1);
    expect(antes.motivos.join(" ")).toContain("FORA_DO_CORTE_TEMPORAL");

    const noCorte = classifyPessoaJuridicaCertidao(input(irregular("2018-08-19T00:00:00")));
    expect(noCorte.classe).toBe("PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS");

    const depois = classifyPessoaJuridicaCertidao(input(irregular("2018-08-20T00:00:00")));
    expect(depois.classe).toBe("PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
  });

  it("o corte NAO e janela movel: o resultado independe da data atual", () => {
    // Transito em 2019-01-01: numa janela movel de 8 anos avaliada em 2030,
    // estaria "fora" (2030-8=2022). Com o corte fixo, continua DENTRO.
    const em2026 = classifyPessoaJuridicaCertidao(
      input({ ...irregular("2019-01-01T00:00:00"), agora: new Date("2026-07-14T12:00:00Z") })
    );
    const em2030 = classifyPessoaJuridicaCertidao(
      input({ ...irregular("2019-01-01T00:00:00"), agora: new Date("2030-01-01T12:00:00Z") })
    );
    const em2035 = classifyPessoaJuridicaCertidao(
      input({ ...irregular("2019-01-01T00:00:00"), agora: new Date("2035-06-01T12:00:00Z") })
    );
    expect(em2026.classe).toBe("PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(em2030.classe).toBe("PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(em2035.classe).toBe("PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
  });

  it("processo anterior ao corte permanece rastreavel — fora do corte != inexistente", () => {
    const result = classifyPessoaJuridicaCertidao(input(irregular("2010-01-01T00:00:00")));
    expect(result.classe).toBe("PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS");
    expect(result.evidenciasAgregadas.totalJulgamentos).toBe(1);
    expect(result.evidenciasAgregadas.totalJulgamentosTransitoForaDoCorte).toBe(1);
    expect(result.motivos.join(" ")).toContain("fora do periodo analisado");
  });
});
