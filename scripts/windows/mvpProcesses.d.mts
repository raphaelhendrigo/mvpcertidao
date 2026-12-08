/**
 * TIPOS de `mvpProcesses.mjs`.
 *
 * POR QUE UM `.d.mts` E NAO UMA CONVERSAO PARA `.ts`.
 *
 * `mvpProcesses.mjs` e carregado por `mvp-status.mjs`, `mvp-start-homolog.mjs`
 * e `mvp-stop-homolog.mjs` — scripts `.mjs` que o operador roda por `node`
 * DIRETO, sem `tsx`, inclusive quando o repositorio nao esta compilado. Um
 * desses scripts e o que PARA o backend: ele precisa funcionar exatamente
 * quando o resto do projeto esta quebrado. Converter o modulo para TypeScript
 * colocaria um transpilador no caminho do unico procedimento de parada.
 *
 * Entao o modulo continua `.mjs`, e o contrato dele passa a ser DECLARADO
 * aqui. Isto nao e uma supressao: o `tsc` verifica as chamadas contra estas
 * assinaturas, e `scripts/windows/mvpProcesses.test.ts` exercita as funcoes
 * puras contra elas. Um `@ts-ignore` no import teria silenciado os 11 erros
 * sem verificar nada.
 *
 * Os tipos abaixo foram extraidos do CODIGO, nao imaginados: `TipoProcesso`
 * sao os valores de `TIPOS`, e `Problema.codigo` sao os quatro codigos que
 * `detectarProblemas` de fato empurra.
 */

/** Tipos de processo que este projeto inicia. */
export declare const TIPOS: {
  readonly BACKEND_DIST: "backend-dist";
  readonly BACKEND_DEV: "backend-dev";
  readonly VITE: "vite";
  readonly CONCURRENTLY: "concurrently";
  readonly FERRAMENTA: "ferramenta";
  readonly OUTRO: "outro";
};

export type TipoProcesso = (typeof TIPOS)[keyof typeof TIPOS];

/** Um processo Node DO PROJETO, como `inventariarProcessos` o devolve. */
export type ProcessoDoProjeto = {
  pid: number;
  ppid: number;
  tipo: TipoProcesso;
  /** ISO-8601 sem timezone, como o PowerShell formata (`ToString('s')`). */
  inicio: string;
  /** Linha de comando RESUMIDA e relativa ao repositorio (`<repo>/...`). */
  resumo: string;
};

/** Problema operacional detectado sobre o inventario. */
export type Problema = {
  codigo: "MULTIPLOS_BACKENDS" | "PORTA_OCUPADA_POR_EXTERNO" | "LOCK_ORFAO" | "PID_FILE_ORFAO";
  gravidade: "erro" | "aviso";
  mensagem: string;
};

/** Lock de escrita do SQLite (AF-13b). `pid: -1` = arquivo ilegivel. */
export type LockSqlite = {
  caminho: string;
  pid: number;
  host: string;
  label: string;
  acquiredAt: string;
  pidVivo: boolean;
};

/** Conteudo de `data/homolog.pid.json`, escrito por `mvp-start-homolog.mjs`. */
export type PidFileHomolog = {
  pid: number;
  porta: number;
  commit: string;
  provider: string;
  iniciadoEm: string;
  ambiente: string;
};

/**
 * Contexto que `detectarProblemas` usa para cruzar inventario, porta e locks.
 *
 * Os campos sao declarados pelo que a funcao LE, nao pelo que o chamador tem
 * em maos. `lock` e um `Pick` porque `detectarProblemas` so olha `pid` e
 * `pidVivo`; exigir o `LockSqlite` inteiro obrigaria os testes a inventar
 * `caminho`/`host`/`acquiredAt` que nao influenciam nada — e um tipo que
 * pede dado irrelevante empurra o teste para o cast.
 *
 * `pidFile` e `string`, e nao `PidFileHomolog`: `mvp-status.mjs` passa
 * `String(pidFile.pid)`, porque a mensagem so precisa do PID. Declarar o
 * objeto aqui descreveria um contrato que nenhum chamador usa — e a mensagem
 * sairia como `[object Object]` se alguem acreditasse na declaracao.
 */
export type ContextoProblemas = {
  /** PID que escuta a porta, ou `null`. */
  portaOcupadaPor: number | null;
  porta?: number;
  lock?: Pick<LockSqlite, "pid" | "pidVivo"> | null;
  /** PID do `homolog.pid.json` COMO TEXTO, ou `null`. */
  pidFile?: string | null;
};

/** Classifica um processo pela linha de comando. PURA. */
export declare function classificarProcesso(commandLine: string | null | undefined): TipoProcesso;

/** `true` se a linha de comando aponta para dentro da raiz do repositorio. PURA. */
export declare function pertenceAoProjeto(
  commandLine: string | null | undefined,
  raizProjeto: string | null | undefined
): boolean;

/** `true` para os dois tipos de backend (dist e dev). PURA. */
export declare function ehBackend(tipo: TipoProcesso | string): boolean;

/** Aponta problemas operacionais a partir do inventario. PURA. */
export declare function detectarProblemas(
  processos: readonly Pick<ProcessoDoProjeto, "pid" | "tipo">[],
  contexto: ContextoProblemas
): Problema[];

/** Raiz do repositorio, por `git rev-parse --show-toplevel`. */
export declare function raizDoProjeto(): string;

/** Enumera os processos Node DO PROJETO. Devolve `[]` se o PowerShell falhar. */
export declare function inventariarProcessos(raiz: string): ProcessoDoProjeto[];

/** Resume a linha de comando: relativa ao repositorio, sem argumentos extras. PURA. */
export declare function resumirComando(
  commandLine: string | null | undefined,
  raiz: string | null | undefined
): string;

/** PID que escuta a porta, ou `null`. */
export declare function pidNaPorta(porta: number): number | null;

/** Le o lock de escrita do SQLite, ou `null` se nao existir. */
export declare function lerLock(raiz: string, sqliteRelativo?: string): LockSqlite | null;

/** Caminho de `data/homolog.pid.json` (fora do Git). */
export declare function caminhoPidFile(raiz: string): string;

/** Le `data/homolog.pid.json`, ou `null` se ausente/ilegivel. */
export declare function lerPidFile(raiz: string): PidFileHomolog | null;
