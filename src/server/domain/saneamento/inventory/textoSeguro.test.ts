/**
 * A deteccao de corrupcao textual falhou duas vezes por motivos diferentes, e
 * cada teste aqui fixa uma das falhas.
 *
 * 1. V5: o em-dash chegou ao XLSX como mojibake. Resposta: converter tudo para
 *    ASCII.
 * 2. V6: a conversao rodava ANTES da verificacao e destruia a assinatura que a
 *    verificacao procurava. `a[?]"` viajou ate a auditoria sem nenhuma checagem
 *    reclamar. Resposta: o marcador `[?]` passa a ser, ele proprio, assinatura.
 */
import { describe, expect, it } from "vitest";

import { paraAsciiSeguro, verificarArtefatos, verificarTexto } from "./textoSeguro";

/** A sequencia real encontrada na V6, montada por codigo para nao depender da codificacao deste arquivo. */
const EM_DASH_CORROMPIDO = "â€”";

describe("paraAsciiSeguro", () => {
  it("converte tipografia sem perder sentido", () => {
    expect(paraAsciiSeguro("a — b")).toBe("a - b");
    expect(paraAsciiSeguro("“citacao”")).toBe('"citacao"');
    expect(paraAsciiSeguro("reticencias…")).toBe("reticencias...");
    expect(paraAsciiSeguro("a → b")).toBe("a -> b");
    expect(paraAsciiSeguro("informacao acentuada")).toBe("informacao acentuada");
    expect(paraAsciiSeguro("citação")).toBe("citacao");
  });

  it("marca o que perdeu, em vez de descartar em silencio", () => {
    const convertido = paraAsciiSeguro("simbolo ☃ aqui");
    expect(convertido).toContain("[?]");
    expect(convertido).not.toContain("☃");
  });

  it("reproduz a corrupcao da V6 quando a origem ja chega corrompida", () => {
    // Este e o ponto: a conversao NAO conserta a origem. Ela produz ASCII
    // legivel, e o defeito vira `a[?]"` - que so a checagem denuncia.
    expect(paraAsciiSeguro(EM_DASH_CORROMPIDO)).toBe('a[?]"');
  });
});

describe("verificarTexto", () => {
  it("nao acusa texto ASCII limpo", () => {
    expect(verificarTexto("teste", "JOIN_POR_PROTOCOLO - NAO existe FK.")).toEqual([]);
  });

  it("acusa a assinatura de mojibake ainda intacta", () => {
    const achados = verificarTexto("teste", `antes ${EM_DASH_CORROMPIDO} depois`, false);
    expect(achados.length).toBeGreaterThan(0);
  });

  it("acusa o marcador que SOBREVIVE a conversao (a falha da V6)", () => {
    // A checagem antiga procurava so a assinatura original. Depois de
    // `paraAsciiSeguro` ela nao existe mais - e era ai que a corrupcao passava.
    const convertido = paraAsciiSeguro(`antes ${EM_DASH_CORROMPIDO} depois`);
    expect(convertido).not.toMatch(/â€/);

    const achados = verificarTexto("teste", convertido);
    expect(achados.length).toBeGreaterThan(0);
    expect(achados.map((a) => a.padrao).join(" ")).toMatch(/marcador|travessao/i);
  });

  it("acusa o caractere de substituicao Unicode", () => {
    expect(verificarTexto("teste", "valor � aqui", false).length).toBeGreaterThan(0);
  });

  it("acusa nao-ASCII residual quando ASCII e exigido", () => {
    const achados = verificarTexto("teste", "texto com acento é", true);
    expect(achados.some((a) => a.padrao.includes("fora de ASCII"))).toBe(true);
  });

  it("nao expoe conteudo alem da amostra curta", () => {
    const achados = verificarTexto("teste", `x ${EM_DASH_CORROMPIDO} y`, false);
    for (const a of achados) expect(a.amostra.length).toBeLessThanOrEqual(40);
  });
});

describe("verificarArtefatos", () => {
  it("varre varios artefatos e identifica a origem de cada achado", () => {
    const achados = verificarArtefatos([
      { origem: "MANIFESTO.txt", conteudo: "tudo limpo" },
      { origem: "RELATORIO.md", conteudo: 'corrompido a[?]" aqui' }
    ]);

    expect(achados.length).toBeGreaterThan(0);
    expect(achados.every((a) => a.origem === "RELATORIO.md")).toBe(true);
  });
});
