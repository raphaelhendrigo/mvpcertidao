/**
 * Leitor de evidências EM MEMÓRIA, com as mesmas regras do adaptador SQL
 * (filtro da CP aplicado na carga, decisão humana vigente, pilha de decisões).
 * Usado nos testes e no ensaio sintético; nunca com dados reais.
 */
import { cnpjRaiz, isValidCnpj } from "../cnpj";
import type { CadastroEtcm, DecisaoSaneamentoLinha, LeitorEvidencias, ProcessosPorPessoa } from "./avaliacao";
import { ehDecisaoHumanaVigente } from "./leitorSql";
import { IndiceNomes } from "./nomes";
import type { FonteEtcmEstado, ProcessosForte, TipoCadastroEtcm } from "./pipeline";

export type PessoaMemoria = { codPessoa: number; tipo?: TipoCadastroEtcm; cnpj?: string | null; razaoSocial?: string | null; nome?: string | null };
export type VinculoMemoria = { codPessoa: number; processo: string; incluido?: boolean; motivoExclusao?: string | null; sigiloso?: boolean; dataAutuacao?: string | null };
export type EntidadeMemoria = { membros: number[]; nome: string; estadoTecnico: string; estadoRevisao: string; versaoHumana: number };

export class LeitorEvidenciasMemoria implements LeitorEvidencias {
  pessoas: PessoaMemoria[] = [];
  vinculos: VinculoMemoria[] = [];
  grupos: Array<{ grupo: number; codPessoa: number; processado: boolean }> = [];
  entidades: EntidadeMemoria[] = [];
  decisoes: Array<DecisaoSaneamentoLinha & { raiz: string }> = [];
  publicacoes = 0;
  /** Quando ligado ao repositório em memória, lê as decisões de lá (no SQL é a mesma tabela). */
  fonteDecisoes: ((raiz: string) => Promise<DecisaoSaneamentoLinha[]>) | null = null;
  fonte: FonteEtcmEstado = { disponivel: true, id: "FONTE-SINTETICA", dataCorte: "2026-10-06", coletadoEm: "2026-10-07T00:00:00.000Z" };

  private cad(p: PessoaMemoria): CadastroEtcm {
    const cnpj = p.cnpj ?? null;
    return { codPessoa: p.codPessoa, tipo: p.tipo ?? (cnpj ? "PJ" : "PF_SEM_CPF"), cnpj, cnpjValido: Boolean(cnpj && isValidCnpj(cnpj)), razaoSocial: p.razaoSocial ?? null, nome: p.nome ?? null };
  }

  async fonteAtiva() { return this.fonte; }
  async cadastrosPorRaiz(_f: string, raiz: string) { return this.pessoas.filter((p) => p.cnpj && cnpjRaiz(p.cnpj) === raiz).map((p) => this.cad(p)); }
  async cadastrosPorCodigos(_f: string, codigos: number[]) { return this.pessoas.filter((p) => codigos.includes(p.codPessoa)).map((p) => this.cad(p)); }
  async processosDe(_f: string, codigos: number[]): Promise<{ total: ProcessosForte; porPessoa: ProcessosPorPessoa[] }> {
    const vs = this.vinculos.filter((v) => codigos.includes(v.codPessoa));
    const distintos = (f: (v: VinculoMemoria) => boolean) => new Set(vs.filter(f).map((v) => v.processo)).size;
    const incl = (v: VinculoMemoria) => v.incluido !== false;
    return {
      total: {
        incluidos: distintos(incl),
        excluidosAdministrativos: distintos((v) => v.motivoExclusao === "COMPETENCIA_ADMINISTRATIVA"),
        excluidosAposentadoriaPensao: distintos((v) => v.motivoExclusao === "APOSENTADORIA_PENSAO"),
        sigilosos: distintos((v) => incl(v) && Boolean(v.sigiloso)),
        anteriores1986: 0
      },
      porPessoa: codigos
        .map((c) => {
          const meus = vs.filter((v) => v.codPessoa === c && incl(v));
          const datas = meus.map((v) => v.dataAutuacao).filter((d): d is string => Boolean(d)).sort();
          return { codPessoa: c, incluidos: new Set(meus.map((v) => v.processo)).size, primeira: datas[0] ?? null, ultima: datas.at(-1) ?? null };
        })
        .filter((p) => p.incluidos > 0)
    };
  }
  async indiceNomes() {
    return new IndiceNomes(this.pessoas.flatMap((p) => [
      { codPessoa: p.codPessoa, nome: p.nome ?? null, campo: "NOME" as const },
      { codPessoa: p.codPessoa, nome: p.razaoSocial ?? null, campo: "RAZAO_SOCIAL" as const }
    ]));
  }
  async gruposEtcmDe(_f: string, codigos: number[]) {
    const ids = new Set(this.grupos.filter((g) => codigos.includes(g.codPessoa)).map((g) => g.grupo));
    return this.grupos.filter((g) => ids.has(g.grupo));
  }
  async consolidacaoHumanaDe(codigos: number[]) {
    return this.entidades.filter((e) => e.estadoTecnico === "ATIVO" && e.membros.some((m) => codigos.includes(m))).filter(ehDecisaoHumanaVigente).filter((e) => e.membros.length > 1).map((e) => e.membros);
  }
  async nomesCorrigidosConsolidacao() {
    return this.entidades.filter((e) => e.estadoTecnico === "ATIVO" && e.estadoRevisao === "CORRIGIDO" && e.versaoHumana > 0).map((e) => ({ nome: e.nome, membros: e.membros }));
  }
  async publicacoesLegadasVigentes() { return this.publicacoes; }
  async decisoesSaneamento(raiz: string) { return this.fonteDecisoes ? this.fonteDecisoes(raiz) : this.decisoes.filter((d) => d.raiz === raiz); }

  decidir(raiz: string, codPessoa: number, acao: DecisaoSaneamentoLinha["acao"]): void {
    this.decisoes.push({ seq: this.decisoes.length + 1, raiz, codPessoa, acao });
  }
}
