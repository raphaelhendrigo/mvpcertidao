/**
 * CRIA (ou RECRIA) o BANCO DE TRABALHO do piloto real a partir do snapshot-base.
 *
 *   npx tsx scripts/piloto-real/criar-banco-piloto.ts \
 *     --piloto mvp_certidoes_piloto_real_202609 \
 *     --snapshot mvp_certidoes_snapshot_real_20260923 --snapshot-id SNAPREAL-20260923-F4002A2B \
 *     [--recriar --confirmo mvp_certidoes_piloto_real_202609]
 *
 * IDENTIDADE: MIGRADOR (terminal ELEVADO). Passos:
 *   1. guardas: processo sysadmin, nomes nos padrões, snapshot-base READ_ONLY e
 *      com o snapshotId esperado na propriedade estendida;
 *   2. banco novo (dono `sa`); se já existir, só com `--recriar --confirmo <nome>`
 *      — e o anterior é copiado (BACKUP COPY_ONLY) antes de ser derrubado;
 *   3. migrations 0001–0009 e, em seguida, 0010 (piloto), pelo CLI oficial;
 *   4. identidades: `piloto_runtime` (SEM LOGIN, membro de `mvp_runtime`) com
 *      DENY de escrita na cópia do snapshot; o login do processo rebaixado só
 *      CONNECT + IMPERSONATE; DDL e BACKUP negados;
 *   5. cópia das 7 tabelas aplicáveis (INSERT…SELECT entre bancos da mesma
 *      instância, ids preservados);
 *   6. reconciliação: hash canônico por tabela (mesmo algoritmo do livro da
 *      migração) E comparação linha a linha por EXCEPT nos dois sentidos,
 *      gravadas em `piloto.reconciliacao_copia`;
 *   7. registro do snapshot em `piloto.snapshot_registro`.
 *
 * NUNCA escreve no snapshot-base, nunca toca etcm, mvp_certidoes_lab nem os
 * bancos de ensaio. Saída: só contagens e hashes de tabela.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type sql from "mssql";
import {
  itemDoInventario,
  montarInventario,
  sqlLeituraTabela,
  tabelasDoInventario,
  type Inventario
} from "../../src/server/domain/pilotoReal/inventarioSnapshot";
import { SQL_COBERTURA, limitacoesDoSnapshot } from "../../src/server/domain/pilotoReal/leitorSnapshotReal";
import type { ValorLido } from "../../src/server/db/appDb/migracaoDados/reconciliacao";
import { argumento, conectar, exigirMigrador, exigirNomeDeBanco, temFlag } from "./lib/sqlLocal";

const RAIZ = process.env.PILOTO_RAIZ ?? "C:\\Users\\20386\\certidao\\piloto-real";
const BACKUPS = "C:\\sqlbackup\\MVPCERTIDOES\\piloto-real";
const LOGIN_RUNTIME = process.env.PILOTO_LOGIN_RUNTIME ?? "TCM\\20386";
const USUARIO_RUNTIME = "piloto_runtime";

function log(m: string): void {
  console.log(`[banco-piloto] ${m}`);
}

async function exec(pool: sql.ConnectionPool, texto: string): Promise<void> {
  await pool.request().batch(texto);
}

async function inventario(pool: sql.ConnectionPool, escopo: "completo" | "aplicavel"): Promise<Inventario> {
  const itens = [];
  for (const t of tabelasDoInventario(escopo)) {
    const r = await pool.request().query<Record<string, ValorLido>>(sqlLeituraTabela(t));
    itens.push(itemDoInventario(t, r.recordset));
  }
  return montarInventario(escopo, itens);
}

function migrar(banco: string, ate: string | null): void {
  const args = ate
    ? ["tsx", "scripts/dev/aplicar-migrations-em.ts", "--ate", ate]
    : ["tsx", "scripts/appdb-migrate.ts"];
  // Processo proprio: `config/env` e avaliado na importacao, entao o banco-alvo
  // so muda passando a variavel ao filho. Comando unico em texto (sem shell
  // concatenando argumentos): os argumentos acima sao constantes do script.
  const r = spawnSync(`npx ${args.join(" ")}`, {
    cwd: path.resolve(__dirname, "..", ".."),
    env: { ...process.env, APP_DB_DATABASE: banco, APP_DB_EXECUTAR_COMO_USUARIO: "" },
    encoding: "utf8",
    shell: true
  });
  const saida = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  for (const l of saida.split(/\r?\n/).filter((x) => /APLICADAS|aplicadas|ja aplicadas|ERRO|database=/.test(x))) log(`  ${l.trim()}`);
  if (r.status !== 0) throw new Error(`migrations falharam (${ate ?? "todas"}): ${saida.slice(-400)}`);
}

async function main(): Promise<void> {
  const piloto = exigirNomeDeBanco(argumento("piloto") ?? "");
  const snapshot = exigirNomeDeBanco(argumento("snapshot") ?? "");
  const snapshotId = argumento("snapshot-id") ?? "";
  if (!/^mvp_certidoes_piloto_real_\d{6}$/.test(piloto)) throw new Error("--piloto deve ser mvp_certidoes_piloto_real_AAAAMM.");
  if (!/^mvp_certidoes_snapshot_real_\d{8}$/.test(snapshot)) throw new Error("--snapshot deve ser mvp_certidoes_snapshot_real_AAAAMMDD.");
  if (!/^SNAPREAL-\d{8}-[0-9A-F]{8}$/.test(snapshotId)) throw new Error("--snapshot-id fora do padrao.");
  const recriar = temFlag("recriar");
  if (recriar && argumento("confirmo") !== piloto) {
    throw new Error(`--recriar exige --confirmo ${piloto} (o nome por extenso): recriar APAGA o estado do piloto.`);
  }

  const carimbo = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  const evid = path.join(RAIZ, "evidencias");
  fs.mkdirSync(evid, { recursive: true });

  // ------------------------------------------------------------ 1. guardas
  const master = await conectar("master", "banco-piloto");
  const snap = await conectar(snapshot, "banco-piloto-leitura");
  try {
    await exigirMigrador(master);
    const [estado] = (
      await master.request().input("n", snapshot).query<{ ro: number }>("SELECT CAST(is_read_only AS int) AS ro FROM sys.databases WHERE name = @n")
    ).recordset;
    if (!estado || Number(estado.ro) !== 1) throw new Error("O snapshot-base nao esta READ_ONLY: recuso copiar de fonte mutavel.");
    const [prop] = (
      await snap.request().query<{ v: string }>(
        "SELECT CAST(value AS nvarchar(200)) AS v FROM sys.extended_properties WHERE class = 0 AND name = N'mvp_snapshot_id'"
      )
    ).recordset;
    if (prop?.v !== snapshotId) throw new Error("O snapshot-base nao declara o snapshotId informado.");
    log(`snapshot-base ${snapshot} READ_ONLY, snapshotId confere.`);

    const invCompletoSnap = await inventario(snap, "completo");
    const invAplicSnap = await inventario(snap, "aplicavel");
    const [prophash] = (
      await snap.request().query<{ v: string }>(
        "SELECT CAST(value AS nvarchar(200)) AS v FROM sys.extended_properties WHERE class = 0 AND name = N'mvp_inventario_hash'"
      )
    ).recordset;
    if (prophash?.v !== invCompletoSnap.inventarioHash) throw new Error("Inventario do snapshot-base diverge da propriedade gravada na criacao.");
    log(`inventario do snapshot-base: ${invCompletoSnap.totalLinhas} linhas (14 tabelas), aplicavel ${invAplicSnap.totalLinhas} linhas (7 tabelas).`);

    // ------------------------------------------------------------ 2. banco
    const existe = (await master.request().input("n", piloto).query<{ n: number }>("SELECT COUNT(*) AS n FROM sys.databases WHERE name = @n"))
      .recordset[0].n;
    if (Number(existe) === 1) {
      if (!recriar) throw new Error(`O banco ${piloto} ja existe. Use --recriar --confirmo ${piloto} (faz backup antes).`);
      fs.mkdirSync(BACKUPS, { recursive: true });
      const bak = path.join(BACKUPS, `${piloto}-ANTES-DE-RECRIAR-${carimbo}.bak`);
      await master.request().input("f", bak).batch(`BACKUP DATABASE [${piloto}] TO DISK = @f WITH COPY_ONLY, CHECKSUM, INIT, FORMAT;`);
      await master.request().input("f", bak).batch("RESTORE VERIFYONLY FROM DISK = @f WITH CHECKSUM;");
      log(`estado anterior salvo em backup COPY_ONLY verificado (${path.basename(bak)}).`);
      await exec(master, `ALTER DATABASE [${piloto}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${piloto}];`);
      log(`banco anterior ${piloto} derrubado (recriacao confirmada).`);
    }
    await exec(master, `CREATE DATABASE [${piloto}] COLLATE Latin1_General_CI_AI;`);
    await exec(master, `ALTER DATABASE [${piloto}] SET RECOVERY SIMPLE; ALTER AUTHORIZATION ON DATABASE::[${piloto}] TO [sa];`);
    log(`banco ${piloto} criado (dono sa, recovery SIMPLE).`);
  } finally {
    await snap.close();
  }

  // ------------------------------------------------------------ 3. migrations
  migrar(piloto, "0009_migracao_de_dados");
  log("migrations 0001-0009 aplicadas.");
  migrar(piloto, null);
  log("migration 0010 (piloto real) aplicada.");

  const db = await conectar(piloto, "banco-piloto");
  const snapLeitura = await conectar(snapshot, "banco-piloto-leitura");
  try {
    await exigirMigrador(db);
    const migs = (await db.request().query<{ id: string }>("SELECT migration_id AS id FROM audit.schema_migrations ORDER BY migration_id")).recordset.map((m) => m.id);
    log(`schema_migrations: ${migs.length} (${migs[0]} .. ${migs[migs.length - 1]}).`);

    // ------------------------------------------------------------ 4. identidades
    const tabelas = tabelasDoInventario("aplicavel");
    const denyCopia = tabelas
      .map((t) => `DENY INSERT, UPDATE, DELETE ON [${t.destinoSchema}].[${t.destinoTabela}] TO [piloto_restricoes];`)
      .join("\n");
    const denyLogin = ["app", "audit", "dq", "curated", "stage", "piloto"]
      .map((s) => `DENY SELECT, INSERT, UPDATE, DELETE, ALTER, EXECUTE, REFERENCES, CONTROL, TAKE OWNERSHIP ON SCHEMA::[${s}] TO [${LOGIN_RUNTIME}];`)
      .join("\n");
    await exec(
      db,
      `IF DATABASE_PRINCIPAL_ID(N'${USUARIO_RUNTIME}') IS NULL CREATE USER [${USUARIO_RUNTIME}] WITHOUT LOGIN WITH DEFAULT_SCHEMA = [dq];
       ALTER ROLE [mvp_runtime] ADD MEMBER [${USUARIO_RUNTIME}];
       IF DATABASE_PRINCIPAL_ID(N'piloto_restricoes') IS NULL CREATE ROLE [piloto_restricoes];
       ALTER ROLE [piloto_restricoes] ADD MEMBER [${USUARIO_RUNTIME}];
       ${denyCopia}
       DENY CREATE TABLE, CREATE VIEW, CREATE PROCEDURE, CREATE FUNCTION, CREATE SCHEMA, CREATE TYPE, BACKUP DATABASE, BACKUP LOG TO [piloto_restricoes];
       IF DATABASE_PRINCIPAL_ID(N'${LOGIN_RUNTIME}') IS NULL CREATE USER [${LOGIN_RUNTIME}] FOR LOGIN [${LOGIN_RUNTIME}] WITH DEFAULT_SCHEMA = [dq];
       ${denyLogin}
       DENY CREATE TABLE, CREATE VIEW, CREATE PROCEDURE, CREATE FUNCTION, CREATE SCHEMA, CREATE TYPE, BACKUP DATABASE, BACKUP LOG, SHOWPLAN TO [${LOGIN_RUNTIME}];
       GRANT IMPERSONATE ON USER::[${USUARIO_RUNTIME}] TO [${LOGIN_RUNTIME}];`
    );
    log(`identidades: ${USUARIO_RUNTIME} (sem login, mvp_runtime + piloto_restricoes); login do processo so CONNECT + IMPERSONATE.`);

    // ------------------------------------------------------------ 5. copia
    for (const t of tabelas) {
      const cols = (
        await db
          .request()
          .input("t", `${t.destinoSchema}.${t.destinoTabela}`)
          .query<{ name: string; ident: number }>(
            `SELECT c.name, CAST(c.is_identity AS int) AS ident FROM sys.columns c
             WHERE c.object_id = OBJECT_ID(@t) AND c.is_computed = 0 AND TYPE_NAME(c.user_type_id) <> 'timestamp'
             ORDER BY c.column_id`
          )
      ).recordset;
      const lista = cols.map((c) => `[${c.name}]`).join(", ");
      const temIdentity = cols.some((c) => Number(c.ident) === 1);
      const alvo = `[${t.destinoSchema}].[${t.destinoTabela}]`;
      await exec(
        db,
        `${temIdentity ? `SET IDENTITY_INSERT ${alvo} ON;` : ""}
         INSERT INTO ${alvo} (${lista}) SELECT ${lista} FROM [${snapshot}].${alvo};
         ${temIdentity ? `SET IDENTITY_INSERT ${alvo} OFF;` : ""}`
      );
      const dif = (
        await db.request().query<{ a: number; b: number }>(
          `SELECT (SELECT COUNT(*) FROM (SELECT ${lista} FROM ${alvo} EXCEPT SELECT ${lista} FROM [${snapshot}].${alvo}) x) AS a,
                  (SELECT COUNT(*) FROM (SELECT ${lista} FROM [${snapshot}].${alvo} EXCEPT SELECT ${lista} FROM ${alvo}) y) AS b`
        )
      ).recordset[0];
      if (Number(dif.a) !== 0 || Number(dif.b) !== 0) throw new Error(`Copia de ${alvo} difere linha a linha (${dif.a}/${dif.b}).`);
    }
    log("7 tabelas copiadas; EXCEPT nos dois sentidos = 0 diferencas em todas.");

    // ------------------------------------------------------------ 6. reconciliacao
    const invAplicPiloto = await inventario(db, "aplicavel");
    const invAplicSnap = await inventario(snapLeitura, "aplicavel");
    const execucao = `copia-${carimbo}`;
    const porDestino = new Map(invAplicSnap.itens.map((i) => [i.destino, i]));
    let todas = true;
    for (const i of invAplicPiloto.itens) {
      const o = porDestino.get(i.destino)!;
      const bate = o.linhas === i.linhas && o.hash === i.hash;
      todas = todas && bate;
      await db
        .request()
        .input("e", execucao)
        .input("d", i.destino)
        .input("lo", o.linhas)
        .input("ld", i.linhas)
        .input("ho", o.hash)
        .input("hd", i.hash)
        .input("b", bate ? 1 : 0)
        .batch(
          `INSERT INTO piloto.reconciliacao_copia (execucao_id, destino, linhas_origem, linhas_destino, hash_origem, hash_destino, bate)
           VALUES (@e, @d, @lo, @ld, @ho, @hd, @b);`
        );
      log(`  ${i.destino.padEnd(36)} ${String(o.linhas).padStart(5)} -> ${String(i.linhas).padStart(5)} ${bate ? "RECONCILIADA" : "DIVERGENTE"}`);
    }
    if (!todas || invAplicPiloto.inventarioHash !== invAplicSnap.inventarioHash) throw new Error("Reconciliacao snapshot-base -> piloto REPROVADA.");
    log(`reconciliacao: 7/7, inventario aplicavel ${invAplicPiloto.inventarioHash.slice(0, 16)}... identico.`);

    // ------------------------------------------------------------ 7. registro
    const invCompletoSnap = await inventario(snapLeitura, "completo");
    const [cob] = (await snapLeitura.request().query<Record<string, unknown>>(SQL_COBERTURA)).recordset;
    const [ledger] = (
      await snapLeitura.request().query<{ sha: string; fim: Date }>(
        "SELECT TOP 1 origem_sha256 AS sha, concluida_em AS fim FROM app.migracao_dados_execucao WHERE status = N'CONCLUIDA' ORDER BY concluida_em DESC"
      )
    ).recordset;
    const dataCorte = new Date(`${String(cob.dataCorte)}Z`);
    const coletadoEm = ledger.fim instanceof Date ? ledger.fim : new Date(`${String(ledger.fim)}Z`);
    const cobertura = {
      runs: Number(cob.runs),
      runMaisRecente: cob.runMaisRecente ? String(cob.runMaisRecente) : null,
      entidadesDistintas: Number(cob.entidadesDistintas),
      entidadesUltimoRun: Number(cob.entidadesUltimoRun),
      evidenciasTotais: Number(cob.evidenciasTotais),
      evidenciasUltimoRun: Number(cob.evidenciasUltimoRun),
      cadastrosTotais: Number(cob.cadastrosTotais),
      revisoesLegado: Number(cob.revisoesLegado),
      revisoesLegadoComRevisor: Number(cob.revisoesLegadoComRevisor),
      limitacoes: limitacoesDoSnapshot()
    };
    await db
      .request()
      .input("id", snapshotId)
      .input("banco", snapshot)
      .input("inst", "MVPCERTIDOES")
      .input(
        "orig",
        "data/app.sqlite do servico :8081 (commit a4a27f7) -> carga de laboratorio PRD-03 em mvp_certidoes_ensaio_vazio " +
          "(2026-09-23, 14/14 reconciliadas) -> backup COPY_ONLY -> snapshot-base READ_ONLY"
      )
      .input("sha", ledger.sha)
      .input("corte", dataCorte)
      .input("col", coletadoEm)
      .input("hc", invCompletoSnap.inventarioHash)
      .input("ha", invAplicSnap.inventarioHash)
      .input("ij", JSON.stringify({ completo: invCompletoSnap.itens, aplicavel: invAplicSnap.itens }))
      .input("cj", JSON.stringify(cobertura))
      .input("por", `${process.env.USERDOMAIN ?? ""}\\${process.env.USERNAME ?? "migrador"}`)
      .batch(
        `INSERT INTO piloto.snapshot_registro (snapshot_id, banco_snapshot, instancia, origem_logica, origem_sha256, data_corte_dados,
           coletado_em, inventario_hash_completo, inventario_hash_aplicavel, inventario_json, cobertura_json, registrado_por)
         VALUES (@id, @banco, @inst, @orig, @sha, @corte, @col, @hc, @ha, @ij, @cj, @por);`
      );
    log(`snapshot ${snapshotId} registrado: dados ate ${dataCorte.toISOString()}, coletado em ${coletadoEm.toISOString()}.`);

    const relatorio = {
      geradoEm: new Date().toISOString(),
      bancoPiloto: piloto,
      snapshotBase: snapshot,
      snapshotId,
      migrations: migs,
      reconciliacao: { execucao, tabelas: invAplicPiloto.itens.length, todasReconciliadas: todas, inventarioHashAplicavel: invAplicPiloto.inventarioHash },
      inventarioHashCompleto: invCompletoSnap.inventarioHash,
      dataCorteDados: dataCorte.toISOString(),
      coletadoEm: coletadoEm.toISOString(),
      cobertura
    };
    fs.writeFileSync(path.join(evid, `banco-piloto-${carimbo}.json`), JSON.stringify(relatorio, null, 2));
    console.log(`MANIFESTO_SNAPSHOT=${JSON.stringify({
      snapshotId,
      snapshotBanco: snapshot,
      snapshotDataCorte: dataCorte.toISOString(),
      snapshotColetadoEm: coletadoEm.toISOString(),
      inventarioHashAplicavel: invAplicSnap.inventarioHash
    })}`);
  } finally {
    await snapLeitura.close();
    await db.close();
    await master.close();
  }
}

main().catch((erro: unknown) => {
  console.error(`[banco-piloto] ERRO: ${erro instanceof Error ? erro.message : String(erro)}`);
  process.exitCode = 1;
});
