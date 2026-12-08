/**
 * LEITURA DA ORIGEM (`data/app.sqlite`) PARA A MIGRAÇÃO.
 *
 * SOMENTE LEITURA, e de propósito separada do `sqljsProvider` do runtime: o
 * provider adquire o LOCK DE ESCRITA (AF-13b). Um migrador que tomasse o lock
 * competiria com a aplicação no ar — ou, pior, conseguiria tomá-lo e faria a
 * aplicação falhar no meio da janela.
 *
 * Aqui o arquivo é lido como BYTES e aberto numa cópia em memória. A aplicação
 * continua rodando e não percebe nada.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import initSqlJs, { type Database } from "sql.js";
import { AppError } from "../../../utils/errors";
import type { ValorOrigem } from "./conversores";

export type EstadoDaOrigem = {
  caminho: string;
  bytes: number;
  sha256: string;
  integridade: string;
  /** Lock de escrita ativo, se houver — o sinal de que a base está VIVA. */
  lock: { pid: number; host: string; label: string; acquiredAt: string; pidVivo: boolean } | null;
};

/**
 * Inspeciona o arquivo de origem SEM abrir o banco.
 *
 * O `sha256` é a identidade do snapshot: uma execução retomada precisa ser
 * contra o MESMO arquivo. Retomar sobre um arquivo que mudou misturaria dois
 * estados da origem — metade das linhas de antes, metade de depois — e a
 * reconciliação acusaria divergência sem dizer a causa.
 */
export function inspecionarOrigem(caminho: string): EstadoDaOrigem {
  const abs = path.resolve(caminho);
  if (!fs.existsSync(abs)) {
    throw new AppError(`Origem nao encontrada: ${abs}`, 500, "MIGRACAO_ORIGEM_AUSENTE");
  }
  const bytes = fs.readFileSync(abs);
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  let lock: EstadoDaOrigem["lock"] = null;
  const lockPath = `${abs}.writelock`;
  if (fs.existsSync(lockPath)) {
    try {
      const info = JSON.parse(fs.readFileSync(lockPath, "utf8")) as Record<string, unknown>;
      const pid = Number(info.pid);
      let pidVivo = false;
      try {
        // Sinal 0: não envia nada, só testa se o PID existe e é acessível.
        process.kill(pid, 0);
        pidVivo = true;
      } catch (erro) {
        // EPERM = o processo existe, mas é de outro usuário. Vivo.
        pidVivo = (erro as NodeJS.ErrnoException).code === "EPERM";
      }
      lock = {
        pid,
        host: String(info.host ?? ""),
        label: String(info.label ?? ""),
        acquiredAt: String(info.acquiredAt ?? ""),
        pidVivo
      };
    } catch {
      lock = { pid: -1, host: "", label: "(ilegivel)", acquiredAt: "", pidVivo: false };
    }
  }

  return { caminho: abs, bytes: bytes.byteLength, sha256, integridade: "(nao verificada)", lock };
}

/**
 * GUARDA DE CONGELAMENTO.
 *
 * Migrar a partir de um SQLite que outro processo está ESCREVENDO é o erro
 * clássico desta operação: a leitura sai consistente por tabela e inconsistente
 * entre tabelas (um `audit_log` cujo `user_id` foi criado depois do momento em
 * que `users` foi lida). A contagem bate, a FK bate, e mesmo assim faltam
 * linhas que entraram durante a cópia.
 *
 * Em `dry-run` isto é um AVISO — o objetivo ali é justamente medir a base
 * viva. Em `laboratorio` e `corte` é RECUSA: o operador precisa parar a
 * aplicação ou apontar para um snapshot.
 */
export function assertOrigemCongelada(estado: EstadoDaOrigem, modo: "dry-run" | "laboratorio" | "corte"): string[] {
  const avisos: string[] = [];
  const viva = estado.lock !== null && estado.lock.pidVivo;
  if (!viva) return avisos;

  const desc =
    `A origem esta com LOCK DE ESCRITA ATIVO (pid ${estado.lock?.pid} em ${estado.lock?.host}, ` +
    `desde ${estado.lock?.acquiredAt}). Ha uma aplicacao ESCREVENDO nela.`;

  if (modo === "dry-run") {
    avisos.push(
      `${desc} Em dry-run isto e apenas um aviso: nada sera gravado no destino, e as contagens ` +
        "medidas valem para o instante da leitura."
    );
    return avisos;
  }

  throw new AppError(
    `${desc} Migrar de uma base viva produz uma copia INCONSISTENTE ENTRE TABELAS — a contagem ` +
      "pode bater e ainda assim faltarem linhas gravadas durante a leitura. " +
      "Pare a aplicacao (npm run homolog:stop) ou aponte --origem para um SNAPSHOT " +
      "(copia do arquivo feita com a aplicacao parada).",
    500,
    "MIGRACAO_ORIGEM_NAO_CONGELADA"
  );
}

/** Fonte de leitura da migração. Interface estreita — o teste injeta um duplo. */
export interface FonteDeDados {
  tabelaExiste(tabela: string): boolean;
  /** Todas as tabelas de usuário (exclui `sqlite_*`), em ordem alfabética. */
  tabelas(): string[];
  colunas(tabela: string): string[];
  contar(tabela: string): number;
  /** Lê um lote ordenado pela chave, depois do valor dado (`null` = início). */
  lerLote(
    tabela: string,
    colunas: readonly string[],
    chave: string,
    depoisDe: string | number | null,
    limite: number
  ): Array<Record<string, ValorOrigem>>;
  /** Quantidade de linhas cuja FK aponta para um pai inexistente. */
  contarOrfaos(tabela: string, coluna: string, referencia: string, colunaReferencia: string): number;
  integridade(): string;
  fechar(): void;
}

class FonteSqlJs implements FonteDeDados {
  constructor(private readonly db: Database) {}

  private exec(sqlText: string, params: Array<string | number> = []): Array<Record<string, ValorOrigem>> {
    const stmt = this.db.prepare(sqlText);
    try {
      if (params.length > 0) stmt.bind(params);
      const linhas: Array<Record<string, ValorOrigem>> = [];
      while (stmt.step()) linhas.push(stmt.getAsObject() as Record<string, ValorOrigem>);
      return linhas;
    } finally {
      stmt.free();
    }
  }

  tabelaExiste(tabela: string): boolean {
    return (
      this.exec("SELECT name FROM sqlite_master WHERE type='table' AND name = ?", [tabela]).length > 0
    );
  }

  tabelas(): string[] {
    return this.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    ).map((l) => String(l.name));
  }

  colunas(tabela: string): string[] {
    // `PRAGMA` não aceita parâmetro; o nome vem do PLANO (constante do código),
    // nunca de entrada externa. Ainda assim é validado antes de concatenar.
    assertIdentificadorSeguro(tabela);
    return this.exec(`PRAGMA table_info("${tabela}")`).map((l) => String(l.name));
  }

  contar(tabela: string): number {
    assertIdentificadorSeguro(tabela);
    const r = this.exec(`SELECT COUNT(*) AS n FROM "${tabela}"`);
    return Number(r[0]?.n ?? 0);
  }

  lerLote(
    tabela: string,
    colunas: readonly string[],
    chave: string,
    depoisDe: string | number | null,
    limite: number
  ): Array<Record<string, ValorOrigem>> {
    assertIdentificadorSeguro(tabela);
    assertIdentificadorSeguro(chave);
    for (const c of colunas) assertIdentificadorSeguro(c);
    if (!Number.isInteger(limite) || limite < 1 || limite > 100000) {
      throw new AppError(`Tamanho de lote invalido: ${String(limite)}`, 500, "MIGRACAO_LOTE_INVALIDO");
    }
    const lista = colunas.map((c) => `"${c}"`).join(", ");
    // `ORDER BY` pela chave: dá ordem TOTAL e estável, que é o que permite a
    // retomada por checkpoint ("continue depois deste id").
    const where = depoisDe === null ? "" : `WHERE "${chave}" > ?`;
    const sqlText = `SELECT ${lista} FROM "${tabela}" ${where} ORDER BY "${chave}" LIMIT ${limite}`;
    return this.exec(sqlText, depoisDe === null ? [] : [depoisDe]);
  }

  contarOrfaos(tabela: string, coluna: string, referencia: string, colunaReferencia: string): number {
    for (const x of [tabela, coluna, referencia, colunaReferencia]) assertIdentificadorSeguro(x);
    const r = this.exec(
      `SELECT COUNT(*) AS n FROM "${tabela}" f
         LEFT JOIN "${referencia}" p ON p."${colunaReferencia}" = f."${coluna}"
        WHERE f."${coluna}" IS NOT NULL AND p."${colunaReferencia}" IS NULL`
    );
    return Number(r[0]?.n ?? 0);
  }

  integridade(): string {
    const r = this.exec("PRAGMA integrity_check");
    return String(r[0]?.integrity_check ?? "(sem resposta)");
  }

  fechar(): void {
    this.db.close();
  }
}

/**
 * Identificadores vêm do PLANO (constantes do código), não de entrada do
 * usuário. Esta checagem é defesa em profundidade: se algum dia o plano passar
 * a ser lido de arquivo, ela continua valendo.
 */
export function assertIdentificadorSeguro(nome: string): void {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(nome)) {
    throw new AppError(
      `Identificador recusado na migracao: ${JSON.stringify(nome)}`,
      500,
      "MIGRACAO_IDENTIFICADOR_INVALIDO"
    );
  }
}

/** Abre a origem em memória, a partir dos bytes do arquivo. Somente leitura. */
export async function abrirOrigem(caminho: string): Promise<FonteDeDados> {
  const abs = path.resolve(caminho);
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(abs));
  return new FonteSqlJs(db);
}
