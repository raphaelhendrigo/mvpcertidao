/**
 * AUDITORIA INDEPENDENTE do inventario restrito de CNPJs.
 *
 * `npm run inventario:auditar:v4 -- --arquivo "C:\\caminho\\arquivo.xlsx"`
 *
 * ## Por que este script existe
 *
 * A validacao interna do exportador compara agregado contra detalhe — os dois
 * produzidos pelo MESMO codigo. Quando `cod_processo` foi tratado como inteiro,
 * `Number()` devolveu `NaN` em toda linha, a contagem de processos distintos
 * colapsou para 1 e as DOZE checagens internas aprovaram, porque agregado e
 * detalhe estavam igualmente errados. Um pipeline nao pode ser a referencia de si
 * mesmo.
 *
 * Este auditor quebra esse circulo. Ele NAO importa o exportador, seus
 * agregadores nem seus normalizadores de identificador: le o XLSX ja gravado como
 * um arquivo qualquer, escreve as suas PROPRIAS consultas de censo contra a
 * replica e recalcula tudo do zero. So compartilha a infraestrutura generica de
 * conexao somente leitura, que nao conhece regra de negocio.
 *
 * ## Seguranca
 *
 * Somente leitura. Nenhum CNPJ, nome, processo, protocolo ou item de sessao e
 * impresso: a saida tem apenas contagens, nomes de coluna e veredictos.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import ExcelJS from "exceljs";
import sql from "mssql";
import { closeSqlPool, executeReadOnlyQuery } from "../../src/server/db/sqlServer";

// ---------------------------------------------------------------------------
// Estrutura esperada do artefato. Declarada AQUI, nao importada: se o exportador
// renomear uma aba sem querer, o auditor precisa reprovar, nao concordar.
// ---------------------------------------------------------------------------
const ABAS_ESPERADAS = [
  "LEIA_ME",
  "Resumo",
  "CNPJs_Distintos",
  "Cadastros_Por_CNPJ",
  "Cadastros_Sem_CNPJ",
  "Processos_Por_CNPJ",
  "Julgamentos_Por_CNPJ",
  "CNPJs_Multiplos_Cadastros",
  "Nomes_Multiplos_CNPJs",
  "CNPJs_invalidos",
  "Metadados_Execucao",
  "Dicionario_Dados"
];

/** Colunas que carregam identificador OPACO: devem permanecer texto. */
const COLUNAS_IDENTIFICADOR: Record<string, string[]> = {
  Processos_Por_CNPJ: ["cod_processo"],
  Julgamentos_Por_CNPJ: ["cod_processo", "cod_protocolo", "cod_sessao_item", "cod_registro_julgamento"]
};

/** Textos que denunciam identificador destruido por conversao. */
const LIXO_DE_CONVERSAO = new Set(["", "nan", "null", "undefined", "[object object]", "infinity", "-infinity"]);

const CPF = /\b\d{11}\b|\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/;
/** Colunas numericas/data e identificadores tecnicos, isentos da varredura de CPF. */
const ISENTOS_CPF = new Set([
  "cnpj_original", "cnpj_formatado", "cnpj_normalizado", "cnpjs_formatados",
  "cod_pessoa", "cod_pessoas", "cod_pessoas_vinculados", "cod_pessoa_principal",
  "cod_processo", "cod_protocolo", "cod_sessao_item", "cod_registro_julgamento", "cod_julgamento",
  "cod_tipo_processo", "numero_processo", "numero_processo_formatado", "ano_processo",
  "data_autuacao", "primeira_data_processual_mapeada", "ultima_data_processual_mapeada",
  "data_decisao", "data_inicio_transito", "data_fim_transito",
  "data_primeira_decisao", "data_ultima_decisao", "data_primeiro_transito", "data_ultimo_transito"
]);

type Achado = {
  id: string;
  descricao: string;
  aprovada: boolean;
  bloqueante: boolean;
  detalhe: string;
};

const achados: Achado[] = [];
function checar(id: string, descricao: string, bloqueante: boolean, aprovada: boolean, detalhe: string): void {
  achados.push({ id, descricao, aprovada, bloqueante, detalhe });
}

function argumento(nome: string): string | null {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

function texto(valor: ExcelJS.CellValue | undefined): string {
  if (valor === null || valor === undefined) return "";
  if (valor instanceof Date) return valor.toISOString();
  if (typeof valor === "object") {
    const v = valor as Record<string, unknown>;
    if (typeof v.text === "string") return v.text;
    if (v.result !== undefined) return String(v.result ?? "");
    if (Array.isArray(v.richText)) return (v.richText as Array<{ text: string }>).map((r) => r.text).join("");
  }
  return String(valor);
}

// ---------------------------------------------------------------------------
// CENSOS PROPRIOS. Escritos aqui, do zero, sem reaproveitar nada do exportador.
// ---------------------------------------------------------------------------
type Censo = {
  vinculosBrutos: number;
  processosDistintosBrutos: number;
  documentosComProcesso: number;
  julgamentosBrutos: number;
  itensSessaoBrutos: number;
  documentosComJulgamento: number;
  protocolosCompartilhados: number;
  itensEmMaisDeUmProcesso: number;
  processosComProtocoloNulo: number;
  anoMinimo: number | null;
  anoMaximo: number | null;
};

/**
 * Universo de documentos: cadastros de pessoa juridica com CNPJ preenchido.
 * Deliberadamente SEM validar digito verificador — o auditor mede o BRUTO, e a
 * diferenca para o exportado e justamente o que precisa ser reconciliado.
 */
const CTE_UNIVERSO = `
  WITH universo AS (
    SELECT pj.cod_pessoa AS codPessoa, LTRIM(RTRIM(pj.cnpj)) AS documento
      FROM comum.pessoa_juridica pj
     WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(pj.cnpj)) <> ''
  )`;

async function medirCenso(): Promise<Censo> {
  const [processos] = await executeReadOnlyQuery<{
    vinculosBrutos: number;
    processosDistintosBrutos: number;
    documentosComProcesso: number;
    anoMinimo: number | null;
    anoMaximo: number | null;
  }>(
    `${CTE_UNIVERSO}
     SELECT COUNT_BIG(*)                             AS vinculosBrutos,
            COUNT(DISTINCT ip.cod_processo)          AS processosDistintosBrutos,
            COUNT(DISTINCT u.documento)              AS documentosComProcesso,
            MIN(pr.ano)                              AS anoMinimo,
            MAX(pr.ano)                              AS anoMaximo
       FROM universo u
       JOIN etce.interessado_processo ip ON ip.cod_pessoa = u.codPessoa
       LEFT JOIN etce.processo pr ON pr.cod = ip.cod_processo`,
    (r) => r
  );

  const [julgamentos] = await executeReadOnlyQuery<{
    julgamentosBrutos: number;
    itensSessaoBrutos: number;
    documentosComJulgamento: number;
  }>(
    `${CTE_UNIVERSO}
     SELECT COUNT_BIG(*)                        AS julgamentosBrutos,
            COUNT(DISTINCT rsi.cod)             AS itensSessaoBrutos,
            COUNT(DISTINCT u.documento)         AS documentosComJulgamento
       FROM universo u
       JOIN etce.interessado_processo ip ON ip.cod_pessoa = u.codPessoa
       JOIN etce.processo pr ON pr.cod = ip.cod_processo
       JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod_protocolo = pr.cod_protocolo
       JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod`,
    (r) => r
  );

  const [ambiguidade] = await executeReadOnlyQuery<{
    protocolosCompartilhados: number;
    itensEmMaisDeUmProcesso: number;
    processosComProtocoloNulo: number;
  }>(
    `SELECT
       (SELECT COUNT_BIG(*) FROM (
          SELECT pr.cod_protocolo FROM etce.processo pr
           WHERE pr.cod_protocolo IS NOT NULL
           GROUP BY pr.cod_protocolo HAVING COUNT(*) > 1) x)            AS protocolosCompartilhados,
       (SELECT COUNT_BIG(*) FROM (
          SELECT rsi.cod FROM etce.Resultado_Sessao_Item rsi
            JOIN etce.processo pr ON pr.cod_protocolo = rsi.cod_protocolo
           GROUP BY rsi.cod HAVING COUNT(DISTINCT pr.cod) > 1) y)       AS itensEmMaisDeUmProcesso,
       (SELECT COUNT_BIG(*) FROM etce.processo pr
         WHERE pr.cod_protocolo IS NULL)                                AS processosComProtocoloNulo`,
    (r) => r
  );

  return {
    vinculosBrutos: Number(processos.vinculosBrutos),
    processosDistintosBrutos: Number(processos.processosDistintosBrutos),
    documentosComProcesso: Number(processos.documentosComProcesso),
    julgamentosBrutos: Number(julgamentos.julgamentosBrutos),
    itensSessaoBrutos: Number(julgamentos.itensSessaoBrutos),
    documentosComJulgamento: Number(julgamentos.documentosComJulgamento),
    protocolosCompartilhados: Number(ambiguidade.protocolosCompartilhados),
    itensEmMaisDeUmProcesso: Number(ambiguidade.itensEmMaisDeUmProcesso),
    processosComProtocoloNulo: Number(ambiguidade.processosComProtocoloNulo),
    anoMinimo: processos.anoMinimo === null ? null : Number(processos.anoMinimo),
    anoMaximo: processos.anoMaximo === null ? null : Number(processos.anoMaximo)
  };
}

/** Tipo SQL real das colunas de identificador, lido do catalogo. */
async function medirTiposSql(): Promise<Array<{ chave: string; tipo: string; tamanho: number | null; anulavel: string }>> {
  const linhas = await executeReadOnlyQuery<{
    tabela: string; coluna: string; tipo: string; tamanho: number | null; anulavel: string;
  }>(
    `SELECT TOP (200)
            CONCAT(c.TABLE_SCHEMA, '.', c.TABLE_NAME) AS tabela,
            c.COLUMN_NAME                             AS coluna,
            c.DATA_TYPE                               AS tipo,
            c.CHARACTER_MAXIMUM_LENGTH                AS tamanho,
            c.IS_NULLABLE                             AS anulavel
       FROM INFORMATION_SCHEMA.COLUMNS c
      WHERE (c.TABLE_SCHEMA = @schema AND c.TABLE_NAME = @interessado AND c.COLUMN_NAME = @codProcesso)
         OR (c.TABLE_SCHEMA = @schema AND c.TABLE_NAME = @processo AND c.COLUMN_NAME IN (@cod, @codProtocolo))
         OR (c.TABLE_SCHEMA = @schema AND c.TABLE_NAME = @item AND c.COLUMN_NAME IN (@cod, @codProtocolo))
         OR (c.TABLE_SCHEMA = @schema AND c.TABLE_NAME = @julgamento AND c.COLUMN_NAME IN (@cod, @codSessaoItem, @codJulgamento))
      ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`,
    (r) =>
      r
        .input("schema", sql.NVarChar(128), "etce")
        .input("interessado", sql.NVarChar(128), "interessado_processo")
        .input("processo", sql.NVarChar(128), "processo")
        .input("item", sql.NVarChar(128), "Resultado_Sessao_Item")
        .input("julgamento", sql.NVarChar(128), "Resultado_Sessao_Item_Julgamento")
        .input("cod", sql.NVarChar(128), "cod")
        .input("codProcesso", sql.NVarChar(128), "cod_processo")
        .input("codProtocolo", sql.NVarChar(128), "cod_protocolo")
        .input("codSessaoItem", sql.NVarChar(128), "cod_sessao_item")
        .input("codJulgamento", sql.NVarChar(128), "cod_julgamento")
  );
  return linhas.map((l) => ({
    chave: `${l.tabela}.${l.coluna}`,
    tipo: String(l.tipo),
    tamanho: l.tamanho === null ? null : Number(l.tamanho),
    anulavel: String(l.anulavel)
  }));
}

// ---------------------------------------------------------------------------
// Leitura do XLSX
// ---------------------------------------------------------------------------
type LeituraPlanilha = {
  abas: string[];
  contagem: Record<string, number>;
  resumo: Map<string, string>;
  processos: {
    graos: Set<string>;
    processos: Set<string>;
    cnpjs: Set<string>;
    idsInvalidos: number;
    anoMin: number | null;
    anoMax: number | null;
    porCnpjProcessos: Map<string, Set<string>>;
  };
  julgamentos: {
    graos: Set<string>;
    julgamentos: Set<string>;
    itens: Set<string>;
    processos: Set<string>;
    cnpjs: Set<string>;
    idsInvalidos: number;
    comTransito: number;
    transitoInvertido: number;
    julgamentosPorCnpj: Map<string, Set<string>>;
  };
  agregadoCnpj: Map<string, Record<string, string>>;
  colunasTotalmenteVazias: string[];
  cpfDetectado: number;
  identificadorNaoTextual: string[];
};

async function lerPlanilha(caminho: string): Promise<LeituraPlanilha> {
  const abas: string[] = [];
  const contagem: Record<string, number> = {};
  const resumo = new Map<string, string>();
  const processos = {
    graos: new Set<string>(), processos: new Set<string>(), cnpjs: new Set<string>(),
    idsInvalidos: 0, anoMin: null as number | null, anoMax: null as number | null,
    porCnpjProcessos: new Map<string, Set<string>>()
  };
  const julgamentos = {
    graos: new Set<string>(), julgamentos: new Set<string>(), itens: new Set<string>(),
    processos: new Set<string>(), cnpjs: new Set<string>(), idsInvalidos: 0,
    comTransito: 0, transitoInvertido: 0, julgamentosPorCnpj: new Map<string, Set<string>>()
  };
  const agregadoCnpj = new Map<string, Record<string, string>>();
  const preenchidas = new Map<string, Set<string>>();
  const cabecalhosPorAba = new Map<string, string[]>();
  const identificadorNaoTextual: string[] = [];
  let cpfDetectado = 0;

  const reader = new ExcelJS.stream.xlsx.WorkbookReader(caminho, {
    entries: "emit", sharedStrings: "cache", hyperlinks: "ignore", styles: "ignore", worksheets: "emit"
  });

  for await (const ws of reader) {
    const aba = (ws as unknown as { name: string }).name;
    abas.push(aba);
    let cabecalhos: string[] = [];
    let linhas = 0;
    const idsDaAba = COLUNAS_IDENTIFICADOR[aba] ?? [];

    for await (const row of ws) {
      const brutos: ExcelJS.CellValue[] = Array.isArray(row.values) ? (row.values as ExcelJS.CellValue[]).slice(1) : [];
      const vals = brutos.map(texto);
      if (row.number === 1) {
        cabecalhos = vals;
        cabecalhosPorAba.set(aba, cabecalhos);
        preenchidas.set(aba, new Set());
        continue;
      }
      linhas += 1;
      const g = (h: string) => { const i = cabecalhos.indexOf(h); return i >= 0 ? (vals[i] ?? "") : ""; };
      const cheias = preenchidas.get(aba)!;
      for (let i = 0; i < cabecalhos.length; i += 1) {
        if ((vals[i] ?? "") !== "") cheias.add(cabecalhos[i]!);
        if (!ISENTOS_CPF.has(cabecalhos[i] ?? "") && CPF.test(vals[i] ?? "")) cpfDetectado += 1;
      }

      // Identificadores opacos: precisam chegar como TEXTO na celula. Um numero
      // aqui significa que alguem converteu no caminho.
      for (const idCol of idsDaAba) {
        const i = cabecalhos.indexOf(idCol);
        if (i < 0) continue;
        const bruto = brutos[i];
        if (typeof bruto === "number") identificadorNaoTextual.push(`${aba}.${idCol}`);
        if (LIXO_DE_CONVERSAO.has(String(vals[i] ?? "").trim().toLowerCase())) {
          if (aba === "Processos_Por_CNPJ") processos.idsInvalidos += 1;
          else julgamentos.idsInvalidos += 1;
        }
      }

      if (aba === "Resumo") resumo.set(g("campo"), g("valor"));

      if (aba === "CNPJs_Distintos") {
        agregadoCnpj.set(g("cnpj_normalizado"), Object.fromEntries(cabecalhos.map((h, i) => [h, vals[i] ?? ""])));
      }

      if (aba === "Processos_Por_CNPJ") {
        const cnpj = g("cnpj_normalizado");
        const proc = g("cod_processo");
        processos.graos.add([cnpj, g("cod_pessoa"), proc, g("tipo_interessado"), g("qualificacao_interessado"), g("origem_vinculo")].join("|"));
        processos.processos.add(proc);
        processos.cnpjs.add(cnpj);
        const s = processos.porCnpjProcessos.get(cnpj) ?? new Set<string>();
        s.add(proc);
        processos.porCnpjProcessos.set(cnpj, s);
        const ano = Number(g("ano_processo"));
        if (Number.isFinite(ano) && ano > 0) {
          processos.anoMin = processos.anoMin === null ? ano : Math.min(processos.anoMin, ano);
          processos.anoMax = processos.anoMax === null ? ano : Math.max(processos.anoMax, ano);
        }
      }

      if (aba === "Julgamentos_Por_CNPJ") {
        const cnpj = g("cnpj_normalizado");
        // ATENCAO AO NOME: o identificador do julgamento e `cod_registro_julgamento`
        // (`rsij.cod`). `cod_julgamento` e codigo de DOMINIO — 224 valores para
        // 327.095 registros. Uma versao anterior deste auditor usou a coluna
        // errada aqui e acusou falso positivo de grao repetido. O nome engana, e
        // e por isso que o grao do exportador tambem nao o usa.
        julgamentos.graos.add(
          [cnpj, g("cod_pessoa"), g("cod_processo"), g("cod_sessao_item"), g("cod_registro_julgamento")].join("|")
        );
        julgamentos.julgamentos.add(g("cod_registro_julgamento"));
        julgamentos.itens.add(g("cod_sessao_item"));
        julgamentos.processos.add(g("cod_processo"));
        julgamentos.cnpjs.add(cnpj);
        // Julgamentos DISTINTOS por CNPJ — nao contagem de linhas. Sao coisas
        // diferentes: o mesmo julgamento pode alcancar o CNPJ por processos
        // distintos, e confundi-las inflaria o agregado.
        const porCnpjSet = julgamentos.julgamentosPorCnpj.get(cnpj) ?? new Set<string>();
        porCnpjSet.add(g("cod_registro_julgamento"));
        julgamentos.julgamentosPorCnpj.set(cnpj, porCnpjSet);
        if (g("possui_transito_mapeado") === "SIM") julgamentos.comTransito += 1;
        const ini = g("data_inicio_transito");
        const fim = g("data_fim_transito");
        if (ini !== "" && fim !== "" && ini > fim) julgamentos.transitoInvertido += 1;
      }
    }
    contagem[aba] = linhas;
  }

  // Coluna 100% vazia: o sintoma classico de campo que nao foi projetado e
  // ninguem percebeu. So vale para abas com linha.
  const colunasTotalmenteVazias: string[] = [];
  for (const [aba, cabecalhos] of cabecalhosPorAba) {
    if ((contagem[aba] ?? 0) === 0) continue;
    const cheias = preenchidas.get(aba) ?? new Set<string>();
    for (const h of cabecalhos) if (h !== "" && !cheias.has(h)) colunasTotalmenteVazias.push(`${aba}.${h}`);
  }

  return {
    abas, contagem, resumo, processos, julgamentos, agregadoCnpj,
    colunasTotalmenteVazias, cpfDetectado, identificadorNaoTextual
  };
}

async function main(): Promise<void> {
  const caminho = argumento("arquivo");
  if (!caminho) throw new Error("Informe --arquivo <caminho do xlsx>.");
  if (!fs.existsSync(caminho)) throw new Error("Arquivo nao encontrado.");

  const bytes = fs.readFileSync(caminho);
  const sha256 = createHash("sha256").update(bytes).digest("hex").toUpperCase();

  const p = await lerPlanilha(caminho);
  const censo = await medirCenso();
  const tipos = await medirTiposSql();
  const numeroDoResumo = (campo: string): number => Number((p.resumo.get(campo) ?? "").replace(/\D/g, "") || Number.NaN);

  // --- Estrutura -----------------------------------------------------------
  checar("AUD-01", "As abas esperadas existem, na ordem declarada.", true,
    JSON.stringify(p.abas) === JSON.stringify(ABAS_ESPERADAS),
    `abas=${p.abas.length} esperadas=${ABAS_ESPERADAS.length}`);

  checar("AUD-02", "Nenhum padrao de CPF fora das colunas isentas.", true,
    p.cpfDetectado === 0, `ocorrencias=${p.cpfDetectado}`);

  // --- Tipos e identificadores --------------------------------------------
  const codProcessoSql = tipos.find((t) => t.chave === "etce.interessado_processo.cod_processo");
  const textual = new Set(["varchar", "nvarchar", "char", "nchar"]);
  checar("AUD-03", "cod_processo e coluna TEXTUAL no catalogo do SQL Server.", true,
    Boolean(codProcessoSql && textual.has(codProcessoSql.tipo.toLowerCase())),
    `tipo=${codProcessoSql?.tipo ?? "nao encontrado"} tamanho=${codProcessoSql?.tamanho ?? "-"}`);

  checar("AUD-04", "Identificadores opacos chegaram ao XLSX como TEXTO, nunca como numero.", true,
    p.identificadorNaoTextual.length === 0,
    `colunas_numericas=${[...new Set(p.identificadorNaoTextual)].join(", ") || "nenhuma"}`);

  checar("AUD-05", "Nenhum identificador virou NaN/null/undefined/vazio.", true,
    p.processos.idsInvalidos === 0 && p.julgamentos.idsInvalidos === 0,
    `processos=${p.processos.idsInvalidos} julgamentos=${p.julgamentos.idsInvalidos}`);

  // --- Cardinalidade de processos, recalculada do arquivo ------------------
  checar("AUD-06", "Grao de Processos_Por_CNPJ e unico no arquivo final.", true,
    p.processos.graos.size === (p.contagem.Processos_Por_CNPJ ?? -1),
    `chaves=${p.processos.graos.size} linhas=${p.contagem.Processos_Por_CNPJ ?? 0}`);

  checar("AUD-07", "Processos distintos recontados do arquivo batem com o Resumo.", true,
    p.processos.processos.size === numeroDoResumo("total_processos_distintos"),
    `arquivo=${p.processos.processos.size} resumo=${p.resumo.get("total_processos_distintos") ?? "-"}`);

  checar("AUD-08", "Cardinalidade de cod_processo nao colapsou.", true,
    !((p.contagem.Processos_Por_CNPJ ?? 0) >= 100 && p.processos.processos.size <= 1),
    `linhas=${p.contagem.Processos_Por_CNPJ ?? 0} processos=${p.processos.processos.size}`);

  checar("AUD-09", "Linhas processuais nao excedem o censo bruto medido pelo AUDITOR.", true,
    (p.contagem.Processos_Por_CNPJ ?? 0) <= censo.vinculosBrutos,
    `arquivo=${p.contagem.Processos_Por_CNPJ ?? 0} censo_independente=${censo.vinculosBrutos}`);

  checar("AUD-10", "Processos distintos exportados nao excedem o censo bruto.", true,
    p.processos.processos.size <= censo.processosDistintosBrutos,
    `arquivo=${p.processos.processos.size} censo_independente=${censo.processosDistintosBrutos}`);

  // --- Cardinalidade de julgamentos ---------------------------------------
  const linhasJulg = p.contagem.Julgamentos_Por_CNPJ ?? 0;
  checar("AUD-11", "Grao de Julgamentos_Por_CNPJ e unico no arquivo final.", true,
    p.julgamentos.graos.size === linhasJulg,
    `chaves=${p.julgamentos.graos.size} linhas=${linhasJulg}`);

  checar("AUD-12", "Linhas de julgamento nao excedem o censo bruto medido pelo AUDITOR.", true,
    linhasJulg <= censo.julgamentosBrutos,
    `arquivo=${linhasJulg} censo_independente=${censo.julgamentosBrutos}`);

  checar("AUD-13", "Cardinalidade de cod_sessao_item e cod_julgamento nao colapsou.", true,
    !(linhasJulg >= 100 && (p.julgamentos.itens.size <= 1 || p.julgamentos.julgamentos.size <= 1)),
    `linhas=${linhasJulg} itens=${p.julgamentos.itens.size} julgamentos=${p.julgamentos.julgamentos.size}`);

  checar("AUD-14", "Todo processo do detalhe de julgamentos existe em Processos_Por_CNPJ.", true,
    [...p.julgamentos.processos].every((x) => p.processos.processos.has(x)),
    `processos_julgados=${p.julgamentos.processos.size} orfaos=${[...p.julgamentos.processos].filter((x) => !p.processos.processos.has(x)).length}`);

  checar("AUD-15", "CNPJs com julgamento sao subconjunto dos CNPJs com processo.", true,
    [...p.julgamentos.cnpjs].every((x) => p.processos.cnpjs.has(x)),
    `cnpjs_com_julgamento=${p.julgamentos.cnpjs.size} fora=${[...p.julgamentos.cnpjs].filter((x) => !p.processos.cnpjs.has(x)).length}`);

  // ATENCAO, nao bloqueio: mede a qualidade do dado INSTITUCIONAL, nao a
  // integridade do inventario. Os registros seguem na planilha, marcados
  // DADO CONFLITANTE — descarta-los exigiria decidir qual data esta errada.
  checar("AUD-16", "Transito: data de inicio nunca posterior a data de fim (qualidade da FONTE).", false,
    p.julgamentos.transitoInvertido === 0,
    `invertidos=${p.julgamentos.transitoInvertido} (PRESERVADOS e sinalizados; pendente de correcao institucional)`);

  // --- Agregado x detalhe, recalculado ------------------------------------
  let divergentesProc = 0;
  let divergentesJulg = 0;
  for (const [cnpj, linha] of p.agregadoCnpj) {
    const declaradoProc = linha.quantidade_processos_distintos ?? "";
    const realProc = p.processos.porCnpjProcessos.get(cnpj)?.size ?? 0;
    if (linha.cnpj_valido === "SIM" && String(realProc) !== declaradoProc) divergentesProc += 1;
    const declaradoJulg = linha.quantidade_julgamentos ?? "";
    const realJulg = p.julgamentos.julgamentosPorCnpj.get(cnpj)?.size ?? 0;
    if (linha.cnpj_valido === "SIM" && declaradoJulg !== "" && String(realJulg) !== declaradoJulg) divergentesJulg += 1;
  }
  checar("AUD-17", "Agregado processual da aba principal reproduz a recontagem do detalhe.", true,
    divergentesProc === 0, `divergentes=${divergentesProc}`);
  checar("AUD-18", "Agregado de julgamentos da aba principal reproduz a recontagem do detalhe.", true,
    divergentesJulg === 0, `divergentes=${divergentesJulg}`);

  // --- Qualidade estrutural -----------------------------------------------
  checar("AUD-19", "Nenhuma coluna fica 100% vazia sem status explicito.", false,
    p.colunasTotalmenteVazias.length === 0,
    `colunas=${p.colunasTotalmenteVazias.join(", ") || "nenhuma"}`);

  checar("AUD-20", "O relacionamento por PROTOCOLO nao e declarado como FK.", true,
    !(p.resumo.get("relacionamento_julgamento") ?? "").includes("FK_CONFIRMADA"),
    `declarado=${p.resumo.get("relacionamento_julgamento") ?? "(campo ausente)"}`);

  // --- Ambiguidade medida pelo auditor ------------------------------------
  checar("AUD-21", "Ambiguidade do join por protocolo medida de forma independente.", false,
    censo.itensEmMaisDeUmProcesso === 0,
    `protocolos_compartilhados=${censo.protocolosCompartilhados} itens_em_mais_de_um_processo=${censo.itensEmMaisDeUmProcesso} processos_sem_protocolo=${censo.processosComProtocoloNulo}`);

  checar("AUD-22", "Intervalo temporal do arquivo esta contido no intervalo da fonte.", false,
    p.processos.anoMin !== null && censo.anoMinimo !== null && p.processos.anoMin >= censo.anoMinimo,
    `arquivo=${p.processos.anoMin}..${p.processos.anoMax} fonte=${censo.anoMinimo}..${censo.anoMaximo}`);

  // --- Saida ---------------------------------------------------------------
  const reprovadasBloqueantes = achados.filter((a) => !a.aprovada && a.bloqueante);
  const reprovadasAtencao = achados.filter((a) => !a.aprovada && !a.bloqueante);

  console.info("=== AUDITORIA INDEPENDENTE DO INVENTARIO ===");
  console.info(`arquivo   : ${caminho}`);
  console.info(`sha256    : ${sha256}`);
  console.info(`tamanho   : ${(bytes.length / 1024 / 1024).toFixed(2)} MB`);
  console.info("");
  console.info("-- abas lidas --");
  for (const [k, v] of Object.entries(p.contagem)) console.info(`   ${k.padEnd(28)} ${String(v).padStart(8)}`);
  console.info("");
  console.info("-- censo medido pelo PROPRIO auditor (consultas independentes) --");
  console.info(`   vinculos_brutos            ${censo.vinculosBrutos}`);
  console.info(`   processos_distintos_brutos ${censo.processosDistintosBrutos}`);
  console.info(`   documentos_com_processo    ${censo.documentosComProcesso}`);
  console.info(`   julgamentos_brutos         ${censo.julgamentosBrutos}`);
  console.info(`   itens_sessao_brutos        ${censo.itensSessaoBrutos}`);
  console.info(`   documentos_com_julgamento  ${censo.documentosComJulgamento}`);
  console.info(`   intervalo_anos_fonte       ${censo.anoMinimo}..${censo.anoMaximo}`);
  console.info("");
  console.info("-- tipos SQL dos identificadores --");
  for (const t of tipos) console.info(`   ${t.chave.padEnd(52)} ${t.tipo}${t.tamanho ? `(${t.tamanho})` : ""} nulo=${t.anulavel}`);
  console.info("");
  console.info(`-- checagens (${achados.filter((a) => a.aprovada).length}/${achados.length} aprovadas) --`);
  for (const a of achados) {
    console.info(`   ${a.id} ${a.aprovada ? "APROVADA " : "REPROVADA"} [${a.bloqueante ? "BLOQUEIA" : "ATENCAO "}] ${a.descricao}`);
    console.info(`        ${a.detalhe}`);
  }
  console.info("");
  console.info(`RESULTADO: bloqueios=${reprovadasBloqueantes.length} atencoes=${reprovadasAtencao.length}`);
  process.exitCode = reprovadasBloqueantes.length === 0 ? 0 : 1;
}

main()
  .catch((erro: unknown) => {
    console.error(`[auditoria] Falha: ${erro instanceof Error ? erro.message : "desconhecida"}`);
    process.exitCode = 1;
  })
  .finally(() => closeSqlPool());
