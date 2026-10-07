/**
 * O QUE PODE SER LIBERADO no disco, para a mensagem do preflight e para o
 * inventário de capacidade. Só lista e soma; nada é apagado aqui. Cada item
 * traz o comando (com --confirmo) que o responsável executa se quiser.
 */
import fs from "node:fs";
import path from "node:path";
import type sql from "mssql";
import type { Liberavel } from "./capacidade";

export const PASTA_RFB = "C:\\Users\\20386\\certidao\\rfb-dados-abertos";
export const PILOTO_RAIZ = "C:\\Users\\20386\\certidao\\piloto-real";

function tamanho(caminho: string): number {
  if (!fs.existsSync(caminho)) return 0;
  const st = fs.statSync(caminho);
  if (!st.isDirectory()) return st.size;
  return fs.readdirSync(caminho, { withFileTypes: true }).reduce((s, e) => s + tamanho(path.join(caminho, e.name)), 0);
}

function lerJson<T>(arquivo: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(arquivo, "utf8")) as T;
  } catch {
    return null;
  }
}

/** RFB_BASE_LOCAL_BANCO do piloto (só esta chave é lida). */
export function bancoRfbEmUso(): string | null {
  try {
    const l = fs.readFileSync(path.join(PILOTO_RAIZ, "runtime", "config", "piloto.env"), "utf8").split(/\r?\n/).find((x) => x.startsWith("RFB_BASE_LOCAL_BANCO="));
    return l ? l.split("=")[1].trim().toLowerCase() || null : null;
  } catch {
    return null;
  }
}

export function zipsLiberaveis(): Liberavel[] {
  if (!fs.existsSync(PASTA_RFB)) return [];
  return fs
    .readdirSync(PASTA_RFB, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d{4}-\d{2}$/.test(d.name) && fs.existsSync(path.join(PASTA_RFB, d.name, "manifesto-download.json")))
    .map((d) => {
      const dir = path.join(PASTA_RFB, d.name);
      const bytes = fs.readdirSync(dir).filter((n) => n.toLowerCase().endsWith(".zip")).reduce((s, n) => s + fs.statSync(path.join(dir, n)).size, 0);
      return { descricao: `ZIPs da RFB de ${d.name} (reabaixáveis; SHA-256 no manifesto)`, bytes, comando: `npx tsx scripts/receita/remover-zips-conferidos.ts --mes ${d.name} --confirmo remover-zips-${d.name}` };
    })
    .filter((l) => l.bytes > 0);
}

export function releasesLiberaveis(): Liberavel[] {
  const rel = lerJson<{ atual?: string; anterior?: string; emExecucao?: string }>(path.join(PILOTO_RAIZ, "runtime", "config", "releases.json")) ?? {};
  const manter = new Set([rel.atual, rel.anterior, rel.emExecucao].filter(Boolean));
  const dir = path.join(PILOTO_RAIZ, "releases");
  if (!fs.existsSync(dir)) return [];
  const velhas = fs.readdirSync(dir).filter((n) => !manter.has(n));
  const bytes = velhas.reduce((s, n) => s + tamanho(path.join(dir, n)), 0);
  return bytes > 0 ? [{ descricao: `${velhas.length} release(s) antiga(s) do piloto (reconstruíveis a partir do Git)`, bytes, comando: "node scripts/piloto-real/release/podar-releases.mjs --confirmo podar-releases" }] : [];
}

export async function bancosRfbLiberaveis(master: sql.ConnectionPool, destino: string | null): Promise<Liberavel[]> {
  const emUso = bancoRfbEmUso();
  const r = await master.request().query<{ banco: string; bytes: number }>(
    "SELECT d.name AS banco, SUM(CAST(f.size AS bigint)) * 8192 AS bytes FROM sys.databases d JOIN sys.master_files f ON f.database_id = d.database_id WHERE d.name LIKE 'rfb[_]cnpj[_]%' GROUP BY d.name"
  );
  return r.recordset
    .filter((x) => x.banco !== emUso && x.banco !== destino)
    .map((x) => ({ descricao: `banco ${x.banco} (fora de uso pelo piloto)`, bytes: Number(x.bytes), comando: `npx tsx scripts/receita/descartar-banco-rfb.ts --banco ${x.banco} --confirmo ${x.banco}` }));
}

export function hibernacaoLiberavel(): Liberavel[] {
  try {
    const b = fs.statSync("C:\\hiberfil.sys").size;
    return b > 0 ? [{ descricao: "arquivo de hibernação do Windows (decisão da infraestrutura)", bytes: b, comando: "powercfg /h off (terminal elevado)" }] : [];
  } catch {
    return [];
  }
}
