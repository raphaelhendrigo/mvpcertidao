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
  constructor(
    private readonly items: InventorySourceRow[],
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

  it("gera as oito abas, totais consistentes e mantem documento nao-CNPJ fora do XLSX/Markdown", async () => {
    const cnpjA = validCnpjFromBase("112223330001");
    const cnpjB = validCnpjFromBase("998887770001");
    const invalidCnpj = `${cnpjA.slice(0, -1)}${cnpjA.endsWith("9") ? "8" : "9"}`;
    const nonCnpjDocument = ["123", "456", "789", "01"].join("");
    const source = new SyntheticInventorySource([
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
    ]);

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
      totalEmpresasDistintas: 6,
      totalEmpresasComCnpj: 3,
      totalEmpresasSemCnpj: 3,
      totalEmpresasIndefinidasRevisao: 1,
      totalCnpjsDistintos: 3,
      totalCnpjsValidos: 2,
      totalCnpjsInvalidos: 2,
      totalCnpjsVinculadosMultiplasEmpresas: 1,
      totalEmpresasVinculadasMultiplosCnpjs: 1
    });

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(result.workbookPath);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([...INVENTORY_SHEET_NAMES]);

    expect(worksheetRows(workbook.getWorksheet("CNPJs")!)).toHaveLength(3);
    expect(worksheetRows(workbook.getWorksheet("Empresas_por_CNPJ")!)).toHaveLength(3);
    expect(worksheetRows(workbook.getWorksheet("Empresas_sem_CNPJ")!)).toHaveLength(3);
    expect(worksheetRows(workbook.getWorksheet("CNPJs_duplicados")!)).toHaveLength(1);
    expect(worksheetRows(workbook.getWorksheet("Empresas_multiplos_CNPJs")!)).toHaveLength(1);
    expect(worksheetRows(workbook.getWorksheet("CNPJs_invalidos")!)).toHaveLength(2);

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
  });
});
