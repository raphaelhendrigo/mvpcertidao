/**
 * DESFECHO E COBERTURA DE UMA EXECUÇÃO — testes do módulo puro.
 *
 * O que se protege aqui é a impossibilidade de apresentar uma execução truncada
 * como concluída, e a recusa de tratar denominador desconhecido como 100%.
 */

import { describe, expect, it } from "vitest";
import {
  CONTAGENS_ZERO,
  avaliarCobertura,
  avaliarPedidoExecucao,
  conferirContagens,
  decidirDesfecho,
  detectarLotePerdido,
  execucaoEstaAtiva,
  somarContagens,
  type Contagens
} from "./execucaoDeteccao";

const CONTAGENS_QUE_FECHAM: Contagens = {
  lidos: 10,
  elegiveis: 6,
  detectados: 4,
  duplicados: 2,
  rejeitados: 3,
  comErro: 1
};

const PROCEDENCIA = {
  modoFonte: "replica" as const,
  snapshotId: "snap-1",
  ambiente: "etcm-replica",
  databaseVerificado: "etcm",
  esquemaVersao: "16.0",
  mecanismo: "COPIA_RESTAURADA",
  atualizadaEm: "2026-09-18T00:00:00.000Z",
  qualidadeAtualidade: "DECLARADA",
  limitacoes: [],
  versaoRegras: "deteccao-v1"
};

describe("contagens", () => {
  it("as duas identidades fecham no caso bom", () => {
    expect(conferirContagens(CONTAGENS_QUE_FECHAM)).toEqual([]);
  });

  it("acusa quando lidos nao bate com a soma das classificacoes", () => {
    const r = conferirContagens({ ...CONTAGENS_QUE_FECHAM, lidos: 11 });
    expect(r.map((p) => p.codigo)).toContain("LIDOS_NAO_FECHAM");
  });

  it("acusa quando elegiveis nao bate com detectados + duplicados", () => {
    const r = conferirContagens({ ...CONTAGENS_QUE_FECHAM, detectados: 5 });
    expect(r.map((p) => p.codigo)).toContain("ELEGIVEIS_NAO_FECHAM");
  });

  it("acusa contagem negativa", () => {
    const r = conferirContagens({ ...CONTAGENS_ZERO, lidos: -1 });
    expect(r.map((p) => p.codigo)).toContain("CONTAGEM_NEGATIVA");
  });

  it("somar preserva as identidades quando as parcelas as preservam", () => {
    const soma = somarContagens(CONTAGENS_QUE_FECHAM, CONTAGENS_QUE_FECHAM);
    expect(conferirContagens(soma)).toEqual([]);
    expect(soma.lidos).toBe(20);
  });
});

describe("cobertura", () => {
  it("denominador desconhecido NAO vira 100%", () => {
    const c = avaliarCobertura(null, 500, false);
    expect(c.fracao).toBeNull();
    expect(c.completa).toBe(false);
    expect(c.explicacao).toMatch(/NAO e o mesmo que ter lido tudo o que existe/i);
  });

  it("denominador zero e 'nao calculavel', nao 100%", () => {
    const c = avaliarCobertura(0, 0, false);
    expect(c.fracao).toBeNull();
    expect(c.completa).toBe(true);
    expect(c.explicacao).toMatch(/nao ha percentual a calcular/i);
  });

  it("truncado nunca e completo, mesmo com fracao alta", () => {
    const c = avaliarCobertura(100, 99, true);
    expect(c.completa).toBe(false);
    expect(c.fracao).toBeCloseTo(0.99);
  });

  it("cobertura parcial declara o que ficou de fora", () => {
    const c = avaliarCobertura(1000, 400, false);
    expect(c.completa).toBe(false);
    expect(c.explicacao).toMatch(/40\.0%/);
  });

  it("cobertura completa quando alcanca o total declarado", () => {
    expect(avaliarCobertura(1000, 1000, false).completa).toBe(true);
  });
});

describe("lote perdido", () => {
  it("sequencia contigua nao acusa nada", () => {
    expect(detectarLotePerdido([1, 2, 3, 4])).toBeNull();
  });

  it("salto na sequencia e um lote lido e nao confirmado", () => {
    const p = detectarLotePerdido([1, 2, 4]);
    expect(p?.codigo).toBe("LOTE_PERDIDO");
  });

  it("lista vazia nao acusa (execucao que nao chegou a confirmar nada)", () => {
    expect(detectarLotePerdido([])).toBeNull();
  });
});

describe("desfecho", () => {
  const base = {
    contagens: CONTAGENS_QUE_FECHAM,
    totalDeclarado: 10,
    truncado: false,
    cancelamentoSolicitado: false,
    erroFatal: null as string | null,
    lotesConfirmados: [1]
  };

  it("cobriu tudo, sem truncar e sem erro: CONCLUIDO", () => {
    expect(decidirDesfecho(base).estado).toBe("CONCLUIDO");
  });

  it("truncado NAO pode ser CONCLUIDO, mesmo tendo lido tudo", () => {
    const r = decidirDesfecho({ ...base, truncado: true });
    expect(r.estado).toBe("PARCIAL");
  });

  it("cobertura incompleta e PARCIAL", () => {
    expect(decidirDesfecho({ ...base, totalDeclarado: 100 }).estado).toBe("PARCIAL");
  });

  it("denominador desconhecido tambem e PARCIAL: nao se declara o que nao se mediu", () => {
    expect(decidirDesfecho({ ...base, totalDeclarado: null }).estado).toBe("PARCIAL");
  });

  it("cancelado e CANCELADO mesmo tendo coberto tudo", () => {
    const r = decidirDesfecho({ ...base, cancelamentoSolicitado: true });
    expect(r.estado).toBe("CANCELADO");
    expect(r.motivo).toMatch(/nenhum lote ficou pela metade/i);
  });

  it("erro fatal vence cancelamento: FALHOU", () => {
    const r = decidirDesfecho({ ...base, erroFatal: "ECONNRESET", cancelamentoSolicitado: true });
    expect(r.estado).toBe("FALHOU");
  });

  it("lote perdido derruba para PARCIAL mesmo com cobertura completa", () => {
    const r = decidirDesfecho({ ...base, lotesConfirmados: [1, 3] });
    expect(r.estado).toBe("PARCIAL");
    expect(r.problemas.map((p) => p.codigo)).toContain("LOTE_PERDIDO");
  });

  it("contagem que nao fecha derruba para PARCIAL", () => {
    const r = decidirDesfecho({ ...base, contagens: { ...CONTAGENS_QUE_FECHAM, lidos: 99 } });
    expect(r.estado).toBe("PARCIAL");
  });
});

describe("pedido de execucao", () => {
  it("fila OPERACAO com modo demo e RECUSADA", () => {
    const r = avaliarPedidoExecucao({
      escopo: "operacao:cnpj",
      fila: "OPERACAO",
      procedencia: { ...PROCEDENCIA, modoFonte: "demo" },
      executor: "teste"
    });
    expect(r.permitido).toBe(false);
    if (!r.permitido) expect(r.codigo).toBe("MODO_NAO_PRODUZ_OPERACAO");
  });

  it("fila de treino com modo demo e permitida", () => {
    const r = avaliarPedidoExecucao({
      escopo: "treino:cnpj",
      fila: "INVESTIGACAO_REGRA",
      procedencia: { ...PROCEDENCIA, modoFonte: "demo", snapshotId: null },
      executor: "teste"
    });
    expect(r.permitido).toBe(true);
  });

  it("fila OPERACAO sem snapshot e RECUSADA", () => {
    const r = avaliarPedidoExecucao({
      escopo: "operacao:cnpj",
      fila: "OPERACAO",
      procedencia: { ...PROCEDENCIA, snapshotId: null },
      executor: "teste"
    });
    expect(r.permitido).toBe(false);
    if (!r.permitido) expect(r.codigo).toBe("SNAPSHOT_AUSENTE");
  });

  it("escopo malformado e recusado: ele e a unidade de exclusividade", () => {
    const r = avaliarPedidoExecucao({
      escopo: "Escopo Com Espaco",
      fila: "OPERACAO",
      procedencia: PROCEDENCIA,
      executor: "teste"
    });
    expect(r.permitido).toBe(false);
    if (!r.permitido) expect(r.codigo).toBe("ESCOPO_INVALIDO");
  });

  it("mecanismo desconhecido e AVISO, nao recusa: detectar e diferente de publicar", () => {
    const r = avaliarPedidoExecucao({
      escopo: "operacao:cnpj",
      fila: "OPERACAO",
      procedencia: { ...PROCEDENCIA, mecanismo: "DESCONHECIDO" },
      executor: "teste"
    });
    expect(r.permitido).toBe(true);
    if (r.permitido) expect(r.avisos.join(" ")).toMatch(/bloqueia a publicacao/i);
  });
});

describe("estados ativos", () => {
  it("CRIADO e EM_EXECUCAO detem o escopo; os outros nao", () => {
    expect(execucaoEstaAtiva("CRIADO")).toBe(true);
    expect(execucaoEstaAtiva("EM_EXECUCAO")).toBe(true);
    expect(execucaoEstaAtiva("PARCIAL")).toBe(false);
    expect(execucaoEstaAtiva("CANCELADO")).toBe(false);
    expect(execucaoEstaAtiva("FALHOU")).toBe(false);
    expect(execucaoEstaAtiva("CONCLUIDO")).toBe(false);
  });
});
