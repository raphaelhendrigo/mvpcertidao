/**
 * Parser em STREAMING dos CSV da RFB: separador `;`, campos entre aspas,
 * ISO-8859-1, sem cabeçalho.
 *
 * Os arquivos reais têm aspas não escapadas dentro de campos (ex.: nome
 * fantasia com `"`). Por isso a aspa só FECHA um campo quando é seguida de `;`,
 * de fim de linha ou do fim do arquivo; nos demais casos é literal. Isso
 * reproduz o que a RFB escreve, em vez do que o RFC 4180 manda.
 *
 * Caminho rápido: a linha típica é `"a";"b";...;"z"` e vira `split('";"')`.
 * Linhas fora desse padrão passam pela máquina de estados caractere a
 * caractere. Linhas com número de colunas diferente do layout NÃO são
 * descartadas em silêncio: voltam como rejeitadas, com o motivo, para a
 * reconciliação.
 *
 * Módulo PURO (sem I/O): recebe texto já decodificado em latin1.
 */

export type LinhaCsv = { campos: string[]; numero: number };
export type Rejeicao = { numero: number; motivo: "COLUNAS_DIVERGENTES" | "ASPAS_NAO_FECHADAS"; colunas: number };

/** Divide uma linha (sem o terminador) em campos com a regra da RFB. */
export function camposDaLinha(linha: string, colunasEsperadas?: number): { campos: string[]; aspasAbertas: boolean } {
  // Caminho rapido: linha toda entre aspas e nenhum campo com a sequencia literal `";"`.
  // So vale se produzir exatamente o numero de colunas do layout.
  if (colunasEsperadas && linha.length >= 2 && linha.startsWith('"') && linha.endsWith('"')) {
    const partes = linha.slice(1, -1).split('";"');
    if (partes.length === colunasEsperadas) return { campos: partes, aspasAbertas: false };
  }
  const campos: string[] = [];
  let i = 0;
  while (i <= linha.length) {
    if (linha[i] === '"') {
      let j = i + 1;
      let valor = "";
      for (;;) {
        const k = linha.indexOf('"', j);
        if (k < 0) return { campos: [...campos, valor + linha.slice(j)], aspasAbertas: true };
        const proximo = linha[k + 1];
        if (proximo === undefined || proximo === ";") {
          valor += linha.slice(j, k);
          i = k + 1;
          break;
        }
        valor += linha.slice(j, k + 1);
        j = k + 1;
      }
      campos.push(valor);
      if (linha[i] === ";") i++;
      else break;
    } else {
      const k = linha.indexOf(";", i);
      if (k < 0) {
        campos.push(linha.slice(i));
        break;
      }
      campos.push(linha.slice(i, k));
      i = k + 1;
      if (i === linha.length) {
        campos.push("");
        break;
      }
    }
  }
  return { campos, aspasAbertas: false };
}

/**
 * Acumula blocos de texto e devolve linhas completas. Mantém o resto parcial
 * entre blocos; `fim()` processa a última linha sem terminador.
 */
export class ParserCsvRfb {
  private resto = "";
  private numero = 0;
  readonly rejeitadas: Rejeicao[] = [];
  totalRejeitadas = 0;

  constructor(private readonly colunasEsperadas: number, private readonly guardarRejeicoes = 50) {}

  push(texto: string): LinhaCsv[] {
    const dados = this.resto + texto;
    const ultimo = dados.lastIndexOf("\n");
    if (ultimo < 0) {
      this.resto = dados;
      return [];
    }
    this.resto = dados.slice(ultimo + 1);
    return this.processar(dados.slice(0, ultimo).split("\n"));
  }

  fim(): LinhaCsv[] {
    const r = this.resto;
    this.resto = "";
    return r.trim() === "" ? [] : this.processar([r]);
  }

  private processar(linhas: string[]): LinhaCsv[] {
    const saida: LinhaCsv[] = [];
    for (let bruta of linhas) {
      if (bruta.endsWith("\r")) bruta = bruta.slice(0, -1);
      if (bruta === "") continue;
      this.numero++;
      const { campos, aspasAbertas } = camposDaLinha(bruta, this.colunasEsperadas);
      if (aspasAbertas || campos.length !== this.colunasEsperadas) {
        this.totalRejeitadas++;
        if (this.rejeitadas.length < this.guardarRejeicoes) {
          this.rejeitadas.push({ numero: this.numero, motivo: aspasAbertas ? "ASPAS_NAO_FECHADAS" : "COLUNAS_DIVERGENTES", colunas: campos.length });
        }
        continue;
      }
      saida.push({ campos, numero: this.numero });
    }
    return saida;
  }

  get linhasLidas(): number {
    return this.numero;
  }
}
