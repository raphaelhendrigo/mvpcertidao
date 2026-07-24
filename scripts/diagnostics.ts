import { execFileSync } from "node:child_process";
import { getSqlServerDiagnostic, testSqlConnection } from "../src/server/db/sqlServer";
import { env } from "../src/server/config/env";
import { assertPersistenceConfig, resolvePersistenceProviderKind } from "../src/server/db/appDb/persistenceProvider";

/** Relato da persistencia propria do MVP (sem segredos). AF-13. */
function persistenceReport(): Record<string, unknown> {
  const kind = resolvePersistenceProviderKind(env.APP_PERSISTENCE_PROVIDER);
  const base = {
    providerConfigurado: env.APP_PERSISTENCE_PROVIDER,
    providerResolvido: kind,
    appDb: {
      host: env.APP_DB_HOST || "(vazio)",
      instance: env.APP_DB_INSTANCE || "(vazio)",
      port: env.APP_DB_PORT,
      database: env.APP_DB_DATABASE,
      authMode: env.APP_DB_AUTH_MODE,
      odbcDriver: env.APP_DB_ODBC_DRIVER,
      user: env.APP_DB_USER ? "(definido)" : "(vazio)"
    },
    etcmDatabase: env.SQLSERVER_DATABASE || "(vazio)"
  };
  try {
    const check = assertPersistenceConfig(env);
    return { ...base, isolamentoEtcm: "OK", avisos: check.warnings };
  } catch (error) {
    return { ...base, isolamentoEtcm: "FALHA", erro: error instanceof Error ? error.message : "falha" };
  }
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
  console.log("SQL config (etcm, somente leitura):", JSON.stringify(getSqlServerDiagnostic(), null, 2));
  console.log("SQL health (etcm):", JSON.stringify(await testSqlConnection(), null, 2));
  console.log("Persistencia MVP (gravavel):", JSON.stringify(persistenceReport(), null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
