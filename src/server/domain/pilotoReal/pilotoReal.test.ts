import { describe, expect, it } from "vitest";
import { alocar, planejarOnda, pesoSorteio, type EntidadeUniverso } from "./amostragemOnda";
import { exibirCadastros, mascararCnpj, mascararNome, mascararProcesso, sinaisDerivados, type CadastroBruto } from "./mascaramento";
import { MARCA_DAGUA_PILOTO, montarSimulacao } from "./simulacaoCertidao";
import { compararInventarios, hashDoInventario, montarInventario, tabelasDoInventario, TABELAS_APLICAVEIS_PILOTO } from "./inventarioSnapshot";
import { achadoDaEntidade, categoriaDaEntidade, type LinhaEntidadeSnapshot } from "./leitorSnapshotReal";
import { fingerprintAchado, triarAchado } from "../curadoria/deteccao";
import { dataBr, idadeEmDias } from "./pilotoService";

// Dados 100% SINTETICOS: nenhum valor aqui vem do snapshot.
function entidade(chave: string, classe: string, extra: Partial<EntidadeUniverso> = {}): EntidadeUniverso {
  return {
    chave,
    runId: "run-sintetico",
    classeQualidade: classe,
    requerRevisao: true,
    totalProcessos: 3,
    cadastros: 1,
    suspeitosPf: 0,
    evidencias: 2,
    revisoesLegado: 0,
    ...extra
  };
}

function universoSintetico(): EntidadeUniverso[] {
  const u: EntidadeUniverso[] = [];
  for (let i = 0; i < 200; i += 1) u.push(entidade(`sem-${i}`, "CADASTRO_SEM_CNPJ"));
  for (let i = 0; i < 153; i += 1) u.push(entidade(`uni-${i}`, "CNPJ_VALIDO_UNICO"));
  for (let i = 0; i < 43; i += 1) u.push(entidade(`dup-${i}`, "CNPJ_VALIDO_DUPLICADO"));
  for (let i = 0; i < 4; i += 1) u.push(entidade(`inv-${i}`, "CNPJ_INVALIDO"));
  return u;
}

describe("amostragem da onda", () => {
  it("aloca proporcional com minimo por estrato e soma exata", () => {
    const a = alocar(
      [
        { estrato: "A", populacao: 200 },
        { estrato: "B", populacao: 153 },
        { estrato: "C", populacao: 43 },
        { estrato: "D", populacao: 4 }
      ],
      24,
      4
    );
    expect(a.reduce((s, x) => s + x.selecionados, 0)).toBe(24);
    expect(Object.fromEntries(a.map((x) => [x.estrato, x.selecionados]))).toEqual({ A: 9, B: 7, C: 4, D: 4 });
  });

  it("minimo nunca passa da populacao do estrato", () => {
    const a = alocar([{ estrato: "X", populacao: 2 }, { estrato: "Y", populacao: 100 }], 10, 4);
    expect(a.find((x) => x.estrato === "X")?.selecionados).toBe(2);
    expect(a.reduce((s, x) => s + x.selecionados, 0)).toBe(10);
  });

  it("e deterministica pela semente e explica cada item", () => {
    const u = universoSintetico();
    const p1 = planejarOnda(u, { tamanho: 24, semente: "semente-teste", minimoPorEstrato: 4 });
    const p2 = planejarOnda([...u].reverse(), { tamanho: 24, semente: "semente-teste", minimoPorEstrato: 4 });
    expect(p1.itens.map((i) => i.chaveEntidade).sort()).toEqual(p2.itens.map((i) => i.chaveEntidade).sort());
    expect(p1.itens).toHaveLength(24);
    expect(p1.itens.every((i) => i.motivoSelecao.includes("Estrato"))).toBe(true);
    const p3 = planejarOnda(u, { tamanho: 24, semente: "outra-semente", minimoPorEstrato: 4 });
    expect(p3.itens.map((i) => i.chaveEntidade).sort()).not.toEqual(p1.itens.map((i) => i.chaveEntidade).sort());
  });

  it("nova onda nunca repete entidade ja sorteada", () => {
    const u = universoSintetico();
    const p1 = planejarOnda(u, { tamanho: 24, semente: "s-onda-1", minimoPorEstrato: 4 });
    const ja = new Set(p1.itens.map((i) => i.chaveEntidade));
    const p2 = planejarOnda(u, { tamanho: 24, semente: "s-onda-2", minimoPorEstrato: 4, jaSelecionadas: ja });
    expect(p2.itens.some((i) => ja.has(i.chaveEntidade))).toBe(false);
    expect(p2.excluidosPorOndaAnterior).toBe(24);
  });

  it("recusa onda grande demais ou sem semente", () => {
    expect(() => planejarOnda(universoSintetico(), { tamanho: 400, semente: "semente-ok", minimoPorEstrato: 4 })).toThrow();
    expect(() => planejarOnda(universoSintetico(), { tamanho: 24, semente: "x", minimoPorEstrato: 4 })).toThrow();
  });

  it("peso do sorteio e SHA-256 de semente:chave", () => {
    expect(pesoSorteio("s", "k")).toMatch(/^[0-9a-f]{64}$/);
    expect(pesoSorteio("s", "k")).toBe(pesoSorteio("s", "k"));
  });
});

describe("mascaramento", () => {
  it("nome vira iniciais; CNPJ perde todos os digitos; processo fica tipo e ano", () => {
    expect(mascararNome("ACME COMERCIO DE PECAS LTDA")).toBe("A. C. P. L.");
    expect(mascararNome("")).toBe("(sem nome)");
    expect(mascararCnpj("12.***.***/****-34")).toBe("**.***.***/****-**");
    expect(mascararCnpj("SEM-CNPJ")).toBe("sem CNPJ");
    expect(mascararProcesso("TC/****12/2019")).toBe("TC/…/2019");
    expect(mascararProcesso(null)).toBeNull();
  });

  const cadastros: CadastroBruto[] = [
    { codPessoa: 30, nomeHash: "h1", nomePreview: "EMPRESA SINTETICA UM", origemMatch: "cnpj", temCnpj: true, possivelPfMigrada: false, qualidade: "alta" },
    { codPessoa: 10, nomeHash: "h1", nomePreview: "EMPRESA SINTETICA UM", origemMatch: "nome", temCnpj: false, possivelPfMigrada: true, qualidade: "baixa" },
    { codPessoa: 20, nomeHash: "h2", nomePreview: "OUTRO NOME SINTETICO", origemMatch: "cnpj+nome", temCnpj: true, possivelPfMigrada: false, qualidade: "alta" }
  ];

  it("nivel PADRAO esconde nome e cod_pessoa; grupos de nome vem do hash", () => {
    const e = exibirCadastros(cadastros, "PADRAO");
    expect(e.map((c) => c.rotulo)).toEqual(["C1", "C2", "C3"]);
    expect(e.every((c) => c.codPessoa === null)).toBe(true);
    expect(e.some((c) => c.nome.includes("SINTETICA"))).toBe(false);
    expect(e[0].grupoNome).toBe(e[2].grupoNome); // cod 10 e 30 tem o mesmo nome_hash
    expect(e[1].grupoNome).not.toBe(e[0].grupoNome);
  });

  it("nivel AMPLIADO mostra o valor guardado no snapshot", () => {
    const e = exibirCadastros(cadastros, "AMPLIADO");
    expect(e[0].codPessoa).toBe(10);
    expect(e[0].nome).toBe("EMPRESA SINTETICA UM");
  });

  it("sinais derivados nao expõem valor", () => {
    const s = sinaisDerivados(cadastros);
    expect(s).toMatchObject({ totalCadastros: 3, nomesDistintos: 2, todosComMesmoNome: false, cadastrosComCnpj: 2, suspeitosPfMigrada: 1 });
    expect(JSON.stringify(s)).not.toContain("SINTETICA");
  });
});

describe("simulacao de certidao", () => {
  it("sempre marca SEM VALIDADE e nunca traz numero, autenticacao ou assinatura", () => {
    const s = montarSimulacao({
      codigoCaso: "CUR-2026-ABCDEF0123",
      estadoCaso: "PUBLICADO_NA_CAMADA_CURADA",
      snapshotId: "SNAPREAL-20260101-00000000",
      dataCorteDados: "01/01/2026",
      classeQualidadeLegado: "CNPJ_VALIDO_DUPLICADO",
      classeCertidao1Legado: "CONSTA_PROCESSO",
      classeCertidao2Legado: "REVISAO_MANUAL_OBRIGATORIA",
      publicacaoVigente: { relacao: "MESMO_ESTABELECIMENTO", publicadoEm: "2026-09-24T00:00:00Z" },
      resultadoHumano: "CONFIRMAR_CORRECAO_PROPOSTA",
      relacaoHumana: "MESMO_ESTABELECIMENTO"
    });
    expect(s.marcaDagua).toBe(MARCA_DAGUA_PILOTO);
    expect(s.semValidade).toBe(true);
    const texto = JSON.stringify(s).toLowerCase();
    for (const proibido of ["numero da certidao", "codigo de autenticidade", "assinatura", "certifica que"]) {
      expect(texto).not.toContain(proibido);
    }
    expect(s.efeitoHipotetico).toMatch(/Se esta decisao valesse fora do piloto/);
    expect(s.comparacaoLegado.rotulo).toMatch(/LEGADO NAO HOMOLOGADO/);
  });

  it("sem decisao humana concluida nao antecipa efeito", () => {
    const s = montarSimulacao({
      codigoCaso: "CUR-X",
      estadoCaso: "NOVO",
      snapshotId: "SNAPREAL-20260101-00000000",
      dataCorteDados: "01/01/2026",
      classeQualidadeLegado: null,
      classeCertidao1Legado: null,
      classeCertidao2Legado: null,
      publicacaoVigente: null,
      resultadoHumano: null,
      relacaoHumana: null
    });
    expect(s.efeitoHipotetico).toMatch(/nao antecipa/);
  });
});

describe("inventario do snapshot", () => {
  it("escopo aplicavel tem as 7 tabelas de saneamento e nada de users/audit", () => {
    const t = tabelasDoInventario("aplicavel").map((x) => x.origem);
    expect(t.sort()).toEqual([...TABELAS_APLICAVEIS_PILOTO].sort());
    expect(t).not.toContain("users");
    expect(t).not.toContain("audit_logs");
  });

  it("hash do inventario independe da ordem e acusa divergencia por tabela", () => {
    const a = montarInventario("aplicavel", [
      { destino: "dq.a", origem: "a", linhas: 1, hash: "1".repeat(64) },
      { destino: "dq.b", origem: "b", linhas: 2, hash: "2".repeat(64) }
    ]);
    const b = montarInventario("aplicavel", [...a.itens].reverse());
    expect(a.inventarioHash).toBe(b.inventarioHash);
    expect(hashDoInventario(a.itens)).toBe(a.inventarioHash);
    const c = montarInventario("aplicavel", [a.itens[0], { ...a.itens[1], hash: "3".repeat(64) }]);
    expect(compararInventarios(a, c)).toEqual([{ destino: "dq.b", motivo: "conteudo difere (hash)" }]);
  });
});

describe("adaptador snapshot_real — achado", () => {
  function linha(extra: Partial<LinhaEntidadeSnapshot>): LinhaEntidadeSnapshot {
    return {
      ...entidade("chave-sintetica", "CNPJ_VALIDO_DUPLICADO", { cadastros: 2 }),
      classeCertidao1: "CONSTA_PROCESSO",
      classeCertidao2: "REVISAO_MANUAL_OBRIGATORIA",
      origensMatch: "cnpj",
      ...extra
    };
  }

  it("mapeia classe do robo para categoria", () => {
    expect(categoriaDaEntidade(linha({}))).toBe("MESMO_CNPJ_VARIOS_CADASTROS");
    expect(categoriaDaEntidade(linha({ classeQualidade: "CNPJ_INVALIDO" }))).toBe("CNPJ_INVALIDO");
    expect(categoriaDaEntidade(linha({ classeQualidade: "CADASTRO_SEM_CNPJ", suspeitosPf: 1 }))).toBe("POSSIVEL_PJ_EM_CLASSIFICACAO_INADEQUADA");
    expect(categoriaDaEntidade(linha({ classeQualidade: "CADASTRO_SEM_CNPJ", suspeitosPf: 0 }))).toBe("CNPJ_AUSENTE");
    expect(categoriaDaEntidade(linha({ classeQualidade: "CNPJ_VALIDO_UNICO", cadastros: 1 }))).toBe("CONSOLIDACAO_SEM_HOMOLOGACAO");
  });

  it("chave de origem carrega o snapshot; fingerprint muda de snapshot para snapshot", () => {
    const a = achadoDaEntidade(linha({}), { runId: "r", snapshotId: "SNAPREAL-20260101-00000000" });
    const b = achadoDaEntidade(linha({}), { runId: "outro-run", snapshotId: "SNAPREAL-20260101-00000000" });
    const c = achadoDaEntidade(linha({}), { runId: "r", snapshotId: "SNAPREAL-20260202-11111111" });
    expect(a.chavesOrigem[0]).toBe("snapreal:SNAPREAL-20260101-00000000:chave-sintetica");
    expect(fingerprintAchado(a)).toBe(fingerprintAchado(b));
    expect(fingerprintAchado(a)).not.toBe(fingerprintAchado(c));
  });

  it("observacao do robo so tem contagens e classes", () => {
    const a = achadoDaEntidade(linha({}), { runId: "r", snapshotId: "SNAPREAL-20260101-00000000" });
    expect(a.observacao).not.toContain("chave-sintetica");
    expect(triarAchado(a).viraCaso).toBe(true);
  });
});

describe("isolamento da emissao oficial", () => {
  /**
   * A certidao NAO pode consumir nada do piloto nem da camada curada da
   * curadoria. Teste por TEXTO, como o de `cutoverReadiness`: grosseiro, mas
   * torna impossivel acrescentar o consumo sem quebrar a suite.
   */
  it("pjCertidaoService e as rotas publicas nao importam curadoria, piloto nem a camada curada", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const raiz = path.resolve(__dirname, "..", "..");
    for (const rel of ["domain/services/pjCertidaoService.ts", "routes/publicCertidaoRoutes.ts"]) {
      const texto = fs.readFileSync(path.join(raiz, rel), "utf8");
      expect(texto, rel).not.toMatch(/from\s+"[^"]*(curadoria|pilotoReal|consolidacao)[^"]*"/);
      expect(texto, rel).not.toMatch(/curated\.(publicacao|entidade_canonica|entidade_origem|consolidacao_)|piloto\./);
    }
  });
});

describe("datas do snapshot", () => {
  it("data em horario de Brasilia e idade em dias", () => {
    expect(dataBr("2026-07-14T16:20:01.193Z")).toBe("14/07/2026");
    expect(dataBr("2026-07-15T02:00:00Z")).toBe("14/07/2026");
    expect(idadeEmDias("2026-07-14T00:00:00Z", new Date("2026-07-24T00:00:00Z"))).toBe(10);
  });
});
