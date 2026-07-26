/**
 * TESTE ARQUITETURAL: nenhum identificador opaco pode sofrer conversao numerica.
 *
 * Um teste de comportamento nao pega este defeito. O `Number()` sobre
 * `cod_processo` produzia `NaN` silenciosamente, os agregados fechavam com o
 * detalhe (ambos errados) e todas as checagens passavam. So a AST denuncia a
 * chamada antes de ela existir em producao.
 *
 * A varredura le o codigo-fonte do inventario com o compilador do TypeScript e
 * reprova `Number(x)`, `parseInt(x)`, `parseFloat(x)` e `+x` quando `x` toca um
 * campo identificador. Campos realmente quantitativos ficam numa allowlist
 * EXPRESSA — a excecao precisa ser escrita e justificada, nunca presumida.
 */

import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const RAIZ = path.join(__dirname);
const RAIZ_JULGAMENTOS = path.join(__dirname, "julgamentos");
const RAIZ_PROCESSOS = path.join(__dirname, "processos");
const RAIZ_CENSO = path.join(__dirname, "censo");
const REPOSITORIO = path.join(__dirname, "..", "cnpjInventoryRepository.ts");
const SERVICO = path.join(__dirname, "..", "cnpjEmpresaInventoryService.ts");

/** Nomes que identificam ENTIDADE. Conversao numerica aqui e defeito. */
const IDENTIFICADORES = [
  "codprocesso", "cod_processo",
  "codprotocolo", "cod_protocolo",
  "codsessaoitem", "cod_sessao_item",
  "codregistrojulgamento", "cod_registro_julgamento",
  "codjulgamentoregistro",
  "codjulgamento", "cod_julgamento",
  "processoid", "protocoloid", "sessaoitemid", "julgamentoid"
];

/**
 * Allowlist EXPRESSA de campos quantitativos.
 *
 * Cada um e uma medida de verdade — ano, numero sequencial, contagem, codigo de
 * dominio pequeno usado como rotulo. Converter estes para numero e correto.
 * `codPessoa` esta aqui porque e a chave de lote das consultas set-based e o
 * catalogo o declara `int NOT NULL`; ele nunca compoe cardinalidade de processo.
 */
const QUANTITATIVOS_PERMITIDOS = [
  "codpessoa", "cod_pessoa",
  "numeroprocesso", "numero_processo",
  "anoprocesso", "ano_processo",
  "codtipointeressado", "cod_tipo_interessado",
  "codtipoqualificacao", "cod_tipo_qualificacao",
  "codsituacaoprocesso", "cod_situacao_processo", "cod_situacao",
  "codtipoprocesso", "cod_tipo_processo",
  "quantidade", "total", "linhas", "batch", "tamanho", "limite", "size", "length", "count"
];

function arquivosDe(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".ts") && !e.name.endsWith(".test.ts"))
    .map((e) => path.join(dir, e.name));
}

function alvos(): string[] {
  return [
    ...arquivosDe(RAIZ),
    ...arquivosDe(RAIZ_PROCESSOS),
    ...arquivosDe(RAIZ_JULGAMENTOS),
    ...arquivosDe(RAIZ_CENSO),
    ...(fs.existsSync(REPOSITORIO) ? [REPOSITORIO] : []),
    ...(fs.existsSync(SERVICO) ? [SERVICO] : [])
  ];
}

/** true quando o texto do argumento toca um identificador e nenhum quantitativo. */
function tocaIdentificador(textoArgumento: string): boolean {
  const t = textoArgumento.toLowerCase().replace(/[^a-z_]/g, "");
  if (QUANTITATIVOS_PERMITIDOS.some((q) => t.includes(q.replace(/[^a-z_]/g, "")))) return false;
  return IDENTIFICADORES.some((id) => t.includes(id.replace(/[^a-z_]/g, "")));
}

type Violacao = { arquivo: string; linha: number; trecho: string; chamada: string };

function varrer(arquivo: string): Violacao[] {
  const codigo = fs.readFileSync(arquivo, "utf8");
  const fonte = ts.createSourceFile(arquivo, codigo, ts.ScriptTarget.ES2022, true);
  const violacoes: Violacao[] = [];

  const registrar = (no: ts.Node, argumento: ts.Node, chamada: string) => {
    const texto = argumento.getText(fonte);
    if (!tocaIdentificador(texto)) return;
    const { line } = fonte.getLineAndCharacterOfPosition(no.getStart(fonte));
    violacoes.push({
      arquivo: path.basename(arquivo),
      linha: line + 1,
      trecho: texto.slice(0, 80),
      chamada
    });
  };

  const visitar = (no: ts.Node): void => {
    if (ts.isCallExpression(no) && no.arguments.length > 0) {
      const alvo = no.expression.getText(fonte);
      if (alvo === "Number" || alvo === "parseInt" || alvo === "parseFloat" || alvo === "Number.parseInt" || alvo === "Number.parseFloat") {
        registrar(no, no.arguments[0]!, alvo);
      }
    }
    // Operador unario `+x`: a conversao mais facil de escrever sem querer.
    if (ts.isPrefixUnaryExpression(no) && no.operator === ts.SyntaxKind.PlusToken) {
      registrar(no, no.operand, "operador unario +");
    }
    ts.forEachChild(no, visitar);
  };

  ts.forEachChild(fonte, visitar);
  return violacoes;
}

describe("contrato dos identificadores opacos", () => {
  it("varre arquivos de verdade (guarda contra a varredura vazia que sempre passa)", () => {
    const lista = alvos();
    expect(lista.length).toBeGreaterThanOrEqual(6);
    for (const a of lista) expect(fs.existsSync(a)).toBe(true);
  });

  it("nenhum identificador opaco sofre Number(), parseInt(), parseFloat() ou +unario", () => {
    const violacoes = alvos().flatMap(varrer);
    const relato = violacoes.map((v) => `${v.arquivo}:${v.linha} ${v.chamada}(${v.trecho})`).join("\n");
    expect(violacoes, `conversao numerica sobre identificador:\n${relato}`).toHaveLength(0);
  });

  it("a propria varredura detecta o defeito historico quando ele e reintroduzido", () => {
    // Sem esta prova, uma varredura quebrada passaria despercebida para sempre.
    const temporario = path.join(__dirname, "__amostra-defeito-historico.ts");
    fs.writeFileSync(
      temporario,
      "export const x = (linha: { codProcesso: string }) => Number(linha.codProcesso);\n",
      "utf8"
    );
    try {
      const violacoes = varrer(temporario);
      expect(violacoes).toHaveLength(1);
      expect(violacoes[0]?.chamada).toBe("Number");
    } finally {
      fs.unlinkSync(temporario);
    }
  });

  it("a varredura NAO acusa conversao legitima de campo quantitativo", () => {
    const temporario = path.join(__dirname, "__amostra-quantitativo.ts");
    fs.writeFileSync(
      temporario,
      "export const y = (linha: { anoProcesso: string; codPessoa: string }) => Number(linha.anoProcesso) + Number(linha.codPessoa);\n",
      "utf8"
    );
    try {
      expect(varrer(temporario)).toHaveLength(0);
    } finally {
      fs.unlinkSync(temporario);
    }
  });
});
