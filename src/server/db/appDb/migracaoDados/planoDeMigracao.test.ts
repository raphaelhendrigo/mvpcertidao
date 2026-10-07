/**
 * PARIDADE DO PLANO COM O DDL REAL DAS DUAS PONTAS.
 *
 * O plano é um documento; documentos envelhecem. Este teste lê o DDL de
 * VERDADE — as migrations do SQL Server e o `migrations.ts` do sql.js — e
 * confere o plano contra eles. Se alguém acrescentar uma coluna a
 * `app.users` e esquecer o plano, o build quebra aqui, e não na janela de
 * corte com o banco meio carregado.
 *
 * O DDL não é reescrito no teste: ele é EXTRAÍDO da fonte. Copiar o DDL para
 * cá criaria uma terceira versão da verdade, que é exatamente o problema que o
 * teste existe para impedir.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_DB_MIGRATIONS } from "../appDbMigrationList";
import {
  colunasEfetivas,
  destinoQualificado,
  opcionaisAusentes,
  planoEmOrdem,
  PLANO_DE_MIGRACAO,
  SESSOES_NAO_MIGRADAS,
  classificarTabelasDaOrigem
} from "./planoDeMigracao";

// ---------------------------------------------------------------------------
// Extração do DDL do SQL SERVER, a partir das migrations registradas.
// ---------------------------------------------------------------------------

type ColunasPorTabela = Map<string, Map<string, string>>;

function ddlSqlServer(): ColunasPorTabela {
  const tabelas: ColunasPorTabela = new Map();
  const todos = APP_DB_MIGRATIONS.flatMap((m) => m.statements);

  for (const st of todos) {
    const criar = /CREATE\s+TABLE\s+([A-Za-z_][\w]*)\.([A-Za-z_][\w]*)\s*\(([\s\S]*)\)\s*;?\s*$/i.exec(st);
    if (criar) {
      const nome = `${criar[1].toLowerCase()}.${criar[2].toLowerCase()}`;
      const corpo = criar[3];
      const cols = new Map<string, string>();
      // Quebra por linha: cada coluna começa a própria linha no DDL do projeto.
      for (const linha of corpo.split("\n")) {
        const l = linha.trim();
        if (l === "" || l.startsWith("--")) continue;
        if (/^(CONSTRAINT|PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|INDEX)\b/i.test(l)) continue;
        const m = /^([A-Za-z_][\w]*)\s+([A-Za-z0-9_]+(?:\s*\([^)]*\))?)/.exec(l);
        if (!m) continue;
        const tipo = m[2].replace(/\s+/g, "").toUpperCase();
        cols.set(m[1].toLowerCase(), tipo);
      }
      tabelas.set(nome, cols);
      continue;
    }

    // ALTER TABLE ... ADD <col> <tipo> (migration 0008 e 0006).
    const alterar = /ALTER\s+TABLE\s+([A-Za-z_][\w]*)\.([A-Za-z_][\w]*)\s+ADD\s+([A-Za-z_][\w]*)\s+([A-Za-z0-9_]+(?:\s*\([^)]*\))?)/gi;
    let a: RegExpExecArray | null;
    while ((a = alterar.exec(st)) !== null) {
      const nome = `${a[1].toLowerCase()}.${a[2].toLowerCase()}`;
      const cols = tabelas.get(nome) ?? new Map<string, string>();
      cols.set(a[3].toLowerCase(), a[4].replace(/\s+/g, "").toUpperCase());
      tabelas.set(nome, cols);
    }
  }
  return tabelas;
}

// ---------------------------------------------------------------------------
// Extração do DDL do SQL.JS, a partir de `src/server/db/migrations.ts`.
// ---------------------------------------------------------------------------

function ddlSqlJs(): { tabelas: Map<string, Set<string>>; garantidas: Map<string, Set<string>> } {
  const arquivo = path.resolve(__dirname, "../../migrations.ts");
  const texto = fs.readFileSync(arquivo, "utf8");

  const tabelas = new Map<string, Set<string>>();
  const criar = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([A-Za-z_][\w]*)\s*\(([\s\S]*?)\)\s*;/gi;
  let m: RegExpExecArray | null;
  while ((m = criar.exec(texto)) !== null) {
    const cols = new Set<string>();
    for (const linha of m[2].split("\n")) {
      const l = linha.trim();
      if (l === "" || l.startsWith("--")) continue;
      if (/^(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|CONSTRAINT)\b/i.test(l)) continue;
      const c = /^([A-Za-z_][\w]*)\s+/.exec(l);
      if (c) cols.add(c[1].toLowerCase());
    }
    tabelas.set(m[1].toLowerCase(), cols);
  }

  // Colunas acrescentadas depois, por `garantirColuna(db, "tabela", "coluna", ...)`.
  const garantidas = new Map<string, Set<string>>();
  const gc = /garantirColuna\(\s*\w+\s*,\s*"([^"]+)"\s*,\s*"([^"]+)"/g;
  while ((m = gc.exec(texto)) !== null) {
    const t = m[1].toLowerCase();
    if (!garantidas.has(t)) garantidas.set(t, new Set());
    garantidas.get(t)?.add(m[2].toLowerCase());
  }
  return { tabelas, garantidas };
}

const SQLSERVER = ddlSqlServer();
const SQLJS = ddlSqlJs();

// ---------------------------------------------------------------------------

describe("extracao do DDL (o proprio teste precisa estar lendo algo)", () => {
  it("leu as tabelas do SQL Server das migrations", () => {
    // Guarda contra um regex que para de casar e faz todos os testes abaixo
    // passarem por vacuidade.
    expect(SQLSERVER.size).toBeGreaterThanOrEqual(15);
    expect(SQLSERVER.get("app.users")?.has("password_hash")).toBe(true);
    expect(SQLSERVER.get("app.users")?.has("ativo")).toBe(true); // veio da 0008
  });

  it("leu as tabelas do sql.js de migrations.ts", () => {
    expect(SQLJS.tabelas.size).toBeGreaterThanOrEqual(15);
    expect(SQLJS.tabelas.get("users")?.has("password_hash")).toBe(true);
    expect(SQLJS.garantidas.get("users")?.has("ativo")).toBe(true);
  });
});

describe("plano x DDL do SQL Server (destino)", () => {
  it("toda tabela de destino do plano EXISTE nas migrations", () => {
    for (const t of PLANO_DE_MIGRACAO) {
      expect(SQLSERVER.has(destinoQualificado(t)), `ausente: ${destinoQualificado(t)}`).toBe(true);
    }
  });

  it("toda coluna de destino do plano EXISTE, com o tipo declarado", () => {
    const erros: string[] = [];
    for (const t of PLANO_DE_MIGRACAO) {
      const reais = SQLSERVER.get(destinoQualificado(t));
      for (const c of t.colunas) {
        const tipoReal = reais?.get(c.destino.toLowerCase());
        if (tipoReal === undefined) {
          erros.push(`${destinoQualificado(t)}.${c.destino}: NAO EXISTE no DDL`);
          continue;
        }
        const declarado = c.tipoDestino.replace(/\s+/g, "").toUpperCase();
        if (tipoReal !== declarado) {
          erros.push(`${destinoQualificado(t)}.${c.destino}: DDL diz ${tipoReal}, plano diz ${declarado}`);
        }
      }
    }
    expect(erros).toEqual([]);
  });

  it("toda coluna do DESTINO esta no plano OU declarada como nao transportada", () => {
    // É o lado que pega a coluna NOVA esquecida: alguém acrescenta um campo a
    // `app.feedback` e a migração passaria a deixá-lo sempre no default, sem
    // ninguém decidir isso.
    const erros: string[] = [];
    for (const t of PLANO_DE_MIGRACAO) {
      const reais = SQLSERVER.get(destinoQualificado(t));
      if (!reais) continue;
      const noPlano = new Set(t.colunas.map((c) => c.destino.toLowerCase()));
      const justificadas = new Set(t.naoTransportadas.map((c) => c.coluna.toLowerCase()));
      for (const col of reais.keys()) {
        if (!noPlano.has(col) && !justificadas.has(col)) {
          erros.push(`${destinoQualificado(t)}.${col}: no DDL, ausente do plano e sem justificativa`);
        }
      }
    }
    expect(erros).toEqual([]);
  });

  it("toda coluna declarada NAO TRANSPORTADA tem motivo escrito", () => {
    for (const t of PLANO_DE_MIGRACAO) {
      for (const nt of t.naoTransportadas) {
        expect(nt.motivo.length, `${destinoQualificado(t)}.${nt.coluna}`).toBeGreaterThan(30);
      }
    }
  });
});

describe("plano x DDL do sql.js (origem)", () => {
  it("toda coluna de origem do plano existe no esquema canonico do sql.js", () => {
    const erros: string[] = [];
    for (const t of PLANO_DE_MIGRACAO) {
      const cols = SQLJS.tabelas.get(t.origem);
      if (!cols) {
        erros.push(`tabela de origem ausente em migrations.ts: ${t.origem}`);
        continue;
      }
      const extras = SQLJS.garantidas.get(t.origem) ?? new Set<string>();
      for (const c of t.colunas) {
        const existe = cols.has(c.origem.toLowerCase()) || extras.has(c.origem.toLowerCase());
        if (!existe) erros.push(`${t.origem}.${c.origem}: nao existe no esquema do sql.js`);
      }
    }
    expect(erros).toEqual([]);
  });

  it("as colunas OPCIONAIS do plano sao exatamente as criadas por garantirColuna", () => {
    // Uma coluna só pode ser `opcionalNaOrigem` se de fato houver bases sem
    // ela — isto é, se ela tiver entrado por `garantirColuna` depois do
    // `CREATE TABLE`. Marcar como opcional uma coluna do CREATE original
    // esconderia uma origem genuinamente incompatível.
    for (const t of PLANO_DE_MIGRACAO) {
      const doCreate = SQLJS.tabelas.get(t.origem) ?? new Set<string>();
      const garantidas = SQLJS.garantidas.get(t.origem) ?? new Set<string>();
      for (const c of t.colunas) {
        if (c.opcionalNaOrigem) {
          expect(garantidas.has(c.origem.toLowerCase()), `${t.origem}.${c.origem} marcada opcional`).toBe(true);
          expect(doCreate.has(c.origem.toLowerCase()), `${t.origem}.${c.origem} esta no CREATE`).toBe(false);
        }
      }
    }
  });

  it("users.ativo e users.deve_trocar_senha SAO transportadas quando existem", () => {
    // Regressao de SEGURANCA: se a migracao ignorasse `ativo`, uma conta
    // revogada (ativo=0) voltaria com ativo=1 no destino — o default da 0008.
    const users = PLANO_DE_MIGRACAO.find((t) => t.origem === "users");
    const nomes = users?.colunas.map((c) => c.origem) ?? [];
    expect(nomes).toContain("ativo");
    expect(nomes).toContain("deve_trocar_senha");
  });
});

describe("colunasEfetivas — as duas formas de origem que existem no campo", () => {
  const users = PLANO_DE_MIGRACAO.find((t) => t.origem === "users")!;
  const base = ["id", "username", "password_hash", "role", "can_view_full_cnpj", "failed_attempts", "locked_until", "created_at", "updated_at"];

  it("origem ANTIGA (sem ativo): as opcionais saem e o destino usa o DEFAULT", () => {
    const efetivas = colunasEfetivas(users, new Set(base));
    expect(efetivas.map((c) => c.origem)).not.toContain("ativo");
    expect(opcionaisAusentes(users, new Set(base)).map((c) => c.origem)).toEqual([
      "ativo",
      "deve_trocar_senha",
      "senha_provisoria_expira_em"
    ]);
  });

  it("origem ATUAL (com ativo): as opcionais entram e o valor real e transportado", () => {
    const comTudo = new Set([...base, "ativo", "deve_trocar_senha", "senha_provisoria_expira_em"]);
    const efetivas = colunasEfetivas(users, comTudo);
    expect(efetivas.map((c) => c.origem)).toContain("ativo");
    expect(opcionaisAusentes(users, comTudo)).toEqual([]);
  });

  it("colunas OBRIGATORIAS nunca sao removidas pelo filtro", () => {
    const efetivas = colunasEfetivas(users, new Set());
    expect(efetivas.map((c) => c.origem)).toContain("password_hash");
  });
});

describe("integridade estrutural do plano", () => {
  it("a ordem de carga respeita as FKs (pai antes do filho)", () => {
    const ordemPorOrigem = new Map(PLANO_DE_MIGRACAO.map((t) => [t.origem, t.ordem]));
    for (const t of PLANO_DE_MIGRACAO) {
      for (const fk of t.fks) {
        const pai = ordemPorOrigem.get(fk.referencia);
        if (pai === undefined) continue;
        expect(pai, `${t.origem} depende de ${fk.referencia}`).toBeLessThan(t.ordem);
      }
    }
  });

  it("a ordem e unica e densa", () => {
    const ordens = PLANO_DE_MIGRACAO.map((t) => t.ordem).sort((a, b) => a - b);
    expect(new Set(ordens).size).toBe(ordens.length);
    expect(ordens[0]).toBe(1);
    expect(ordens[ordens.length - 1]).toBe(ordens.length);
  });

  it("a coluna de chave de cada tabela esta na lista de colunas", () => {
    for (const t of PLANO_DE_MIGRACAO) {
      expect(t.colunas.map((c) => c.origem), t.origem).toContain(t.chave.coluna);
    }
  });

  it("planoEmOrdem devolve tudo, ordenado", () => {
    const p = planoEmOrdem();
    expect(p).toHaveLength(PLANO_DE_MIGRACAO.length);
    for (let i = 1; i < p.length; i += 1) expect(p[i].ordem).toBeGreaterThan(p[i - 1].ordem);
  });

  it("NENHUMA tabela do plano escreve fora dos schemas gravaveis", () => {
    for (const t of PLANO_DE_MIGRACAO) {
      expect(["app", "audit", "dq", "curated"]).toContain(t.destinoSchema);
    }
  });
});

describe("sessions NAO entra no plano", () => {
  it("a tabela sessions nao e migrada", () => {
    expect(PLANO_DE_MIGRACAO.map((t) => t.origem)).not.toContain("sessions");
    expect(SESSOES_NAO_MIGRADAS.tabelaOrigem).toBe("sessions");
    expect(SESSOES_NAO_MIGRADAS.motivo).toMatch(/reautentica/i);
  });

  it("app.sessions existe no destino, e continua VAZIA por decisao", () => {
    // A tabela precisa existir (a aplicacao grava nela depois do corte); o que
    // nao acontece e a COPIA dos tokens antigos.
    expect(SQLSERVER.has("app.sessions")).toBe(true);
  });
});

describe("classificarTabelasDaOrigem — nenhuma tabela da origem fica sem destino declarado", () => {
  it("classifica a origem real observada (15 tabelas) sem desconhecidas", () => {
    const reais = [
      "audit_logs", "feedback", "incidents", "query_history", "rule_versions",
      "saneamento_evidencias", "saneamento_feedback_validacao", "saneamento_metrics",
      "saneamento_pj_alias", "saneamento_pj_canonica", "saneamento_revisao_manual",
      "saneamento_runs", "sessions", "suggestions", "users"
    ].map((tabela) => ({ tabela, linhas: 1 }));
    const c = classificarTabelasDaOrigem(reais);
    expect(c.migradas).toHaveLength(14);
    expect(c.excluidas.map((e) => e.tabela)).toEqual(["sessions"]);
    expect(c.exigemRegra).toEqual([]);
    expect(c.desconhecidas).toEqual([]);
  });

  it("provisionamento do codigo novo cai em EXIGE REGRA, nao em migrada nem excluida", () => {
    const c = classificarTabelasDaOrigem([
      { tabela: "curadoria_provisionamento", linhas: 3 },
      { tabela: "curadoria_provisionamento_idem", linhas: 0 }
    ]);
    expect(c.exigemRegra.map((e) => [e.tabela, e.linhas])).toEqual([
      ["curadoria_provisionamento", 3],
      ["curadoria_provisionamento_idem", 0]
    ]);
    expect(c.migradas).toEqual([]);
    expect(c.excluidas).toEqual([]);
  });

  it("tabela nova e desconhecida e DENUNCIADA, nao ignorada", () => {
    const c = classificarTabelasDaOrigem([{ tabela: "tabela_que_alguem_criou", linhas: 7 }]);
    expect(c.desconhecidas).toEqual([{ tabela: "tabela_que_alguem_criou", linhas: 7 }]);
  });
});
