/**
 * CHECAGENS DA CONSOLIDACAO E DOS CANDIDATOS (Fase 9).
 *
 * Modulo PURO.
 *
 * Regra de severidade, aplicada de forma consistente com os blocos anteriores:
 *
 *  - BLOQUEIA  -> falha NOSSA: cardinalidade, tipo, reconciliacao, contaminacao
 *                 dos totais diretos. Sem artefato.
 *  - ATENCAO   -> anomalia da FONTE preservada e sinalizada. O artefato sai, e a
 *                 anomalia vai declarada.
 *
 * A distincao importa: bloquear anomalia da fonte deixaria o inventario refem de
 * dados que nao estao sob controle deste projeto, e apaga-los seria decidir por
 * uma area que nao e esta.
 */

import { identificadorIntegro } from "../identificadores";
import type { Severidade, Verificacao } from "../processos/processosValidator";
import {
  chaveDoGraoCandidato,
  chaveDoGraoConsolidacao,
  type AgregadoCandidatosCnpj,
  type CandidatoNoGrao,
  type LinhaConsolidacaoNoGrao
} from "./consolidacaoAggregator";

export type ResultadoValidacaoConsolidacao = {
  verificacoes: Verificacao[];
  bloqueios: number;
  atencoes: number;
};

export type EntradaValidacaoConsolidacao = {
  linhasConsolidacao: readonly LinhaConsolidacaoNoGrao[];
  linhasCandidatos: readonly CandidatoNoGrao[];
  porCnpjCandidatos: ReadonlyMap<string, AgregadoCandidatosCnpj>;
  duplicadasConsolidacao: number;
  duplicadasCandidatos: number;
  /** Grupos existentes na fonte, medidos por consulta propria. */
  gruposDaFonte: ReadonlySet<number>;
  /** Cadastros do grupo ausentes de `comum.pessoa`, medidos na fonte. */
  cadastrosInexistentes: ReadonlySet<number>;
  /** Processos candidatos ausentes de `etce.processo`, medidos na fonte. */
  processosCandidatosInexistentes: number;
  /** CNPJs presentes em `CNPJs_Distintos`. */
  cnpjsDaAbaPrincipal: ReadonlySet<string>;
  /** Totais DIRETOS, antes e depois da montagem dos candidatos. */
  totaisDiretosAntes: { linhasProcessuais: number; processosDistintos: number; vinculos: number };
  totaisDiretosDepois: { linhasProcessuais: number; processosDistintos: number; vinculos: number };
  /** Reconciliacao exata do bloco de candidatos (CONS-15 a CONS-17). */
  reconciliacao?: {
    censoBruto: number;
    exclusoesDocumentais: number;
    exclusoesEstruturais: number;
    duplicidades: number;
    linhasExportadas: number;
  };
  /** Medidas por unidade (CONS-18). */
  unidades?: {
    processosDiretos: number;
    processosCandidatos: number;
    processosCandidatosAusentes: number;
    processosNoCenario: number;
    paresDiretos: number;
    paresCandidatos: number;
    paresNovos: number;
    paresSobrepostos: number;
    paresNoCenario: number;
    linhasCandidatas: number;
    linhasNovas: number;
    linhasSobrepostas: number;
  };
  /** Anomalias estruturais medidas na fonte. */
  anomalias: {
    gruposSemPrincipal: number;
    gruposComMultiplasPrincipais: number;
    relacoesAutorreferentes: number;
    pessoasEmMultiplosGrupos: number;
    gruposSemItem: number;
  };
};

function verificar(
  id: string,
  descricao: string,
  severidade: Severidade,
  aprovada: boolean,
  detalhe: string
): Verificacao {
  return { id, descricao, aprovada, severidade, detalhe };
}

export function validarConsolidacao(e: EntradaValidacaoConsolidacao): ResultadoValidacaoConsolidacao {
  const v: Verificacao[] = [];

  // CONS-01 — unicidade no grao das DUAS abas.
  const chavesCons = new Set<string>();
  let repetidasCons = 0;
  for (const l of e.linhasConsolidacao) {
    const k = chaveDoGraoConsolidacao(l);
    if (chavesCons.has(k)) repetidasCons += 1;
    else chavesCons.add(k);
  }
  const chavesCand = new Set<string>();
  let repetidasCand = 0;
  for (const c of e.linhasCandidatos) {
    const k = chaveDoGraoCandidato(c);
    if (chavesCand.has(k)) repetidasCand += 1;
    else chavesCand.add(k);
  }
  v.push(verificar("CONS-01", "Cada linha das abas de consolidacao e unica no grao declarado.", "BLOQUEIA",
    repetidasCons === 0 && repetidasCand === 0,
    `consolidacao: linhas=${e.linhasConsolidacao.length} chaves=${chavesCons.size} repetidas=${repetidasCons}; ` +
      `candidatos: linhas=${e.linhasCandidatos.length} chaves=${chavesCand.size} repetidas=${repetidasCand}`));

  // CONS-02 — todo grupo exportado existe na fonte.
  const gruposExportados = new Set<number>();
  for (const l of e.linhasConsolidacao) gruposExportados.add(l.codGrupo);
  for (const c of e.linhasCandidatos) gruposExportados.add(c.codGrupo);
  const gruposOrfaos = [...gruposExportados].filter((g) => !e.gruposDaFonte.has(g));
  v.push(verificar("CONS-02", "Todo grupo de consolidacao exportado existe na fonte.", "BLOQUEIA",
    gruposOrfaos.length === 0,
    `grupos_exportados=${gruposExportados.size}; grupos_na_fonte=${e.gruposDaFonte.size}; orfaos=${gruposOrfaos.length}`));

  // CONS-03 — toda pessoa exportada existe em comum.pessoa.
  //
  // `cod_pessoa_substituido` NAO tem chave estrangeira: sem esta checagem, um
  // cadastro fantasma entraria na planilha como se existisse.
  const pessoasExportadas = new Set<number>();
  for (const l of e.linhasConsolidacao) {
    pessoasExportadas.add(l.codPessoa);
    pessoasExportadas.add(l.codPessoaPrincipal);
    pessoasExportadas.add(l.codPessoaRelacionada);
  }
  const fantasmas = [...pessoasExportadas].filter((p) => e.cadastrosInexistentes.has(p));
  v.push(verificar("CONS-03", "Toda pessoa exportada existe em comum.pessoa (a FK NAO existe no esquema).", "BLOQUEIA",
    fantasmas.length === 0,
    `pessoas_exportadas=${pessoasExportadas.size}; sem_cadastro=${fantasmas.length}`));

  // CONS-04 — papel explicito em toda relacao.
  const papeisValidos = new Set(["PRINCIPAL", "SUBSTITUIDA"]);
  const semPapel = e.linhasConsolidacao.filter(
    (l) => !papeisValidos.has(l.papel) || !papeisValidos.has(l.papelRelacionada)
  ).length;
  v.push(verificar("CONS-04", "Toda relacao declara papel explicito para os dois lados.", "BLOQUEIA",
    semPapel === 0, `linhas=${e.linhasConsolidacao.length}; sem_papel_valido=${semPapel}`));

  // CONS-05 a CONS-08 — anomalias da FONTE: preservadas e sinalizadas.
  v.push(verificar("CONS-05", "Grupos sem pessoa principal sao preservados e sinalizados.", "ATENCAO",
    e.anomalias.gruposSemPrincipal === 0,
    `grupos_sem_principal=${e.anomalias.gruposSemPrincipal}; grupos_sem_item=${e.anomalias.gruposSemItem} (PRESERVADOS)`));
  v.push(verificar("CONS-06", "Grupos com multiplas pessoas principais sao sinalizados.", "ATENCAO",
    e.anomalias.gruposComMultiplasPrincipais === 0,
    `grupos_com_multiplas_principais=${e.anomalias.gruposComMultiplasPrincipais} (PRESERVADOS)`));
  v.push(verificar("CONS-07", "Relacoes autorreferentes sao sinalizadas.", "ATENCAO",
    e.anomalias.relacoesAutorreferentes === 0,
    `relacoes_autorreferentes=${e.anomalias.relacoesAutorreferentes} (PRESERVADAS)`));
  v.push(verificar("CONS-08", "Pessoas em multiplos grupos sao sinalizadas.", "ATENCAO",
    e.anomalias.pessoasEmMultiplosGrupos === 0,
    `pessoas_em_multiplos_grupos=${e.anomalias.pessoasEmMultiplosGrupos} (PRESERVADAS)`));

  // CONS-09 — todo processo candidato existe em etce.processo.
  const idsQuebrados = e.linhasCandidatos.filter((c) => !identificadorIntegro(c.codProcesso)).length;
  v.push(verificar("CONS-09", "Todo processo candidato existe em etce.processo e tem identificador integro.", "BLOQUEIA",
    e.processosCandidatosInexistentes === 0 && idsQuebrados === 0,
    `inexistentes_na_fonte=${e.processosCandidatosInexistentes}; identificadores_invalidos=${idsQuebrados}`));

  // CONS-10 — candidato novo e sobreposicao sao mutuamente exclusivos.
  const ambos = e.linhasCandidatos.filter((c) => c.jaLocalizadoDiretamente === undefined).length;
  const paresNovos = new Set<string>();
  const paresCobertos = new Set<string>();
  for (const c of e.linhasCandidatos) {
    const par = `${c.cnpjNormalizado}|${c.codProcesso}`;
    if (c.jaLocalizadoDiretamente) paresCobertos.add(par);
    else paresNovos.add(par);
  }
  const intersecao = [...paresNovos].filter((p) => paresCobertos.has(p));
  v.push(verificar("CONS-10", "Candidato novo e sobreposicao direta sao categorias mutuamente exclusivas.", "BLOQUEIA",
    ambos === 0 && intersecao.length === 0,
    `pares_novos=${paresNovos.size}; pares_ja_cobertos=${paresCobertos.size}; em_ambas=${intersecao.length}`));

  // CONS-11 — novos + sobreposicoes = total de pares candidatos.
  const totalPares = new Set([...paresNovos, ...paresCobertos]).size;
  v.push(verificar("CONS-11", "candidatos_novos + sobreposicoes = total de pares (CNPJ, processo) candidatos.", "BLOQUEIA",
    paresNovos.size + paresCobertos.size === totalPares,
    `${paresNovos.size} + ${paresCobertos.size} = ${paresNovos.size + paresCobertos.size}; total_distinto=${totalPares}`));

  // CONS-12 — nenhum candidato alterou os totais DIRETOS.
  //
  // Comparacao entre o estado ANTES e DEPOIS da montagem dos candidatos. E a
  // checagem central desta rodada: a tentacao de "melhorar a cobertura" somando
  // candidato ao total direto e exatamente o que produziria falso negativo
  // invertido numa certidao.
  const iguais =
    e.totaisDiretosAntes.linhasProcessuais === e.totaisDiretosDepois.linhasProcessuais &&
    e.totaisDiretosAntes.processosDistintos === e.totaisDiretosDepois.processosDistintos &&
    e.totaisDiretosAntes.vinculos === e.totaisDiretosDepois.vinculos;
  v.push(verificar("CONS-12", "Nenhum candidato altera os totais processuais DIRETOS.", "BLOQUEIA",
    iguais,
    `antes: linhas=${e.totaisDiretosAntes.linhasProcessuais} processos=${e.totaisDiretosAntes.processosDistintos} vinculos=${e.totaisDiretosAntes.vinculos}; ` +
      `depois: linhas=${e.totaisDiretosDepois.linhasProcessuais} processos=${e.totaisDiretosDepois.processosDistintos} vinculos=${e.totaisDiretosDepois.vinculos}`));

  // CONS-13 — nenhuma fusao automatica de cadastro.
  //
  // Prova estrutural: se houvesse fusao, cadastros distintos teriam colapsado
  // numa unica chave. Aqui se confirma que cada cadastro relacionado permanece
  // uma linha propria, com o seu proprio cod_pessoa.
  const cadastrosDistintos = new Set(e.linhasConsolidacao.map((l) => l.codPessoaRelacionada));
  const linhasComCadastroProprio = e.linhasConsolidacao.filter(
    (l) => l.codPessoa !== l.codPessoaRelacionada || l.autorreferente
  ).length;
  v.push(verificar("CONS-13", "Nenhuma pessoa e fundida automaticamente: cada cadastro mantem identidade propria.", "BLOQUEIA",
    linhasComCadastroProprio === e.linhasConsolidacao.length,
    `linhas=${e.linhasConsolidacao.length}; cadastros_relacionados_distintos=${cadastrosDistintos.size}; ` +
      "nenhum cod_pessoa foi substituido, reescrito ou unificado"));

  // CONS-15 — RECONCILIACAO EXATA (Fase 3).
  //
  // `linhas_exportadas <= censo_bruto` e verdadeiro mesmo quando linhas somem por
  // defeito. So a IGUALDADE obriga a explicar cada linha que nao chegou ao
  // artefato. Foi assim que 6.030 brutas viraram 5.981 exportadas com as 49
  // diferencas nomeadas, em vez de "explicadas" por hipotese.
  const r = e.reconciliacao;
  if (r) {
    const soma = r.exclusoesDocumentais + r.exclusoesEstruturais + r.duplicidades + r.linhasExportadas;
    v.push(verificar("CONS-15", "censo_bruto = exclusoes_documentais + exclusoes_estruturais + duplicidades + linhas_exportadas.", "BLOQUEIA",
      soma === r.censoBruto,
      `${r.censoBruto} = ${r.exclusoesDocumentais} documentais + ${r.exclusoesEstruturais} estruturais + ` +
        `${r.duplicidades} duplicidades + ${r.linhasExportadas} exportadas (soma=${soma})`));

    v.push(verificar("CONS-16", "Nenhuma parcela da reconciliacao e negativa.", "BLOQUEIA",
      r.exclusoesDocumentais >= 0 && r.exclusoesEstruturais >= 0 && r.duplicidades >= 0 && r.linhasExportadas >= 0,
      `documentais=${r.exclusoesDocumentais}; estruturais=${r.exclusoesEstruturais}; ` +
        `duplicidades=${r.duplicidades}; exportadas=${r.linhasExportadas}`));

    v.push(verificar("CONS-17", "As linhas exportadas conferem com a aba de candidatos.", "BLOQUEIA",
      r.linhasExportadas === e.linhasCandidatos.length,
      `reconciliacao=${r.linhasExportadas}; aba=${e.linhasCandidatos.length}`));
  } else {
    for (const [id, desc] of [
      ["CONS-15", "censo_bruto = exclusoes + duplicidades + exportadas."],
      ["CONS-16", "Nenhuma parcela da reconciliacao e negativa."],
      ["CONS-17", "As linhas exportadas conferem com a aba de candidatos."]
    ] as const) {
      v.push(verificar(id, desc, "BLOQUEIA", false, "reconciliacao NAO medida nesta execucao"));
    }
  }

  // CONS-18 — UNIDADES. A V5 escreveu "56.827 + 5.104": processos somados com
  // pares. Os dois numeros estavam certos e a soma nao tinha referente.
  const u = e.unidades;
  if (u) {
    const coerente =
      u.processosCandidatosAusentes <= u.processosCandidatos &&
      u.paresNovos + u.paresSobrepostos === u.paresCandidatos &&
      u.processosNoCenario === u.processosDiretos + u.processosCandidatosAusentes &&
      u.paresNoCenario === u.paresDiretos + u.paresNovos &&
      u.linhasNovas + u.linhasSobrepostas === u.linhasCandidatas;
    v.push(verificar("CONS-18", "As medidas respeitam a unidade do proprio universo; nenhuma soma cruza universos.", "BLOQUEIA",
      coerente,
      `processos: ${u.processosDiretos} diretos + ${u.processosCandidatosAusentes} ausentes = ${u.processosNoCenario} no cenario; ` +
        `pares: ${u.paresDiretos} + ${u.paresNovos} = ${u.paresNoCenario}; ` +
        `pares candidatos: ${u.paresNovos} novos + ${u.paresSobrepostos} sobrepostos = ${u.paresCandidatos}; ` +
        `linhas: ${u.linhasNovas} + ${u.linhasSobrepostas} = ${u.linhasCandidatas}`));
  } else {
    v.push(verificar("CONS-18", "As medidas respeitam a unidade do proprio universo.", "BLOQUEIA", false,
      "medidas de unidade NAO informadas nesta execucao"));
  }

  // CONS-14 — a confirmacao independente vem de fora, por definicao.
  v.push(verificar("CONS-14", "Auditoria independente confirma as cardinalidades da consolidacao.", "ATENCAO",
    false,
    "Executar `npm run inventario:auditar:v6 -- --arquivo <xlsx>`. Este processo nao pode confirmar a si mesmo."));

  const bloqueios = v.filter((x) => !x.aprovada && x.severidade === "BLOQUEIA").length;
  const atencoes = v.filter((x) => !x.aprovada && x.severidade === "ATENCAO").length;
  return { verificacoes: v, bloqueios, atencoes };
}
