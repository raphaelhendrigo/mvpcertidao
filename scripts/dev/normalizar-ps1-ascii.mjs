/**
 * Normaliza os scripts .ps1 do projeto para ASCII PURO.
 *
 * POR QUE ISSO EXISTE
 * O Windows PowerShell 5.1 le arquivos .ps1 SEM BOM usando a codepage ANSI do
 * sistema, e nao UTF-8. Um caractere nao-ASCII (travessao, aspas tipograficas,
 * acento) vira uma sequencia de bytes que o parser interpreta como outros
 * caracteres — inclusive aspas — e QUEBRA o script com erro de sintaxe.
 *
 * Foi exatamente o que aconteceu com `backup-mvpcertidoes.ps1`: um travessao
 * dentro de uma string produziu "Token inesperado" e o script falhava so quando
 * executado elevado, sem transcript, dificultando o diagnostico.
 *
 * Rodar:  node scripts/dev/normalizar-ps1-ascii.mjs [--check]
 *   --check  nao altera nada; sai com codigo 1 se achar nao-ASCII (uso em CI).
 */

import fs from "node:fs";
import path from "node:path";

const RAIZ = "scripts";
const apenasVerificar = process.argv.includes("--check");

function listarPs1(dir) {
  const encontrados = [];
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    const alvo = path.join(dir, entrada.name);
    if (entrada.isDirectory()) encontrados.push(...listarPs1(alvo));
    else if (entrada.name.endsWith(".ps1")) encontrados.push(alvo);
  }
  return encontrados;
}

function paraAscii(texto) {
  return (
    texto
      .replace(/[—–]/g, "-")
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/…/g, "...")
      .replace(/ /g, " ")
      // separa o acento da letra e descarta o acento, preservando a letra base
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
  );
}

const arquivos = listarPs1(RAIZ);
let problemas = 0;

for (const arquivo of arquivos) {
  const original = fs.readFileSync(arquivo, "utf8");
  const convertido = paraAscii(original);
  const restantes = [...new Set([...convertido].filter((c) => c.charCodeAt(0) > 127))];

  if (apenasVerificar) {
    const naoAscii = [...new Set([...original].filter((c) => c.charCodeAt(0) > 127))];
    if (naoAscii.length > 0) {
      console.error(`[ps1-ascii] ${arquivo}: contem nao-ASCII -> ${naoAscii.join(" ")}`);
      problemas += 1;
    }
    continue;
  }

  if (convertido !== original) {
    fs.writeFileSync(arquivo, convertido, "utf8");
    console.log(`[ps1-ascii] normalizado: ${arquivo}`);
  }
  if (restantes.length > 0) {
    console.error(`[ps1-ascii] ${arquivo}: RESTOU nao-ASCII -> ${restantes.join(" ")}`);
    problemas += 1;
  }
}

console.log(`[ps1-ascii] ${arquivos.length} arquivo(s) verificado(s); ${problemas} com problema.`);
process.exitCode = problemas > 0 ? 1 : 0;
