import type { FastifyInstance } from "fastify";
import { requireRole } from "../auth/rbac";
import { getDashboard } from "../domain/services/dashboardService";

export async function dashboardRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/dashboard", { preHandler: [requireRole("visualizador")] }, async (request) => {
    request.auditContext = { action: "dashboard" };
    return await getDashboard();
  });
}
