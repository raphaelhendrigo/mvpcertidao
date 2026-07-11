import { env } from "./config/env";
import { buildApp } from "./app";
import { logger } from "./utils/logger";

async function main(): Promise<void> {
  const app = await buildApp();
  await app.listen({ host: env.APP_HOST, port: env.APP_PORT });
  logger.info(`MVP Certidoes eTCM escutando em ${env.APP_HOST}:${env.APP_PORT}`);
  logger.info(`URL esperada na rede interna: ${env.APP_BASE_URL}`);
}

main().catch((error) => {
  logger.error("Falha fatal ao iniciar aplicacao.", error);
  process.exit(1);
});
