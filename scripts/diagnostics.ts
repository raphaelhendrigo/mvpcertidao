import { execFileSync } from "node:child_process";
import { getSqlServerDiagnostic, testSqlConnection } from "../src/server/db/sqlServer";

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
  console.log("SQL config:", JSON.stringify(getSqlServerDiagnostic(), null, 2));
  console.log("SQL health:", JSON.stringify(await testSqlConnection(), null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
