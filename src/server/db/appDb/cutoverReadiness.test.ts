/**
 * TESTE ARQUITETURAL do corte de provider (Fase 4).
 *
 * Duas garantias:
 *   1. o servidor RECUSA iniciar com `sqlserver` enquanto houver consumidor
 *      sincrono — nao existe corte falso;
 *   2. a lista de pendentes reflete o codigo DE VERDADE. Se alguem converter um
 *      consumidor e esquecer de tirar da lista, o corte fica bloqueado sem
 *      motivo; se alguem adicionar um consumidor sincrono NOVO sem registrar, o
 *      corte poderia ser liberado com pendencia oculta. O teste varre os
 *      arquivos e compara.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONSUMIDORES_COM_SQL_NAO_PORTAVEL,
  CONSUMIDORES_CONVERTIDOS,
  CONSUMIDORES_SINCRONOS_PENDENTES,
  PRECONDICOES_OPERACIONAIS_PENDENTES,
  avaliarProntidaoCorte
} from "./cutoverReadiness";
import { analisarPortabilidadeSql } from "./sqlPortabilidade";
import { evaluateStartupSecurity, type StartupEnv } from "../../config/startupChecks";

const RAIZ = path.resolve(__dirname, "../../..", "server");

/** Varre `src/server` procurando quem usa o sql.js de forma direta. */
function acharConsumidoresSincronos(): string[] {
  const achados: string[] = [];
  const camadaPermitida = path.join("server", "db");

  const andar = (dir: string): void => {
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
      const alvo = path.join(dir, entrada.name);
      if (entrada.isDirectory()) {
        andar(alvo);
        continue;
      }
      if (!entrada.name.endsWith(".ts") || entrada.name.endsWith(".test.ts")) continue;
      // A camada de persistencia PODE usar LocalSqlite: e a implementacao.
      if (alvo.includes(camadaPermitida)) continue;

      const conteudo = fs.readFileSync(alvo, "utf8");
      if (/\bgetLocalDb\b|\bLocalSqlite\b/.test(conteudo)) {
        const relativo = path
          .relative(path.resolve(__dirname, "../../.."), alvo)
          .split(path.sep)
          .join("/");
        achados.push(`src/${relativo}`);
      }
    }
  };

  andar(RAIZ);
  return achados.sort();
}

const baseEnv = (overrides: Partial<StartupEnv> = {}): StartupEnv => ({
  APP_ENV: "development",
  SESSION_SECRET: "segredo-de-teste-suficientemente-longo",
  AUDIT_HASH_SALT: "sal-de-teste-suficientemente-longo",
  ADMIN_INITIAL_PASSWORD: "senha-de-teste-longa-o-bastante",
  SQLSERVER_TRUST_SERVER_CERTIFICATE: false,
  ENABLE_REAL_DB: true,
  SECURITY_TRUST_PROXY: "false",
  ...overrides
});

describe("prontidao do corte", () => {
  it("hoje NAO esta pronto — o codigo terminou, as precondicoes operacionais nao", () => {
    const r = avaliarProntidaoCorte();
    expect(r.pronto).toBe(false);
    // As duas dimensoes de CODIGO esvaziaram nesta rodada.
    expect(r.pendentes).toEqual([]);
    expect(r.naoPortaveis).toEqual([]);
    // O que segura o corte agora e o que nenhuma varredura prova.
    expect(r.operacionais.length).toBeGreaterThan(0);
    expect(r.motivo).toMatch(/VAZIOS/);
  });

  it("so fica pronto quando as TRES dimensoes esvaziam", () => {
    expect(avaliarProntidaoCorte([], [], []).pronto).toBe(true);
    // Qualquer uma delas sozinha segura o corte.
    expect(avaliarProntidaoCorte(["src/server/x.ts"], [], []).pronto).toBe(false);
    expect(avaliarProntidaoCorte([], ["src/server/x.ts"], []).pronto).toBe(false);
    expect(avaliarProntidaoCorte([], [], ["migracao-pendente"]).pronto).toBe(false);
  });

  it("codigo pronto com dado NAO migrado continua bloqueado — a falha que parece sucesso", () => {
    // As duas primeiras versoes do corte falso quebravam visivelmente. Esta
    // nao: a aplicacao sobe, anuncia SQL Server, e os usuarios sumiram.
    const r = avaliarProntidaoCorte([], [], PRECONDICOES_OPERACIONAIS_PENDENTES);
    expect(r.pronto).toBe(false);
    expect(r.motivo).toMatch(/data\/app\.sqlite/);
  });

  it("a mensagem explica que o corte seria FALSO, nao apenas que falta algo", () => {
    expect(avaliarProntidaoCorte().motivo).toMatch(/FALSO|sincrona/i);
  });
});

describe("startup bloqueia o corte falso", () => {
  it("RECUSA iniciar com APP_PERSISTENCE_PROVIDER=sqlserver", () => {
    // Continua recusando mesmo com o codigo inteiro convertido: o que falta
    // agora e a migracao dos dados e a identidade verificada.
    const r = evaluateStartupSecurity(baseEnv({ APP_PERSISTENCE_PROVIDER: "sqlserver" }));
    expect(r.blocking.map((i) => i.code)).toContain("SQLSERVER_CUTOVER_NOT_READY");
  });

  it("bloqueia em desenvolvimento tambem (o risco e perda de dados, nao ambiente)", () => {
    for (const APP_ENV of ["development", "production", "homologacao"]) {
      const r = evaluateStartupSecurity(baseEnv({ APP_ENV, APP_PERSISTENCE_PROVIDER: "sqlserver" }));
      expect(r.blocking.map((i) => i.code)).toContain("SQLSERVER_CUTOVER_NOT_READY");
    }
  });

  it("ACEITA sqljs (o padrao) sem bloquear", () => {
    const r = evaluateStartupSecurity(baseEnv({ APP_PERSISTENCE_PROVIDER: "sqljs" }));
    expect(r.blocking.map((i) => i.code)).not.toContain("SQLSERVER_CUTOVER_NOT_READY");
  });
});

describe("a lista de pendentes reflete o codigo (teste arquitetural)", () => {
  it("nao ha consumidor sincrono NAO registrado", () => {
    const reais = acharConsumidoresSincronos();
    const naoRegistrados = reais.filter((f) => !CONSUMIDORES_SINCRONOS_PENDENTES.includes(f as never));
    expect(naoRegistrados, `consumidores sincronos novos e nao registrados: ${naoRegistrados.join(", ")}`).toEqual(
      []
    );
  });

  it("nao ha item registrado que ja foi convertido (lista sem sobra)", () => {
    const reais = acharConsumidoresSincronos();
    const sobrando = CONSUMIDORES_SINCRONOS_PENDENTES.filter((f) => !reais.includes(f));
    expect(sobrando, `itens ja convertidos que ainda constam na lista: ${sobrando.join(", ")}`).toEqual([]);
  });

  it("a camada de persistencia (src/server/db) pode usar LocalSqlite livremente", () => {
    // Garante que a varredura nao acusa a propria implementacao.
    expect(acharConsumidoresSincronos().some((f) => f.startsWith("src/server/db/"))).toBe(false);
  });
});

describe("os convertidos continuam convertidos", () => {
  it("nenhum consumidor ja convertido voltou a usar o sql.js direto", () => {
    // Sem isto, uma conversao poderia ser desfeita num refactor e a lista de
    // pendentes continuaria menor -- o corte pareceria mais perto do que esta.
    const reais = acharConsumidoresSincronos();
    const regrediram = CONSUMIDORES_CONVERTIDOS.filter((f) => reais.includes(f));
    expect(regrediram, `consumidores convertidos que voltaram ao sql.js: ${regrediram.join(", ")}`).toEqual(
      []
    );
  });

  it("um convertido nao pode constar tambem como pendente", () => {
    const duplicados = CONSUMIDORES_CONVERTIDOS.filter((f) =>
      CONSUMIDORES_SINCRONOS_PENDENTES.includes(f as never)
    );
    expect(duplicados).toEqual([]);
  });

  it("os nove consumidores originais foram TODOS convertidos", () => {
    expect(CONSUMIDORES_SINCRONOS_PENDENTES).toEqual([]);
    expect(CONSUMIDORES_CONVERTIDOS.length).toBe(9);
  });
});

/** Varre `src/server` procurando SQL que so roda no SQLite. */
function acharSqlNaoPortavel(): string[] {
  const achados: string[] = [];
  const camadaPermitida = path.join("server", "db");

  const andar = (dir: string): void => {
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
      const alvo = path.join(dir, entrada.name);
      if (entrada.isDirectory()) {
        andar(alvo);
        continue;
      }
      if (!entrada.name.endsWith(".ts") || entrada.name.endsWith(".test.ts")) continue;
      // A camada de persistencia fala os DOIS dialetos: e a implementacao.
      if (alvo.includes(camadaPermitida)) continue;
      if (analisarPortabilidadeSql(fs.readFileSync(alvo, "utf8")).length === 0) continue;
      achados.push(`src/${path.relative(path.resolve(__dirname, "../../.."), alvo).split(path.sep).join("/")}`);
    }
  };

  andar(RAIZ);
  return achados.sort();
}

describe("dialeto: a segunda dimensao do corte", () => {
  it("nao ha SQL nao portavel FORA da lista", () => {
    const reais = acharSqlNaoPortavel();
    const naoRegistrados = reais.filter((f) => !CONSUMIDORES_COM_SQL_NAO_PORTAVEL.includes(f as never));
    expect(naoRegistrados, `SQL preso ao SQLite e nao registrado: ${naoRegistrados.join(", ")}`).toEqual([]);
  });

  it("nao ha item na lista que ja foi portado (lista sem sobra)", () => {
    const reais = acharSqlNaoPortavel();
    const sobrando = CONSUMIDORES_COM_SQL_NAO_PORTAVEL.filter((f) => !reais.includes(f));
    expect(sobrando, `ja portados que ainda constam na lista: ${sobrando.join(", ")}`).toEqual([]);
  });

  it("o consumidor JA convertido tem SQL portavel — converter a forma sem o dialeto nao serve", () => {
    for (const convertido of CONSUMIDORES_CONVERTIDOS) {
      expect(acharSqlNaoPortavel(), `${convertido} foi convertido mas o SQL dele nao roda no SQL Server`).not.toContain(
        convertido
      );
    }
  });

  it("o corte NAO fica pronto so por esvaziar os pendentes de forma", () => {
    // Lista SINTETICA de proposito: a real ja esvaziou, e este teste afirma a
    // REGRA (forma sozinha nao basta), nao o estado de hoje. Usar a lista real
    // faria o teste parar de verificar a regra no exato momento em que ela foi
    // cumprida — e a regra continua valendo para o proximo consumidor.
    const r = avaliarProntidaoCorte([], ["src/server/exemplo.ts"]);
    expect(r.pronto).toBe(false);
    expect(r.motivo).toMatch(/dialeto do SQLite/i);
  });

  it("hoje a lista de dialeto esta vazia — registro do estado, separado da regra", () => {
    expect(CONSUMIDORES_COM_SQL_NAO_PORTAVEL).toEqual([]);
  });

  it("esvaziar as duas listas de CODIGO nao basta: a dimensao operacional continua", () => {
    expect(avaliarProntidaoCorte([], []).pronto).toBe(false);
    expect(avaliarProntidaoCorte([], [], []).pronto).toBe(true);
  });

  it("a mensagem de bloqueio nomeia os nao portaveis", () => {
    const r = avaliarProntidaoCorte(CONSUMIDORES_SINCRONOS_PENDENTES, ["src/server/x.ts"]);
    expect(r.motivo).toContain("src/server/x.ts");
    expect(r.naoPortaveis).toEqual(["src/server/x.ts"]);
  });
});
