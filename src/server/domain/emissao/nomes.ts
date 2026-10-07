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
 */
import { chaveNome } from "../consolidacao/integral";
import { expandCommonAbbreviations, normalizePessoaJuridicaName } from "../saneamento/pessoaJuridicaNameNormalizer";

export const AMPLIADA_RULE_VERSION = "2026.10.07-ampliada-1";

const PALAVRAS_VAZIAS = new Set(["DE", "DA", "DO", "DAS", "DOS", "E", "EM", "A", "O", "AS", "OS", "PARA", "POR", "COM", "NA", "NO", "NAS", "NOS", "AO"]);
const SOCIETARIOS = new Set(["LTDA", "LIMITADA", "SA", "ME", "EPP", "EIRELI", "MEI", "CIA", "S", "A"]);

/** Chave normalizada de comparação (vazia quando o nome é ausente ou placeholder). */
export function chaveNomeEmissao(nome: string | null | undefined): string {
  if (!nome || !nome.trim()) return "";
  return chaveNome(expandCommonAbbreviations(normalizePessoaJuridicaName(nome)));
}

/** Termos significativos (distintos), sem palavras vazias nem termos societários. */
export function termosDaChave(chave: string): string[] {
  return [...new Set(chave.split(" ").filter((t) => t.length >= 2 && !PALAVRAS_VAZIAS.has(t) && !SOCIETARIOS.has(t)))];
}

export type CriterioNome = "IGUAL" | "CONSULTA_CONTIDA" | "CADASTRO_CONTIDO";

export type NomeIndexado = { codPessoa: number; chave: string; termos: string[] };

export type CorrespondenciaNome = { codPessoa: number; criterio: CriterioNome; chaveCadastro: string; chaveConsulta: string };

/** Índice invertido termo → cadastros. Construído uma vez por fonte. */
export class IndiceNomes {
  private readonly porChave = new Map<string, number[]>();
  private readonly porTermo = new Map<string, number[]>();
  private readonly itens: NomeIndexado[] = [];

  constructor(entradas: Array<{ codPessoa: number; nome: string | null }>) {
    for (const e of entradas) {
      const chave = chaveNomeEmissao(e.nome);
      if (!chave) continue;
      const idx = this.itens.push({ codPessoa: e.codPessoa, chave, termos: termosDaChave(chave) }) - 1;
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

  buscar(nomeConsulta: string | null | undefined): CorrespondenciaNome[] {
    const chaveConsulta = chaveNomeEmissao(nomeConsulta);
    if (!chaveConsulta) return [];
    const termos = termosDaChave(chaveConsulta);
    const achados = new Map<number, CorrespondenciaNome>();
    const registrar = (idx: number, criterio: CriterioNome) => {
      if (!achados.has(idx)) achados.set(idx, { codPessoa: this.itens[idx].codPessoa, criterio, chaveCadastro: this.itens[idx].chave, chaveConsulta });
    };
    for (const idx of this.porChave.get(chaveConsulta) ?? []) registrar(idx, "IGUAL");
    if (termos.length === 0) return [...achados.values()];

    // Candidatos: quem tem ao menos um termo em comum; o critério decide.
    const contagem = new Map<number, number>();
    for (const t of termos) for (const idx of this.porTermo.get(t) ?? []) contagem.set(idx, (contagem.get(idx) ?? 0) + 1);
    for (const [idx, comuns] of contagem) {
      const item = this.itens[idx];
      if (termos.length >= 2 && comuns === termos.length) registrar(idx, "CONSULTA_CONTIDA");
      else if (item.termos.length >= 2 && comuns === item.termos.length && item.termos.length * 2 >= termos.length) registrar(idx, "CADASTRO_CONTIDO");
    }
    return [...achados.values()];
  }
}
