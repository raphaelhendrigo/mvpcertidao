import { beforeAll, describe, expect, it } from "vitest";
import type { CnpjCadastro, CnpjProcessLink } from "../repositories/cnpjRepository";
import type { ConsolidacaoExpansao } from "../saneamento/pessoaConsolidationRepository";
import type * as PjBuscaAmpliadaModule from "./pjBuscaAmpliadaService";

// Forca modo mock ANTES do carregamento dos modulos que leem o env (por isso
// o servico e importado dinamicamente no beforeAll — imports estaticos sao
// icados e leriam o .env real). Nenhum teste toca o SQL Server.
process.env.ENABLE_MOCK_DATA = "true";

let svc: typeof PjBuscaAmpliadaModule;

beforeAll(async () => {
  svc = await import("./pjBuscaAmpliadaService");
});

const NOME_DORINA = "FUNDACAO DORINA NOWILL PARA CEGOS";

function cadastro(partial: Partial<CnpjCadastro> & { codPessoa: number }): CnpjCadastro {
  return {
    cnpj: null,
    nome: null,
    matchPorCnpj: false,
    matchPorNome: false,
    matchPorNomeVariante: false,
    viaConsolidacao: false,
    ...partial
  };
}

function link(codPessoa: number, codProcesso: string): CnpjProcessLink {
  return {
    codPessoa,
    codProcesso,
    numeroProcesso: codProcesso,
    processoNumero: 1,
    processoAno: 2024,
    codProtocolo: null,
    codTipoProcesso: null,
    tipoProcessoSigla: null,
    tipoProcessoNome: null,
    codSituacao: null,
    codTipoInteressado: null,
    tipoInteressadoDescricao: null,
    codTipoQualificacao: null,
    tipoQualificacaoDescricao: null
  };
}

const consolidacaoOficial: ConsolidacaoExpansao = {
  origem: "tabela_oficial",
  disponivel: true,
  codPessoasAdicionais: [3],
  grupos: [{ codConsolidacao: 1, codPessoaPrincipal: 1, codPessoasSubstituidas: [3], status: "Solicitado" }],
  aviso: null
};

describe("classificarOrigemCadastro", () => {
  it("CNPJ tem prioridade sobre nome", () => {
    const origem = svc.classificarOrigemCadastro(
      cadastro({ codPessoa: 1, matchPorCnpj: true, matchPorNome: true, nome: NOME_DORINA }),
      NOME_DORINA
    );
    expect(origem).toBe("CNPJ");
  });

  it("distingue nome exato, normalizado e abreviacao", () => {
    expect(
      svc.classificarOrigemCadastro(cadastro({ codPessoa: 1, matchPorNome: true, nome: NOME_DORINA }), NOME_DORINA)
    ).toBe("NOME_EXATO");
    expect(
      svc.classificarOrigemCadastro(
        cadastro({ codPessoa: 2, matchPorNome: true, nome: "FUNDAÇÃO DORINA NOWILL PARA CEGOS" }),
        NOME_DORINA
      )
    ).toBe("NOME_NORMALIZADO");
    expect(
      svc.classificarOrigemCadastro(
        cadastro({ codPessoa: 3, matchPorNomeVariante: true, nome: "FUNDACAO DORINA NOWILL P/ CEGOS" }),
        NOME_DORINA
      )
    ).toBe("ABREVIACAO");
  });

  it("cadastro alcancado so pela consolidacao recebe origem CONSOLIDACAO", () => {
    expect(
      svc.classificarOrigemCadastro(cadastro({ codPessoa: 9, viaConsolidacao: true, nome: "X" }), NOME_DORINA)
    ).toBe("CONSOLIDACAO");
  });

  it("cadastro sem nenhum match nao recebe origem", () => {
    expect(svc.classificarOrigemCadastro(cadastro({ codPessoa: 9 }), NOME_DORINA)).toBeNull();
  });
});

describe("montarBuscaAmpliada (regra pura)", () => {
  const insumos = () => ({
    nomeBusca: NOME_DORINA,
    variantesGeradas: ["FUNDACAO DORINA NOWILL P/ CEGOS"],
    cadastro: [
      cadastro({ codPessoa: 1, matchPorCnpj: true, matchPorNome: true, cnpj: "99.970.021/0001-05", nome: NOME_DORINA }),
      cadastro({ codPessoa: 2, matchPorNome: true, nome: "FUNDAÇÃO DORINA NOWILL PARA CEGOS" }),
      cadastro({ codPessoa: 3, matchPorNomeVariante: true, nome: "FUNDACAO DORINA NOWILL P/ CEGOS" }),
      cadastro({ codPessoa: 4, viaConsolidacao: true, nome: "FUNDACAO DORINA NOWILL - ANTIGO" })
    ],
    links: [
      link(1, "TC/000001/2024"),
      link(1, "TC/000002/2024"),
      link(2, "TC/000002/2024"), // duplicado entre cod_pessoa 1 e 2
      link(2, "TC/000003/2024"),
      link(3, "TC/000004/2024"), // so alcancavel pela abreviacao
      link(4, "TC/000005/2024") // so alcancavel pela consolidacao
    ],
    consolidacao: consolidacaoOficial,
    ambiente: "mock" as const
  });

  it("consolida processos unicos removendo duplicidade entre origens", () => {
    const busca = svc.montarBuscaAmpliada(insumos());
    expect(busca.totalProcessosUnicos).toBe(5);
    expect(busca.processos.map((p) => p.processo)).toEqual([
      "TC/000001/2024",
      "TC/000002/2024",
      "TC/000003/2024",
      "TC/000004/2024",
      "TC/000005/2024"
    ]);
  });

  it("conta totais por origem e atribui a origem principal por prioridade", () => {
    const busca = svc.montarBuscaAmpliada(insumos());
    expect(busca.fontesMatch.porCnpj).toBe(2);
    expect(busca.fontesMatch.porNomeNormalizado).toBe(2);
    expect(busca.fontesMatch.porAbreviacao).toBe(1);
    expect(busca.fontesMatch.porConsolidacao).toBe(1);
    const duplicado = busca.processos.find((p) => p.processo === "TC/000002/2024");
    expect(duplicado?.origemMatch).toBe("CNPJ"); // prioridade sobre nome
  });

  it("match por abreviacao exige revisao manual e carrega evidencia explicavel", () => {
    const busca = svc.montarBuscaAmpliada(insumos());
    const porAbreviacao = busca.processos.find((p) => p.processo === "TC/000004/2024");
    expect(porAbreviacao?.origemMatch).toBe("ABREVIACAO");
    expect(porAbreviacao?.confiancaMatch).toBe("media");
    expect(porAbreviacao?.requerRevisaoManual).toBe(true);
    expect(porAbreviacao?.nomeMatchPreview).toContain("P/ CEGOS");
    expect(busca.requerRevisaoManual).toBe(true);
    expect(busca.usouAbreviacoes).toBe(true);
    expect(JSON.stringify(busca.avisos)).toContain("abreviacao");
  });

  it("nome exato sozinho exige revisao, mas a mesma evidencia com CNPJ raiz e estrutural", () => {
    const busca = svc.montarBuscaAmpliada(insumos());
    expect(busca.processos.find((p) => p.processo === "TC/000001/2024")?.requerRevisaoManual).toBe(false);
    expect(busca.processos.find((p) => p.processo === "TC/000003/2024")?.requerRevisaoManual).toBe(true);
  });

  it("considera processo sigiloso sem expor seu identificador", () => {
    const base = insumos();
    const sigiloso = { ...link(1, "TC/SEGREDO/2024"), codNivelSigilo: 2 };
    const busca = svc.montarBuscaAmpliada({ ...base, links: [sigiloso] });
    expect(busca.totalProcessosUnicos).toBe(1);
    expect(busca.processos[0].sigiloso).toBe(true);
    expect(busca.processos[0].processo).not.toContain("SEGREDO");
    expect(JSON.stringify(busca)).not.toContain("TC/SEGREDO/2024");
  });

  it("consolidacao solicitada gera confianca media, revisao e aviso de status nao processado", () => {
    const busca = svc.montarBuscaAmpliada(insumos());
    const porConsolidacao = busca.processos.find((p) => p.processo === "TC/000005/2024");
    expect(porConsolidacao?.origemMatch).toBe("CONSOLIDACAO");
    expect(porConsolidacao?.confiancaMatch).toBe("media");
    expect(porConsolidacao?.requerRevisaoManual).toBe(true);
    expect(busca.usouConsolidacaoPessoas).toBe(true);
    expect(JSON.stringify(busca.avisos)).toContain("Solicitado");
  });

  it("reporta a diferenca busca simples x ampliada", () => {
    const busca = svc.montarBuscaAmpliada(insumos());
    expect(busca.totalProcessosBuscaSimples).toBe(3);
    expect(busca.totalProcessosUnicos).toBe(5);
    expect(JSON.stringify(busca.avisos)).toContain("Busca simples");
  });

  it("consolidacao indisponivel gera aviso de risco de falso negativo", () => {
    const base = insumos();
    const busca = svc.montarBuscaAmpliada({
      ...base,
      cadastro: base.cadastro.slice(0, 2),
      links: base.links.slice(0, 4),
      consolidacao: {
        origem: "fallback_indisponivel",
        disponivel: false,
        codPessoasAdicionais: [],
        grupos: [],
        aviso: "Tabela oficial de consolidacao de pessoas nao localizada."
      }
    });
    expect(busca.consolidacaoDisponivel).toBe(false);
    expect(busca.coberturaCompleta).toBe(false);
    expect(busca.requerRevisaoManual).toBe(true);
    expect(JSON.stringify(busca.avisos)).toContain("falso negativo");
  });

  it("preserva todas as fontes/evidencias e aplica a prioridade definida", () => {
    const busca = svc.montarBuscaAmpliada({
      nomeBusca: NOME_DORINA,
      variantesGeradas: ["FUNDACAO DORINA NOWILL P/ CEGOS"],
      cadastro: [
        cadastro({
          codPessoa: 1,
          nome: NOME_DORINA,
          matchPorCnpj: true,
          matchPorNome: true,
          matchPorNomeVariante: true,
          matchPorTermosE: true,
          papeisConsolidacao: ["PESSOA_PRINCIPAL"],
          statusConsolidacao: ["Processado"]
        })
      ],
      links: [link(1, "TC/000010/2024")],
      consolidacao: {
        origem: "tabela_oficial",
        disponivel: true,
        codPessoasAdicionais: [],
        grupos: [{ codConsolidacao: 1, codPessoaPrincipal: 1, codPessoasSubstituidas: [], status: "Processado" }],
        aviso: null
      },
      ambiente: "mock"
    });
    const processo = busca.processos[0];
    expect(processo.origemMatch).toBe("CNPJ");
    expect(processo.fontesMatch).toEqual(["CNPJ", "PESSOA_PRINCIPAL", "NOME_EXATO", "ABREVIACAO", "TERMOS_E"]);
    expect(processo.evidencias.map((item) => item.codigo)).toContain("MATCH_ABREVIACAO");
    expect(busca.fontesMatch.porPessoaPrincipal).toBe(1);
    expect(busca.fontesMatch.porTermosE).toBe(1);
  });

  it("abreviacao/termos que encontram cadastro sem processo ainda exigem revisao", () => {
    const busca = svc.montarBuscaAmpliada({
      nomeBusca: NOME_DORINA,
      variantesGeradas: ["FUNDACAO DORINA NOWILL P/ CEGOS"],
      cadastro: [cadastro({ codPessoa: 1, nome: NOME_DORINA, matchPorNomeVariante: true, matchPorTermosE: true })],
      links: [],
      consolidacao: null,
      ambiente: "mock"
    });
    expect(busca.totalProcessosUnicos).toBe(0);
    expect(busca.usouAbreviacoes).toBe(true);
    expect(busca.usouBuscaTermos).toBe(true);
    expect(busca.requerRevisaoManual).toBe(true);
  });

  it("qualquer truncamento marca cobertura incompleta e revisao", () => {
    const busca = svc.montarBuscaAmpliada({
      ...insumos(),
      truncamentos: {
        cadastros: false,
        cadastrosConsolidados: false,
        consolidacao: false,
        processos: false,
        julgamentos: true
      }
    });
    expect(busca.coberturaCompleta).toBe(false);
    expect(busca.requerRevisaoManual).toBe(true);
    expect(busca.avisos.join(" ")).toContain("limites tecnicos");
  });

  it("redige CPF/CNPJ eventualmente armazenado no preview do nome", () => {
    const busca = svc.montarBuscaAmpliada({
      nomeBusca: "Empresa Legada",
      variantesGeradas: [],
      cadastro: [cadastro({ codPessoa: 1, nome: "Empresa 123.456.789-09 99.970.013/0001-50", matchPorNome: true })],
      links: [link(1, "TC/000011/2024")],
      consolidacao: null,
      ambiente: "mock"
    });
    const serialized = JSON.stringify(busca.processos);
    expect(serialized).not.toContain("123.456.789-09");
    expect(serialized).not.toContain("99.970.013/0001-50");
    expect(serialized).toContain("[cpf]");
    expect(serialized).toContain("[cnpj]");
  });
});

describe("caso de validacao obrigatorio — Fundacao Dorina Nowill (mock)", () => {
  it("busca ampliada por CNPJ + nome encontra os 37 processos (36 na busca simples)", async () => {
    const { busca } = await svc.executarBuscaAmpliadaPj({
      cnpj: "99970021000105",
      nome: "FUNDACAO DORINA NOWILL PARA CEGOS"
    });
    expect(busca.versaoRegraBusca).toBe(svc.PJ_BUSCA_AMPLIADA_RULE_VERSION);
    expect(busca.totalProcessosUnicos).toBe(37);
    expect(busca.totalProcessosBuscaSimples).toBe(36);
    expect(busca.fontesMatch.porAbreviacao).toBe(1);
    expect(busca.usouAbreviacoes).toBe(true);
    expect(busca.requerRevisaoManual).toBe(true);
    expect(busca.variantesNomeGeradas).toContain("FUNDACAO DORINA NOWILL P/ CEGOS");
  });

  it("busca com nome ja abreviado ('p/') tambem alcanca os 37", async () => {
    const { busca } = await svc.executarBuscaAmpliadaPj({
      cnpj: null,
      nome: "FUNDACAO DORINA NOWILL P/ CEGOS"
    });
    expect(busca.totalProcessosUnicos).toBe(37);
  });

  it("busca somente por CNPJ alcanca os 37 via consolidacao de pessoas", async () => {
    const { busca } = await svc.executarBuscaAmpliadaPj({ cnpj: "99970021000105", nome: null });
    expect(busca.fontesMatch.porCnpj).toBe(6);
    expect(busca.fontesMatch.porConsolidacao).toBe(37);
    expect(busca.fontesMatch.porPessoaPrincipal).toBe(6);
    expect(busca.fontesMatch.porPessoaSubstituida).toBe(31);
    expect(busca.totalProcessosUnicos).toBe(37);
    expect(busca.usouConsolidacaoPessoas).toBe(true);
  });
});
