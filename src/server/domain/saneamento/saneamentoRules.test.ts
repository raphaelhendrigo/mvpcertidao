import { describe, expect, it } from "vitest";
import {
  classificarQualidadeCnpj,
  consolidarEntidade,
  dentroDaJanela8Anos,
  mascararProcesso,
  normalizarNome,
  nomeSugerePessoaJuridica,
  SANEAMENTO_RULE_VERSION
} from "./saneamentoRules";
import type { EntidadeBruta } from "./saneamentoTypes";

const AGORA = new Date("2026-07-07T12:00:00Z");
const NA_JANELA = "2024-05-01T00:00:00";
const FORA_JANELA = "2010-01-01T00:00:00";

function entidade(partial: Partial<EntidadeBruta>): EntidadeBruta {
  return {
    cnpjNormalizado: "99970012000106",
    aliases: [{ codPessoa: 1, nome: "Empresa Teste Ltda", temCnpj: true, cpfNulo: false, tipoPessoaFisica: false, papelIndefinido: false }],
    nomesDistintosNormalizados: ["EMPRESA TESTE LTDA"],
    totalProcessos: 0,
    processos: [],
    nomeCasaComPjValidada: false,
    homonimoPotencial: false,
    ...partial
  };
}

function consolidar(partial: Partial<EntidadeBruta>) {
  return consolidarEntidade({
    entidade: entidade(partial),
    cnpjHash: "hash-teste",
    cnpjMasked: "11.***.***/****-61",
    cnpjRaizHash: "raiz-teste",
    hashNome: (nome) => `h:${nome}`,
    agora: AGORA
  });
}

describe("saneamentoRules — qualidade de CNPJ", () => {
  it("cenario 1: CNPJ valido unico sem processo e candidato ao modelo 1 e ao modelo 2", () => {
    const resultado = consolidar({});
    expect(resultado.classeQualidade).toBe("CNPJ_VALIDO_UNICO");
    expect(resultado.classeCertidao1).toBe("CANDIDATO_AUTOMACAO_CERTIDAO_1");
    expect(resultado.classeCertidao2).toBe("SEM_IRREGULAR_TRANSITO_8_ANOS");
    expect(resultado.requerRevisaoManual).toBe(false);
  });

  it("cenario 2: CNPJ valido com multiplos cod_pessoa vira duplicado com motivo", () => {
    const resultado = consolidar({
      aliases: [
        { codPessoa: 1, nome: "Empresa Teste Ltda", temCnpj: true, cpfNulo: false, tipoPessoaFisica: false, papelIndefinido: false },
        { codPessoa: 2, nome: "EMPRESA TESTE LTDA", temCnpj: true, cpfNulo: false, tipoPessoaFisica: false, papelIndefinido: false }
      ]
    });
    expect(resultado.classeQualidade).toBe("CNPJ_VALIDO_DUPLICADO");
    expect(resultado.motivos.map((m) => m.codigo)).toContain("MULTIPLOS_COD_PESSOA_MESMO_CNPJ");
  });

  it("cenario 3: CNPJ invalido bloqueia automacao (revisao nos dois modelos)", () => {
    const resultado = consolidar({ cnpjNormalizado: "11111111111111" });
    expect(resultado.classeQualidade).toBe("CNPJ_INVALIDO");
    expect(resultado.classeCertidao1).toBe("REVISAO_MANUAL_OBRIGATORIA");
    expect(resultado.classeCertidao2).toBe("REVISAO_MANUAL_OBRIGATORIA");
    expect(resultado.requerRevisaoManual).toBe(true);
  });

  it("cenario 4: CNPJ ausente e detectado pela classificacao estrutural", () => {
    expect(classificarQualidadeCnpj(null)).toBe("CNPJ_AUSENTE");
    expect(classificarQualidadeCnpj("")).toBe("CNPJ_AUSENTE");
    expect(classificarQualidadeCnpj("99970012000106")).toBe("CNPJ_VALIDO");
    expect(classificarQualidadeCnpj("123")).toBe("CNPJ_INVALIDO");
  });

  it("cenario 5: cadastro sem CNPJ e consolidado por nome com motivo proprio", () => {
    const resultado = consolidar({ cnpjNormalizado: null, nomeCasaComPjValidada: true });
    expect(resultado.classeQualidade).toBe("CADASTRO_SEM_CNPJ");
    expect(resultado.motivos.map((m) => m.codigo)).toContain("CADASTRO_SEM_CNPJ");
    expect(resultado.motivos.map((m) => m.codigo)).toContain("POSSIVEL_DUPLICIDADE_POR_NOME");
  });

  it("cenario 6: alias pessoa fisica com CPF nulo marca POSSIVEL_PJ_CADASTRADA_COMO_PF", () => {
    const resultado = consolidar({
      aliases: [
        { codPessoa: 1, nome: "Fundacao Legada", temCnpj: true, cpfNulo: false, tipoPessoaFisica: false, papelIndefinido: false },
        { codPessoa: 2, nome: "FUNDACAO LEGADA", temCnpj: false, cpfNulo: true, tipoPessoaFisica: true, papelIndefinido: false }
      ]
    });
    expect(resultado.motivos.map((m) => m.codigo)).toContain("POSSIVEL_PJ_CADASTRADA_COMO_PF");
    expect(resultado.aliases.find((a) => a.codPessoa === 2)?.possivelPfMigrada).toBe(true);
    expect(resultado.requerRevisaoManual).toBe(true);
  });

  it("cenario 7: homonimo potencial sem processo NAO automatiza (revisao)", () => {
    const resultado = consolidar({ homonimoPotencial: true });
    expect(resultado.classeCertidao1).toBe("REVISAO_MANUAL_OBRIGATORIA");
    expect(resultado.motivos.map((m) => m.codigo)).toContain("HOMONIMO_POTENCIAL");
  });

  it("cenario 8: nome abreviado nao casa com PJ validada => homonimo potencial em cadastro sem CNPJ", () => {
    const resultado = consolidar({
      cnpjNormalizado: null,
      nomesDistintosNormalizados: ["FUNDACAO DORINA NOWILL P/ CEGOS"],
      nomeCasaComPjValidada: false,
      homonimoPotencial: true,
      totalProcessos: 1,
      processos: [{ codProcesso: "TC/010885/2017", anoProcesso: 2017, papelClaro: true, julgamentos: [] }]
    });
    expect(resultado.classeQualidade).toBe("CADASTRO_SEM_CNPJ");
    expect(resultado.motivos.map((m) => m.codigo)).toContain("HOMONIMO_POTENCIAL");
    expect(resultado.requerRevisaoManual).toBe(true);
  });
});

describe("saneamentoRules — certidoes", () => {
  it("cenario 9: sem processo autuado => candidato modelo 1", () => {
    const resultado = consolidar({ totalProcessos: 0 });
    expect(resultado.classeCertidao1).toBe("CANDIDATO_AUTOMACAO_CERTIDAO_1");
  });

  it("cenario 10: com processo => CONSTA_PROCESSO no modelo 1", () => {
    const resultado = consolidar({
      totalProcessos: 1,
      processos: [{ codProcesso: "TC/000001/2024", anoProcesso: 2024, papelClaro: true, julgamentos: [{ julgamentoDescricaoNorm: "APROVADO", dataFimTransitoJulgado: NA_JANELA }] }]
    });
    expect(resultado.classeCertidao1).toBe("CONSTA_PROCESSO");
  });

  it("cenario 11: julgamentos favoraveis transitados => sem irregularidade na janela (candidato modelo 2)", () => {
    const resultado = consolidar({
      totalProcessos: 1,
      processos: [{ codProcesso: "TC/000002/2023", anoProcesso: 2023, papelClaro: true, julgamentos: [{ julgamentoDescricaoNorm: "APROVADO", dataFimTransitoJulgado: NA_JANELA }] }]
    });
    expect(resultado.classeCertidao2).toBe("SEM_IRREGULAR_TRANSITO_8_ANOS");
    expect(resultado.totalIrregular8Anos).toBe(0);
  });

  it("cenario 12: irregularidade transitada DENTRO da janela bloqueia o modelo 2", () => {
    const resultado = consolidar({
      totalProcessos: 1,
      processos: [{ codProcesso: "TC/000003/2022", anoProcesso: 2022, papelClaro: true, julgamentos: [{ julgamentoDescricaoNorm: "CONTAS JULGADAS IRREGULARES", dataFimTransitoJulgado: NA_JANELA }] }]
    });
    expect(resultado.classeCertidao2).toBe("IRREGULAR_TRANSITO_8_ANOS");
    expect(resultado.totalIrregular8Anos).toBe(1);
    expect(resultado.evidencias.some((e) => e.tipo === "JULGAMENTO_ALERTA_FORTE_COM_TRANSITO" && e.severidade === "bloqueante")).toBe(true);
  });

  it("irregularidade transitada FORA da janela NAO bloqueia (evidencia informativa)", () => {
    const resultado = consolidar({
      totalProcessos: 1,
      processos: [{ codProcesso: "TC/000004/2009", anoProcesso: 2009, papelClaro: true, julgamentos: [{ julgamentoDescricaoNorm: "IRREGULAR COM MULTA", dataFimTransitoJulgado: FORA_JANELA }] }]
    });
    expect(resultado.classeCertidao2).toBe("SEM_IRREGULAR_TRANSITO_8_ANOS");
    expect(resultado.evidencias.some((e) => e.tipo === "TRANSITO_FORA_JANELA_8_ANOS")).toBe(true);
  });

  it("cenario 13: irregularidade sem transito => revisao manual com prioridade maxima", () => {
    const resultado = consolidar({
      totalProcessos: 1,
      processos: [{ codProcesso: "TC/000005/2024", anoProcesso: 2024, papelClaro: true, julgamentos: [{ julgamentoDescricaoNorm: "APLICADA MULTA", dataFimTransitoJulgado: null }] }]
    });
    expect(resultado.classeCertidao2).toBe("REVISAO_MANUAL_OBRIGATORIA");
    expect(resultado.motivos.find((m) => m.codigo === "JULGAMENTO_ALERTA_FORTE_SEM_TRANSITO")?.prioridade).toBe("maxima");
  });

  it("cenario 14: julgamento ambiguo => revisao manual", () => {
    const resultado = consolidar({
      totalProcessos: 1,
      processos: [{ codProcesso: "TC/000006/2021", anoProcesso: 2021, papelClaro: true, julgamentos: [{ julgamentoDescricaoNorm: "PRESCRICAO RECONHECIDA", dataFimTransitoJulgado: NA_JANELA }] }]
    });
    expect(resultado.classeCertidao2).toBe("REVISAO_MANUAL_OBRIGATORIA");
    expect(resultado.motivos.map((m) => m.codigo)).toContain("JULGAMENTO_AMBIGUO");
  });

  it("cenario 15: processo sem julgamento => revisao manual", () => {
    const resultado = consolidar({
      totalProcessos: 1,
      processos: [{ codProcesso: "TC/000007/2025", anoProcesso: 2025, papelClaro: true, julgamentos: [] }]
    });
    expect(resultado.classeCertidao2).toBe("REVISAO_MANUAL_OBRIGATORIA");
    expect(resultado.motivos.map((m) => m.codigo)).toContain("PROCESSO_SEM_JULGAMENTO_LOCALIZADO");
  });

  it("papel de interessado indefinido gera motivo de vinculo sem papel claro", () => {
    const resultado = consolidar({
      totalProcessos: 1,
      processos: [{ codProcesso: "TC/000008/2025", anoProcesso: 2025, papelClaro: false, julgamentos: [{ julgamentoDescricaoNorm: "APROVADO", dataFimTransitoJulgado: NA_JANELA }] }]
    });
    expect(resultado.motivos.map((m) => m.codigo)).toContain("VINCULO_PROCESSUAL_SEM_PAPEL_CLARO");
  });

  it("julgamento sem classificacao => revisao manual", () => {
    const resultado = consolidar({
      totalProcessos: 1,
      processos: [{ codProcesso: "TC/000009/2020", anoProcesso: 2020, papelClaro: true, julgamentos: [{ julgamentoDescricaoNorm: "", dataFimTransitoJulgado: NA_JANELA }] }]
    });
    expect(resultado.classeCertidao2).toBe("REVISAO_MANUAL_OBRIGATORIA");
    expect(resultado.motivos.map((m) => m.codigo)).toContain("JULGAMENTO_SEM_CLASSIFICACAO");
  });
});

describe("saneamentoRules — utilitarios", () => {
  it("normaliza nomes (acentos, espacos, caixa)", () => {
    expect(normalizarNome("  Fundação   Dorina Nowill ")).toBe("FUNDACAO DORINA NOWILL");
  });

  it("detecta tokens societarios em nome de PF", () => {
    expect(nomeSugerePessoaJuridica("FUNDACAO DORINA NOWILL P/ CEGOS")).toBe(true);
    expect(nomeSugerePessoaJuridica("JOSE DA SILVA")).toBe(false);
  });

  it("janela de 8 anos e mascaramento de processo", () => {
    expect(dentroDaJanela8Anos(NA_JANELA, AGORA)).toBe(true);
    expect(dentroDaJanela8Anos(FORA_JANELA, AGORA)).toBe(false);
    expect(dentroDaJanela8Anos(null, AGORA)).toBe(false);
    expect(mascararProcesso("TC/009632/2024")).toBe("TC/****32/2024");
  });

  it("versao de regra segue o padrao datado", () => {
    expect(SANEAMENTO_RULE_VERSION).toMatch(/^\d{4}\.\d{2}\.\d{2}-san-\d+$/);
  });
});
