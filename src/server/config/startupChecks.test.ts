import { describe, expect, it } from "vitest";
import {
  assertStartupSecurity,
  evaluateStartupSecurity,
  resolveTrustProxy,
  type StartupEnv
} from "./startupChecks";

const baseEnv = (overrides: Partial<StartupEnv> = {}): StartupEnv => ({
  APP_ENV: "development",
  SESSION_SECRET: "um-segredo-de-verdade-32chars-xyz",
  AUDIT_HASH_SALT: "sal-de-auditoria-real-1234",
  ADMIN_INITIAL_PASSWORD: "SenhaForteInstitucional!9",
  SQLSERVER_TRUST_SERVER_CERTIFICATE: false,
  ENABLE_REAL_DB: true,
  // Default SEGURO (Fase 10): nao confiar em X-Forwarded-For sem proxy conhecido.
  SECURITY_TRUST_PROXY: "false",
  ...overrides
});

describe("startupChecks — falha segura de inicializacao (FT §2.12)", () => {
  it("producao + segredos placeholder => bloqueia o boot", () => {
    const env = baseEnv({
      APP_ENV: "production",
      SESSION_SECRET: "trocar-este-valor",
      AUDIT_HASH_SALT: "trocar-este-valor",
      ADMIN_INITIAL_PASSWORD: "trocar-esta-senha"
    });
    expect(() => assertStartupSecurity(env)).toThrow(/Inicializacao bloqueada/i);
  });

  it("producao + segredos reais => nao bloqueia", () => {
    const env = baseEnv({ APP_ENV: "production" });
    expect(() => assertStartupSecurity(env)).not.toThrow();
    expect(assertStartupSecurity(env)).toEqual([]);
  });

  it("desenvolvimento + placeholders => nao derruba, apenas avisa", () => {
    const env = baseEnv({ SESSION_SECRET: "trocar-este-valor" });
    const avisos = assertStartupSecurity(env);
    expect(avisos.length).toBeGreaterThan(0);
    expect(avisos.every((issue) => issue.severity === "aviso")).toBe(true);
  });

  it("mensagens nao expoem o valor do segredo (apenas o nome da variavel)", () => {
    const env = baseEnv({ APP_ENV: "production", SESSION_SECRET: "trocar-este-valor-secreto-123" });
    const result = evaluateStartupSecurity(env);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("trocar-este-valor-secreto-123");
    expect(serialized).toContain("SESSION_SECRET");
  });

  it("producao + trustServerCertificate=true com banco real => aviso (nao bloqueia)", () => {
    const env = baseEnv({ APP_ENV: "production", SQLSERVER_TRUST_SERVER_CERTIFICATE: true });
    const result = evaluateStartupSecurity(env);
    expect(result.blocking).toHaveLength(0);
    expect(result.issues.some((i) => i.code === "TRUST_SERVER_CERTIFICATE_PROD")).toBe(true);
  });

  it("cada segredo placeholder gera um bloqueante proprio em producao", () => {
    const env = baseEnv({
      APP_ENV: "production",
      SESSION_SECRET: "trocar-este-valor",
      AUDIT_HASH_SALT: "trocar-este-valor",
      ADMIN_INITIAL_PASSWORD: "trocar-esta-senha"
    });
    const result = evaluateStartupSecurity(env);
    expect(result.blocking).toHaveLength(3);
  });

  it("BLOQUEIA o servidor HTTP em modo migrator, em qualquer ambiente", () => {
    // A identidade de migracao e sysadmin (terminal elevado): dar DDL e poder
    // administrativo a uma superficie exposta na rede seria grave.
    for (const APP_ENV of ["development", "production"]) {
      const result = evaluateStartupSecurity(baseEnv({ APP_ENV, APP_DB_OPERATION_MODE: "migrator" }));
      expect(result.blocking.map((i) => i.code)).toContain("APP_DB_OPERATION_MODE_MIGRATOR");
    }
  });

  it("aceita o modo runtime (padrao) sem bloquear", () => {
    const result = evaluateStartupSecurity(baseEnv({ APP_DB_OPERATION_MODE: "runtime" }));
    expect(result.blocking.map((i) => i.code)).not.toContain("APP_DB_OPERATION_MODE_MIGRATOR");
  });

  it("BLOQUEIA trustProxy irrestrito em producao (spoof de IP contorna rate limit)", () => {
    const result = evaluateStartupSecurity(baseEnv({ APP_ENV: "production", SECURITY_TRUST_PROXY: "true" }));
    expect(result.blocking.map((i) => i.code)).toContain("TRUST_PROXY_IRRESTRITO");
  });

  it("ACEITA trustProxy por lista de IPs/subredes em producao", () => {
    for (const valor of ["10.20.1.1", "10.20.0.0/16", "127.0.0.1,10.0.0.0/8"]) {
      const result = evaluateStartupSecurity(baseEnv({ APP_ENV: "production", SECURITY_TRUST_PROXY: valor }));
      expect(result.blocking.map((i) => i.code)).not.toContain("TRUST_PROXY_IRRESTRITO");
      expect(result.blocking.map((i) => i.code)).not.toContain("TRUST_PROXY_HOPS_NAO_SUPORTADO");
    }
  });

  it("BLOQUEIA contagem de hops — o Fastify nao a honra mais", () => {
    // `lib/request.js#getTrustProxyFn` devolve `() => false` para um numero
    // ("fail closed"). Quem configurasse `2` teria request.ip igual ao endereco
    // do proxy em TODA requisicao, e o rate limit contaria todos num balde so.
    for (const valor of ["1", "2", "10"]) {
      const result = evaluateStartupSecurity(baseEnv({ SECURITY_TRUST_PROXY: valor }));
      expect(result.blocking.map((i) => i.code)).toContain("TRUST_PROXY_HOPS_NAO_SUPORTADO");
    }
  });

  it("bloqueia hops em QUALQUER ambiente — e erro de configuracao, nao de ambiente", () => {
    for (const APP_ENV of ["development", "homologacao", "production"]) {
      const result = evaluateStartupSecurity(baseEnv({ APP_ENV, SECURITY_TRUST_PROXY: "3" }));
      expect(result.blocking.map((i) => i.code)).toContain("TRUST_PROXY_HOPS_NAO_SUPORTADO");
    }
  });

  it("a mensagem diz o que fazer, nao so o que esta errado", () => {
    const result = evaluateStartupSecurity(baseEnv({ SECURITY_TRUST_PROXY: "2" }));
    const item = result.blocking.find((i) => i.code === "TRUST_PROXY_HOPS_NAO_SUPORTADO");
    expect(item?.message).toMatch(/lista de IPs\/subredes/i);
  });
});

describe("resolveTrustProxy — proxy confiavel configuravel", () => {
  it("vazio cai no default SEGURO false (nao confiar em X-Forwarded-For)", () => {
    // Mudanca deliberada (Fase 10): confiar sem proxy real deixa o cliente
    // escolher o proprio IP e contornar o rate limit.
    expect(resolveTrustProxy("")).toBe(false);
    expect(resolveTrustProxy("   ")).toBe(false);
  });

  it("'true'/'false' (case-insensitive) viram boolean", () => {
    expect(resolveTrustProxy("true")).toBe(true);
    expect(resolveTrustProxy("TRUE")).toBe(true);
    expect(resolveTrustProxy("false")).toBe(false);
    expect(resolveTrustProxy("False")).toBe(false);
  });

  it("string numerica NAO vira mais numero de hops: cai em false", () => {
    // Espelha o comportamento efetivo do Fastify (fail closed para numero).
    // Devolver o numero produziria um `trustProxy` que o tipo nem aceita mais e
    // que, em execucao, nao confia em ninguem — sem nada indicando isso.
    expect(resolveTrustProxy("1")).toBe(false);
    expect(resolveTrustProxy("2")).toBe(false);
  });

  it("lista de IPs/subredes e repassada como string", () => {
    expect(resolveTrustProxy("127.0.0.1,10.0.0.0/8")).toBe("127.0.0.1,10.0.0.0/8");
  });
});

describe("modo de fonte no startup (§7)", () => {
  function base(): StartupEnv {
    return {
      APP_ENV: "development",
      SESSION_SECRET: "x".repeat(40),
      AUDIT_HASH_SALT: "y".repeat(40),
      ADMIN_INITIAL_PASSWORD: "z".repeat(20),
      SQLSERVER_TRUST_SERVER_CERTIFICATE: false,
      ENABLE_REAL_DB: true,
      SECURITY_TRUST_PROXY: "false"
    };
  }

  it("bloqueia production_readonly sem autorizacao registrada", () => {
    const r = evaluateStartupSecurity({ ...base(), FONTE_MODO: "production_readonly" });
    expect(r.blocking.map((i) => i.code)).toContain("PRODUCAO_NAO_AUTORIZADA");
  });

  it("bloqueia production_readonly autorizado sem confirmacao de somente leitura", () => {
    const r = evaluateStartupSecurity({
      ...base(),
      FONTE_MODO: "production_readonly",
      FONTE_PRODUCAO_AUTORIZADA: true
    });
    expect(r.blocking.map((i) => i.code)).toContain("PRODUCAO_NAO_AUTORIZADA");
  });

  it("permite production_readonly com os dois reconhecimentos", () => {
    const r = evaluateStartupSecurity({
      ...base(),
      FONTE_MODO: "production_readonly",
      FONTE_PRODUCAO_AUTORIZADA: true,
      FONTE_PRODUCAO_SOMENTE_LEITURA_CONFIRMADA: true
    });
    expect(r.blocking.map((i) => i.code)).not.toContain("PRODUCAO_NAO_AUTORIZADA");
  });

  it("bloqueia modo escrito errado em vez de cair em demo silenciosamente", () => {
    const r = evaluateStartupSecurity({ ...base(), FONTE_MODO: "replcia" });
    expect(r.blocking.map((i) => i.code)).toContain("MODO_DESCONHECIDO");
  });

  it("modo ausente nao bloqueia (default demo)", () => {
    const r = evaluateStartupSecurity(base());
    expect(r.blocking.map((i) => i.code)).not.toContain("MODO_DESCONHECIDO");
  });
});

describe("emissao por CNPJ (ADR-025) — guardas de inicializacao", () => {
  const base = {
    APP_ENV: "development", SESSION_SECRET: "segredo-forte-de-teste", AUDIT_HASH_SALT: "sal-forte-de-teste", ADMIN_INITIAL_PASSWORD: "senha-forte-de-teste",
    SQLSERVER_TRUST_SERVER_CERTIFICATE: false, ENABLE_REAL_DB: false, SECURITY_TRUST_PROXY: "false"
  };
  const codigos = (extra: Record<string, unknown>) => evaluateStartupSecurity({ ...base, ...extra }).blocking.map((i) => i.code);

  it("ABSTER continua o padrao e nao exige nada; COMPAT_NADA_CONSTA segue intacta", () => {
    expect(codigos({})).toEqual([]);
    expect(codigos({ NO_ENTITY_MATCH_POLICY: "COMPAT_NADA_CONSTA" })).toEqual([]);
  });

  it("politica nova sem justificativa falha na inicializacao", () => {
    expect(codigos({ NO_ENTITY_MATCH_POLICY: "EMITIR_COM_RFB_E_BUSCA_AMPLIADA" })).toContain("NO_ENTITY_MATCH_SEM_JUSTIFICATIVA");
    expect(codigos({ NO_ENTITY_MATCH_POLICY: "EMITIR_COM_RFB_E_BUSCA_AMPLIADA", NO_ENTITY_MATCH_JUSTIFICATIVA: "curta" })).toContain("NO_ENTITY_MATCH_SEM_JUSTIFICATIVA");
    expect(codigos({ NO_ENTITY_MATCH_POLICY: "EMITIR_COM_RFB_E_BUSCA_AMPLIADA", NO_ENTITY_MATCH_JUSTIFICATIVA: "Decisao registrada, precedente e ADR-025." })).toEqual([]);
  });

  it("validade oficial e emissao automatica sem ato registrado falham", () => {
    expect(codigos({ CERTIDAO_VALIDADE_OFICIAL: true })).toContain("VALIDADE_OFICIAL_SEM_AUTORIZACAO");
    expect(codigos({ EMISSAO_SEM_CADASTRO_AUTOMATICA: true })).toContain("EMISSAO_AUTOMATICA_SEM_AUTORIZACAO");
    expect(codigos({ CERTIDAO_VALIDADE_OFICIAL: true, CERTIDAO_VALIDADE_OFICIAL_ATO: "Portaria X/2026 da Presidencia, 01/12/2026" })).toEqual([]);
  });
});
