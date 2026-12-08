import fs from "node:fs";
import path from "node:path";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fastify from "fastify";
import staticPlugin from "@fastify/static";
import { ZodError } from "zod";
import { env, resolveFromProject } from "./config/env";
import { assertStartupSecurity, resolveTrustProxy } from "./config/startupChecks";
import { DIRETIVAS_DESLIGADAS, buildCspDirectives, rateLimitKey, validarOrigem } from "./security/webSecurity";
import { assertPersistenceConfig } from "./db/appDb/persistenceProvider";
import { AuthService } from "./auth/authService";
import { registerAuditMiddleware } from "./audit/auditMiddleware";
import { closeLocalDb } from "./db/sqlite";
import { closeAppDbPool } from "./db/appDb/sqlServerProvider";
import { bootstrapPersistencia, closePersistenceProvider } from "./db/appDb/providerResolver";
import { closeSqlPool } from "./db/sqlServer";
import { authRoutes } from "./auth/authRoutes";
import { healthRoutes } from "./routes/healthRoutes";
import { dashboardRoutes } from "./routes/dashboardRoutes";
import { cnpjRoutes } from "./routes/cnpjRoutes";
import { publicCertidaoRoutes } from "./routes/publicCertidaoRoutes";
import { feedbackRoutes } from "./routes/feedbackRoutes";
import { auditRoutes } from "./routes/auditRoutes";
import { adminRoutes } from "./routes/adminRoutes";
import { saneamentoRoutes } from "./routes/saneamentoRoutes";
import { curadoriaRoutes } from "./routes/curadoriaRoutes";
import { provisionamentoRoutes } from "./routes/provisionamentoRoutes";
import { pilotoRoutes } from "./routes/pilotoRoutes";
import { consolidacaoRoutes } from "./routes/consolidacaoRoutes";
import { emissaoRoutes } from "./routes/emissaoRoutes";
import { fecharRfbDb } from "./db/rfbDb";
import {
  avaliarConfiguracaoPiloto,
  lerCommitDoBuild,
  lerManifesto,
  registrarEstadoPiloto,
  verificarArquivosDaRelease,
  type FalhaPiloto
} from "./config/pilotoReal";
import { cabecalhosDoPiloto, decidirRotaNoPiloto } from "./security/pilotoRealSeguranca";
import { registrarGuardaTrocaSenha } from "./security/trocaSenhaPendente";
import { registrarFiltroIps } from "./security/ipsPermitidos";
import { AppError, novoCorrelationId, sanitizeErrorMessage } from "./utils/errors";
import { logger, sanitizeForLog } from "./utils/logger";

export async function buildApp() {
  // Falha segura (FT sec.2.12): em producao, recusa segredos placeholder; em dev,
  // apenas registra avisos. Nao expoe valores sensiveis (so o nome da variavel).
  const startupWarnings = assertStartupSecurity(env);
  for (const warning of startupWarnings) {
    logger.warn(`[startup:${warning.severity}] ${warning.message}`);
  }

  // PILOTO REAL RESTRITO: dados reais em snapshot. A configuracao inteira tem de
  // bater com o MANIFESTO da release (commit, arquivos, banco, porta, snapshot,
  // flags) — senao a aplicacao NAO sobe. Ver config/pilotoReal.ts.
  const pilotoAtivo = env.PILOTO_REAL_HABILITADO;
  if (pilotoAtivo) {
    const { manifesto, erro } = lerManifesto(env.PILOTO_MANIFESTO_ARQUIVO);
    const falhas: FalhaPiloto[] = avaliarConfiguracaoPiloto(env, manifesto, lerCommitDoBuild(__dirname));
    if (erro) falhas.push({ codigo: "PILOTO_MANIFESTO_INVALIDO", mensagem: erro });
    // `__dirname` e <release>/dist/server no build: a raiz da release fica dois niveis acima.
    if (manifesto) falhas.push(...verificarArquivosDaRelease(path.resolve(__dirname, "..", ".."), manifesto));
    if (falhas.length > 0) {
      throw new Error(
        `Piloto real RECUSADO na partida (${falhas.length} divergencia(s) com o manifesto): ` +
          falhas.map((f) => `${f.codigo}: ${f.mensagem}`).join(" | ")
      );
    }
    registrarEstadoPiloto({ ativo: true, manifesto });
    logger.warn(
      `[piloto-real] ATIVO: snapshot ${manifesto!.snapshotId}, banco ${env.APP_DB_DATABASE}, commit ` +
        `${manifesto!.commit.slice(0, 12)}. Sem efeito na certidao oficial.`
    );
  } else {
    registrarEstadoPiloto({ ativo: false, manifesto: null });
  }

  // Persistencia propria do MVP (AF-13): valida provider e recusa alvo gravavel
  // que seja/colida com a base institucional `etcm`.
  const persistence = assertPersistenceConfig(env);
  for (const warning of persistence.warnings) {
    logger.warn(`[persistence:${persistence.kind}] ${warning}`);
  }

  const app = fastify({
    logger: false,
    trustProxy: resolveTrustProxy(env.SECURITY_TRUST_PROXY),
    bodyLimit: 512 * 1024
  });

  // LISTA DE IPs (PILOTO_IPS_PERMITIDOS): primeiro hook, antes de sessão, CSRF e
  // de qualquer rota. Vazia = sem filtro. Item inválido derruba a partida.
  const itensIps = registrarFiltroIps(app, env.PILOTO_IPS_PERMITIDOS, (ip, metodo) =>
    logger.warn(`[rede] requisicao recusada pela lista de IPs: ${ip} ${metodo}.`)
  );
  if (itensIps > 0) logger.warn(`[rede] PILOTO_IPS_PERMITIDOS ativo: ${itensIps} item(ns) + loopback. Bind inalterado (${env.APP_HOST}).`);

  // A partida NAO conhece mais o motor: `bootstrapPersistencia` decide o que
  // fazer conforme o provider configurado (ver providerResolver). Com
  // `sqlserver`, nenhuma DDL roda aqui -- o esquema vem de `appdb:migrate`,
  // pela identidade de MIGRACAO, e o runtime nao tem nem deve ter DDL.
  const { adminCriado } = await bootstrapPersistencia();
  if (adminCriado) logger.warn("Usuario admin inicial criado. Troque a senha antes de uso institucional.");

  const auth = await AuthService.create();

  await app.register(cookie, { secret: env.SESSION_SECRET });

  // CSP habilitada (Fase 10). `script-src 'self'` sem unsafe-inline/unsafe-eval:
  // o bundle do Vite usa apenas scripts externos. Ver security/webSecurity.ts.
  await app.register(helmet, {
    contentSecurityPolicy: env.SECURITY_CSP_ENABLED
      ? { directives: { ...buildCspDirectives(), ...DIRETIVAS_DESLIGADAS } }
      : false
  });
  if (!env.SECURITY_CSP_ENABLED) {
    logger.warn("CSP DESABILITADA por SECURITY_CSP_ENABLED=false: reative antes de uso institucional.");
  }

  const allowedOrigins = env.SECURITY_CORS_ORIGIN.split(",").map((item) => item.trim());
  if (env.APP_ENV === "development") {
    allowedOrigins.push("http://localhost:5173", "http://127.0.0.1:5173");
  }

  await app.register(cors, {
    origin: allowedOrigins,
    credentials: true
  });

  // ORDEM IMPORTA: o usuario precisa estar resolvido ANTES do limitador.
  // `@fastify/rate-limit` roda em `onRequest`; enquanto a resolucao ficava em
  // `preHandler`, `request.user` era SEMPRE undefined no keyGenerator e o
  // limite "por usuario" nunca existiu de fato (caia sempre em anon:<ip>).
  app.addHook("onRequest", async (request) => {
    request.user = (await auth.getUserBySessionToken(request.cookies?.session)) ?? undefined;
  });

  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: `${env.RATE_LIMIT_WINDOW_MINUTES} minutes`,
    keyGenerator: (request) => rateLimitKey(request.user?.id, request.ip)
  });

  // CSRF: Origin/Referer validados no SERVIDOR para toda requisicao mutavel
  // autenticada por cookie. SameSite e defesa do NAVEGADOR e nao pode ser a
  // unica - nao protege cliente nao-navegador nem todos os fluxos.
  app.addHook("onRequest", async (request, reply) => {
    const resultado = validarOrigem(
      {
        method: request.method,
        origin: request.headers.origin as string | undefined,
        referer: request.headers.referer as string | undefined,
        temCookieSessao: Boolean(request.cookies?.session)
      },
      allowedOrigins
    );
    if (!resultado.permitido) {
      logger.warn(`Requisicao mutavel recusada por origem: ${resultado.motivo} (${request.method} ${request.url}).`);
      return reply.status(403).send({
        error: { code: "CSRF_ORIGIN_REJECTED", message: "Origem da requisicao nao autorizada." }
      });
    }
  });

  // Senha provisoria: so troca, sessao e saida ate a troca (ADR-024). Depois do
  // usuario resolvido e do CSRF; antes de qualquer rota.
  registrarGuardaTrocaSenha(app);

  // PILOTO: superficie minima (so auth, curadoria, piloto e auditoria) e nada
  // em cache. Registrado DEPOIS do CSRF e ANTES das rotas.
  if (pilotoAtivo) {
    app.addHook("onRequest", async (request, reply) => {
      const decisao = decidirRotaNoPiloto(request.url);
      if (!decisao.permitida) {
        return reply.status(decisao.status).send({ error: { code: decisao.codigo, message: decisao.mensagem } });
      }
    });
    app.addHook("onSend", async (request, reply, payload) => {
      for (const [k, v] of Object.entries(cabecalhosDoPiloto(request.url))) reply.header(k, v);
      return payload;
    });
  }

  // ENCERRAMENTO ORDENADO: ao fechar o Fastify, libera as tres persistencias.
  // Sem isto, matar o processo deixava `<sqlite>.writelock` para tras (residuo
  // real encontrado no diretorio data/) e os pools abertos.
  app.addHook("onClose", async () => {
    for (const [nome, fechar] of [
      // O resolvedor vem PRIMEIRO: ele e quem detem o provider dos consumidores
      // ja convertidos. Fechar o banco por baixo dele deixaria o singleton
      // apontando para uma instancia morta, e a proxima partida (nos testes, o
      // proximo buildApp) a reaproveitaria.
      ["provider de persistencia", closePersistenceProvider],
      ["sqlite", closeLocalDb],
      ["pool gravavel do MVP", closeAppDbPool],
      ["pool etcm (somente leitura)", closeSqlPool],
      ["pool da base RFB (somente leitura)", fecharRfbDb]
    ] as Array<[string, () => Promise<void>]>) {
      try {
        await fechar();
      } catch (error) {
        // Uma falha ao fechar nao pode impedir o fechamento dos demais.
        logger.warn(`Falha ao fechar ${nome} no shutdown: ${sanitizeErrorMessage(error)}`);
      }
    }
  });

  registerAuditMiddleware(app);

  app.setErrorHandler(async (error, request, reply) => {
    // Erros do proprio Fastify/plugins ja trazem o status correto (429 do rate
    // limit, 413 de payload, ...). Ignora-lo transformava tudo em 500 e escondia
    // a causa real - o cliente via "erro interno" ao ser barrado por limite.
    const statusDoFramework = (error as { statusCode?: number }).statusCode;
    const status =
      error instanceof AppError
        ? error.statusCode
        : error instanceof ZodError
          ? 400
          : typeof statusDoFramework === "number" && statusDoFramework >= 400 && statusDoFramework < 600
            ? statusDoFramework
            : 500;
    const message = error instanceof ZodError ? "Entrada invalida." : sanitizeErrorMessage(error);
    // O cliente recebe a mensagem generica + correlationId; o LOG recebe o
    // detalhe sanitizado. Assim o suporte liga um ao outro sem que a resposta
    // HTTP revele host, instancia, banco, login ou driver.
    const correlationId = novoCorrelationId();
    request.auditContext = {
      ...(request.auditContext ?? {}),
      errorMessage: message
    };
    if (status >= 500) {
      logger.error(
        `[${correlationId}] ${sanitizeForLog(error instanceof Error ? error.message : String(error))}`,
        error
      );
    } else {
      logger.warn(`[${correlationId}] ${message}`);
    }
    return reply.status(status).send({
      error: {
        code:
          error instanceof AppError
            ? error.code
            : error instanceof ZodError
              ? "VALIDATION_ERROR"
              : status === 429
                ? "RATE_LIMITED"
                : "INTERNAL_ERROR",
        message,
        correlationId,
        details: error instanceof ZodError ? error.issues.map((issue) => issue.path.join(".")).filter(Boolean) : undefined
      }
    });
  });

  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(dashboardRoutes);
  await app.register(cnpjRoutes);
  await app.register(publicCertidaoRoutes);
  await app.register(feedbackRoutes);
  await app.register(auditRoutes);
  await app.register(adminRoutes);
  await app.register(saneamentoRoutes);
  await app.register(curadoriaRoutes);
  await app.register(provisionamentoRoutes);
  // Sempre registrada: a faixa (`/api/piloto/banner`) responde `ativo:false`
  // fora do piloto; as demais rotas so tem o que servir com o piloto ativo.
  await app.register(pilotoRoutes);
  await app.register(consolidacaoRoutes);
  await app.register(emissaoRoutes);

  const clientDist = resolveFromProject("./dist/client");
  if (fs.existsSync(clientDist)) {
    await app.register(staticPlugin, {
      root: clientDist,
      prefix: "/"
    });
    app.setNotFoundHandler(async (request, reply) => {
      if (request.url.startsWith("/api/") || request.url.startsWith("/health") || request.url.startsWith("/version")) {
        return reply.status(404).send({ error: { code: "NOT_FOUND", message: "Rota nao encontrada." } });
      }
      return reply.type("text/html").send(fs.readFileSync(path.join(clientDist, "index.html"), "utf8"));
    });
  }

  return app;
}
