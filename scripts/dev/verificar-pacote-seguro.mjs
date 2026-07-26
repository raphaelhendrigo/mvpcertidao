/**
 * TESTE AUTOMATIZADO DO PACOTE SEGURO (Fase 1).
 *
 *   node scripts/dev/verificar-pacote-seguro.mjs
 *
 * Gera o pacote com `export-project-safe.ps1`, ABRE o ZIP e verifica, de forma
 * independente do script que o gerou:
 *   1. o pacote foi criado FORA do repositorio;
 *   2. nenhum padrao proibido esta dentro dele;
 *   3. o manifesto existe e casa com o commit e o SHA-256 reais;
 *   4. as entradas correspondem EXATAMENTE aos arquivos rastreados do commit
 *      (`git ls-tree`) — nem a mais, nem a menos.
 *
 * O item 4 e o que impede o pacote de crescer sem que ninguem note: se um
 * arquivo sensivel for RASTREADO por engano, a comparacao com `git ls-tree`
 * continua batendo, mas a lista de padroes proibidos (item 2) o pega.
 *
 * REINCIDENCIA: o incidente de empacotamento se repetiu. Por isso a verificacao
 * deixou de ser manual.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const PROIBIDOS = [
  { nome: ".env real", re: /(^|\/)\.env$|(^|\/)\.env\.(?!example$|sample$|template$)/i },
  { nome: "data/", re: /(^|\/)data\//i },
  { nome: "logs/", re: /(^|\/)logs?\//i },
  { nome: "node_modules/", re: /(^|\/)node_modules\//i },
  { nome: "dist/", re: /(^|\/)dist\//i },
  { nome: ".git/", re: /(^|\/)\.git\//i },
  { nome: "*.sqlite", re: /\.sqlite(-|$)/i },
  { nome: "*.bak", re: /\.bak$/i },
  { nome: "*.writelock", re: /\.writelock$/i },
  { nome: "ZIP aninhado", re: /\.zip$/i },
  { nome: "PDF protegido (Fundamentacao Teorica)", re: /fundamenta.*te.*rica.*\.pdf$/i },
  { nome: "chave privada", re: /\.(pem|pfx|p12|key)$/i }
];

function falhar(mensagem) {
  console.error(`[pacote] FALHA: ${mensagem}`);
  process.exitCode = 1;
}

const raiz = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const destino = fs.mkdtempSync(path.join(os.tmpdir(), "pacote-seguro-"));

console.log(`[pacote] repositorio: ${raiz}`);
console.log(`[pacote] commit     : ${commit.slice(0, 7)}`);
console.log(`[pacote] destino    : ${destino}`);

// 1) Gerar
execFileSync(
  "powershell",
  ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "scripts/export-project-safe.ps1", "-Saida", destino],
  { cwd: raiz, stdio: "inherit" }
);

const zips = fs.readdirSync(destino).filter((f) => f.endsWith(".zip"));
if (zips.length !== 1) {
  falhar(`esperado 1 ZIP em ${destino}, encontrado ${zips.length}`);
  process.exit(1);
}
const zipPath = path.join(destino, zips[0]);

// 2) FORA do repositorio
if (path.resolve(zipPath).toLowerCase().startsWith(path.resolve(raiz).toLowerCase() + path.sep)) {
  falhar(`o pacote foi criado DENTRO do repositorio: ${zipPath}`);
}

// 3) Abrir e auditar (usa o unzip do proprio Windows via .NET)
const require = createRequire(import.meta.url);
let entradas = [];
try {
  const { execSync } = require("node:child_process");
  const saida = execSync(
    `powershell -NoProfile -Command "Add-Type -AssemblyName System.IO.Compression.FileSystem; ` +
      `$a=[System.IO.Compression.ZipFile]::OpenRead('${zipPath}'); ` +
      `$a.Entries | ForEach-Object { $_.FullName }; $a.Dispose()"`,
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }
  );
  entradas = saida.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "");
} catch (erro) {
  falhar(`nao foi possivel abrir o ZIP: ${erro.message}`);
  process.exit(1);
}
console.log(`[pacote] entradas no ZIP: ${entradas.length}`);

for (const entrada of entradas) {
  const normalizada = entrada.replace(/\\/g, "/");
  for (const p of PROIBIDOS) {
    if (p.re.test(normalizada)) falhar(`padrao proibido [${p.nome}] presente: ${entrada}`);
  }
}

// 4) Conteudo == arquivos RASTREADOS do commit
const rastreados = execFileSync("git", ["ls-tree", "-r", "--name-only", commit], {
  encoding: "utf8",
  cwd: raiz,
  maxBuffer: 32 * 1024 * 1024
})
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l !== "")
  .sort();

// `git archive` inclui entradas de DIRETORIO (terminadas em "/"), que
// `git ls-tree -r --name-only` nao lista (ele so lista arquivos). Comparar sem
// filtrar acusaria toda pasta como "arquivo nao rastreado".
const doZip = [...entradas]
  .map((e) => e.replace(/\\/g, "/"))
  .filter((e) => !e.endsWith("/"))
  .sort();
const soNoZip = doZip.filter((f) => !rastreados.includes(f));
const soNoGit = rastreados.filter((f) => !doZip.includes(f));

if (soNoZip.length > 0) falhar(`arquivos no ZIP que NAO estao rastreados no commit: ${soNoZip.slice(0, 10).join(", ")}`);
if (soNoGit.length > 0) falhar(`arquivos rastreados AUSENTES do ZIP: ${soNoGit.slice(0, 10).join(", ")}`);
if (soNoZip.length === 0 && soNoGit.length === 0) {
  console.log(`[pacote] OK: as ${doZip.length} entradas correspondem exatamente aos arquivos rastreados do commit.`);
}

// 5) Manifesto
const manifestoPath = zipPath.replace(/\.zip$/, ".MANIFESTO.txt");
if (!fs.existsSync(manifestoPath)) {
  falhar("manifesto ausente");
} else {
  const manifesto = fs.readFileSync(manifestoPath, "utf8");
  const shaReal = createHash("sha256").update(fs.readFileSync(zipPath)).digest("hex").toUpperCase();

  if (!manifesto.includes(commit)) falhar("o manifesto nao registra o commit correto");
  if (!manifesto.toUpperCase().includes(shaReal)) falhar("o SHA-256 do manifesto nao corresponde ao arquivo");
  if (!/Entradas\s*:\s*(\d+)/.test(manifesto)) falhar("o manifesto nao registra a contagem de entradas");
  else {
    const declarado = Number(/Entradas\s*:\s*(\d+)/.exec(manifesto)[1]);
    if (declarado !== entradas.length) {
      falhar(`o manifesto declara ${declarado} entradas, o ZIP tem ${entradas.length}`);
    }
  }
  if (process.exitCode !== 1) console.log("[pacote] OK: manifesto consistente (commit, SHA-256 e contagem).");
}

// Limpeza
fs.rmSync(destino, { recursive: true, force: true });

if (process.exitCode === 1) {
  console.error("[pacote] VERIFICACAO REPROVADA.");
} else {
  console.log("[pacote] VERIFICACAO APROVADA: pacote fora do repositorio, sem padrao proibido, igual ao commit.");
}
