/**
 * CONEXÕES DOS SCRIPTS DO PILOTO REAL à instância LOCAL do projeto.
 *
 * Uma função só abre conexão, e ela recusa por construção:
 *   - a base institucional `etcm` (em qualquer caixa);
 *   - uma instância que não seja `MVPCERTIDOES` (verificado DEPOIS de conectar);
 *   - um banco diferente do pedido (verificado DEPOIS de conectar).
 *
 * Autenticação Windows, sempre por porta estática (o SQL Browser está
 * desligado). A identidade é a do PROCESSO: elevado = migrador (sysadmin via
 * grupo Administradores); rebaixado (`runas /trustlevel:0x20000`) = runtime.
 * Nenhuma senha passa por aqui.
 */

import { createRequire } from "node:module";
import type sql from "mssql";
import { env } from "../../../src/server/config/env";

export const INSTANCIA_ESPERADA = "MVPCERTIDOES";

export type Identidade = {
  banco: string;
  instancia: string;
  login: string;
  usuario: string;
  sysadmin: boolean;
  dbOwner: boolean;
};

function mssql(): typeof sql {
  const req = createRequire(__filename);
  return req("mssql/msnodesqlv8") as typeof sql;
}

export function recusarEtcm(banco: string): void {
  if (banco.trim().toLowerCase() === "etcm") {
    throw new Error("BLOQUEADO: a base institucional etcm nao e alvo de nenhum script do piloto.");
  }
}

export async function conectar(
  banco: string,
  rotulo: string,
  opcoes: { timeoutMs?: number; pool?: number } = {}
): Promise<sql.ConnectionPool> {
  recusarEtcm(banco);
  const host = env.APP_DB_HOST.trim() || "localhost";
  const pool = new (mssql().ConnectionPool)({
    server: host,
    database: banco,
    driver: "msnodesqlv8",
    connectionString:
      `Driver={${env.APP_DB_ODBC_DRIVER}};Server=tcp:${host},${env.APP_DB_PORT};Database=${banco};` +
      `Trusted_Connection=Yes;Encrypt=no;TrustServerCertificate=yes;APP=MVP piloto-real - ${rotulo};`,
    connectionTimeout: 15_000,
    requestTimeout: opcoes.timeoutMs ?? 600_000,
    pool: { max: opcoes.pool ?? 2, min: 0 }
  } as sql.config);
  const conectado = await pool.connect();
  const id = await identidade(conectado);
  if (id.instancia.toUpperCase() !== INSTANCIA_ESPERADA) {
    await conectado.close();
    throw new Error(`BLOQUEADO: instancia '${id.instancia}' nao e ${INSTANCIA_ESPERADA}.`);
  }
  if (id.banco.toLowerCase() !== banco.toLowerCase()) {
    await conectado.close();
    throw new Error(`BLOQUEADO: a conexao chegou em '${id.banco}', nao em '${banco}'.`);
  }
  return conectado;
}

export async function identidade(pool: sql.ConnectionPool): Promise<Identidade> {
  const r = await pool.request().query<{
    banco: string;
    instancia: string;
    login: string;
    usuario: string;
    sysadmin: number;
    dbOwner: number | null;
  }>(
    `SELECT DB_NAME() AS banco, CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)) AS instancia,
            SUSER_SNAME() AS login, USER_NAME() AS usuario,
            IS_SRVROLEMEMBER('sysadmin') AS sysadmin, IS_ROLEMEMBER('db_owner') AS dbOwner`
  );
  const l = r.recordset[0];
  return {
    banco: l.banco,
    instancia: l.instancia ?? "",
    login: l.login,
    usuario: l.usuario,
    sysadmin: Number(l.sysadmin) === 1,
    dbOwner: Number(l.dbOwner ?? 0) === 1
  };
}

/** Exige identidade de MIGRAÇÃO (processo elevado). */
export async function exigirMigrador(pool: sql.ConnectionPool): Promise<Identidade> {
  const id = await identidade(pool);
  if (!id.sysadmin) {
    throw new Error(
      "Este passo exige a identidade de MIGRACAO (terminal elevado). O processo atual nao e sysadmin."
    );
  }
  return id;
}

/** Exige identidade NÃO privilegiada (processo rebaixado). */
export async function exigirNaoPrivilegiado(pool: sql.ConnectionPool): Promise<Identidade> {
  const id = await identidade(pool);
  if (id.sysadmin || id.dbOwner) {
    throw new Error(
      "Este passo exige identidade NAO privilegiada (runtime). O processo atual e sysadmin/db_owner: " +
        "rode-o rebaixado (runas /trustlevel:0x20000)."
    );
  }
  return id;
}

/** Nome de banco aceito pelos scripts: só letras minúsculas, dígitos e `_`. */
export function exigirNomeDeBanco(nome: string): string {
  if (!/^[a-z][a-z0-9_]{2,100}$/.test(nome)) throw new Error(`Nome de banco invalido: '${nome}'.`);
  recusarEtcm(nome);
  return nome;
}

export function argumento(nome: string): string | null {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}

export function temFlag(nome: string): boolean {
  return process.argv.includes(`--${nome}`);
}
