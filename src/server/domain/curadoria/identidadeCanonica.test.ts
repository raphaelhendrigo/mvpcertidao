import { describe, expect, it } from "vitest";
import {
  avaliarFusaoDeCluster,
  compararPorRaiz,
  novaIdentidadeCanonica,
  resolverPorHashDeNome,
  type CandidatoBlocking,
  type PropostaFusao
} from "./identidadeCanonica";

function candidato(overrides: Partial<CandidatoBlocking> = {}): CandidatoBlocking {
  return {
    entidadeId: novaIdentidadeCanonica(),
    nomePreview: "CONSTRUTORA EXEMPLO",
    cnpjMascarado: null,
    temCnpjValido: false,
    estrategia: "HASH_NOME_NORMALIZADO",
    ...overrides
  };
}

describe("identidade canonica — UUID proprio, nao derivado do dado", () => {
  it("gera identificadores distintos", () => {
    const a = novaIdentidadeCanonica();
    const b = novaIdentidadeCanonica();
    expect(a).not.toBe(b);
  });

  it("nao deriva de nome nem de CNPJ", () => {
    // Duas chamadas com o mesmo contexto produzem identidades diferentes:
    // a identidade nao e funcao do dado, e por isso o dado pode mudar.
    expect(novaIdentidadeCanonica()).not.toBe(novaIdentidadeCanonica());
  });
});

describe("hash de nome e INDICE, nunca identidade (achado 2.B)", () => {
  it("dois homonimos sem CNPJ produzem MULTIPLOS candidatos, nao uma fusao", () => {
    // Este e o caso que o codigo atual colapsa: `chaveCanonica()` devolveria o
    // mesmo hash para os dois, e eles virariam a mesma chave canonica.
    const r = resolverPorHashDeNome([
      candidato({ nomePreview: "TRANSPORTES SAO JOAO" }),
      candidato({ nomePreview: "TRANSPORTES SAO JOAO" })
    ]);
    expect(r.tipo).toBe("MULTIPLOS_CANDIDATOS");
    if (r.tipo === "MULTIPLOS_CANDIDATOS") {
      expect(r.candidatos).toHaveLength(2);
      expect(r.candidatos[0].entidadeId).not.toBe(r.candidatos[1].entidadeId);
      expect(r.exigeConfirmacaoHumana).toBe(true);
    }
  });

  it("um unico candidato AINDA exige confirmacao humana", () => {
    const r = resolverPorHashDeNome([candidato()]);
    expect(r.tipo).toBe("CANDIDATO_UNICO");
    if (r.tipo === "CANDIDATO_UNICO") expect(r.exigeConfirmacaoHumana).toBe(true);
  });

  it("nenhum candidato e um estado proprio, distinto de erro", () => {
    expect(resolverPorHashDeNome([]).tipo).toBe("NENHUM_CANDIDATO");
  });

  it("nao existe desfecho que afirme identidade confirmada", () => {
    // Guarda de contrato: se alguem adicionar um caso "IDENTIDADE_CONFIRMADA",
    // este teste precisa ser reescrito de forma consciente.
    const tipos = [
      resolverPorHashDeNome([]).tipo,
      resolverPorHashDeNome([candidato()]).tipo,
      resolverPorHashDeNome([candidato(), candidato()]).tipo
    ];
    expect(tipos).toEqual(["NENHUM_CANDIDATO", "CANDIDATO_UNICO", "MULTIPLOS_CANDIDATOS"]);
  });
});

describe("fusao de cluster — transitividade cega (§6)", () => {
  const a = "aaaaaaaa-0000-0000-0000-000000000001";
  const b = "bbbbbbbb-0000-0000-0000-000000000002";
  const c = "cccccccc-0000-0000-0000-000000000003";

  function proposta(overrides: Partial<PropostaFusao> = {}): PropostaFusao {
    return {
      membros: [a, b],
      paresComEvidencia: [{ a, b, evidencias: ["ev-1"] }],
      restricoes: [],
      cnpjHashPorMembro: { [a]: null, [b]: null },
      ...overrides
    };
  }

  it("aprova um par com evidencia propria", () => {
    expect(avaliarFusaoDeCluster(proposta()).permitida).toBe(true);
  });

  it("recusa A=B=C quando o par A-C nao tem evidencia propria", () => {
    const r = avaliarFusaoDeCluster(
      proposta({
        membros: [a, b, c],
        paresComEvidencia: [
          { a, b, evidencias: ["ev-1"] },
          { a: b, b: c, evidencias: ["ev-2"] }
        ],
        cnpjHashPorMembro: { [a]: null, [b]: null, [c]: null }
      })
    );
    expect(r.permitida).toBe(false);
    if (!r.permitida) expect(r.codigo).toBe("TRANSITIVIDADE_CEGA");
  });

  it("aprova o cluster de tres quando os TRES pares tem evidencia", () => {
    const r = avaliarFusaoDeCluster(
      proposta({
        membros: [a, b, c],
        paresComEvidencia: [
          { a, b, evidencias: ["ev-1"] },
          { a: b, b: c, evidencias: ["ev-2"] },
          { a, b: c, evidencias: ["ev-3"] }
        ],
        cnpjHashPorMembro: { [a]: null, [b]: null, [c]: null }
      })
    );
    expect(r.permitida).toBe(true);
  });

  it("par sem evidencia nenhuma nao conta como evidencia", () => {
    const r = avaliarFusaoDeCluster(proposta({ paresComEvidencia: [{ a, b, evidencias: [] }] }));
    expect(r.permitida).toBe(false);
    if (!r.permitida) expect(r.codigo).toBe("TRANSITIVIDADE_CEGA");
  });

  it("restricao cannot-link vence a evidencia", () => {
    const r = avaliarFusaoDeCluster(
      proposta({ restricoes: [{ a, b, motivo: "Revisor confirmou entidades distintas." }] })
    );
    expect(r.permitida).toBe(false);
    if (!r.permitida) expect(r.codigo).toBe("VIOLA_RESTRICAO_NAO_LIGAR");
  });

  it("a restricao vale nos dois sentidos do par", () => {
    const r = avaliarFusaoDeCluster(proposta({ restricoes: [{ a: b, b: a, motivo: "invertido" }] }));
    expect(r.permitida).toBe(false);
    if (!r.permitida) expect(r.codigo).toBe("VIOLA_RESTRICAO_NAO_LIGAR");
  });

  it("CNPJs validos diferentes impedem a fusao", () => {
    const r = avaliarFusaoDeCluster(
      proposta({ cnpjHashPorMembro: { [a]: "hash-um", [b]: "hash-outro" } })
    );
    expect(r.permitida).toBe(false);
    if (!r.permitida) expect(r.codigo).toBe("IDENTIFICADORES_CONFLITANTES");
  });

  it("o mesmo CNPJ nos dois membros nao impede", () => {
    const r = avaliarFusaoDeCluster(proposta({ cnpjHashPorMembro: { [a]: "h", [b]: "h" } }));
    expect(r.permitida).toBe(true);
  });

  it("recusa cluster com menos de dois membros distintos", () => {
    const r = avaliarFusaoDeCluster(proposta({ membros: [a, a] }));
    expect(r.permitida).toBe(false);
    if (!r.permitida) expect(r.codigo).toBe("MEMBROS_INSUFICIENTES");
  });
});

describe("raiz de CNPJ orienta a busca, nao apaga o estabelecimento (§3.1, §9.1)", () => {
  it("mesma raiz e mesmo estabelecimento: pode fundir", () => {
    const r = compararPorRaiz("12345678000199", "12345678000199");
    expect(r.mesmoEstabelecimento).toBe(true);
    expect(r.podeFundir).toBe(true);
    expect(r.relacaoSugerida).toBe("MESMO_ESTABELECIMENTO");
  });

  it("mesma raiz, estabelecimentos diferentes: NAO funde", () => {
    // Matriz e filial. Sao pesquisadas juntas, mas nao sao duplicidade.
    const r = compararPorRaiz("12345678000199", "12345678000280");
    expect(r.mesmaRaiz).toBe(true);
    expect(r.mesmoEstabelecimento).toBe(false);
    expect(r.podeFundir).toBe(false);
    expect(r.relacaoSugerida).toBe("ESTABELECIMENTOS_MESMA_RAIZ");
  });

  it("raizes diferentes sao entidades distintas", () => {
    const r = compararPorRaiz("12345678000199", "99999999000199");
    expect(r.mesmaRaiz).toBe(false);
    expect(r.podeFundir).toBe(false);
    expect(r.relacaoSugerida).toBe("ENTIDADES_DISTINTAS");
  });

  it("CNPJ ausente torna a comparacao inconclusiva, nao negativa", () => {
    expect(compararPorRaiz(null, "12345678000199").relacaoSugerida).toBe("INCONCLUSIVO");
    expect(compararPorRaiz("12345678000199", null).relacaoSugerida).toBe("INCONCLUSIVO");
    expect(compararPorRaiz(null, null).podeFundir).toBe(false);
  });

  it("preserva zeros a esquerda e nao trata o CNPJ como numero", () => {
    // 99970001000126 e 99970001000207: mesma raiz, estabelecimentos diferentes.
    const r = compararPorRaiz("99970001000126", "99970001000207");
    expect(r.mesmaRaiz).toBe(true);
    expect(r.mesmoEstabelecimento).toBe(false);
  });

  it("aceita o formato alfanumerico sem converter para numero", () => {
    const r = compararPorRaiz("12ABC34501DE35", "12ABC34501DE35");
    expect(r.mesmaRaiz).toBe(true);
    expect(r.mesmoEstabelecimento).toBe(true);
  });

  it("alfanumerico com estabelecimento diferente nao funde", () => {
    const r = compararPorRaiz("12ABC34501DE35", "12ABC34502DE99");
    expect(r.mesmaRaiz).toBe(true);
    expect(r.mesmoEstabelecimento).toBe(false);
    expect(r.podeFundir).toBe(false);
  });
});
