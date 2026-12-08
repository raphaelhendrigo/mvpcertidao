import { isPlaceholderSecret } from "./env";
import { avaliarProntidaoCorte, mensagemBloqueioCorte } from "../db/appDb/cutoverReadiness";
import { resolverModoFonte } from "../domain/fonte/contratoFonte";
import { recusaDaPoliticaNaInicializacao, resolveNoEntityMatchPolicy } from "../domain/services/noEntityMatchPolicy";

/**
 * GUARDA DE INICIALIZACAO (falha segura) — Fundamentacao Teorica §2.12.
 *
 * Producao NAO deve subir com segredos placeholder (`trocar-...`): cookie de
 * sessao assinavel por segredo conhecido, hash de auditoria previsivel e admin
 * com senha padrao sao falhas graves de seguranca. Em desenvolvimento o boot
 * segue, apenas com avisos, para nao atrapalhar o trabalho local.
 *
 * Este modulo tambem centraliza a resolucao do `trustProxy` do Fastify a partir
 * de `SECURITY_TRUST_PROXY`, evitando confianca incondicional em cabecalhos de
 * proxy (spoof de X-Forwarded-For contorna o rate limit).
 *
 * Nao registra segredos nem valores sensiveis — apenas o NOME da variavel.
 */

/** Subconjunto do env consumido aqui (facilita teste sem acoplar ao schema). */
export type StartupEnv = {
  APP_ENV: string;
  SESSION_SECRET: string;
  AUDIT_HASH_SALT: string;
  ADMIN_INITIAL_PASSWORD: string;
  SQLSERVER_TRUST_SERVER_CERTIFICATE: boolean;
  ENABLE_REAL_DB: boolean;
  SECURITY_TRUST_PROXY: string;
  /** Modo da conexao gravavel (AF-13 Fase 5). O HTTP so pode subir em `runtime`. */
  APP_DB_OPERATION_MODE?: string;
  /** Provider de persistencia. `sqlserver` exige corte concluido (Fase 4). */
  APP_PERSISTENCE_PROVIDER?: string;
  /** Modo da FONTE de leitura: demo, replica ou production_readonly (§7). */
  FONTE_MODO?: string;
  /** Registro de que a autorizacao institucional para ler producao existe. */
  FONTE_PRODUCAO_AUTORIZADA?: boolean;
  /** Confirmacao de que a conexao de producao e comprovadamente somente leitura. */
  FONTE_PRODUCAO_SOMENTE_LEITURA_CONFIRMADA?: boolean;
  /** Piloto real restrito habilitado (dados reais em snapshot, sem efeito oficial). */
  PILOTO_REAL_HABILITADO?: boolean;
  /** Emissao por CNPJ (ADR-025): politica, validade oficial e emissao automatica exigem registro. */
  NO_ENTITY_MATCH_POLICY?: string;
  NO_ENTITY_MATCH_JUSTIFICATIVA?: string;
  CERTIDAO_VALIDADE_OFICIAL?: boolean;
  CERTIDAO_VALIDADE_OFICIAL_ATO?: string;
  EMISSAO_SEM_CADASTRO_AUTOMATICA?: boolean;
  EMISSAO_SEM_CADASTRO_AUTOMATICA_ATO?: string;
};

/** Minimo de caracteres do registro da autorizacao institucional (quem, ato, data). */
export const ATO_INSTITUCIONAL_MINIMO = 20;

export type StartupSeverity = "erro" | "aviso";

export type StartupIssue = {
  code: string;
  severity: StartupSeverity;
  /** Mensagem SEM valores sensiveis (apenas o nome da variavel). */
  message: string;
};

export type StartupCheckResult = {
  isProduction: boolean;
  issues: StartupIssue[];
  blocking: StartupIssue[];
};

const PLACEHOLDER_SECRET_VARS: Array<keyof StartupEnv> = [
  "SESSION_SECRET",
  "AUDIT_HASH_SALT",
  "ADMIN_INITIAL_PASSWORD"
];

/** Coleta problemas de startup. Nao lanca — deixa a decisao para o chamador. */
export function evaluateStartupSecurity(env: StartupEnv): StartupCheckResult {
  const isProduction = env.APP_ENV.trim().toLowerCase() === "production";
  const issues: StartupIssue[] = [];

  for (const varName of PLACEHOLDER_SECRET_VARS) {
    if (isPlaceholderSecret(String(env[varName]))) {
      issues.push({
        code: `PLACEHOLDER_${varName}`,
        // Em producao e bloqueante; em dev vira aviso.
        severity: isProduction ? "erro" : "aviso",
        message: `Variavel ${varName} esta com valor placeholder (troque antes de uso institucional).`
      });
    }
  }

  // CORTE FALSO: aceitar `sqlserver` enquanto os consumidores continuam
  // sincronos faria o servidor ANUNCIAR SQL Server enquanto grava no SQLite.
  // Bloqueia em QUALQUER ambiente — o risco e de perda de dados por engano
  // (apagar o SQLite acreditando que os dados migraram).
  if ((env.APP_PERSISTENCE_PROVIDER ?? "sqljs").trim().toLowerCase() === "sqlserver") {
    const prontidao = avaliarProntidaoCorte();
    if (!prontidao.pronto) {
      issues.push({
        code: "SQLSERVER_CUTOVER_NOT_READY",
        severity: "erro",
        message: mensagemBloqueioCorte()
      });
    }
  }

  // MODO DE FONTE: `production_readonly` e entregue PREPARADO e DESATIVADO
  // (§7). Ativa-lo sem os dois reconhecimentos — autorizacao institucional e
  // confirmacao de somente leitura — faria a aplicacao ler a base de PRODUCAO
  // do e-TCM sem decisao formal registrada. Bloqueia em QUALQUER ambiente.
  //
  // Um modo com erro de digitacao tambem e bloqueante: cair silenciosamente em
  // `demo` faria o operador acreditar que consulta a base institucional quando
  // esta vendo dados sinteticos.
  {
    // Lê do ARGUMENTO, não do env global: este módulo é testável justamente por
    // receber a configuração, e quebrar isso tornaria o caminho de produção o
    // único exercitável.
    const resolucao = resolverModoFonte({
      modoBruto: env.FONTE_MODO ?? "demo",
      producaoAutorizada: env.FONTE_PRODUCAO_AUTORIZADA ?? false,
      producaoSomenteLeituraConfirmada: env.FONTE_PRODUCAO_SOMENTE_LEITURA_CONFIRMADA ?? false,
      pilotoRealHabilitado: env.PILOTO_REAL_HABILITADO ?? false
    });
    if (!resolucao.permitido) {
      issues.push({ code: resolucao.codigo, severity: "erro", message: resolucao.mensagem });
    } else {
      for (const aviso of resolucao.avisos) {
        issues.push({ code: "FONTE_AVISO", severity: "aviso", message: aviso });
      }
    }
  }

  // EMISSAO POR CNPJ (ADR-025). Tres configuracoes so valem com decisao
  // registrada; sem ela a inicializacao falha em QUALQUER ambiente:
  //   - a politica estreita sem justificativa institucional;
  //   - validade oficial sem o ato que a autorizou (quem, ato, data);
  //   - emissao automatica da classe sem cadastro sem o ato correspondente.
  {
    const recusa = recusaDaPoliticaNaInicializacao(resolveNoEntityMatchPolicy(env.NO_ENTITY_MATCH_POLICY), env.NO_ENTITY_MATCH_JUSTIFICATIVA);
    if (recusa) issues.push({ code: "NO_ENTITY_MATCH_SEM_JUSTIFICATIVA", severity: "erro", message: recusa });
    if (env.CERTIDAO_VALIDADE_OFICIAL && (env.CERTIDAO_VALIDADE_OFICIAL_ATO ?? "").trim().length < ATO_INSTITUCIONAL_MINIMO) {
      issues.push({
        code: "VALIDADE_OFICIAL_SEM_AUTORIZACAO",
        severity: "erro",
        message: "CERTIDAO_VALIDADE_OFICIAL=true exige CERTIDAO_VALIDADE_OFICIAL_ATO (quem autorizou, ato e data), registrado na ADR-025."
      });
    }
    if (env.EMISSAO_SEM_CADASTRO_AUTOMATICA && (env.EMISSAO_SEM_CADASTRO_AUTOMATICA_ATO ?? "").trim().length < ATO_INSTITUCIONAL_MINIMO) {
      issues.push({
        code: "EMISSAO_AUTOMATICA_SEM_AUTORIZACAO",
        severity: "erro",
        message: "EMISSAO_SEM_CADASTRO_AUTOMATICA=true exige EMISSAO_SEM_CADASTRO_AUTOMATICA_ATO (decisao institucional apos medir a divergencia nas conferencias)."
      });
    }
  }

  // O servidor HTTP NUNCA pode operar com a identidade de migracao: ela e
  // sysadmin (terminal elevado) e daria DDL e poder administrativo a uma
  // superficie exposta na rede. Bloqueia em QUALQUER ambiente, nao so producao.
  if ((env.APP_DB_OPERATION_MODE ?? "runtime").trim().toLowerCase() === "migrator") {
    issues.push({
      code: "APP_DB_OPERATION_MODE_MIGRATOR",
      severity: "erro",
      message:
        "APP_DB_OPERATION_MODE=migrator e exclusivo dos scripts administrativos em terminal elevado. " +
        "O servidor HTTP deve iniciar com runtime (menor privilegio, sem DDL)."
    });
  }

  // `trustProxy = true` confia em QUALQUER X-Forwarded-For. Em producao isso
  // permite spoof de IP e contorno do rate limit se o host estiver exposto
  // diretamente. Exija a lista de IPs/subredes confiaveis.
  if (isProduction && env.SECURITY_TRUST_PROXY.trim().toLowerCase() === "true") {
    issues.push({
      code: "TRUST_PROXY_IRRESTRITO",
      severity: "erro",
      message:
        "SECURITY_TRUST_PROXY=true em producao confia em qualquer X-Forwarded-For (spoof de IP contorna o " +
        "rate limit). Informe a lista de IPs/subredes confiaveis do proxy (ex.: 10.20.0.0/16)."
    });
  }

  // CONTAGEM DE HOPS deixou de ser honrada pelo Fastify: um numero vira
  // "nao confiar em ninguem" (fail closed). Quem configurou `2` acreditando
  // confiar no segundo salto ficaria com `request.ip` igual ao endereco do
  // proxy para TODAS as requisicoes — e o rate limit contaria a instituicao
  // inteira num balde so, sem erro nenhum. Bloqueia em QUALQUER ambiente: o
  // risco e de configuracao errada, nao de ambiente.
  if (ehContagemDeHops(env.SECURITY_TRUST_PROXY)) {
    issues.push({
      code: "TRUST_PROXY_HOPS_NAO_SUPORTADO",
      severity: "erro",
      message:
        `SECURITY_TRUST_PROXY=${env.SECURITY_TRUST_PROXY.trim()} usa contagem de hops, que o Fastify NAO honra ` +
        "mais: um numero passou a significar 'nao confiar em ninguem' (fail closed), e request.ip viraria o " +
        "endereco do proxy para todo mundo — o rate limit contaria todos num balde so. " +
        "Troque pela lista de IPs/subredes do proxy (ex.: 10.20.0.0/16) ou use false."
    });
  }

  // trustServerCertificate=true em producao com banco real: inseguro por padrao.
  if (isProduction && env.ENABLE_REAL_DB && env.SQLSERVER_TRUST_SERVER_CERTIFICATE) {
    issues.push({
      code: "TRUST_SERVER_CERTIFICATE_PROD",
      severity: "aviso",
      message:
        "SQLSERVER_TRUST_SERVER_CERTIFICATE=true em producao aceita certificado autoassinado; " +
        "prefira false com certificado valido ou justifique formalmente."
    });
  }

  const blocking = issues.filter((issue) => issue.severity === "erro");
  return { isProduction, issues, blocking };
}

/**
 * Aplica a politica de falha segura: em producao, lanca se houver bloqueante.
 * Retorna a lista de avisos (nao bloqueantes) para o chamador logar.
 */
export function assertStartupSecurity(env: StartupEnv): StartupIssue[] {
  const result = evaluateStartupSecurity(env);
  if (result.blocking.length > 0) {
    const nomes = result.blocking.map((issue) => issue.code).join(", ");
    throw new Error(
      `Inicializacao bloqueada por seguranca (${result.blocking.length}): ${nomes}. ` +
        "Corrija a configuracao antes de iniciar. Detalhes: " +
        result.blocking.map((issue) => issue.message).join(" | ")
    );
  }
  return result.issues;
}

/**
 * Resolve o valor de `trustProxy` do Fastify a partir de SECURITY_TRUST_PROXY:
 * - "true"/"false" (case-insensitive)  -> boolean;
 * - inteiro >= 0                        -> `false`, e o startup BLOQUEIA
 *   (contagem de hops deixou de ser honrada — ver abaixo);
 * - qualquer outra string nao-vazia     -> repassada (IP/subrede/lista CSV).
 * Vazio cai no default SEGURO `false`.
 */

/** true quando o valor e SO um numero — a antiga configuracao "numero de hops". */
export function ehContagemDeHops(value: string): boolean {
  return /^\d+$/.test((value ?? "").trim());
}

export function resolveTrustProxy(value: string): boolean | string {
  const raw = (value ?? "").trim();
  // Default SEGURO: nao confiar em cabecalho de proxy. Confiar sem proxy real
  // deixa o cliente escolher o proprio IP (spoof de X-Forwarded-For) e contornar
  // o rate limit. Atras de proxy conhecido, informe a lista de IPs/subredes.
  if (raw === "") return false;
  const lower = raw.toLowerCase();
  if (lower === "true") return true;
  if (lower === "false") return false;
  // CONTAGEM DE HOPS NAO E MAIS HONRADA PELO FASTIFY.
  //
  // `lib/request.js#getTrustProxyFn` passou a devolver `() => false` para um
  // numero, com o comentario "Hop-count-only trust cannot validate the
  // immediate peer. Fail closed". Ou seja: configurar `2` nao confia no segundo
  // salto — nao confia em NINGUEM, e `request.ip` vira o endereco do proxy para
  // TODO mundo. O rate limit passaria a contar a instituicao inteira num unico
  // balde, sem nenhum erro visivel. O tipo de `trustProxy` tambem deixou de
  // aceitar `number`.
  //
  // Devolver `false` aqui mantem o comportamento efetivo do Fastify; quem
  // impede o silencio e a guarda `TRUST_PROXY_HOPS_NAO_SUPORTADO`, que bloqueia
  // o startup e manda trocar por IPs/subredes.
  if (ehContagemDeHops(raw)) return false;
  return raw;
}
