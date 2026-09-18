/**
 * INDICADORES — testes do módulo puro.
 *
 * O que se protege aqui não é a aritmética: é a recusa de afirmar qualidade sem
 * medida. Denominador zero vira "não calculável"; escalonamento não entra na
 * taxa de divergência; e nenhuma função deste módulo produz acurácia ou
 * produtividade, porque não há amostra que as sustente.
 */

import { describe, expect, it } from "vitest";
import { montarPainel, razao, resumirDeteccao, type EntradaIndicadores } from "./indicadores";

const ENTRADA_BASE: EntradaIndicadores = {
  fila: "OPERACAO",
  porEstado: [
    { estado: "NOVO", total: 4 },
    { estado: "AGUARDANDO_CONFERENCIA", total: 3 },
    { estado: "DIVERGENTE", total: 2 },
    { estado: "VALIDADO", total: 1 },
    { estado: "PUBLICADO_NA_CAMADA_CURADA", total: 5 }
  ],
  porAssunto: [{ assunto: "MESMO_CNPJ_VARIOS_CADASTROS", total: 15 }],
  minhaFila: 2,
  filaDisponivel: 6,
  divergenciaReal: 1,
  escalonamento: 1,
  idadeMaximaHorasPorEstado: [{ estado: "NOVO", horas: 72 }],
  decisoesUltimos7Dias: 20,
  reaberturasUltimos7Dias: 1,
  publicacoesUltimos7Dias: 5,
  casosQueChegaramAValidado: 6,
  casosPublicados: 5
};

function indicador(painel: ReturnType<typeof montarPainel>, chave: string) {
  const achado = painel.indicadores.find((i) => i.chave === chave);
  if (!achado) throw new Error(`indicador ${chave} nao existe`);
  return achado;
}

describe("razao", () => {
  it("denominador zero e NAO CALCULAVEL, e nao 100%", () => {
    const r = razao(0, 0, "casos em aberto");
    expect(r.calculavel).toBe(false);
    if (!r.calculavel) expect(r.motivo).toMatch(/seria inventado/i);
  });

  it("denominador zero com numerador positivo tambem e nao calculavel", () => {
    expect(razao(5, 0, "x").calculavel).toBe(false);
  });

  it("contagem negativa nao vira percentual", () => {
    expect(razao(-1, 10, "x").calculavel).toBe(false);
  });

  it("caso normal calcula", () => {
    const r = razao(3, 4, "x");
    expect(r.calculavel).toBe(true);
    if (r.calculavel) expect(r.valor).toBeCloseTo(0.75);
  });
});

describe("painel", () => {
  it("divergencia real e escalonamento sao indicadores SEPARADOS", () => {
    const painel = montarPainel(ENTRADA_BASE);
    expect(indicador(painel, "divergencia-real").valor).toBe(1);
    expect(indicador(painel, "escalonamento").valor).toBe(1);
    // Nenhum indicador soma os dois: seriam dois casos "em conflito" onde ha um.
    const somaIndevida = painel.indicadores.find((i) => i.valor === 2 && i.chave.includes("diverg"));
    expect(somaIndevida).toBeUndefined();
  });

  it("o escalonamento e descrito como pedido de apoio, nao como conflito", () => {
    const painel = montarPainel(ENTRADA_BASE);
    expect(indicador(painel, "escalonamento").significado).toMatch(/nao e conflito/i);
  });

  it("fila vazia avisa que nada foi DETECTADO, e nao que nada existe", () => {
    const painel = montarPainel({ ...ENTRADA_BASE, porEstado: [] });
    expect(painel.avisos.join(" ")).toMatch(/nenhum caso foi detectado/i);
  });

  it("instalacao sem nenhum caso nao produz percentual nenhum", () => {
    // Zera TUDO, inclusive o que vem da trilha: os denominadores de
    // "reaberturas sobre publicacoes" e "publicados sobre validados" nao saem
    // da foto da fila, e sim do historico — uma fila vazia hoje nao os zera.
    const painel = montarPainel({
      ...ENTRADA_BASE,
      porEstado: [],
      porAssunto: [],
      minhaFila: 0,
      filaDisponivel: 0,
      divergenciaReal: 0,
      escalonamento: 0,
      decisoesUltimos7Dias: 0,
      reaberturasUltimos7Dias: 0,
      publicacoesUltimos7Dias: 0,
      casosQueChegaramAValidado: 0,
      casosPublicados: 0
    });
    for (const i of painel.indicadores) {
      if (i.percentual !== null) expect(i.percentual.calculavel, i.chave).toBe(false);
    }
  });

  it("fila de treinamento e marcada, e o aviso diz que nao e operacao", () => {
    const painel = montarPainel({ ...ENTRADA_BASE, fila: "INVESTIGACAO_REGRA" });
    expect(painel.ehFilaDeTreinamento).toBe(true);
    expect(painel.avisos.join(" ")).toMatch(/NAO e a de operacao/i);
  });

  it("fila de operacao nao recebe o aviso de treinamento", () => {
    const painel = montarPainel(ENTRADA_BASE);
    expect(painel.ehFilaDeTreinamento).toBe(false);
    expect(painel.avisos.join(" ")).not.toMatch(/treinamento/i);
  });

  it("o denominador de 'publicados sobre validados' vem da TRILHA, nao do estado atual", () => {
    // 5 publicados de 6 que chegaram a VALIDADO. Se o denominador fosse o estado
    // atual (1 caso em VALIDADO), a taxa daria 500%.
    const painel = montarPainel(ENTRADA_BASE);
    const taxa = indicador(painel, "taxa-publicacao");
    expect(taxa.denominador).toBe(6);
    expect(taxa.percentual?.calculavel).toBe(true);
    if (taxa.percentual?.calculavel) expect(taxa.percentual.valor).toBeCloseTo(5 / 6);
  });

  it("nenhum indicador mede desempenho por pessoa", () => {
    const painel = montarPainel(ENTRADA_BASE);
    const suspeitos = painel.indicadores.filter((i) =>
      /acuracia|produtividade|ranking|por revisor|casos por hora/i.test(`${i.chave} ${i.rotulo}`)
    );
    expect(suspeitos).toEqual([]);
  });

  it("o volume de decisoes se declara como volume, nao como qualidade", () => {
    const painel = montarPainel(ENTRADA_BASE);
    expect(indicador(painel, "decisoes-7d").significado).toMatch(/NAO e indicador de qualidade/i);
  });

  it("reabertura sem publicacao no periodo nao vira percentual", () => {
    const painel = montarPainel({ ...ENTRADA_BASE, publicacoesUltimos7Dias: 0, reaberturasUltimos7Dias: 2 });
    expect(indicador(painel, "reaberturas-7d").percentual?.calculavel).toBe(false);
  });
});

describe("resumo da deteccao", () => {
  const ATUALIDADE_OK = {
    atualidadeSustentaConclusao: true,
    atualidadeExplicacao: "Fonte atualizada ha 2 h."
  };

  it("sem execucao, avisa que nada foi PROCURADO", () => {
    const r = resumirDeteccao({ ultimaExecucao: null, ...ATUALIDADE_OK });
    expect(r.cobertura.calculavel).toBe(false);
    expect(r.avisos.join(" ")).toMatch(/nada foi procurado/i);
  });

  it("execucao PARCIAL avisa em TEXTO que parte do recorte nao foi avaliada", () => {
    const r = resumirDeteccao({
      ultimaExecucao: {
        id: "e1",
        estado: "PARCIAL",
        escopo: "operacao:cnpj",
        modoFonte: "replica",
        encerradaEm: "2026-09-18T10:00:00.000Z",
        lidos: 400,
        detectados: 30,
        totalDeclarado: 1000
      },
      ...ATUALIDADE_OK
    });
    expect(r.avisos.join(" ")).toMatch(/parte do recorte nao foi avaliada/i);
    expect(r.cobertura.calculavel).toBe(true);
    if (r.cobertura.calculavel) expect(r.cobertura.valor).toBeCloseTo(0.4);
  });

  it("total nao declarado torna a cobertura nao calculavel", () => {
    const r = resumirDeteccao({
      ultimaExecucao: {
        id: "e1",
        estado: "CONCLUIDO",
        escopo: "operacao:cnpj",
        modoFonte: "replica",
        encerradaEm: null,
        lidos: 400,
        detectados: 30,
        totalDeclarado: null
      },
      ...ATUALIDADE_OK
    });
    expect(r.cobertura.calculavel).toBe(false);
  });

  it("modo demo avisa que os casos sao sinteticos", () => {
    const r = resumirDeteccao({
      ultimaExecucao: {
        id: "e1",
        estado: "CONCLUIDO",
        escopo: "treino:cnpj",
        modoFonte: "demo",
        encerradaEm: null,
        lidos: 6,
        detectados: 6,
        totalDeclarado: 6
      },
      ...ATUALIDADE_OK
    });
    expect(r.avisos.join(" ")).toMatch(/sinteticos/i);
  });

  it("atualidade insuficiente aparece como aviso, e nao como cor", () => {
    const r = resumirDeteccao({
      ultimaExecucao: {
        id: "e1",
        estado: "CONCLUIDO",
        escopo: "operacao:cnpj",
        modoFonte: "replica",
        encerradaEm: null,
        lidos: 10,
        detectados: 1,
        totalDeclarado: 10
      },
      atualidadeSustentaConclusao: false,
      atualidadeExplicacao: "Nao se sabe quando a fonte foi atualizada."
    });
    expect(r.avisos.join(" ")).toMatch(/Atualidade da fonte insuficiente/i);
  });
});
