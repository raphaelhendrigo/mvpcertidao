/**
 * INVENTÁRIO de um banco que contém o snapshot real (contagem + hash por tabela).
 *
 *   npx tsx scripts/piloto-real/inventariar-snapshot.ts --banco <nome> [--escopo completo|aplicavel]
 *        [--comparar-livro] [--saida <arquivo.json>]
 *
 * `--comparar-livro` confere cada tabela contra `app.migracao_dados_reconciliacao`
 * do PRÓPRIO banco (existe no banco de ensaio e nas cópias restauradas dele): é
 * o que prova que o conteúdo é o mesmo que a migração de 23/09 reconciliou.
 *
 * SOMENTE LEITURA: só `SELECT` explícito. A saída tem contagens e hashes de
 * TABELA — nunca valor de linha, hash de linha ou `cnpj_hash`.
 */

import fs from "node:fs";
import {
  itemDoInventario,
  montarInventario,
  sqlLeituraTabela,
  tabelasDoInventario,
  type ItemInventario
} from "../../src/server/domain/pilotoReal/inventarioSnapshot";
import type { ValorLido } from "../../src/server/db/appDb/migracaoDados/reconciliacao";
import { argumento, conectar, exigirNomeDeBanco, identidade, temFlag } from "./lib/sqlLocal";

async function main(): Promise<void> {
  const banco = exigirNomeDeBanco(argumento("banco") ?? "");
  const escopo = (argumento("escopo") ?? "completo") as "completo" | "aplicavel";
  const saida = argumento("saida");

  const pool = await conectar(banco, "inventario");
  try {
    const id = await identidade(pool);
    const itens: ItemInventario[] = [];
    for (const t of tabelasDoInventario(escopo)) {
      const r = await pool.request().query<Record<string, ValorLido>>(sqlLeituraTabela(t));
      itens.push(itemDoInventario(t, r.recordset));
    }
    const inventario = montarInventario(escopo, itens);

    let livro: { execucao: string | null; tabelas: number; divergencias: string[] } | null = null;
    if (temFlag("comparar-livro")) {
      const ex = await pool
        .request()
        .query<{ execucao_id: string }>(
          "SELECT TOP 1 execucao_id FROM app.migracao_dados_execucao WHERE status = N'CONCLUIDA' ORDER BY concluida_em DESC"
        );
      const execucao = ex.recordset[0]?.execucao_id ?? null;
      const divergencias: string[] = [];
      let tabelas = 0;
      if (execucao) {
        const rec = await pool
          .request()
          .input("e", execucao)
          .query<{ destino: string; linhas_destino: number; hash_destino: string }>(
            "SELECT destino, linhas_destino, hash_destino FROM app.migracao_dados_reconciliacao WHERE execucao_id = @e"
          );
        const porDestino = new Map(rec.recordset.map((l) => [l.destino, l]));
        for (const item of inventario.itens) {
          const l = porDestino.get(item.destino);
          if (!l) continue;
          tabelas += 1;
          if (Number(l.linhas_destino) !== item.linhas) divergencias.push(`${item.destino}: contagem`);
          else if (l.hash_destino !== item.hash) divergencias.push(`${item.destino}: hash`);
        }
      } else {
        divergencias.push("livro de migracao ausente neste banco");
      }
      livro = { execucao, tabelas, divergencias };
    }

    const relatorio = {
      geradoEm: new Date().toISOString(),
      banco: id.banco,
      instancia: id.instancia,
      identidade: { login: id.login, sysadmin: id.sysadmin },
      ...inventario,
      livro
    };

    for (const i of inventario.itens) {
      console.log(`${i.destino.padEnd(36)} linhas=${String(i.linhas).padStart(5)} hash=${i.hash.slice(0, 16)}…`);
    }
    console.log(`TOTAL_LINHAS=${inventario.totalLinhas}`);
    console.log(`INVENTARIO_HASH=${inventario.inventarioHash}`);
    if (livro) {
      console.log(
        `LIVRO execucao=${livro.execucao ?? "-"} tabelas_conferidas=${livro.tabelas} divergencias=${livro.divergencias.length}` +
          (livro.divergencias.length ? ` [${livro.divergencias.join("; ")}]` : "")
      );
      if (livro.divergencias.length > 0) process.exitCode = 2;
    }
    if (saida) fs.writeFileSync(saida, JSON.stringify(relatorio, null, 2));
  } finally {
    await pool.close();
  }
}

main().catch((erro: unknown) => {
  console.error(`ERRO: ${erro instanceof Error ? erro.message : String(erro)}`);
  process.exitCode = 1;
});
