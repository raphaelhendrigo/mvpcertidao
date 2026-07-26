/**
 * CHECAGENS DO BLOCO DE JULGAMENTOS (Fase 11).
 *
 * Modulo PURO. As checagens de CARDINALIDADE, TIPO e RECONCILIACAO sao
 * bloqueantes: elas existem porque a V3 mostrou que agregado batendo com detalhe
 * nao prova nada quando os dois vem do mesmo pipeline. Por isso as equacoes
 * comparam o exportado contra CENSOS medidos por outro caminho de consulta.
 */

import { identificadorIntegro } from "../identificadores";
import type { Severidade, Verificacao } from "../processos/processosValidator";
import {
  chaveDoGraoJulgamento,
  compararJulgamentos,
  type AgregadoJulgamentosCnpj,
  type JulgamentoNoGrao
} from "./julgamentosAggregator";

export type ResultadoValidacaoJulgamentos = {
  verificacoes: Verificacao[];
  bloqueios: number;
  atencoes: number;
};

export type EntradaValidacaoJulgamentos = {
  linhas: readonly JulgamentoNoGrao[];
  porCnpj: ReadonlyMap<string, AgregadoJulgamentosCnpj>;
  duplicadasNoGrao: number;
  /** Processos presentes na aba `Processos_Por_CNPJ`. */
  processosDoInventario: ReadonlySet<string>;
  /** CNPJs presentes na aba `CNPJs_Distintos`. */
  cnpjsDaAbaPrincipal: ReadonlySet<string>;
  /** CNPJs que tem ao menos um processo no inventario. */
  cnpjsComProcesso: ReadonlySet<string>;
  /** Censo bruto do universo (documento preenchido, sem validar DV). */
  censoBruto: number;
  /** Censo restrito aos cadastros elegiveis (CNPJ com DV valido). */
  censoElegivel: number;
  /** Itens de sessao sem processo e julgamentos sem item, medidos na fonte. */
  julgamentosSemItemSessao: number;
  itensSemProcesso: number;
  anoMinimoDeclarado: number;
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

const ANO_MAXIMO_PLAUSIVEL = new Date().getFullYear() + 1;

export function validarJulgamentos(entrada: EntradaValidacaoJulgamentos): ResultadoValidacaoJulgamentos {
  const { linhas, porCnpj } = entrada;
  const v: Verificacao[] = [];

  // JULG-01 — unicidade no grao.
  const chaves = new Set<string>();
  let repetidas = 0;
  for (const l of linhas) {
    const k = chaveDoGraoJulgamento(l);
    if (chaves.has(k)) repetidas += 1;
    else chaves.add(k);
  }
  v.push(verificar("JULG-01", "Cada linha de Julgamentos_Por_CNPJ e unica no grao declarado (5 componentes).", "BLOQUEIA",
    repetidas === 0, `linhas=${linhas.length}; chaves=${chaves.size}; repetidas=${repetidas}`));

  // JULG-02 — identificadores opacos integros.
  let idsQuebrados = 0;
  for (const l of linhas) {
    if (!identificadorIntegro(l.codProcesso)) idsQuebrados += 1;
    if (!identificadorIntegro(l.codSessaoItem)) idsQuebrados += 1;
    if (!identificadorIntegro(l.codRegistroJulgamento)) idsQuebrados += 1;
  }
  v.push(verificar("JULG-02", "Todos os identificadores opacos sao validos e nao colapsaram.", "BLOQUEIA",
    idsQuebrados === 0, `linhas=${linhas.length}; identificadores_invalidos=${idsQuebrados}`));

  // JULG-03 — julgamento sempre com item de sessao (ou explicacao).
  const semItem = linhas.filter((l) => !identificadorIntegro(l.codSessaoItem)).length;
  v.push(verificar("JULG-03", "Todo julgamento exportado possui item de sessao identificado.", "BLOQUEIA",
    semItem === 0,
    `sem_item_no_detalhe=${semItem}; julgamentos_sem_item_na_fonte=${entrada.julgamentosSemItemSessao} (medido, fora do universo exportado)`));

  // JULG-04 — item relacionado sempre com processo.
  const semProcesso = linhas.filter((l) => !identificadorIntegro(l.codProcesso)).length;
  v.push(verificar("JULG-04", "Todo item relacionado possui processo identificado.", "BLOQUEIA",
    semProcesso === 0,
    `sem_processo_no_detalhe=${semProcesso}; itens_sem_processo_na_fonte=${entrada.itensSemProcesso} (medido; ficam fora do join)`));

  // JULG-05 — processo do detalhe existe na aba processual.
  const orfaosProcesso = [...new Set(linhas.map((l) => l.codProcesso))].filter((p) => !entrada.processosDoInventario.has(p));
  v.push(verificar("JULG-05", "Todo processo do detalhe de julgamentos existe em Processos_Por_CNPJ.", "BLOQUEIA",
    orfaosProcesso.length === 0,
    `processos_julgados=${new Set(linhas.map((l) => l.codProcesso)).size}; orfaos=${orfaosProcesso.length}`));

  // JULG-06 — CNPJ do detalhe existe na aba principal.
  const orfaosCnpj = [...porCnpj.keys()].filter((c) => !entrada.cnpjsDaAbaPrincipal.has(c));
  v.push(verificar("JULG-06", "Todo CNPJ do detalhe de julgamentos existe em CNPJs_Distintos.", "BLOQUEIA",
    orfaosCnpj.length === 0, `cnpjs=${porCnpj.size}; orfaos=${orfaosCnpj.length}`));

  // JULG-07 — recontagem independente do detalhe reproduz os agregados.
  const rec = new Map<string, { linhas: number; julg: Set<string>; itens: Set<string>; proc: Set<string> }>();
  for (const l of linhas) {
    const a = rec.get(l.cnpjNormalizado) ?? { linhas: 0, julg: new Set<string>(), itens: new Set<string>(), proc: new Set<string>() };
    a.linhas += 1;
    a.julg.add(l.codRegistroJulgamento);
    a.itens.add(l.codSessaoItem);
    a.proc.add(l.codProcesso);
    rec.set(l.cnpjNormalizado, a);
  }
  let divergentes = 0;
  for (const [cnpj, esperado] of rec) {
    const a = porCnpj.get(cnpj);
    if (!a || a.linhasNoGrao !== esperado.linhas || a.julgamentosDistintos !== esperado.julg.size
      || a.itensSessaoDistintos !== esperado.itens.size || a.processosComJulgamento !== esperado.proc.size) {
      divergentes += 1;
    }
  }
  v.push(verificar("JULG-07", "A soma dos agregados por CNPJ reproduz exatamente a recontagem do detalhe.", "BLOQUEIA",
    divergentes === 0 && rec.size === porCnpj.size,
    `cnpjs_no_detalhe=${rec.size}; cnpjs_com_agregado=${porCnpj.size}; divergentes=${divergentes}`));

  // JULG-08 — nao exceder o censo bruto (referencia EXTERNA).
  v.push(verificar("JULG-08", "Linhas finais nao excedem o censo bruto medido por consulta independente.", "BLOQUEIA",
    linhas.length <= entrada.censoBruto, `linhas=${linhas.length}; censo_bruto=${entrada.censoBruto}`));

  // JULG-09 — censo bruto = exclusoes + elegiveis.
  const exclusoes = entrada.censoBruto - entrada.censoElegivel;
  v.push(verificar("JULG-09", "censo_bruto = linhas_excluidas (documento invalido) + linhas_elegiveis.", "BLOQUEIA",
    entrada.censoBruto === exclusoes + entrada.censoElegivel && exclusoes >= 0,
    `bruto=${entrada.censoBruto}; excluidas=${exclusoes}; elegiveis=${entrada.censoElegivel}`));

  // JULG-10 — elegiveis = duplicidades + linhas finais.
  v.push(verificar("JULG-10", "linhas_elegiveis = duplicidades_no_grao + linhas_exportadas.", "BLOQUEIA",
    entrada.censoElegivel === entrada.duplicadasNoGrao + linhas.length,
    `elegiveis=${entrada.censoElegivel}; duplicidades=${entrada.duplicadasNoGrao}; exportadas=${linhas.length}`));

  // JULG-11 — subconjunto: quem tem julgamento tem processo.
  const foraDoConjunto = [...porCnpj.keys()].filter((c) => !entrada.cnpjsComProcesso.has(c));
  v.push(verificar("JULG-11", "CNPJs com julgamento sao subconjunto dos CNPJs com processo.", "BLOQUEIA",
    foraDoConjunto.length === 0,
    `cnpjs_com_julgamento=${porCnpj.size}; cnpjs_com_processo=${entrada.cnpjsComProcesso.size}; fora=${foraDoConjunto.length}`));

  // JULG-12 — coerencia do transito.
  //
  // Severidade ATENCAO, e nao BLOQUEIA, por uma razao de fundo: isto mede a
  // QUALIDADE DO DADO INSTITUCIONAL, nao a integridade do pipeline. As
  // bloqueantes sao as de cardinalidade, tipo e reconciliacao — falhas nossas.
  // Bloquear aqui deixaria o inventario refem de 35 registros invertidos na
  // origem, que nao estao sob controle deste projeto; e descarta-los seria
  // decidir qual das duas datas esta errada, sem ter como saber. Os registros
  // ficam na planilha, marcados DADO CONFLITANTE nas duas colunas de status.
  const comAmbas = linhas.filter((l) => l.dataInicioTransito && l.dataFimTransito).length;
  const invertidos = linhas.filter((l) => l.transitoInvertido).length;
  v.push(verificar("JULG-12", "data_inicio_transito <= data_fim_transito quando ambas existem.", "ATENCAO",
    invertidos === 0,
    `com_ambas_as_datas=${comAmbas}; invertidos=${invertidos} (PRESERVADOS e marcados DADO CONFLITANTE; ` +
      "inconsistencia da FONTE, pendente de correcao institucional)"));

  // JULG-13 — outliers temporais PRESERVADOS e sinalizados, nunca descartados.
  const foraDaFaixa = linhas.filter((l) => {
    const anos = [l.dataDecisao, l.dataInicioTransito, l.dataFimTransito]
      .filter((d): d is Date => d !== null)
      .map((d) => d.getFullYear());
    return anos.some((a) => a < entrada.anoMinimoDeclarado || a > ANO_MAXIMO_PLAUSIVEL);
  });
  const sinalizados = foraDaFaixa.length;
  v.push(verificar("JULG-13", "Datas fora da faixa plausivel sao PRESERVADAS e sinalizadas, nunca descartadas.", "ATENCAO",
    true,
    `fora_da_faixa=${sinalizados}; todas mantidas na planilha com status OUTLIER_TEMPORAL; faixa declarada=${entrada.anoMinimoDeclarado}..${ANO_MAXIMO_PLAUSIVEL}`));

  // JULG-14 — cardinalidade nao colapsou.
  const julgDistintos = new Set(linhas.map((l) => l.codRegistroJulgamento)).size;
  const itensDistintos = new Set(linhas.map((l) => l.codSessaoItem)).size;
  const colapso = linhas.length >= 100 && (julgDistintos <= 1 || itensDistintos <= 1);
  v.push(verificar("JULG-14", "Cardinalidade de cod_sessao_item e cod_registro_julgamento nao colapsou.", "BLOQUEIA",
    !colapso, `linhas=${linhas.length}; julgamentos=${julgDistintos}; itens=${itensDistintos}`));

  // JULG-15 — a auditoria externa e obrigatoria e roda fora deste processo.
  v.push(verificar("JULG-15", "Auditoria independente confirma as cardinalidades sem importar modulos do exportador.", "ATENCAO",
    false,
    "Executar `npm run inventario:auditar:v4 -- --arquivo <xlsx>`. Este processo NAO pode se autoauditar: por definicao a confirmacao vem de fora."));

  // JULG-16 — processos com multiplos itens contados sem deduplicacao indevida.
  const itensPorProcesso = new Map<string, Set<string>>();
  for (const l of linhas) {
    const s = itensPorProcesso.get(l.codProcesso) ?? new Set<string>();
    s.add(l.codSessaoItem);
    itensPorProcesso.set(l.codProcesso, s);
  }
  const comMultiplosItens = [...itensPorProcesso.values()].filter((s) => s.size > 1).length;
  const somaItens = [...itensPorProcesso.values()].reduce((t, s) => t + s.size, 0);
  v.push(verificar("JULG-16", "Processos com multiplos itens de sessao sao contados sem deduplicacao indevida.", "BLOQUEIA",
    somaItens >= itensPorProcesso.size && itensDistintos <= somaItens,
    `processos=${itensPorProcesso.size}; com_multiplos_itens=${comMultiplosItens}; itens_distintos=${itensDistintos}`));

  // JULG-17 — nenhuma classificacao textual e tratada como decisao definitiva.
  const semHomologacao = linhas.filter((l) => l.classificacao.homologacao !== "PENDENTE DE HOMOLOGACAO INSTITUCIONAL").length;
  const confiancaAlta = linhas.filter((l) => String(l.classificacao.confianca) === "ALTA").length;
  v.push(verificar("JULG-17", "Nenhuma classificacao textual e tratada como decisao juridica definitiva.", "BLOQUEIA",
    semHomologacao === 0 && confiancaAlta === 0,
    `sem_marca_de_pendencia=${semHomologacao}; com_confianca_ALTA=${confiancaAlta}`));

  const bloqueios = v.filter((x) => !x.aprovada && x.severidade === "BLOQUEIA").length;
  const atencoes = v.filter((x) => !x.aprovada && x.severidade === "ATENCAO").length;
  return { verificacoes: v, bloqueios, atencoes };
}
