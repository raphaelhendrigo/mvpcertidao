/**
 * ESCOPO DA VERSAO - fonte unica para os cinco artefatos do pacote.
 *
 * ## O defeito que este modulo elimina
 *
 * O escopo era escrito TRES vezes: no Resumo, no MANIFESTO e no RELATORIO. Na
 * V6 as tres copias divergiram - o manifesto foi corrigido e o relatorio nao -,
 * e o relatorio seguiu declarando `Evidencias_Criticas`, `Fontes_Por_CNPJ`,
 * `Pendencias_Qualidade` e graficos como PENDENTES, sendo que as quatro estavam
 * dentro do proprio arquivo que ele descrevia.
 *
 * Texto duplicado nao permanece igual. Aqui existe uma lista, e cada artefato
 * apenas a renderiza no seu formato.
 *
 * ## A guarda que impede a reincidencia
 *
 * Declarar como pendente uma aba que existe no XLSX e o erro mais caro deste
 * conjunto, porque quem le o relatorio decide o que ainda precisa ser feito.
 * `verificarEscopo()` roda na carga do modulo e RECUSA subir com um pendente que
 * nomeie aba existente. O auditor externo reconfere (AUD-52), lendo o artefato.
 */

import { INVENTORY_SHEET_NAMES } from "./inventorySheetCatalog";

/** O que esta versao efetivamente entrega. */
export const ESCOPO_ENTREGUE: readonly string[] = [
  "correcao da soma entre universos: processos, pares e linhas medidos em separado",
  "renomeacao de cobertura_ampliada_experimental para cenario_exploratorio_relacoes_nao_homologadas",
  "reconciliacao exata dos candidatos por IGUALDADE (CONS-15)",
  "aba Grupos_Consolidacao",
  "aba Evidencias_Criticas",
  "aba Fontes_Por_CNPJ",
  "aba Pendencias_Qualidade",
  "aba Matriz_Homologacao_Negocial",
  "aba Amostra_Validacao_Candidata",
  "aba Graficos_Diagnosticos",
  "Resumo e Dicionario_Dados atualizados",
  "auditoria independente cruzando os CINCO artefatos do pacote",
  "procedencia verificavel: commit, branch, working tree e run_id no manifesto"
];

/**
 * O que NAO foi entregue. Nenhum item aqui pode nomear uma aba existente - e a
 * regra que `verificarEscopo()` impoe.
 */
export const ESCOPO_PENDENTE: readonly string[] = [
  "fusao definitiva de cadastros (exige homologacao institucional)",
  "alteracao de cadastro institucional",
  "incorporacao automatica de candidatos aos totais diretos",
  "fecho transitivo de grupos de consolidacao",
  "graficos NATIVOS do Excel: ExcelJS 4.x nao possui API para cria-los; a aba de graficos entrega barras 2D em ASCII mais os dados tabulados",
  "homologacao das questoes da Matriz_Homologacao_Negocial pela area responsavel",
  "revisao humana dos casos da Amostra_Validacao_Candidata"
];

/**
 * Forma canonica usada para comparar o escopo entre artefatos (AUD-51).
 *
 * Compara SEMANTICA, nao formatacao: cada artefato renderiza a mesma lista com
 * marcadores e quebras de linha proprios, e exigir igualdade byte a byte
 * transformaria diferenca de layout em divergencia de escopo.
 */
export function assinaturaDeEscopo(itens: readonly string[]): string {
  return itens
    .map((i) => i.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim())
    .sort()
    .join(" | ");
}

export const ASSINATURA_ENTREGUE = assinaturaDeEscopo(ESCOPO_ENTREGUE);
export const ASSINATURA_PENDENTE = assinaturaDeEscopo(ESCOPO_PENDENTE);

/** Renderizacao para o RELATORIO.md. */
export const ESCOPO_ENTREGUE_MD = `**Entregue nesta versao:**\n\n${ESCOPO_ENTREGUE.map((i) => `- ${i}`).join("\n")}`;
export const ESCOPO_PENDENTE_MD =
  `**NAO entregue** - e sem aba vazia para aparentar conclusao:\n\n${ESCOPO_PENDENTE.map((i) => `- ${i}`).join("\n")}`;

/** Renderizacao para o MANIFESTO.txt (largura fixa, sem markdown). */
export const ESCOPO_ENTREGUE_TXT = ESCOPO_ENTREGUE.map((i) => `  - ${i}`).join("\n");
export const ESCOPO_PENDENTE_TXT = ESCOPO_PENDENTE.map((i) => `  - ${i}`).join("\n");

/**
 * Recusa um pendente que nomeie aba existente.
 *
 * A comparacao usa o nome da aba entre delimitadores de palavra: `graficos
 * NATIVOS do Excel` nao pode ser confundido com a aba `Graficos_Diagnosticos`,
 * e `Matriz_Homologacao_Negocial` na frase "homologacao das questoes da
 * Matriz..." e mencao a aba, nao declaracao de aba pendente - por isso a regra
 * olha o item INTEIRO e so acusa quando ele declara a aba como nao entregue.
 */
export function verificarEscopo(): void {
  const abas = new Set<string>(INVENTORY_SHEET_NAMES);
  for (const item of ESCOPO_PENDENTE) {
    for (const aba of abas) {
      const declaraAbaPendente = new RegExp(`\\baba\\s+${aba}\\b`, "i").test(item);
      if (declaraAbaPendente) {
        throw new Error(
          `Escopo invalido: '${item}' declara como PENDENTE a aba ${aba}, que existe no XLSX. ` +
            "Declarar como pendente algo entregue faz o leitor decidir trabalho ja feito."
        );
      }
    }
  }
  const duplicados = ESCOPO_ENTREGUE.filter((i) => ESCOPO_PENDENTE.includes(i));
  if (duplicados.length > 0) {
    throw new Error(`Escopo invalido: item declarado ao mesmo tempo entregue e pendente: ${duplicados.join("; ")}`);
  }
}

verificarEscopo();
