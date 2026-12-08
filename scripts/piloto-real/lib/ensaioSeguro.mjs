import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export const BANCO_PILOTO = "mvp_certidoes_piloto_real_202609";

export function argumento(nome, args = process.argv.slice(2)) {
  const i = args.indexOf(`--${nome}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : null;
}

/** Sem opt-in, nenhum arquivo de runtime e nenhuma conexao sao abertos. */
export function exigirOptIn(nome, args = process.argv.slice(2)) {
  if (!args.includes("--executar")) {
    console.log(`[plano] ${nome}: ensaio com efeitos colaterais; nao executado. Exige --executar --confirmo ${BANCO_PILOTO} --backup-json <manifesto>. Obtenha nova decisao explicita antes de usar no piloto vivo.`);
    return false;
  }
  if (argumento("confirmo", args) !== BANCO_PILOTO) throw new Error("BLOQUEADO: confirme o banco exato do piloto.");
  const arquivo = argumento("backup-json", args);
  if (!arquivo) throw new Error("BLOQUEADO: falta manifesto de backup verificavel.");
  const reg = JSON.parse(fs.readFileSync(arquivo, "utf8").replace(/^\uFEFF/, ""));
  if (reg.banco !== BANCO_PILOTO || reg.verifyOnly !== "OK") throw new Error("BLOQUEADO: backup de outro alvo ou sem VERIFYONLY.");
  for (const [campo, hash] of [["bak", "bakSha256"], ["sqlite", "sqliteSha256"]]) {
    const rel = path.relative(path.dirname(path.resolve(arquivo)), path.resolve(reg[campo] ?? ""));
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || fs.lstatSync(reg[campo]).isSymbolicLink()) throw new Error("BLOQUEADO: arquivo fora do diretorio do backup.");
    const atual = createHash("sha256").update(fs.readFileSync(reg[campo])).digest("hex");
    if (atual !== reg[hash]) throw new Error("BLOQUEADO: backup ausente ou alterado.");
  }
  return true;
}
