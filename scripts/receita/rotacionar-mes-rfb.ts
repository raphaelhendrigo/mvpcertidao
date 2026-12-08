/**
 * ROTAÇÃO MENSAL da base RFB em um comando, com o piloto LIGADO até a troca.
 *
 *   npx tsx scripts/receita/rotacionar-mes-rfb.ts --mes 2026-10 --plano
 *   npx tsx scripts/receita/rotacionar-mes-rfb.ts --mes 2026-10 --descartar-zips --confirmo rotacionar-2026-10
 *
 * Passos (lib/rotacao.ts → planejarRotacao): importar (preflight) → verificar
 * com a identidade do runtime → conferir que não há operação de outra sessão →
 * configurar.mjs --rfb-banco → instalar.mjs (regera o manifesto) → parar →
 * iniciar → status e smoke. O descarte do banco do mês anterior é só OFERECIDO
 * (comando com --confirmo); nunca roda aqui. Terminal ELEVADO: o importador
 * exige; parar/iniciar já rebaixam o que precisa ser rebaixado.
 *
 * Projeto sem tarefa agendada nem serviço Windows: quem dispara é o operador.
 */
import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { argumento, temFlag } from "../piloto-real/lib/sqlLocal";
import { bancoRfbEmUso } from "./lib/liberaveis";
import { operacoesConcorrentes, planejarRotacao } from "./lib/rotacao";

function processosAtivos(): { linhas: string[]; pids: number[] } {
  const saida = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine } | ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }"], { encoding: "utf8", windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  const linhas: string[] = [];
  const pids: number[] = [];
  for (const l of saida.split(/\r?\n/)) {
    const i = l.indexOf("\t");
    if (i > 0) {
      pids.push(Number(l.slice(0, i)));
      linhas.push(l.slice(i + 1));
    }
  }
  return { linhas, pids };
}

async function main() {
  const mes = argumento("mes") ?? "";
  if (!/^\d{4}-\d{2}$/.test(mes)) throw new Error("Informe --mes AAAA-MM.");
  const passos = planejarRotacao({ mes, bancoAtual: bancoRfbEmUso(), descartarZips: temFlag("descartar-zips"), sha: argumento("sha") ?? undefined });
  if (temFlag("plano") || argumento("confirmo") !== `rotacionar-${mes}`) {
    console.log(JSON.stringify({ mes, plano: passos.map((p) => ({ id: p.id, descricao: p.descricao, comando: p.comando, automatico: p.automatico })), paraExecutar: `--confirmo rotacionar-${mes}` }, null, 2));
    return;
  }
  const raiz = path.resolve(__dirname, "..", "..");
  const registro: Array<Record<string, unknown>> = [];
  for (const p of passos) {
    if (!p.automatico) {
      console.log(`[rotacao] OFERECIDO (nao executado): ${p.descricao}\n  ${p.comando}`);
      registro.push({ id: p.id, executado: false, comando: p.comando });
      continue;
    }
    if (p.id === "concorrencia") {
      const { linhas, pids } = processosAtivos();
      const outros = operacoesConcorrentes(linhas, process.pid, pids).filter((x) => !/importar-dados-abertos-cnpj/.test(x));
      if (outros.length) throw new Error(`ROTACAO_PARADA_ANTES_DA_TROCA: operacao de outra sessao em andamento (${[...new Set(outros)].join(", ")}). Nada foi reiniciado; repita quando terminar.`);
      registro.push({ id: p.id, executado: true, concorrentes: 0 });
      continue;
    }
    console.log(`[rotacao] ${p.descricao}\n  ${p.comando}`);
    const t0 = Date.now();
    execSync(p.comando, { cwd: raiz, stdio: "inherit", shell: "powershell.exe" });
    registro.push({ id: p.id, executado: true, segundos: Math.round((Date.now() - t0) / 1000) });
  }
  const dir = path.resolve(raiz, "..", "piloto-real", "evidencias", "rfb");
  fs.mkdirSync(dir, { recursive: true });
  const arq = path.join(dir, `rotacao-${mes}-${new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "")}.json`);
  fs.writeFileSync(arq, JSON.stringify({ mes, passos: registro, concluidaEm: new Date().toISOString() }, null, 2), { flag: "wx" });
  console.log(`[rotacao] concluida; registro em ${arq}`);
}

main().catch((e) => {
  console.error(String(e?.message ?? e).slice(0, 2000));
  process.exitCode = 1;
});
