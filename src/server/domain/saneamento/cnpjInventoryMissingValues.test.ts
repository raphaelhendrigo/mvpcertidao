/**
 * Testes do vocabulario de ausencia e dos lotes do inventario de CNPJs.
 *
 * O ponto central: celula vazia e `N/A` sao ambiguos. Cada codigo aqui responde a
 * uma pergunta DIFERENTE, e confundi-los faz o analista tomar a acao errada — a
 * pior delas sendo tratar "nao localizei" como "nao existe".
 */

import { describe, expect, it } from "vitest";
import {
  AUSENCIA,
  DICIONARIO_AUSENCIA,
  TEXTOS_AUSENCIA,
  dataOu,
  ehCodigoDeAusencia,
  listaOu,
  statusDeContagem,
  textoOu
} from "./cnpjInventoryMissingValues";
import { emLotes, RELACIONAMENTOS_UTILIZADOS } from "./cnpjInventoryRepository";

describe("vocabulario de ausencia", () => {
  it("nao usa 'N/A' em nenhum codigo (e ambiguo)", () => {
    for (const texto of TEXTOS_AUSENCIA) {
      expect(texto).not.toBe("N/A");
      expect(texto.trim().length).toBeGreaterThan(8);
    }
  });

  it("distingue 'nao localizado' de 'nao existe' — nenhum codigo afirma inexistencia", () => {
    for (const texto of TEXTOS_AUSENCIA) {
      expect(texto.toUpperCase()).not.toContain("NAO EXISTE");
      expect(texto.toUpperCase()).not.toContain("NAO POSSUI");
    }
  });

  it("todo codigo esta documentado com quando usar E quando NAO usar", () => {
    for (const texto of TEXTOS_AUSENCIA) {
      const doc = DICIONARIO_AUSENCIA.find((d) => d.codigo === texto);
      expect(doc, `codigo sem documentacao: ${texto}`).toBeDefined();
      expect(doc?.quandoUsar.length).toBeGreaterThan(10);
      expect(doc?.quandoNaoUsar.length).toBeGreaterThan(10);
    }
  });

  it("ehCodigoDeAusencia reconhece os codigos e recusa texto comum", () => {
    expect(ehCodigoDeAusencia(AUSENCIA.SEM_PROCESSO)).toBe(true);
    expect(ehCodigoDeAusencia(`  ${AUSENCIA.NAO_MAPEADO}  `)).toBe(true);
    expect(ehCodigoDeAusencia("EMPRESA EXEMPLO LTDA")).toBe(false);
  });
});

describe("textoOu — nenhuma celula textual fica vazia", () => {
  it("devolve o codigo quando o valor esta vazio, nulo ou so espaco", () => {
    for (const vazio of ["", "   ", null, undefined]) {
      expect(textoOu(vazio, AUSENCIA.NAO_INFORMADO)).toBe(AUSENCIA.NAO_INFORMADO);
    }
  });

  it("preserva o valor quando ha conteudo", () => {
    expect(textoOu("  ASSOCIACAO EXEMPLO  ", AUSENCIA.NAO_INFORMADO)).toBe("ASSOCIACAO EXEMPLO");
  });
});

describe("listaOu", () => {
  it("deduplica, ordena e junta", () => {
    const r = listaOu(["b", "a", "b", " a "], AUSENCIA.NAO_LOCALIZADO);
    expect(r.texto).toBe("a | b");
    expect(r.truncado).toBe(false);
  });

  it("aplica o codigo quando a lista esta vazia ou so tem vazios", () => {
    expect(listaOu([], AUSENCIA.SEM_PROCESSO).texto).toBe(AUSENCIA.SEM_PROCESSO);
    expect(listaOu(["", null, undefined], AUSENCIA.SEM_PROCESSO).texto).toBe(AUSENCIA.SEM_PROCESSO);
  });

  it("marca TRUNCADO em vez de cortar silenciosamente", () => {
    const grande = Array.from({ length: 500 }, (_, i) => `valor-longo-numero-${i}`.padEnd(120, "x"));
    const r = listaOu(grande, AUSENCIA.NAO_LOCALIZADO, 1000);
    expect(r.truncado).toBe(true);
    expect(r.texto).toBe(AUSENCIA.TRUNCADO);
    // Nao devolve um pedaco do conteudo, que enganaria quem le.
    expect(r.texto).not.toContain("valor-longo");
  });
});

describe("statusDeContagem — o zero nunca fica ambiguo", () => {
  it("zero com fonte consultada => o codigo de ausencia especifico", () => {
    expect(
      statusDeContagem(0, { consultada: true, truncada: false, ausenteQuandoZero: AUSENCIA.SEM_PROCESSO })
    ).toBe(AUSENCIA.SEM_PROCESSO);
  });

  it("zero por fonte NAO consultada => motivo diferente", () => {
    expect(
      statusDeContagem(0, { consultada: false, truncada: false, ausenteQuandoZero: AUSENCIA.SEM_PROCESSO })
    ).toBe(AUSENCIA.NAO_CONSULTADO_SEGURANCA);
  });

  it("consulta truncada => TRUNCADO, mesmo com quantidade > 0", () => {
    expect(
      statusDeContagem(42, { consultada: true, truncada: true, ausenteQuandoZero: AUSENCIA.SEM_PROCESSO })
    ).toBe(AUSENCIA.TRUNCADO);
  });

  it("quantidade > 0 sem truncamento => status positivo", () => {
    expect(
      statusDeContagem(3, { consultada: true, truncada: false, ausenteQuandoZero: AUSENCIA.SEM_PROCESSO })
    ).toContain("OK");
  });

  it("os tres significados de zero produzem status DISTINTOS", () => {
    const naoAchou = statusDeContagem(0, { consultada: true, truncada: false, ausenteQuandoZero: AUSENCIA.SEM_PROCESSO });
    const naoConsultou = statusDeContagem(0, { consultada: false, truncada: false, ausenteQuandoZero: AUSENCIA.SEM_PROCESSO });
    const truncou = statusDeContagem(0, { consultada: true, truncada: true, ausenteQuandoZero: AUSENCIA.SEM_PROCESSO });
    expect(new Set([naoAchou, naoConsultou, truncou]).size).toBe(3);
  });
});

describe("dataOu", () => {
  it("data ausente vira texto explicito, nunca celula vazia", () => {
    expect(dataOu(null, AUSENCIA.NAO_INFORMADO)).toBe(AUSENCIA.NAO_INFORMADO);
    expect(dataOu(undefined, AUSENCIA.NAO_LOCALIZADO)).toBe(AUSENCIA.NAO_LOCALIZADO);
    expect(dataOu("", AUSENCIA.NAO_INFORMADO)).toBe(AUSENCIA.NAO_INFORMADO);
  });

  it("data invalida vira NAO AVALIAVEL, nao vira vazio nem data falsa", () => {
    expect(dataOu("nao-e-data", AUSENCIA.NAO_INFORMADO)).toBe(AUSENCIA.NAO_AVALIAVEL);
  });

  it("formata data valida de forma estavel", () => {
    expect(dataOu(new Date("2026-07-26T13:45:00.000Z"), AUSENCIA.NAO_INFORMADO)).toBe("2026-07-26 13:45:00");
  });
});

describe("emLotes — evita o problema N+1", () => {
  it("divide em lotes do tamanho pedido", () => {
    expect(emLotes([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("lista vazia produz nenhum lote", () => {
    expect(emLotes([], 10)).toEqual([]);
  });

  it("lote maior que a lista produz um unico lote", () => {
    expect(emLotes([1, 2], 100)).toEqual([[1, 2]]);
  });

  it("recusa tamanho invalido em vez de entrar em laco infinito", () => {
    expect(() => emLotes([1], 0)).toThrowError(/positivo/i);
    expect(() => emLotes([1], -5)).toThrowError(/positivo/i);
  });

  it("preserva todos os itens sem perder nem duplicar", () => {
    const itens = Array.from({ length: 1234 }, (_, i) => i);
    const lotes = emLotes(itens, 500);
    expect(lotes.flat()).toEqual(itens);
    expect(lotes).toHaveLength(3);
  });
});

describe("relacionamentos declarados (transparencia das fontes)", () => {
  it("o join por PROTOCOLO esta marcado como mais fraco que FK", () => {
    const protocolo = RELACIONAMENTOS_UTILIZADOS.find((r) => r.confianca === "JOIN_POR_PROTOCOLO");
    expect(protocolo, "o caminho processo->julgamento deve estar declarado").toBeDefined();
    expect(protocolo?.observacao).toMatch(/NAO ha FK|mais fraco/i);
    expect(protocolo?.observacao).toMatch(/homologacao/i);
  });

  it("todo relacionamento declara origem, destino, chave e confianca", () => {
    for (const r of RELACIONAMENTOS_UTILIZADOS) {
      expect(r.origem).toMatch(/^(comum|etce)\./);
      expect(r.destino).toMatch(/^(comum|etce)\./);
      expect(r.chave.length).toBeGreaterThan(3);
      expect(["FK_CONFIRMADA", "JOIN_POR_PROTOCOLO", "JOIN_POR_CODIGO"]).toContain(r.confianca);
    }
  });
});
