/**
 * Testes do bloco processual do inventario de CNPJs.
 *
 * O que se protege aqui e a HONESTIDADE dos numeros: o grao de seis componentes,
 * a diferenca entre "consultei e nao achei" e "nao consultei", e a impossibilidade
 * de um agregado divergir do detalhe sem que a validacao acuse.
 */

import { describe, expect, it } from "vitest";
import type { VinculoProcessualRow } from "../../cnpjInventoryRepository";
import { identificadorObrigatorio } from "../identificadores";
import { agregarProcessos, chaveDoGrao, formatarNumeroProcesso } from "./processosAggregator";
import {
  COLUNAS_AGREGADO_PROCESSUAL,
  COLUNAS_PROCESSOS,
  construirAgregadoProcessual,
  construirLinhaProcesso
} from "./processosSheetBuilder";
import { validarProcessos } from "./processosValidator";

const CNPJ_A = "11222333000181";
const CNPJ_B = "99888777000199";

/**
 * FIXTURE de vinculo processual.
 *
 * `codProcesso` e `codProtocolo` passam pelo construtor REAL de identificadores
 * em vez de um cast: a marca nominal existe justamente para impedir que um
 * `cod_processo` vire numero, e um cast no teste desligaria a protecao no unico
 * lugar onde ela seria exercitada.
 */
function vinculo(
  overrides: Omit<Partial<VinculoProcessualRow>, "codProcesso"> & { codPessoa: number; codProcesso: string }
): VinculoProcessualRow {
  const { codProcesso, ...resto } = overrides;
  return {
    numeroProcesso: 100,
    anoProcesso: 2022,
    codProtocolo: identificadorObrigatorio<"ProtocoloId">("4000", "cod_protocolo"),
    interessadoPrincipal: 1,
    codTipoInteressado: 3,
    codTipoQualificacao: 7,
    tipoProcessoNome: "TOMADA DE CONTAS",
    tipoProcessoSigla: "TC",
    codSituacaoProcesso: 2,
    codTipoProcesso: 7,
    dataAutuacao: new Date("2022-05-10T00:00:00.000Z"),
    ...resto,
    codProcesso: identificadorObrigatorio<"ProcessoId">(codProcesso, "cod_processo")
  };
}

const mapa = (entradas: Array<[number, string[]]>): Map<number, ReadonlySet<string>> =>
  new Map(entradas.map(([cod, cnpjs]) => [cod, new Set(cnpjs)]));

/**
 * Entrada COMPLETA da validacao, com censo e reconciliacao que fecham.
 *
 * A partir da V4 essas informacoes deixaram de ser opcionais: uma checagem que
 * so roda quando alguem lembra de passar o parametro nao protege ninguem. O
 * helper monta o cenario feliz; cada teste quebra um pedaco de proposito.
 */
function entradaCompleta(
  resultado: ReturnType<typeof agregarProcessos>,
  ajustes: Partial<Parameters<typeof validarProcessos>[0]> = {}
): Parameters<typeof validarProcessos>[0] {
  const linhas = ajustes.linhas ?? resultado.linhas;
  return {
    linhas,
    porCnpj: resultado.porCnpj,
    cnpjsDaAbaPrincipal: new Set([CNPJ_A]),
    codPessoasConsultados: new Set([1, 2]),
    censoVinculosProcessuais: 71_762,
    reconciliacao: {
      censoBruto: linhas.length + 10,
      censoElegivel: linhas.length,
      duplicadasNoGrao: 0,
      documentosComProcessoBruto: resultado.porCnpj.size + 2,
      documentosInvalidosComVinculo: 2
    },
    tipoSqlCodProcesso: { tipo: "varchar", tamanho: 20 },
    colunasTotalmenteVazias: [],
    anoMinimoDeclarado: 1986,
    ...ajustes
  };
}

describe("agregarProcessos — o grao de seis componentes", () => {
  it("NAO deduplica o mesmo processo quando o papel muda", () => {
    const resultado = agregarProcessos(
      [
        vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022", codTipoInteressado: 3 }),
        vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022", codTipoInteressado: 4 })
      ],
      mapa([[1, [CNPJ_A]]])
    );

    expect(resultado.linhas).toHaveLength(2);
    expect(resultado.duplicadasNoGrao).toBe(0);
    const agregado = resultado.porCnpj.get(CNPJ_A)!;
    expect(agregado.linhasNoGrao).toBe(2);
    // Duas linhas, UM processo, UM vinculo pessoa-processo.
    expect(agregado.processosDistintos).toBe(1);
    expect(agregado.vinculosPessoaProcesso).toBe(1);
  });

  it("deduplica quando os SEIS componentes coincidem", () => {
    const identico = vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022" });
    const resultado = agregarProcessos([identico, { ...identico }], mapa([[1, [CNPJ_A]]]));
    expect(resultado.linhas).toHaveLength(1);
    expect(resultado.duplicadasNoGrao).toBe(1);
  });

  it("trata papel nulo como componente proprio, sem colidir com papel preenchido", () => {
    const resultado = agregarProcessos(
      [
        vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022", codTipoInteressado: null }),
        vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022", codTipoInteressado: 3 })
      ],
      mapa([[1, [CNPJ_A]]])
    );
    expect(resultado.linhas).toHaveLength(2);
  });

  it("soma cadastros distintos sob o mesmo CNPJ", () => {
    const resultado = agregarProcessos(
      [vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022" }), vinculo({ codPessoa: 2, codProcesso: "TC/000901/2019" })],
      mapa([
        [1, [CNPJ_A]],
        [2, [CNPJ_A]]
      ])
    );
    const agregado = resultado.porCnpj.get(CNPJ_A)!;
    expect(agregado.codPessoasComProcesso).toBe(2);
    expect(agregado.processosDistintos).toBe(2);
    expect(resultado.totais.cnpjsComProcesso).toBe(1);
  });

  it("ignora cod_pessoa sem CNPJ associado em vez de criar chave vazia", () => {
    const resultado = agregarProcessos([vinculo({ codPessoa: 99, codProcesso: "TC/000900/2022" })], mapa([[1, [CNPJ_A]]]));
    expect(resultado.linhas).toHaveLength(0);
    expect(resultado.porCnpj.size).toBe(0);
  });

  it("marca como NAO AVALIAVEL o vinculo sem par em etce.processo", () => {
    const resultado = agregarProcessos(
      [vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022", numeroProcesso: null, anoProcesso: null })],
      mapa([[1, [CNPJ_A]]])
    );
    expect(resultado.porCnpj.get(CNPJ_A)!.vinculosNaoAvaliaveis).toBe(1);
    // A linha continua existindo: o vinculo e um fato, mesmo sem o processo.
    expect(resultado.linhas).toHaveLength(1);
  });

  it("calcula faixa de anos ignorando nulos, sem inventar limite", () => {
    const resultado = agregarProcessos(
      [
        vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022", anoProcesso: 2019 }),
        vinculo({ codPessoa: 1, codProcesso: "TC/000901/2019", anoProcesso: null }),
        vinculo({ codPessoa: 1, codProcesso: "TC/000902/2026", anoProcesso: 2026 })
      ],
      mapa([[1, [CNPJ_A]]])
    );
    const agregado = resultado.porCnpj.get(CNPJ_A)!;
    expect(agregado.anoPrimeiroProcesso).toBe(2019);
    expect(agregado.anoUltimoProcesso).toBe(2026);
  });

  it("produz ordenacao deterministica (execucao reproduzivel)", () => {
    const entrada = [
      vinculo({ codPessoa: 2, codProcesso: "TC/000901/2019" }),
      vinculo({ codPessoa: 1, codProcesso: "TC/000902/2026" }),
      vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022" })
    ];
    const primeira = agregarProcessos(entrada, mapa([[1, [CNPJ_A]], [2, [CNPJ_A]]])).linhas.map(chaveDoGrao);
    const segunda = agregarProcessos([...entrada].reverse(), mapa([[1, [CNPJ_A]], [2, [CNPJ_A]]])).linhas.map(chaveDoGrao);
    expect(primeira).toEqual(segunda);
  });

  it("preserva cod_processo como TEXTO — o formato real e SS/NNNNNN/AAAA", () => {
    // Defeito real corrigido: a coluna foi modelada como inteiro e `Number()`
    // devolvia NaN em toda linha. Como `Set` trata NaN como igual a NaN, a
    // contagem de processos distintos virou 1 sem erro nenhum.
    const resultado = agregarProcessos(
      [
        vinculo({ codPessoa: 1, codProcesso: "TC/010885/2017" }),
        vinculo({ codPessoa: 1, codProcesso: "AC/000042/2021" }),
        vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022" })
      ],
      mapa([[1, [CNPJ_A]]])
    );
    expect(resultado.totais.processosDistintos).toBe(3);
    expect(resultado.porCnpj.get(CNPJ_A)!.processosDistintos).toBe(3);
    for (const linha of resultado.linhas) {
      expect(typeof linha.codProcesso).toBe("string");
      expect(Number.isNaN(Number(linha.codProcesso))).toBe(true);
    }
  });

  it("nao atribui vinculo ao CNPJ de outro cadastro", () => {
    const resultado = agregarProcessos(
      [vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022" })],
      mapa([
        [1, [CNPJ_A]],
        [2, [CNPJ_B]]
      ])
    );
    expect(resultado.porCnpj.has(CNPJ_B)).toBe(false);
  });
});

describe("formatarNumeroProcesso", () => {
  it("formata NNNNNN/AAAA", () => {
    expect(formatarNumeroProcesso(77, 2019)).toBe("000077/2019");
  });

  it("devolve null em vez de inventar quando falta numero ou ano", () => {
    expect(formatarNumeroProcesso(null, 2019)).toBeNull();
    expect(formatarNumeroProcesso(77, null)).toBeNull();
  });
});

describe("construirAgregadoProcessual — os tres significados do vazio", () => {
  it("consultado e sem resultado => 0 com o codigo SEM PROCESSO", () => {
    const linha = construirAgregadoProcessual(undefined, { consultado: true });
    expect(linha.quantidade_processos_distintos).toBe(0);
    expect(linha.status_processual).toBe("SEM PROCESSO LOCALIZADO NA FONTE CONSULTADA");
    expect(String(linha.motivos_revisao_processual)).toMatch(/NAO comprova ausencia/i);
  });

  it("NAO consultado => quantidade nula e NAO APLICAVEL, nunca 0", () => {
    const linha = construirAgregadoProcessual(undefined, { consultado: false });
    expect(linha.quantidade_processos_distintos).toBeNull();
    expect(linha.status_processual).toBe("NAO APLICAVEL");
  });

  it("os dois cenarios de vazio produzem textos DIFERENTES", () => {
    const semResultado = construirAgregadoProcessual(undefined, { consultado: true });
    const naoConsultado = construirAgregadoProcessual(undefined, { consultado: false });
    expect(semResultado.status_processual).not.toBe(naoConsultado.status_processual);
    expect(semResultado.cobertura_processual).not.toBe(naoConsultado.cobertura_processual);
  });

  it("declara a cobertura parcial sempre que ha resultado", () => {
    const resultado = agregarProcessos([vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022" })], mapa([[1, [CNPJ_A]]]));
    const linha = construirAgregadoProcessual(resultado.porCnpj.get(CNPJ_A));
    expect(String(linha.cobertura_processual)).toMatch(/PARCIAL/);
    expect(String(linha.cobertura_processual)).toMatch(/consolidacao NAO implementada/i);
  });

  it("entrega exatamente as chaves declaradas no catalogo de colunas", () => {
    const chaves = Object.keys(construirAgregadoProcessual(undefined));
    expect(chaves.sort()).toEqual(COLUNAS_AGREGADO_PROCESSUAL.map((c) => c.key).sort());
    // Cabecalho e chave iguais: divergencia silenciosa fica impossivel.
    for (const coluna of COLUNAS_AGREGADO_PROCESSUAL) expect(coluna.header).toBe(coluna.key);
  });
});

describe("construirLinhaProcesso", () => {
  const base = agregarProcessos([vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022" })], mapa([[1, [CNPJ_A]]])).linhas[0]!;

  it("entrega exatamente as chaves declaradas no catalogo da aba", () => {
    const chaves = Object.keys(construirLinhaProcesso(base, "EMPRESA X", "VALIDO"));
    expect(chaves.sort()).toEqual(COLUNAS_PROCESSOS.map((c) => c.key).sort());
  });

  it("mantem a data TIPADA e explica a ausencia na coluna de status", () => {
    const comData = construirLinhaProcesso(base, "EMPRESA X", "VALIDO");
    expect(comData.data_autuacao).toBeInstanceOf(Date);
    expect(comData.data_autuacao_status).toMatch(/^OK/);

    const semData = construirLinhaProcesso({ ...base, dataAutuacao: null }, "EMPRESA X", "VALIDO");
    expect(semData.data_autuacao).toBeNull();
    expect(semData.data_autuacao_status).toBe("NAO INFORMADO NO CADASTRO");
  });

  it("so deixa vazia a celula cujo vazio esta declarado e explicado por outra coluna", () => {
    const linha = construirLinhaProcesso(
      {
        ...base,
        descricaoTipoProcesso: null,
        siglaTipoProcesso: null,
        situacaoProcessual: null,
        tipoInteressado: null,
        qualificacaoInteressado: null,
        numeroProcesso: null,
        anoProcesso: null,
        codProtocolo: null,
        dataAutuacao: null,
        interessadoPrincipal: null
      },
      null,
      "VALIDO"
    );
    const porChave = new Map(COLUNAS_PROCESSOS.map((c) => [c.key, c]));

    for (const [chave, valor] of Object.entries(linha)) {
      const coluna = porChave.get(chave)!;
      if (valor !== null && valor !== "") continue;
      // Vazio permitido apenas se a coluna declarar QUEM explica o vazio...
      expect(coluna.vazioExplicadoPor, `coluna ${chave} ficou vazia sem declarar explicacao`).toBeTruthy();
      // ...e se essa outra coluna existir e estiver, ela sim, preenchida.
      const explicacao = linha[coluna.vazioExplicadoPor!];
      expect(porChave.has(coluna.vazioExplicadoPor!), `${coluna.vazioExplicadoPor} nao existe na aba`).toBe(true);
      expect(explicacao, `explicacao de ${chave} tambem vazia`).toBeTruthy();
    }
  });

  it("toda coluna que declara vazioExplicadoPor aponta para coluna existente", () => {
    const chaves = new Set([...COLUNAS_PROCESSOS, ...COLUNAS_AGREGADO_PROCESSUAL].map((c) => c.key));
    for (const coluna of [...COLUNAS_PROCESSOS, ...COLUNAS_AGREGADO_PROCESSUAL]) {
      if (!coluna.vazioExplicadoPor) continue;
      expect(chaves.has(coluna.vazioExplicadoPor), `${coluna.key} aponta para ${coluna.vazioExplicadoPor}`).toBe(true);
    }
  });

  it("marca a origem via consolidacao como NAO APLICAVEL nesta versao", () => {
    const linha = construirLinhaProcesso(base, "EMPRESA X", "VALIDO");
    expect(linha.vinculo_direto_ou_consolidado).toBe("DIRETO");
    expect(linha.cod_grupo_consolidacao).toBe("NAO APLICAVEL");
  });

  it("nao homologa a semantica dos codigos de dominio", () => {
    const linha = construirLinhaProcesso(base, "EMPRESA X", "VALIDO");
    expect(String(linha.tipo_interessado)).toContain("PENDENTE DE HOMOLOGACAO");
    expect(String(linha.situacao_processual)).toContain("PENDENTE DE HOMOLOGACAO");
    expect(String(linha.semantica_homologada)).toMatch(/^NAO/);
  });
});

describe("validarProcessos", () => {
  const cenario = () =>
    agregarProcessos(
      [
        vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022", codTipoInteressado: 3 }),
        vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022", codTipoInteressado: 4 }),
        vinculo({ codPessoa: 2, codProcesso: "TC/000901/2019" })
      ],
      mapa([
        [1, [CNPJ_A]],
        [2, [CNPJ_A]]
      ])
    );

  it("aprova as checagens bloqueantes num cenario consistente", () => {
    const resultado = cenario();
    const validacao = validarProcessos(entradaCompleta(resultado));
    expect(validacao.bloqueios).toBe(0);
    expect(validacao.verificacoes.find((v) => v.id === "PROC-10")?.aprovada).toBe(true);
  });

  it("acusa agregado que nao fecha com o detalhe", () => {
    const resultado = cenario();
    resultado.porCnpj.get(CNPJ_A)!.processosDistintos = 99;
    const validacao = validarProcessos(entradaCompleta(resultado));
    expect(validacao.bloqueios).toBeGreaterThan(0);
    expect(validacao.verificacoes.find((v) => v.id === "PROC-04")?.aprovada).toBe(false);
  });

  it("acusa CNPJ orfao, sem par na aba principal", () => {
    const resultado = cenario();
    const validacao = validarProcessos(entradaCompleta(resultado, { cnpjsDaAbaPrincipal: new Set([CNPJ_B]) }));
    expect(validacao.verificacoes.find((v) => v.id === "PROC-05")?.aprovada).toBe(false);
  });

  it("acusa linha referente a cod_pessoa fora do conjunto consultado", () => {
    const resultado = cenario();
    const validacao = validarProcessos(entradaCompleta(resultado, { codPessoasConsultados: new Set([1]) }));
    expect(validacao.verificacoes.find((v) => v.id === "PROC-06")?.aprovada).toBe(false);
  });

  it("acusa extrapolacao acima do censo COUNT_BIG", () => {
    const resultado = cenario();
    const validacao = validarProcessos(entradaCompleta(resultado, { censoVinculosProcessuais: 1 }));
    expect(validacao.verificacoes.find((v) => v.id === "PROC-10")?.aprovada).toBe(false);
  });

  it("sem censo medido, PROC-10 BLOQUEIA em vez de virar pendencia tolerada", () => {
    // Ate a V3 esta checagem ficava como ATENCAO "pendente" e nunca rodava — foi
    // justamente a ausencia de referencia externa que deixou passar a chave
    // destruida. Agora a falta do censo impede o artefato.
    const resultado = cenario();
    const validacao = validarProcessos(entradaCompleta(resultado, { censoVinculosProcessuais: undefined }));
    const proc10 = validacao.verificacoes.find((v) => v.id === "PROC-10")!;
    expect(proc10.aprovada).toBe(false);
    expect(proc10.severidade).toBe("BLOQUEIA");
    expect(validacao.bloqueios).toBeGreaterThan(0);
  });

  it("BLOQUEIA quando a equacao censo_bruto = excluidas + elegiveis nao fecha", () => {
    const resultado = cenario();
    const validacao = validarProcessos(
      entradaCompleta(resultado, {
        reconciliacao: {
          censoBruto: 100,
          censoElegivel: 200, // elegivel maior que o bruto: impossivel
          duplicadasNoGrao: 0,
          documentosComProcessoBruto: resultado.porCnpj.size + 2,
          documentosInvalidosComVinculo: 2
        }
      })
    );
    expect(validacao.verificacoes.find((v) => v.id === "PROC-16")?.aprovada).toBe(false);
    expect(validacao.bloqueios).toBeGreaterThan(0);
  });

  it("BLOQUEIA quando elegiveis != duplicidades + exportadas", () => {
    const resultado = cenario();
    const validacao = validarProcessos(
      entradaCompleta(resultado, {
        reconciliacao: {
          censoBruto: 50,
          censoElegivel: 40,
          duplicadasNoGrao: 0, // 40 != 0 + 3
          documentosComProcessoBruto: resultado.porCnpj.size + 2,
          documentosInvalidosComVinculo: 2
        }
      })
    );
    expect(validacao.verificacoes.find((v) => v.id === "PROC-17")?.aprovada).toBe(false);
  });

  it("BLOQUEIA quando cod_processo nao e textual no catalogo do SQL Server", () => {
    const resultado = cenario();
    const validacao = validarProcessos(entradaCompleta(resultado, { tipoSqlCodProcesso: { tipo: "int", tamanho: null } }));
    expect(validacao.verificacoes.find((v) => v.id === "PROC-15")?.aprovada).toBe(false);
    expect(validacao.bloqueios).toBeGreaterThan(0);
  });

  it("BLOQUEIA coluna 100% vazia sem status explicito", () => {
    const resultado = cenario();
    const validacao = validarProcessos(entradaCompleta(resultado, { colunasTotalmenteVazias: ["cod_tipo_processo"] }));
    expect(validacao.verificacoes.find((v) => v.id === "PROC-19")?.aprovada).toBe(false);
  });

  it("PROC-21 sinaliza outliers temporais sem descartar registro", () => {
    const resultado = agregarProcessos(
      [
        vinculo({ codPessoa: 1, codProcesso: "TC/000001/1982", anoProcesso: 1982 }),
        vinculo({ codPessoa: 1, codProcesso: "TC/000002/2020", anoProcesso: 2020 })
      ],
      mapa([[1, [CNPJ_A]]])
    );
    const validacao = validarProcessos(
      entradaCompleta(resultado, { codPessoasConsultados: new Set([1]), anoMinimoDeclarado: 1986 })
    );
    const proc21 = validacao.verificacoes.find((v) => v.id === "PROC-21")!;
    expect(proc21.severidade).toBe("ATENCAO");
    expect(proc21.aprovada).toBe(false);
    expect(proc21.detalhe).toContain("outliers=1");
    expect(proc21.detalhe).toMatch(/PRESERVADOS/);
    // O registro continua na saida: sinalizar nao e descartar.
    expect(resultado.linhas).toHaveLength(2);
  });

  it("PROC-20 declara a auditoria externa como pendencia, nunca como aprovada", () => {
    const resultado = cenario();
    const validacao = validarProcessos(entradaCompleta(resultado));
    const proc20 = validacao.verificacoes.find((v) => v.id === "PROC-20")!;
    expect(proc20.aprovada).toBe(false);
    expect(proc20.severidade).toBe("ATENCAO");
    expect(proc20.detalhe).toContain("inventario:auditar:v6");
  });

  it("acusa quebra da ordenacao deterministica", () => {
    const resultado = cenario();
    const validacao = validarProcessos(entradaCompleta(resultado, { linhas: [...resultado.linhas].reverse() }));
    expect(validacao.verificacoes.find((v) => v.id === "PROC-11")?.aprovada).toBe(false);
  });

  it("BLOQUEIA identificador de processo destruido por conversao de tipo", () => {
    const resultado = cenario();
    // Simula exatamente o defeito encontrado em producao: `Number()` aplicado a
    // um identificador textual.
    for (const linha of resultado.linhas) linha.codProcesso = String(Number(linha.codProcesso));
    const validacao = validarProcessos(entradaCompleta(resultado));
    expect(validacao.verificacoes.find((v) => v.id === "PROC-13")?.aprovada).toBe(false);
    expect(validacao.bloqueios).toBeGreaterThan(0);
  });

  it("BLOQUEIA colapso de cardinalidade em volume relevante", () => {
    const linhas = Array.from({ length: 150 }, (_, i) =>
      vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022", codTipoInteressado: i })
    );
    const resultado = agregarProcessos(linhas, mapa([[1, [CNPJ_A]]]));
    const validacao = validarProcessos(entradaCompleta(resultado, { codPessoasConsultados: new Set([1]) }));
    expect(validacao.verificacoes.find((v) => v.id === "PROC-14")?.aprovada).toBe(false);
  });

  it("nenhum detalhe de checagem expoe CNPJ, nome, processo ou protocolo", () => {
    const resultado = cenario();
    const validacao = validarProcessos(entradaCompleta(resultado));
    for (const v of validacao.verificacoes) {
      expect(v.detalhe).not.toContain(CNPJ_A);
      expect(v.detalhe).not.toMatch(/\b\d{14}\b/);
      expect(v.detalhe).not.toMatch(/\b\d{11}\b/);
    }
  });
});
