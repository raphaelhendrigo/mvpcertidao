/**
 * SAUDE DO BANCO GRAVAVEL DO MVP (AF-13 / ADR-020, Fase 12).
 *
 * Usado por `npm run preflight` e `npm run diagnostics` para checar o banco
 * PROPRIO do MVP SEPARADAMENTE da base institucional `etcm`:
 *   - provider ativo;
 *   - versao/edicao/collation da instancia;
 *   - instancia e banco ESPERADOS;
 *   - identidade conectada e se ela (indevidamente) tem sysadmin/db_owner;
 *   - situacao das migrations.
 *
 * NUNCA escreve. NUNCA toca a base `etcm`. Nao imprime segredo.
 */

import { env } from "../../config/env";
import { APP_DB_MIGRATIONS } from "./appDbMigrationList";
import { getMigrationStatus } from "./appDbMigrations";
import { isReadOnlyInstitutionalDatabase } from "./etcmGuard";
import { assertPersistenceConfig, resolvePersistenceProviderKind } from "./persistenceProvider";
import { closeAppDbPool, createSqlServerProvider } from "./sqlServerProvider";

export type AppDbHealth = {
  providerConfigurado: string;
  providerResolvido: "sqljs" | "sqlserver";
  isolamentoEtcm: "OK" | "FALHA";
  avisos: string[];
  /** Conexao tentada? (falso quando APP_DB_HOST esta vazio) */
  conexaoTentada: boolean;
  ok: boolean;
  mensagem: string;
  servidor?: {
    versao: string;
    edicao: string;
    instancia: string;
    collationServidor: string;
    database: string;
    collationDatabase: string;
  };
  bancoEsperado?: { esperado: string; atual: string; confere: boolean };
  instanciaEsperada?: { esperada: string; atual: string; confere: boolean };
  identidade?: { login: string; ehSysadmin: boolean; ehDbOwner: boolean };
  migrations?: { total: number; aplicadas: number; pendentes: string[] };
  /** Problemas que devem REPROVAR o preflight. */
  falhas: string[];
};

/** Coleta o relato completo. Nunca lanca: erros viram `ok:false` + mensagem. */
export async function checkAppDbHealth(): Promise<AppDbHealth> {
  const providerResolvido = resolvePersistenceProviderKind(env.APP_PERSISTENCE_PROVIDER);
  const falhas: string[] = [];
  let avisos: string[] = [];
  let isolamentoEtcm: "OK" | "FALHA" = "OK";

  try {
    avisos = assertPersistenceConfig(env).warnings;
  } catch (error) {
    isolamentoEtcm = "FALHA";
    falhas.push(error instanceof Error ? error.message : "isolamento etcm nao verificado");
  }

  const base: AppDbHealth = {
    providerConfigurado: env.APP_PERSISTENCE_PROVIDER,
    providerResolvido,
    isolamentoEtcm,
    avisos,
    conexaoTentada: false,
    ok: false,
    mensagem: "",
    falhas
  };

  if (env.APP_DB_HOST.trim() === "") {
    return {
      ...base,
      ok: true,
      mensagem: "APP_DB_HOST vazio: banco gravavel proprio nao configurado (persistencia segue em sql.js)."
    };
  }

  base.conexaoTentada = true;

  try {
    const provider = await createSqlServerProvider();
    try {
      const info = await provider.get<{
        versao: string;
        edicao: string;
        instancia: string | null;
        collationServidor: string;
        // `database` e palavra reservada no SQL Server: o alias precisa ser outro.
        databaseName: string;
        collationDatabase: string;
        login: string;
        ehSysadmin: number;
        ehDbOwner: number;
      }>(
        `SELECT
           CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(50))  AS versao,
           CAST(SERVERPROPERTY('Edition') AS nvarchar(80))         AS edicao,
           CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128))   AS instancia,
           CAST(SERVERPROPERTY('Collation') AS nvarchar(80))       AS collationServidor,
           DB_NAME()                                               AS databaseName,
           CAST(DATABASEPROPERTYEX(DB_NAME(),'Collation') AS nvarchar(80)) AS collationDatabase,
           SUSER_SNAME()                                           AS login,
           CAST(IS_SRVROLEMEMBER('sysadmin') AS int)               AS ehSysadmin,
           CAST(IS_MEMBER('db_owner') AS int)                      AS ehDbOwner`
      );

      const database = info?.databaseName ?? "";
      const instancia = info?.instancia ?? "";

      base.servidor = {
        versao: info?.versao ?? "",
        edicao: info?.edicao ?? "",
        instancia,
        collationServidor: info?.collationServidor ?? "",
        database,
        collationDatabase: info?.collationDatabase ?? ""
      };

      // Guarda mais importante: o banco gravavel NUNCA pode ser o institucional.
      if (isReadOnlyInstitutionalDatabase(database)) {
        falhas.push(`Banco gravavel aterrissou em '${database}': a base institucional e SOMENTE LEITURA.`);
      }

      const esperado = env.APP_DB_DATABASE.trim();
      base.bancoEsperado = {
        esperado,
        atual: database,
        confere: database.toLowerCase() === esperado.toLowerCase()
      };
      if (!base.bancoEsperado.confere) {
        falhas.push(`Banco conectado '${database}' difere do esperado '${esperado}'.`);
      }

      const instEsperada = env.APP_DB_INSTANCE.trim();
      if (instEsperada !== "") {
        base.instanciaEsperada = {
          esperada: instEsperada,
          atual: instancia,
          confere: instancia.toLowerCase() === instEsperada.toLowerCase()
        };
        if (!base.instanciaEsperada.confere) {
          falhas.push(`Instancia '${instancia}' difere da esperada '${instEsperada}'.`);
        }
      }

      const ehSysadmin = Number(info?.ehSysadmin ?? 0) === 1;
      const ehDbOwner = Number(info?.ehDbOwner ?? 0) === 1;
      base.identidade = { login: info?.login ?? "", ehSysadmin, ehDbOwner };
      if (ehSysadmin) {
        avisos.push(
          "A identidade conectada e SYSADMIN. Isso e esperado apenas na conta de MIGRACAO " +
            "(terminal elevado). A APLICACAO nao deve rodar com sysadmin (ADR-020, Fase 6)."
        );
      }
      if (ehDbOwner) {
        avisos.push("A identidade conectada e db_owner no banco do MVP: revise o menor privilegio.");
      }

      const status = await getMigrationStatus(provider, APP_DB_MIGRATIONS);
      base.migrations = { total: status.total, aplicadas: status.aplicadas, pendentes: status.pendentes };
      if (status.pendentes.length > 0) {
        falhas.push(`Migrations pendentes: ${status.pendentes.join(", ")}. Rode "npm run appdb:migrate" (elevado).`);
      }

      base.ok = falhas.length === 0;
      base.mensagem = base.ok
        ? "Banco gravavel do MVP acessivel, isolado do etcm e com migrations em dia."
        : "Banco gravavel do MVP com pendencias (ver falhas).";
    } finally {
      await closeAppDbPool();
    }
  } catch (error) {
    base.ok = false;
    base.mensagem = error instanceof Error ? error.message : "falha ao conectar no banco do MVP";
    falhas.push(base.mensagem);
  }

  return { ...base, falhas };
}
