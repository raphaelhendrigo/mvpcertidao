import { execFileSync } from "node:child_process";
import sql from "mssql";
import { env, shouldUseDemoMode } from "../src/server/config/env";
import { closeSqlPool, executeReadOnlyQuery, getSqlServerDiagnostic, testSqlConnection } from "../src/server/db/sqlServer";
import { checkAppDbHealth } from "../src/server/db/appDb/appDbHealth";

function run(command: string, args: string[] = []): string {
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    return error instanceof Error ? error.message : "falha";
  }
}

function runPowerShell(command: string): string {
  return run("powershell", ["-NoProfile", "-Command", command]);
}

function printSection(title: string): void {
  console.log(`\n== ${title} ==`);
}

function isTruthy(value: unknown): boolean {
  return Number(value ?? 0) === 1;
}

async function main(): Promise<void> {
  let failed = false;

  printSection("Ambiente");
  console.log("node:", run("node", ["-v"]));
  console.log(
    "npm:",
    process.platform === "win32" ? run(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", "npm -v"]) : run("npm", ["-v"])
  );
  console.log("python:", run("python", ["--version"]));

  printSection("Drivers SQL Server locais");
  const drivers = runPowerShell(
    "Get-OdbcDriver | Where-Object { $_.Name -match 'SQL Server|ODBC Driver' } | Select-Object Name,Platform,Version | ConvertTo-Json -Compress"
  );
  console.log(drivers || "Nenhum driver ODBC SQL Server encontrado.");
  if (env.SQLSERVER_AUTH_MODE === "windows" && !drivers.includes(`"Name":"${env.SQLSERVER_ODBC_DRIVER}"`)) {
    console.error(`FALHA: Windows Auth configurado para driver ODBC ausente nesta VM: ${env.SQLSERVER_ODBC_DRIVER}.`);
    failed = true;
  }

  printSection("Rede");
  console.log(
    `${env.SQLSERVER_HOST}:${env.SQLSERVER_PORT}:`,
    runPowerShell(
      `Test-NetConnection ${env.SQLSERVER_HOST} -Port ${env.SQLSERVER_PORT} | Select-Object ComputerName,RemoteAddress,RemotePort,TcpTestSucceeded | ConvertTo-Json -Compress`
    )
  );
  console.log(
    "10.20.1.104:1433:",
    runPowerShell(
      "Test-NetConnection 10.20.1.104 -Port 1433 | Select-Object ComputerName,RemoteAddress,RemotePort,TcpTestSucceeded | ConvertTo-Json -Compress"
    )
  );

  printSection("Configuracao SQL");
  console.log(JSON.stringify(getSqlServerDiagnostic(), null, 2));
  if (shouldUseDemoMode()) {
    console.error("FALHA: credenciais SQL Server ausentes ou APP_DEMO_MODE ativo. Configure .env antes de validar conexao real.");
    failed = true;
  }

  if (!failed) {
    printSection("Conexao");
    const health = await testSqlConnection();
    console.log(JSON.stringify(health, null, 2));
    if (!health.ok) {
      console.error("FALHA: SELECT 1 nao executou no SQL Server.");
      failed = true;
    }
  }

  if (!failed) {
    printSection("Identidade e banco");
    const identity = await executeReadOnlyQuery<{
      serverName: string;
      databaseName: string;
      loginName: string;
      originalLogin: string;
      systemUserName: string;
    }>(
      `SELECT
         @@SERVERNAME AS serverName,
         DB_NAME() AS databaseName,
         SUSER_SNAME() AS loginName,
         ORIGINAL_LOGIN() AS originalLogin,
         SYSTEM_USER AS systemUserName`
    );
    console.log(JSON.stringify(identity[0] ?? {}, null, 2));
  }

  if (!failed) {
    printSection("Permissoes somente leitura");
    const permissions = await executeReadOnlyQuery<Record<string, number | null>>(
      `SELECT
         HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', @selectPerm) AS canSelect,
         HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', @insertPerm) AS canInsert,
         HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', @updatePerm) AS canUpdate,
         HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', @deletePerm) AS canDelete,
         HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', @alterPerm) AS canAlter,
         HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', @controlPerm) AS canControl,
         IS_ROLEMEMBER('db_datareader') AS isDataReader,
         IS_ROLEMEMBER('db_datawriter') AS isDataWriter,
         IS_ROLEMEMBER('db_ddladmin') AS isDdlAdmin,
         IS_ROLEMEMBER('db_owner') AS isDbOwner`,
      (request) =>
        request
          .input("selectPerm", sql.NVarChar, "SELECT")
          .input("insertPerm", sql.NVarChar, "INSERT")
          .input("updatePerm", sql.NVarChar, "UPDATE")
          .input("deletePerm", sql.NVarChar, "DELETE")
          .input("alterPerm", sql.NVarChar, "ALTER")
          .input("controlPerm", sql.NVarChar, "CONTROL")
    );

    const row = permissions[0] ?? {};
    console.log(JSON.stringify(row, null, 2));

    if (!isTruthy(row.canSelect)) {
      console.error("FALHA: login nao tem permissao SELECT no banco configurado.");
      failed = true;
    }

    const writeSignals = ["canInsert", "canUpdate", "canDelete", "canAlter", "canControl", "isDataWriter", "isDdlAdmin", "isDbOwner"];
    const unsafe = writeSignals.filter((key) => isTruthy(row[key]));
    if (unsafe.length > 0) {
      console.error(`FALHA: login possui permissoes ou papeis alem de leitura: ${unsafe.join(", ")}.`);
      failed = true;
    }
  }

  // =========================================================================
  // BANCO PROPRIO DO MVP (gravavel) — verificado SEPARADAMENTE do etcm.
  // Nenhuma escrita e feita aqui, e NADA toca a base institucional.
  // =========================================================================
  printSection("Banco proprio do MVP (gravavel, separado do etcm)");
  const appDb = await checkAppDbHealth();
  console.log(
    JSON.stringify(
      {
        providerConfigurado: appDb.providerConfigurado,
        providerResolvido: appDb.providerResolvido,
        isolamentoEtcm: appDb.isolamentoEtcm,
        conexaoTentada: appDb.conexaoTentada,
        servidor: appDb.servidor,
        bancoEsperado: appDb.bancoEsperado,
        instanciaEsperada: appDb.instanciaEsperada,
        identidade: appDb.identidade,
        migrations: appDb.migrations,
        mensagem: appDb.mensagem
      },
      null,
      2
    )
  );
  for (const aviso of appDb.avisos) console.warn(`AVISO: ${aviso}`);
  if (!appDb.ok) {
    for (const f of appDb.falhas) console.error(`FALHA (banco do MVP): ${f}`);
    failed = true;
  }

  if (failed) {
    console.error("\nPRE-FLIGHT SQL REPROVADO. Corrija driver/rede/credenciais/permissoes antes de validar telas.");
    await closeSqlPool();
    process.exit(2);
  }

  console.log(
    "\nPRE-FLIGHT SQL APROVADO. etcm somente leitura + banco proprio do MVP gravavel e isolado, migrations em dia."
  );
  await closeSqlPool();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(2);
});
