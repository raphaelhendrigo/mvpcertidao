/**
 * O escopo era escrito tres vezes - Resumo, MANIFESTO e RELATORIO - e as copias
 * divergiram: o relatorio da V6 declarava como PENDENTES quatro abas presentes
 * no proprio arquivo que ele descrevia. Estes testes fixam as duas propriedades
 * que impedem a reincidencia.
 */
import { describe, expect, it } from "vitest";

import {
  ASSINATURA_ENTREGUE,
  ESCOPO_ENTREGUE,
  ESCOPO_ENTREGUE_MD,
  ESCOPO_ENTREGUE_TXT,
  ESCOPO_PENDENTE,
  ESCOPO_PENDENTE_MD,
  ESCOPO_PENDENTE_TXT,
  assinaturaDeEscopo,
  verificarEscopo
} from "./escopoVersao";
import { INVENTORY_SHEET_NAMES } from "./inventorySheetCatalog";

describe("escopo da versao", () => {
  it("nao declara como pendente nenhuma aba existente", () => {
    expect(() => verificarEscopo()).not.toThrow();

    for (const aba of INVENTORY_SHEET_NAMES) {
      for (const item of ESCOPO_PENDENTE) {
        expect(new RegExp(`\\baba\\s+${aba}\\b`, "i").test(item)).toBe(false);
      }
    }
  });

  it("DETECTA o defeito da V6 quando ele e reintroduzido", () => {
    // Prova que a guarda funciona: sem isto, o teste acima passaria mesmo com a
    // verificacao quebrada.
    const pendenteDefeituoso = ["aba Evidencias_Criticas", "aba Fontes_Por_CNPJ"];
    const acusadas = INVENTORY_SHEET_NAMES.filter((aba) =>
      pendenteDefeituoso.some((item) => new RegExp(`\\baba\\s+${aba}\\b`, "i").test(item))
    );

    expect(acusadas).toContain("Evidencias_Criticas");
    expect(acusadas).toContain("Fontes_Por_CNPJ");
  });

  it("entrega todas as abas de diagnostico introduzidas na V6", () => {
    const texto = ESCOPO_ENTREGUE.join(" | ");
    for (const aba of [
      "Grupos_Consolidacao",
      "Evidencias_Criticas",
      "Fontes_Por_CNPJ",
      "Pendencias_Qualidade",
      "Matriz_Homologacao_Negocial",
      "Amostra_Validacao_Candidata",
      "Graficos_Diagnosticos"
    ]) {
      expect(texto).toContain(aba);
    }
  });

  it("nenhum item aparece ao mesmo tempo entregue e pendente", () => {
    const intersecao = ESCOPO_ENTREGUE.filter((i) => ESCOPO_PENDENTE.includes(i));
    expect(intersecao).toEqual([]);
  });

  it("as tres renderizacoes carregam a MESMA lista", () => {
    // O formato muda (markdown, texto de largura fixa, campo unico do Resumo);
    // a lista, nao. E a assinatura que AUD-51 compara entre os artefatos.
    const doMd = [...ESCOPO_ENTREGUE_MD.matchAll(/^- (.+)$/gm)].map((m) => m[1]!);
    const doTxt = [...ESCOPO_ENTREGUE_TXT.matchAll(/^\s*- (.+)$/gm)].map((m) => m[1]!);
    const doResumo = ESCOPO_ENTREGUE.join("; ").split(";").map((i) => i.trim());

    expect(assinaturaDeEscopo(doMd)).toBe(ASSINATURA_ENTREGUE);
    expect(assinaturaDeEscopo(doTxt)).toBe(ASSINATURA_ENTREGUE);
    expect(assinaturaDeEscopo(doResumo)).toBe(ASSINATURA_ENTREGUE);
  });

  it("a assinatura ignora formatacao, e nao conteudo", () => {
    expect(assinaturaDeEscopo(["Aba  Fontes_Por_CNPJ"])).toBe(assinaturaDeEscopo(["- aba fontes por cnpj"]));
    expect(assinaturaDeEscopo(["aba Fontes_Por_CNPJ"])).not.toBe(assinaturaDeEscopo(["aba Evidencias_Criticas"]));
  });

  it("a limitacao dos graficos e declarada, nao simulada", () => {
    const graficos = ESCOPO_PENDENTE.find((i) => i.includes("graficos NATIVOS"));
    expect(graficos).toBeDefined();
    expect(graficos).toContain("ExcelJS");
    expect(ESCOPO_PENDENTE_MD).toContain("NAO entregue");
    expect(ESCOPO_PENDENTE_TXT).toContain("fecho transitivo");
  });
});
