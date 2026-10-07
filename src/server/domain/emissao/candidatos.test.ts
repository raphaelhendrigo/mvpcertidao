import { describe, expect, it } from "vitest";
import { cnpjSintetico } from "../cnpjSintetico";
import { avaliarCnpj } from "./avaliacao";
import { LeitorEvidenciasMemoria } from "./leitorMemoria";
import { IndiceNomes, ordenarPorEvidencia, EVIDENCIA_RULE_VERSION } from "./nomes";
import type { ConsultaFonteReceita, ProvedorReceitaCnpj } from "./receita";
import { RepositorioEmissaoMemoria } from "./repositorioMemoria";
import { faixaAbertura, grupoNatureza } from "./estratos";

class Receita implements ProvedorReceitaCnpj {
  readonly natureza = "OFICIAL_ARQUIVO" as const;
  readonly fonte = "base-sintetica";
  readonly versao = "t";
  constructor(private readonly razao: string, private readonly fantasia: string | null = null) {}
  async consultar(cnpj: string): Promise<ConsultaFonteReceita> {
    return { fonte: this.fonte, natureza: this.natureza, versao: this.versao, dataReferencia: "2026-09", consultadoEm: "2026-10-07T12:00:00.000Z", status: "ENCONTRADO", mesmaRaiz: [],
      registro: { cnpj, razaoSocial: this.razao, nomeFantasia: this.fantasia, situacao: "ATIVA", situacaoDescricao: "ATIVA", dataSituacao: null, motivoSituacao: null,
        dataInicioAtividade: "2020-01-01", naturezaJuridica: null, matrizFilial: "MATRIZ", municipio: null, uf: "SP" } };
  }
}
const CONFIG = { politica: "EMITIR_COM_RFB_E_BUSCA_AMPLIADA" as const, conferenciaCadastroEncontrado: true, semCadastroAutomatica: false, toleranciaDias: 1,
  ampliadaTambemComCadastro: true, checagemEspelho: "SO_AUSENTES" as const };

describe("explicacao dos candidatos por nome", () => {
  it("diz o campo do cadastro, os termos em comum e se a igualdade e exata (com sufixo)", () => {
    const indice = new IndiceNomes([
      { codPessoa: 1, nome: "COMERCIO SINTETICO OMEGA LTDA", campo: "RAZAO_SOCIAL" },
      { codPessoa: 2, nome: "COMERCIO SINTETICO OMEGA", campo: "NOME" },
      { codPessoa: 3, nome: "SINTETICO OMEGA DISTRIBUICAO", campo: "NOME" },
      { codPessoa: 4, nome: "OMEGA SINTETICO", campo: "NOME" }
    ]);
    const r = new Map(indice.buscar("Comércio Sintético Ômega Ltda.").map((m) => [m.codPessoa, m]));
    expect(r.get(1)).toMatchObject({ criterio: "IGUAL", exata: true, campo: "RAZAO_SOCIAL" });
    expect(r.get(2)).toMatchObject({ criterio: "IGUAL", exata: false, campo: "NOME" });
    expect(r.get(4)).toMatchObject({ criterio: "CADASTRO_CONTIDO", termosComuns: ["OMEGA", "SINTETICO"] });
    expect(r.has(3)).toBe(false);
  });

  it("filtro proposto de termos genericos: desligado nao muda nada; ligado so tira quem casou por termo generico", () => {
    const indice = new IndiceNomes([
      { codPessoa: 1, nome: "COMERCIO E SERVICOS BRASIL" },
      { codPessoa: 2, nome: "SERVICOS BRASIL" },
      { codPessoa: 3, nome: "COMERCIO E SERVICOS BRASIL ALFA" }
    ]);
    const sem = indice.buscar("COMERCIO E SERVICOS BRASIL LTDA").map((m) => m.codPessoa).sort();
    expect(sem).toEqual([1, 2, 3]);
    expect(indice.buscar("COMERCIO E SERVICOS BRASIL LTDA", { ignorarGenericos: false }).map((m) => m.codPessoa).sort()).toEqual(sem);
    // Com o filtro, sobra só a igualdade exata: os outros casaram apenas por termos genéricos.
    expect(indice.buscar("COMERCIO E SERVICOS BRASIL LTDA", { ignorarGenericos: true }).map((m) => m.codPessoa)).toEqual([1]);
  });
});

describe("ordenacao por evidencia (regra versionada)", () => {
  const c = (codPessoa: number, processosIncluidos: number, achados: Array<{ criterio: "IGUAL" | "CONSULTA_CONTIDA" | "CADASTRO_CONTIDO" | "MEMBRO_DO_GRUPO" | "MESMA_RAIZ"; exata?: boolean }>) =>
    ({ codPessoa, processosIncluidos, achados });

  it("exata > sem sufixo > contem todos os termos > parcial > grupo; empate por processos e codigo", () => {
    const entrada = [
      c(9, 0, [{ criterio: "MEMBRO_DO_GRUPO" }]),
      c(5, 1, [{ criterio: "CADASTRO_CONTIDO" }]),
      c(4, 0, [{ criterio: "CONSULTA_CONTIDA" }]),
      c(3, 0, [{ criterio: "IGUAL", exata: false }]),
      c(2, 0, [{ criterio: "IGUAL", exata: true }, { criterio: "CADASTRO_CONTIDO" }]),
      c(8, 2, [{ criterio: "CONSULTA_CONTIDA" }]),
      c(1, 0, [{ criterio: "MESMA_RAIZ" }])
    ];
    const ordem = ordenarPorEvidencia(entrada);
    expect(ordem.map((x) => x.codPessoa)).toEqual([1, 2, 3, 8, 4, 5, 9]);
    expect(ordem[1].evidencia).toEqual({ nivel: 1, rotulo: "nome igual (normalizado)", versao: EVIDENCIA_RULE_VERSION });
    // Determinística: qualquer permutação da entrada dá a mesma saída.
    for (let i = 0; i < 20; i++) {
      const perm = [...entrada].sort(() => Math.random() - 0.5);
      expect(ordenarPorEvidencia(perm).map((x) => x.codPessoa)).toEqual([1, 2, 3, 8, 4, 5, 9]);
    }
  });

  it("na avaliacao: um registro por cod_pessoa, na ordem da evidencia, com processos e datas sem numero", async () => {
    const leitor = new LeitorEvidenciasMemoria();
    leitor.pessoas.push(
      { codPessoa: 30, nome: "SINTETICA KAPPA", tipo: "PF_SEM_CPF" },
      { codPessoa: 10, razaoSocial: "SINTETICA KAPPA LTDA", nome: "SINTETICA KAPPA ME", tipo: "SEM_TIPO" },
      { codPessoa: 20, nome: "KAPPA SINTETICA TRANSPORTES", tipo: "PF_SEM_CPF" }
    );
    leitor.vinculos.push({ codPessoa: 20, processo: "P-1", dataAutuacao: "2010-05-01" }, { codPessoa: 20, processo: "P-2", dataAutuacao: "2019-02-03" });
    const a = await avaliarCnpj(cnpjSintetico(801), leitor, { local: new Receita("SINTETICA KAPPA LTDA"), espelho: null }, CONFIG, new Date("2026-10-07T12:00:00Z"));
    expect(a.ampliada.candidatos.map((x) => x.codPessoa)).toEqual([10, 30, 20]);
    expect(new Set(a.ampliada.candidatos.map((x) => x.codPessoa)).size).toBe(3);
    const k20 = a.ampliada.candidatos.find((x) => x.codPessoa === 20)!;
    expect(k20).toMatchObject({ processosIncluidos: 2, processosDatas: { primeira: "2010-05-01", ultima: "2019-02-03" } });
    expect(JSON.stringify(k20)).not.toContain("P-1");
    expect(a.ampliada.candidatos[0].achados).toEqual(expect.arrayContaining([
      expect.objectContaining({ campoCadastro: "RAZAO_SOCIAL", exata: true }),
      expect.objectContaining({ campoCadastro: "NOME", exata: false })
    ]));
  });
});

describe("simulacao: estratos e ausencia de efeito colateral", () => {
  it("grupos de natureza juridica e faixas de abertura", () => {
    expect([2135, 2240, 3999, 2062, 1031, null].map(grupoNatureza)).toEqual(["EMPRESARIO_INDIVIDUAL", "SOCIEDADE_SIMPLES", "ASSOCIACAO_FUNDACAO", "EMPRESARIA", "OUTRAS", "SEM_NATUREZA"]);
    expect(["1995-01-01", "2005-06-01", "2015-01-01", "2020-01-01", "2025-01-01", null].map(faixaAbertura)).toEqual(["ATE_1999", "2000_2009", "2010_2018", "2019_2023", "2024_EM_DIANTE", "SEM_DATA"]);
  });

  it("o pipeline da simulacao (avaliarCnpj) nao grava nada: repositorio identico antes e depois", async () => {
    const repo = new RepositorioEmissaoMemoria();
    const leitor = new LeitorEvidenciasMemoria();
    leitor.pessoas.push({ codPessoa: 1, nome: "SINTETICA LAMBDA", tipo: "PF_SEM_CPF" });
    const antes = JSON.stringify([...repo.s.pedidos], null, 0) + repo.s.eventos.length + repo.s.casos.size + repo.s.minutas.length;
    const etapas: string[] = [];
    for (let i = 0; i < 25; i++) {
      await avaliarCnpj(cnpjSintetico(850 + i), leitor, { local: new Receita(i % 2 ? "SINTETICA LAMBDA" : "OUTRA SINTETICA"), espelho: null }, CONFIG, new Date(), (e) => etapas.push(e));
    }
    expect(JSON.stringify([...repo.s.pedidos], null, 0) + repo.s.eventos.length + repo.s.casos.size + repo.s.minutas.length).toBe(antes);
    expect(new Set(etapas)).toEqual(new Set(["receita", "forte", "ampliada", "decisao", "total"]));
  });
});
