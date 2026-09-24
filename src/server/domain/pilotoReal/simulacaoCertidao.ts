/**
 * SIMULAÇÃO DE CERTIDÃO NO PILOTO — "SEM VALIDADE — PILOTO".
 *
 * O piloto precisa mostrar ao revisor e à CP o que uma decisão curada
 * PROVOCARIA numa consulta de certidão, sem que isso seja, pareça ou possa ser
 * usado como certidão. O risco concreto é alguém imprimir a tela e usá-la.
 *
 * Por isso a simulação:
 *   - não tem número, código de autenticidade, data de emissão, assinatura,
 *     brasão, nome do órgão como emissor nem texto de "certifica";
 *   - carrega a marca d'água fixa e a data do SNAPSHOT (não a de hoje);
 *   - descreve EFEITO HIPOTÉTICO em linguagem condicional, nunca conclusão;
 *   - nunca chama `pjCertidaoService` nem qualquer rota de emissão — ela é
 *     montada só com o que está no banco do piloto.
 *
 * Módulo PURO.
 */

export const MARCA_DAGUA_PILOTO = "SEM VALIDADE — PILOTO";

export type EntradaSimulacao = {
  codigoCaso: string;
  estadoCaso: string;
  snapshotId: string;
  dataCorteDados: string;
  classeQualidadeLegado: string | null;
  classeCertidao1Legado: string | null;
  classeCertidao2Legado: string | null;
  /** Decisão curada vigente (publicada no banco do piloto), se houver. */
  publicacaoVigente: { relacao: string | null; publicadoEm: string } | null;
  /** Resultado de consenso das decisões humanas, quando o caso já foi validado/rejeitado. */
  resultadoHumano: string | null;
  relacaoHumana: string | null;
};

export type Simulacao = {
  marcaDagua: string;
  aviso: string;
  semValidade: true;
  /** Sem número, sem autenticação, sem assinatura: campos ausentes de propósito. */
  identificacao: { caso: string; snapshot: string; dadosAte: string };
  situacaoCuradoria: string;
  efeitoHipotetico: string;
  comparacaoLegado: { rotulo: string; classeQualidade: string | null; classeCertidao1: string | null; classeCertidao2: string | null };
};

const EFEITO_POR_RELACAO: Record<string, string> = {
  MESMO_ESTABELECIMENTO:
    "Se esta decisao valesse fora do piloto, os cadastros seriam tratados como o MESMO estabelecimento: " +
    "processos de qualquer um deles entrariam na pesquisa de todos.",
  ESTABELECIMENTOS_MESMA_RAIZ:
    "Se valesse fora do piloto, os cadastros seriam tratados como estabelecimentos da mesma raiz de CNPJ, " +
    "sem fusao: a pesquisa continuaria separada, com o vinculo registrado.",
  ALIAS_DENOMINACAO_HISTORICA:
    "Se valesse fora do piloto, o nome divergente seria tratado como denominacao historica da mesma " +
    "entidade: processos sob o nome antigo entrariam na pesquisa.",
  ENTIDADES_DISTINTAS:
    "Se valesse fora do piloto, os cadastros seriam mantidos SEPARADOS e a ligacao seria bloqueada: " +
    "processos de um nao entrariam na pesquisa do outro.",
  POSSIVEL_SUCESSAO_A_ANALISAR:
    "Sucessao nao e resolvida pela curadoria: o caso seguiria para analise juridica antes de qualquer efeito.",
  INCONCLUSIVO: "Sem conclusao: nenhum efeito na pesquisa."
};

export function montarSimulacao(e: EntradaSimulacao): Simulacao {
  const relacao = e.publicacaoVigente?.relacao ?? e.relacaoHumana;
  let efeito: string;
  if (e.estadoCaso === "PUBLICADO_NA_CAMADA_CURADA" && relacao) {
    efeito = EFEITO_POR_RELACAO[relacao] ?? "Efeito nao descrito para esta relacao.";
  } else if ((e.estadoCaso === "VALIDADO" || e.estadoCaso === "REJEITADO") && relacao) {
    efeito = `${EFEITO_POR_RELACAO[relacao] ?? ""} (Decisao validada, ainda NAO publicada nem na camada do piloto.)`.trim();
  } else if (e.estadoCaso === "REJEITADO") {
    efeito = "A suspeita foi rejeitada pelos revisores: nenhum efeito na pesquisa.";
  } else {
    efeito =
      "Caso ainda sem decisao humana concluida. Nenhum efeito pode ser descrito: a simulacao nao antecipa " +
      "a decisao dos revisores.";
  }

  return {
    marcaDagua: MARCA_DAGUA_PILOTO,
    semValidade: true,
    aviso:
      "Simulacao do PILOTO sobre dados reais CONGELADOS. Nao e certidao, nao tem validade, nao foi emitida " +
      "e nao pode ser usada para nenhum fim. A certidao oficial continua sendo emitida so pelo servico oficial.",
    identificacao: { caso: e.codigoCaso, snapshot: e.snapshotId, dadosAte: e.dataCorteDados },
    situacaoCuradoria: e.estadoCaso,
    efeitoHipotetico: efeito,
    comparacaoLegado: {
      rotulo: "LEGADO NAO HOMOLOGADO — classificacao automatica anterior, sem revisor nem aprovador identificados",
      classeQualidade: e.classeQualidadeLegado,
      classeCertidao1: e.classeCertidao1Legado,
      classeCertidao2: e.classeCertidao2Legado
    }
  };
}
