export class AppError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 500,
    public readonly code = "APP_ERROR",
    public readonly expose = true
  ) {
    super(message);
  }
}

export function sanitizeErrorMessage(error: unknown): string {
  if (error instanceof AppError && error.expose) return error.message;
  if (error instanceof Error && error.message.toLowerCase().includes("login")) return error.message;
  return "Erro interno tratado. Consulte a auditoria ou os logs locais.";
}
