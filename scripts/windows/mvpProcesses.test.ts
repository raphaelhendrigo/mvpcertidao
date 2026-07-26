/**
 * Testes das funcoes PURAS de identificacao de processo (Fase 2).
 *
 * Estas funcoes decidem o que sera ENCERRADO. Um falso positivo aqui significa
 * matar um processo de outro projeto do usuario; um falso negativo significa
 * deixar dois backends escrevendo no mesmo SQLite. Por isso sao testadas
 * isoladamente do I/O.
 */

import { describe, expect, it } from "vitest";
import {
  TIPOS,
  classificarProcesso,
  detectarProblemas,
  ehBackend,
  pertenceAoProjeto,
  resumirComando
} from "./mvpProcesses.mjs";

const RAIZ = "C:\\Users\\20386\\certidao\\mvp-certidoes-etcm";

describe("classificarProcesso", () => {
  it("reconhece o backend de HOMOLOGACAO (dist)", () => {
    expect(classificarProcesso('"C:\\Program Files\\nodejs\\node.exe" dist/server/index.js')).toBe(
      TIPOS.BACKEND_DIST
    );
    expect(classificarProcesso("node dist\\server\\index.js")).toBe(TIPOS.BACKEND_DIST);
  });

  it("reconhece o backend de DESENVOLVIMENTO (tsx sobre src)", () => {
    expect(classificarProcesso(`node ${RAIZ}\\node_modules\\tsx\\dist\\loader.mjs src/server/index.ts`)).toBe(
      TIPOS.BACKEND_DEV
    );
  });

  it("distingue os dois backends (e o que permite detectar escrita concorrente)", () => {
    // O backend de dev e o FILHO do tsx (loader), nao o supervisor `cli.mjs watch`.
    const dist = classificarProcesso("node dist/server/index.js");
    const dev = classificarProcesso("node --require node_modules/tsx/dist/loader.mjs src/server/index.ts");
    expect(dist).not.toBe(dev);
    expect(ehBackend(dist) && ehBackend(dev)).toBe(true);
  });

  it("reconhece vite e concurrently, que NAO sao backend", () => {
    expect(classificarProcesso("node node_modules/vite/bin/vite.js --config x")).toBe(TIPOS.VITE);
    expect(classificarProcesso("node node_modules/concurrently/dist/bin/concurrently.js a b")).toBe(
      TIPOS.CONCURRENTLY
    );
    expect(ehBackend(TIPOS.VITE)).toBe(false);
    expect(ehBackend(TIPOS.CONCURRENTLY)).toBe(false);
  });

  it("classifica ferramentas de build/teste separadamente", () => {
    expect(classificarProcesso("node node_modules/vitest/vitest.mjs run")).toBe(TIPOS.FERRAMENTA);
    expect(classificarProcesso("node node_modules/esbuild/bin/esbuild")).toBe(TIPOS.FERRAMENTA);
  });

  describe("regressao: os 3 processos do `npm run dev` contam como UM backend", () => {
    // Falso positivo real observado: os tres carregam "src/server/index.ts" na
    // propria linha de comando, e o status acusava MULTIPLOS_BACKENDS sem que
    // houvesse escrita concorrente alguma.
    const concurrently = `"node" "${RAIZ}/node_modules/.bin/../concurrently/dist/bin/concurrently.js" "tsx watch src/server/index.ts" "vite --config src/client/vite.config.ts"`;
    const watcher = `"node" "${RAIZ}/node_modules/.bin/../tsx/dist/cli.mjs" watch src/server/index.ts`;
    const filho = `node --require ${RAIZ}/node_modules/tsx/dist/loader.mjs src/server/index.ts`;

    it("concurrently NAO e backend", () => {
      expect(classificarProcesso(concurrently)).toBe(TIPOS.CONCURRENTLY);
      expect(ehBackend(classificarProcesso(concurrently))).toBe(false);
    });

    it("o supervisor `tsx watch` NAO e backend (observa e reinicia)", () => {
      expect(classificarProcesso(watcher)).toBe(TIPOS.FERRAMENTA);
      expect(ehBackend(classificarProcesso(watcher))).toBe(false);
    });

    it("o FILHO do tsx e o backend (abre o SQLite e a porta)", () => {
      expect(classificarProcesso(filho)).toBe(TIPOS.BACKEND_DEV);
      expect(ehBackend(classificarProcesso(filho))).toBe(true);
    });

    it("as FERRAMENTAS do projeto sob tsx NAO sao backend (regressao real)", () => {
      // O guard "existe backend no ar" chegou a acusar o PROPRIO script de
      // rotacao: ele roda sob tsx e carrega tsx/dist/loader.mjs na linha de
      // comando, como o backend de dev. Tudo sob `scripts/` e ferramenta.
      // Formas REAIS observadas: caminho absoluto com barra invertida e caminho
      // RELATIVO depois de um espaco (o separador anterior nao e uma barra).
      const ferramentas = [
        `"node" "${RAIZ}\\node_modules\\.bin\\..\\tsx\\dist\\cli.mjs" scripts/rotate-session-secret.ts --dry`,
        `"C:\\Program Files\\nodejs\\node.exe" --require ${RAIZ}\\node_modules\\tsx\\dist\\preflight.cjs --import file:///${RAIZ}/node_modules/tsx/dist/loader.mjs scripts/rotate-session-secret.ts --dry`,
        `node --require ${RAIZ}/node_modules/tsx/dist/loader.mjs ${RAIZ}/scripts/appdb-migrate.ts --status`,
        `node --require ${RAIZ}/node_modules/tsx/dist/loader.mjs scripts/preflight-sql.ts`,
        `node --require ${RAIZ}/node_modules/tsx/dist/loader.mjs scripts/dev/verificar-permissoes-runtime.ts`
      ];
      for (const cmd of ferramentas) {
        expect(classificarProcesso(cmd), cmd).toBe(TIPOS.FERRAMENTA);
        expect(ehBackend(classificarProcesso(cmd))).toBe(false);
      }
    });

    it("o conjunto do `npm run dev` produz exatamente UM backend", () => {
      const tipos = [concurrently, watcher, filho, `node ${RAIZ}/node_modules/vite/bin/vite.js`].map(
        classificarProcesso
      );
      expect(tipos.filter(ehBackend)).toHaveLength(1);
    });
  });

  it("nao explode com entrada vazia ou nula", () => {
    expect(classificarProcesso("")).toBe(TIPOS.OUTRO);
    expect(classificarProcesso(null)).toBe(TIPOS.OUTRO);
    expect(classificarProcesso(undefined)).toBe(TIPOS.OUTRO);
  });
});

describe("pertenceAoProjeto (o que protege processos de terceiros)", () => {
  it("aceita caminho absoluto do repositorio", () => {
    expect(pertenceAoProjeto(`node ${RAIZ}\\dist\\server\\index.js`, RAIZ)).toBe(true);
  });

  it("aceita barra normal (o npm reescreve separadores)", () => {
    expect(pertenceAoProjeto("node C:/Users/20386/certidao/mvp-certidoes-etcm/dist/server/index.js", RAIZ)).toBe(
      true
    );
  });

  it("RECUSA processo de OUTRO projeto, mesmo com nome parecido", () => {
    expect(pertenceAoProjeto("node C:/outro/mvp-certidoes-etcm-copia/dist/server/index.js", RAIZ)).toBe(false);
    expect(pertenceAoProjeto("node C:/projetos/outro-app/dist/server/index.js", RAIZ)).toBe(false);
  });

  it("RECUSA processo Node do sistema/editor", () => {
    expect(pertenceAoProjeto('"C:\\Program Files\\nodejs\\node.exe" --version', RAIZ)).toBe(false);
    expect(pertenceAoProjeto("node C:/Users/20386/.vscode/extensions/algum/server.js", RAIZ)).toBe(false);
  });

  it("RECUSA quando a raiz e vazia (nunca casar por acidente)", () => {
    expect(pertenceAoProjeto("node qualquer.js", "")).toBe(false);
  });
});

describe("detectarProblemas", () => {
  const contextoBase = { porta: 8081, portaOcupadaPor: null, lock: null, pidFile: null };

  it("nao acusa nada num ambiente saudavel com um backend", () => {
    const processos = [{ pid: 100, tipo: TIPOS.BACKEND_DIST }];
    expect(detectarProblemas(processos, { ...contextoBase, portaOcupadaPor: 100 })).toEqual([]);
  });

  it("ACUSA dois backends (a causa da escrita concorrente)", () => {
    const processos = [
      { pid: 100, tipo: TIPOS.BACKEND_DIST },
      { pid: 200, tipo: TIPOS.BACKEND_DEV }
    ];
    const p = detectarProblemas(processos, contextoBase);
    expect(p.map((x) => x.codigo)).toContain("MULTIPLOS_BACKENDS");
    expect(p.find((x) => x.codigo === "MULTIPLOS_BACKENDS")?.gravidade).toBe("erro");
  });

  it("nao conta vite como backend", () => {
    const processos = [
      { pid: 100, tipo: TIPOS.BACKEND_DIST },
      { pid: 200, tipo: TIPOS.VITE },
      { pid: 300, tipo: TIPOS.CONCURRENTLY }
    ];
    expect(detectarProblemas(processos, contextoBase).map((x) => x.codigo)).not.toContain("MULTIPLOS_BACKENDS");
  });

  it("ACUSA porta ocupada por processo EXTERNO ao projeto", () => {
    const p = detectarProblemas([{ pid: 100, tipo: TIPOS.BACKEND_DIST }], {
      ...contextoBase,
      portaOcupadaPor: 999
    });
    expect(p.map((x) => x.codigo)).toContain("PORTA_OCUPADA_POR_EXTERNO");
  });

  it("NAO acusa quando a porta e do proprio backend", () => {
    const p = detectarProblemas([{ pid: 100, tipo: TIPOS.BACKEND_DIST }], {
      ...contextoBase,
      portaOcupadaPor: 100
    });
    expect(p.map((x) => x.codigo)).not.toContain("PORTA_OCUPADA_POR_EXTERNO");
  });

  it("ACUSA lock orfao (dono morto)", () => {
    const p = detectarProblemas([], { ...contextoBase, lock: { pid: 777, pidVivo: false } });
    expect(p.map((x) => x.codigo)).toContain("LOCK_ORFAO");
    expect(p.find((x) => x.codigo === "LOCK_ORFAO")?.gravidade).toBe("aviso");
  });

  it("NAO acusa lock cujo dono e um processo vivo do projeto", () => {
    const p = detectarProblemas([{ pid: 777, tipo: TIPOS.BACKEND_DEV }], {
      ...contextoBase,
      lock: { pid: 777, pidVivo: true }
    });
    expect(p.map((x) => x.codigo)).not.toContain("LOCK_ORFAO");
  });

  it("ACUSA PID file orfao quando nao ha backend", () => {
    const p = detectarProblemas([], { ...contextoBase, pidFile: "123" });
    expect(p.map((x) => x.codigo)).toContain("PID_FILE_ORFAO");
  });
});

describe("resumirComando", () => {
  it("substitui a raiz por <repo> e devolve so o alvo", () => {
    expect(resumirComando(`node ${RAIZ}\\dist\\server\\index.js`, RAIZ)).toBe("<repo>/dist/server/index.js");
  });

  it("nao devolve linha gigante com argumentos", () => {
    const longo = `node ${RAIZ}/x.js ${"--flag ".repeat(60)}`;
    expect(resumirComando(longo, RAIZ).length).toBeLessThanOrEqual(80);
  });
});
