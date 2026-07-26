/**
 * CONTRATO DE TIPOS dos identificadores do inventario (Fase 1).
 *
 * ## Por que isto existe
 *
 * `etce.interessado_processo.cod_processo` e `varchar(20)`. O codigo declarava
 * `number` e aplicava `Number()`, que devolvia `NaN` em toda linha. Como `Set`
 * considera `NaN` igual a `NaN`, a contagem de processos distintos colapsou para
 * 1 — **sem excecao, sem log, e com todas as checagens internas aprovando**,
 * porque agregado e detalhe estavam igualmente errados.
 *
 * A licao nao e "cuidado com o `Number()`". E que um identificador nao e um
 * numero: ele nao soma, nao subtrai, nao tem ordem aritmetica util e nao pode
 * perder zeros a esquerda. Tratar identificador como quantidade e um erro de
 * MODELAGEM, e o compilador tem como impedi-lo.
 *
 * ## O contrato
 *
 * Identificadores viram `string` MARCADA (branded). Marcas diferentes nao se
 * misturam: passar um `ProtocoloId` onde se espera um `ProcessoId` nao compila,
 * mesmo os dois sendo string em tempo de execucao.
 *
 * ## Tipos SQL reais, conferidos no catalogo (INFORMATION_SCHEMA)
 *
 * | coluna                                                | tipo SQL      | nulo |
 * |-------------------------------------------------------|---------------|------|
 * | `etce.interessado_processo.cod_processo`               | `varchar(20)` | NAO  |
 * | `etce.processo.cod`                                    | `varchar(20)` | NAO  |
 * | `etce.processo.cod_protocolo`                          | `int`         | NAO  |
 * | `etce.Resultado_Sessao_Item.cod`                       | `int`         | NAO  |
 * | `etce.Resultado_Sessao_Item.cod_protocolo`             | `int`         | NAO  |
 * | `etce.Resultado_Sessao_Item_Julgamento.cod`            | `int`         | NAO  |
 * | `etce.Resultado_Sessao_Item_Julgamento.cod_sessao_item`| `int`         | NAO  |
 * | `etce.Resultado_Sessao_Item_Julgamento.cod_julgamento` | `int`         | SIM  |
 *
 * Note que varios sao `int` no banco. Ainda assim entram aqui como TEXTO: ser
 * inteiro no armazenamento nao os torna quantidades. Somar dois protocolos nao
 * significa nada, e a unica direcao de conversao permitida e `int -> texto`,
 * que preserva o valor integralmente.
 *
 * `cod_julgamento` merece um aviso: apesar do nome, ele **nao identifica** o
 * julgamento — e um codigo de DOMINIO (224 valores distintos em 327.095 linhas,
 * 5.202 nulos). O identificador do registro de julgamento e
 * `Resultado_Sessao_Item_Julgamento.cod`.
 */

/** Identificador opaco: texto marcado, sem semantica aritmetica. */
export type OpaqueIdentifier<K extends string> = string & { readonly __brand: K };

/** `etce.processo.cod` / `interessado_processo.cod_processo` — `varchar(20)`. */
export type ProcessoId = OpaqueIdentifier<"ProcessoId">;
/** `etce.processo.cod_protocolo` / `Resultado_Sessao_Item.cod_protocolo` — `int`. */
export type ProtocoloId = OpaqueIdentifier<"ProtocoloId">;
/** `etce.Resultado_Sessao_Item.cod` — `int`. */
export type SessaoItemId = OpaqueIdentifier<"SessaoItemId">;
/** `etce.Resultado_Sessao_Item_Julgamento.cod` — `int`. O identificador REAL. */
export type JulgamentoId = OpaqueIdentifier<"JulgamentoId">;

/** Textos que denunciam identificador destruido por conversao ou por vazio. */
const LIXO = new Set(["", "nan", "null", "undefined", "infinity", "-infinity", "[object object]"]);

export type ResultadoIdentificador<K extends string> =
  | { ok: true; valor: OpaqueIdentifier<K> }
  | { ok: false; motivo: "VAZIO" | "NAO_TEXTUAL" | "LIXO_DE_CONVERSAO" };

/**
 * Constroi um identificador a partir do valor cru do driver.
 *
 * CONTRATO DE CONVERSAO — a unica permitida e `int -> texto`:
 *
 *  - `string`: preservada como esta, apenas com `trim`. Zeros a esquerda e
 *    barras (`TC/010885/2017`) sobrevivem intactos.
 *  - `number`: aceito somente se for INTEIRO finito, e convertido com `String()`.
 *    Um `float` seria sinal de que a coluna nao e o que se pensa, e um `NaN`
 *    seria exatamente o defeito que este modulo existe para impedir.
 *  - qualquer outra coisa (objeto, Buffer, boolean): recusada.
 *
 * Nao ha caminho de volta: nenhuma funcao deste modulo devolve `number`.
 */
export function criarIdentificador<K extends string>(bruto: unknown): ResultadoIdentificador<K> {
  if (bruto === null || bruto === undefined) return { ok: false, motivo: "VAZIO" };

  let texto: string;
  if (typeof bruto === "string") {
    texto = bruto.trim();
  } else if (typeof bruto === "number") {
    // `Number.isInteger` recusa NaN, Infinity e fracionarios de uma vez.
    if (!Number.isInteger(bruto)) return { ok: false, motivo: "LIXO_DE_CONVERSAO" };
    texto = String(bruto);
  } else if (typeof bruto === "bigint") {
    texto = bruto.toString();
  } else {
    return { ok: false, motivo: "NAO_TEXTUAL" };
  }

  if (texto === "") return { ok: false, motivo: "VAZIO" };
  if (LIXO.has(texto.toLowerCase())) return { ok: false, motivo: "LIXO_DE_CONVERSAO" };
  return { ok: true, valor: texto as OpaqueIdentifier<K> };
}

/** Versao que LANCA. Use quando a coluna e `NOT NULL` no catalogo. */
export function identificadorObrigatorio<K extends string>(bruto: unknown, campo: string): OpaqueIdentifier<K> {
  const r = criarIdentificador<K>(bruto);
  if (!r.ok) {
    // A mensagem cita o CAMPO e o motivo, nunca o valor: identificador nao vai
    // para log nem para mensagem de erro.
    throw new Error(`Identificador invalido em ${campo}: ${r.motivo}.`);
  }
  return r.valor;
}

/** Versao tolerante. Use quando a coluna e anulavel no catalogo. */
export function identificadorOpcional<K extends string>(bruto: unknown): OpaqueIdentifier<K> | null {
  const r = criarIdentificador<K>(bruto);
  return r.ok ? r.valor : null;
}

/** true quando o texto ainda e um identificador integro (usado nas checagens). */
export function identificadorIntegro(valor: string | null | undefined): boolean {
  const t = (valor ?? "").trim();
  return t !== "" && !LIXO.has(t.toLowerCase());
}

/**
 * Comparador ESTAVEL de identificadores.
 *
 * Compara como texto de proposito. Ordenar `"10"` antes de `"9"` e estranho aos
 * olhos, mas e deterministico e nao inventa uma ordem numerica que o dominio nao
 * garante — `TC/010885/2017` nao tem ordem aritmetica nenhuma.
 */
export function compararIdentificadores(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Contrato declarado, exportado para a aba `Metadados_Execucao`. */
export const CONTRATO_IDENTIFICADORES: ReadonlyArray<{
  campo: string;
  origem: string;
  tipoSql: string;
  anulavel: boolean;
  marca: string;
  observacao: string;
}> = [
  {
    campo: "cod_processo",
    origem: "etce.interessado_processo.cod_processo / etce.processo.cod",
    tipoSql: "varchar(20)",
    anulavel: false,
    marca: "ProcessoId",
    observacao: "Formato observado SS/NNNNNN/AAAA. Converter para numero produz NaN e colapsa a cardinalidade."
  },
  {
    campo: "cod_protocolo",
    origem: "etce.processo.cod_protocolo / etce.Resultado_Sessao_Item.cod_protocolo",
    tipoSql: "int",
    anulavel: false,
    marca: "ProtocoloId",
    observacao: "int no armazenamento, opaco no dominio: e chave de ligacao, nao quantidade."
  },
  {
    campo: "cod_sessao_item",
    origem: "etce.Resultado_Sessao_Item.cod",
    tipoSql: "int",
    anulavel: false,
    marca: "SessaoItemId",
    observacao: "Identifica o item de pauta da sessao."
  },
  {
    campo: "cod_registro_julgamento",
    origem: "etce.Resultado_Sessao_Item_Julgamento.cod",
    tipoSql: "int",
    anulavel: false,
    marca: "JulgamentoId",
    observacao: "Identificador REAL do registro de julgamento; unico (0 repeticoes em 327.095 linhas)."
  },
  {
    campo: "cod_julgamento",
    origem: "etce.Resultado_Sessao_Item_Julgamento.cod_julgamento",
    tipoSql: "int",
    anulavel: true,
    marca: "(codigo de dominio, nao identificador)",
    observacao:
      "APESAR DO NOME, nao identifica o julgamento: e codigo de dominio (224 valores distintos, 5.202 nulos). Semantica PENDENTE DE HOMOLOGACAO."
  }
];
