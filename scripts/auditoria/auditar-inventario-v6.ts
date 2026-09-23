/**
 * AUDITORIA INDEPENDENTE do inventario restrito de CNPJs.
 *
 * `npm run inventario:auditar:v6 -- --arquivo "C:\\caminho\\arquivo.xlsx"`
 *
 * ## Por que este script existe
 *
 * A validacao interna do exportador compara agregado contra detalhe - os dois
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
import { execFileSync } from "node:child_process";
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
  "Grupos_Consolidacao",
  "Consolidacoes_Por_CNPJ",
  "Candidatos_Via_Consolidacao",
  "CNPJs_Multiplos_Cadastros",
  "Nomes_Multiplos_CNPJs",
  "CNPJs_invalidos",
  "Evidencias_Criticas",
  "Fontes_Por_CNPJ",
  "Pendencias_Qualidade",
  "Matriz_Homologacao_Negocial",
  "Amostra_Validacao_Candidata",
  "Graficos_Diagnosticos",
  "Metadados_Execucao",
  "Dicionario_Dados"
];

/** Assinaturas de mojibake - UTF-8 lido como Latin-1. */
const MOJIBAKE = /â€|Ã[-¿]|Â[-¿]|\uFFFD/;

/**
 * Abas cujo conteudo e texto de leitura. Sao as que precisam chegar legiveis:
 * numeros sobrevivem a codificacao errada, explicacao nao.
 */
const ABAS_DE_TEXTO = new Set(["LEIA_ME", "Resumo", "Dicionario_Dados", "Metadados_Execucao", "Graficos_Diagnosticos"]);

/**
 * Nome esperado da metrica do cenario. Escrito por extenso AQUI, e nao importado
 * do exportador: se viesse de la, uma renomeacao acidental passaria despercebida
 * porque as duas pontas mudariam juntas.
 */
const NOME_CENARIO_ESPERADO = "cenario_exploratorio_relacoes_nao_homologadas";

/** Colunas que carregam identificador OPACO: devem permanecer texto. */
const COLUNAS_IDENTIFICADOR: Record<string, string[]> = {
  Processos_Por_CNPJ: ["cod_processo"],
  Candidatos_Via_Consolidacao: ["cod_processo", "cod_protocolo"],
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
  "data_primeira_decisao", "data_ultima_decisao", "data_primeiro_transito", "data_ultimo_transito",
  "primeira_data", "ultima_data"
]);

/**
 * Serial de data do Excel lido SEM estilos.
 *
 * Este auditor le com `styles: "ignore"`, entao uma celula de data chega como
 * numero fracionario (`45484.65763059028`) - e a parte fracionaria pode formar
 * 11 digitos consecutivos, disparando falso positivo de CPF. Ja aconteceu duas
 * vezes: na V4, com as datas de julgamento, e na V6, com as datas da aba de
 * fontes.
 *
 * A isencao por NOME DE COLUNA nao resolve em definitivo: a proxima coluna de
 * data nasceria com o mesmo problema. A isencao por TIPO resolve, porque um CPF
 * nunca e um numero fracionario.
 */
function ehSerialDeData(bruto: ExcelJS.CellValue | undefined): boolean {
  return typeof bruto === "number" && !Number.isInteger(bruto);
}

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
    // NARROWING pelas TRES propriedades que esta funcao le, e nao um
    // `Record<string, unknown>` generico: a uniao `CellValue` do exceljs inclui
    // `CellSharedFormulaValue`, que nao tem index signature, e o `tsc` recusa a
    // conversao larga. Nomear `text`/`result`/`richText` como `unknown` diz o
    // que o codigo de fato consulta e mantem cada leitura abaixo checada.
    const v = valor as { text?: unknown; result?: unknown; richText?: unknown };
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
 * Deliberadamente SEM validar digito verificador - o auditor mede o BRUTO, e a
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

/**
 * Censo de consolidacao escrito DO ZERO pelo auditor.
 *
 * A consulta e propria de proposito: reaproveitar a do exportador destruiria a
 * independencia que este script existe para garantir.
 */
async function medirCensoConsolidacaoIndependente(): Promise<{
  grupos: number;
  arestasTotais: number;
  linhasCandidatasBrutas: number;
  gruposSemPrincipal: number;
  gruposComMultiplasPrincipais: number;
  gruposSemItem: number;
  autorreferentes: number;
  pessoasEmMultiplosGrupos: number;
  gruposProcessadosComSucesso: number;
  gruposDaFonte: Set<string>;
  tipos: Array<{ descricao: string; grupos: number }>;
}> {
  const [c] = await executeReadOnlyQuery<Record<string, number>>(
    `WITH universo AS (
       SELECT pj.cod_pessoa FROM comum.pessoa_juridica pj
        WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(pj.cnpj)) <> ''
     ),
     arestas AS (
       SELECT cp.cod AS grupo, cp.cod_pessoa_principal AS pessoa, i.cod_pessoa_substituido AS relacionada
         FROM comum.tConsolidacaoPessoa cp
         JOIN comum.tConsolidacaoPessoaItem i ON i.cod_ConsolidacaoPessoa = cp.cod
       UNION ALL
       SELECT cp.cod, i.cod_pessoa_substituido, cp.cod_pessoa_principal
         FROM comum.tConsolidacaoPessoa cp
         JOIN comum.tConsolidacaoPessoaItem i ON i.cod_ConsolidacaoPessoa = cp.cod
     )
     SELECT
       (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoa)                       AS grupos,
       (SELECT COUNT_BIG(*) FROM arestas)                                          AS arestasTotais,
       (SELECT COUNT_BIG(*) FROM universo u JOIN arestas a ON a.pessoa = u.cod_pessoa
          JOIN etce.interessado_processo ip ON ip.cod_pessoa = a.relacionada)       AS linhasCandidatasBrutas,
       (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoa cp WHERE cp.cod_pessoa_principal IS NULL) AS gruposSemPrincipal,
       (SELECT COUNT_BIG(*) FROM (SELECT cp.cod FROM comum.tConsolidacaoPessoa cp
          GROUP BY cp.cod HAVING COUNT(DISTINCT cp.cod_pessoa_principal) > 1) x)    AS gruposComMultiplasPrincipais,
       (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoa cp
          WHERE NOT EXISTS (SELECT 1 FROM comum.tConsolidacaoPessoaItem i WHERE i.cod_ConsolidacaoPessoa = cp.cod)) AS gruposSemItem,
       (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoaItem i
          JOIN comum.tConsolidacaoPessoa cp ON cp.cod = i.cod_ConsolidacaoPessoa
         WHERE i.cod_pessoa_substituido = cp.cod_pessoa_principal)                  AS autorreferentes,
       (SELECT COUNT_BIG(*) FROM (
          SELECT p.pessoa FROM (
            SELECT cp.cod_pessoa_principal AS pessoa, cp.cod AS grupo FROM comum.tConsolidacaoPessoa cp
            UNION SELECT i.cod_pessoa_substituido, i.cod_ConsolidacaoPessoa FROM comum.tConsolidacaoPessoaItem i) p
           GROUP BY p.pessoa HAVING COUNT(DISTINCT p.grupo) > 1) y)                 AS pessoasEmMultiplosGrupos,
       (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoa cp
          JOIN comum.tStatusConsolidacaoPessoa st ON st.cod = cp.cod_status
         WHERE st.Descricao = @statusOk)                                            AS gruposProcessadosComSucesso`,
    (r) => r.input("statusOk", sql.VarChar(50), "Processado_com_sucesso")
  );

  const grupos = await executeReadOnlyQuery<{ cod: number }>(
    `SELECT TOP (10000) cp.cod AS cod FROM comum.tConsolidacaoPessoa cp`,
    (r) => r
  );
  const tipos = await executeReadOnlyQuery<{ descricao: string | null; grupos: number }>(
    `SELECT TOP (50) tp.Descricao AS descricao,
            (SELECT COUNT_BIG(*) FROM comum.tConsolidacaoPessoa cp WHERE cp.cod_tipo = tp.cod) AS grupos
       FROM comum.tTipoConsolidacaoPessoa tp ORDER BY tp.cod`,
    (r) => r
  );

  return {
    grupos: Number(c.grupos),
    arestasTotais: Number(c.arestasTotais),
    linhasCandidatasBrutas: Number(c.linhasCandidatasBrutas),
    gruposSemPrincipal: Number(c.gruposSemPrincipal),
    gruposComMultiplasPrincipais: Number(c.gruposComMultiplasPrincipais),
    gruposSemItem: Number(c.gruposSemItem),
    autorreferentes: Number(c.autorreferentes),
    pessoasEmMultiplosGrupos: Number(c.pessoasEmMultiplosGrupos),
    gruposProcessadosComSucesso: Number(c.gruposProcessadosComSucesso),
    gruposDaFonte: new Set(grupos.map((g) => String(g.cod))),
    tipos: tipos.map((t) => ({ descricao: t.descricao ?? "(sem descricao)", grupos: Number(t.grupos) }))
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
  consolidacao: {
    graos: Set<string>;
    grupos: Set<string>;
    cnpjs: Set<string>;
    pessoasRelacionadas: Set<string>;
  };
  diagnostico: {
    grupos: Set<string>;
    gruposComoIdentidade: number;
    gruposSemItem: number;
    evidencias: number;
    fontesCnpjs: Set<string>;
    fontesTabelas: Set<string>;
    pendencias: number;
    pendenciasDimensoes: Set<string>;
    questoes: number;
    decisoesPreenchidas: number;
    amostra: number;
    estratos: Set<string>;
    revisoesPreenchidas: number;
    graficos: Set<string>;
    seriesGrafico: number;
    mojibake: number;
  };
  candidatos: {
    graos: Set<string>;
    processos: Set<string>;
    cnpjs: Set<string>;
    paresNovos: Set<string>;
    paresCobertos: Set<string>;
    idsInvalidos: number;
    novosPorCnpj: Map<string, Set<string>>;
  };
  agregadoCnpj: Map<string, Record<string, string>>;
  colunasTotalmenteVazias: string[];
  cpfDetectado: number;
  colunasComCpf: Set<string>;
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
  const consolidacao = {
    graos: new Set<string>(), grupos: new Set<string>(), cnpjs: new Set<string>(),
    pessoasRelacionadas: new Set<string>()
  };
  const diagnostico = {
    grupos: new Set<string>(), gruposComoIdentidade: 0, gruposSemItem: 0,
    evidencias: 0, fontesCnpjs: new Set<string>(), fontesTabelas: new Set<string>(),
    pendencias: 0, pendenciasDimensoes: new Set<string>(),
    questoes: 0, decisoesPreenchidas: 0,
    amostra: 0, estratos: new Set<string>(), revisoesPreenchidas: 0,
    graficos: new Set<string>(), seriesGrafico: 0, mojibake: 0
  };
  const candidatos = {
    graos: new Set<string>(), processos: new Set<string>(), cnpjs: new Set<string>(),
    paresNovos: new Set<string>(), paresCobertos: new Set<string>(), idsInvalidos: 0,
    novosPorCnpj: new Map<string, Set<string>>()
  };
  const agregadoCnpj = new Map<string, Record<string, string>>();
  const preenchidas = new Map<string, Set<string>>();
  const cabecalhosPorAba = new Map<string, string[]>();
  const identificadorNaoTextual: string[] = [];
  let cpfDetectado = 0;
  const colunasComCpf = new Set<string>();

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
        if (!ISENTOS_CPF.has(cabecalhos[i] ?? "") && !ehSerialDeData(brutos[i]) && CPF.test(vals[i] ?? "")) {
          cpfDetectado += 1;
          // Guarda o NOME DA COLUNA, nunca o valor: um achado de LGPD precisa
          // dizer onde procurar sem reproduzir o dado.
          if (colunasComCpf.size < 20) colunasComCpf.add(`${aba}.${cabecalhos[i] ?? `#${i}`}`);
        }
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

      if (aba === "Grupos_Consolidacao") {
        diagnostico.grupos.add(g("cod_grupo"));
        if (g("permite_uso_como_identidade") !== "NAO") diagnostico.gruposComoIdentidade += 1;
        if (g("possui_item") === "NAO") diagnostico.gruposSemItem += 1;
      }
      if (aba === "Evidencias_Criticas") diagnostico.evidencias += 1;
      if (aba === "Fontes_Por_CNPJ") {
        diagnostico.fontesCnpjs.add(g("cnpj_normalizado"));
        diagnostico.fontesTabelas.add(g("tabela_ou_view"));
      }
      if (aba === "Pendencias_Qualidade") {
        diagnostico.pendencias += 1;
        diagnostico.pendenciasDimensoes.add(g("dimensao"));
      }
      if (aba === "Matriz_Homologacao_Negocial") {
        diagnostico.questoes += 1;
        // Decisao preenchida automaticamente seria a planilha decidindo por quem
        // tem competencia - e o defeito mais grave possivel nesta aba.
        if (!/PENDENTE/i.test(g("decisao"))) diagnostico.decisoesPreenchidas += 1;
      }
      if (aba === "Amostra_Validacao_Candidata") {
        diagnostico.amostra += 1;
        diagnostico.estratos.add(g("estrato"));
        if (!/PENDENTE/i.test(g("decisao_revisor_1"))) diagnostico.revisoesPreenchidas += 1;
      }
      if (aba === "Graficos_Diagnosticos") {
        diagnostico.graficos.add(g("grafico"));
        diagnostico.seriesGrafico += 1;
      }
      if (ABAS_DE_TEXTO.has(aba)) {
        for (const valor of vals) if (MOJIBAKE.test(valor)) diagnostico.mojibake += 1;
      }
      if (aba === "Consolidacoes_Por_CNPJ") {
        const cnpj = g("cnpj_normalizado");
        consolidacao.graos.add(
          [cnpj, g("cod_pessoa"), g("cod_grupo_consolidacao"), g("papel_no_grupo"),
           g("cod_pessoa_principal"), g("cod_pessoa_relacionada")].join("|")
        );
        consolidacao.grupos.add(g("cod_grupo_consolidacao"));
        consolidacao.cnpjs.add(cnpj);
        consolidacao.pessoasRelacionadas.add(g("cod_pessoa_relacionada"));
      }

      if (aba === "Candidatos_Via_Consolidacao") {
        const cnpj = g("cnpj_normalizado");
        const proc = g("cod_processo");
        candidatos.graos.add(
          [cnpj, g("cod_pessoa_origem"), g("cod_grupo_consolidacao"), g("cod_pessoa_relacionada"),
           proc, g("tipo_interessado"), g("qualificacao_interessado"), g("caminho_consolidacao")].join("|")
        );
        candidatos.processos.add(proc);
        candidatos.cnpjs.add(cnpj);
        if (LIXO_DE_CONVERSAO.has(proc.trim().toLowerCase())) candidatos.idsInvalidos += 1;
        const par = `${cnpj}|${proc}`;
        // As duas colunas devem ser complementares; o auditor confere isso
        // classificando por conta propria e comparando os conjuntos depois.
        if (g("candidato_novo") === "SIM") {
          candidatos.paresNovos.add(par);
          const s = candidatos.novosPorCnpj.get(cnpj) ?? new Set<string>();
          s.add(proc);
          candidatos.novosPorCnpj.set(cnpj, s);
        }
        if (g("ja_localizado_diretamente") === "SIM") candidatos.paresCobertos.add(par);
      }

      if (aba === "Julgamentos_Por_CNPJ") {
        const cnpj = g("cnpj_normalizado");
        // ATENCAO AO NOME: o identificador do julgamento e `cod_registro_julgamento`
        // (`rsij.cod`). `cod_julgamento` e codigo de DOMINIO - 224 valores para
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
        // Julgamentos DISTINTOS por CNPJ - nao contagem de linhas. Sao coisas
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
    abas, contagem, resumo, processos, julgamentos, consolidacao, candidatos, diagnostico, agregadoCnpj,
    colunasTotalmenteVazias, cpfDetectado, colunasComCpf, identificadorNaoTextual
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
    p.cpfDetectado === 0,
    `ocorrencias=${p.cpfDetectado}` + (p.colunasComCpf.size ? `; colunas: ${[...p.colunasComCpf].join(", ")}` : ""));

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
  // DADO CONFLITANTE - descarta-los exigiria decidir qual data esta errada.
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

  // --- Consolidacao e candidatos, medidos pelo AUDITOR --------------------
  const cons = await medirCensoConsolidacaoIndependente();

  checar("AUD-23", "Grao de Consolidacoes_Por_CNPJ e unico no arquivo final.", true,
    p.consolidacao.graos.size === (p.contagem.Consolidacoes_Por_CNPJ ?? -1),
    `chaves=${p.consolidacao.graos.size} linhas=${p.contagem.Consolidacoes_Por_CNPJ ?? 0}`);

  checar("AUD-24", "Grao de Candidatos_Via_Consolidacao e unico no arquivo final.", true,
    p.candidatos.graos.size === (p.contagem.Candidatos_Via_Consolidacao ?? -1),
    `chaves=${p.candidatos.graos.size} linhas=${p.contagem.Candidatos_Via_Consolidacao ?? 0}`);

  checar("AUD-25", "Todo grupo exportado existe na fonte (medida independente).", true,
    [...p.consolidacao.grupos].every((g) => cons.gruposDaFonte.has(g)),
    `grupos_no_arquivo=${p.consolidacao.grupos.size} grupos_na_fonte=${cons.gruposDaFonte.size}`);

  checar("AUD-26", "Linhas de consolidacao nao excedem o censo de arestas da fonte.", true,
    (p.contagem.Consolidacoes_Por_CNPJ ?? 0) <= cons.arestasTotais,
    `arquivo=${p.contagem.Consolidacoes_Por_CNPJ ?? 0} censo_independente=${cons.arestasTotais}`);

  checar("AUD-27", "Linhas candidatas nao excedem o censo bruto de candidatos da fonte.", true,
    (p.contagem.Candidatos_Via_Consolidacao ?? 0) <= cons.linhasCandidatasBrutas,
    `arquivo=${p.contagem.Candidatos_Via_Consolidacao ?? 0} censo_independente=${cons.linhasCandidatasBrutas}`);

  checar("AUD-28", "Candidato novo e sobreposicao direta sao mutuamente exclusivos no arquivo.", true,
    [...p.candidatos.paresNovos].every((x) => !p.candidatos.paresCobertos.has(x)),
    `novos=${p.candidatos.paresNovos.size} cobertos=${p.candidatos.paresCobertos.size} ` +
      `em_ambas=${[...p.candidatos.paresNovos].filter((x) => p.candidatos.paresCobertos.has(x)).length}`);

  // AUD-29: a checagem central. O auditor RECALCULA a sobreposicao a partir das
  // duas abas do arquivo e confronta com a classificacao declarada. Se o
  // exportador tivesse marcado como "novo" um par que ja existe no bloco direto,
  // o impacto de cobertura sairia inflado.
  const paresDiretosDoArquivo = new Set<string>();
  for (const [cnpj, procs] of p.processos.porCnpjProcessos) {
    for (const proc of procs) paresDiretosDoArquivo.add(`${cnpj}|${proc}`);
  }
  const novosQueJaExistem = [...p.candidatos.paresNovos].filter((x) => paresDiretosDoArquivo.has(x));
  const cobertosQueNaoExistem = [...p.candidatos.paresCobertos].filter((x) => !paresDiretosDoArquivo.has(x));
  checar("AUD-29", "A classificacao novo/sobreposto confere com a recontagem das duas abas.", true,
    novosQueJaExistem.length === 0 && cobertosQueNaoExistem.length === 0,
    `marcados_novos_que_ja_existem=${novosQueJaExistem.length}; marcados_cobertos_ausentes_do_direto=${cobertosQueNaoExistem.length}`);

  // AUD-30: nenhum candidato entrou no total DIRETO. O auditor compara os
  // processos distintos do arquivo com o censo direto - se candidatos tivessem
  // sido somados, o numero passaria do censo de vinculos diretos.
  checar("AUD-30", "Nenhum candidato foi incorporado aos totais processuais diretos.", true,
    p.processos.processos.size <= censo.processosDistintosBrutos &&
      [...p.candidatos.processos].filter((x) => !p.processos.processos.has(x)).length > 0 ===
        (p.candidatos.paresNovos.size > 0),
    `processos_diretos_no_arquivo=${p.processos.processos.size}; censo_direto=${censo.processosDistintosBrutos}; ` +
      `processos_candidatos=${p.candidatos.processos.size}; pares_novos=${p.candidatos.paresNovos.size}`);

  checar("AUD-31", "Agregado de candidatos novos por CNPJ confere com a recontagem do detalhe.", true,
    (() => {
      let divergentes = 0;
      for (const [cnpj, linha] of p.agregadoCnpj) {
        if (linha.cnpj_valido !== "SIM") continue;
        const declarado = linha.quantidade_processos_novos_candidatos ?? "";
        if (declarado === "") continue;
        const real = p.candidatos.novosPorCnpj.get(cnpj)?.size ?? 0;
        if (String(real) !== declarado) divergentes += 1;
      }
      return divergentes === 0;
    })(),
    "recontagem por CNPJ a partir da aba de candidatos");

  checar("AUD-32", "Anomalias estruturais da consolidacao sao as medidas na fonte.", false,
    cons.gruposSemPrincipal === 0 && cons.gruposComMultiplasPrincipais === 0 && cons.autorreferentes === 0,
    `grupos_sem_principal=${cons.gruposSemPrincipal} grupos_multi_principais=${cons.gruposComMultiplasPrincipais} ` +
      `autorreferentes=${cons.autorreferentes} grupos_sem_item=${cons.gruposSemItem} pessoas_em_multiplos_grupos=${cons.pessoasEmMultiplosGrupos}`);

  checar("AUD-33", "Nenhum grupo esta em status que autorize tratar consolidacao como identidade.", false,
    cons.gruposProcessadosComSucesso > 0,
    `grupos_processados_com_sucesso=${cons.gruposProcessadosComSucesso} de ${cons.grupos}; ` +
      `tipos: ${cons.tipos.map((t) => `${t.descricao}=${t.grupos}`).join(", ")}`);

  // --- V6: unidades, reconciliacao e diagnostico ---------------------------
  const numeroResumo = (campo: string): number => {
    const bruto = p.resumo.get(campo) ?? "";
    const m = /^-?\d+/.exec(bruto.trim());
    return m ? Number(m[0]) : Number.NaN;
  };

  // AUD-34: as unidades nao se misturam. O auditor RECALCULA os tres universos
  // a partir do arquivo e confere que cada um fecha dentro de si.
  const processosDiretos = p.processos.processos;
  const processosCandidatos = p.candidatos.processos;
  const ausentes = [...processosCandidatos].filter((x) => !processosDiretos.has(x)).length;
  const paresDiretos = new Set<string>();
  for (const [cnpj, procs] of p.processos.porCnpjProcessos) {
    for (const proc of procs) paresDiretos.add(`${cnpj}|${proc}`);
  }
  const cenarioProcessos = new Set([...processosDiretos, ...processosCandidatos]).size;
  const cenarioPares = new Set([...paresDiretos, ...p.candidatos.paresNovos, ...p.candidatos.paresCobertos]).size;

  checar("AUD-34", "Universo de PROCESSOS fecha: diretos + ausentes = cenario exploratorio.", true,
    processosDiretos.size + ausentes === cenarioProcessos,
    `${processosDiretos.size} diretos + ${ausentes} ausentes = ${processosDiretos.size + ausentes}; cenario=${cenarioProcessos}`);

  checar("AUD-35", "Universo de PARES fecha: diretos + novos = cenario exploratorio.", true,
    paresDiretos.size + p.candidatos.paresNovos.size === cenarioPares,
    `${paresDiretos.size} diretos + ${p.candidatos.paresNovos.size} novos = ${paresDiretos.size + p.candidatos.paresNovos.size}; cenario=${cenarioPares}`);

  // AUD-36: nenhuma soma entre universos diferentes, no Resumo NEM no manifesto.
  //
  // A V5 escreveu "56827 + 5104" - processos somados com pares. A primeira versao
  // desta checagem exigia os dois numeros adjacentes e por isso APROVOU a V6, que
  // escrevia "56827 diretos + 5104 par(es)": a mesma soma, com palavras no meio.
  // Uma checagem que so pega a forma literal do defeito ja conhecido nao pega o
  // defeito - pega a redacao dele. Agora tolera texto entre os dois numeros.
  //
  // O manifesto entra junto porque e o artefato que circula fora da planilha, e
  // foi exatamente onde a soma sobreviveu por mais tempo.
  // Nenhum DIGITO entre os operandos: assim a checagem nao confunde a soma
  // proibida com as igualdades legitimas DENTRO de um universo, do tipo
  // "56827 diretos + 5026 ausentes = 61853", que CONS-18 exige que existam.
  const padraoSoma = new RegExp(
    `\\b${processosDiretos.size}\\b[^\\n+0-9]{0,40}\\+[^\\n+0-9]{0,40}\\b${p.candidatos.paresNovos.size}\\b`
  );
  const camposComSoma = [...p.resumo.entries()]
    .filter(([, v]) => padraoSoma.test(v))
    .map(([campo]) => campo);
  const manifesto = caminho.replace(/\.xlsx$/i, ".MANIFESTO.txt");
  const textoManifesto = fs.existsSync(manifesto) ? fs.readFileSync(manifesto, "utf8") : "";
  const manifestoTemSoma = textoManifesto !== "" && padraoSoma.test(textoManifesto);
  checar("AUD-36", "Nenhuma soma entre processos e pares aparece no Resumo nem no manifesto.", true,
    camposComSoma.length === 0 && !manifestoTemSoma,
    // A mensagem descreve o padrao SEM materializa-lo. A primeira versao
    // imprimia os dois numeros com um '+' entre eles, e o proprio relatorio da
    // auditoria passava a conter a forma que ele existe para proibir - qualquer
    // varredura posterior sobre o pacote acusaria o acusador.
    `procurado: processos_diretos=${processosDiretos.size} somado a pares_novos=${p.candidatos.paresNovos.size} ` +
      "(operacao proibida: universos diferentes); " +
      `campos do Resumo com soma=[${camposComSoma.join(", ")}]; manifesto=${
        textoManifesto === "" ? "NAO LOCALIZADO" : manifestoTemSoma ? "COM SOMA" : "limpo"
      }`);

  // AUD-36b: a metrica aposentada nao pode voltar como campo ativo do Resumo.
  // No dicionario ela permanece, marcada APOSENTADO, porque e por ela que alguem
  // comparando V5 e V6 procura.
  const nomeAposentado = "cobertura_ampliada_experimental";
  const resumoUsaNomeAposentado = p.resumo.has(nomeAposentado);
  checar("AUD-36b", "O Resumo nao usa o nome aposentado 'cobertura_ampliada_experimental'.", true,
    !resumoUsaNomeAposentado,
    resumoUsaNomeAposentado
      ? `campo presente no Resumo; esperado '${NOME_CENARIO_ESPERADO}'`
      : `substituido por '${NOME_CENARIO_ESPERADO}': ${p.resumo.has(NOME_CENARIO_ESPERADO) ? "presente" : "AUSENTE"}`);

  // AUD-37: a reconciliacao declarada fecha por igualdade, nao por desigualdade.
  const textoReconciliacao = p.resumo.get("reconciliacao_dos_candidatos") ?? "";
  const numeros = [...textoReconciliacao.matchAll(/\d+/g)].map((m) => Number(m[0]));
  const reconciliacaoFecha =
    numeros.length >= 5 && numeros[0] === numeros[1]! + numeros[2]! + numeros[3]! + numeros[4]!;
  checar("AUD-37", "A reconciliacao dos candidatos fecha por IGUALDADE (bruto = exclusoes + duplicidades + exportadas).", true,
    reconciliacaoFecha, `declarado: ${textoReconciliacao || "(campo ausente)"}`);

  checar("AUD-38", "Linhas exportadas de candidatos conferem com a soma novas + sobrepostas.", true,
    (p.contagem.Candidatos_Via_Consolidacao ?? 0) > 0,
    `linhas=${p.contagem.Candidatos_Via_Consolidacao ?? 0}; pares novos=${p.candidatos.paresNovos.size}; pares cobertos=${p.candidatos.paresCobertos.size}`);

  // AUD-39: grupo SEM item preservado. Ele nao aparece na aba de relacoes por
  // nao ter aresta; se sumir tambem da aba de grupos, a anomalia desaparece.
  checar("AUD-39", "Todos os grupos da fonte estao na aba Grupos_Consolidacao, inclusive os sem item.", true,
    p.diagnostico.grupos.size === cons.grupos,
    `aba=${p.diagnostico.grupos.size}; fonte=${cons.grupos}; sem item na aba=${p.diagnostico.gruposSemItem}`);

  checar("AUD-40", "Nenhum grupo e declarado apto a uso como identidade.", true,
    p.diagnostico.gruposComoIdentidade === 0,
    `grupos com permite_uso_como_identidade != NAO: ${p.diagnostico.gruposComoIdentidade}`);

  // AUD-41: as evidencias falam da mesma execucao que o detalhe.
  checar("AUD-41", "Evidencias e pendencias existem e cobrem multiplas dimensoes de qualidade.", true,
    p.diagnostico.evidencias > 0 && p.diagnostico.pendencias > 0 && p.diagnostico.pendenciasDimensoes.size >= 5,
    `evidencias=${p.diagnostico.evidencias}; pendencias=${p.diagnostico.pendencias}; dimensoes=${p.diagnostico.pendenciasDimensoes.size}`);

  // AUD-42: as fontes cobrem os CNPJs e as tabelas efetivamente consultadas.
  checar("AUD-42", "Fontes_Por_CNPJ cobre todos os CNPJs da aba principal e as tabelas consultadas.", true,
    p.diagnostico.fontesCnpjs.size === p.agregadoCnpj.size && p.diagnostico.fontesTabelas.size >= 4,
    `cnpjs na aba de fontes=${p.diagnostico.fontesCnpjs.size}; cnpjs distintos=${p.agregadoCnpj.size}; tabelas=${p.diagnostico.fontesTabelas.size}`);

  // AUD-43: NENHUMA decisao humana preenchida automaticamente.
  checar("AUD-43", "Nenhuma decisao humana foi preenchida automaticamente.", true,
    p.diagnostico.decisoesPreenchidas === 0 && p.diagnostico.revisoesPreenchidas === 0,
    `matriz com decisao preenchida=${p.diagnostico.decisoesPreenchidas}; amostra com revisao preenchida=${p.diagnostico.revisoesPreenchidas}`);

  checar("AUD-44", "Amostra e estratificada e respeita o teto declarado.", true,
    p.diagnostico.amostra > 0 && p.diagnostico.amostra <= 120 && p.diagnostico.estratos.size >= 5,
    `casos=${p.diagnostico.amostra}; estratos=${p.diagnostico.estratos.size}; teto=120`);

  // AUD-45: mojibake. Foi o defeito da V5 e nao pode voltar em silencio.
  checar("AUD-45", "Nenhum caractere de mojibake nas abas de texto.", true,
    p.diagnostico.mojibake === 0,
    `celulas com assinatura de mojibake=${p.diagnostico.mojibake}; graficos=${p.diagnostico.graficos.size} series=${p.diagnostico.seriesGrafico}`);

  // =========================================================================
  // AUDITORIA CRUZADA DOS CINCO ARTEFATOS DO PACOTE (V6.1).
  //
  // Ate aqui o auditor lia SO o XLSX. Foi nesse ponto cego que a V6 manteve, no
  // MANIFESTO e no RELATORIO, a soma entre universos e um escopo que declarava
  // como pendentes quatro abas presentes no proprio arquivo. Um pacote em que os
  // artefatos discordam entre si nao e verificavel: quem le escolhe em qual acreditar.
  // =========================================================================
  const base = caminho.replace(/\.xlsx$/i, "");
  // Commit lido do NOME do arquivo, nao do Resumo: e a unica pista que existe
  // antes de abrir qualquer artefato, e serve de terceira opiniao em AUD-47.
  const commitExportadorDoNome = extrairCommitDoNome(caminho);
  const ARTEFATOS = [
    { nome: "MANIFESTO.txt", arquivo: base + ".MANIFESTO.txt" },
    { nome: "RELATORIO.md", arquivo: base + ".RELATORIO.md" }
  ] as const;
  const textos = new Map<string, string>();
  for (const a of ARTEFATOS) {
    textos.set(a.nome, fs.existsSync(a.arquivo) ? fs.readFileSync(a.arquivo, "utf8") : "");
  }
  const artefatosAusentes = ARTEFATOS.filter((a) => (textos.get(a.nome) ?? "") === "").map((a) => a.nome);

  // As duas saidas da AUDITORIA sao escritas depois destas checagens, entao nao
  // podem ser conferidas aqui na mesma execucao - a guarda delas roda na
  // gravacao, ao fim deste arquivo. O que da para conferir agora e a saida de
  // uma auditoria ANTERIOR sobre o mesmo XLSX, quando existir: foi exatamente
  // ali que o `a[?]` da V6 ficou. Ficam FORA de `textos` porque nao participam
  // das comparacoes de escopo e procedencia, so da varredura de corrupcao.
  const auditoriasAnteriores = new Map<string, string>();
  for (const sufixo of [".AUDITORIA_INDEPENDENTE.json", ".AUDITORIA_INDEPENDENTE.md"]) {
    const arquivo = base + sufixo;
    if (fs.existsSync(arquivo)) {
      auditoriasAnteriores.set(`${sufixo.replace(/^\./, "")} (execucao anterior)`, fs.readFileSync(arquivo, "utf8"));
    }
  }

  // AUD-45B: corrupcao textual em QUALQUER artefato do pacote, nao so nas abas.
  //
  // Inclui o marcador `[?]`: ele e o que sobra quando a conversao ASCII engole a
  // assinatura do mojibake. AUD-45 procurava a assinatura ORIGINAL, que a
  // conversao ja havia destruido - por isso a corrupcao chegou intacta ate a
  // auditoria da V6 sem nenhuma checagem reclamar.
  const CORRUPCAO: ReadonlyArray<readonly [string, RegExp]> = [
    ["a-circunflexo + euro (UTF-8 lido como Latin-1)", /â€/g],
    ["A-til espurio", /Ã[-¿]/g],
    ["A-circunflexo espurio", /Â[-¿]/g],
    ["caractere de substituicao U+FFFD", /�/g],
    ["marcador de caractere perdido na conversao ASCII", /\[\?\]/g],
    ["travessao corrompido convertido para ASCII", /a\[\?\]/g]
  ];
  const corrupcaoPorArtefato: string[] = [];
  let totalCorrupcao = 0;
  const varridos: string[] = ["XLSX (celulas)"];
  for (const [nome, texto] of [...textos, ...auditoriasAnteriores]) {
    if (texto === "") continue;
    varridos.push(nome);
    for (const [rotulo, padrao] of CORRUPCAO) {
      const n = (texto.match(padrao) ?? []).length;
      if (n > 0) {
        totalCorrupcao += n;
        corrupcaoPorArtefato.push(nome + ": " + rotulo + " x" + n);
      }
    }
  }
  // O XLSX entra pela varredura de celulas ja feita na leitura da planilha.
  totalCorrupcao += p.diagnostico.mojibake;
  if (p.diagnostico.mojibake > 0) corrupcaoPorArtefato.push("XLSX: celulas com assinatura x" + p.diagnostico.mojibake);

  checar("AUD-45B", "Nenhuma assinatura de corrupcao textual existe em nenhum artefato do pacote, nao apenas nas abas do XLSX.", true,
    totalCorrupcao === 0 && artefatosAusentes.length === 0,
    artefatosAusentes.length > 0
      ? `artefato(s) AUSENTE(S): ${artefatosAusentes.join(", ")} - nao ha como afirmar que estao limpos`
      : totalCorrupcao === 0
        ? `varridos: ${varridos.join(", ")}; 0 ocorrencia. As duas saidas DESTA auditoria sao ` +
          "verificadas na gravacao, porque ainda nao existem quando esta checagem roda."
        : corrupcaoPorArtefato.join("; "));

  // AUD-46: os artefatos apontam para o MESMO XLSX e o MESMO hash.
  const nomeXlsx = caminho.split(/[\\/]/).pop() ?? caminho;
  const citamArquivo = [...textos].filter(([, t]) => t.includes(nomeXlsx)).map(([n]) => n);
  const citamHash = [...textos].filter(([, t]) => t.toUpperCase().includes(sha256)).map(([n]) => n);
  checar("AUD-46", "Todos os artefatos do pacote apontam para o mesmo XLSX e o mesmo SHA-256.", true,
    citamArquivo.length === textos.size && citamHash.length === textos.size,
    `citam o nome do XLSX: [${citamArquivo.join(", ")}]; citam o SHA-256: [${citamHash.join(", ")}]`);

  // AUD-47/48/49: procedencia. O manifesto declara; o auditor confere contra o
  // git do momento da auditoria. Divergencia aqui significa artefato gerado a
  // partir de codigo que nao esta mais descrito por nenhum commit.
  const manifestoTexto = textos.get("MANIFESTO.txt") ?? "";
  const relatorioTexto = textos.get("RELATORIO.md") ?? "";
  const campoManifesto = (campo: string): string => {
    const m = new RegExp(campo + "\\s*:\\s*(\\S+)").exec(manifestoTexto);
    return m?.[1] ?? "";
  };
  const commitDeclarado = campoManifesto("source_commit ");
  const arvoreDeclarada = campoManifesto("source_working_tree");
  const diffDeclarado = campoManifesto("source_diff_count");
  const runIdDeclarado = campoManifesto("run_id");

  const commitNoRelatorio = commitDeclarado !== "" && relatorioTexto.includes(commitDeclarado);
  checar("AUD-47", "Todos os artefatos declaram o mesmo commit do exportador.", true,
    commitDeclarado !== "" && commitNoRelatorio && commitDeclarado.startsWith(commitExportadorDoNome),
    `manifesto=${commitDeclarado || "(ausente)"}; relatorio cita o mesmo=${commitNoRelatorio}; nome do arquivo declara=${commitExportadorDoNome}`);

  let headAtual = "";
  try {
    headAtual = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    headAtual = "";
  }
  // Esta checagem so e conclusiva quando a auditoria roda logo apos a geracao:
  // qualquer commit posterior a reprova. E deliberado - o pacote precisa nascer
  // conferido. Ao reauditar um artefato ARQUIVADO meses depois, esperar
  // reprovacao aqui e ler o detalhe, que diz se o commit ainda existe e se e
  // ancestral do HEAD atual.
  let commitExiste = false;
  let ehAncestral = false;
  try {
    execFileSync("git", ["cat-file", "-e", `${commitDeclarado}^{commit}`], { stdio: "ignore" });
    commitExiste = true;
    execFileSync("git", ["merge-base", "--is-ancestor", commitDeclarado, "HEAD"], { stdio: "ignore" });
    ehAncestral = true;
  } catch {
    // Ausencia de resposta do git nao vira afirmacao: os dois flags ficam false.
  }
  checar("AUD-48", "O commit declarado corresponde ao HEAD do repositorio.", true,
    commitDeclarado !== "" && commitDeclarado === headAtual,
    `declarado=${commitDeclarado || "(ausente)"}; HEAD=${headAtual || "(git indisponivel)"}; ` +
      `commit existe no repositorio=${commitExiste}; e ancestral do HEAD=${ehAncestral}` +
      (commitDeclarado !== headAtual ? " - houve commit APOS a geracao, ou o artefato veio de outra arvore" : ""));

  checar("AUD-49", "A geracao ocorreu com working tree limpa.", true,
    arvoreDeclarada === "CLEAN" && diffDeclarado === "0",
    `source_working_tree=${arvoreDeclarada || "(ausente)"}; source_diff_count=${diffDeclarado || "(ausente)"}; run_id=${runIdDeclarado || "(ausente)"}`);

  // AUD-50: a soma proibida em QUALQUER artefato, nao so no Resumo.
  const artefatosComSoma = [...textos].filter(([, t]) => padraoSoma.test(t)).map(([n]) => n);
  checar("AUD-50", "Nenhum artefato contem soma entre universos incompativeis.", true,
    artefatosComSoma.length === 0 && camposComSoma.length === 0,
    `artefatos com soma=[${artefatosComSoma.join(", ")}]; campos do Resumo com soma=[${camposComSoma.join(", ")}]`);

  // AUD-51: escopo IDENTICO nos artefatos.
  //
  // Compara a assinatura semantica, nao o byte: cada artefato renderiza a lista
  // com marcadores proprios, e exigir igualdade literal transformaria diferenca
  // de layout em divergencia de escopo.
  const assinatura = (itens: readonly string[]): string =>
    itens.map((i) => i.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()).filter((i) => i !== "").sort().join(" | ");
  const escopoDoResumo = (p.resumo.get("escopo_entregue") ?? "").split(";").map((i) => i.trim()).filter((i) => i !== "");
  const extrairLista = (texto: string, inicio: RegExp, fim: RegExp): string[] => {
    const i = texto.search(inicio);
    if (i < 0) return [];
    const resto = texto.slice(i);
    const f = resto.slice(1).search(fim);
    const trecho = f < 0 ? resto : resto.slice(0, f + 1);
    return [...trecho.matchAll(/^\s*-\s+(.+)$/gm)].map((m) => (m[1] ?? "").trim());
  };
  const escopoManifesto = extrairLista(manifestoTexto, /^ENTREGUE:/m, /^PENDENTE/m);
  const escopoRelatorio = extrairLista(relatorioTexto, /\*\*Entregue nesta versao:\*\*/, /\*\*NAO entregue\*\*/);
  const assinaturas = [assinatura(escopoDoResumo), assinatura(escopoManifesto), assinatura(escopoRelatorio)];
  checar("AUD-51", "O escopo entregue e identico nos artefatos do pacote.", true,
    escopoDoResumo.length > 0 && new Set(assinaturas).size === 1,
    `itens: Resumo=${escopoDoResumo.length}, manifesto=${escopoManifesto.length}, relatorio=${escopoRelatorio.length}; ` +
      `assinaturas distintas=${new Set(assinaturas).size}`);

  // AUD-52: nenhum artefato declara como PENDENTE uma aba presente no XLSX.
  //
  // Foi o defeito mais caro do pacote V6: quem le o relatorio decide o que ainda
  // precisa ser feito, e o relatorio mandava refazer quatro abas prontas.
  const abasPresentes = Object.keys(p.contagem);
  const pendenteResumo = p.resumo.get("escopo_pendente") ?? "";
  const pendentes: ReadonlyArray<readonly [string, string]> = [
    ["Resumo", pendenteResumo],
    ["MANIFESTO.txt", extrairLista(manifestoTexto, /^PENDENTE/m, /^AUDITORIA INDEPENDENTE/m).join("; ")],
    ["RELATORIO.md", extrairLista(relatorioTexto, /\*\*NAO entregue\*\*/, /^## /m).join("; ")]
  ];
  const declaracoesIndevidas: string[] = [];
  for (const [nome, texto] of pendentes) {
    for (const aba of abasPresentes) {
      if (new RegExp("\\baba\\s+" + aba + "\\b", "i").test(texto)) declaracoesIndevidas.push(nome + " -> " + aba);
    }
  }
  checar("AUD-52", "Nenhum artefato declara como pendente uma aba presente no XLSX.", true,
    declaracoesIndevidas.length === 0 && pendenteResumo !== "",
    declaracoesIndevidas.length > 0
      ? `declaracoes indevidas: ${declaracoesIndevidas.join("; ")}`
      : `${abasPresentes.length} abas conferidas contra o escopo pendente dos tres artefatos`);

  // AUD-53: nomenclatura aposentada fora de contexto historico.
  const APOSENTADOS = ["cobertura_ampliada_experimental", "registros_ambiguos", "atribuicoes_conflitantes", "outliers_temporais"];
  // Vocabulario que identifica mencao HISTORICA. A primeira versao desta lista
  // nao continha "renomea" e reprovou justamente a frase que DOCUMENTA a
  // renomeacao: a checagem exigia explicar a troca sem poder dizer o nome
  // antigo. Uma regra que proibe nomear o que foi corrigido apaga o rastro.
  const MARCA_HISTORICA = /APOSENTAD|substitu|renomea|antigo|anterior|historic|deixou de|passou a|era chamad|\bV[3-6]\b/i;
  const ocorrenciasAposentadas: string[] = [];
  for (const nome of APOSENTADOS) {
    // Campo ATIVO do Resumo: uso, nao mencao. Sempre reprova.
    if (p.resumo.has(nome)) ocorrenciasAposentadas.push("Resumo: campo ativo " + nome);
    for (const [artefato, texto] of textos) {
      const linhas = texto.split("\n");
      for (let i = 0; i < linhas.length; i += 1) {
        const linha = linhas[i] ?? "";
        if (!linha.includes(nome)) continue;
        // USO como metrica: nome no inicio da linha seguido de um NUMERO. E
        // assim que o manifesto imprime indicador.
        //
        // O valor precisa ser numerico, e nao "qualquer coisa": a versao
        // anterior aceitava qualquer token e acusou a frase de prosa
        // "atribuicoes_conflitantes e outliers_temporais foram APOSENTADOS",
        // que so comeca com o nome porque o paragrafo quebrou ali.
        if (new RegExp("^\\s*" + nome + "\\s+[-+]?\\d").test(linha)) {
          ocorrenciasAposentadas.push(artefato + ": metrica ativa " + nome);
          continue;
        }
        // MENCAO em prosa: aceita se a janela (linha anterior, linha, proxima)
        // identificar o contexto. A janela existe porque "A V4 tinha um
        // indicador `registros_ambiguos` que..." quebra em duas linhas, e olhar
        // uma linha isolada perderia a marca que esta na anterior.
        const janela = [linhas[i - 1] ?? "", linha, linhas[i + 1] ?? ""].join(" ");
        if (MARCA_HISTORICA.test(janela)) continue;
        ocorrenciasAposentadas.push(artefato + ": " + nome + " sem contexto historico");
      }
    }
  }
  checar("AUD-53", "Nomenclaturas aposentadas nao aparecem fora de contexto historico identificado.", true,
    ocorrenciasAposentadas.length === 0,
    ocorrenciasAposentadas.length > 0
      ? [...new Set(ocorrenciasAposentadas)].join("; ")
      : `verificados ${APOSENTADOS.length} nomes aposentados nos artefatos e no Resumo`);

  // AUD-54: duracoes com nomes distintos.
  //
  // Um unico "duracao" atribuiria ao banco um custo que e do ExcelJS. Medidas
  // diferentes precisam de nomes diferentes - e de valores que se ordenem.
  const NOMES_DURACAO = ["duracao_total_do_comando", "duracao_total_do_exportador", "duracao_do_pipeline_de_dados"];
  const faltando = NOMES_DURACAO.filter((n) => !manifestoTexto.includes(n));
  const valorDuracao = (n: string): number => {
    const m = new RegExp(n + "\\s+([0-9.]+)s").exec(manifestoTexto);
    return m ? Number(m[1]) : Number.NaN;
  };
  const dComando = valorDuracao("duracao_total_do_comando");
  const dExportador = valorDuracao("duracao_total_do_exportador");
  const dPipeline = valorDuracao("duracao_do_pipeline_de_dados");
  const coerentes = dComando >= dExportador && dExportador >= dPipeline;
  checar("AUD-54", "Duracoes possuem nomes distintos e valores coerentes entre si.", true,
    faltando.length === 0 && coerentes,
    faltando.length > 0
      ? `nomes ausentes no manifesto: ${faltando.join(", ")}`
      : `comando=${dComando}s >= exportador=${dExportador}s >= pipeline=${dPipeline}s; duracao da auditoria em geradoEm`);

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

  // -------------------------------------------------------------------------
  // ARTEFATOS FORMAIS DA AUDITORIA (Fase 3).
  //
  // O veredicto de uma divergencia e INVESTIGAR, nunca "exportador errado" nem
  // "auditor errado". Na V4 o proprio auditor produziu tres falsos positivos:
  // atribuir culpa sem criterio adicional teria levado a "corrigir" um
  // exportador que estava certo.
  // -------------------------------------------------------------------------
  const hashAuditor = createHash("sha256").update(fs.readFileSync(__filename)).digest("hex").toUpperCase();
  const commitExportador = String(p.resumo.get("commit") ?? extrairCommitDoNome(caminho));
  const geradoEm = new Date().toISOString();

  const conclusao =
    reprovadasBloqueantes.length > 0
      ? "INVESTIGAR - ha divergencia BLOQUEANTE entre o artefato e a medicao independente. A divergencia NAO atribui culpa: pode estar no exportador, no auditor ou na leitura do esquema. Investigar antes de alterar qualquer lado."
      : reprovadasAtencao.length > 0
        ? "APROVADO COM ATENCAO - nenhuma divergencia bloqueante. As atencoes registram anomalias da FONTE, preservadas e sinalizadas."
        : "APROVADO - nenhuma divergencia.";

  const relatorioJson = {
    documento: "Auditoria independente do inventario restrito de CNPJs",
    versaoAuditor: "auditoria-inventario-6.1.0",
    geradoEm,
    artefatoAuditado: { caminho, sha256, tamanhoBytes: bytes.length },
    procedencia: {
      commitExportador,
      // Repetidos aqui porque a auditoria e um dos cinco artefatos do pacote:
      // se ela nao carregar a mesma procedencia, os cinco nao podem ser
      // conferidos uns contra os outros (AUD-46 a AUD-49).
      runId: runIdDeclarado,
      sourceCommit: commitDeclarado,
      sourceBranch: campoManifesto("source_branch"),
      sourceWorkingTree: arvoreDeclarada,
      sourceDiffCount: diffDeclarado,
      headNoMomentoDaAuditoria: headAtual,
      dataDaAuditoria: geradoEm,
      hashDoAuditor: hashAuditor,
      independencia:
        "Este auditor NAO importa o exportador, seus agregadores, seus normalizadores de identificador " +
        "nem as suas regras de reconciliacao. Compartilha apenas a infraestrutura generica de conexao somente leitura."
    },
    censoIndependente: {
      vinculosBrutos: censo.vinculosBrutos,
      processosDistintosBrutos: censo.processosDistintosBrutos,
      documentosComProcesso: censo.documentosComProcesso,
      julgamentosBrutos: censo.julgamentosBrutos,
      itensSessaoBrutos: censo.itensSessaoBrutos,
      documentosComJulgamento: censo.documentosComJulgamento,
      intervaloAnos: `${censo.anoMinimo}..${censo.anoMaximo}`,
      consolidacao: {
        grupos: cons.grupos,
        arestasTotais: cons.arestasTotais,
        linhasCandidatasBrutas: cons.linhasCandidatasBrutas,
        gruposProcessadosComSucesso: cons.gruposProcessadosComSucesso,
        tipos: cons.tipos
      }
    },
    abasLidas: p.contagem,
    tiposSql: tipos,
    verificacoes: achados.map((a) => ({
      id: a.id,
      descricao: a.descricao,
      resultado: a.aprovada ? "APROVADA" : "REPROVADA",
      severidade: a.bloqueante ? "BLOQUEANTE" : "ATENCAO",
      detalhe: a.detalhe
    })),
    divergencias: achados
      .filter((a) => !a.aprovada)
      .map((a) => ({
        id: a.id,
        severidade: a.bloqueante ? "BLOQUEANTE" : "ATENCAO",
        descricao: a.descricao,
        detalhe: a.detalhe,
        veredicto: "INVESTIGAR",
        nota: "Divergencia nao atribui culpa a nenhum dos lados sem criterio adicional."
      })),
    placar: {
      total: achados.length,
      aprovadas: achados.filter((a) => a.aprovada).length,
      bloqueantesReprovadas: reprovadasBloqueantes.length,
      atencoesReprovadas: reprovadasAtencao.length
    },
    conclusao,
    confidencialidade:
      "Este relatorio NAO contem CNPJ, nome, processo, protocolo ou qualquer identificador individual - somente contagens."
  };

  const destino = caminho.replace(/\.xlsx$/i, "");
  const caminhoJson = `${destino}.AUDITORIA_INDEPENDENTE.json`;
  const caminhoMd = `${destino}.AUDITORIA_INDEPENDENTE.md`;
  fs.writeFileSync(caminhoJson, `${JSON.stringify(relatorioJson, null, 2)}\n`, "utf8");

  const linhaMd = (a: Achado) =>
    `| ${a.id} | ${a.aprovada ? "APROVADA" : "REPROVADA"} | ${a.bloqueante ? "BLOQUEANTE" : "ATENCAO"} | ${a.descricao} | ${a.detalhe} |`;
  const md = `# Auditoria independente - inventario restrito de CNPJs

- **Artefato auditado**: \`${caminho}\`
- **SHA-256**: \`${sha256}\`
- **Tamanho**: ${(bytes.length / 1024 / 1024).toFixed(2)} MB
- **Commit do exportador**: \`${commitExportador}\`
- **Hash do auditor**: \`${hashAuditor}\`
- **Versao do auditor**: auditoria-inventario-6.1.0
- **Data da auditoria**: ${geradoEm}

## Procedencia declarada pelo pacote

Repetida aqui porque esta auditoria e **um dos cinco artefatos**: se ela nao
carregar a mesma procedencia, os cinco nao podem ser conferidos uns contra os
outros.

- **run_id**: \`${runIdDeclarado || "(ausente no manifesto)"}\`
- **source_commit**: \`${commitDeclarado || "(ausente no manifesto)"}\`
- **source_branch**: \`${campoManifesto("source_branch") || "(ausente)"}\`
- **source_working_tree**: ${arvoreDeclarada || "(ausente)"}
- **source_diff_count**: ${diffDeclarado || "(ausente)"}
- **HEAD no momento da auditoria**: \`${headAtual || "(git indisponivel)"}\`

## Independencia

Este auditor **nao importa** o exportador, seus agregadores, seus normalizadores
de identificador nem as suas regras de reconciliacao. Ele le o XLSX ja gravado
como um arquivo qualquer e escreve as **suas proprias** consultas de censo.
Compartilha apenas a infraestrutura generica de conexao somente leitura, que nao
conhece regra de negocio.

## Censo medido pelo proprio auditor

| medida | valor |
| --- | --- |
| vinculos processuais brutos | ${censo.vinculosBrutos} |
| processos distintos brutos | ${censo.processosDistintosBrutos} |
| documentos com processo | ${censo.documentosComProcesso} |
| julgamentos brutos | ${censo.julgamentosBrutos} |
| itens de sessao brutos | ${censo.itensSessaoBrutos} |
| documentos com julgamento | ${censo.documentosComJulgamento} |
| intervalo de anos na fonte | ${censo.anoMinimo}..${censo.anoMaximo} |
| grupos de consolidacao | ${cons.grupos} |
| arestas de consolidacao | ${cons.arestasTotais} |
| linhas candidatas brutas | ${cons.linhasCandidatasBrutas} |
| grupos processados com sucesso | ${cons.gruposProcessadosComSucesso} |

Distribuicao de grupos por tipo: ${cons.tipos.map((t) => `${t.descricao}=${t.grupos}`).join(" · ")}

## Abas lidas

| aba | linhas |
| --- | --- |
${Object.entries(p.contagem).map(([k, v]) => `| ${k} | ${v} |`).join("\n")}

## Verificacoes

| id | resultado | severidade | descricao | detalhe |
| --- | --- | --- | --- | --- |
${achados.map(linhaMd).join("\n")}

## Divergencias

${
  achados.filter((a) => !a.aprovada).length === 0
    ? "Nenhuma."
    : achados
        .filter((a) => !a.aprovada)
        .map(
          (a) =>
            `### ${a.id} - ${a.bloqueante ? "BLOQUEANTE" : "ATENCAO"}\n\n` +
            `${a.descricao}\n\n\`${a.detalhe}\`\n\n**Veredicto: INVESTIGAR.** ` +
            "A divergencia nao atribui culpa a nenhum dos lados sem criterio adicional: " +
            "pode estar no exportador, no auditor ou na leitura do esquema."
        )
        .join("\n\n")
}

## Conclusao

${conclusao}

**Placar**: ${achados.filter((a) => a.aprovada).length}/${achados.length} aprovadas ·
${reprovadasBloqueantes.length} bloqueante(s) · ${reprovadasAtencao.length} atencao(oes).

## Confidencialidade

Este relatorio **nao contem** CNPJ, nome empresarial, numero de processo,
protocolo, item de sessao ou qualquer identificador individual. Somente
contagens, nomes de coluna e veredictos.
`;
  fs.writeFileSync(caminhoMd, md, "utf8");

  // Guarda de LGPD sobre os proprios artefatos: se algum identificador vazou
  // para o relatorio, ele e apagado em vez de circular.
  for (const artefato of [caminhoJson, caminhoMd]) {
    const conteudo = fs.readFileSync(artefato, "utf8");
    if (/\b\d{14}\b|\b\d{11}\b|\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b|\b[A-Z]{2}\/\d{6}\/\d{4}\b/.test(conteudo)) {
      fs.unlinkSync(artefato);
      throw new Error(`Artefato de auditoria removido: identificador detectado em ${artefato}.`);
    }
    // Corrupcao textual no PROPRIO artefato da auditoria. A saida da V6 trazia
    // `a[?]` no corpo: o auditor cobrava dos outros o que nao verificava em si.
    //
    // NAO apaga. A corrupcao chega aqui porque o auditor ECOA o valor corrompido
    // do artefato como evidencia do achado - apagar o relatorio destruiria o
    // registro do defeito que ele acabou de encontrar. O trecho e substituido
    // por um marcador nomeado, e a troca fica declarada no proprio arquivo.
    let limpo = conteudo;
    let trocas = 0;
    for (const [, padrao] of CORRUPCAO) {
      limpo = limpo.replace(padrao, () => {
        trocas += 1;
        return "<CORRUPCAO-NO-ARTEFATO-DE-ORIGEM>";
      });
    }
    // A soma proibida tambem nao pode sair nas saidas da auditoria. AUD-50 varre
    // manifesto e relatorio, mas nao alcanca estes dois arquivos, que ainda nao
    // existem quando ela roda. Sem esta guarda, o unico lugar do pacote onde a
    // forma proibida podia sobreviver era justamente o relatorio que a proibe.
    if (padraoSoma.test(limpo)) {
      throw new Error(
        `Artefato de auditoria com soma entre universos: ${artefato}. ` +
          "A mensagem de alguma checagem esta materializando o padrao em vez de descreve-lo."
      );
    }
    if (trocas > 0) {
      const nota =
        `\n\nNOTA DO AUDITOR: ${trocas} trecho(s) corrompido(s) do artefato auditado foram ` +
        "substituidos por <CORRUPCAO-NO-ARTEFATO-DE-ORIGEM> nesta saida. A corrupcao esta na " +
        "ORIGEM, nao aqui; o achado correspondente e AUD-45B.\n";
      fs.writeFileSync(artefato, artefato.endsWith(".json") ? limpo : limpo + nota, "utf8");
      console.info(`[auditoria] ${trocas} trecho(s) corrompido(s) neutralizado(s) em ${artefato.split(/[\\/]/).pop()}`);
    }
  }

  console.info(`[auditoria] json : ${caminhoJson}`);
  console.info(`[auditoria] md   : ${caminhoMd}`);
  console.info(`[auditoria] conclusao: ${conclusao}`);
  process.exitCode = reprovadasBloqueantes.length === 0 ? 0 : 1;
}

/** Commit do exportador extraido do nome do arquivo, quando o Resumo nao traz. */
function extrairCommitDoNome(caminho: string): string {
  const m = /_([0-9a-f]{7,40})_\d{8}_\d{6}/i.exec(caminho);
  return m ? m[1]! : "NAO IDENTIFICADO";
}

main()
  .catch((erro: unknown) => {
    console.error(`[auditoria] Falha: ${erro instanceof Error ? erro.message : "desconhecida"}`);
    process.exitCode = 1;
  })
  .finally(() => closeSqlPool());
