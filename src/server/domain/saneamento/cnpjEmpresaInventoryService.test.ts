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
import type { VinculoProcessualRow } from "./cnpjInventoryRepository";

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
}

function vinculo(overrides: Partial<VinculoProcessualRow> & { codPessoa: number; codProcesso: string }): VinculoProcessualRow {
  return {
    numeroProcesso: 1234,
    anoProcesso: 2024,
    codProtocolo: 55_555,
    interessadoPrincipal: 1,
    codTipoInteressado: 3,
    codTipoQualificacao: 7,
    tipoProcessoNome: "TOMADA DE CONTAS",
    tipoProcessoSigla: "TC",
    codSituacaoProcesso: 2,
    dataAutuacao: new Date("2024-03-15T00:00:00.000Z"),
    ...overrides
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

  it("gera as nove abas, totais consistentes e mantem documento nao-CNPJ fora do XLSX/Markdown", async () => {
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
      totalLinhasProcessuaisDuplicadasNoGrao: 0
    });

    // O bloco processual foi pedido UMA vez, em lote, e somente para cadastros
    // com CNPJ valido: nunca um CNPJ por vez.
    expect(source.codPessoasPedidos).toHaveLength(1);
    expect(source.codPessoasPedidos[0]).toEqual([1, 2, 6]);
    expect(result.validacaoProcessual.bloqueios).toBe(0);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(result.workbookPath);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([...INVENTORY_SHEET_NAMES]);

    expect(worksheetRows(workbook.getWorksheet("CNPJs_Distintos")!)).toHaveLength(3);
    expect(worksheetRows(workbook.getWorksheet("Cadastros_Por_CNPJ")!)).toHaveLength(3);
    expect(worksheetRows(workbook.getWorksheet("Cadastros_Sem_CNPJ")!)).toHaveLength(3);
    expect(worksheetRows(workbook.getWorksheet("Processos_Por_CNPJ")!)).toHaveLength(5);
    expect(worksheetRows(workbook.getWorksheet("CNPJs_Multiplos_Cadastros")!)).toHaveLength(1);
    expect(worksheetRows(workbook.getWorksheet("Nomes_Multiplos_CNPJs")!)).toHaveLength(1);
    expect(worksheetRows(workbook.getWorksheet("CNPJs_invalidos")!)).toHaveLength(2);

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
    expect(report).toContain("cnpj_normalizado x cod_pessoa x cod_processo");
    expect(report).toContain("PROC-01");
    expect(report).toContain("NAO entregue nesta versao");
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
    expect(INVENTORY_SHEET_NAMES).toContain("Dicionario_Dados");
    for (const proibido of ["CNPJs", "Empresas_por_CNPJ", "Empresas_sem_CNPJ", "CNPJs_duplicados", "Empresas_multiplos_CNPJs"]) {
      expect(INVENTORY_SHEET_NAMES).not.toContain(proibido);
    }
    // Nenhuma aba declarada como pendente foi criada vazia para aparentar conclusao.
    for (const pendente of ["Julgamentos_Por_CNPJ", "Consolidacoes_Por_CNPJ", "Evidencias_Criticas", "Fontes_Por_CNPJ", "Pendencias_Qualidade"]) {
      expect(INVENTORY_SHEET_NAMES).not.toContain(pendente);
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
