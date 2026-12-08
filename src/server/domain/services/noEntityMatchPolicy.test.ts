/**
 * POLITICA PARA ENTIDADE NAO LOCALIZADA (Fase 3).
 *
 * O ponto cientifico: "nao localizei o cadastro" NAO prova "nao ha processo".
 * Prova apenas que a busca nao estabeleceu a identidade. Numa base com cadastro
 * de PJ sem CNPJ, duplicidade, aliases e consolidacao incompleta, o mesmo "nao
 * encontrado" ocorre para entidades que EXISTEM e tem processos.
 */

import { describe, expect, it } from "vitest";
import {
  AVISO_COMPATIBILIDADE,
  NO_ENTITY_MATCH_POLICY_VERSION,
  decidirEntidadeNaoLocalizada,
  ehCompatibilidade,
  motivosDaAbstencao,
  resolveNoEntityMatchPolicy
} from "./noEntityMatchPolicy";

describe("resolveNoEntityMatchPolicy — o default NUNCA e compatibilidade", () => {
  it("ABSTER e o padrao para ausencia, vazio e lixo", () => {
    for (const entrada of [undefined, null, "", "   ", "abster", "qualquer-coisa", "COMPAT", "compat_nada"]) {
      expect(resolveNoEntityMatchPolicy(entrada as string)).toBe("ABSTER");
    }
  });

  it("COMPAT_NADA_CONSTA exige o valor EXATO e explicito", () => {
    expect(resolveNoEntityMatchPolicy("COMPAT_NADA_CONSTA")).toBe("COMPAT_NADA_CONSTA");
    expect(resolveNoEntityMatchPolicy(" compat_nada_consta ")).toBe("COMPAT_NADA_CONSTA");
  });

  it("nao ha como cair na compatibilidade por erro de digitacao", () => {
    for (const quase of ["COMPAT-NADA-CONSTA", "COMPATNADACONSTA", "NADA_CONSTA", "COMPAT_NADA_CONSTAA"]) {
      expect(resolveNoEntityMatchPolicy(quase)).toBe("ABSTER");
    }
  });

  it("ehCompatibilidade identifica a politica que precisa ser sinalizada", () => {
    expect(ehCompatibilidade("ABSTER")).toBe(false);
    expect(ehCompatibilidade("COMPAT_NADA_CONSTA")).toBe(true);
  });
});

describe("ABSTER (padrao) — cenarios 1 a 3", () => {
  const abster = (criterio: "CNPJ" | "NOME" | "CNPJ_NOME") =>
    decidirEntidadeNaoLocalizada({ policy: "ABSTER", criterio });

  it("1. CNPJ valido sem cadastro => ABSTER", () => {
    const d = abster("CNPJ");
    expect(d.classe).toBe("PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO");
    expect(d.decisao).toBe("ABSTER");
    expect(d.podeGerarPrevia).toBe(false);
    expect(d.requerValidacaoManual).toBe(true);
    expect(d.modeloCertidao).toBeNull();
    expect(d.motivos.join(" ")).toContain("CNPJ informado nao foi localizado");
  });

  it("2. Nome sem cadastro => ABSTER", () => {
    const d = abster("NOME");
    expect(d.decisao).toBe("ABSTER");
    expect(d.motivos.join(" ")).toContain("nome/razao social informado nao foi localizado");
  });

  it("3. CNPJ + nome sem cadastro => ABSTER", () => {
    const d = abster("CNPJ_NOME");
    expect(d.decisao).toBe("ABSTER");
    expect(d.motivos.join(" ")).toContain("Nem o CNPJ nem o nome/razao social");
  });

  it("a abstencao NAO usa a classe de 'entidade localizada sem processos'", () => {
    // Um e "nao sei", o outro e "sei que nao": classes distintas, de proposito.
    expect(abster("CNPJ").classe).not.toBe("PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA");
  });

  it("explica que ausencia de match NAO comprova ausencia de processo", () => {
    const texto = abster("CNPJ").motivos.join(" ");
    expect(texto).toContain("NAO comprova ausencia de processo");
    expect(texto).toContain("IDENTIDADE DA PESSOA JURIDICA NAO FOI ESTABELECIDA");
  });

  it("cita as causas concretas de falso negativo na base historica", () => {
    const texto = abster("CNPJ").motivos.join(" ");
    for (const causa of ["SEM CNPJ", "duplicidade", "razao social", "consolidacao incompleta", "migrados"]) {
      expect(texto.toLowerCase()).toContain(causa.toLowerCase());
    }
  });

  it("encaminha a revisao humana", () => {
    expect(abster("CNPJ").encaminhamento).toContain("revisao humana");
  });

  it("9. nao ha modelo de certidao => nada a imprimir em PDF", () => {
    expect(abster("CNPJ").modeloCertidao).toBeNull();
  });

  it("10. carrega politica e VERSAO para auditoria", () => {
    const d = abster("CNPJ");
    expect(d.policy).toBe("ABSTER");
    expect(d.policyVersion).toBe(NO_ENTITY_MATCH_POLICY_VERSION);
    expect(d.policyVersion).toMatch(/^no-entity-match-\d+\.\d+\.\d+$/);
  });
});

describe("COMPAT_NADA_CONSTA — cenario 6 (reproduz o comportamento anterior)", () => {
  const compat = (justificativa?: string) =>
    decidirEntidadeNaoLocalizada({
      policy: "COMPAT_NADA_CONSTA",
      criterio: "CNPJ",
      justificativaInstitucional: justificativa
    });

  it("6. reproduz a classe e a emissao do comportamento anterior", () => {
    const d = compat("Precedente do expediente 006797/2026, autorizado pela CP.");
    expect(d.classe).toBe("PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA");
    expect(d.decisao).toBe("EMITIR");
    expect(d.podeGerarPrevia).toBe(true);
    expect(d.requerValidacaoManual).toBe(false);
    expect(d.modeloCertidao).toBe("NADA_CONSTA");
  });

  it("marca EXPLICITAMENTE que e regra de compatibilidade com cobertura parcial", () => {
    const d = compat("x");
    expect(d.avisoCompatibilidade).toBe(AVISO_COMPATIBILIDADE);
    expect(d.motivos.join(" ")).toContain("COMPATIBILIDADE");
    expect(d.motivos.join(" ")).toContain("Cobertura PARCIAL");
    expect(d.motivos.join(" ")).toContain("sem validade oficial");
  });

  it("registra a justificativa institucional informada", () => {
    expect(compat("Autorizado pelo chefe da CP em 2026-07-26").motivos.join(" ")).toContain(
      "Autorizado pelo chefe da CP"
    );
  });

  it("sinaliza quando a justificativa NAO foi informada (nao passa em silencio)", () => {
    expect(compat().motivos.join(" ")).toContain("NAO informada");
    expect(compat("   ").motivos.join(" ")).toContain("NAO informada");
  });

  it("7. o default nunca e compatibilidade: sem env, a decisao e ABSTER", () => {
    const semEnv = decidirEntidadeNaoLocalizada({
      policy: resolveNoEntityMatchPolicy(undefined),
      criterio: "CNPJ"
    });
    expect(semEnv.decisao).toBe("ABSTER");
  });
});

describe("motivosDaAbstencao", () => {
  it("adapta a primeira linha ao criterio usado", () => {
    expect(motivosDaAbstencao("CNPJ")[0]).toContain("CNPJ informado");
    expect(motivosDaAbstencao("NOME")[0]).toContain("nome/razao social informado");
    expect(motivosDaAbstencao("CNPJ_NOME")[0]).toContain("Nem o CNPJ nem o nome");
    expect(motivosDaAbstencao(null)[0]).toContain("Nao foi possivel estabelecer a identidade");
  });

  it("NUNCA afirma ausencia de processo em nenhum criterio", () => {
    for (const criterio of ["CNPJ", "NOME", "CNPJ_NOME", null] as const) {
      const texto = motivosDaAbstencao(criterio).join(" ").toLowerCase();
      expect(texto).not.toContain("nao ha processo autuado tendo");
      expect(texto).not.toContain("nada consta");
    }
  });
});

describe("politica estreita da emissao por CNPJ (ADR-025)", () => {
  it("resolve so com o valor exato; ABSTER continua o padrao", async () => {
    const m = await import("./noEntityMatchPolicy");
    expect(m.resolveNoEntityMatchPolicy("EMITIR_COM_RFB_E_BUSCA_AMPLIADA")).toBe("EMITIR_COM_RFB_E_BUSCA_AMPLIADA");
    expect(m.resolveNoEntityMatchPolicy("EMITIR_COM_RFB")).toBe("ABSTER");
    expect(m.NO_ENTITY_MATCH_POLICY_VERSION_EMISSAO).toBe("no-entity-match-2.0.0");
  });
  it("fora do pipeline de emissao a politica nova se comporta como ABSTER", async () => {
    const m = await import("./noEntityMatchPolicy");
    const d = m.decidirEntidadeNaoLocalizada({ policy: "EMITIR_COM_RFB_E_BUSCA_AMPLIADA", criterio: "CNPJ" });
    expect(d).toMatchObject({ decisao: "ABSTER", classe: "PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO", modeloCertidao: null });
    expect(d.motivos.join(" ")).toContain("so se aplica na tela autenticada de emissao");
  });
  it("sem justificativa a inicializacao e recusada; COMPAT e ABSTER nao exigem", async () => {
    const m = await import("./noEntityMatchPolicy");
    expect(m.recusaDaPoliticaNaInicializacao("EMITIR_COM_RFB_E_BUSCA_AMPLIADA", "")).toContain("exige NO_ENTITY_MATCH_JUSTIFICATIVA");
    expect(m.recusaDaPoliticaNaInicializacao("EMITIR_COM_RFB_E_BUSCA_AMPLIADA", "Decisao de 07/10/2026; 006797/2026; ADR-025")).toBeNull();
    expect(m.recusaDaPoliticaNaInicializacao("COMPAT_NADA_CONSTA", "")).toBeNull();
    expect(m.recusaDaPoliticaNaInicializacao("ABSTER", "")).toBeNull();
  });
});
