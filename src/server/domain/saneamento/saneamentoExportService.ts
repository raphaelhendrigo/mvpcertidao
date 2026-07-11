import fs from "node:fs";
import path from "node:path";
import { resolveFromProject } from "../../config/env";
import { listarCanonicas, listarRevisaoManual, obterUltimoRun } from "./saneamentoRepository";

/**
 * Exportacao mascarada da camada saneada para data/saneamento/exports.
 * GARANTIAS: nenhum CNPJ completo (14 digitos), nenhum CPF, nenhuma razao
 * social completa. Uma guarda final varre o conteudo e ABORTA se encontrar
 * padrao de CNPJ/CPF em claro.
 */

export const EXPORTS_DIR = "./data/saneamento/exports";

const PADRAO_CNPJ_CLARO = /\b\d{14}\b|\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/;
const PADRAO_CPF_CLARO = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|\b\d{11}\b/;

export function contemDadoSensivel(conteudo: string): boolean {
  return PADRAO_CNPJ_CLARO.test(conteudo) || PADRAO_CPF_CLARO.test(conteudo);
}

function csvEscape(valor: unknown): string {
  const texto = valor === null || valor === undefined ? "" : String(valor);
  return /[",;\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

function garantirDiretorio(): string {
  const dir = resolveFromProject(EXPORTS_DIR);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export type ExportResultado = {
  runId: string;
  arquivos: Array<{ arquivo: string; formato: "csv" | "json"; linhas: number }>;
};

export async function exportarSaneamento(runId?: string): Promise<ExportResultado> {
  const alvo = runId ?? (await obterUltimoRun())?.id;
  if (!alvo) {
    throw new Error("Nenhum run de saneamento encontrado. Rode `npm run saneamento:run` antes de exportar.");
  }
  const dir = garantirDiretorio();
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

  const canonicas = await listarCanonicas(alvo);
  const revisao = await listarRevisaoManual(alvo, 10000);

  const colunas = [
    "cnpjMasked",
    "cnpjValido",
    "totalCodPessoa",
    "totalProcessos",
    "totalJulgamentos",
    "totalIrregular8Anos",
    "classeQualidade",
    "classeCertidao1",
    "classeCertidao2",
    "requerRevisaoManual"
  ];
  const linhasCsv = [
    colunas.join(";"),
    ...canonicas.map((row) => colunas.map((coluna) => csvEscape(row[coluna])).join(";"))
  ];
  const csv = linhasCsv.join("\n");

  const json = JSON.stringify(
    {
      runId: alvo,
      geradoEm: new Date().toISOString(),
      aviso: "Export mascarado do MVP de saneamento. Nao contem CNPJ completo, CPF ou razao social completa. Nao usar como certidao oficial.",
      canonicas: canonicas.map((row) => ({ ...row, motivosJson: safeJson(row.motivosJson) })),
      revisaoManual: revisao
    },
    null,
    2
  );

  for (const [nome, conteudo] of [["csv", csv], ["json", json]] as const) {
    if (contemDadoSensivel(conteudo)) {
      throw new Error(`Export ${nome} abortado: padrao de CNPJ/CPF em claro detectado. Nenhum arquivo foi gravado.`);
    }
  }

  const csvPath = path.join(dir, `saneamento_${timestamp}_${alvo.slice(0, 8)}.csv`);
  const jsonPath = path.join(dir, `saneamento_${timestamp}_${alvo.slice(0, 8)}.json`);
  fs.writeFileSync(csvPath, `﻿${csv}`, "utf8");
  fs.writeFileSync(jsonPath, json, "utf8");

  return {
    runId: alvo,
    arquivos: [
      { arquivo: csvPath, formato: "csv", linhas: canonicas.length },
      { arquivo: jsonPath, formato: "json", linhas: canonicas.length + revisao.length }
    ]
  };
}

function safeJson(valor: unknown): unknown {
  if (typeof valor !== "string") return valor;
  try {
    return JSON.parse(valor);
  } catch {
    return valor;
  }
}
