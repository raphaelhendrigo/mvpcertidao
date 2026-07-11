import { shouldUseDemoMode } from "../../config/env";
import { testSqlConnection } from "../../db/sqlServer";
import { getExecutiveMatrix, getUsageMetrics } from "../repositories/dashboardRepository";

export async function getDashboard(): Promise<Record<string, unknown>> {
  const db = await testSqlConnection();
  return {
    matrix: getExecutiveMatrix(),
    usage: await getUsageMetrics(),
    sqlServer: db,
    demoMode: shouldUseDemoMode() || !db.ok
  };
}
