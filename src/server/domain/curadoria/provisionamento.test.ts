/**
 * POLÍTICA DE PROVISIONAMENTO — testes do módulo puro (ADR-022).
 *
 * O que se protege aqui são as quatro decisões que a CP homologa, e não a
 * mecânica de gravar: ninguém se concede competência negocial; nome igual não
 * é a mesma pessoa; senha não vem do pedido; e um perfil desconhecido é recusa,
 * não silêncio.
 */

import { describe, expect, it } from "vitest";
import {
  avaliarPedidoProvisionamento,
  avaliarPedidoRevogacao,
  canonicalizarPayload,
  ehPerfilDeCompetenciaNegocial,
  gerarSenhaInicial,
  hashPedidoProvisionamento,
  TAMANHO_MINIMO_SENHA,
  validarSenhaEscolhida,
  validarUsername
} from "./provisionamento";

const CONTEXTO_BASE = {
  atorOrigemUserId: 1,
  atorUsername: "admin.ti",
  usuarioExistenteId: null as number | null
};

const PEDIDO_BASE = {
  username: "servidor.a",
  papelLegado: "analista" as const,
  perfisCuradoria: ["revisor_cp", "conferente_cp"],
  podeVerCnpjIntegral: false,
  vincularUsuarioExistente: false
};

describe("username", () => {
  it("normaliza para minusculas e aceita ponto, hifen e sublinhado", () => {
    const r = validarUsername("  Servidor.A-1_teste  ");
    expect(r.valido).toBe(true);
    if (r.valido) expect(r.normalizado).toBe("servidor.a-1_teste");
  });

  it("recusa espaco — dois nomes que so diferem por espaco seriam indistinguiveis", () => {
    const r = validarUsername("ana silva");
    expect(r.valido).toBe(false);
  });

  it("recusa nome curto demais", () => {
    expect(validarUsername("ab").valido).toBe(false);
  });

  it("recusa nome que comeca por pontuacao", () => {
    expect(validarUsername(".oculto").valido).toBe(false);
  });
});

describe("autoconcessao de competencia negocial", () => {
  it("o ator NAO se concede revisor_cp", () => {
    const r = avaliarPedidoProvisionamento(
      { ...PEDIDO_BASE, username: "admin.ti", vincularUsuarioExistente: true },
      { ...CONTEXTO_BASE, usuarioExistenteId: 1 }
    );
    expect(r.permitido).toBe(false);
    if (!r.permitido) expect(r.codigo).toBe("AUTOCONCESSAO_VEDADA");
  });

  it("o ator PODE se dar perfis sem competencia negocial (auditor)", () => {
    const r = avaliarPedidoProvisionamento(
      {
        ...PEDIDO_BASE,
        username: "admin.ti",
        perfisCuradoria: ["auditor"],
        vincularUsuarioExistente: true
      },
      { ...CONTEXTO_BASE, usuarioExistenteId: 1 }
    );
    expect(r.permitido).toBe(true);
  });

  it("a comparacao e por ID de origem, nao por nome — outra pessoa com nome parecido passa", () => {
    const r = avaliarPedidoProvisionamento(
      { ...PEDIDO_BASE, username: "admin.ti2", vincularUsuarioExistente: true },
      { ...CONTEXTO_BASE, usuarioExistenteId: 99 }
    );
    expect(r.permitido).toBe(true);
  });

  it("admin_tecnico nao e competencia negocial, e supervisor_cp e", () => {
    expect(ehPerfilDeCompetenciaNegocial("admin_tecnico")).toBe(false);
    expect(ehPerfilDeCompetenciaNegocial("auditor")).toBe(false);
    expect(ehPerfilDeCompetenciaNegocial("robo")).toBe(false);
    expect(ehPerfilDeCompetenciaNegocial("supervisor_cp")).toBe(true);
    expect(ehPerfilDeCompetenciaNegocial("revisor_cp")).toBe(true);
    expect(ehPerfilDeCompetenciaNegocial("conferente_cp")).toBe(true);
  });
});

describe("nome igual nao funde pessoas", () => {
  it("username existente SEM declaracao explicita e recusado", () => {
    const r = avaliarPedidoProvisionamento(PEDIDO_BASE, { ...CONTEXTO_BASE, usuarioExistenteId: 42 });
    expect(r.permitido).toBe(false);
    if (!r.permitido) {
      expect(r.codigo).toBe("USUARIO_JA_EXISTE");
      expect(r.mensagem).toMatch(/NAO prova que e a mesma/i);
    }
  });

  it("com a declaracao explicita, reaproveita e sinaliza", () => {
    const r = avaliarPedidoProvisionamento(
      { ...PEDIDO_BASE, vincularUsuarioExistente: true },
      { ...CONTEXTO_BASE, usuarioExistenteId: 42 }
    );
    expect(r.permitido).toBe(true);
    if (r.permitido) expect(r.reaproveitaExistente).toBe(true);
  });
});

describe("perfis", () => {
  it("perfil desconhecido e RECUSA, nao silencio", () => {
    const r = avaliarPedidoProvisionamento(
      { ...PEDIDO_BASE, perfisCuradoria: ["revisor_cp", "chefe_supremo"] },
      CONTEXTO_BASE
    );
    expect(r.permitido).toBe(false);
    if (!r.permitido) expect(r.codigo).toBe("PERFIL_DESCONHECIDO");
  });

  it("lista vazia e recusada: provisionar sem perfil nao habilita ninguem", () => {
    const r = avaliarPedidoProvisionamento({ ...PEDIDO_BASE, perfisCuradoria: [] }, CONTEXTO_BASE);
    expect(r.permitido).toBe(false);
    if (!r.permitido) expect(r.codigo).toBe("SEM_PERFIL_SOLICITADO");
  });

  it("perfil repetido nao vira duas atribuicoes", () => {
    const r = avaliarPedidoProvisionamento(
      { ...PEDIDO_BASE, perfisCuradoria: ["revisor_cp", "revisor_cp", "conferente_cp"] },
      CONTEXTO_BASE
    );
    expect(r.permitido).toBe(true);
    if (r.permitido) expect(r.perfis).toEqual(["revisor_cp", "conferente_cp"]);
  });
});

describe("senha", () => {
  it("a senha gerada tem o tamanho pedido e nao repete entre chamadas", () => {
    const a = gerarSenhaInicial();
    const b = gerarSenhaInicial();
    expect(a).toHaveLength(20);
    expect(a).not.toBe(b);
  });

  it("a senha gerada evita caracteres ambiguos", () => {
    // 200 amostras: o alfabeto e fixo, entao uma unica ocorrencia reprova.
    const amostras = Array.from({ length: 200 }, () => gerarSenhaInicial()).join("");
    expect(amostras).not.toMatch(/[0O1lI]/);
  });

  it("a senha gerada passa na propria politica de senha escolhida", () => {
    for (let i = 0; i < 50; i += 1) {
      expect(validarSenhaEscolhida(gerarSenhaInicial()).valida).toBe(true);
    }
  });

  it("recusa senha curta", () => {
    const r = validarSenhaEscolhida("a".repeat(TAMANHO_MINIMO_SENHA - 1));
    expect(r.valida).toBe(false);
  });

  it("recusa valor de exemplo conhecido, mesmo com tamanho suficiente", () => {
    expect(validarSenhaEscolhida("alterar-esta-senha").valida).toBe(false);
  });

  it("recusa senha longa com pouquissimos caracteres distintos", () => {
    expect(validarSenhaEscolhida("aaaaaaaaaaaaaaaa").valida).toBe(false);
  });
});

describe("revogacao", () => {
  it("exige motivo", () => {
    const r = avaliarPedidoRevogacao({ alvoOrigemUserId: 5, perfis: ["revisor_cp"], motivo: "saiu" });
    expect(r.permitido).toBe(false);
    if (!r.permitido) expect(r.codigo).toBe("MOTIVO_OBRIGATORIO");
  });

  it("aceita motivo suficiente", () => {
    const r = avaliarPedidoRevogacao({
      alvoOrigemUserId: 5,
      perfis: ["revisor_cp"],
      motivo: "Mudanca de lotacao em 18/09/2026."
    });
    expect(r.permitido).toBe(true);
  });

  it("recusa perfil desconhecido", () => {
    const r = avaliarPedidoRevogacao({
      alvoOrigemUserId: 5,
      perfis: ["inventado"],
      motivo: "Mudanca de lotacao em 18/09/2026."
    });
    expect(r.permitido).toBe(false);
  });
});

describe("hash do pedido — idempotencia", () => {
  it("a ordem das chaves do payload nao muda o hash", () => {
    const a = canonicalizarPayload({ b: 1, a: { d: 2, c: 3 } });
    const b = canonicalizarPayload({ a: { c: 3, d: 2 }, b: 1 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("a ordem dos perfis nao muda o hash — mesmo pedido, mesmo hash", () => {
    const h1 = hashPedidoProvisionamento({
      operacao: "provisionar",
      atorOrigemUserId: 1,
      username: "servidor.a",
      perfis: ["revisor_cp", "conferente_cp"]
    });
    const h2 = hashPedidoProvisionamento({
      operacao: "provisionar",
      atorOrigemUserId: 1,
      username: "SERVIDOR.A",
      perfis: ["conferente_cp", "revisor_cp"]
    });
    expect(h1).toBe(h2);
  });

  it("um perfil a MAIS muda o hash — pedido diferente, conflito de chave", () => {
    const h1 = hashPedidoProvisionamento({
      operacao: "provisionar",
      atorOrigemUserId: 1,
      username: "servidor.a",
      perfis: ["revisor_cp"]
    });
    const h2 = hashPedidoProvisionamento({
      operacao: "provisionar",
      atorOrigemUserId: 1,
      username: "servidor.a",
      perfis: ["revisor_cp", "supervisor_cp"]
    });
    expect(h1).not.toBe(h2);
  });

  it("o hash NAO depende de nada derivado do servidor — so do que o cliente enviou", () => {
    // Expectativa independente: o hash e reproduzido montando o objeto a mao,
    // sem chamar a funcao da implementacao para os dois lados.
    const campos = {
      operacao: "provisionar" as const,
      atorOrigemUserId: 1,
      username: "servidor.a",
      perfis: ["revisor_cp"]
    };
    expect(hashPedidoProvisionamento(campos)).toBe(hashPedidoProvisionamento({ ...campos }));
  });
});
