/**
 * VARREDURA DE PII — repositório, commits, documentos, capturas e logs.
 *
 *   npx tsx scripts/piloto-real/verificar-sem-pii.ts [--commits 94466f2..HEAD] [--dirs <d1>;<d2>]
 *        [--banco mvp_certidoes_piloto_real_202609] [--saida <json>]
 *
 * DUAS camadas:
 *   1. PADRÕES genéricos: CNPJ formatado ou 14 dígitos, CPF, número de processo
 *      do e-TCM, e-mail institucional.
 *   2. VALORES REAIS do snapshot, lidos do banco do piloto NA HORA: `cnpj_hash`,
 *      `nome_hash`, `nome_preview` (>= 8 caracteres), `cnpj_masked`,
 *      `processo_masked`. Um padrão genérico não pega "o nome de uma empresa";
 *      a comparação com o valor real pega.
 *
 * O QUE ELA NUNCA FAZ: imprimir o valor encontrado. A saída é arquivo, linha e
 * CATEGORIA. Os valores reais ficam só em memória, dentro deste processo.
 *
 * Arquivos binários (PNG etc.) são verificados no nome e nos metadados de texto
 * (chunks tEXt/iTXt); o conteúdo visual não é lido — por isso a regra do
 * piloto é não gerar captura com dado real (docs/piloto-real).
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { argumento, conectar } from "./lib/sqlLocal";

const REPO = path.resolve(__dirname, "..", "..");

type Achado = { origem: string; linha: number; categoria: string };

const PADROES: Array<{ categoria: string; re: RegExp }> = [
  { categoria: "cnpj-formatado", re: /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/ },
  // `_` fora: carimbos de data em nomes de banco temporario (mvp_..._20260924081707) nao sao CNPJ.
  { categoria: "cnpj-14-digitos", re: /(?<![\d._])\d{14}(?![\d._])/ },
  { categoria: "cpf-formatado", re: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/ },
  { categoria: "processo-etcm", re: /\b(?:TC|TCM|TCA)\s*\/?\s*\d{6}\s*\/\s*\d{4}\b/i },
  { categoria: "email-institucional", re: /\b[\w.+-]+@tcm\.sp\.gov\.br\b/i }
];

/** Arquivos em que números longos são esperados e não são documento (lockfile, binários do build). */
function ignorar(rel: string): boolean {
  return (
    rel === "package-lock.json" ||
    rel.endsWith(".pdf") ||
    rel.endsWith(".xlsx") ||
    rel.includes("node_modules/") ||
    rel.startsWith("dist/")
  );
}

function textoDePng(buf: Buffer): string {
  // Só os chunks de texto (tEXt/iTXt/zTXt) — metadados, não a imagem.
  const partes: string[] = [];
  let i = 8;
  while (i + 8 < buf.length) {
    const tam = buf.readUInt32BE(i);
    const tipo = buf.toString("ascii", i + 4, i + 8);
    if (tipo === "tEXt" || tipo === "iTXt") partes.push(buf.toString("latin1", i + 8, i + 8 + tam));
    i += 12 + tam;
  }
  return partes.join("\n");
}

async function valoresReais(banco: string | null): Promise<Map<string, Set<string>>> {
  const m = new Map<string, Set<string>>();
  if (!banco) return m;
  const pool = await conectar(banco, "varredura-pii");
  try {
    const pegar = async (categoria: string, sqlText: string, minimo: number) => {
      const r = await pool.request().query<{ v: string }>(sqlText);
      const s = new Set<string>();
      for (const l of r.recordset) {
        const v = String(l.v ?? "").trim();
        if (v.length >= minimo) s.add(v.toLowerCase());
      }
      m.set(categoria, s);
    };
    await pegar("valor-real:cnpj_hash", "SELECT DISTINCT cnpj_hash AS v FROM curated.saneamento_pj_canonica", 32);
    await pegar("valor-real:nome_hash", "SELECT DISTINCT nome_hash AS v FROM curated.saneamento_pj_alias", 32);
    await pegar("valor-real:nome_preview", "SELECT DISTINCT nome_preview AS v FROM curated.saneamento_pj_alias", 8);
    await pegar("valor-real:cnpj_masked", "SELECT DISTINCT cnpj_masked AS v FROM curated.saneamento_pj_canonica WHERE cnpj_masked <> N'SEM-CNPJ'", 10);
    await pegar("valor-real:processo_masked", "SELECT DISTINCT processo_masked AS v FROM dq.saneamento_evidencias WHERE processo_masked IS NOT NULL", 10);
  } finally {
    await pool.close();
  }
  return m;
}

function varrerTexto(origem: string, texto: string, reais: Map<string, Set<string>>, achados: Achado[]): void {
  const linhas = texto.split(/\r?\n/);
  linhas.forEach((l, i) => {
    for (const p of PADROES) if (p.re.test(l)) achados.push({ origem, linha: i + 1, categoria: p.categoria });
    const baixo = l.toLowerCase();
    if (baixo.trim() === "") return;
    for (const [categoria, valores] of reais) {
      for (const v of valores) {
        if (baixo.includes(v)) {
          achados.push({ origem, linha: i + 1, categoria });
          break;
        }
      }
    }
  });
}

function arquivosDoRepositorio(): string[] {
  const saida = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: REPO, encoding: "utf8" });
  return saida.split(/\r?\n/).filter((x) => x.trim() !== "" && !ignorar(x));
}

function listarDir(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const r: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const c = path.join(dir, e.name);
    if (e.isDirectory()) r.push(...listarDir(c));
    else r.push(c);
  }
  return r;
}

/**
 * `--desde <commit>`: só o que ESTA rodada acrescentou — linhas adicionadas nos
 * arquivos rastreados alterados desde o commit, e o conteúdo inteiro dos
 * arquivos novos ainda não rastreados. Sem `--desde`, varre o repositório
 * inteiro (inventário do passivo).
 */
function varrerDesde(desde: string, reais: Map<string, Set<string>>, achados: Achado[]): number {
  let n = 0;
  const alterados = execFileSync("git", ["diff", "--name-only", desde], { cwd: REPO, encoding: "utf8" })
    .split(/\r?\n/)
    .filter((x) => x.trim() !== "" && !ignorar(x));
  for (const rel of alterados) {
    if (!fs.existsSync(path.join(REPO, rel))) continue;
    n += 1;
    const diff = execFileSync("git", ["diff", "--no-color", "-U0", desde, "--", rel], { cwd: REPO, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const adicionadas = diff
      .split(/\r?\n/)
      .filter((l) => l.startsWith("+") && !l.startsWith("+++"))
      .map((l) => l.slice(1))
      .join("\n");
    varrerTexto(`repo+:${rel}`, adicionadas, reais, achados);
  }
  const novos = execFileSync("git", ["ls-files", "-o", "--exclude-standard"], { cwd: REPO, encoding: "utf8" })
    .split(/\r?\n/)
    .filter((x) => x.trim() !== "" && !ignorar(x));
  for (const rel of novos) {
    n += 1;
    const buf = fs.readFileSync(path.join(REPO, rel));
    varrerTexto(`novo:${rel}`, rel.endsWith(".png") ? `${rel}\n${textoDePng(buf)}` : buf.toString("utf8"), reais, achados);
  }
  return n;
}

async function main(): Promise<void> {
  const reais = await valoresReais(argumento("banco"));
  const achados: Achado[] = [];
  let arquivos = 0;

  const desde = argumento("desde");
  if (desde) {
    arquivos += varrerDesde(desde, reais, achados);
  } else {
    for (const rel of arquivosDoRepositorio()) {
      const abs = path.join(REPO, rel);
      if (!fs.existsSync(abs)) continue;
      arquivos += 1;
      const buf = fs.readFileSync(abs);
      varrerTexto(`repo:${rel}`, rel.endsWith(".png") ? `${rel}\n${textoDePng(buf)}` : buf.toString("utf8"), reais, achados);
    }
  }

  for (const d of (argumento("dirs") ?? "").split(";").filter(Boolean)) {
    for (const abs of listarDir(d)) {
      arquivos += 1;
      const buf = fs.readFileSync(abs);
      varrerTexto(`dir:${path.relative(d, abs)}`, abs.endsWith(".png") ? `${abs}\n${textoDePng(buf)}` : buf.toString("utf8"), reais, achados);
    }
  }

  const faixa = argumento("commits");
  if (faixa) {
    const patch = execFileSync("git", ["log", "-p", "--no-color", "--format=commit %H%n%an%n%s%n%b", faixa], {
      cwd: REPO,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024
    });
    varrerTexto(`commits:${faixa}`, patch, reais, achados);
  }

  const porCategoria: Record<string, number> = {};
  for (const a of achados) porCategoria[a.categoria] = (porCategoria[a.categoria] ?? 0) + 1;
  for (const a of achados.slice(0, 50)) console.log(`ACHADO ${a.categoria} em ${a.origem}:${a.linha}`);
  console.log(
    `RESULTADO arquivos=${arquivos} valoresReaisCarregados=${[...reais.values()].reduce((s, v) => s + v.size, 0)} ` +
      `achados=${achados.length} ${JSON.stringify(porCategoria)}`
  );
  const saida = argumento("saida");
  if (saida) fs.writeFileSync(saida, JSON.stringify({ geradoEm: new Date().toISOString(), arquivos, achados, porCategoria }, null, 2));
  if (achados.length > 0) process.exitCode = 2;
}

main().catch((e: unknown) => {
  console.error(`ERRO: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
