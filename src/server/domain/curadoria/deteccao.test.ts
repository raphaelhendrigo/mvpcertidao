import { describe, expect, it } from "vitest";
import {
  calcularPrioridade,
  codigoPublico,
  fingerprintAchado,
  montarCaso,
  PRIORIDADE_MAXIMA,
  triarAchado,
  triarLote,
  type Achado
} from "./deteccao";

function achado(overrides: Partial<Achado> = {}): Achado {
  return {
    categoria: "MESMO_CNPJ_VARIOS_CADASTROS",
    chavesOrigem: ["cod_pessoa:101", "cod_pessoa:102"],
    alcanceCadastros: 2,
    processosPotencialmenteAfetados: 0,
    evidenciasDisponiveis: 1,
    diasPendente: 0,
    incerteza: 0.2,
    podeAfetarCertidao: false,
    runId: "run-1",
    snapshotId: "snap-1",
    observacao: null,
    ...overrides
  };
}

describe("triagem — a fila nao recebe 22 mil itens (§9.2)", () => {
  it("CNPJ ausente isolado e sem processo NAO vira caso", () => {
    // Este e o caso dos 22.039 cadastros historicos sem CNPJ valido. Cada um
    // sozinho e um dado faltando, nao um problema acionavel.
    const r = triarAchado(
      achado({
        categoria: "CNPJ_AUSENTE",
        chavesOrigem: ["cod_pessoa:500"],
        alcanceCadastros: 1,
        processosPotencialmenteAfetados: 0,
        podeAfetarCertidao: false
      })
    );
    expect(r.viraCaso).toBe(false);
    if (!r.viraCaso) expect(r.sugestao).toContain("amostra");
  });

  it("mas CNPJ ausente que pode afetar a certidao VIRA caso", () => {
    const r = triarAchado(
      achado({ categoria: "CNPJ_AUSENTE", alcanceCadastros: 1, podeAfetarCertidao: true })
    );
    expect(r.viraCaso).toBe(true);
  });

  it("CNPJ ausente com processo em jogo VIRA caso", () => {
    const r = triarAchado(
      achado({
        categoria: "CNPJ_AUSENTE",
        alcanceCadastros: 1,
        processosPotencialmenteAfetados: 3
      })
    );
    expect(r.viraCaso).toBe(true);
  });

  it("categorias que exigem analise caso a caso sempre viram caso", () => {
    for (const categoria of [
      "MESMO_CNPJ_VARIOS_CADASTROS",
      "NOME_SEMELHANTE_CNPJS_DIFERENTES",
      "CONSOLIDACAO_SEM_HOMOLOGACAO",
      "VINCULO_ORFAO_OU_AMBIGUO"
    ] as const) {
      const r = triarAchado(achado({ categoria, alcanceCadastros: 1 }));
      expect(r.viraCaso, categoria).toBe(true);
    }
  });
});

describe("prioridade explicavel (§9.2)", () => {
  it("afetar a certidao domina o score", () => {
    const comCertidao = calcularPrioridade(achado({ podeAfetarCertidao: true }));
    const sem = calcularPrioridade(achado({ podeAfetarCertidao: false }));
    expect(comCertidao.valor).toBeGreaterThan(sem.valor);
    expect(comCertidao.fatores.map((f) => f.nome)).toContain("afeta-certidao");
  });

  it("a incerteza SOMA pontos, nao subtrai", () => {
    // Um caso que o robo nao sabe decidir e o que mais precisa de humano.
    const incerto = calcularPrioridade(achado({ incerteza: 0.9 }));
    const certo = calcularPrioridade(achado({ incerteza: 0.1 }));
    expect(incerto.valor).toBeGreaterThan(certo.valor);
  });

  it("ausencia de evidencia REDUZ a prioridade", () => {
    const comEvidencia = calcularPrioridade(achado({ evidenciasDisponiveis: 2 }));
    const sem = calcularPrioridade(achado({ evidenciasDisponiveis: 0 }));
    expect(sem.valor).toBeLessThan(comEvidencia.valor);
    expect(sem.fatores.map((f) => f.nome)).toContain("sem-evidencia");
  });

  it("todo fator carrega motivo legivel", () => {
    const p = calcularPrioridade(achado({ podeAfetarCertidao: true, diasPendente: 40 }));
    for (const f of p.fatores) {
      expect(f.motivo.length).toBeGreaterThan(10);
    }
    expect(p.explicacao).toContain("certidao");
  });

  it("o score fica dentro dos limites", () => {
    const extremo = calcularPrioridade(
      achado({
        podeAfetarCertidao: true,
        processosPotencialmenteAfetados: 900,
        alcanceCadastros: 900,
        evidenciasDisponiveis: 9,
        incerteza: 1,
        diasPendente: 900
      })
    );
    expect(extremo.valor).toBeLessThanOrEqual(PRIORIDADE_MAXIMA);

    const minimo = calcularPrioridade(
      achado({ evidenciasDisponiveis: 0, incerteza: 0, diasPendente: 0, alcanceCadastros: 1 })
    );
    expect(minimo.valor).toBeGreaterThanOrEqual(0);
  });
});

describe("fingerprint — a redeteccao reencontra o mesmo caso (§8)", () => {
  it("e estavel entre execucoes diferentes", () => {
    const a = achado({ runId: "run-1", snapshotId: "snap-1" });
    const b = achado({ runId: "run-999", snapshotId: "snap-999" });
    expect(fingerprintAchado(a)).toBe(fingerprintAchado(b));
  });

  it("nao muda quando a prioridade muda", () => {
    const a = achado({ incerteza: 0.1, diasPendente: 0 });
    const b = achado({ incerteza: 0.9, diasPendente: 400 });
    expect(fingerprintAchado(a)).toBe(fingerprintAchado(b));
  });

  it("independe da ordem das chaves de origem", () => {
    const a = achado({ chavesOrigem: ["cod_pessoa:101", "cod_pessoa:102"] });
    const b = achado({ chavesOrigem: ["cod_pessoa:102", "cod_pessoa:101"] });
    expect(fingerprintAchado(a)).toBe(fingerprintAchado(b));
  });

  it("muda quando a categoria muda", () => {
    const a = achado({ categoria: "MESMO_CNPJ_VARIOS_CADASTROS" });
    const b = achado({ categoria: "NOME_SEMELHANTE_CNPJS_DIFERENTES" });
    expect(fingerprintAchado(a)).not.toBe(fingerprintAchado(b));
  });

  it("muda quando as chaves mudam", () => {
    const a = achado({ chavesOrigem: ["cod_pessoa:101"] });
    const b = achado({ chavesOrigem: ["cod_pessoa:999"] });
    expect(fingerprintAchado(a)).not.toBe(fingerprintAchado(b));
  });

  it("o codigo publico e estavel e legivel", () => {
    const c = codigoPublico(achado(), 2026);
    expect(c).toMatch(/^CUR-2026-[0-9A-F]{10}$/);
    expect(codigoPublico(achado({ runId: "outro" }), 2026)).toBe(c);
  });

  it("chaves de origem permanecem STRINGS opacas", () => {
    // Regressao historica: `Number(cod_processo)` ja quebrou este projeto.
    const comZeros = achado({ chavesOrigem: ["cod_processo:000123"] });
    const semZeros = achado({ chavesOrigem: ["cod_processo:123"] });
    expect(fingerprintAchado(comZeros)).not.toBe(fingerprintAchado(semZeros));
  });
});

describe("montagem do caso", () => {
  it("exige dois usuarios por padrao", () => {
    expect(montarCaso(achado(), "OPERACAO", 2026).exigeDoisUsuarios).toBe(true);
  });

  it("categoria de baixo impacto que nao toca a certidao dispensa a dupla", () => {
    const caso = montarCaso(
      achado({ categoria: "FONTE_NAO_COBERTA_OU_TRUNCADA", podeAfetarCertidao: false }),
      "OPERACAO",
      2026
    );
    expect(caso.exigeDoisUsuarios).toBe(false);
  });

  it("mas se toca a certidao, volta a exigir dois", () => {
    const caso = montarCaso(
      achado({ categoria: "FONTE_NAO_COBERTA_OU_TRUNCADA", podeAfetarCertidao: true }),
      "OPERACAO",
      2026
    );
    expect(caso.exigeDoisUsuarios).toBe(true);
  });

  it("o motivo da prioridade vai junto, para aparecer na tela", () => {
    const caso = montarCaso(achado({ podeAfetarCertidao: true }), "OPERACAO", 2026);
    expect(caso.motivoPrioridade.length).toBeGreaterThan(10);
  });
});

describe("triagem de lote", () => {
  it("ordena do mais prioritario para o menos", () => {
    const r = triarLote(
      [
        achado({ chavesOrigem: ["a"], podeAfetarCertidao: false }),
        achado({ chavesOrigem: ["b"], podeAfetarCertidao: true })
      ],
      "OPERACAO",
      2026
    );
    expect(r.casos[0].afetaCertidao).toBe(true);
  });

  it("respeita o teto e DECLARA que truncou", () => {
    const muitos = Array.from({ length: 10 }, (_, i) => achado({ chavesOrigem: [`k${i}`] }));
    const r = triarLote(muitos, "OPERACAO", 2026, 3);
    expect(r.casos).toHaveLength(3);
    expect(r.truncado).toBe(true);
    expect(r.totalAvaliados).toBe(10);
  });

  it("nao marca truncado quando coube tudo", () => {
    const r = triarLote([achado()], "OPERACAO", 2026, 10);
    expect(r.truncado).toBe(false);
  });

  it("registra por que cada achado foi descartado", () => {
    const r = triarLote(
      [
        achado({
          categoria: "CNPJ_AUSENTE",
          chavesOrigem: ["x"],
          alcanceCadastros: 1,
          processosPotencialmenteAfetados: 0,
          podeAfetarCertidao: false
        })
      ],
      "OPERACAO",
      2026
    );
    expect(r.casos).toHaveLength(0);
    expect(r.descartados).toHaveLength(1);
    expect(r.descartados[0].motivo).toContain("nao vira caso");
  });

  it("um lote de 22 mil CNPJs ausentes nao produz fila nenhuma", () => {
    // O cenario que a §9.2 proibe explicitamente.
    const massa = Array.from({ length: 5000 }, (_, i) =>
      achado({
        categoria: "CNPJ_AUSENTE",
        chavesOrigem: [`cod_pessoa:${i}`],
        alcanceCadastros: 1,
        processosPotencialmenteAfetados: 0,
        podeAfetarCertidao: false
      })
    );
    const r = triarLote(massa, "OPERACAO", 2026);
    expect(r.casos).toHaveLength(0);
    expect(r.descartados).toHaveLength(5000);
  });
});
