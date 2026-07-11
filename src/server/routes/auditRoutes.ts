import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../auth/rbac";
import { listAuditLogs } from "../audit/auditRepository";

const querySchema = z.object({
  username: z.string().optional(),
  action: z.string().optional(),
  classReturned: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  limit: z.coerce.number().int().positive().max(500).optional()
});

export async function auditRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/audit", { preHandler: [requireRole("admin")] }, async (request) => {
    request.auditContext = { action: "list_audit" };
    const filters = querySchema.parse(request.query);
    return { logs: await listAuditLogs(filters) };
  });
}
