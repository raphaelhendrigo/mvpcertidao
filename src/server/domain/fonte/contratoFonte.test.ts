import { describe, expect, it } from "vitest";
import {
  avaliarAtualidade,
  descreverFonte,
  ehMecanismoContinuo,
  MECANISMOS_DISPONIBILIZACAO,
  resolverModoFonte,
  type ConfiguracaoFonte,
  type IdentidadeFonte
} from "./contratoFonte";

const AGORA = new Date("2026-09-17T12:00:00.000Z");

function fonte(overrides: Partial<IdentidadeFonte> = {}): IdentidadeFonte {
  return {
    modo: "replica",
    ambiente: "etcm-homologacao",
    databaseVerificado: "etcm",
    esquemaVersao: null,
    mecanismo: "DESCONHECIDO",
    atualizadaEm: null,
    qualidadeAtualidade: "DESCONHECIDA",
    leituraInicio: null,
    leituraFim: null,
    limitacoesCobertura: [],
    ...overrides
  };
}

function config(overrides: Partial<ConfiguracaoFonte> = {}): ConfiguracaoFonte {
  return {
    modoBruto: "replica",
    producaoAutorizada: false,
    producaoSomenteLeituraConfirmada: false,
    ...overrides
  };
}

describe("desconhecida NAO e o mesmo que defasada", () => {
  it("sem instante de atualizacao, a situacao e DESCONHECIDA", () => {
    const r = avaliarAtualidade(fonte(), AGORA, 24);
    expect(r.situacao).toBe("DESCONHECIDA");
    expect(r.idadeHoras).toBeNull();
  });

  it("qualidade DESCONHECIDA anula um instante declarado", () => {
    const r = avaliarAtualidade(
      fonte({ atualizadaEm: "2026-09-17T11:00:00.000Z", qualidadeAtualidade: "DESCONHECIDA" }),
      AGORA,
      24
    );
    expect(r.situacao).toBe("DESCONHECIDA");
  });

  it("desconhecida nao sustenta conclusao negativa", () => {
    expect(avaliarAtualidade(fonte(), AGORA, 24).sustentaConclusaoNegativa).toBe(false);
  });

  it("data invalida vira DESCONHECIDA, nao erro", () => {
    const r = avaliarAtualidade(fonte({ atualizadaEm: "ontem", qualidadeAtualidade: "DECLARADA" }), AGORA, 24);
    expect(r.situacao).toBe("DESCONHECIDA");
  });

  it("instante no FUTURO vira DESCONHECIDA", () => {
    // Relogio errado ou configuracao errada. Confiar seria pior.
    const r = avaliarAtualidade(
      fonte({ atualizadaEm: "2026-09-18T12:00:00.000Z", qualidadeAtualidade: "MEDIDA" }),
      AGORA,
      24
    );
    expect(r.situacao).toBe("DESCONHECIDA");
    expect(r.sustentaConclusaoNegativa).toBe(false);
  });
});

describe("atualidade conhecida", () => {
  it("dentro da tolerancia sustenta conclusao negativa", () => {
    const r = avaliarAtualidade(
      fonte({ atualizadaEm: "2026-09-17T06:00:00.000Z", qualidadeAtualidade: "MEDIDA" }),
      AGORA,
      24
    );
    expect(r.situacao).toBe("ATUAL");
    expect(r.idadeHoras).toBeCloseTo(6, 1);
    expect(r.sustentaConclusaoNegativa).toBe(true);
  });

  it("acima da tolerancia e DEFASADA e nao sustenta negativa", () => {
    const r = avaliarAtualidade(
      fonte({ atualizadaEm: "2026-09-10T12:00:00.000Z", qualidadeAtualidade: "MEDIDA" }),
      AGORA,
      24
    );
    expect(r.situacao).toBe("DEFASADA");
    expect(r.idadeHoras).toBeCloseTo(168, 0);
    expect(r.sustentaConclusaoNegativa).toBe(false);
  });

  it("modo demo nunca sustenta conclusao, mesmo recem-atualizado", () => {
    const r = avaliarAtualidade(
      fonte({ modo: "demo", atualizadaEm: "2026-09-17T11:59:00.000Z", qualidadeAtualidade: "MEDIDA" }),
      AGORA,
      24
    );
    expect(r.sustentaConclusaoNegativa).toBe(false);
    expect(r.explicacao).toContain("sinteticos");
  });
});

describe("mecanismo de disponibilizacao", () => {
  it("copia restaurada NAO e continua", () => {
    expect(ehMecanismoContinuo("COPIA_RESTAURADA")).toBe(false);
  });

  it("desconhecido NAO e continua", () => {
    expect(ehMecanismoContinuo("DESCONHECIDO")).toBe(false);
  });

  it.each(["REPLICACAO_TRANSACIONAL", "ALWAYS_ON_SECUNDARIA", "LOG_SHIPPING", "CDC", "CHANGE_TRACKING"] as const)(
    "%s e continuo",
    (m) => {
      expect(ehMecanismoContinuo(m)).toBe(true);
    }
  );

  it("todo mecanismo declarado tem veredito", () => {
    for (const m of MECANISMOS_DISPONIBILIZACAO) {
      expect(typeof ehMecanismoContinuo(m)).toBe("boolean");
    }
  });
});

describe("modo de producao entregue PREPARADO e DESATIVADO (§7)", () => {
  it("recusa production_readonly sem autorizacao registrada", () => {
    const r = resolverModoFonte(config({ modoBruto: "production_readonly" }));
    expect(r.permitido).toBe(false);
    if (!r.permitido) expect(r.codigo).toBe("PRODUCAO_NAO_AUTORIZADA");
  });

  it("autorizacao para LER nao basta: exige confirmacao de somente leitura", () => {
    const r = resolverModoFonte(
      config({ modoBruto: "production_readonly", producaoAutorizada: true })
    );
    expect(r.permitido).toBe(false);
    if (!r.permitido) {
      expect(r.codigo).toBe("PRODUCAO_NAO_AUTORIZADA");
      expect(r.mensagem).toContain("somente leitura");
    }
  });

  it("com os dois reconhecimentos, o modo e permitido e avisa", () => {
    const r = resolverModoFonte(
      config({
        modoBruto: "production_readonly",
        producaoAutorizada: true,
        producaoSomenteLeituraConfirmada: true
      })
    );
    expect(r.permitido).toBe(true);
    if (r.permitido) {
      expect(r.modo).toBe("production_readonly");
      expect(r.avisos.join(" ")).toContain("Nenhum caminho da aplicacao pode escrever");
    }
  });
});

describe("default seguro do modo", () => {
  it("vazio vira demo, nunca replica", () => {
    const r = resolverModoFonte(config({ modoBruto: "" }));
    expect(r.permitido).toBe(true);
    if (r.permitido) expect(r.modo).toBe("demo");
  });

  it("erro de digitacao e RECUSADO, nao promovido", () => {
    // "replcia" nao pode virar `replica` por gentileza do parser.
    const r = resolverModoFonte(config({ modoBruto: "replcia" }));
    expect(r.permitido).toBe(false);
    if (!r.permitido) expect(r.codigo).toBe("MODO_DESCONHECIDO");
  });

  it("modo replica avisa sobre o mecanismo real", () => {
    const r = resolverModoFonte(config({ modoBruto: "replica" }));
    expect(r.permitido).toBe(true);
    if (r.permitido) expect(r.avisos.join(" ")).toContain("DBA");
  });
});

describe("descricao para o operador", () => {
  it("diz claramente quando o mecanismo nao foi confirmado", () => {
    const f = fonte();
    const texto = descreverFonte(f, avaliarAtualidade(f, AGORA, 24));
    expect(texto).toContain("NAO CONFIRMADO");
  });

  it("marca copia restaurada como estatica", () => {
    const f = fonte({ mecanismo: "COPIA_RESTAURADA" });
    const texto = descreverFonte(f, avaliarAtualidade(f, AGORA, 24));
    expect(texto).toContain("estatico");
  });

  it("nao vaza topologia", () => {
    const f = fonte({ databaseVerificado: "etcm", limitacoesCobertura: ["Texto no Arquivo nao coberto"] });
    const texto = descreverFonte(f, avaliarAtualidade(f, AGORA, 24));
    for (const proibido of ["SQL2022", "localhost", "1433", "Data Source"]) {
      expect(texto).not.toContain(proibido);
    }
    expect(texto).toContain("Texto no Arquivo nao coberto");
  });
});
