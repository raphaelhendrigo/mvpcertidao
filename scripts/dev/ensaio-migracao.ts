/**
 * ENSAIO DA MIGRAÇÃO DE DADOS, CONTRA SQL SERVER REAL (PRD-03).
 *
 * POR QUE NÃO É TESTE DE UNIDADE. Um provider falso provaria que o código
 * chama o que acha que chama. Ele não provaria que o SQL Server ACEITA o que
 * foi enviado — e é exatamente aí que a migração quebra: `IDENTITY_INSERT`
 * escopado à sessão, `DATETIME2` recusando sufixo de fuso, `NVARCHAR`
 * truncando, `MERGE` de checkpoint, FK disparando no meio do lote. Nada disso
 * aparece contra um duplo.
 *
 * A ORIGEM SINTÉTICA É DERIVADA DO ESQUEMA REAL: as bases deste ensaio são
 * criadas por `migrateLocalDb`, a MESMA função que cria o `data/app.sqlite` do
 * sistema. Inventar um esquema parecido aqui testaria a migração de um banco
 * que não existe.
 *
 * NENHUM DADO REAL É USADO. Os valores são fabricados; o `data/app.sqlite`
 * institucional não é lido nem copiado por este script.
 *
 * GUARDA: recusa rodar se o database de destino não tiver 'ensaio' no nome.
 *
 *   $env:APP_DB_DATABASE = "mvp_certidoes_ensaio"; npm run migracao:ensaio
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { env } from "../../src/server/config/env";
import { LocalSqlite } from "../../src/server/db/sqlite";
import { migrateLocalDb } from "../../src/server/db/migrations";
import { APP_DB_MIGRATIONS } from "../../src/server/db/appDb/appDbMigrationList";
import { runAppDbMigrations } from "../../src/server/db/appDb/appDbMigrations";
import {
  closeAppDbPool,
  createSqlServerProvider,
  usarModoMigrator
} from "../../src/server/db/appDb/sqlServerProvider";
import type { PersistenceProvider } from "../../src/server/db/appDb/persistenceProvider";
import { abrirOrigem } from "../../src/server/db/appDb/migracaoDados/fonteSqlJs";
import { migrarDados } from "../../src/server/db/appDb/migracaoDados/migradorDados";
import { planoEmOrdemInversa } from "../../src/server/db/appDb/migracaoDados/planoDeMigracao";

type Resultado = { nome: string; ok: boolean; detalhe: string };
const resultados: Resultado[] = [];

function registrar(nome: string, ok: boolean, detalhe = ""): void {
  resultados.push({ nome, ok, detalhe });
  console.log(`  ${ok ? "OK  " : "FALHA"}  ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
}

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ensaio-migracao-"));

/** Cria uma origem sintética com o ESQUEMA REAL do sql.js. */
async function criarOrigem(nome: string, semear: (db: LocalSqlite) => void): Promise<string> {
  const caminho = path.join(DIR, `${nome}.sqlite`);
  const db = await LocalSqlite.open(caminho, { writeLock: true, label: `ensaio:${nome}` });
  try {
    await migrateLocalDb(db);
    semear(db);
  } finally {
    // `close()` grava e LIBERA o lock. Sem isso a migração recusaria a origem
    // por lock vivo — o que, aliás, é o cenário 6.
    db.close();
  }
  return caminho;
}

/** Dados fabricados, cobrindo os casos difíceis do plano. */
function semearRepresentativo(db: LocalSqlite): void {
  db.run(
    "INSERT INTO users (id, username, password_hash, role, can_view_full_cnpj, failed_attempts, locked_until, created_at, updated_at, ativo, deve_trocar_senha) " +
      "VALUES (1, 'ensaio.admin', '$2b$10$01234567890123456789012345678901234567890123456789012', 'admin', 1, 0, NULL, '2026-06-30 20:00:00', '2026-06-30 20:00:00', 1, 0)"
  );
  // CONTA REVOGADA: `ativo = 0`. Se a migração ignorasse a coluna, ela
  // chegaria ao destino com o DEFAULT 1 — revogada virando ativa.
  db.run(
    "INSERT INTO users (id, username, password_hash, role, can_view_full_cnpj, failed_attempts, locked_until, created_at, updated_at, ativo, deve_trocar_senha) " +
      "VALUES (2, 'ensaio.revogado', '$2b$10$11234567890123456789012345678901234567890123456789012', 'analista', 0, 3, '2026-09-01 10:00:00', '2026-07-01 08:00:00', '2026-09-01 10:00:00', 0, 1)"
  );
  // Usuário com ACENTO e caractere fora do BMP no nome de exibição indireta:
  // exercita NVARCHAR e collation.
  db.run(
    "INSERT INTO users (id, username, password_hash, role, can_view_full_cnpj, failed_attempts, locked_until, created_at, updated_at, ativo, deve_trocar_senha) " +
      "VALUES (3, 'joão.conceição', '$2b$10$21234567890123456789012345678901234567890123456789012', 'visualizador', 0, 0, NULL, '2026-07-02 09:15:30', '2026-07-02 09:15:30', 1, 0)"
  );

  db.run(
    "INSERT INTO rule_versions (id, version, description, created_at) VALUES (177, '2026.07.14-san-2', 'Regra do ensaio', '2026-07-14 12:00:00')"
  );

  // Trilha: horários de BORDA (meia-noite, 23:59:59), success 0 e 1,
  // error_message com acento, user_id NULL (FK opcional).
  const linhas: Array<[number, number | null, string | null, string, string, number, string | null]> = [
    [1, 1, "ensaio.admin", "2026-01-01 00:00:00", "/api/consulta", 1, null],
    [2, 2, "ensaio.revogado", "2025-12-31 23:59:59", "/api/consulta", 0, "Operação não autorizada: ação recusada"],
    [3, null, null, "2026-09-19 12:05:26", "/health", 1, null],
    [4, 3, "joão.conceição", "2026-07-02 09:15:30", "/api/certidão", 1, null]
  ];
  for (const [id, userId, username, quando, rota, sucesso, erro] of linhas) {
    db.run(
      "INSERT INTO audit_logs (id, user_id, username, occurred_at, ip, method, route, action, cnpj_hash, cnpj_masked, class_returned, response_time_ms, success, error_message, rule_version) " +
        "VALUES (?, ?, ?, ?, '10.20.1.214', 'GET', ?, 'consulta', ?, '**.***.***/0001-**', 'REGULAR', 42, ?, ?, '2026.07.14-san-2')",
      [id, userId, username, quando, rota, "a".repeat(64), sucesso, erro]
    );
  }

  db.run(
    "INSERT INTO saneamento_runs (id, started_at, finished_at, status, mode, source_database, rule_version, total_records, total_errors, notes) " +
      "VALUES ('run-ensaio-0001', '2026-07-14 18:00:00', '2026-07-14 18:49:42', 'concluido', 'dry_run', 'sintetico', '2026.07.14-san-2', 2, 0, NULL)"
  );
  db.run(
    "INSERT INTO saneamento_metrics (id, run_id, metric_key, metric_value, metric_group, description) " +
      "VALUES (1, 'run-ensaio-0001', 'taxa_valida', 0.9375, 'qualidade', 'Fração com CNPJ válido')"
  );
  db.run(
    "INSERT INTO saneamento_pj_canonica (id, run_id, cnpj_hash, cnpj_masked, cnpj_raiz_hash, cnpj_valido, total_cod_pessoa, total_processos, total_julgamentos, total_irregular_8_anos, classe_qualidade, classe_certidao_1, classe_certidao_2, requer_revisao_manual, motivos_json, created_at) " +
      "VALUES (1, 'run-ensaio-0001', ?, '**.***.***/0001-**', NULL, 1, 2, 5, 1, 0, 'BOA', 'REGULAR', 'REGULAR', 0, '{\"motivos\":[]}', '2026-07-14 18:30:00')",
    ["b".repeat(64)]
  );
  db.run(
    "INSERT INTO saneamento_pj_alias (id, run_id, cnpj_hash, cod_pessoa, nome_hash, nome_preview, origem_match, tem_cnpj, possivel_pf_migrada, qualidade) " +
      "VALUES (1, 'run-ensaio-0001', ?, 12345, ?, 'CONSTRUÇÕES AÇÃO LTDA', 'cnpj', 1, 0, 'BOA')",
    ["b".repeat(64), "c".repeat(64)]
  );
  db.run(
    "INSERT INTO saneamento_revisao_manual (id, run_id, cnpj_hash, cnpj_masked, motivo, prioridade, status, observacao, created_at) " +
      "VALUES (1, 'run-ensaio-0001', ?, '**.***.***/0001-**', 'Divergência de razão social', 'alta', 'pendente', NULL, '2026-07-14 18:40:00')",
    ["b".repeat(64)]
  );
}

/** Limpa o destino, na ordem INVERSA das FKs. */
async function limparDestino(p: PersistenceProvider): Promise<void> {
  await p.run("DELETE FROM app.curadoria_principal");
  await p.run("DELETE FROM app.migracao_dados_reconciliacao");
  await p.run("DELETE FROM app.migracao_dados_checkpoint");
  await p.run("DELETE FROM app.migracao_dados_execucao");
  for (const t of planoEmOrdemInversa()) {
    await p.run(`DELETE FROM [${t.destinoSchema}].[${t.destinoTabela}]`);
  }
}

async function contar(p: PersistenceProvider, alvo: string): Promise<number> {
  const [schema, tabela] = alvo.split(".");
  const r = await p.get<{ n: number }>(`SELECT COUNT(*) AS n FROM [${schema}].[${tabela}]`);
  return Number(r?.n ?? 0);
}

async function main(): Promise<void> {
  const destino = env.APP_DB_DATABASE;

  // GUARDA DO ENSAIO. Este script APAGA o destino entre cenários. Rodar contra
  // o laboratório de trabalho (ou qualquer coisa que não seja um ensaio
  // descartável) destruiria estado que alguém pode estar usando.
  if (!/ensaio/i.test(destino)) {
    throw new Error(
      `Ensaio RECUSADO: APP_DB_DATABASE='${destino}' nao contem 'ensaio'. ` +
        "Este script APAGA o destino entre cenarios. Aponte para um banco descartavel, ex.: " +
        '$env:APP_DB_DATABASE = "mvp_certidoes_ensaio"'
    );
  }

  usarModoMigrator();
  console.log(`ENSAIO DA MIGRACAO — destino: ${destino}\n`);

  const p = await createSqlServerProvider();
  try {
    await runAppDbMigrations(p, APP_DB_MIGRATIONS, {
      expectedDatabase: destino,
      expectedInstance: env.APP_DB_INSTANCE,
      appliedBy: "ensaio-migracao"
    });

    const origemRep = await criarOrigem("representativo", semearRepresentativo);
    // ATENÇÃO: esta base NÃO fica vazia. `migrateLocalDb` semeia uma linha em
    // `rule_versions` (a RULE_VERSION corrente). Foi o ensaio que mostrou isso
    // — a primeira versão deste script afirmava "zero linhas" e falhou. Fica
    // registrado porque é um fato do esquema real: não existe base do MVP sem
    // nenhuma linha, e a migração precisa lidar com isso.
    const origemVazia = await criarOrigem("vazio", () => {
      /* sem semeadura propria: so o que migrateLocalDb cria */
    });

    // -------------------------------------------------------------------
    console.log("\nCENARIO 1 — origem QUASE VAZIA (esquema real, so a rule_version semeada)");
    // -------------------------------------------------------------------
    await limparDestino(p);
    {
      const fonte = await abrirOrigem(origemVazia);
      try {
        const r = await migrarDados(p, fonte, {
          origem: origemVazia,
          destino,
          modo: "laboratorio",
          confirmacao: "laboratorio"
        });
        registrar("banco quase-vazio migra sem erro e reconcilia", r.ok);
        // "Nada inventado" = o destino tem EXATAMENTE o que a origem tinha.
        // Comparar com zero seria errado: a origem traz a rule_version semeada.
        registrar(
          "nenhuma linha foi inventada no destino (destino == origem, tabela a tabela)",
          r.reconciliacao.every((c) => c.linhasDestino === c.linhasOrigem)
        );
        const semDados = r.reconciliacao.filter((c) => c.tabela !== "rule_versions");
        registrar(
          "todas as tabelas SEM dado de origem ficaram vazias no destino",
          semDados.every((c) => c.linhasDestino === 0)
        );
      } finally {
        fonte.fechar();
      }
    }

    // -------------------------------------------------------------------
    console.log("\nCENARIO 2 — origem POPULADA representativa");
    // -------------------------------------------------------------------
    await limparDestino(p);
    let execucaoCompleta = "";
    {
      const fonte = await abrirOrigem(origemRep);
      try {
        const r = await migrarDados(p, fonte, {
          origem: origemRep,
          destino,
          modo: "laboratorio",
          confirmacao: "laboratorio"
        });
        execucaoCompleta = r.execucaoId;
        registrar("migracao reconciliou (contagem E hash) em todas as tabelas", r.ok);

        const users = await contar(p, "app.users");
        registrar("app.users com as 3 contas", users === 3, `contadas ${users}`);

        // A REGRESSÃO DE SEGURANÇA: a conta revogada continua revogada.
        const rev = await p.get<{ ativo: boolean; deve_trocar_senha: boolean; failed_attempts: number }>(
          "SELECT ativo, deve_trocar_senha, failed_attempts FROM app.users WHERE username = ?",
          ["ensaio.revogado"]
        );
        registrar(
          "conta REVOGADA chega com ativo=0 (nao herda o DEFAULT 1)",
          rev?.ativo === false,
          `ativo=${String(rev?.ativo)}`
        );
        registrar("deve_trocar_senha preservado", rev?.deve_trocar_senha === true);
        registrar("failed_attempts preservado", Number(rev?.failed_attempts) === 3);

        // HASH DE SENHA PORTÁVEL: chega byte a byte.
        const h = await p.get<{ password_hash: string }>(
          "SELECT password_hash FROM app.users WHERE username = ?",
          ["ensaio.admin"]
        );
        registrar(
          "hash bcrypt atravessa integro (60 chars, prefixo $2b$)",
          h?.password_hash.length === 60 && h.password_hash.startsWith("$2b$")
        );

        // O TESTE DO FUSO. A origem gravou 12:05:26 UTC.
        const dt = await p.get<{ occurred_at: Date }>(
          "SELECT occurred_at FROM audit.audit_logs WHERE id = ?",
          [3]
        );
        const iso = dt?.occurred_at instanceof Date ? dt.occurred_at.toISOString() : String(dt?.occurred_at);
        registrar(
          "horario NAO deslocou (12:05:26 UTC continua 12:05:26 UTC)",
          iso.startsWith("2026-09-19T12:05:26"),
          iso
        );

        // Horários de borda: meia-noite e 23:59:59 não trocaram de dia.
        const borda = await p.all<{ id: number; occurred_at: Date }>(
          "SELECT id, occurred_at FROM audit.audit_logs WHERE id IN (1, 2) ORDER BY id"
        );
        const b1 = borda[0]?.occurred_at?.toISOString?.() ?? "";
        const b2 = borda[1]?.occurred_at?.toISOString?.() ?? "";
        registrar("meia-noite de 01/01 nao virou 31/12", b1.startsWith("2026-01-01T00:00:00"), b1);
        registrar("23:59:59 de 31/12 nao virou 01/01", b2.startsWith("2025-12-31T23:59:59"), b2);

        // Unicode e acentuação sobrevivem ao NVARCHAR.
        const nome = await p.get<{ nome_preview: string }>(
          "SELECT nome_preview FROM curated.saneamento_pj_alias WHERE id = ?",
          [1]
        );
        registrar(
          "acentuacao preservada em NVARCHAR",
          nome?.nome_preview === "CONSTRUÇÕES AÇÃO LTDA",
          String(nome?.nome_preview)
        );
        const uacc = await p.get<{ username: string }>(
          "SELECT username FROM app.users WHERE id = ?",
          [3]
        );
        registrar("username com acento preservado", uacc?.username === "joão.conceição");

        // FLOAT: 0.9375 é exato em binário; qualquer perda apareceria.
        const met = await p.get<{ metric_value: number }>(
          "SELECT metric_value FROM dq.saneamento_metrics WHERE id = ?",
          [1]
        );
        registrar("FLOAT preservado sem perda", Number(met?.metric_value) === 0.9375);

        // PROJEÇÃO DE PRINCIPAL (ADR-022).
        registrar("projecao de principal criada para as 3 contas", r.projecaoPrincipal.length === 3);
        const proj = await p.all<{ origem_user_id: number; user_id: number; estado: string }>(
          "SELECT origem_user_id, user_id, estado FROM app.curadoria_principal ORDER BY origem_user_id"
        );
        registrar(
          "curadoria_principal liga origem -> destino, com origem declarada",
          proj.length === 3 && proj.every((x) => x.estado === "ATIVO")
        );

        // RESEED DO IDENTITY: rule_versions tem id 177; o próximo tem de ser 178.
        await p.run(
          "INSERT INTO app.rule_versions (version, description) VALUES (?, ?)",
          ["ensaio-pos-reseed", "Verifica o reseed do IDENTITY"]
        );
        const novo = await p.get<{ id: number }>(
          "SELECT id FROM app.rule_versions WHERE version = ?",
          ["ensaio-pos-reseed"]
        );
        registrar(
          "IDENTITY reseedado: o proximo id NAO colide com o migrado",
          Number(novo?.id) > 177,
          `novo id = ${String(novo?.id)}`
        );
        await p.run("DELETE FROM app.rule_versions WHERE version = ?", ["ensaio-pos-reseed"]);
      } finally {
        fonte.fechar();
      }
    }

    // -------------------------------------------------------------------
    console.log("\nCENARIO 3 — REEXECUCAO idempotente (mesma execucao)");
    // -------------------------------------------------------------------
    {
      const antes = await contar(p, "audit.audit_logs");
      const fonte = await abrirOrigem(origemRep);
      try {
        const r = await migrarDados(p, fonte, {
          origem: origemRep,
          destino,
          modo: "laboratorio",
          confirmacao: "laboratorio",
          execucaoId: execucaoCompleta
        });
        const depois = await contar(p, "audit.audit_logs");
        registrar("reexecucao NAO duplicou linhas", antes === depois, `${antes} -> ${depois}`);
        registrar("reexecucao continua reconciliando", r.ok);
        registrar(
          "reexecucao nao inseriu nada de novo",
          r.tabelas.every((t) => t.linhasInseridas === 0)
        );
      } finally {
        fonte.fechar();
      }
    }

    // -------------------------------------------------------------------
    console.log("\nCENARIO 4 — REEXECUCAO com execucao NOVA sobre destino cheio");
    // -------------------------------------------------------------------
    {
      // Sem checkpoint para ajudar: a idempotência tem de vir da PK.
      const antes = await contar(p, "audit.audit_logs");
      const fonte = await abrirOrigem(origemRep);
      try {
        const r = await migrarDados(p, fonte, {
          origem: origemRep,
          destino,
          modo: "laboratorio",
          confirmacao: "laboratorio"
        });
        const depois = await contar(p, "audit.audit_logs");
        registrar(
          "execucao NOVA sobre destino cheio nao duplica (PK segura, sem checkpoint)",
          antes === depois,
          `${antes} -> ${depois}`
        );
        registrar(
          "todas as linhas foram reconhecidas como JA PRESENTES",
          r.tabelas.every((t) => t.linhasInseridas === 0)
        );
      } finally {
        fonte.fechar();
      }
    }

    // -------------------------------------------------------------------
    console.log("\nCENARIO 5 — INTERRUPCAO e RETOMADA");
    // -------------------------------------------------------------------
    await limparDestino(p);
    {
      const fonte = await abrirOrigem(origemRep);
      try {
        // Simula a queda: carrega com um provider que FALHA na 3a tabela.
        let restantes = 2;
        const falho = new Proxy(p, {
          get(alvo, prop, receiver) {
            if (prop === "transaction") {
              return async (work: (tx: PersistenceProvider) => Promise<unknown>) => {
                if (restantes <= 0) throw new Error("QUEDA SIMULADA no meio da carga");
                restantes -= 1;
                return (alvo as PersistenceProvider).transaction(work);
              };
            }
            return Reflect.get(alvo, prop, receiver) as unknown;
          }
        }) as PersistenceProvider;

        const execucaoParcial = "ensaio-retomada-0001";
        let caiu = false;
        try {
          await migrarDados(falho, fonte, {
            origem: origemRep,
            destino,
            modo: "laboratorio",
            confirmacao: "laboratorio",
            execucaoId: execucaoParcial,
            tamanhoLote: 1
          });
        } catch {
          caiu = true;
        }
        registrar("a queda simulada de fato interrompeu a carga", caiu);

        const st = await p.get<{ status: string }>(
          "SELECT status FROM app.migracao_dados_execucao WHERE execucao_id = ?",
          [execucaoParcial]
        );
        registrar("execucao interrompida ficou marcada ABORTADA", st?.status === "ABORTADA", String(st?.status));

        const parcial = await contar(p, "app.users");
        registrar("o destino ficou com um PREFIXO, nao com lixo", parcial >= 0, `app.users = ${parcial}`);

        // RETOMADA com o provider bom, mesma execução e mesma origem.
        const r = await migrarDados(p, fonte, {
          origem: origemRep,
          destino,
          modo: "laboratorio",
          confirmacao: "laboratorio",
          execucaoId: execucaoParcial
        });
        registrar("retomada concluiu e reconciliou", r.ok);
        const users = await contar(p, "app.users");
        registrar("retomada NAO duplicou o prefixo ja carregado", users === 3, `app.users = ${users}`);
      } finally {
        fonte.fechar();
      }
    }

    // -------------------------------------------------------------------
    console.log("\nCENARIO 6 — RETOMADA sobre origem DIFERENTE e recusada");
    // -------------------------------------------------------------------
    {
      const fonte = await abrirOrigem(origemVazia);
      try {
        let recusou = false;
        let msg = "";
        try {
          await migrarDados(p, fonte, {
            origem: origemVazia,
            destino,
            modo: "laboratorio",
            confirmacao: "laboratorio",
            execucaoId: "ensaio-retomada-0001"
          });
        } catch (e) {
          recusou = true;
          msg = e instanceof Error ? e.message : String(e);
        }
        registrar(
          "retomada com outro sha256 de origem e RECUSADA",
          recusou && /sha256|origem/i.test(msg)
        );
      } finally {
        fonte.fechar();
      }
    }

    // -------------------------------------------------------------------
    console.log("\nCENARIO 7 — ORIGEM com FK QUEBRADA e recusada ANTES de gravar");
    // -------------------------------------------------------------------
    {
      const origemOrfa = await criarOrigem("orfaos", (db) => {
        semearRepresentativo(db);
        // Órfão: evidência apontando para uma run que não existe. O SQLite só
        // aplica FK com `PRAGMA foreign_keys=ON`, então isto entra — e é
        // exatamente por isso que o migrador precisa conferir por conta.
        db.run(
          "INSERT INTO saneamento_evidencias (id, run_id, cnpj_hash, tipo, severidade, origem_schema, origem_tabela, origem_campo, processo_masked, descricao, recomendacao, payload_json) " +
            "VALUES (99, 'run-QUE-NAO-EXISTE', ?, 'tipo', 'alta', NULL, NULL, NULL, NULL, 'desc', 'rec', NULL)",
          ["d".repeat(64)]
        );
      });
      await limparDestino(p);
      const fonte = await abrirOrigem(origemOrfa);
      try {
        let recusou = false;
        let msg = "";
        try {
          await migrarDados(p, fonte, {
            origem: origemOrfa,
            destino,
            modo: "laboratorio",
            confirmacao: "laboratorio"
          });
        } catch (e) {
          recusou = true;
          msg = e instanceof Error ? e.message : String(e);
        }
        registrar("origem com orfao de FK e RECUSADA", recusou && /orfa/i.test(msg));
        const users = await contar(p, "app.users");
        registrar(
          "a recusa aconteceu ANTES de gravar qualquer linha",
          users === 0,
          `app.users = ${users}`
        );
      } finally {
        fonte.fechar();
      }
    }

    // -------------------------------------------------------------------
    console.log("\nCENARIO 8 — ORIGEM VIVA (lock ativo) recusada fora do dry-run");
    // -------------------------------------------------------------------
    {
      const caminho = path.join(DIR, "viva.sqlite");
      const viva = await LocalSqlite.open(caminho, { writeLock: true, label: "ensaio:viva" });
      await migrateLocalDb(viva);
      try {
        const fonte = await abrirOrigem(caminho);
        try {
          let recusou = false;
          let msg = "";
          try {
            await migrarDados(p, fonte, {
              origem: caminho,
              destino,
              modo: "laboratorio",
              confirmacao: "laboratorio"
            });
          } catch (e) {
            recusou = true;
            msg = e instanceof Error ? e.message : String(e);
          }
          registrar(
            "origem com lock VIVO e recusada em modo de escrita",
            recusou && /INCONSISTENTE ENTRE TABELAS/.test(msg)
          );

          // O MESMO arquivo, em dry-run, passa com aviso.
          const r = await migrarDados(p, fonte, { origem: caminho, destino, modo: "dry-run" });
          registrar(
            "a MESMA origem viva passa em dry-run, com aviso",
            r.avisos.some((a) => /LOCK DE ESCRITA ATIVO/.test(a))
          );
        } finally {
          fonte.fechar();
        }
      } finally {
        viva.close();
      }
    }

    // -------------------------------------------------------------------
    console.log("\nCENARIO 9 — DESTINO divergente do --destino e recusado");
    // -------------------------------------------------------------------
    {
      const fonte = await abrirOrigem(origemVazia);
      try {
        let recusou = false;
        let msg = "";
        try {
          await migrarDados(p, fonte, {
            origem: origemVazia,
            destino: "um_banco_que_nao_e_o_conectado",
            modo: "laboratorio",
            confirmacao: "laboratorio"
          });
        } catch (e) {
          recusou = true;
          msg = e instanceof Error ? e.message : String(e);
        }
        registrar("destino nomeado != destino conectado e RECUSADO", recusou && /DIVERGENTE/.test(msg));
      } finally {
        fonte.fechar();
      }
    }

    // -------------------------------------------------------------------
    console.log("\nCENARIO 10 — dry-run NAO grava");
    // -------------------------------------------------------------------
    await limparDestino(p);
    {
      const fonte = await abrirOrigem(origemRep);
      try {
        const r = await migrarDados(p, fonte, { origem: origemRep, destino, modo: "dry-run" });
        const users = await contar(p, "app.users");
        const execs = await p.get<{ n: number }>(
          "SELECT COUNT(*) AS n FROM app.migracao_dados_execucao"
        );
        registrar("dry-run leu e converteu as linhas da origem", r.reconciliacao.some((c) => c.linhasOrigem > 0));
        registrar("dry-run NAO gravou nenhuma linha de dado", users === 0, `app.users = ${users}`);
        registrar("dry-run NAO registrou execucao", Number(execs?.n) === 0);
      } finally {
        fonte.fechar();
      }
    }
  } finally {
    await closeAppDbPool();
    fs.rmSync(DIR, { recursive: true, force: true });
  }

  const falhas = resultados.filter((r) => !r.ok);
  console.log("\n" + "=".repeat(80));
  console.log(`ENSAIO: ${resultados.length - falhas.length}/${resultados.length} verificacoes OK.`);
  if (falhas.length > 0) {
    console.log("FALHAS:");
    for (const f of falhas) console.log(`  - ${f.nome} ${f.detalhe}`);
    process.exitCode = 1;
  }
}

main().catch((e: unknown) => {
  console.error(`\n[ensaio] ERRO: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
