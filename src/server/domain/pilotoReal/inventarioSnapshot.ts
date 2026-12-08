/**
 * INVENTÁRIO DO SNAPSHOT REAL — contagem e hash canônico por tabela.
 *
 * O piloto real roda sobre uma CÓPIA do banco de ensaio que recebeu o snapshot
 * de `data/app.sqlite`. "É a mesma cópia" não pode ser uma afirmação de
 * confiança: é um hash. Este módulo reaproveita EXATAMENTE o normalizador da
 * migração (`reconciliacao.ts` + `planoDeMigracao.ts`), para que o hash de uma
 * tabela aqui seja o mesmo número gravado no livro da migração
 * (`app.migracao_dados_reconciliacao.hash_destino`). Um normalizador próprio
 * produziria hashes diferentes para o mesmo conteúdo e a comparação com o livro
 * não provaria nada.
 *
 * Módulo PURO: recebe linhas já lidas e devolve hashes. Quem lê é o chamador,
 * com a identidade certa (migrador na criação; leitor do snapshot no job).
 *
 * O QUE ISTO NÃO EXPÕE: só contagem e hash de tabela. Nenhum valor de linha,
 * nenhum hash de linha e nenhum `cnpj_hash` sai daqui.
 */

import { createHash } from "node:crypto";
import {
  destinoQualificado,
  planoEmOrdem,
  type ColunaPlano,
  type TabelaPlano
} from "../../db/appDb/migracaoDados/planoDeMigracao";
import { hashLinha, hashTabela, type ValorLido } from "../../db/appDb/migracaoDados/reconciliacao";

/**
 * Tabelas APLICÁVEIS ao piloto: as que sustentam casos e evidências.
 *
 * Ficam DE FORA, de propósito (minimização):
 *   - `users`         — traz o hash bcrypt da conta do serviço antigo;
 *   - `audit_logs`    — traz IP e nome de usuário de quem usou o serviço;
 *   - `query_history` — traz o que cada pessoa consultou;
 *   - `rule_versions`, `incidents`, `feedback`, `suggestions` — não sustentam caso.
 * Elas continuam no snapshot-base (imutável) e entram no inventário COMPLETO,
 * mas não são copiadas para o banco de trabalho do piloto nem lidas pelo job.
 */
export const TABELAS_APLICAVEIS_PILOTO = [
  "saneamento_runs",
  "saneamento_metrics",
  "saneamento_evidencias",
  "saneamento_revisao_manual",
  "saneamento_feedback_validacao",
  "saneamento_pj_canonica",
  "saneamento_pj_alias"
] as const;

export type TabelaAplicavel = (typeof TABELAS_APLICAVEIS_PILOTO)[number];

/**
 * Colunas usadas no hash de uma tabela do snapshot.
 *
 * As colunas `opcionalNaOrigem` (hoje só `users.ativo` e
 * `users.deve_trocar_senha`) ficam FORA: a origem real (`a4a27f7`) não as tinha,
 * e o livro da migração hasheou sem elas. Incluí-las faria toda comparação com
 * o livro acusar divergência falsa em `users`.
 */
export function colunasDoInventario(t: TabelaPlano): ColunaPlano[] {
  return t.colunas.filter((c) => !c.opcionalNaOrigem);
}

/** Plano das tabelas do inventário, em ordem de carga. */
export function tabelasDoInventario(escopo: "completo" | "aplicavel"): TabelaPlano[] {
  const todas = planoEmOrdem();
  if (escopo === "completo") return todas;
  return todas.filter((t) => (TABELAS_APLICAVEIS_PILOTO as readonly string[]).includes(t.origem));
}

/** SELECT explícito (nunca `SELECT *`) das colunas do inventário, ordenado pela chave. */
export function sqlLeituraTabela(t: TabelaPlano): string {
  const colunas = colunasDoInventario(t).map((c) => `[${c.destino}]`).join(", ");
  return `SELECT ${colunas} FROM [${t.destinoSchema}].[${t.destinoTabela}] ORDER BY [${t.chave.coluna}]`;
}

export type ItemInventario = {
  /** Nome qualificado no SQL Server, ex.: `dq.saneamento_evidencias`. */
  destino: string;
  origem: string;
  linhas: number;
  /** SHA-256 canônico da tabela (mesmo algoritmo do livro da migração). */
  hash: string;
};

export type Inventario = {
  escopo: "completo" | "aplicavel";
  itens: ItemInventario[];
  totalLinhas: number;
  /** Hash do inventário inteiro: muda se qualquer tabela mudar. */
  inventarioHash: string;
};

/** Hash de uma tabela a partir das linhas lidas do SQL Server. */
export function itemDoInventario(t: TabelaPlano, linhas: ReadonlyArray<Record<string, ValorLido>>): ItemInventario {
  const colunas = colunasDoInventario(t);
  const hashes = linhas.map((l) => hashLinha(l, colunas, "destino"));
  return { destino: destinoQualificado(t), origem: t.origem, linhas: linhas.length, hash: hashTabela(hashes) };
}

/**
 * Hash do inventário: SHA-256 das linhas `destino:linhas:hash`, ordenadas pelo
 * nome da tabela. Ordenar pelo nome (e não pela ordem de leitura) torna o valor
 * independente de quem leu primeiro.
 */
export function hashDoInventario(itens: readonly ItemInventario[]): string {
  const linhas = [...itens]
    .sort((a, b) => a.destino.localeCompare(b.destino))
    .map((i) => `${i.destino}:${i.linhas}:${i.hash}`);
  return createHash("sha256").update(linhas.join("\n"), "utf8").digest("hex");
}

export function montarInventario(escopo: "completo" | "aplicavel", itens: readonly ItemInventario[]): Inventario {
  return {
    escopo,
    itens: [...itens].sort((a, b) => a.destino.localeCompare(b.destino)),
    totalLinhas: itens.reduce((s, i) => s + i.linhas, 0),
    inventarioHash: hashDoInventario(itens)
  };
}

export type DivergenciaInventario = { destino: string; motivo: string };

/**
 * Compara dois inventários tabela a tabela. Lista vazia = idênticos.
 *
 * Devolve a divergência por NOME de tabela e tipo (contagem ou conteúdo), nunca
 * o valor. É o que sai no relatório e no log.
 */
export function compararInventarios(a: Inventario, b: Inventario): DivergenciaInventario[] {
  const d: DivergenciaInventario[] = [];
  const mapaB = new Map(b.itens.map((i) => [i.destino, i]));
  for (const ia of a.itens) {
    const ib = mapaB.get(ia.destino);
    if (!ib) {
      d.push({ destino: ia.destino, motivo: "tabela ausente no segundo inventario" });
      continue;
    }
    if (ia.linhas !== ib.linhas) d.push({ destino: ia.destino, motivo: `contagem ${ia.linhas} x ${ib.linhas}` });
    else if (ia.hash !== ib.hash) d.push({ destino: ia.destino, motivo: "conteudo difere (hash)" });
    mapaB.delete(ia.destino);
  }
  for (const resto of mapaB.keys()) d.push({ destino: resto, motivo: "tabela ausente no primeiro inventario" });
  return d;
}
