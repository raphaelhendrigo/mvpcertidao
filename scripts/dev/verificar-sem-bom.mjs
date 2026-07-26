/**
 * VERIFICADOR DE BOM em arquivos de texto rastreados.
 *
 * POR QUE ISSO EXISTE
 * O `Set-Content -Encoding utf8` do Windows PowerShell 5.1 escreve UTF-8 **com
 * BOM**. Um BOM em `package.json` quebra `JSON.parse` — e o efeito e traicoeiro:
 * `npm run`, `tsc` e `vitest` toleram o BOM e passam, enquanto o loader de
 * PostCSS do Vite e o leitor de `package.json` do `tsx` falham. Resultado
 * observado: `npm run check` verde com 479 testes e, ao mesmo tempo,
 * `npm run build`, `preflight`, `diagnostics` e `appdb:status` quebrados.
 *
 * Rodar:  node scripts/dev/verificar-sem-bom.mjs [--fix]
 */

import fs from "node:fs";
import { execSync } from "node:child_process";

const corrigir = process.argv.includes("--fix");
const BINARIOS = /\.(pdf|png|jpg|jpeg|gif|ico|xlsx|zip|sqlite|bak|wasm)$/i;

const arquivos = execSync("git ls-files", { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 })
  .split(/\r?\n/)
  .filter((f) => f !== "" && !BINARIOS.test(f) && fs.existsSync(f));

const comBom = [];
for (const arquivo of arquivos) {
  const b = fs.readFileSync(arquivo);
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) {
    comBom.push(arquivo);
    if (corrigir) fs.writeFileSync(arquivo, b.subarray(3));
  }
}

if (comBom.length === 0) {
  console.log(`[bom] OK: nenhum dos ${arquivos.length} arquivos de texto rastreados tem BOM.`);
  process.exit(0);
}

for (const arquivo of comBom) console.error(`[bom] ${corrigir ? "corrigido" : "COM BOM"}: ${arquivo}`);
if (corrigir) {
  console.log(`[bom] ${comBom.length} arquivo(s) corrigido(s).`);
  process.exit(0);
}
console.error(
  `[bom] FALHA: ${comBom.length} arquivo(s) com BOM. Rode com --fix. ` +
    "Evite `Set-Content -Encoding utf8` no PowerShell 5.1 (escreve BOM)."
);
process.exit(1);
