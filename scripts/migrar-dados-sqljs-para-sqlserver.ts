/**
 * CLI DA MIGRAÇÃO DE DADOS sql.js → SQL Server (PRD-03).
 *
 *   npm run migracao:dados -- --origem data/app.sqlite --destino mvp_certidoes_lab --modo dry-run
 *   npm run migracao:dados -- --origem <snapshot> --destino <db> --modo laboratorio --confirmo laboratorio
 *   npm run migracao:dados -- --origem <snapshot> --destino <db> --modo corte --confirmo <db>
 *
 * IDENTIDADE: este script é o MIGRATOR, não o runtime. Ele chama
 * `usarModoMigrator()` porque a carga precisa de `IDENTITY_INSERT` e `DBCC
 * CHECKIDENT` — privilégios que o runtime não tem e não deve ter. O servidor
 * HTTP recusa iniciar em modo migrator, então os dois papéis não se confundem.
 *
 * NADA AQUI TEM PADRÃO. Sem `--origem`, `--destino` e `--modo` o script
 * RECUSA. Ver `validarOpcoes`.
 */

import { PLANO_DE_MIGRACAO, SOMENTE_DESTINO } from "../src/server/db/appDb/migracaoDados/planoDeMigracao";
import { abrirOrigem } from "../src/server/db/appDb/migracaoDados/fonteSqlJs";
import { migrarDados, type ModoMigracao } from "../src/server/db/appDb/migracaoDados/migradorDados";
import {
  closeAppDbPool,
  createSqlServerProvider,
  usarModoMigrator
} from "../src/server/db/appDb/sqlServerProvider";

function arg(nome: string): string | undefined {
  const i = process.argv.indexOf(`--${nome}`);
  if (i < 0) return undefined;
  const v = process.argv[i + 1];
  return v && !v.startsWith("--") ? v : "";
}

/**
 * HIGH-WATER MARK do IDENTITY, lido de `sqlite_sequence`.
 *
 * Por que importa: `rule_versions` tem 1 linha, mas `sqlite_sequence` marca
 * 178 — 177 linhas foram apagadas em algum momento. Reseedar o IDENTITY do
 * destino por `MAX(id) = 1` faria a aplicacao REUSAR os ids de 2 a 178. Numa
 * tabela comum isso seria so feio; na trilha de auditoria, id reutilizado
 * sugere adulteracao. Lemos o high-water mark e reseedamos por ele.
 */
async function lerHighWaterMarksAsync(caminho: string): Promise<Record<string, number>> {
  const fonte = await abrirOrigem(caminho);
  try {
    if (!fonte.tabelaExiste("sqlite_sequence")) return {};
    const linhas = fonte.lerLote("sqlite_sequence", ["name", "seq"], "name", null, 10000);
    const marks: Record<string, number> = {};
    for (const l of linhas) marks[String(l.name)] = Number(l.seq);
    return marks;
  } finally {
    fonte.fechar();
  }
}

function imprimirPlano(): void {
  console.log("PLANO DE MIGRACAO (origem -> destino)");
  console.log("-".repeat(96));
  console.log(
    `${"ORDEM".padEnd(6)}${"ORIGEM (sql.js)".padEnd(34)}${"DESTINO (SQL Server)".padEnd(40)}COLS  CHAVE`
  );
  for (const t of [...PLANO_DE_MIGRACAO].sort((a, b) => a.ordem - b.ordem)) {
    console.log(
      `${String(t.ordem).padEnd(6)}${t.origem.padEnd(34)}` +
        `${`${t.destinoSchema}.${t.destinoTabela}`.padEnd(40)}` +
        `${String(t.colunas.length).padEnd(6)}${t.chave.tipo}:${t.chave.coluna}`
    );
    for (const nt of t.naoTransportadas) {
      console.log(`${" ".repeat(6)}  ! coluna de destino NAO preenchida: ${nt.coluna} — ${nt.motivo}`);
    }
  }
  console.log("-".repeat(96));
  console.log(`SOMENTE NO DESTINO (sem origem no sql.js): ${SOMENTE_DESTINO.join(", ")}`);
}

async function main(): Promise<void> {
  if (process.argv.includes("--plano")) {
    imprimirPlano();
    return;
  }

  const modo = arg("modo") as ModoMigracao | undefined;
  const origem = arg("origem");
  const destino = arg("destino");
  const confirmacao = arg("confirmo");
  const execucaoId = arg("execucao");
  const tamanhoLote = arg("lote") ? Number(arg("lote")) : undefined;

  console.log("=".repeat(96));
  console.log("MIGRACAO DE DADOS sql.js -> SQL Server (PRD-03)");
  console.log(`  origem : ${origem ?? "(NAO INFORMADA)"}`);
  console.log(`  destino: ${destino ?? "(NAO INFORMADO)"}`);
  console.log(`  modo   : ${modo ?? "(NAO INFORMADO)"}`);
  console.log("=".repeat(96));

  // MODO MIGRATOR EM TODOS OS MODOS, INCLUSIVE dry-run.
  //
  // A primeira versão disto liberava o migrator só na escrita, achando que o
  // dry-run, por não gravar, poderia entrar como runtime. Não pode: o dry-run
  // LÊ o destino para reconciliar, e a verificação de runtime recusa
  // identidade sysadmin/db_owner (ADR-020 Fase 6). Enquanto o bloqueio B-01
  // existir, a única identidade disponível nesta máquina é justamente essa —
  // então o dry-run ficava impossível de rodar, que é o oposto do que se quer:
  // ele é a ferramenta que se usa ANTES de ter conta dedicada.
  //
  // O que `usarModoMigrator()` faz é dizer qual IDENTIDADE é aceitável. Não
  // concede escrita nenhuma. A garantia de que o dry-run não grava vem do
  // caminho de código (`migrarDados` retorna antes da carga) e está provada
  // contra SQL Server real no cenário 10 do `npm run migracao:ensaio`.
  usarModoMigrator();

  const provider = await createSqlServerProvider();
  const fonte = origem ? await abrirOrigem(origem) : null;

  try {
    if (!fonte) {
      // `migrarDados` recusa com a mensagem completa; chamamos mesmo assim
      // para que a validação viva num lugar só.
      await migrarDados(provider, {} as never, { origem, destino, modo, confirmacao });
      return;
    }

    const hwm = await lerHighWaterMarksAsync(origem as string);
    const r = await migrarDados(
      provider,
      fonte,
      { origem, destino, modo, confirmacao, execucaoId, tamanhoLote },
      hwm
    );

    console.log("");
    console.log(`EXECUCAO   : ${r.execucaoId}`);
    console.log(`DESTINO    : ${r.destinoDatabase}`);
    console.log(`PRINCIPAL  : ${r.principalEfetivo}`);
    console.log(`ORIGEM     : ${r.origem.caminho}`);
    console.log(`  bytes    : ${r.origem.bytes}`);
    console.log(`  sha256   : ${r.origem.sha256}`);
    console.log(`  integrid.: ${r.origem.integridade}`);
    console.log(
      `  lock     : ${r.origem.lock ? `pid ${r.origem.lock.pid} (vivo=${r.origem.lock.pidVivo})` : "(nenhum)"}`
    );

    const cl = r.classificacaoOrigem;
    console.log("");
    console.log("TABELAS DA ORIGEM (sqlite_master, sem sqlite_*)");
    for (const t of cl.migradas) console.log(`  MIGRADA        ${t.tabela.padEnd(34)}${String(t.linhas).padStart(7)}`);
    for (const t of cl.excluidas) {
      console.log(`  EXCLUIDA       ${t.tabela.padEnd(34)}${String(t.linhas).padStart(7)}  ${t.motivo}`);
    }
    for (const t of cl.exigemRegra) {
      console.log(`  EXIGE REGRA    ${t.tabela.padEnd(34)}${String(t.linhas).padStart(7)}  ${t.motivo}`);
    }

    console.log("");
    console.log("CARGA");
    console.log("-".repeat(96));
    console.log(
      `${"ORIGEM".padEnd(34)}${"DESTINO".padEnd(40)}${"LINHAS".padStart(8)}${"INSER.".padStart(8)}${"JA LA".padStart(7)}`
    );
    for (const t of r.tabelas) {
      console.log(
        `${t.origem.padEnd(34)}${t.destino.padEnd(40)}` +
          `${String(t.linhasOrigem).padStart(8)}${String(t.linhasInseridas).padStart(8)}${String(t.linhasJaPresentes).padStart(7)}`
      );
    }

    console.log("");
    console.log("RECONCILIACAO (hash SHA-256 canonico por tabela; NAO contem dado)");
    console.log("-".repeat(96));
    console.log(
      `${"TABELA".padEnd(34)}${"ORI".padStart(6)}${"DST".padStart(6)}  ${"CONT".padEnd(5)}${"HASH".padEnd(6)}HASH ORIGEM (12)`
    );
    for (const c of r.reconciliacao) {
      console.log(
        `${c.tabela.padEnd(34)}${String(c.linhasOrigem).padStart(6)}${String(c.linhasDestino).padStart(6)}  ` +
          `${(c.contagemBate ? "ok" : "DIFF").padEnd(5)}${(c.hashBate ? "ok" : "DIFF").padEnd(6)}${c.hashOrigem.slice(0, 12)}`
      );
      if (!c.hashBate && c.soNaOrigem.length > 0) {
        console.log(`${" ".repeat(34)}  so na origem (hash): ${c.soNaOrigem.slice(0, 3).join(", ")}`);
      }
      if (!c.hashBate && c.soNoDestino.length > 0) {
        console.log(`${" ".repeat(34)}  so no destino (hash): ${c.soNoDestino.slice(0, 3).join(", ")}`);
      }
    }

    if (r.projecaoPrincipal.length > 0) {
      console.log("");
      console.log("PROJECAO DE PRINCIPAL (ADR-022) — origem_user_id -> app.users.id");
      for (const m of r.projecaoPrincipal) {
        console.log(`  sqljs:${m.origemUserId} -> app.users.id=${m.userId} (${m.username})`);
      }
    }

    if (r.avisos.length > 0) {
      console.log("");
      console.log("AVISOS");
      for (const a of r.avisos) console.log(`  - ${a}`);
    }

    console.log("");
    if (r.modo === "dry-run") {
      // No dry-run `ok` diz só que a ORIGEM passou nas validações. Não há carga,
      // então "reconciliado" seria falso: o destino é apenas comparado.
      const divergentes = r.reconciliacao.filter((c) => !c.contagemBate || !c.hashBate).length;
      console.log(
        `RESULTADO: PREVIA VALIDA (origem aprovada nas validacoes). Destino comparado: ` +
          `${divergentes} de ${r.reconciliacao.length} tabela(s) diferem da origem ` +
          "(esperado em destino vazio; NAO e reconciliacao)."
      );
      console.log("MODO dry-run: NADA foi gravado no destino.");
    } else {
      console.log(r.ok ? "RESULTADO: RECONCILIADO." : "RESULTADO: DIVERGENTE.");
    }
  } finally {
    fonte?.fechar();
    await closeAppDbPool();
  }
}

main().catch((erro: unknown) => {
  console.error("");
  console.error(`[migracao] RECUSADA/FALHOU: ${erro instanceof Error ? erro.message : String(erro)}`);
  process.exitCode = 1;
});
