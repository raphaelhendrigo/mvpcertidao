/**
 * IDENTIFICACAO E CONTROLE DOS PROCESSOS DESTE PROJETO (Fase 2).
 *
 * MOTIVO: foram encontrados cinco processos Node do projeto no ar, incluindo
 * dois backends iniciados em datas diferentes escrevendo no MESMO app.sqlite. O
 * lock impede a corrupcao, mas nao substitui gestao operacional: faltava saber
 * o que esta rodando e ter um jeito seguro de parar SOMENTE o que e do projeto.
 *
 * REGRA DE OURO: nunca `Stop-Process` generico em `node`. A maquina tem outros
 * processos Node (editor, extensoes, outros projetos). Aqui a identificacao e
 * feita pela LINHA DE COMANDO conter a raiz do repositorio.
 *
 * As funcoes de classificacao sao PURAS e testadas em `mvpProcesses.test.ts`.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Tipos de processo que este projeto inicia. */
export const TIPOS = {
  BACKEND_DIST: "backend-dist",
  BACKEND_DEV: "backend-dev",
  VITE: "vite",
  CONCURRENTLY: "concurrently",
  FERRAMENTA: "ferramenta",
  OUTRO: "outro"
};

/**
 * Classifica um processo pela linha de comando. PURA.
 *
 * A ordem importa: `dist/server/index.js` e o backend de HOMOLOGACAO; o
 * `tsx ... src/server/index.ts` e o de desenvolvimento. Ambos abrem o mesmo
 * SQLite, entao distinguir os dois e o que permite detectar "dois backends".
 */
export function classificarProcesso(commandLine) {
  const cmd = String(commandLine ?? "");

  // A ORDEM E ESSENCIAL. Supervisores carregam o caminho do servidor nos
  // PROPRIOS ARGUMENTOS: o `concurrently` recebe a string
  // "tsx watch src/server/index.ts" e o `tsx ... cli.mjs watch` recebe o mesmo
  // arquivo. Se `src/server/index.ts` fosse testado primeiro, os tres processos
  // do `npm run dev` (concurrently, watcher e filho) seriam contados como TRES
  // backends — falso positivo que acusaria escrita concorrente inexistente.
  if (/concurrently/.test(cmd)) return TIPOS.CONCURRENTLY;
  if (/[\\/]vite[\\/]|vite\.js|vite\.config/.test(cmd)) return TIPOS.VITE;
  // Supervisor do tsx (`cli.mjs ... watch`): observa e reinicia, nao serve HTTP.
  if (/tsx[\\/]dist[\\/]cli\.mjs/.test(cmd) && /\bwatch\b/.test(cmd)) return TIPOS.FERRAMENTA;

  // FERRAMENTAS do proprio projeto (tudo sob `scripts/`): migrations, preflight,
  // diagnostics, rotacao de segredo, comparacoes. Todas rodam sob `tsx` e por
  // isso carregam `tsx/dist/loader.mjs` na linha de comando — sem esta regra,
  // qualquer uma delas seria confundida com o backend de desenvolvimento e o
  // guard "existe backend no ar" acusaria a SI MESMO.
  // O caminho aparece tanto absoluto (`<repo>\scripts\x.ts`) quanto RELATIVO
  // depois de um espaco (`... cli.mjs scripts/x.ts`), entao o separador anterior
  // pode ser barra, espaco, aspas ou o inicio da string.
  if (/(^|[\s"'\\/])scripts[\\/]/.test(cmd)) return TIPOS.FERRAMENTA;

  // Backends de verdade: quem carrega o servidor no proprio processo.
  if (/dist[\\/]server[\\/]index\.js/.test(cmd)) return TIPOS.BACKEND_DIST;
  if (/src[\\/]server[\\/]index\.ts/.test(cmd)) return TIPOS.BACKEND_DEV;
  // Filho do tsx watch: executa via loader, e ele que abre o SQLite e a porta.
  if (/tsx[\\/]dist[\\/]loader\.mjs/.test(cmd)) return TIPOS.BACKEND_DEV;

  if (/[\\/](vitest|tsx|tsc|esbuild)[\\/]/.test(cmd)) return TIPOS.FERRAMENTA;
  return TIPOS.OUTRO;
}

/** true se a linha de comando pertence AO PROJETO indicado. PURA. */
export function pertenceAoProjeto(commandLine, raizProjeto) {
  const cmd = String(commandLine ?? "").replace(/\\/g, "/").toLowerCase();
  const raiz = String(raizProjeto ?? "").replace(/\\/g, "/").toLowerCase();
  if (raiz === "") return false;
  // Aceita tanto o caminho absoluto quanto o nome da pasta do repositorio:
  // o `npm run` reescreve argumentos e nem sempre carrega o caminho completo.
  const nomePasta = raiz.split("/").filter(Boolean).pop() ?? "";
  return cmd.includes(raiz) || (nomePasta !== "" && cmd.includes(`/${nomePasta}/`));
}

/** Considera BACKEND o que abre o SQLite e escuta a porta da API. PURA. */
export function ehBackend(tipo) {
  return tipo === TIPOS.BACKEND_DIST || tipo === TIPOS.BACKEND_DEV;
}

/**
 * Aponta problemas operacionais a partir do inventario. PURA.
 * `portaOcupadaPor` = PID que escuta a porta, ou null.
 */
export function detectarProblemas(processos, contexto) {
  const problemas = [];
  const backends = processos.filter((p) => ehBackend(p.tipo));

  if (backends.length > 1) {
    problemas.push({
      codigo: "MULTIPLOS_BACKENDS",
      gravidade: "erro",
      mensagem:
        `${backends.length} backends do projeto no ar (PIDs ${backends.map((b) => b.pid).join(", ")}). ` +
        "Dois backends escrevem no MESMO app.sqlite: o lock impede a corrupcao, mas o segundo vai FALHAR. " +
        "Pare um deles com homolog:stop."
    });
  }

  const pidsDoProjeto = new Set(processos.map((p) => p.pid));
  if (contexto.portaOcupadaPor !== null && !pidsDoProjeto.has(contexto.portaOcupadaPor)) {
    problemas.push({
      codigo: "PORTA_OCUPADA_POR_EXTERNO",
      gravidade: "erro",
      mensagem:
        `A porta ${contexto.porta} esta ocupada pelo PID ${contexto.portaOcupadaPor}, que NAO e deste projeto. ` +
        "Nao encerre esse processo as cegas: confirme o que e antes."
    });
  }

  if (contexto.lock) {
    const donoVivo = pidsDoProjeto.has(contexto.lock.pid) || contexto.lock.pidVivo === true;
    if (!donoVivo) {
      problemas.push({
        codigo: "LOCK_ORFAO",
        gravidade: "aviso",
        mensagem:
          `Lock de escrita do SQLite pertence ao PID ${contexto.lock.pid}, que nao esta mais vivo. ` +
          "E reaproveitado automaticamente na mesma maquina; remover a mao so se tiver certeza."
      });
    }
  }

  if (backends.length === 0 && contexto.pidFile !== null) {
    problemas.push({
      codigo: "PID_FILE_ORFAO",
      gravidade: "aviso",
      mensagem: `Existe PID file (${contexto.pidFile}) mas nenhum backend do projeto esta no ar.`
    });
  }

  return problemas;
}

// ---------------------------------------------------------------------------
// I/O (nao testado por unidade; exercitado pelos scripts)
// ---------------------------------------------------------------------------

export function raizDoProjeto() {
  return execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
}

/** Enumera os processos Node DO PROJETO, com PID, tipo, inicio e pai. */
export function inventariarProcessos(raiz) {
  const ps =
    "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | " +
    "ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; " +
    "[pscustomobject]@{ pid=$_.ProcessId; ppid=$_.ParentProcessId; cmd=$_.CommandLine; " +
    "inicio=if($p){$p.StartTime.ToString('s')}else{''} } } | ConvertTo-Json -Compress -Depth 3";
  let bruto = "";
  try {
    bruto = execFileSync("powershell", ["-NoProfile", "-Command", ps], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024
    });
  } catch {
    return [];
  }
  let lista = [];
  try {
    const json = JSON.parse(bruto.trim() || "[]");
    lista = Array.isArray(json) ? json : [json];
  } catch {
    return [];
  }
  return lista
    .filter((p) => p && pertenceAoProjeto(p.cmd, raiz))
    .map((p) => ({
      pid: Number(p.pid),
      ppid: Number(p.ppid),
      tipo: classificarProcesso(p.cmd),
      inicio: String(p.inicio ?? ""),
      // Resumo SEM argumentos completos: a linha de comando pode conter caminhos
      // e parametros que nao interessam ao operador.
      resumo: resumirComando(p.cmd, raiz)
    }));
}

/** Resume a linha de comando: relativa ao repositorio, sem argumentos extras. */
export function resumirComando(commandLine, raiz) {
  // Normaliza as barras ANTES de trocar a raiz: a linha de comando mistura
  // `\` e `/` e, sem normalizar, a raiz (que vem do git com `/`) nao casava e o
  // resumo saia com o caminho absoluto inteiro.
  const cmd = String(commandLine ?? "").replace(/\\/g, "/");
  const raizNormalizada = String(raiz ?? "").replace(/\\/g, "/");
  const relativo = cmd.replace(new RegExp(escapar(raizNormalizada), "gi"), "<repo>");
  const alvo = /<repo>\/[^\s"']+/.exec(relativo);
  if (alvo) return alvo[0];
  const primeiro = relativo.split(/\s+/).slice(1, 2).join(" ");
  return primeiro.length > 70 ? `${primeiro.slice(0, 70)}...` : primeiro || "(node)";
}

function escapar(texto) {
  return String(texto).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** PID que escuta a porta, ou null. */
export function pidNaPorta(porta) {
  try {
    const saida = execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `(Get-NetTCPConnection -LocalPort ${porta} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`
      ],
      { encoding: "utf8" }
    ).trim();
    return saida === "" ? null : Number(saida);
  } catch {
    return null;
  }
}

/** Le o lock de escrita do SQLite, se existir, sem expor conteudo sensivel. */
export function lerLock(raiz, sqliteRelativo = "data/app.sqlite") {
  const lockPath = path.join(raiz, `${sqliteRelativo}.writelock`);
  if (!fs.existsSync(lockPath)) return null;
  try {
    const info = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    let pidVivo = false;
    try {
      process.kill(info.pid, 0);
      pidVivo = true;
    } catch (erro) {
      pidVivo = erro.code === "EPERM";
    }
    return { caminho: lockPath, pid: Number(info.pid), host: String(info.host ?? ""), label: String(info.label ?? ""), acquiredAt: String(info.acquiredAt ?? ""), pidVivo };
  } catch {
    return { caminho: lockPath, pid: -1, host: "", label: "(ilegivel)", acquiredAt: "", pidVivo: false };
  }
}

export function caminhoPidFile(raiz) {
  // FORA do Git: `data/` e ignorado.
  return path.join(raiz, "data", "homolog.pid.json");
}

export function lerPidFile(raiz) {
  const p = caminhoPidFile(raiz);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
