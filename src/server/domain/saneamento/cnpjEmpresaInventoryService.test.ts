import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { afterEach, describe, expect, it } from "vitest";
import {
  exportCnpjEmpresaInventory,
  INVENTORY_SELECT_SQL,
  INVENTORY_SHEET_NAMES,
  type InventoryDataSource,
  type InventorySourceMetadata,
  type InventorySourceRow
} from "./cnpjEmpresaInventoryService";
import type { ReferenciaConsolidacao, ReferenciaExterna } from "./cnpjEmpresaInventoryService";
import type {
  GrupoConsolidacaoRow,
  ProcessoCandidatoRow,
  VinculoConsolidacaoRow
} from "./inventory/consolidacao/consolidacaoRepository";
import { identificadorObrigatorio } from "./inventory/identificadores";
import type { JulgamentoRow, VinculoProcessualRow } from "./cnpjInventoryRepository";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function validCnpjFromBase(base: string): string {
  if (!/^\d{12}$/.test(base)) throw new Error("Base sintetica deve ter 12 digitos.");
  const digit = (value: string, weights: number[]) => {
    const sum = [...value].reduce((total, item, index) => total + Number(item) * weights[index], 0);
    const remainder = sum % 11;
    return remainder < 2 ? 0 : 11 - remainder;
  };
  const first = digit(base, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const second = digit(`${base}${first}`, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${base}${first}${second}`;
}

function formatCnpj(value: string): string {
  return `${value.slice(0, 2)}.${value.slice(2, 5)}.${value.slice(5, 8)}/${value.slice(8, 12)}-${value.slice(12)}`;
}

class SyntheticInventorySource implements InventoryDataSource {
  /** cod_pessoa efetivamente pedidos ao metodo processual, para provar o lote. */
  readonly codPessoasPedidos: number[][] = [];
  readonly julgamentosPedidos: number[][] = [];
  julgamentosSinteticos: JulgamentoRow[] = [];

  constructor(
    private readonly items: InventorySourceRow[],
    private readonly vinculos: VinculoProcessualRow[] = [],
    private readonly metadata: InventorySourceMetadata = {
      ambiente: "test",
      modoExecucao: "sintetico",
      bancoOrigem: "replica_teste",
      tabelaOrigemPrincipal: "fonte.sintetica",
      tabelasConsultadas: ["fonte.sintetica"],
      observacoes: ["Dados totalmente sinteticos para teste automatizado."]
    }
  ) {}

  async prepare(): Promise<InventorySourceMetadata> {
    return this.metadata;
  }

  async *rows(): AsyncIterable<InventorySourceRow> {
    for (const item of this.items) yield item;
  }

  async vinculosProcessuais(codPessoas: readonly number[]): Promise<VinculoProcessualRow[]> {
    this.codPessoasPedidos.push([...codPessoas]);
    const alvo = new Set(codPessoas);
    return this.vinculos.filter((vinculo) => alvo.has(vinculo.codPessoa));
  }

  /** Grupos sinteticos: (cod_pessoa, grupo, papel, principal, relacionada). */
  consolidacoesSinteticas: VinculoConsolidacaoRow[] = [];
  candidatosSinteticos: ProcessoCandidatoRow[] = [];

  async consolidacoes(codPessoas: readonly number[]): Promise<VinculoConsolidacaoRow[]> {
    const alvo = new Set(codPessoas);
    return this.consolidacoesSinteticas.filter((c) => alvo.has(c.codPessoa));
  }

  async processosCandidatos(codPessoas: readonly number[]): Promise<ProcessoCandidatoRow[]> {
    const alvo = new Set(codPessoas);
    return this.candidatosSinteticos.filter((c) => alvo.has(c.codPessoaOrigem));
  }

  async nomesDeCadastro(codPessoas: readonly number[]): Promise<Map<number, string>> {
    return new Map(codPessoas.map((c) => [c, `CADASTRO SINTETICO ${c}`]));
  }

  async contarProcessosAnterioresAo(): Promise<number> {
    return 40;
  }

  /** Na fonte sintetica todo processo candidato existe por construcao. */
  async contarProcessosInexistentes(): Promise<number> {
    return 0;
  }

  async gruposDeConsolidacao(): Promise<GrupoConsolidacaoRow[]> {
    const grupos = [...new Set(this.consolidacoesSinteticas.map((c) => c.codGrupo))];
    return grupos.map((g) => {
      const doGrupo = this.consolidacoesSinteticas.filter((c) => c.codGrupo === g);
      return {
        codGrupo: g,
        codStatus: 1, descricaoStatus: "Rascunho",
        codTipo: 1, descricaoTipo: "Unidade Gestora",
        codPessoaPrincipal: doGrupo[0]?.codPessoaPrincipal ?? 0,
        principalExiste: 1,
        quantidadeItens: doGrupo.filter((c) => c.papelRelacionada === "SUBSTITUIDA").length,
        pessoasRelacionadasDistintas: new Set(doGrupo.map((c) => c.codPessoaRelacionada)).size,
        autorreferentes: 0,
        dataInicioProcessamento: null, dataFimProcessamento: null
      };
    }) as never;
  }

  /**
   * Reconciliacao sintetica que FECHA por construcao: censo bruto igual as
   * linhas candidatas, sem exclusao nem duplicidade. Exercita a equacao CONS-15
   * sem depender da replica.
   */
  async reconciliacaoCandidatos(): Promise<{
    censoBruto: number;
    linhasDoUniversoElegivel: number;
    linhasComProcessoInexistente: number;
    linhasComRelacionadaInexistente: number;
  }> {
    const elegiveis = this.candidatosSinteticos.length;
    return {
      censoBruto: elegiveis,
      linhasDoUniversoElegivel: elegiveis,
      linhasComProcessoInexistente: 0,
      linhasComRelacionadaInexistente: 0
    };
  }

  async censoConsolidacao(): Promise<ReferenciaConsolidacao> {
    const grupos = [...new Set(this.consolidacoesSinteticas.map((c) => c.codGrupo))];
    return {
      censo: {
        grupos: grupos.length,
        itens: this.consolidacoesSinteticas.filter((c) => c.papel === "PRINCIPAL").length,
        principaisDistintas: new Set(this.consolidacoesSinteticas.map((c) => c.codPessoaPrincipal)).size,
        substituidasDistintas: new Set(
          this.consolidacoesSinteticas.filter((c) => c.papelRelacionada === "SUBSTITUIDA").map((c) => c.codPessoaRelacionada)
        ).size,
        gruposSemPrincipal: 0,
        gruposSemItem: 0,
        gruposComMultiplasPrincipais: 0,
        pessoasEmMultiplosGrupos: 0,
        relacoesAutorreferentes: 0,
        itensDuplicados: 0,
        substituidasSemCadastro: 0,
        principaisSemCadastro: 0,
        statusDistintosEmUso: 1,
        statusDoDominio: 5
      },
      porStatus: [{ cod: 1, descricao: "Rascunho", grupos: grupos.length }],
      porTipo: [{ cod: 1, descricao: "Unidade Gestora", grupos: grupos.length }, { cod: 3, descricao: "Empresa", grupos: 0 }],
      gruposDaFonte: grupos,
      cadastrosInexistentes: [],
      gruposSemPrincipal: [],
      gruposComMultiplasPrincipais: [],
      relacoesDuplicadas: []
    };
  }

  async julgamentos(codPessoas: readonly number[]): Promise<JulgamentoRow[]> {
    this.julgamentosPedidos.push([...codPessoas]);
    const alvo = new Set(codPessoas);
    return this.julgamentosSinteticos.filter((j) => alvo.has(j.codPessoa));
  }

  /**
   * Censos sinteticos DERIVADOS dos mesmos dados, calculados aqui de forma
   * independente do agregador. Num teste isso e legitimo: o proposito e exercitar
   * as equacoes de reconciliacao. Em producao a referencia vem do banco, por
   * consulta separada — e essa distincao esta declarada no proprio contrato.
   */
  async censos(codPessoasElegiveis: readonly number[]): Promise<ReferenciaExterna> {
    const elegiveis = new Set(codPessoasElegiveis);
    const vinculosElegiveis = this.vinculos.filter((v) => elegiveis.has(v.codPessoa));
    const julgElegiveis = this.julgamentosSinteticos.filter((j) => elegiveis.has(j.codPessoa));
    const anos = this.vinculos.map((v) => v.anoProcesso).filter((a): a is number => a !== null);
    // Documento POR CADASTRO: dois cadastros podem compartilhar o mesmo CNPJ, e
    // contar por cod_pessoa inflaria o censo — exatamente o tipo de erro que a
    // equacao PROC-18 existe para pegar.
    const documentoDe = new Map<number, string>();
    for (const item of this.items) {
      const normalizado = (item.documentoEmpresa ?? "").replace(/\D/g, "");
      if (normalizado.length === 14) documentoDe.set(item.codPessoa, normalizado);
    }
    const documentos = new Set(
      this.vinculos.map((v) => documentoDe.get(v.codPessoa)).filter((d): d is string => Boolean(d))
    );

    return {
      processual: {
        vinculosBrutos: this.vinculos.length,
        processosDistintosBrutos: new Set(this.vinculos.map((v) => v.codProcesso)).size,
        documentosComProcesso: documentos.size,
        cadastrosComDocumento: new Set(this.vinculos.map((v) => v.codPessoa)).size,
        anoMinimo: anos.length ? Math.min(...anos) : null,
        anoMaximo: anos.length ? Math.max(...anos) : null
      },
      processualElegivel: {
        vinculosElegiveis: vinculosElegiveis.length,
        processosDistintos: -1,
        cadastrosComVinculo: new Set(vinculosElegiveis.map((v) => v.codPessoa)).size
      },
      julgamentos: {
        julgamentosBrutos: this.julgamentosSinteticos.length,
        registrosJulgamentoDistintos: new Set(this.julgamentosSinteticos.map((j) => j.codRegistroJulgamento)).size,
        itensSessaoDistintos: new Set(this.julgamentosSinteticos.map((j) => j.codSessaoItem)).size,
        processosComJulgamento: new Set(this.julgamentosSinteticos.map((j) => j.codProcesso)).size,
        documentosComJulgamento: new Set(
          this.julgamentosSinteticos.map((j) => documentoDe.get(j.codPessoa)).filter((d): d is string => Boolean(d))
        ).size,
        dataDecisaoMinima: null,
        dataDecisaoMaxima: null
      },
      julgamentosElegiveis: { julgamentosElegiveis: julgElegiveis.length, registrosDistintos: -1 },
      joinProtocolo: {
        processosComProtocoloNulo: 0,
        protocolosEmMaisDeUmProcesso: 0,
        itensEmMaisDeUmProcesso: 0,
        processosComMultiplosItens: 0,
        itensSemProcesso: 0,
        julgamentosSemItemSessao: 0,
        itensSemJulgamento: 0
      },
      tiposSql: [
        { chave: "etce.interessado_processo.cod_processo", tipo: "varchar", tamanho: 20, anulavel: false },
        { chave: "etce.processo.cod_protocolo", tipo: "int", tamanho: null, anulavel: false },
        { chave: "etce.Resultado_Sessao_Item.cod", tipo: "int", tamanho: null, anulavel: false },
        { chave: "etce.Resultado_Sessao_Item_Julgamento.cod", tipo: "int", tamanho: null, anulavel: false }
      ]
    };
  }
}

/**
 * FIXTURE de julgamento.
 *
 * Os identificadores passam pelo MESMO construtor da producao
 * (`identificadorObrigatorio`) em vez de um cast. Um cast faria a fixture
 * aceitar um identificador que o codigo real recusaria — e o teste passaria a
 * medir um mundo que nao existe.
 */
function julgamento(
  overrides: Omit<Partial<JulgamentoRow>, "codProcesso" | "codSessaoItem" | "codRegistroJulgamento"> & {
    codPessoa: number;
    codProcesso: string;
    codSessaoItem: string;
    codRegistroJulgamento: string;
  }
): JulgamentoRow {
  const { codProcesso, codSessaoItem, codRegistroJulgamento, ...resto } = overrides;
  return {
    numeroProcesso: 1234,
    anoProcesso: 2024,
    codProtocolo: identificadorObrigatorio<"ProtocoloId">("55555", "cod_protocolo"),
    codJulgamento: "12",
    descricaoJulgamento: "APROVADO COM RESSALVAS",
    dataDecisao: new Date("2024-06-01T00:00:00.000Z"),
    dataInicioTransito: new Date("2024-06-10T00:00:00.000Z"),
    dataFimTransito: new Date("2024-07-01T00:00:00.000Z"),
    ...resto,
    codProcesso: identificadorObrigatorio<"ProcessoId">(codProcesso, "cod_processo"),
    codSessaoItem: identificadorObrigatorio<"SessaoItemId">(codSessaoItem, "cod_sessao_item"),
    codRegistroJulgamento: identificadorObrigatorio<"JulgamentoId">(
      codRegistroJulgamento,
      "cod_registro_julgamento"
    )
  };
}

/** FIXTURE de vinculo processual. Mesma regra de identificadores do julgamento. */
function vinculo(
  overrides: Omit<Partial<VinculoProcessualRow>, "codProcesso"> & { codPessoa: number; codProcesso: string }
): VinculoProcessualRow {
  const { codProcesso, ...resto } = overrides;
  return {
    numeroProcesso: 1234,
    anoProcesso: 2024,
    codProtocolo: identificadorObrigatorio<"ProtocoloId">("55555", "cod_protocolo"),
    interessadoPrincipal: 1,
    codTipoInteressado: 3,
    codTipoQualificacao: 7,
    tipoProcessoNome: "TOMADA DE CONTAS",
    tipoProcessoSigla: "TC",
    codSituacaoProcesso: 2,
    codTipoProcesso: 7,
    dataAutuacao: new Date("2024-03-15T00:00:00.000Z"),
    ...resto,
    codProcesso: identificadorObrigatorio<"ProcessoId">(codProcesso, "cod_processo")
  };
}

function baseRow(overrides: Partial<InventorySourceRow>): InventorySourceRow {
  return {
    codPessoa: 1,
    nomePessoa: "EMPRESA SINTETICA",
    razaoSocial: "Empresa Sintetica Ltda",
    codTipo: 28,
    tipoDescricao: "Juridica",
    documentoEmpresa: null,
    temPessoaJuridica: true,
    temPessoaFisica: false,
    pessoaFisicaCpfNulo: false,
    ...overrides
  };
}

function worksheetRows(sheet: ExcelJS.Worksheet): Array<Record<string, string>> {
  const headers = (sheet.getRow(1).values as ExcelJS.CellValue[]).slice(1).map((value) => String(value ?? ""));
  const rows: Array<Record<string, string>> = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const values = (row.values as ExcelJS.CellValue[]).slice(1);
    rows.push(Object.fromEntries(headers.map((header, index) => [header, String(values[index] ?? "")])));
  });
  return rows;
}

describe("cnpjEmpresaInventoryService", () => {
  it("mantem a consulta principal em SELECT explicito, paginada e sem ler valor de CPF", () => {
    expect(INVENTORY_SELECT_SQL).toMatch(/SELECT TOP \(@batch\)/i);
    expect(INVENTORY_SELECT_SQL).toMatch(/pe\.cod > @ultimoCod/i);
    expect(INVENTORY_SELECT_SQL).toMatch(/ORDER BY pe\.cod/i);
    expect(INVENTORY_SELECT_SQL).not.toMatch(/SELECT\s+\*/i);
    expect(INVENTORY_SELECT_SQL).not.toMatch(/pf\.cpf\s+AS/i);
    expect(INVENTORY_SELECT_SQL).toMatch(/pf\.cpf IS NULL/i);
    expect(INVENTORY_SELECT_SQL).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|TRUNCATE|CREATE|EXEC|EXECUTE)\b/i);
  });

  it("gera as vinte e uma abas, totais consistentes e mantem documento nao-CNPJ fora do XLSX/Markdown", async () => {
    const cnpjA = validCnpjFromBase("112223330001");
    const cnpjB = validCnpjFromBase("998887770001");
    const invalidCnpj = `${cnpjA.slice(0, -1)}${cnpjA.endsWith("9") ? "8" : "9"}`;
    const nonCnpjDocument = ["123", "456", "789", "01"].join("");
    const source = new SyntheticInventorySource(
      [
        baseRow({ codPessoa: 1, nomePessoa: "EMPRESA ALPHA", razaoSocial: "Empresa Alpha Ltda", documentoEmpresa: formatCnpj(cnpjA) }),
        baseRow({ codPessoa: 2, nomePessoa: "EMPRESA ALPHA FILIAL", razaoSocial: "Empresa Alpha Filial Ltda", documentoEmpresa: cnpjA }),
        baseRow({ codPessoa: 3, nomePessoa: "EMPRESA SEM DOCUMENTO", razaoSocial: "Empresa Sem Documento Ltda", documentoEmpresa: null }),
        baseRow({ codPessoa: 4, nomePessoa: "EMPRESA DOCUMENTO INVALIDO", razaoSocial: "Empresa Documento Invalido Ltda", documentoEmpresa: invalidCnpj }),
        baseRow({
          codPessoa: 5,
          nomePessoa: `FUNDACAO SINTETICA LEGADA ${nonCnpjDocument}`,
          razaoSocial: null,
          codTipo: 27,
          tipoDescricao: "Fisica",
          documentoEmpresa: nonCnpjDocument,
          temPessoaJuridica: false,
          temPessoaFisica: true,
          pessoaFisicaCpfNulo: true
        }),
        baseRow({ codPessoa: 6, nomePessoa: "EMPRESA ALPHA", razaoSocial: "Empresa Alpha Ltda", documentoEmpresa: cnpjB })
      ],
      [
        // O cadastro 1 figura DUAS vezes no mesmo processo, com papeis distintos:
        // duas linhas no grao, um unico processo, um unico vinculo pessoa-processo.
        vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022", codTipoInteressado: 3, codTipoQualificacao: 7 }),
        vinculo({ codPessoa: 1, codProcesso: "TC/000900/2022", codTipoInteressado: 4, codTipoQualificacao: 7 }),
        vinculo({ codPessoa: 1, codProcesso: "TC/000901/2019", anoProcesso: 2019, numeroProcesso: 77 }),
        // O cadastro 2 compartilha o mesmo CNPJ do cadastro 1: os agregados do
        // CNPJ somam os dois cadastros.
        vinculo({ codPessoa: 2, codProcesso: "TC/000902/2026", anoProcesso: 2026 }),
        // Vinculo sem par em etce.processo: existe, mas NAO e avaliavel.
        vinculo({ codPessoa: 2, codProcesso: "TC/000903/2024", numeroProcesso: null, anoProcesso: null, dataAutuacao: null, tipoProcessoNome: null, tipoProcessoSigla: null }),
        // Cadastro sem CNPJ valido: nunca deve ser consultado nem aparecer.
        vinculo({ codPessoa: 4, codProcesso: "TC/000904/2024" })
      ]
    );
    source.julgamentosSinteticos = [
      // Mesmo item de sessao com dois registros de julgamento: duas linhas
      // legitimas — e a razao de o grao usar cod_registro_julgamento.
      julgamento({ codPessoa: 1, codProcesso: "TC/000900/2022", codSessaoItem: "10", codRegistroJulgamento: "100" }),
      julgamento({ codPessoa: 1, codProcesso: "TC/000900/2022", codSessaoItem: "10", codRegistroJulgamento: "101", descricaoJulgamento: "CONTAS JULGADAS IRREGULARES" }),
      // Sem transito: alerta que NAO pode virar favoravel nem definitivo.
      julgamento({ codPessoa: 2, codProcesso: "TC/000902/2026", codSessaoItem: "11", codRegistroJulgamento: "102", descricaoJulgamento: "APLICADA MULTA", dataFimTransito: null }),
      // Sem texto: NAO_AVALIAVEL, nunca "regular".
      julgamento({ codPessoa: 2, codProcesso: "TC/000902/2026", codSessaoItem: "12", codRegistroJulgamento: "103", descricaoJulgamento: null }),
      // Cadastro sem CNPJ valido: nao pode aparecer.
      julgamento({ codPessoa: 4, codProcesso: "TC/000904/2024", codSessaoItem: "13", codRegistroJulgamento: "104" })
    ];
    // Grupo 500: cadastro 1 (PRINCIPAL) <-> cadastro 77 (SUBSTITUIDA, fora do
    // universo com CNPJ). Estrutura em estrela, um salto.
    source.consolidacoesSinteticas = [
      {
        codPessoa: 1, codGrupo: 500, papel: "PRINCIPAL", codPessoaPrincipal: 1,
        codPessoaRelacionada: 77, papelRelacionada: "SUBSTITUIDA",
        codStatus: 1, descricaoStatus: "Rascunho", codTipo: 1, descricaoTipo: "Unidade Gestora",
        dataInicioProcessamento: null, dataFimProcessamento: null
      }
    ];
    source.candidatosSinteticos = [
      // Candidato NOVO: o cadastro 77 tem um processo que o CNPJ nao alcanca.
      {
        codPessoaOrigem: 1, codGrupo: 500, codPessoaRelacionada: 77,
        papelOrigem: "PRINCIPAL", papelRelacionada: "SUBSTITUIDA",
        codProcesso: "TC/000999/2023", numeroProcesso: 999, anoProcesso: 2023,
        codProtocolo: 8888, codTipoInteressado: 3, codTipoQualificacao: 7,
        codTipoProcesso: 7, tipoProcessoNome: "TOMADA DE CONTAS", codSituacaoProcesso: 2,
        dataAutuacao: new Date("2023-01-10T00:00:00.000Z")
      },
      // SOBREPOSICAO: processo que o CNPJ ja tem diretamente. Nao pode contar
      // como novo — e a garantia contra inflar a cobertura.
      {
        codPessoaOrigem: 1, codGrupo: 500, codPessoaRelacionada: 77,
        papelOrigem: "PRINCIPAL", papelRelacionada: "SUBSTITUIDA",
        codProcesso: "TC/000900/2022", numeroProcesso: 1234, anoProcesso: 2024,
        codProtocolo: 8889, codTipoInteressado: 3, codTipoQualificacao: 7,
        codTipoProcesso: 7, tipoProcessoNome: "TOMADA DE CONTAS", codSituacaoProcesso: 2,
        dataAutuacao: new Date("2024-03-15T00:00:00.000Z")
      }
    ];

    const root = fs.mkdtempSync(path.join(os.tmpdir(), "inventario-cnpj-test-"));
    temporaryDirectories.push(root);
    const result = await exportCnpjEmpresaInventory({
      source,
      outputDir: path.join(root, "exports"),
      reportsDir: path.join(root, "reports"),
      now: new Date("2026-07-10T17:30:00.000Z"),
      batchSize: 100
    });

    expect(fs.existsSync(result.workbookPath)).toBe(true);
    expect(fs.existsSync(result.reportPath)).toBe(true);
    expect(path.basename(result.workbookPath)).toBe("inventario_cnpjs_empresas_RESTRITO_20260710_143000.xlsx");
    expect(result.totals).toMatchObject({
      totalRegistrosLidos: 6,
      totalCadastrosPessoa: 6,
      totalCadastrosComCnpjValido: 3,
      totalCadastrosSemCnpjValido: 3,
      totalCadastrosIndefinidosRevisao: 1,
      totalCnpjsDistintos: 3,
      totalCnpjsValidos: 2,
      totalCnpjsInvalidos: 2,
      totalCnpjsComMultiplosCadastros: 1,
      totalNomesComMultiplosCnpjs: 1,
      // 5 linhas dos cadastros 1 e 2; o cadastro 4 (CNPJ com DV invalido) fica fora.
      totalLinhasProcessuais: 5,
      totalVinculosPessoaProcesso: 4,
      totalProcessosDistintos: 4,
      totalCnpjsComProcessoLocalizado: 1,
      totalCnpjsSemProcessoLocalizado: 1,
      totalVinculosProcessuaisNaoAvaliaveis: 1,
      totalLinhasProcessuaisDuplicadasNoGrao: 0,
      // 4 linhas dos cadastros 1 e 2; o cadastro 4 (DV invalido) fica de fora.
      totalLinhasJulgamentos: 4,
      totalJulgamentosDistintos: 4,
      totalItensSessaoDistintos: 3,
      totalProcessosComJulgamento: 2,
      totalCnpjsComJulgamento: 1,
      // 100, 101 e 103 tem data de fim de transito; so o 102 (multa) esta sem.
      totalJulgamentosComTransito: 3,
      totalLinhasJulgamentosDuplicadasNoGrao: 0,
      totalRelacionamentosAmbiguos: 0,
      // Consolidacao: 1 aresta, 2 candidatos (1 novo + 1 sobreposicao).
      totalLinhasConsolidacao: 1,
      totalCnpjsComGrupo: 1,
      totalLinhasCandidatos: 2,
      totalProcessosCandidatosDistintos: 2,
      totalParesCandidatos: 2,
      totalCandidatosNovos: 1,
      totalSobreposicoesDiretas: 1,
      totalCnpjsComCandidato: 1,
      totalCnpjsComCandidatoNovo: 1,
      totalCnpjsSemDiretoComCandidato: 0
    });

    // Os totais DIRETOS nao podem ter sido tocados pelos candidatos (CONS-12).
    expect(result.totals.totalProcessosDistintos).toBe(4);
    expect(result.totals.totalLinhasProcessuais).toBe(5);
    expect(result.validacaoConsolidacao.bloqueios).toBe(0);
    expect(result.validacaoConsolidacao.verificacoes.find((v) => v.id === "CONS-12")?.aprovada).toBe(true);
    expect(result.validacaoConsolidacao.verificacoes.find((v) => v.id === "CONS-13")?.aprovada).toBe(true);
    // Durações separadas: total >= pipeline de dados.
    expect(result.duracaoTotalSegundos).toBeGreaterThanOrEqual(result.duracaoPipelineDadosSegundos);
    // Medidas nomeadas substituem o indicador ambiguo da V4.
    const nomes = result.medidas.map((m) => m.nome);
    expect(nomes).toContain("classificacoes_textuais_ambiguas");
    expect(nomes).toContain("ambiguidades_relacionamento_protocolo");
    expect(nomes).toContain("registros_fonte_anteriores_1986");
    expect(nomes).toContain("datas_transito_invertidas");
    expect(nomes).toContain("cobertura_classificacao_textual");
    expect(nomes).not.toContain("registros_ambiguos");

    // Consultas SET-BASED, nunca uma por CNPJ. Duas chamadas, ambas em lote:
    // (1) os cadastros com CNPJ valido, que alimentam a planilha;
    // (2) os cadastros cujo documento reprova no DV, medidos apenas para fechar
    //     a equacao PROC-18 — sem eles a diferenca ficaria "explicada" por
    //     hipotese em vez de por medida.
    expect(source.codPessoasPedidos).toHaveLength(2);
    expect(source.codPessoasPedidos[0]).toEqual([1, 2, 6]);
    expect(source.codPessoasPedidos[1]).toEqual([4]);
    expect(source.julgamentosPedidos).toHaveLength(1);
    expect(source.julgamentosPedidos[0]).toEqual([1, 2, 6]);
    expect(result.validacaoProcessual.bloqueios).toBe(0);
    expect(result.validacaoJulgamentos.bloqueios).toBe(0);
    // PROC-10 finalmente APROVADA: o censo passou a ser medido na execucao.
    expect(result.validacaoProcessual.verificacoes.find((v) => v.id === "PROC-10")?.aprovada).toBe(true);
    for (const id of ["PROC-16", "PROC-17", "PROC-18", "JULG-09", "JULG-10"]) {
      const todas = [...result.validacaoProcessual.verificacoes, ...result.validacaoJulgamentos.verificacoes];
      expect(todas.find((v) => v.id === id)?.aprovada, `${id} deveria fechar`).toBe(true);
    }

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(result.workbookPath);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([...INVENTORY_SHEET_NAMES]);

    expect(worksheetRows(workbook.getWorksheet("CNPJs_Distintos")!)).toHaveLength(3);
    expect(worksheetRows(workbook.getWorksheet("Cadastros_Por_CNPJ")!)).toHaveLength(3);
    expect(worksheetRows(workbook.getWorksheet("Cadastros_Sem_CNPJ")!)).toHaveLength(3);
    expect(worksheetRows(workbook.getWorksheet("Processos_Por_CNPJ")!)).toHaveLength(5);
    expect(worksheetRows(workbook.getWorksheet("CNPJs_Multiplos_Cadastros")!)).toHaveLength(1);
    expect(worksheetRows(workbook.getWorksheet("Nomes_Multiplos_CNPJs")!)).toHaveLength(1);
    expect(worksheetRows(workbook.getWorksheet("Julgamentos_Por_CNPJ")!)).toHaveLength(4);
    expect(worksheetRows(workbook.getWorksheet("CNPJs_invalidos")!)).toHaveLength(2);
    expect(worksheetRows(workbook.getWorksheet("LEIA_ME")!).length).toBeGreaterThan(30);
    expect(worksheetRows(workbook.getWorksheet("Metadados_Execucao")!).length).toBeGreaterThan(30);
    expect(worksheetRows(workbook.getWorksheet("Consolidacoes_Por_CNPJ")!)).toHaveLength(1);
    expect(worksheetRows(workbook.getWorksheet("Candidatos_Via_Consolidacao")!)).toHaveLength(2);

    // As duas colunas de classificacao do candidato sao COMPLEMENTARES.
    const linhasCand = worksheetRows(workbook.getWorksheet("Candidatos_Via_Consolidacao")!);
    for (const l of linhasCand) {
      expect(l.candidato_novo === "SIM").toBe(l.ja_localizado_diretamente === "NAO");
      expect(l.status_candidato).toContain("PENDENTE DE HOMOLOGACAO");
      expect(l.origem_vinculo).toBe("VIA_CONSOLIDACAO");
      expect(l.requer_revisao_manual).toBe("SIM");
    }
    expect(linhasCand.filter((l) => l.candidato_novo === "SIM")).toHaveLength(1);

    // A consolidacao nunca chama a principal de canonica.
    const linhaCons = worksheetRows(workbook.getWorksheet("Consolidacoes_Por_CNPJ")!)[0]!;
    expect(linhaCons.status_homologado).toContain("NAO");
    expect(linhaCons.observacao).toContain("NAO e entidade canonica oficial");
    expect(linhaCons.confianca_semantica).toContain("NAO AVALIAVEL");
    expect(linhaCons.papel_no_grupo).toBe("PRINCIPAL");

    // Agregados processuais na aba principal, com os tres estados distintos.
    const linhasCnpj = worksheetRows(workbook.getWorksheet("CNPJs_Distintos")!);
    const comProcesso = linhasCnpj.find((linha) => linha.cnpj_normalizado === cnpjA)!;
    expect(comProcesso.quantidade_processos_distintos).toBe("4");
    expect(comProcesso.quantidade_vinculos_pessoa_processo).toBe("4");
    expect(comProcesso.quantidade_cod_pessoa_com_processo).toBe("2");
    expect(comProcesso.possui_processo_localizado).toBe("SIM");
    expect(comProcesso.ano_primeiro_processo).toBe("2019");
    expect(comProcesso.ano_ultimo_processo).toBe("2026");
    expect(comProcesso.quantidade_vinculos_via_consolidacao).toBe("0");

    const semProcesso = linhasCnpj.find((linha) => linha.cnpj_normalizado === cnpjB)!;
    expect(semProcesso.quantidade_processos_distintos).toBe("0");
    expect(semProcesso.possui_processo_localizado).toBe("NAO");
    expect(semProcesso.status_processual).toBe("SEM PROCESSO LOCALIZADO NA FONTE CONSULTADA");

    const naoConsultado = linhasCnpj.find((linha) => linha.cnpj_valido === "NAO")!;
    expect(naoConsultado.quantidade_processos_distintos).toBe("");
    expect(naoConsultado.status_processual).toBe("NAO APLICAVEL");

    // Nenhuma celula textual relevante da aba processual fica vazia.
    const linhasProcesso = worksheetRows(workbook.getWorksheet("Processos_Por_CNPJ")!);
    for (const linha of linhasProcesso) {
      for (const coluna of [
        "descricao_tipo_processo",
        "sigla_tipo_processo",
        "situacao_processual",
        "tipo_interessado",
        "qualificacao_interessado",
        "numero_processo_formatado",
        "status_vinculo",
        "observacao"
      ]) {
        expect(linha[coluna], `${coluna} vazia`).not.toBe("");
      }
    }
    const naoAvaliavel = linhasProcesso.find((linha) => linha.cod_processo === "TC/000903/2024")!;
    expect(naoAvaliavel.status_vinculo).toBe("NAO AVALIAVEL COM OS DADOS DISPONIVEIS");
    expect(naoAvaliavel.numero_processo_formatado).toBe("NAO LOCALIZADO NA FONTE CONSULTADA");
    expect(linhasProcesso.every((linha) => linha.cod_pessoa !== "4")).toBe(true);
    // cod_tipo_processo passou a ser projetado: nao pode mais sair vazio quando
    // o vinculo resolveu o processo.
    expect(linhasProcesso.filter((l) => l.cod_tipo_processo !== "").length).toBeGreaterThan(0);

    // Julgamentos: identificadores continuam TEXTO e a classificacao nao conclui.
    const linhasJulg = worksheetRows(workbook.getWorksheet("Julgamentos_Por_CNPJ")!);
    expect(linhasJulg.every((l) => l.cod_pessoa !== "4")).toBe(true);
    expect(new Set(linhasJulg.map((l) => l.cod_registro_julgamento)).size).toBe(4);
    expect(new Set(linhasJulg.map((l) => l.cod_sessao_item)).size).toBe(3);
    for (const l of linhasJulg) {
      expect(l.metodo_relacionamento).toBe("JOIN_POR_PROTOCOLO");
      expect(l.confianca_relacionamento).toBe("ALTA_EMPIRICA_PENDENTE_HOMOLOGACAO");
      expect(l.semantica_homologada).toContain("PENDENTE DE HOMOLOGACAO INSTITUCIONAL");
      expect(l.confianca_classificacao).not.toBe("ALTA");
    }
    const alertaSemTransito = linhasJulg.find((l) => l.cod_registro_julgamento === "102")!;
    expect(alertaSemTransito.classificacao_textual).toBe("ALERTA_SEM_TRANSITO");
    expect(alertaSemTransito.possui_transito_mapeado).toBe("NAO");
    const semTexto = linhasJulg.find((l) => l.cod_registro_julgamento === "103")!;
    expect(semTexto.classificacao_textual).toBe("NAO_AVALIAVEL");
    // Alerta vence favoravel quando os dois termos coexistem no mesmo texto.
    const irregular = linhasJulg.find((l) => l.cod_registro_julgamento === "101")!;
    expect(irregular.classificacao_textual).toBe("ALERTA_COM_TRANSITO");

    const allCellText: string[] = [];
    for (const sheet of workbook.worksheets) {
      sheet.eachRow((row) => row.eachCell((cell) => allCellText.push(String(cell.value ?? ""))));
    }
    const joinedWorkbookText = allCellText.join("\n");
    expect(joinedWorkbookText).toContain(cnpjA);
    expect(joinedWorkbookText).not.toContain(nonCnpjDocument);
    expect(joinedWorkbookText).not.toMatch(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/);
    expect(joinedWorkbookText).not.toMatch(/\b\d{11}\b/);

    const invalidRows = worksheetRows(workbook.getWorksheet("CNPJs_invalidos")!);
    expect(invalidRows.some((row) => row.documento_original_mascarado === "DOCUMENTO_NAO_CNPJ")).toBe(true);
    expect(invalidRows.every((row) => !row.documento_original_mascarado.includes(nonCnpjDocument))).toBe(true);

    const report = fs.readFileSync(result.reportPath, "utf8");
    expect(report).toContain("CPF nao foi selecionado");
    expect(report).not.toContain(cnpjA);
    expect(report).not.toContain(formatCnpj(cnpjA));
    expect(report).not.toContain(nonCnpjDocument);
    expect(report).not.toMatch(/\b\d{14}\b/);
    expect(report).not.toMatch(/\b\d{11}\b/);
    expect(report).toContain("cnpj x cod_pessoa x cod_processo");
    expect(report).toContain("cod_sessao_item x cod_registro_julgamento");
    expect(report).toContain("PROC-01");
    expect(report).toContain("JULG-01");
    expect(report).toContain("NAO entregue");
    // O relatorio precisa mostrar a reconciliacao, nao so o resultado final.
    expect(report).toContain("censo bruto");
    expect(report).toContain("duplicidades exatas no grao");
    expect(report).toContain("inventario:auditar:v6");
    expect(report).toContain("Ausencia de julgamento NAO significa regularidade");
  });

  it("nomeia as abas sem afirmar identidade ou duplicidade que os dados nao sustentam", () => {
    // A troca de nome e o entregavel: 'Empresas_*' afirmava que cod_pessoa e uma
    // empresa distinta, e 'CNPJs_duplicados' prejulgava o saneamento.
    expect(INVENTORY_SHEET_NAMES).toContain("CNPJs_Distintos");
    expect(INVENTORY_SHEET_NAMES).toContain("Cadastros_Por_CNPJ");
    expect(INVENTORY_SHEET_NAMES).toContain("Cadastros_Sem_CNPJ");
    expect(INVENTORY_SHEET_NAMES).toContain("CNPJs_Multiplos_Cadastros");
    expect(INVENTORY_SHEET_NAMES).toContain("Nomes_Multiplos_CNPJs");
    expect(INVENTORY_SHEET_NAMES).toContain("Processos_Por_CNPJ");
    expect(INVENTORY_SHEET_NAMES).toContain("Julgamentos_Por_CNPJ");
    expect(INVENTORY_SHEET_NAMES).toContain("Consolidacoes_Por_CNPJ");
    expect(INVENTORY_SHEET_NAMES).toContain("Candidatos_Via_Consolidacao");
    // O Excel trunca nome de aba acima de 31 caracteres SEM avisar, e so quebra
    // na releitura com "Worksheet name already exists". Ja aconteceu.
    for (const nome of INVENTORY_SHEET_NAMES) {
      expect(nome.length, `aba '${nome}' com ${nome.length} caracteres`).toBeLessThanOrEqual(31);
    }
    expect(new Set(INVENTORY_SHEET_NAMES).size).toBe(INVENTORY_SHEET_NAMES.length);
    expect(INVENTORY_SHEET_NAMES).toContain("Dicionario_Dados");
    // LEIA_ME e a PRIMEIRA: o leitor ve os limites antes dos numeros.
    expect(INVENTORY_SHEET_NAMES[0]).toBe("LEIA_ME");
    expect(INVENTORY_SHEET_NAMES).toContain("Metadados_Execucao");
    for (const proibido of ["CNPJs", "Empresas_por_CNPJ", "Empresas_sem_CNPJ", "CNPJs_duplicados", "Empresas_multiplos_CNPJs"]) {
      expect(INVENTORY_SHEET_NAMES).not.toContain(proibido);
    }
    // Nenhuma aba declarada como pendente foi criada vazia para aparentar conclusao.
    // As abas de diagnostico passaram a existir na V6.
    for (const nova of [
      "Grupos_Consolidacao", "Evidencias_Criticas", "Fontes_Por_CNPJ", "Pendencias_Qualidade",
      "Matriz_Homologacao_Negocial", "Amostra_Validacao_Candidata", "Graficos_Diagnosticos"
    ]) {
      expect(INVENTORY_SHEET_NAMES).toContain(nova);
    }
  });

  it("interrompe a exportacao real quando o bloco processual volta vazio", async () => {
    const cnpj = validCnpjFromBase("445556660001");
    const source = new SyntheticInventorySource(
      [baseRow({ codPessoa: 10, documentoEmpresa: cnpj })],
      [],
      {
        ambiente: "test",
        // Marcar como execucao real e o que liga a guarda: zero vinculo para
        // cadastros com CNPJ contradiz a volumetria censitaria da replica.
        modoExecucao: "real-readonly",
        bancoOrigem: "replica_teste",
        tabelaOrigemPrincipal: "fonte.sintetica",
        tabelasConsultadas: ["fonte.sintetica"],
        observacoes: ["Cenario de falha proposital."]
      }
    );

    const root = fs.mkdtempSync(path.join(os.tmpdir(), "inventario-cnpj-vazio-"));
    temporaryDirectories.push(root);
    await expect(
      exportCnpjEmpresaInventory({
        source,
        outputDir: path.join(root, "exports"),
        reportsDir: path.join(root, "reports"),
        now: new Date("2026-07-10T17:30:00.000Z")
      })
    ).rejects.toThrow(/Bloco processual vazio/i);

    // Nada de XLSX pela metade: nem o temporario sobrevive.
    const exports = fs.existsSync(path.join(root, "exports")) ? fs.readdirSync(path.join(root, "exports")) : [];
    expect(exports).toHaveLength(0);
  });

  it("mantem a aba processual vazia quando a fonte sintetica nao tem vinculo, sem inventar linha", async () => {
    const cnpj = validCnpjFromBase("223334440001");
    const source = new SyntheticInventorySource([baseRow({ codPessoa: 20, documentoEmpresa: cnpj })], []);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "inventario-cnpj-sem-vinculo-"));
    temporaryDirectories.push(root);

    const result = await exportCnpjEmpresaInventory({
      source,
      outputDir: path.join(root, "exports"),
      reportsDir: path.join(root, "reports"),
      now: new Date("2026-07-10T17:30:00.000Z")
    });

    expect(result.totals.totalLinhasProcessuais).toBe(0);
    expect(result.totals.totalCnpjsComProcessoLocalizado).toBe(0);
    expect(result.totals.totalCnpjsSemProcessoLocalizado).toBe(1);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(result.workbookPath);
    const linha = worksheetRows(workbook.getWorksheet("CNPJs_Distintos")!)[0]!;
    // O zero recebe motivo explicito; a planilha nao diz "nao possui processo".
    expect(linha.status_processual).toBe("SEM PROCESSO LOCALIZADO NA FONTE CONSULTADA");
    expect(linha.motivos_revisao_processual).toMatch(/NAO comprova ausencia de processo/i);
  });
});
