/**
 * FASE 4 — VOLUMETRIA GLOBAL antes de gerar as abas detalhadas.
 *
 * ## Por que isto vem ANTES do Excel
 *
 * A rodada anterior mediu 2.489 vinculos e 6.481 julgamentos numa amostra de 50
 * `cod_pessoa`. Extrapolar isso para o universo seria erro grosseiro: a amostra
 * nao e aleatoria (sao os 50 menores `cod_pessoa`) e a distribuicao de processos
 * por pessoa e fortemente assimetrica. Aqui os totais sao POPULACIONAIS,
 * medidos com `COUNT_BIG` sobre o universo de CNPJs.
 *
 * Serve para tres decisoes concretas:
 *   1. saber se alguma aba passa do limite do Excel (1.048.576 linhas) e precisa
 *      ser dividida em partes numeradas;
 *   2. medir a AMBIGUIDADE do relacionamento por protocolo antes de us&aacute;-lo;
 *   3. dar ao Resumo numeros reais em vez de estimativas.
 *
 * SEGURANCA: somente agregados. Nenhum CNPJ, nome, processo ou protocolo e lido
 * para memoria ou impresso. Toda consulta passa por `executeReadOnlyQuery`.
 *
 * Uso: npm run saneamento:volumetria:cnpjs
 */

import fs from "node:fs";
import path from "node:path";
import { closeSqlPool, executeReadOnlyQuery } from "../../src/server/db/sqlServer";
import { env } from "../../src/server/config/env";

/** Limite de linhas de uma planilha do Excel (inclui cabecalho). */
const LIMITE_EXCEL = 1_048_576;

/**
 * Universo de `cod_pessoa` com documento nao vazio em `pessoa_juridica`.
 * Reutilizado por todas as medicoes, como CTE, para nao repetir criterio.
 */
const CTE_UNIVERSO = `
  WITH universo AS (
    SELECT pj.cod_pessoa, LTRIM(RTRIM(pj.cnpj)) AS documento
      FROM comum.pessoa_juridica pj
     WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(pj.cnpj)) <> ''
  )`;

async function medir(rotulo: string, sql: string): Promise<{ rotulo: string; valor: number }> {
  const linhas = await executeReadOnlyQuery<{ total: number | string }>(sql);
  const valor = Number(linhas[0]?.total ?? 0);
  return { rotulo, valor };
}

async function main(): Promise<void> {
  const medidas: Array<{ rotulo: string; valor: number }> = [];
  const inicio = Date.now();

  // --- Cadastros e documentos -----------------------------------------------
  medidas.push(
    await medir(
      "cadastros_pessoa_com_documento",
      `${CTE_UNIVERSO} SELECT COUNT_BIG(*) AS total FROM universo`
    )
  );
  medidas.push(
    await medir(
      "documentos_distintos_brutos",
      `${CTE_UNIVERSO} SELECT COUNT_BIG(DISTINCT documento) AS total FROM universo`
    )
  );

  // --- Vinculos pessoa-processo (aba Processos_Por_CNPJ) --------------------
  medidas.push(
    await medir(
      "vinculos_pessoa_processo",
      `${CTE_UNIVERSO}
       SELECT COUNT_BIG(*) AS total
         FROM universo u
         JOIN etce.interessado_processo ip ON ip.cod_pessoa = u.cod_pessoa`
    )
  );
  medidas.push(
    await medir(
      "processos_distintos_vinculados",
      `${CTE_UNIVERSO}
       SELECT COUNT_BIG(DISTINCT ip.cod_processo) AS total
         FROM universo u
         JOIN etce.interessado_processo ip ON ip.cod_pessoa = u.cod_pessoa`
    )
  );
  medidas.push(
    await medir(
      "documentos_com_processo_localizado",
      `${CTE_UNIVERSO}
       SELECT COUNT_BIG(DISTINCT u.documento) AS total
         FROM universo u
         JOIN etce.interessado_processo ip ON ip.cod_pessoa = u.cod_pessoa`
    )
  );

  // --- Julgamentos (aba Julgamentos_Por_CNPJ) ------------------------------
  // ATENCAO: este e o numero que decide se a aba cabe no Excel.
  medidas.push(
    await medir(
      "julgamentos_via_protocolo",
      `${CTE_UNIVERSO}
       SELECT COUNT_BIG(*) AS total
         FROM universo u
         JOIN etce.interessado_processo ip ON ip.cod_pessoa = u.cod_pessoa
         JOIN etce.processo pr ON pr.cod = ip.cod_processo
         JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod_protocolo = pr.cod_protocolo
         JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod`
    )
  );
  medidas.push(
    await medir(
      "documentos_com_julgamento_localizado",
      `${CTE_UNIVERSO}
       SELECT COUNT_BIG(DISTINCT u.documento) AS total
         FROM universo u
         JOIN etce.interessado_processo ip ON ip.cod_pessoa = u.cod_pessoa
         JOIN etce.processo pr ON pr.cod = ip.cod_processo
         JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod_protocolo = pr.cod_protocolo
         JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod`
    )
  );

  // --- Consolidacao (aba Consolidacoes_Por_CNPJ) ---------------------------
  // Duas medidas, porque sao GRANULARIDADES DIFERENTES e confundi-las produz
  // projecao de aba errada:
  //   - `associacoes_consolidacao_pessoa_grupo`: pares (pessoa, grupo). E o que
  //     interessa conceitualmente ("quantas pessoas estao consolidadas");
  //   - `linhas_consolidacao_expandidas`: o que o repositorio de fato DEVOLVE,
  //     porque o lado do principal e expandido por ITEM substituido. Um principal
  //     de um grupo com 200 substituidos gera 200 linhas, nao 1.
  // A projecao da aba precisa usar a SEGUNDA.
  medidas.push(
    await medir(
      "associacoes_consolidacao_pessoa_grupo",
      `${CTE_UNIVERSO} SELECT COUNT_BIG(*) AS total FROM (
         SELECT u.cod_pessoa, cp.cod
           FROM universo u
           JOIN comum.tConsolidacaoPessoa cp ON cp.cod_pessoa_principal = u.cod_pessoa
         UNION ALL
         SELECT u.cod_pessoa, cp.cod
           FROM universo u
           JOIN comum.tConsolidacaoPessoaItem cpi ON cpi.cod_pessoa_substituido = u.cod_pessoa
           JOIN comum.tConsolidacaoPessoa cp ON cp.cod = cpi.cod_ConsolidacaoPessoa
       ) AS assoc`
    )
  );
  medidas.push(
    await medir(
      "linhas_consolidacao_expandidas",
      `${CTE_UNIVERSO} SELECT COUNT_BIG(*) AS total FROM (
         SELECT u.cod_pessoa, cp.cod AS grupo, cpi.cod_pessoa_substituido
           FROM universo u
           JOIN comum.tConsolidacaoPessoa cp ON cp.cod_pessoa_principal = u.cod_pessoa
           LEFT JOIN comum.tConsolidacaoPessoaItem cpi ON cpi.cod_ConsolidacaoPessoa = cp.cod
         UNION ALL
         SELECT u.cod_pessoa, cp.cod AS grupo, cpi.cod_pessoa_substituido
           FROM universo u
           JOIN comum.tConsolidacaoPessoaItem cpi ON cpi.cod_pessoa_substituido = u.cod_pessoa
           JOIN comum.tConsolidacaoPessoa cp ON cp.cod = cpi.cod_ConsolidacaoPessoa
       ) AS expandido`
    )
  );

  // --- AMBIGUIDADE do relacionamento por protocolo -------------------------
  // Estas quatro medidas sao a justificativa quantitativa para tratar o join
  // por protocolo como PENDENTE DE HOMOLOGACAO, e nao como FK.
  medidas.push(
    await medir(
      "processos_com_protocolo_nulo",
      "SELECT COUNT_BIG(*) AS total FROM etce.processo WHERE cod_protocolo IS NULL"
    )
  );
  medidas.push(
    await medir(
      "protocolos_compartilhados_por_mais_de_um_processo",
      `SELECT COUNT_BIG(*) AS total FROM (
         SELECT pr.cod_protocolo
           FROM etce.processo pr
          WHERE pr.cod_protocolo IS NOT NULL
          GROUP BY pr.cod_protocolo
         HAVING COUNT_BIG(*) > 1
       ) AS dup`
    )
  );
  medidas.push(
    await medir(
      "processos_com_mais_de_um_item_de_sessao",
      `SELECT COUNT_BIG(*) AS total FROM (
         SELECT pr.cod
           FROM etce.processo pr
           JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod_protocolo = pr.cod_protocolo
          GROUP BY pr.cod
         HAVING COUNT_BIG(*) > 1
       ) AS multi`
    )
  );
  medidas.push(
    await medir(
      "itens_de_sessao_ligados_a_mais_de_um_processo",
      `SELECT COUNT_BIG(*) AS total FROM (
         SELECT rsi.cod
           FROM etce.Resultado_Sessao_Item rsi
           JOIN etce.processo pr ON pr.cod_protocolo = rsi.cod_protocolo
          GROUP BY rsi.cod
         HAVING COUNT_BIG(DISTINCT pr.cod) > 1
       ) AS ambiguos`
    )
  );

  const duracao = Math.round((Date.now() - inicio) / 100) / 10;

  // --- Projecao de abas e necessidade de divisao ----------------------------
  const valor = (rotulo: string) => medidas.find((m) => m.rotulo === rotulo)?.valor ?? 0;
  const projecao = [
    { aba: "CNPJs_Distintos", linhas: valor("documentos_distintos_brutos") },
    { aba: "Cadastros_Por_CNPJ", linhas: valor("cadastros_pessoa_com_documento") },
    { aba: "Processos_Por_CNPJ", linhas: valor("vinculos_pessoa_processo") },
    { aba: "Julgamentos_Por_CNPJ", linhas: valor("julgamentos_via_protocolo") },
    { aba: "Consolidacoes_Por_CNPJ", linhas: valor("linhas_consolidacao_expandidas") }
  ].map((p) => ({
    ...p,
    partes: Math.max(1, Math.ceil((p.linhas + 1) / (LIMITE_EXCEL - 1))),
    precisaDividir: p.linhas + 1 > LIMITE_EXCEL
  }));

  // --- Relatorio (sem identificadores) -------------------------------------
  const linhas: string[] = [];
  linhas.push("# Volumetria global do inventario de CNPJs (Fase 4)");
  linhas.push("");
  linhas.push(`- Banco: \`${env.SQLSERVER_DATABASE}\` — SOMENTE LEITURA`);
  linhas.push(`- Medido em: ${new Date().toISOString()} · duracao ${duracao}s`);
  linhas.push("- Totais POPULACIONAIS com `COUNT_BIG`. **Nao** ha extrapolacao de amostra.");
  linhas.push("- Somente agregados: nenhum CNPJ, nome, processo ou protocolo foi lido.");
  linhas.push("");
  linhas.push("## Totais");
  linhas.push("");
  linhas.push("| medida | valor |");
  linhas.push("|---|---|");
  for (const m of medidas) linhas.push(`| \`${m.rotulo}\` | ${m.valor.toLocaleString("pt-BR")} |`);
  linhas.push("");
  linhas.push("## Projecao das abas e limite do Excel");
  linhas.push("");
  linhas.push(`Limite por planilha: ${LIMITE_EXCEL.toLocaleString("pt-BR")} linhas (inclui cabecalho).`);
  linhas.push("");
  linhas.push("| aba | linhas de dados | partes | precisa dividir |");
  linhas.push("|---|---|---|---|");
  for (const p of projecao) {
    linhas.push(
      `| ${p.aba} | ${p.linhas.toLocaleString("pt-BR")} | ${p.partes} | ${p.precisaDividir ? "**SIM**" : "nao"} |`
    );
  }
  linhas.push("");
  linhas.push("## Ambiguidade do relacionamento processo -> julgamento");
  linhas.push("");
  linhas.push(
    "O caminho e `processo.cod_protocolo = Resultado_Sessao_Item.cod_protocolo`. NAO existe FK. " +
      "As medidas abaixo quantificam o risco desse join:"
  );
  linhas.push("");
  linhas.push(`- processos com \`cod_protocolo\` **nulo**: ${valor("processos_com_protocolo_nulo").toLocaleString("pt-BR")}`);
  linhas.push(
    `- protocolos compartilhados por **mais de um processo**: ${valor("protocolos_compartilhados_por_mais_de_um_processo").toLocaleString("pt-BR")}`
  );
  linhas.push(
    `- processos ligados a **mais de um item de sessao**: ${valor("processos_com_mais_de_um_item_de_sessao").toLocaleString("pt-BR")}`
  );
  linhas.push(
    `- itens de sessao ligados a **mais de um processo** (AMBIGUIDADE REAL): ${valor("itens_de_sessao_ligados_a_mais_de_um_processo").toLocaleString("pt-BR")}`
  );
  linhas.push("");
  linhas.push(
    "Interpretacao: itens ligados a mais de um processo significam que o julgamento **nao** " +
      "pode ser atribuido a um unico processo apenas pelo protocolo. Esses casos devem sair " +
      "marcados como `DADO CONFLITANTE`, gerar pendencia de qualidade e **nunca** ser " +
      "consolidados como julgamento definitivo do processo."
  );
  linhas.push("");

  const destino = path.resolve(process.cwd(), "docs", "saneamento", "VOLUMETRIA_INVENTARIO_CNPJ.md");
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, `${linhas.join("\n")}\n`, "utf8");

  // Console: SOMENTE rotulos e totais.
  for (const m of medidas) console.info(`[volumetria] ${m.rotulo}=${m.valor}`);
  for (const p of projecao) {
    console.info(`[volumetria] aba ${p.aba}: ${p.linhas} linha(s), ${p.partes} parte(s)${p.precisaDividir ? " DIVIDIR" : ""}`);
  }
  console.info(`[volumetria] duracao=${duracao}s`);
  console.info(`[volumetria] relatorio=${path.relative(process.cwd(), destino)}`);
}

main()
  .catch(() => {
    console.error("[volumetria] Falha ao medir a volumetria (detalhe omitido de proposito).");
    process.exitCode = 1;
  })
  .finally(() => closeSqlPool());
