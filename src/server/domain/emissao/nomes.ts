/**
 * BUSCA AMPLIADA POR NOME na emissão (regra 2026.10.07-ampliada-1).
 *
 * Objetivo: RECALL. Um candidato a mais vira caso de saneamento (uma pessoa
 * decide em minutos); um candidato a menos pode virar certidão negativa falsa,
 * o único erro que ela não pode cometer. Por isso a regra é larga e explicada:
 *
 *   IGUAL               — chaves normalizadas idênticas;
 *   CONSULTA_CONTIDA    — todos os termos significativos do nome da Receita
 *                         aparecem no cadastro (≥ 2 termos);
 *   CADASTRO_CONTIDO    — todos os termos do cadastro aparecem no nome da
 *                         Receita (≥ 2 termos e ≥ metade dos termos da consulta)
 *                         — o caso do cadastro legado com nome abreviado.
 *
 * A chave reaproveita a normalização da consolidação (`chaveNome`: acentos,
 * pontuação, caixa e sufixo societário) depois de expandir as abreviações
 * controladas do dicionário versionado ("P/" → "PARA"). Nenhum score
 * probabilístico. Módulo PURO.
 *
 * EXPLICAÇÃO E ORDEM (regra 2026.10.07-evidencia-1): cada correspondência diz
 * qual campo do cadastro coincidiu (razão social ou nome legado), quais termos
 * coincidiram e se a igualdade é exata mesmo com o sufixo societário. A ordem
 * só organiza a fila do revisor; ela NUNCA tira candidato.
 *
 * FILTRO PROPOSTO de termos genéricos (`ignorarGenericos`): DESLIGADO por
 * padrão e no piloto. Existe para a simulação medir quanto ele reduziria a
 * carga; ligar é decisão da CP (pendência registrada), porque reduzir
 * candidatos pode transformar um pedido com candidato em emissível.
 */
import { chaveNome } from "../consolidacao/integral";
import { normalizarPreview } from "../consolidacao/motor";
import { expandCommonAbbreviations, normalizePessoaJuridicaName } from "../saneamento/pessoaJuridicaNameNormalizer";

export const AMPLIADA_RULE_VERSION = "2026.10.07-ampliada-1";
export const EVIDENCIA_RULE_VERSION = "2026.10.07-evidencia-1";
export const GENERICOS_RULE_VERSION = "2026.10.07-genericos-proposta-1";

const PALAVRAS_VAZIAS = new Set(["DE", "DA", "DO", "DAS", "DOS", "E", "EM", "A", "O", "AS", "OS", "PARA", "POR", "COM", "NA", "NO", "NAS", "NOS", "AO"]);
const SOCIETARIOS = new Set(["LTDA", "LIMITADA", "SA", "ME", "EPP", "EIRELI", "MEI", "CIA", "S", "A"]);
/** Termos genéricos da PROPOSTA (pendência da CP): não identificam ninguém sozinhos. */
export const TERMOS_GENERICOS = new Set([
  "COMERCIO", "COMERCIAL", "SERVICO", "SERVICOS", "BRASIL", "BRASILEIRA", "BRASILEIRO", "INDUSTRIA", "INDUSTRIAL", "EMPREENDIMENTOS", "PARTICIPACOES",
  "CONSULTORIA", "ADMINISTRACAO", "ADMINISTRADORA", "REPRESENTACOES", "DISTRIBUIDORA", "IMPORTACAO", "EXPORTACAO", "TRANSPORTES", "CONSTRUCOES",
  "CONSTRUTORA", "ENGENHARIA", "GERAL", "NACIONAL", "GRUPO", "HOLDING", "EMPRESA", "SOCIEDADE", "SAO", "PAULO", "ASSOCIACAO", "INSTITUTO", "CENTRO"
]);

/** Chave normalizada de comparação (vazia quando o nome é ausente ou placeholder). */
export function chaveNomeEmissao(nome: string | null | undefined): string {
  if (!nome || !nome.trim()) return "";
  return chaveNome(expandCommonAbbreviations(normalizePessoaJuridicaName(nome)));
}

/** Mesma normalização, SEM tirar o sufixo societário: separa "igual" de "igual sem sufixo". */
export function chaveCompletaEmissao(nome: string | null | undefined): string {
  if (!nome || !nome.trim()) return "";
  return normalizarPreview(expandCommonAbbreviations(normalizePessoaJuridicaName(nome))).auxiliar.split(" ").filter(Boolean).join(" ");
}

/** Termos significativos (distintos), sem palavras vazias nem termos societários. */
export function termosDaChave(chave: string): string[] {
  return [...new Set(chave.split(" ").filter((t) => t.length >= 2 && !PALAVRAS_VAZIAS.has(t) && !SOCIETARIOS.has(t)))];
}

export type CriterioNome = "IGUAL" | "CONSULTA_CONTIDA" | "CADASTRO_CONTIDO";
export type CampoCadastro = "RAZAO_SOCIAL" | "NOME";

export type NomeIndexado = { codPessoa: number; chave: string; chaveCompleta: string; termos: string[]; campo: CampoCadastro };

export type CorrespondenciaNome = {
  codPessoa: number;
  criterio: CriterioNome;
  chaveCadastro: string;
  chaveConsulta: string;
  /** Campo do cadastro que coincidiu. */
  campo: CampoCadastro;
  /** Termos significativos em comum (o "porquê" mostrado ao revisor). */
  termosComuns: string[];
  /** Igual também com o sufixo societário. */
  exata: boolean;
};

export type OpcoesBusca = { ignorarGenericos?: boolean; minimoTermos?: number };

/** Índice invertido termo → cadastros. Construído uma vez por fonte. */
export class IndiceNomes {
  private readonly porChave = new Map<string, number[]>();
  private readonly porTermo = new Map<string, number[]>();
  private readonly itens: NomeIndexado[] = [];

  constructor(entradas: Array<{ codPessoa: number; nome: string | null; campo?: CampoCadastro }>) {
    for (const e of entradas) {
      const chave = chaveNomeEmissao(e.nome);
      if (!chave) continue;
      const idx = this.itens.push({ codPessoa: e.codPessoa, chave, chaveCompleta: chaveCompletaEmissao(e.nome), termos: termosDaChave(chave), campo: e.campo ?? "NOME" }) - 1;
      const lista = this.porChave.get(chave) ?? [];
      lista.push(idx);
      this.porChave.set(chave, lista);
      for (const t of this.itens[idx].termos) {
        const l = this.porTermo.get(t) ?? [];
        l.push(idx);
        this.porTermo.set(t, l);
      }
    }
  }

  get tamanho(): number {
    return this.itens.length;
  }

  buscar(nomeConsulta: string | null | undefined, opcoes: OpcoesBusca = {}): CorrespondenciaNome[] {
    const chaveConsulta = chaveNomeEmissao(nomeConsulta);
    if (!chaveConsulta) return [];
    const completaConsulta = chaveCompletaEmissao(nomeConsulta);
    const generico = (t: string) => Boolean(opcoes.ignorarGenericos) && TERMOS_GENERICOS.has(t);
    const termosTodos = termosDaChave(chaveConsulta);
    const termos = termosTodos.filter((t) => !generico(t));
    const minimo = Math.max(2, opcoes.minimoTermos ?? 2);
    const achados = new Map<number, CorrespondenciaNome>();
    const registrar = (idx: number, criterio: CriterioNome) => {
      if (achados.has(idx)) return;
      const item = this.itens[idx];
      const comuns = item.termos.filter((t) => termosTodos.includes(t)).sort();
      achados.set(idx, { codPessoa: item.codPessoa, criterio, chaveCadastro: item.chave, chaveConsulta, campo: item.campo, termosComuns: comuns, exata: item.chaveCompleta === completaConsulta });
    };
    for (const idx of this.porChave.get(chaveConsulta) ?? []) registrar(idx, "IGUAL");
    if (termos.length === 0) return [...achados.values()];

    // Candidatos: quem tem ao menos um termo em comum; o critério decide.
    const contagem = new Map<number, number>();
    for (const t of termos) for (const idx of this.porTermo.get(t) ?? []) contagem.set(idx, (contagem.get(idx) ?? 0) + 1);
    for (const [idx, comuns] of contagem) {
      const item = this.itens[idx];
      const termosItem = item.termos.filter((t) => !generico(t));
      if (termos.length >= minimo && comuns === termos.length) registrar(idx, "CONSULTA_CONTIDA");
      else if (termosItem.length >= minimo && comuns === termosItem.length && termosItem.length * 2 >= termos.length) registrar(idx, "CADASTRO_CONTIDO");
    }
    return [...achados.values()];
  }
}

/** Nível de evidência de um achado (menor = mais forte). Ordem fixa e versionada. */
export const NIVEIS_EVIDENCIA = [
  { nivel: 0, codigo: "MESMA_RAIZ_CNPJ_INVALIDO", rotulo: "mesma raiz do CNPJ (cadastro com CNPJ inválido)" },
  { nivel: 1, codigo: "IGUAL_EXATO", rotulo: "nome igual (normalizado)" },
  { nivel: 2, codigo: "IGUAL_SEM_SUFIXO", rotulo: "nome igual sem o sufixo societário" },
  { nivel: 3, codigo: "CONTEM_TODOS_OS_TERMOS", rotulo: "contém todos os termos do nome da Receita" },
  { nivel: 4, codigo: "PARCIAL", rotulo: "nome do cadastro contido no da Receita (parcial)" },
  { nivel: 5, codigo: "GRUPO_CONSOLIDACAO", rotulo: "membro de grupo de consolidação do eTCM" }
] as const;

export function nivelDoAchado(a: { criterio: CriterioNome | "MEMBRO_DO_GRUPO" | "MESMA_RAIZ"; exata?: boolean }): number {
  if (a.criterio === "MESMA_RAIZ") return 0;
  if (a.criterio === "IGUAL") return a.exata ? 1 : 2;
  if (a.criterio === "CONSULTA_CONTIDA") return 3;
  if (a.criterio === "CADASTRO_CONTIDO") return 4;
  return 5;
}

/**
 * Ordena candidatos por evidência (melhor achado de cada um), depois por mais
 * processos aplicáveis, depois pelo código do cadastro — total e determinística.
 */
export function ordenarPorEvidencia<T extends { codPessoa: number; processosIncluidos: number; achados: Array<{ criterio: CriterioNome | "MEMBRO_DO_GRUPO" | "MESMA_RAIZ"; exata?: boolean }> }>(
  candidatos: readonly T[]
): Array<T & { evidencia: { nivel: number; rotulo: string; versao: string } }> {
  return candidatos
    .map((c) => {
      const nivel = Math.min(...c.achados.map(nivelDoAchado), 5);
      return { ...c, evidencia: { nivel, rotulo: NIVEIS_EVIDENCIA[nivel].rotulo, versao: EVIDENCIA_RULE_VERSION } };
    })
    .sort((a, b) => a.evidencia.nivel - b.evidencia.nivel || b.processosIncluidos - a.processosIncluidos || a.codPessoa - b.codPessoa);
}
