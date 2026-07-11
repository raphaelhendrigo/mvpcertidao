import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../auth/rbac";
import { saveSuggestion, listFeedback, saveUserFeedback } from "../domain/services/feedbackService";
import { AppError } from "../utils/errors";

const feedbackSchema = z.object({
  cnpj: z.string().optional(),
  type: z.enum(["classificacao_correta", "falso_positivo", "falso_negativo", "ajustar_regra"]),
  observation: z.string().max(2000).optional(),
  classReturned: z.string().max(120).optional()
});

const suggestionSchema = z.object({
  title: z.string().min(3).max(120),
  description: z.string().min(3).max(2000)
});

export async function feedbackRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/feedback", { preHandler: [requireRole("visualizador")] }, async (request) => {
    request.auditContext = { action: "list_feedback" };
    return { feedback: await listFeedback() };
  });

  app.post("/api/feedback", { preHandler: [requireRole("analista")] }, async (request) => {
    if (!request.user) throw new AppError("Login requerido.", 401, "AUTH_REQUIRED");
    request.auditContext = { action: "save_feedback" };
    const input = feedbackSchema.parse(request.body);
    return await saveUserFeedback(request.user, input);
  });

  app.post("/api/suggestions", { preHandler: [requireRole("visualizador")] }, async (request) => {
    if (!request.user) throw new AppError("Login requerido.", 401, "AUTH_REQUIRED");
    request.auditContext = { action: "save_suggestion" };
    return await saveSuggestion(request.user, suggestionSchema.parse(request.body));
  });
}
