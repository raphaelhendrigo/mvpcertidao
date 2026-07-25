/**
 * LOCK DE ESCRITA ENTRE PROCESSOS PARA O sql.js (AF-13b / ADR-020, opcao 2).
 *
 * PROBLEMA (P0-2): `sql.js` mantem o banco em memoria e, a cada escrita, exporta
 * o ARQUIVO INTEIRO (`db.export()` -> `fs.writeFileSync`). Dois processos que
 * escrevem no mesmo `data/app.sqlite` (ex.: servidor Fastify + CLI de saneamento)
 * SOBRESCREVEM-SE SILENCIOSAMENTE: o ultimo a persistir vence, sem erro. O
 * singleton `getLocalDb` so protege dentro de um mesmo processo.
 *
 * SOLUCAO: um lock de arquivo exclusivo, adquirido na PRIMEIRA ESCRITA e mantido
 * ate o fim do processo. O segundo escritor FALHA DE FORMA VISIVEL em vez de
 * corromper dados. Leitura NAO exige lock (nao ha perda silenciosa em leitura).
 *
 * Propriedades:
 *   - exclusao mutua por `fs.openSync(..., "wx")` (criacao atomica no SO);
 *   - reentrante no mesmo processo (contador de referencias);
 *   - deteccao de lock ORFAO (processo morto na MESMA maquina) e reaproveitamento;
 *   - liberacao automatica em `exit`;
 *   - conteudo do lock sem dado sensivel (pid, host, timestamp, rotulo).
 *
 * Interino ate o corte para SQL Server (que resolve concorrencia no SGBD).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AppError } from "../../utils/errors";

/** Sufixo do arquivo de lock que acompanha o .sqlite. */
export const WRITE_LOCK_SUFFIX = ".writelock";

/** Idade a partir da qual um lock de OUTRA maquina e considerado suspeito. */
export const DEFAULT_STALE_MS = 6 * 60 * 60 * 1000; // 6h

export type WriteLockInfo = {
  pid: number;
  host: string;
  acquiredAt: string;
  label: string;
};

export type WriteLockHandle = {
  readonly lockPath: string;
  readonly info: WriteLockInfo;
  release(): void;
};

type Entry = { handle: WriteLockHandle; refs: number };

/** Registro em memoria: garante reentrancia dentro do MESMO processo. */
const heldLocks = new Map<string, Entry>();
let exitHookInstalled = false;

export function writeLockPathFor(sqlitePath: string): string {
  return `${path.resolve(sqlitePath)}${WRITE_LOCK_SUFFIX}`;
}

function readLockInfo(lockPath: string): WriteLockInfo | null {
  try {
    const raw = fs.readFileSync(lockPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<WriteLockInfo>;
    if (typeof parsed.pid !== "number" || typeof parsed.host !== "string") return null;
    return {
      pid: parsed.pid,
      host: parsed.host,
      acquiredAt: typeof parsed.acquiredAt === "string" ? parsed.acquiredAt : "",
      label: typeof parsed.label === "string" ? parsed.label : ""
    };
  } catch {
    // Lock ilegivel/truncado (ex.: processo morto no meio da escrita) => orfao.
    return null;
  }
}

/** true se o processo `pid` ainda existe NESTA maquina. */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // ESRCH = nao existe; EPERM = existe, mas sem permissao de sinalizar.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Decide se um lock existente pode ser reaproveitado (orfao).
 * PURA — separada do I/O para ser testavel diretamente.
 */
export function isStaleLock(
  info: WriteLockInfo | null,
  now: number,
  currentHost: string,
  isAlive: (pid: number) => boolean,
  staleMs = DEFAULT_STALE_MS
): boolean {
  if (!info) return true; // ilegivel => orfao
  if (info.host === currentHost) {
    // Mesma maquina: podemos verificar o processo com certeza.
    return !isAlive(info.pid);
  }
  // Outra maquina (ex.: arquivo em rede): NAO da para checar o processo.
  // So consideramos orfao depois de muito tempo, para nao roubar um lock vivo.
  const age = now - Date.parse(info.acquiredAt || "");
  return Number.isFinite(age) && age > staleMs;
}

function installExitHook(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.once("exit", () => {
    for (const [lockPath, entry] of heldLocks) {
      try {
        fs.rmSync(lockPath, { force: true });
      } catch {
        /* melhor esforco no encerramento */
      }
      entry.refs = 0;
    }
    heldLocks.clear();
  });
}

export type AcquireOptions = {
  /** Rotulo do escritor (ex.: "servidor", "cli:saneamento-run"). Sem dado sensivel. */
  label?: string;
  /** Idade limite para considerar orfao um lock de outra maquina. */
  staleMs?: number;
};

/**
 * Adquire o lock EXCLUSIVO de escrita do arquivo SQLite.
 * Reentrante no mesmo processo. Lanca `AppError` se outro processo VIVO detem o lock.
 */
export function acquireSqliteWriteLock(sqlitePath: string, options: AcquireOptions = {}): WriteLockHandle {
  const lockPath = writeLockPathFor(sqlitePath);

  const existing = heldLocks.get(lockPath);
  if (existing) {
    existing.refs += 1;
    return existing.handle;
  }

  const info: WriteLockInfo = {
    pid: process.pid,
    host: os.hostname(),
    acquiredAt: new Date().toISOString(),
    label: options.label ?? "desconhecido"
  };

  const tentar = (): boolean => {
    try {
      fs.mkdirSync(path.dirname(lockPath), { recursive: true });
      const fd = fs.openSync(lockPath, "wx");
      try {
        fs.writeFileSync(fd, JSON.stringify(info));
      } finally {
        fs.closeSync(fd);
      }
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      return false;
    }
  };

  if (!tentar()) {
    const dono = readLockInfo(lockPath);
    // Um lock nosso (mesmo pid+host) que escapou do registro em memoria e nosso.
    const nosso = dono !== null && dono.pid === process.pid && dono.host === info.host;
    if (!nosso && !isStaleLock(dono, Date.now(), info.host, processAlive, options.staleMs)) {
      throw new AppError(
        `Banco local ja esta em uso para ESCRITA por outro processo (pid ${dono?.pid ?? "?"} em ` +
          `${dono?.host ?? "?"}, desde ${dono?.acquiredAt || "?"}, rotulo "${dono?.label || "?"}"). ` +
          "Encerre o outro escritor (servidor ou CLI de saneamento) e tente de novo. " +
          `Se tiver certeza de que o processo morreu, remova ${lockPath}.`,
        409,
        "APP_SQLITE_WRITE_LOCK_HELD"
      );
    }
    // Orfao (ou nosso): remover e tentar uma unica vez mais.
    fs.rmSync(lockPath, { force: true });
    if (!tentar()) {
      throw new AppError(
        "Nao foi possivel adquirir o lock de escrita do banco local (corrida com outro processo). Tente novamente.",
        409,
        "APP_SQLITE_WRITE_LOCK_RACE"
      );
    }
  }

  const handle: WriteLockHandle = {
    lockPath,
    info,
    release() {
      const entry = heldLocks.get(lockPath);
      if (!entry) return;
      entry.refs -= 1;
      if (entry.refs > 0) return;
      heldLocks.delete(lockPath);
      try {
        // So remove se ainda for NOSSO (evita apagar lock de outro processo).
        const atual = readLockInfo(lockPath);
        if (!atual || (atual.pid === process.pid && atual.host === info.host)) {
          fs.rmSync(lockPath, { force: true });
        }
      } catch {
        /* melhor esforco */
      }
    }
  };

  heldLocks.set(lockPath, { handle, refs: 1 });
  installExitHook();
  return handle;
}

/** Somente para testes: esquece os locks registrados neste processo (sem apagar arquivos). */
export function __resetWriteLockRegistryForTests(): void {
  heldLocks.clear();
}
