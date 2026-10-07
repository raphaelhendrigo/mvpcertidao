import { describe, expect, it } from "vitest";
import {
  TAMANHO_MINIMO_CHAVE,
  assertChaveiroAptoParaGerar,
  construirChaveiro,
  inventarioDeEras,
  pseudonimizarComChaveiro,
  verificarComChaveiro,
  type PseudonymizationKeyring
} from "./pseudonymizationKeyring";
import { legacyHash } from "./pseudonimizacao";

// CNPJ SINTETICO com DV valido.
const CNPJ = "99970011000161";
const CHAVE_2 = "chave-da-era-2-com-material-suficientemente-longo";
const CHAVE_3 = "chave-da-era-3-completamente-diferente-e-longa";
const SAL_LEGADO = "sal-antigo-da-era-1";

function chaveiro(ativa: string, anteriores: Record<string, string>): PseudonymizationKeyring {
  return construirChaveiro({
    activeKeyId: ativa,
    activeKeyMaterial: ativa === "2" ? CHAVE_2 : ativa === "3" ? CHAVE_3 : SAL_LEGADO,
    chavesAnterioresJson: JSON.stringify(anteriores)
  });
}

describe("construcao do chaveiro", () => {
  it("marca a era ativa como geradora e as demais como somente verificacao", () => {
    const k = chaveiro("3", { "1": SAL_LEGADO.padEnd(TAMANHO_MINIMO_CHAVE, "x"), "2": CHAVE_2 });
    expect(k.keys["3"].somenteVerificacao).toBe(false);
    expect(k.keys["2"].somenteVerificacao).toBe(true);
    expect(k.verificationOnlyKeyIds).toContain("2");
  });

  it("recusa JSON invalido SEM colocar o conteudo na mensagem (e material secreto)", () => {
    expect(() =>
      construirChaveiro({ activeKeyId: "2", activeKeyMaterial: CHAVE_2, chavesAnterioresJson: "{nao-json" })
    ).toThrowError(/nao e JSON/i);
    try {
      construirChaveiro({ activeKeyId: "2", activeKeyMaterial: CHAVE_2, chavesAnterioresJson: "segredo-vazado" });
    } catch (e) {
      expect((e as Error).message).not.toContain("segredo-vazado");
    }
  });

  it("recusa era anterior com material curto", () => {
    expect(() =>
      construirChaveiro({ activeKeyId: "3", activeKeyMaterial: CHAVE_3, chavesAnterioresJson: '{"2":"curta"}' })
    ).toThrowError(/menor que/i);
  });
});

describe("geracao usa SOMENTE a era ativa", () => {
  it("gera no formato versionado da era ativa", () => {
    const k = chaveiro("3", { "2": CHAVE_2 });
    expect(pseudonimizarComChaveiro(CNPJ, k)).toMatch(/^v3:[0-9a-f]{64}$/);
  });

  it("a era legada ativa preserva o formato antigo byte a byte", () => {
    const k = construirChaveiro({ activeKeyId: "1", activeKeyMaterial: SAL_LEGADO });
    expect(pseudonimizarComChaveiro(CNPJ, k)).toBe(legacyHash(CNPJ, SAL_LEGADO));
  });

  it("recusa gerar quando a chave ativa tem entropia insuficiente", () => {
    const k: PseudonymizationKeyring = {
      activeKeyId: "9",
      keys: { "9": { material: "curta", somenteVerificacao: false } },
      verificationOnlyKeyIds: []
    };
    expect(() => assertChaveiroAptoParaGerar(k)).toThrowError(/menos de 32/i);
  });

  it("recusa gerar quando a era ativa esta marcada como somente verificacao", () => {
    const k: PseudonymizationKeyring = {
      activeKeyId: "2",
      keys: { "2": { material: CHAVE_2, somenteVerificacao: true } },
      verificationOnlyKeyIds: ["2"]
    };
    expect(() => assertChaveiroAptoParaGerar(k)).toThrowError(/somente verificacao/i);
  });
});

describe("verificacao em MULTIPLAS eras (o defeito que isto corrige)", () => {
  it("verifica hash da era ANTERIOR depois de uma segunda rotacao", () => {
    // Cenario: hash gerado na era 2; hoje a era ativa e 3.
    const keyringEra2 = chaveiro("2", {});
    const hashEra2 = pseudonimizarComChaveiro(CNPJ, keyringEra2);

    const hoje = chaveiro("3", { "2": CHAVE_2 });
    const r = verificarComChaveiro(CNPJ, hashEra2, hoje);
    expect(r).toEqual({ situacao: "corresponde", keyId: "2" });
  });

  it("verifica hash LEGADO com o sal antigo", () => {
    const hoje = chaveiro("3", { "1": SAL_LEGADO.padEnd(TAMANHO_MINIMO_CHAVE, "x"), "2": CHAVE_2 });
    // reconstroi o chaveiro com o sal legado exato
    hoje.keys["1"] = { material: SAL_LEGADO, somenteVerificacao: true };
    const r = verificarComChaveiro(CNPJ, legacyHash(CNPJ, SAL_LEGADO), hoje);
    expect(r).toEqual({ situacao: "corresponde", keyId: "1" });
  });

  it("era DESCONHECIDA devolve estado proprio, nunca 'nao corresponde'", () => {
    // Este e o ponto central: sem a chave, NAO se pode afirmar que nao bate.
    const daEra2 = pseudonimizarComChaveiro(CNPJ, chaveiro("2", {}));
    const semAEra2 = chaveiro("3", {});
    expect(verificarComChaveiro(CNPJ, daEra2, semAEra2)).toEqual({
      situacao: "era_desconhecida",
      keyId: "2"
    });
  });

  it("NUNCA faz fallback silencioso para a chave ativa", () => {
    const daEra2 = pseudonimizarComChaveiro(CNPJ, chaveiro("2", {}));
    const semAEra2 = chaveiro("3", {});
    const r = verificarComChaveiro(CNPJ, daEra2, semAEra2);
    expect(r.situacao).not.toBe("nao_corresponde");
    expect(r.situacao).not.toBe("corresponde");
  });

  it("CNPJ diferente na MESMA era devolve nao_corresponde", () => {
    const k = chaveiro("3", {});
    const hash = pseudonimizarComChaveiro(CNPJ, k);
    expect(verificarComChaveiro("99970012000106", hash, k)).toEqual({
      situacao: "nao_corresponde",
      keyId: "3"
    });
  });

  it("hash malformado devolve hash_invalido", () => {
    expect(verificarComChaveiro(CNPJ, "lixo", chaveiro("3", {}))).toEqual({ situacao: "hash_invalido" });
  });
});

describe("teste arquitetural: a era e decidida em UM lugar", () => {
  it("nenhum servico chama hashCnpj direto (todos usam pseudonimizacaoApp)", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const raiz = path.resolve(__dirname, "..");
    // Modulos que PODEM usar a primitiva: a propria implementacao e os testes.
    const permitidos = ["cnpj.ts", "pseudonimizacao.ts", "pseudonimizacaoApp.ts", "pseudonymizationKeyring.ts"];

    const infratores: string[] = [];
    const andar = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const alvo = path.join(dir, e.name);
        if (e.isDirectory()) {
          andar(alvo);
          continue;
        }
        if (!e.name.endsWith(".ts") || e.name.endsWith(".test.ts")) continue;
        if (permitidos.includes(e.name)) continue;
        if (/\bhashCnpj\s*\(/.test(fs.readFileSync(alvo, "utf8"))) {
          infratores.push(path.relative(raiz, alvo).split(path.sep).join("/"));
        }
      }
    };
    andar(path.resolve(__dirname, "../.."));

    expect(
      infratores,
      `chamam hashCnpj direto (a era ficaria inconsistente numa rotacao): ${infratores.join(", ")}`
    ).toEqual([]);
  });
});

describe("inventario de eras", () => {
  it("lista as eras sem NUNCA expor material", () => {
    const k = chaveiro("3", { "2": CHAVE_2 });
    const inv = inventarioDeEras(k);
    expect(inv.map((e) => e.keyId)).toEqual(["2", "3"]);
    expect(inv.find((e) => e.keyId === "3")?.ativa).toBe(true);
    expect(JSON.stringify(inv)).not.toContain(CHAVE_2);
    expect(JSON.stringify(inv)).not.toContain(CHAVE_3);
  });
});
