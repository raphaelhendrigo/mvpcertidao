import { env } from "./config/env";
import { buildApp } from "./app";
import { logger } from "./utils/logger";
import { sanitizeErrorMessage } from "./utils/errors";

/**
 * ENCERRAMENTO GRACIOSO.
 *
 * Sem isto, um Ctrl+C ou um `Stop-Process` matava o processo com o SQLite ainda
 * aberto e o arquivo `<sqlite>.writelock` ficava para tras — residuo real
 * encontrado no diretorio `data/` (pid morto). A ordem importa: primeiro para de
 * aceitar requisicoes (fechar o Fastify), e so depois libera as persistencias,
 * para que nenhuma requisicao em andamento perca o banco no meio.
 *
 * O fechamento das persistencias esta no hook `onClose` do Fastify
 * (`app.ts`), entao `app.close()` cobre SQLite, pool gravavel e pool do etcm.
 */
async function main(): Promise<void> {
  const app = await buildApp();
  await app.listen({ host: env.APP_HOST, port: env.APP_PORT });
  logger.info(`MVP Certidoes eTCM escutando em ${env.APP_HOST}:${env.APP_PORT}`);
  logger.info(`URL esperada na rede interna: ${env.APP_BASE_URL}`);

  let encerrando = false;

  /** Idempotente: sinais repetidos (Ctrl+C duas vezes) nao reentram. */
  const encerrar = async (motivo: string, codigoSaida: number): Promise<void> => {
    if (encerrando) {
      logger.warn(`Encerramento ja em curso; ignorando ${motivo}.`);
      return;
    }
    encerrando = true;
    logger.info(`Encerrando por ${motivo}...`);
    try {
      // Para de aceitar requisicoes e dispara o hook onClose (persistencias).
      await app.close();
      logger.info("Encerramento concluido: conexoes e lock liberados.");
    } catch (error) {
      logger.error(`Falha no encerramento: ${sanitizeErrorMessage(error)}`);
      codigoSaida = codigoSaida === 0 ? 1 : codigoSaida;
    } finally {
      process.exit(codigoSaida);
    }
  };

  for (const sinal of ["SIGINT", "SIGTERM"] as const) {
    process.on(sinal, () => {
      void encerrar(sinal, 0);
    });
  }

  // Falhas nao tratadas: registrar e encerrar de forma ordenada. Seguir
  // rodando depois de uma excecao nao capturada deixa o processo em estado
  // desconhecido — pior que terminar liberando os recursos.
  process.on("uncaughtException", (error) => {
    logger.error(`Excecao nao capturada: ${sanitizeErrorMessage(error)}`, error);
    void encerrar("uncaughtException", 1);
  });
  process.on("unhandledRejection", (motivo) => {
    logger.error(`Promise rejeitada sem tratamento: ${sanitizeErrorMessage(motivo)}`);
    void encerrar("unhandledRejection", 1);
  });
}

main().catch((error) => {
  logger.error("Falha fatal ao iniciar aplicacao.", error);
  process.exit(1);
});
