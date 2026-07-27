/**
 * ABA `Graficos_Diagnosticos` (Fase 10).
 *
 * ## Limitacao declarada
 *
 * O ExcelJS NAO cria objetos de grafico nativos do Excel — nao ha API para
 * isso na versao 4.x, e nao existe caminho de contorno confiavel em modo
 * streaming. Fingir que existe seria pior que declarar.
 *
 * O que esta aba entrega, entao:
 *
 *  1. **barras horizontais 2D** desenhadas em texto ASCII, proporcionais e
 *     legiveis em qualquer visualizador, inclusive fora do Excel;
 *  2. a **cor semantica** aplicada como preenchimento da celula da barra;
 *  3. os **dados tabulados** ao lado, prontos para o leitor inserir um grafico
 *     nativo em dois cliques (selecionar rotulo + valor -> Inserir -> Barras).
 *
 * Sao graficos 2D. Nao ha 3D em lugar nenhum: perspectiva distorce comparacao
 * de area e nao acrescenta informacao.
 *
 * ## Cores: o que NAO pode ser verde
 *
 * Verde comunica "aprovado". Nestes diagnosticos, os estados abaixo NAO sao
 * aprovacao e por isso nunca recebem verde:
 *
 *   sem processo localizado · sem julgamento localizado ·
 *   candidato nao homologado · grupo em Rascunho
 *
 * O positivo confirmado usa AZUL, e nao verde, porque nem mesmo "com processo"
 * e um julgamento de merito: e apenas a constatacao de que algo foi localizado.
 */

import type { DefinicaoColuna } from "../processos/processosSheetBuilder";

/** Paleta semantica. ARGB do ExcelJS. */
export const COR = {
  /** Fato confirmado, sem juizo de valor. */
  AZUL: "FF1D4ED8",
  /** Ausencia, nao consultado, neutro. */
  CINZA: "FF9CA3AF",
  /** Pendente de decisao, nao homologado, rascunho. */
  AMBAR: "FFB45309",
  /** Erro que exige correcao. */
  VERMELHO: "FFB91C1C",
  /** Contexto secundario. */
  ROXO: "FF6D28D9"
} as const;

export type BarraGrafico = {
  grafico: string;
  categoria: string;
  valor: number;
  cor: string;
  nota: string;
};

const LARGURA_BARRA = 50;

/** Barra proporcional em ASCII. `#` e nao bloco Unicode: imune a mojibake. */
function barra(valor: number, maximo: number): string {
  if (maximo <= 0) return "";
  const preenchido = Math.max(valor > 0 ? 1 : 0, Math.round((valor / maximo) * LARGURA_BARRA));
  return "#".repeat(Math.min(preenchido, LARGURA_BARRA));
}

export type EntradaGraficos = {
  cnpjsValidos: number;
  cnpjsInvalidos: number;
  cnpjsComProcesso: number;
  cnpjsSemProcesso: number;
  cnpjsUmCadastro: number;
  cnpjsMultiplosCadastros: number;
  classificacaoReconhecida: number;
  classificacaoNaoAvaliavel: number;
  classificacaoSemClassificacao: number;
  pendenciasPorDimensao: ReadonlyArray<{ dimensao: string; quantidade: number }>;
  paresDiretos: number;
  paresNoCenario: number;
  gruposPorStatus: ReadonlyArray<{ descricao: string; grupos: number }>;
  gruposPorTipo: ReadonlyArray<{ descricao: string; grupos: number }>;
};

export function construirGraficos(e: EntradaGraficos): BarraGrafico[] {
  const linhas: BarraGrafico[] = [];
  const add = (grafico: string, itens: ReadonlyArray<{ categoria: string; valor: number; cor: string; nota: string }>) => {
    for (const i of itens) linhas.push({ grafico, ...i });
  };

  add("1. CNPJs validos x invalidos", [
    { categoria: "CNPJ valido (digito verificador confere)", valor: e.cnpjsValidos, cor: COR.AZUL,
      nota: "Unicos que entram na agregacao processual." },
    { categoria: "Documento invalido", valor: e.cnpjsInvalidos, cor: COR.VERMELHO,
      nota: "Reprova no digito verificador: exige correcao no cadastro." }
  ]);

  add("2. CNPJs com processo direto x sem processo localizado", [
    { categoria: "Com processo direto localizado", valor: e.cnpjsComProcesso, cor: COR.AZUL,
      nota: "Constatacao de localizacao, nao juizo de merito." },
    { categoria: "Sem processo localizado na fonte consultada", valor: e.cnpjsSemProcesso, cor: COR.CINZA,
      nota: "CINZA, nunca verde: ausencia de vinculo NAO prova inexistencia de processo." }
  ]);

  add("3. CNPJ em um cadastro x em multiplos cadastros", [
    { categoria: "Um unico cadastro", valor: e.cnpjsUmCadastro, cor: COR.AZUL,
      nota: "Situacao esperada." },
    { categoria: "Multiplos cadastros", valor: e.cnpjsMultiplosCadastros, cor: COR.AMBAR,
      nota: "Indicio de fragmentacao. NAO prova duplicidade." }
  ]);

  add("4. Cobertura da classificacao textual de julgamentos", [
    { categoria: "Com termo reconhecido pelo dicionario", valor: e.classificacaoReconhecida, cor: COR.AZUL,
      nota: "Rotulo de TRIAGEM, nunca decisao juridica." },
    { categoria: "Sem texto (NAO_AVALIAVEL)", valor: e.classificacaoNaoAvaliavel, cor: COR.CINZA,
      nota: "CINZA: ausencia de texto NUNCA significa regularidade." },
    { categoria: "Com texto, vocabulario nao coberto", valor: e.classificacaoSemClassificacao, cor: COR.AMBAR,
      nota: "Limitacao do dicionario, nao ausencia de decisao." }
  ]);

  add("5. Pendencias por dimensao de qualidade",
    e.pendenciasPorDimensao.map((d) => ({
      categoria: d.dimensao, valor: d.quantidade, cor: COR.AMBAR,
      nota: "Pendencia consolidada, nao ocorrencia individual."
    }))
  );

  add("6. Pares diretos x cenario exploratorio (universos NAO homologados)", [
    { categoria: "Pares CNPJ-processo por vinculo DIRETO", valor: e.paresDiretos, cor: COR.AZUL,
      nota: "Unica cobertura confirmada." },
    { categoria: "Pares no cenario exploratorio (uniao)", valor: e.paresNoCenario, cor: COR.AMBAR,
      nota: "AMBAR, nunca verde: relacoes NAO homologadas. UNIAO, nao soma. Mesma unidade nos dois: par." }
  ]);

  add("7. Grupos de consolidacao por status",
    e.gruposPorStatus.map((s) => ({
      categoria: s.descricao, valor: s.grupos,
      // Rascunho jamais em verde: nao e estado aprovado.
      cor: s.descricao === "Processado_com_sucesso" ? COR.AZUL : s.descricao === "Rascunho" ? COR.AMBAR : COR.CINZA,
      nota: s.descricao === "Rascunho"
        ? "AMBAR: rascunho e trabalho em andamento, nao decisao."
        : "Status do dominio institucional."
    }))
  );

  add("8. Grupos de consolidacao por tipo",
    e.gruposPorTipo.map((t) => ({
      categoria: t.descricao, valor: t.grupos,
      cor: t.descricao === "Empresa" ? COR.ROXO : COR.CINZA,
      nota: t.descricao === "Empresa"
        ? "UNICO tipo que trataria de identidade empresarial."
        : "Tipo que NAO trata de identidade empresarial."
    }))
  );

  return linhas;
}

/** Monta as linhas da aba, com barra e percentual dentro de cada grafico. */
export function construirLinhasGrafico(barras: readonly BarraGrafico[]): Array<{
  linha: Record<string, string | number | null>;
  cor: string;
}> {
  const maximoPorGrafico = new Map<string, number>();
  const totalPorGrafico = new Map<string, number>();
  for (const b of barras) {
    maximoPorGrafico.set(b.grafico, Math.max(maximoPorGrafico.get(b.grafico) ?? 0, b.valor));
    totalPorGrafico.set(b.grafico, (totalPorGrafico.get(b.grafico) ?? 0) + b.valor);
  }

  return barras.map((b) => {
    const total = totalPorGrafico.get(b.grafico) ?? 0;
    return {
      cor: b.cor,
      linha: {
        grafico: b.grafico,
        categoria: b.categoria,
        valor: b.valor,
        percentual_no_grafico: total === 0 ? 0 : Math.round((b.valor / total) * 1000) / 10,
        barra: barra(b.valor, maximoPorGrafico.get(b.grafico) ?? 0),
        leitura: b.nota
      }
    };
  });
}

export const COLUNAS_GRAFICOS: ReadonlyArray<DefinicaoColuna> = [
  { header: "grafico", key: "grafico", width: 58, description: "Titulo do grafico 2D. Nao ha graficos 3D nesta pasta." },
  { header: "categoria", key: "categoria", width: 52, description: "Serie do grafico." },
  { header: "valor", key: "valor", width: 14, description: "Valor medido nesta execucao." },
  { header: "percentual_no_grafico", key: "percentual_no_grafico", width: 22, description: "Participacao dentro do proprio grafico. NAO comparar entre graficos de universos distintos." },
  { header: "barra", key: "barra", width: 54, description: "Barra horizontal proporcional em ASCII, com a cor semantica na propria celula. O ExcelJS nao cria objeto de grafico nativo; as colunas categoria+valor estao prontas para inserir um grafico do Excel em dois cliques." },
  { header: "leitura", key: "leitura", width: 90, description: "Como ler a serie. Verde nunca e usado para ausencia, nao homologado ou rascunho." }
];
