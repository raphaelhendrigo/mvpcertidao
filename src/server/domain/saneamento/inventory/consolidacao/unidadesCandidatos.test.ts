/**
 * Testes das UNIDADES do cenario exploratorio.
 *
 * O defeito que este modulo existe para impedir e o da V5: somar processos com
 * pares. Nenhuma checagem numerica o pegava, porque as duas parcelas estavam
 * certas. Aqui os testes verificam a propriedade que realmente importa - cada
 * medida declara unidade e universo, e universos diferentes nunca se somam.
 */
import { describe, expect, it } from "vitest";

import {
  AVISO_CENARIO,
  NOME_CENARIO,
  conferirReconciliacao,
  medirUniversos,
  type EntradaUniversos
} from "./unidadesCandidatos";

/**
 * Cenario minimo com as tres unidades DIFERENTES entre si, de proposito: se
 * processos, pares e linhas tivessem o mesmo valor, um teste passaria mesmo com
 * os universos trocados.
 */
function cenario(): EntradaUniversos {
  return {
    // 4 processos diretos; 3 candidatos, dos quais 2 nao sao diretos.
    processosDiretos: new Set(["TC/1/2020", "TC/2/2020", "TC/3/2020", "TC/4/2020"]),
    processosCandidatos: new Set(["TC/4/2020", "TC/5/2020", "TC/6/2020"]),
    // 5 pares diretos; 4 candidatos, dos quais 3 novos e 1 sobreposto.
    paresDiretos: new Set(["A|TC/1/2020", "A|TC/2/2020", "B|TC/2/2020", "A|TC/3/2020", "A|TC/4/2020"]),
    paresCandidatos: new Set(["B|TC/4/2020", "B|TC/5/2020", "B|TC/6/2020", "A|TC/4/2020"]),
    paresNovos: new Set(["B|TC/4/2020", "B|TC/5/2020", "B|TC/6/2020"]),
    paresSobrepostos: new Set(["A|TC/4/2020"]),
    linhasCandidatas: 7,
    linhasMarcadasNovas: 5,
    linhasMarcadasSobrepostas: 2
  };
}

describe("medirUniversos", () => {
  it("mede os tres universos em separado, com valores diferentes entre si", () => {
    const { valores } = medirUniversos(cenario());

    expect(valores.processosDiretos).toBe(4);
    expect(valores.processosCandidatos).toBe(3);
    expect(valores.paresDiretos).toBe(5);
    expect(valores.paresCandidatos).toBe(4);
    expect(valores.linhasCandidatas).toBe(7);

    // Nenhum par de universos coincide: o teste nao passaria por acaso.
    expect(new Set([valores.processosDiretos, valores.paresDiretos, valores.linhasCandidatas]).size).toBe(3);
  });

  it("conta como acrescimo REAL so o processo que o vinculo direto nao alcanca", () => {
    const { valores } = medirUniversos(cenario());

    // TC/4/2020 e candidato E direto: nao e acrescimo.
    expect(valores.processosCandidatosAusentes).toBe(2);
    expect(valores.processosNoCenario).toBe(6);
  });

  it("faz UNIAO dentro do universo, nunca soma entre universos", () => {
    const { valores } = medirUniversos(cenario());

    // Uniao: diretos + ausentes, dentro do mesmo universo.
    expect(valores.processosDiretos + valores.processosCandidatosAusentes).toBe(valores.processosNoCenario);
    expect(valores.paresDiretos + valores.paresNovos).toBe(valores.paresNoCenario);

    // O numero que a V5 imprimiu - processos diretos somados com pares novos -
    // nao e nenhuma das duas medidas do cenario: cada uma e uniao no seu proprio
    // universo. (4 + 3 = 7; o cenario vale 6 em processos e 8 em pares.)
    const somaProibida = valores.processosDiretos + valores.paresNovos;
    expect(valores.processosNoCenario).not.toBe(somaProibida);
    expect(valores.paresNoCenario).not.toBe(somaProibida);
  });

  it("produz incrementos DIFERENTES por universo", () => {
    const { valores } = medirUniversos(cenario());

    // 2/4 = 50% em processos; 3/5 = 60% em pares.
    expect(valores.incrementoProcessosPercentual).toBe(50);
    expect(valores.incrementoParesPercentual).toBe(60);
    expect(valores.incrementoProcessosPercentual).not.toBe(valores.incrementoParesPercentual);
  });

  it("declara unidade e universo em TODA medida", () => {
    const { medidas } = medirUniversos(cenario());

    expect(medidas.length).toBeGreaterThan(0);
    for (const m of medidas) {
      expect(m.unidade.trim()).not.toBe("");
      expect(m.universo.trim()).not.toBe("");
      expect(m.observacao.trim()).not.toBe("");
    }
  });

  it("nao usa o vocabulario aposentado de 'cobertura'", () => {
    const { medidas } = medirUniversos(cenario());

    expect(NOME_CENARIO).toBe("cenario_exploratorio_relacoes_nao_homologadas");
    for (const m of medidas) {
      expect(m.nome).not.toContain("cobertura_ampliada");
    }
    expect(AVISO_CENARIO).toContain("NAO homologadas");
  });

  it("nao divide por zero quando nao ha vinculo direto", () => {
    const vazio: EntradaUniversos = {
      processosDiretos: new Set(),
      processosCandidatos: new Set(),
      paresDiretos: new Set(),
      paresCandidatos: new Set(),
      paresNovos: new Set(),
      paresSobrepostos: new Set(),
      linhasCandidatas: 0,
      linhasMarcadasNovas: 0,
      linhasMarcadasSobrepostas: 0
    };

    const { valores } = medirUniversos(vazio);
    expect(valores.incrementoProcessosPercentual).toBe(0);
    expect(valores.incrementoParesPercentual).toBe(0);
  });
});

describe("conferirReconciliacao", () => {
  it("fecha por igualdade quando cada linha ausente esta explicada", () => {
    const r = conferirReconciliacao({
      censoBruto: 6030,
      exclusoesDocumentais: 0,
      exclusoesEstruturais: 0,
      duplicidades: 49,
      linhasExportadas: 5981,
      detalhe: { semPessoaOrigemNoUniverso: 0, semPessoaRelacionada: 0, processoInexistente: 0, processoVazio: 0 }
    });

    expect(r.fecha).toBe(true);
    expect(r.soma).toBe(6030);
  });

  it("REPROVA a perda silenciosa que a desigualdade aceitaria", () => {
    // 10 linhas somem sem explicacao. `exportadas <= bruto` continua verdadeiro:
    // e por isso que a checagem e por igualdade.
    const r = conferirReconciliacao({
      censoBruto: 6030,
      exclusoesDocumentais: 0,
      exclusoesEstruturais: 0,
      duplicidades: 49,
      linhasExportadas: 5971,
      detalhe: { semPessoaOrigemNoUniverso: 0, semPessoaRelacionada: 0, processoInexistente: 0, processoVazio: 0 }
    });

    // A desigualdade que NAO serve: 5971 <= 6030 e verdadeira mesmo com perda.
    expect(5971).toBeLessThanOrEqual(6030);
    expect(r.fecha).toBe(false);
    expect(r.soma).toBe(6020);
  });

  it("REPROVA tambem a linha a mais, nao so a linha a menos", () => {
    const r = conferirReconciliacao({
      censoBruto: 6030,
      exclusoesDocumentais: 0,
      exclusoesEstruturais: 0,
      duplicidades: 49,
      linhasExportadas: 5990,
      detalhe: { semPessoaOrigemNoUniverso: 0, semPessoaRelacionada: 0, processoInexistente: 0, processoVazio: 0 }
    });

    expect(r.fecha).toBe(false);
    expect(r.soma).toBeGreaterThan(6030);
  });
});
