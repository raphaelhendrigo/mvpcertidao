import { execFileSync } from "node:child_process";
import { getSqlServerDiagnostic, testSqlConnection } from "../src/server/db/sqlServer";
import { env } from "../src/server/config/env";
import { checkAppDbHealth } from "../src/server/db/appDb/appDbHealth";

/** Configuracao declarada da persistencia propria do MVP (sem segredos). AF-13. */
function persistenceConfigReport(): Record<string, unknown> {
  return {
    appDb: {
      host: env.APP_DB_HOST || "(vazio)",
      instanceEsperada: env.APP_DB_INSTANCE || "(nao exigida)",
      port: env.APP_DB_PORT,
      database: env.APP_DB_DATABASE,
      authMode: env.APP_DB_AUTH_MODE,
      odbcDriver: env.APP_DB_ODBC_DRIVER,
      encrypt: env.APP_DB_ENCRYPT,
      trustServerCertificate: env.APP_DB_TRUST_SERVER_CERTIFICATE,
      user: env.APP_DB_USER ? "(definido)" : "(vazio — auth Windows)"
    },
    lockDeEscritaSqlJs: env.APP_SQLITE_WRITE_LOCK,
    etcmDatabase: env.SQLSERVER_DATABASE || "(vazio)"
  };
}

function run(command: string, args: string[] = []): string {
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    return error instanceof Error ? error.message : "falha";
  }
}

async function main(): Promise<void> {
  const npmVersion =
    process.platform === "win32" ? run(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", "npm -v"]) : run("npm", ["-v"]);
  console.log("node:", run("node", ["-v"]));
  console.log("npm:", npmVersion);
  console.log("python:", run("python", ["--version"]));
  console.log("where node:", run("where.exe", ["node"]));
  console.log("where npm:", run("where.exe", ["npm"]));
  console.log(
    "ODBC SQL Server:",
    run("powershell", [
      "-NoProfile",
      "-Command",
      "Get-OdbcDriver | Where-Object { $_.Name -match 'SQL Server|ODBC Driver' } | Select-Object Name,Platform,Version | ConvertTo-Json -Compress"
    ])
  );
  console.log(
    "TNC SQL2022-4:1433:",
    run("powershell", [
      "-NoProfile",
      "-Command",
      "Test-NetConnection SQL2022-4 -Port 1433 | Select-Object ComputerName,RemoteAddress,RemotePort,TcpTestSucceeded | ConvertTo-Json -Compress"
    ])
  );
  console.log(
    "TNC 10.20.1.104:1433:",
    run("powershell", [
      "-NoProfile",
      "-Command",
      "Test-NetConnection 10.20.1.104 -Port 1433 | Select-Object ComputerName,RemoteAddress,RemotePort,TcpTestSucceeded | ConvertTo-Json -Compress"
    ])
  );
  console.log(
    "TNC banco do MVP (local):",
    run("powershell", [
      "-NoProfile",
      "-Command",
      `Test-NetConnection ${env.APP_DB_HOST || "localhost"} -Port ${env.APP_DB_PORT} | Select-Object ComputerName,RemotePort,TcpTestSucceeded | ConvertTo-Json -Compress`
    ])
  );

  // --- (1) BASE INSTITUCIONAL etcm: SOMENTE LEITURA -------------------------
  console.log("\n== etcm (institucional, SOMENTE LEITURA) ==");
  console.log("config:", JSON.stringify(getSqlServerDiagnostic(), null, 2));
  console.log("health:", JSON.stringify(await testSqlConnection(), null, 2));

  // --- (2) BANCO PROPRIO DO MVP: GRAVAVEL, SEPARADO -------------------------
  console.log("\n== banco proprio do MVP (gravavel, separado) ==");
  console.log("config declarada:", JSON.stringify(persistenceConfigReport(), null, 2));
  console.log("health:", JSON.stringify(await checkAppDbHealth(), null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
