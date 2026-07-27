/**
 * TEXTO SEGURO para artefatos (Fase 1).
 *
 * ## O defeito que este modulo elimina
 *
 * O em-dash `—` (U+2014) escrito no codigo-fonte chegou ao XLSX da V5 como
 * `â€”` — a assinatura classica de UTF-8 relido como Latin-1. O valor foi
 * gravado corretamente pelo ExcelJS em `sharedStrings`, mas a cadeia
 * arquivo -> planilha -> copia/cola -> outro sistema tem varios pontos onde a
 * codificacao pode ser reinterpretada, e basta um deles estar errado.
 *
 * A resposta nao e "consertar a leitura": e **nao depender de codificacao**.
 * Todo texto que sai para artefato passa por aqui e vira ASCII. Perde-se
 * tipografia; ganha-se a garantia de que o material restrito nao chega
 * ilegivel a quem precisa decidir com ele.
 *
 * A conversao e explicita, caractere a caractere, e nunca destrutiva: acentos
 * viram a letra base, aspas curvas viram retas, travessao vira hifen. Nada e
 * silenciosamente descartado — o que nao tiver equivalente vira `?` e a
 * checagem acusa.
 */

/** Substituicoes deliberadas. Ordem nao importa: sao 1 para 1 ou 1 para N. */
const SUBSTITUICOES: ReadonlyArray<readonly [RegExp, string]> = [
  // Travessoes e hifens tipograficos.
  [/[‐‑‒–—―]/g, "-"],
  // Aspas curvas, simples e duplas.
  [/[‘’‚‛]/g, "'"],
  [/[“”„‟]/g, '"'],
  // Reticencias, bullets e separadores de meio.
  [/…/g, "..."],
  [/[•·‧]/g, "|"],
  // Espacos especiais (nao quebravel, fino, etc.).
  [/[  -​  　]/g, " "],
  // Simbolos comuns em texto tecnico.
  [/→/g, "->"],
  [/←/g, "<-"],
  [/≤/g, "<="],
  [/≥/g, ">="],
  [/≠/g, "!="],
  [/×/g, "x"],
  [/°/g, " graus"],
  [/[ªº]/g, "."],
  // Marca de substituicao: se ja chegou corrompido, fica VISIVEL.
  [/�/g, "[?]"]
];

/** Acentos latinos -> letra base. */
function removerAcentos(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/**
 * Converte para ASCII imprimivel, preservando o sentido.
 *
 * Nao lida com controle: caracteres de controle ja sao tratados na camada de
 * celula (`sanitizeCellValue`), e duplicar a regra criaria duas verdades.
 */
export function paraAsciiSeguro(valor: string): string {
  let texto = valor;
  for (const [padrao, troca] of SUBSTITUICOES) texto = texto.replace(padrao, troca);
  texto = removerAcentos(texto);
  // O que sobrou fora de ASCII imprimivel vira marcador VISIVEL, nunca sumico.
  return texto.replace(/[^\x09\x0A\x0D\x20-\x7E]/g, "[?]");
}

/**
 * Assinaturas de MOJIBAKE — UTF-8 lido como Latin-1/CP1252.
 *
 * Nao basta procurar "nao-ASCII": um texto legitimamente acentuado nao e
 * mojibake. O que denuncia a corrupcao e a SEQUENCIA caracteristica.
 */
const PADROES_MOJIBAKE: ReadonlyArray<readonly [string, RegExp]> = [
  ["sequencia UTF-8 lida como Latin-1 (a-circunflexo + euro)", /â€/],
  ["sequencia UTF-8 lida como Latin-1 (A-til)", /Ã[-¿]/],
  ["A-circunflexo espurio antes de pontuacao", /Â[-¿]/],
  ["caractere de substituicao Unicode", /�/],
  ["sequencia de replacement repetida", /\?{3,}/],
  // ---------------------------------------------------------------------
  // O QUE A V6 PROVOU QUE FALTAVA.
  //
  // `paraAsciiSeguro` roda ANTES desta verificacao. Quando o texto ja chegava
  // corrompido, a conversao destruia a assinatura antes de alguem procurar por
  // ela: o em-dash mal codificado virava `a[?]"` - puro ASCII, nenhum padrao
  // acima casava, e o marcador viajou ate a auditoria da V6 sem reclamacao.
  //
  // O marcador e o SINTOMA que sobrevive a conversao. Ele significa que um
  // caractere foi PERDIDO, e isso e sempre defeito: ou a origem estava
  // corrompida, ou falta uma substituicao deliberada em SUBSTITUICOES.
  ["marcador de caractere perdido na conversao ASCII", /\[\?\]/],
  // Nomeada em separado para que o diagnostico aponte a CAUSA (travessao
  // CP1252 corrompido) e nao apenas o sintoma.
  ["travessao corrompido convertido para ASCII", /a\[\?\]"?/]
];

export type AchadoTexto = {
  origem: string;
  padrao: string;
  ocorrencias: number;
  /** Amostra SEM identificador: so o trecho corrompido, ate 40 caracteres. */
  amostra: string;
};

/**
 * Varre um texto em busca de mojibake e de nao-ASCII residual.
 *
 * @param origem rotulo do artefato, para o relatorio
 * @param exigirAscii quando true, qualquer nao-ASCII e achado
 */
export function verificarTexto(origem: string, conteudo: string, exigirAscii = true): AchadoTexto[] {
  const achados: AchadoTexto[] = [];

  for (const [nome, padrao] of PADROES_MOJIBAKE) {
    const global = new RegExp(padrao.source, "g");
    const encontrados = [...conteudo.matchAll(global)];
    if (encontrados.length > 0) {
      const pos = encontrados[0]!.index ?? 0;
      achados.push({
        origem,
        padrao: nome,
        ocorrencias: encontrados.length,
        amostra: conteudo.slice(Math.max(0, pos - 12), pos + 28).replace(/\s+/g, " ")
      });
    }
  }

  if (exigirAscii) {
    const naoAscii = [...conteudo].filter((c) => c.charCodeAt(0) > 126);
    if (naoAscii.length > 0) {
      const distintos = [...new Set(naoAscii)].slice(0, 8);
      achados.push({
        origem,
        padrao: "caractere fora de ASCII imprimivel",
        ocorrencias: naoAscii.length,
        amostra: distintos.map((c) => `U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`).join(" ")
      });
    }
  }

  return achados;
}

/** Verifica varios artefatos de uma vez. */
export function verificarArtefatos(
  artefatos: ReadonlyArray<{ origem: string; conteudo: string; exigirAscii?: boolean }>
): AchadoTexto[] {
  return artefatos.flatMap((a) => verificarTexto(a.origem, a.conteudo, a.exigirAscii ?? true));
}
