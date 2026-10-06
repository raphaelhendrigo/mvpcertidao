import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BANCO_PILOTO, exigirOptIn } from "./lib/ensaioSeguro.mjs";

describe("ensaios do piloto: padrao sem efeitos", () => {
  for (const nome of ["verificar-fluxo-piloto-real", "verificar-reinicio-piloto-real", "verificar-falha-banco", "verificar-falha-fechada"]) {
    it(`${nome} nao abre runtime nem banco sem opt-in`, () => {
      const saida = execFileSync(process.execPath, [`scripts/piloto-real/${nome}.mjs`], {
        encoding: "utf8", timeout: 10000, windowsHide: true,
        env: { ...process.env, PILOTO_RAIZ: path.join(os.tmpdir(), "runtime-inexistente-prova") }
      });
      expect(saida).toContain("[plano]");
    });
  }
  it("recusa confirmacao parcial e falta de backup", () => {
    expect(() => exigirOptIn("teste", ["--executar", "--confirmo", "etcm"])).toThrow("banco exato");
    expect(() => exigirOptIn("teste", ["--executar", "--confirmo", BANCO_PILOTO])).toThrow("backup verificavel");
  });
  it("confere o par SQL/SQLite e recusa corrupcao antes de autorizar", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "piloto-guardas-"));
    try {
      const reg = { banco: BANCO_PILOTO, verifyOnly: "OK" };
      for (const [campo, ext] of [["bak", "bak"], ["sqlite", "sqlite"]]) {
        reg[campo] = path.join(tmp, `sintetico.${ext}`);
        fs.writeFileSync(reg[campo], "CONTEUDO SINTETICO");
        reg[`${campo}Sha256`] = createHash("sha256").update("CONTEUDO SINTETICO").digest("hex");
      }
      const arq = path.join(tmp, "backup.json");
      fs.writeFileSync(arq, JSON.stringify(reg));
      const args = ["--executar", "--confirmo", BANCO_PILOTO, "--backup-json", arq];
      expect(exigirOptIn("teste", args)).toBe(true);
      fs.appendFileSync(reg.sqlite, "CORROMPIDO");
      expect(() => exigirOptIn("teste", args)).toThrow("alterado");
    } finally {
      if (path.dirname(tmp) !== os.tmpdir() || !path.basename(tmp).startsWith("piloto-guardas-")) throw new Error("Limpeza fora do temporario");
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe.skipIf(process.platform !== "win32")("PowerShell: recusas antes de abrir banco", () => {
  const executar = (args) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", ...args], { encoding: "utf8", timeout: 15000, windowsHide: true, stdio: "pipe" });
  for (const nome of ["resetar-piloto", "backup-restaurar-piloto"]) {
    it(`${nome} sem parametros apenas descreve o plano`, () => {
      expect(executar(["-File", `scripts/piloto-real/${nome}.ps1`])).toContain("[plano]");
    });
  }
  it("recusa reset e restauracao sem confirmacao exata", () => {
    expect(() => executar(["-File", "scripts/piloto-real/resetar-piloto.ps1", "-Executar", "-Confirmo", "errado"])).toThrow();
    expect(() => executar(["-File", "scripts/piloto-real/backup-restaurar-piloto.ps1", "-Acao", "restaurar", "-Confirmo", "errado"])).toThrow();
  });
  it("recusa retencao zero e alvo externo", () => {
    expect(() => executar(["-File", "scripts/piloto-real/backup-restaurar-piloto.ps1", "-Acao", "limpar", "-Reter", "0"])).toThrow();
    expect(() => executar(["-File", "scripts/piloto-real/backup-restaurar-piloto.ps1", "-Acao", "backup", "-Banco", "etcm"])).toThrow();
  });
  it("recusa escape do diretorio de backup", () => {
    expect(() => executar(["-Command", ". ./scripts/piloto-real/lib/seguranca.ps1; ExigirCaminhoInterno 'C:\\fora\\arquivo' 'C:\\backup-piloto'"])).toThrow();
  });
});
