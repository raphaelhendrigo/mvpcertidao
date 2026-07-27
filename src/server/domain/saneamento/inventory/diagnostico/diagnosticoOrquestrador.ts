/**
 * ORQUESTRACAO DO DIAGNOSTICO (Fases 5 a 10).
 *
 * Modulo PURO: recebe o que ja foi lido e agregado e devolve as linhas das abas
 * de diagnostico. Existe para que o servico continue legivel — ele ja orquestra
 * cadastro, processo, julgamento e consolidacao.
 *
 * Nenhuma consulta acontece aqui. Todo numero vem dos blocos anteriores, o que
 * garante que evidencia, fonte, pendencia e amostra falem da MESMA execucao.
 */

import { AUSENCIA } from "../../cnpjInventoryMissingValues";
import type { VinculoNoGrao } from "../processos/processosAggregator";
import type { JulgamentoNoGrao } from "../julgamentos/julgamentosAggregator";
import type { CandidatoNoGrao, LinhaConsolidacaoNoGrao } from "../consolidacao/consolidacaoAggregator";
import type { Evidencia, Dimensao, Severidade } from "./evidenciasBuilder";
import type { Pendencia, ResumoPorCnpj } from "./fontesPendenciasBuilder";
import type { CasoAmostra, UniversosAmostra } from "./amostraBuilder";

const ANO_LIMITE_FUTURO = new Date().getFullYear() + 1;

export type EntradaDiagnostico = {
  anoInicioDeclarado: number;
  /** CNPJ -> { valido, cadastros, nomesNormalizados } */
  cnpjs: ReadonlyMap<string, { valido: boolean; cadastros: ReadonlySet<number>; nomes: ReadonlySet<string> }>;
  /** Nome normalizado -> CNPJs, para a evidencia de nome em multiplos CNPJs. */
  nomesComMultiplosCnpjs: ReadonlyMap<string, ReadonlySet<string>>;
  /** Cadastros classificados como indefinidos (possivel PJ legada). */
  cadastrosIndefinidos: ReadonlyArray<{ codPessoa: number; cnpj: string | null }>;
  processos: readonly VinculoNoGrao[];
  julgamentos: readonly JulgamentoNoGrao[];
  consolidacoes: readonly LinhaConsolidacaoNoGrao[];
  candidatos: readonly CandidatoNoGrao[];
  grupos: ReadonlyArray<{ codGrupo: number; descricaoStatus: string | null; descricaoTipo: string | null; quantidadeItens: number }>;
  /** CNPJs validos com ao menos um processo direto. */
  cnpjsComProcesso: ReadonlySet<string>;
  /** Processos com ao menos um julgamento localizado. */
  processosComJulgamento: ReadonlySet<string>;
  joinProtocolo: { itensSemProcesso: number; itensSemJulgamento: number; itensEmMaisDeUmProcesso: number };
  documentosInvalidos: number;
  cadastrosSemCnpj: number;
};

// ---------------------------------------------------------------------------
// EVIDENCIAS
// ---------------------------------------------------------------------------

/**
 * Limite por categoria de evidencia.
 *
 * Sem teto, `CNPJ_VALIDO_SEM_PROCESSO_LOCALIZADO` sozinho geraria centenas de
 * linhas e afogaria as evidencias que exigem acao. O corte e declarado na
 * propria linha de resumo da categoria, para que ninguem leia o teto como
 * "so existem estas".
 */
const LIMITE_POR_CATEGORIA = 400;

export function construirEvidencias(e: EntradaDiagnostico): Evidencia[] {
  const evidencias: Evidencia[] = [];
  const contagem = new Map<string, number>();

  const add = (ev: Evidencia): void => {
    const usados = contagem.get(ev.codigo) ?? 0;
    if (usados >= LIMITE_POR_CATEGORIA) {
      contagem.set(ev.codigo, usados + 1);
      return;
    }
    contagem.set(ev.codigo, usados + 1);
    evidencias.push(ev);
  };

  const base = (d: Dimensao, s: Severidade, codigo: string) => ({ dimensao: d, severidade: s, codigo });

  // --- Cadastro e documento ------------------------------------------------
  for (const [cnpj, info] of e.cnpjs) {
    if (!info.valido) {
      add({
        ...base("validade", "ERRO", "CNPJ_DIGITO_VERIFICADOR_INVALIDO"),
        regraId: "R-DOC-01", universo: "CNPJs distintos", unidadeAnalise: "CNPJ",
        cnpj, codPessoa: null, processo: null, julgamento: null, grupo: null,
        descricao: "Documento de 14 digitos que reprova no calculo do digito verificador.",
        valorObservado: "digito verificador nao confere",
        valorEsperado: "digito verificador valido conforme regra da Receita Federal",
        fonte: "comum.pessoa_juridica.cnpj",
        acaoRecomendada: "Corrigir o documento no cadastro de origem e reprocessar o inventario.",
        observacao: "Sem CNPJ valido nao ha chave de agregacao: este documento NAO teve consulta processual."
      });
      continue;
    }
    if (info.cadastros.size > 1) {
      add({
        ...base("unicidade", "ALERTA", "CNPJ_EM_MULTIPLOS_CADASTROS"),
        regraId: "R-UNI-01", universo: "CNPJs validos", unidadeAnalise: "CNPJ",
        cnpj, codPessoa: null, processo: null, julgamento: null, grupo: null,
        descricao: "O mesmo CNPJ aparece em mais de um cadastro de pessoa.",
        valorObservado: `${info.cadastros.size} cadastros`,
        valorEsperado: "1 cadastro por CNPJ",
        fonte: "aba CNPJs_Multiplos_Cadastros",
        acaoRecomendada: "Conferir se os cadastros representam a mesma entidade antes de qualquer consolidacao.",
        observacao: "NAO prova duplicidade: pode ser fragmentacao legitima do cadastro legado."
      });
    }
    if (!e.cnpjsComProcesso.has(cnpj)) {
      add({
        ...base("cobertura", "INFORMATIVO", "CNPJ_VALIDO_SEM_PROCESSO_LOCALIZADO"),
        regraId: "R-COB-01", universo: "CNPJs validos", unidadeAnalise: "CNPJ",
        cnpj, codPessoa: null, processo: null, julgamento: null, grupo: null,
        descricao: "Consulta processual executada e sem vinculo retornado.",
        valorObservado: "0 vinculo localizado",
        valorEsperado: AUSENCIA.NAO_APLICAVEL,
        fonte: "aba Processos_Por_CNPJ",
        acaoRecomendada: "Nenhuma acao corretiva. Registrar como cobertura, nao como defeito.",
        observacao: "INFORMATIVO de proposito: ausencia de vinculo NAO prova inexistencia de processo."
      });
    }
  }

  for (const [nome, cnpjs] of e.nomesComMultiplosCnpjs) {
    add({
      ...base("unicidade", "ALERTA", "NOME_EM_MULTIPLOS_CNPJS"),
      regraId: "R-UNI-02", universo: "nomes normalizados", unidadeAnalise: "nome normalizado",
      cnpj: null, codPessoa: null, processo: null, julgamento: null, grupo: null,
      descricao: `Nome normalizado associado a mais de um CNPJ: ${nome}`,
      valorObservado: `${cnpjs.size} CNPJs`,
      valorEsperado: "1 CNPJ por nome normalizado",
      fonte: "aba Nomes_Multiplos_CNPJs",
      acaoRecomendada: "Confirmar se sao filiais, homonimos ou duplicidade antes de consolidar.",
      observacao: "Agrupamento HEURISTICO. Igualdade de nome NAO estabelece identidade."
    });
  }

  for (const c of e.cadastrosIndefinidos) {
    add({
      ...base("consistencia", "ALERTA", "CADASTRO_PF_COM_INDICIO_EMPRESARIAL"),
      regraId: "R-CON-01", universo: "cadastros lidos", unidadeAnalise: "cadastro",
      cnpj: c.cnpj, codPessoa: c.codPessoa, processo: null, julgamento: null, grupo: null,
      descricao: "Cadastro sem classificacao de pessoa juridica confirmada, com indicio empresarial no nome.",
      valorObservado: "classificacao INDEFINIDO_REQUER_REVISAO",
      valorEsperado: "PESSOA_JURIDICA_CONFIRMADA",
      fonte: "comum.pessoa + comum.pessoa_fisica (cpf IS NULL)",
      acaoRecomendada: "Reclassificar na origem apos conferencia.",
      observacao: "Migracao legada gravou PJs como pessoa fisica com CPF nulo."
    });
  }

  // --- Processo ------------------------------------------------------------
  const processosVistos = new Set<string>();
  for (const p of e.processos) {
    if (p.anoProcesso !== null && p.anoProcesso < e.anoInicioDeclarado && !processosVistos.has(p.codProcesso)) {
      processosVistos.add(p.codProcesso);
      add({
        ...base("atualidade", "PENDENTE_DECISAO", "PROCESSO_ANTERIOR_AO_ESCOPO"),
        regraId: "R-TMP-01", universo: "processos exportados", unidadeAnalise: "processo",
        cnpj: p.cnpjNormalizado, codPessoa: p.codPessoa, processo: p.codProcesso, julgamento: null, grupo: null,
        descricao: "Processo com ano anterior ao inicio temporal declarado do inventario.",
        valorObservado: `ano ${p.anoProcesso}`,
        valorEsperado: `ano >= ${e.anoInicioDeclarado}`,
        fonte: "etce.processo.ano",
        acaoRecomendada: "Decidir se pertence ao escopo declarado. Registro PRESERVADO.",
        observacao: "NAO se assume erro de digitacao: pode ser acervo migrado legitimo."
      });
    }
  }
  for (const p of e.processos) {
    if (!e.processosComJulgamento.has(p.codProcesso)) {
      add({
        ...base("cobertura", "INFORMATIVO", "PROCESSO_SEM_JULGAMENTO_LOCALIZADO"),
        regraId: "R-COB-02", universo: "processos exportados", unidadeAnalise: "processo",
        cnpj: p.cnpjNormalizado, codPessoa: p.codPessoa, processo: p.codProcesso, julgamento: null, grupo: null,
        descricao: "Processo sem julgamento alcancado pelo caminho do protocolo.",
        valorObservado: "0 julgamento localizado",
        valorEsperado: AUSENCIA.NAO_APLICAVEL,
        fonte: "aba Julgamentos_Por_CNPJ",
        acaoRecomendada: "Nenhuma acao corretiva automatica.",
        observacao: "INFORMATIVO: processo em curso nao tem julgamento. NUNCA significa regularidade."
      });
    }
  }

  // --- Julgamento ----------------------------------------------------------
  for (const j of e.julgamentos) {
    if (j.transitoInvertido) {
      add({
        ...base("consistencia", "ERRO", "TRANSITO_INVERTIDO"),
        regraId: "R-JUL-01", universo: "julgamentos exportados", unidadeAnalise: "julgamento",
        cnpj: j.cnpjNormalizado, codPessoa: j.codPessoa, processo: j.codProcesso,
        julgamento: j.codRegistroJulgamento, grupo: null,
        descricao: "Data de inicio do transito posterior a data de fim, na propria fonte.",
        valorObservado: "inicio > fim",
        valorEsperado: "inicio <= fim",
        fonte: "etce.Resultado_Sessao_Item_Julgamento",
        acaoRecomendada: "Definir qual das duas datas prevalece e corrigir na origem.",
        observacao: "Registro PRESERVADO e marcado DADO CONFLITANTE. Corrigir aqui exigiria decidir qual data esta errada."
      });
    }
    const datas = [j.dataDecisao, j.dataInicioTransito, j.dataFimTransito].filter((d): d is Date => d !== null);
    if (datas.some((d) => d.getFullYear() > ANO_LIMITE_FUTURO)) {
      add({
        ...base("validade", "ALERTA", "DATA_FUTURA_EXTREMA"),
        regraId: "R-JUL-02", universo: "julgamentos exportados", unidadeAnalise: "julgamento",
        cnpj: j.cnpjNormalizado, codPessoa: j.codPessoa, processo: j.codProcesso,
        julgamento: j.codRegistroJulgamento, grupo: null,
        descricao: "Data de julgamento alem do ano seguinte ao corrente.",
        valorObservado: `ano ${Math.max(...datas.map((d) => d.getFullYear()))}`,
        valorEsperado: `ano <= ${ANO_LIMITE_FUTURO}`,
        fonte: "etce.Resultado_Sessao_Item_Julgamento",
        acaoRecomendada: "Confirmar se e erro de digitacao ou codificacao especial.",
        observacao: "Valor PRESERVADO e sinalizado."
      });
    }
    if (j.classificacao.categoria === "NAO_AVALIAVEL") {
      add({
        ...base("completude", "INFORMATIVO", "CLASSIFICACAO_TEXTUAL_NAO_AVALIAVEL"),
        regraId: "R-CLS-01", universo: "julgamentos exportados", unidadeAnalise: "julgamento",
        cnpj: j.cnpjNormalizado, codPessoa: j.codPessoa, processo: j.codProcesso,
        julgamento: j.codRegistroJulgamento, grupo: null,
        descricao: "Registro de julgamento sem resumo nem observacao textual.",
        valorObservado: "sem texto",
        valorEsperado: AUSENCIA.NAO_APLICAVEL,
        fonte: "rsij.resumo_julgamento / rsij.observacao",
        acaoRecomendada: "Nenhuma acao automatica. Leitura do acordao quando o caso for analisado.",
        observacao: "Caso mais comum na base. NUNCA interpretar como regularidade."
      });
    }
    if (j.classificacao.categoria === "AMBIGUO") {
      add({
        ...base("semantica", "ALERTA", "CLASSIFICACAO_TEXTUAL_AMBIGUA"),
        regraId: "R-CLS-02", universo: "julgamentos exportados", unidadeAnalise: "julgamento",
        cnpj: j.cnpjNormalizado, codPessoa: j.codPessoa, processo: j.codProcesso,
        julgamento: j.codRegistroJulgamento, grupo: null,
        descricao: "Texto com termos ambiguos ou sinais conflitantes.",
        valorObservado: j.classificacao.regra,
        valorEsperado: "categoria inequivoca",
        fonte: "dicionario textual versionado",
        acaoRecomendada: "Revisao humana do acordao.",
        observacao: "Rotulo de TRIAGEM. Nunca decisao juridica."
      });
    }
  }

  // --- Consolidacao --------------------------------------------------------
  for (const g of e.grupos) {
    if (g.quantidadeItens === 0) {
      add({
        ...base("completude", "PENDENTE_DECISAO", "GRUPO_SEM_ITEM"),
        regraId: "R-GRP-01", universo: "grupos de consolidacao", unidadeAnalise: "grupo",
        cnpj: null, codPessoa: null, processo: null, julgamento: null, grupo: g.codGrupo,
        descricao: "Grupo de consolidacao sem nenhum cadastro relacionado.",
        valorObservado: "0 itens",
        valorEsperado: "ao menos 1 item",
        fonte: "comum.tConsolidacaoPessoaItem",
        acaoRecomendada: "Definir se e rascunho abandonado, erro de montagem ou registro incompleto.",
        observacao: "PRESERVADO na aba Grupos_Consolidacao: nao aparece na aba de relacoes por nao ter aresta."
      });
    }
    if ((g.descricaoStatus ?? "") === "Rascunho") {
      add({
        ...base("governanca", "PENDENTE_DECISAO", "GRUPO_EM_RASCUNHO"),
        regraId: "R-GRP-02", universo: "grupos de consolidacao", unidadeAnalise: "grupo",
        cnpj: null, codPessoa: null, processo: null, julgamento: null, grupo: g.codGrupo,
        descricao: "Grupo em status Rascunho: nao processado na origem.",
        valorObservado: "Rascunho",
        valorEsperado: "Processado_com_sucesso, se o grupo devesse produzir efeito",
        fonte: "comum.tStatusConsolidacaoPessoa",
        acaoRecomendada: "Homologar o efeito de cada status com a area responsavel.",
        observacao: "Rascunho NAO e identidade."
      });
    }
    if ((g.descricaoTipo ?? "") !== "Empresa") {
      add({
        ...base("semantica", "PENDENTE_DECISAO", "GRUPO_TIPO_NAO_EMPRESARIAL"),
        regraId: "R-GRP-03", universo: "grupos de consolidacao", unidadeAnalise: "grupo",
        cnpj: null, codPessoa: null, processo: null, julgamento: null, grupo: g.codGrupo,
        descricao: `Grupo do tipo '${g.descricaoTipo ?? "(sem tipo)"}', que nao trata de identidade empresarial.`,
        valorObservado: g.descricaoTipo ?? "(sem tipo)",
        valorEsperado: "Empresa, se o grupo fosse usado para identidade de pessoa juridica",
        fonte: "comum.tTipoConsolidacaoPessoa",
        acaoRecomendada: "Confirmar a diferenca pratica entre os tipos do dominio.",
        observacao: "Usar grupo de unidade gestora para inferir empresa troca a pergunta."
      });
    }
  }

  for (const c of e.candidatos) {
    if (!c.jaLocalizadoDiretamente) {
      add({
        ...base("rastreabilidade", "PENDENTE_DECISAO", "PROCESSO_CANDIDATO_NAO_HOMOLOGADO"),
        regraId: "R-CND-01", universo: "candidatos exportados", unidadeAnalise: "par CNPJ-processo",
        cnpj: c.cnpjNormalizado, codPessoa: c.codPessoaOrigem, processo: c.codProcesso,
        julgamento: null, grupo: c.codGrupo,
        descricao: "Processo alcancado apenas por consolidacao nao homologada.",
        valorObservado: "candidato novo",
        valorEsperado: "vinculo direto, ou grupo homologado",
        fonte: "aba Candidatos_Via_Consolidacao",
        acaoRecomendada: "Homologar o grupo antes de qualquer uso operacional.",
        observacao: "NAO entra nos totais diretos e NAO sustenta certidao."
      });
    }
  }

  // --- Esquema -------------------------------------------------------------
  for (const campo of ["endereco", "municipio", "uf", "cep", "email", "telefone"]) {
    add({
      ...base("completude", "INFORMATIVO", "COLUNA_OU_FONTE_NAO_MAPEADA"),
      regraId: "R-ESQ-01", universo: "esquema consultado", unidadeAnalise: "coluna",
      cnpj: null, codPessoa: null, processo: null, julgamento: null, grupo: null,
      descricao: `Campo '${campo}' nao existe em comum.pessoa_juridica.`,
      valorObservado: AUSENCIA.NAO_MAPEADO,
      valorEsperado: AUSENCIA.NAO_APLICAVEL,
      fonte: "INFORMATION_SCHEMA.COLUMNS",
      acaoRecomendada: "Nenhuma. Registrar a limitacao de escopo.",
      observacao: "INFORMATIVO: ausencia de coluna no esquema nao e defeito de dado."
    });
  }
  if (e.joinProtocolo.itensSemProcesso > 0) {
    add({
      ...base("integridade_referencial", "ALERTA", "ITEM_SESSAO_SEM_PROCESSO"),
      regraId: "R-REF-01", universo: "etce.Resultado_Sessao_Item", unidadeAnalise: "item de sessao",
      cnpj: null, codPessoa: null, processo: null, julgamento: null, grupo: null,
      descricao: "Itens de sessao cujo protocolo nao encontra processo.",
      valorObservado: `${e.joinProtocolo.itensSemProcesso} itens`,
      valorEsperado: "0",
      fonte: "join por protocolo",
      acaoRecomendada: "Investigar com o DBA: protocolo orfao ou processo removido.",
      observacao: "Estes itens ficam fora do inventario por nao haver processo a que atribui-los."
    });
  }
  if (e.joinProtocolo.itensSemJulgamento > 0) {
    add({
      ...base("completude", "INFORMATIVO", "ITEM_SESSAO_SEM_JULGAMENTO"),
      regraId: "R-REF-02", universo: "etce.Resultado_Sessao_Item", unidadeAnalise: "item de sessao",
      cnpj: null, codPessoa: null, processo: null, julgamento: null, grupo: null,
      descricao: "Itens pautados sem registro de julgamento.",
      valorObservado: `${e.joinProtocolo.itensSemJulgamento} itens`,
      valorEsperado: AUSENCIA.NAO_APLICAVEL,
      fonte: "join por protocolo",
      acaoRecomendada: "Nenhuma. Estado normal do processo.",
      observacao: "INFORMATIVO: item pautado e ainda nao julgado."
    });
  }

  return evidencias;
}

/** Categorias cujo volume passou do teto, para declarar o corte no artefato. */
export function categoriasTruncadas(evidencias: readonly Evidencia[], totais: ReadonlyMap<string, number>): string[] {
  const exportadas = new Map<string, number>();
  for (const ev of evidencias) exportadas.set(ev.codigo, (exportadas.get(ev.codigo) ?? 0) + 1);
  const truncadas: string[] = [];
  for (const [codigo, total] of totais) {
    const exp = exportadas.get(codigo) ?? 0;
    if (total > exp) truncadas.push(`${codigo}: ${exp} de ${total}`);
  }
  return truncadas;
}

// ---------------------------------------------------------------------------
// FONTES POR CNPJ
// ---------------------------------------------------------------------------

export function construirResumosPorCnpj(e: EntradaDiagnostico): ResumoPorCnpj[] {
  const porCnpj = new Map<string, ResumoPorCnpj>();
  for (const [cnpj, info] of e.cnpjs) {
    porCnpj.set(cnpj, {
      cnpj, cadastros: info.cadastros.size, linhasProcessuais: 0, processosDistintos: 0,
      linhasJulgamento: 0, julgamentosDistintos: 0, linhasConsolidacao: 0, candidatosNovos: 0,
      cnpjValido: info.valido, primeiraDataProcessual: null, ultimaDataProcessual: null,
      primeiraDataJulgamento: null, ultimaDataJulgamento: null
    });
  }

  const processosPorCnpj = new Map<string, Set<string>>();
  for (const p of e.processos) {
    const r = porCnpj.get(p.cnpjNormalizado);
    if (!r) continue;
    r.linhasProcessuais += 1;
    const s = processosPorCnpj.get(p.cnpjNormalizado) ?? new Set<string>();
    s.add(p.codProcesso);
    processosPorCnpj.set(p.cnpjNormalizado, s);
    const d = p.dataAutuacao instanceof Date ? p.dataAutuacao : p.dataAutuacao ? new Date(String(p.dataAutuacao)) : null;
    if (d && !Number.isNaN(d.getTime())) {
      if (!r.primeiraDataProcessual || d < r.primeiraDataProcessual) r.primeiraDataProcessual = d;
      if (!r.ultimaDataProcessual || d > r.ultimaDataProcessual) r.ultimaDataProcessual = d;
    }
  }
  const julgPorCnpj = new Map<string, Set<string>>();
  for (const j of e.julgamentos) {
    const r = porCnpj.get(j.cnpjNormalizado);
    if (!r) continue;
    r.linhasJulgamento += 1;
    const s = julgPorCnpj.get(j.cnpjNormalizado) ?? new Set<string>();
    s.add(j.codRegistroJulgamento);
    julgPorCnpj.set(j.cnpjNormalizado, s);
    for (const d of [j.dataDecisao, j.dataFimTransito]) {
      if (!d) continue;
      if (!r.primeiraDataJulgamento || d < r.primeiraDataJulgamento) r.primeiraDataJulgamento = d;
      if (!r.ultimaDataJulgamento || d > r.ultimaDataJulgamento) r.ultimaDataJulgamento = d;
    }
  }
  for (const c of e.consolidacoes) {
    const r = porCnpj.get(c.cnpjNormalizado);
    if (r) r.linhasConsolidacao += 1;
  }
  const novosPorCnpj = new Map<string, Set<string>>();
  for (const c of e.candidatos) {
    if (c.jaLocalizadoDiretamente) continue;
    const s = novosPorCnpj.get(c.cnpjNormalizado) ?? new Set<string>();
    s.add(c.codProcesso);
    novosPorCnpj.set(c.cnpjNormalizado, s);
  }

  for (const [cnpj, r] of porCnpj) {
    r.processosDistintos = processosPorCnpj.get(cnpj)?.size ?? 0;
    r.julgamentosDistintos = julgPorCnpj.get(cnpj)?.size ?? 0;
    r.candidatosNovos = novosPorCnpj.get(cnpj)?.size ?? 0;
  }
  return [...porCnpj.values()].sort((a, b) => a.cnpj.localeCompare(b.cnpj));
}

// ---------------------------------------------------------------------------
// PENDENCIAS
// ---------------------------------------------------------------------------

export type NumerosPendencias = {
  cadastrosSemCnpj: number;
  documentosInvalidos: number;
  cnpjsMultiplosCadastros: number;
  nomesMultiplosCnpjs: number;
  cnpjsSemProcesso: number;
  processosSemJulgamento: number;
  transitosInvertidos: number;
  datasFuturas: number;
  processosAnterioresAoEscopo: number;
  itensSemProcesso: number;
  itensSemJulgamento: number;
  classificacoesNaoAvaliaveis: number;
  classificacoesAmbiguas: number;
  gruposSemItem: number;
  gruposRascunho: number;
  gruposNaoEmpresariais: number;
  candidatosNovos: number;
  camposNaoMapeados: number;
};

export function construirPendencias(n: NumerosPendencias): Pendencia[] {
  const p = (x: Pendencia) => x;
  return [
    p({
      dimensao: "completude", severidade: "ALERTA", universo: "cadastros lidos", unidade: "cadastro",
      quantidadeAfetada: n.cadastrosSemCnpj, codigo: "CADASTROS_SEM_CNPJ",
      descricao: "Cadastros de pessoa juridica sem CNPJ valido preenchido.",
      evidencia: "aba Cadastros_Sem_CNPJ",
      riscoParaCertidao: "Busca depende de nome, com risco de homonimo e de falso negativo.",
      riscoParaTcc: "Limita a generalizacao: a chave principal de identidade falta na maioria dos registros.",
      acaoTecnica: "Manter busca por nome com revisao obrigatoria; medir cobertura a cada execucao.",
      decisaoNegocial: "Definir se havera campanha de saneamento na origem ou enriquecimento por fonte externa.",
      responsavelSugerido: "NTI + area dona do cadastro", prioridade: "ALTA",
      prazoSugerido: "proximo ciclo de planejamento",
      dependencia: "Decisao de LGPD caso se opte por fonte externa.",
      observacao: "Maior lacuna estrutural da base."
    }),
    p({
      dimensao: "validade", severidade: "ERRO", universo: "documentos distintos", unidade: "documento",
      quantidadeAfetada: n.documentosInvalidos, codigo: "CNPJ_DIGITO_VERIFICADOR_INVALIDO",
      descricao: "Documentos de 14 digitos que reprovam no digito verificador.",
      evidencia: "aba CNPJs_invalidos",
      riscoParaCertidao: "Documento invalido nao entra na agregacao: nao ha conclusao processual sobre ele.",
      riscoParaTcc: "Afeta o denominador de qualquer metrica por CNPJ.",
      acaoTecnica: "Já sinalizado e excluido da agregacao, com motivo declarado.",
      decisaoNegocial: "Definir fluxo de correcao no cadastro de origem.",
      responsavelSugerido: "area dona do cadastro", prioridade: "MEDIA",
      prazoSugerido: "curto prazo", dependencia: AUSENCIA.NAO_APLICAVEL,
      observacao: "Volume pequeno e correcao pontual."
    }),
    p({
      dimensao: "unicidade", severidade: "ALERTA", universo: "CNPJs validos", unidade: "CNPJ",
      quantidadeAfetada: n.cnpjsMultiplosCadastros, codigo: "CNPJ_EM_MULTIPLOS_CADASTROS",
      descricao: "CNPJs presentes em mais de um cadastro.",
      evidencia: "aba CNPJs_Multiplos_Cadastros",
      riscoParaCertidao: "Busca por um cadastro pode nao alcancar processos vinculados a outro.",
      riscoParaTcc: "Evidencia central do problema de resolucao de entidades.",
      acaoTecnica: "Agregar por CNPJ, e nao por cadastro (ja implementado).",
      decisaoNegocial: "Definir se havera consolidacao cadastral e sob qual criterio.",
      responsavelSugerido: "Coordenadoria Processual + NTI", prioridade: "ALTA",
      prazoSugerido: "proxima reuniao de homologacao",
      dependencia: "PQ de consolidacao.", observacao: "NAO prova duplicidade."
    }),
    p({
      dimensao: "unicidade", severidade: "ALERTA", universo: "nomes normalizados", unidade: "nome",
      quantidadeAfetada: n.nomesMultiplosCnpjs, codigo: "NOME_EM_MULTIPLOS_CNPJS",
      descricao: "Nomes normalizados associados a mais de um CNPJ.",
      evidencia: "aba Nomes_Multiplos_CNPJs",
      riscoParaCertidao: "Busca por nome pode reunir entidades distintas.",
      riscoParaTcc: "Mede o limite da heuristica de nome.",
      acaoTecnica: "Nunca decidir por nome isoladamente (ja implementado).",
      decisaoNegocial: "Homologar o dicionario de abreviacoes e o criterio de agrupamento.",
      responsavelSugerido: "Coordenadoria Processual", prioridade: "MEDIA",
      prazoSugerido: "medio prazo", dependencia: AUSENCIA.NAO_APLICAVEL,
      observacao: "Filiais e homonimos produzem o mesmo sinal."
    }),
    p({
      dimensao: "cobertura", severidade: "INFORMATIVO", universo: "CNPJs validos", unidade: "CNPJ",
      quantidadeAfetada: n.cnpjsSemProcesso, codigo: "CNPJ_VALIDO_SEM_PROCESSO_LOCALIZADO",
      descricao: "CNPJs validos cuja consulta processual nao retornou vinculo.",
      evidencia: "aba CNPJs_Distintos, coluna status_processual",
      riscoParaCertidao: "Tratar como 'nada consta' sem declarar o escopo produz falso negativo.",
      riscoParaTcc: "Base do argumento sobre abstencao diante de cobertura insuficiente.",
      acaoTecnica: "Escopo declarado em toda saida (ja implementado).",
      decisaoNegocial: "Definir se emite previa negativa ou se abstem.",
      responsavelSugerido: "Coordenadoria Processual", prioridade: "ALTA",
      prazoSugerido: "proxima reuniao", dependencia: "Regra R-ENL (D44).",
      observacao: "INFORMATIVO: e a situacao esperada da maioria das entidades."
    }),
    p({
      dimensao: "cobertura", severidade: "INFORMATIVO", universo: "processos exportados", unidade: "processo",
      quantidadeAfetada: n.processosSemJulgamento, codigo: "PROCESSO_SEM_JULGAMENTO_LOCALIZADO",
      descricao: "Processos sem julgamento alcancado pelo caminho do protocolo.",
      evidencia: "aba Julgamentos_Por_CNPJ",
      riscoParaCertidao: "Ausencia de julgamento NAO significa regularidade.",
      riscoParaTcc: "Mede a cobertura do caminho por protocolo.",
      acaoTecnica: "Vocabulario de ausencia especifico (ja implementado).",
      decisaoNegocial: "Confirmar se existem decisoes fora da trilha do protocolo.",
      responsavelSugerido: "DBA + Coordenadoria Processual", prioridade: "MEDIA",
      prazoSugerido: "medio prazo", dependencia: "Homologacao do join por protocolo.",
      observacao: "Processo em curso nao tem julgamento."
    }),
    p({
      dimensao: "consistencia", severidade: "ERRO", universo: "julgamentos exportados", unidade: "julgamento",
      quantidadeAfetada: n.transitosInvertidos, codigo: "TRANSITO_INVERTIDO",
      descricao: "Registros com data de inicio de transito posterior a de fim.",
      evidencia: "aba Julgamentos_Por_CNPJ, colunas de status do transito",
      riscoParaCertidao: "A data do transito e o campo decisivo da regra temporal.",
      riscoParaTcc: "Evidencia de inconsistencia na fonte institucional.",
      acaoTecnica: "Preservar e marcar DADO CONFLITANTE (ja implementado).",
      decisaoNegocial: "Definir qual data prevalece, ou se o caso vai a abstencao.",
      responsavelSugerido: "Coordenadoria Processual + DBA", prioridade: "ALTA",
      prazoSugerido: "curto prazo", dependencia: AUSENCIA.NAO_APLICAVEL,
      observacao: "Corrigir automaticamente exigiria decidir qual das duas datas esta errada."
    }),
    p({
      dimensao: "validade", severidade: "ALERTA", universo: "julgamentos exportados", unidade: "data",
      quantidadeAfetada: n.datasFuturas, codigo: "DATA_FUTURA_EXTREMA",
      descricao: "Datas de julgamento alem do ano seguinte ao corrente.",
      evidencia: "aba Metadados_Execucao, medidas temporais",
      riscoParaCertidao: "Distorce a avaliacao da janela temporal.",
      riscoParaTcc: "Exemplo de valor implausivel que nao pode ser descartado sem criterio.",
      acaoTecnica: "Preservar e sinalizar (ja implementado).",
      decisaoNegocial: "Definir se e erro ou codificacao especial.",
      responsavelSugerido: "DBA", prioridade: "BAIXA", prazoSugerido: "medio prazo",
      dependencia: AUSENCIA.NAO_APLICAVEL, observacao: "Volume baixo."
    }),
    p({
      dimensao: "atualidade", severidade: "PENDENTE_DECISAO", universo: "processos exportados", unidade: "processo",
      quantidadeAfetada: n.processosAnterioresAoEscopo, codigo: "PROCESSO_ANTERIOR_AO_ESCOPO",
      descricao: "Processos com ano anterior ao inicio temporal declarado.",
      evidencia: "aba Metadados_Execucao, medidas temporais",
      riscoParaCertidao: "Excluir por engano remove processo real do universo pesquisado.",
      riscoParaTcc: "Exige declarar o recorte temporal do estudo.",
      acaoTecnica: "Preservar e marcar OUTLIER (ja implementado).",
      decisaoNegocial: "Definir o escopo temporal oficial do inventario.",
      responsavelSugerido: "Coordenadoria Processual", prioridade: "MEDIA",
      prazoSugerido: "proxima reuniao", dependencia: AUSENCIA.NAO_APLICAVEL,
      observacao: "NAO se assume erro de digitacao."
    }),
    p({
      dimensao: "integridade_referencial", severidade: "ALERTA", universo: "etce.Resultado_Sessao_Item", unidade: "item de sessao",
      quantidadeAfetada: n.itensSemProcesso, codigo: "ITEM_SESSAO_SEM_PROCESSO",
      descricao: "Itens de sessao cujo protocolo nao encontra processo.",
      evidencia: "aba Metadados_Execucao, inventario do join",
      riscoParaCertidao: "Julgamentos desses itens ficam fora do inventario.",
      riscoParaTcc: "Quantifica a fragilidade do join sem FK.",
      acaoTecnica: "Medir a cada execucao (ja implementado).",
      decisaoNegocial: "Investigar a causa com o DBA.",
      responsavelSugerido: "DBA", prioridade: "MEDIA", prazoSugerido: "medio prazo",
      dependencia: AUSENCIA.NAO_APLICAVEL, observacao: "Volume pequeno."
    }),
    p({
      dimensao: "semantica", severidade: "ALERTA", universo: "julgamentos exportados", unidade: "julgamento",
      quantidadeAfetada: n.classificacoesAmbiguas + n.classificacoesNaoAvaliaveis,
      codigo: "COBERTURA_DA_CLASSIFICACAO_TEXTUAL",
      descricao: "Julgamentos sem texto ou com leitura ambigua.",
      evidencia: "aba Graficos_Diagnosticos, grafico 4",
      riscoParaCertidao: "Contagem de alertas sem a cobertura ao lado sugere precisao que nao existe.",
      riscoParaTcc: "Delimita o alcance do dicionario textual.",
      acaoTecnica: "Publicar a cobertura junto de qualquer contagem (ja implementado).",
      decisaoNegocial: "Homologar o vocabulario com a Coordenadoria.",
      responsavelSugerido: "Coordenadoria Processual", prioridade: "MEDIA",
      prazoSugerido: "medio prazo", dependencia: AUSENCIA.NAO_APLICAVEL,
      observacao: "A classificacao e triagem, nunca decisao."
    }),
    p({
      dimensao: "governanca", severidade: "PENDENTE_DECISAO", universo: "grupos de consolidacao", unidade: "grupo",
      quantidadeAfetada: n.gruposRascunho, codigo: "GRUPO_EM_RASCUNHO",
      descricao: "Grupos em status Rascunho, nao processados na origem.",
      evidencia: "aba Grupos_Consolidacao",
      riscoParaCertidao: "Tratar rascunho como identidade produz atribuicao indevida.",
      riscoParaTcc: "Nucleo do argumento sobre identidade declarada x homologada.",
      acaoTecnica: "permite_uso_como_identidade = NAO em todos os grupos (ja implementado).",
      decisaoNegocial: "Definir qual status habilita o uso da consolidacao.",
      responsavelSugerido: "Coordenadoria Processual + area da rotina", prioridade: "ALTA",
      prazoSugerido: "proxima reuniao", dependencia: AUSENCIA.NAO_APLICAVEL,
      observacao: "Nenhum grupo processado na replica."
    }),
    p({
      dimensao: "semantica", severidade: "PENDENTE_DECISAO", universo: "grupos de consolidacao", unidade: "grupo",
      quantidadeAfetada: n.gruposNaoEmpresariais, codigo: "GRUPO_TIPO_NAO_EMPRESARIAL",
      descricao: "Grupos de tipo que nao trata de identidade empresarial.",
      evidencia: "aba Grupos_Consolidacao",
      riscoParaCertidao: "Usar grupo de unidade gestora como empresa troca a pergunta.",
      riscoParaTcc: "Exemplo de integridade estrutural sem validade semantica.",
      acaoTecnica: "Separar confianca estrutural de semantica (ja implementado).",
      decisaoNegocial: "Confirmar a diferenca pratica entre os tipos do dominio.",
      responsavelSugerido: "area dona da rotina de consolidacao", prioridade: "ALTA",
      prazoSugerido: "proxima reuniao", dependencia: AUSENCIA.NAO_APLICAVEL,
      observacao: "Zero grupos do tipo Empresa na replica."
    }),
    p({
      dimensao: "completude", severidade: "PENDENTE_DECISAO", universo: "grupos de consolidacao", unidade: "grupo",
      quantidadeAfetada: n.gruposSemItem, codigo: "GRUPO_SEM_ITEM",
      descricao: "Grupos sem nenhum cadastro relacionado.",
      evidencia: "aba Grupos_Consolidacao",
      riscoParaCertidao: "Nenhum: o grupo vazio nao produz candidato.",
      riscoParaTcc: "Registro de anomalia estrutural preservada.",
      acaoTecnica: "LEFT JOIN nos itens para nao esconder o grupo (ja implementado).",
      decisaoNegocial: "Definir se e rascunho valido, registro incompleto ou erro.",
      responsavelSugerido: "area dona da rotina", prioridade: "BAIXA",
      prazoSugerido: "medio prazo", dependencia: AUSENCIA.NAO_APLICAVEL,
      observacao: "Preservado de proposito."
    }),
    p({
      dimensao: "rastreabilidade", severidade: "PENDENTE_DECISAO", universo: "candidatos exportados", unidade: "par CNPJ-processo",
      quantidadeAfetada: n.candidatosNovos, codigo: "PROCESSO_CANDIDATO_NAO_HOMOLOGADO",
      descricao: "Pares alcancados apenas por consolidacao nao homologada.",
      evidencia: "aba Candidatos_Via_Consolidacao",
      riscoParaCertidao: "Incorporar sem homologar produz FALSA FUSAO; descartar produz FALSA SEPARACAO.",
      riscoParaTcc: "Nucleo do desenho 'exibir sem incorporar'.",
      acaoTecnica: "Exibir fora dos totais, com CONS-12 bloqueando contaminacao (ja implementado).",
      decisaoNegocial: "Homologar o efeito da consolidacao.",
      responsavelSugerido: "Coordenadoria Processual", prioridade: "ALTA",
      prazoSugerido: "proxima reuniao", dependencia: "Decisoes HN-001 a HN-007.",
      observacao: "Impacto quantificado, decisao pendente."
    }),
    p({
      dimensao: "completude", severidade: "INFORMATIVO", universo: "esquema consultado", unidade: "coluna",
      quantidadeAfetada: n.camposNaoMapeados, codigo: "COLUNA_OU_FONTE_NAO_MAPEADA",
      descricao: "Campos esperados que nao existem em comum.pessoa_juridica.",
      evidencia: "aba Evidencias_Criticas",
      riscoParaCertidao: "Nenhum: a limitacao esta declarada em toda saida.",
      riscoParaTcc: "Delimita o escopo do que a replica permite responder.",
      acaoTecnica: "Declarar NAO MAPEADO NO ESQUEMA (ja implementado).",
      decisaoNegocial: "Nenhuma.", responsavelSugerido: AUSENCIA.NAO_APLICAVEL,
      prioridade: "BAIXA", prazoSugerido: AUSENCIA.NAO_APLICAVEL,
      dependencia: AUSENCIA.NAO_APLICAVEL,
      observacao: "INFORMATIVO: ausencia de coluna no esquema nao e defeito de dado."
    })
  ];
}

// ---------------------------------------------------------------------------
// AMOSTRA
// ---------------------------------------------------------------------------

export function montarUniversosAmostra(e: EntradaDiagnostico, resumos: readonly ResumoPorCnpj[]): UniversosAmostra {
  const caso = (
    estrato: string, criterio: string, evidencia: string,
    campos: Partial<CasoAmostra> = {}
  ): CasoAmostra => ({
    estrato, criterio, evidencia,
    cnpj: null, codPessoa: null, processo: null, julgamento: null, grupo: null, ...campos
  });

  const cnpjsValidosSemProcesso = resumos
    .filter((r) => r.cnpjValido && r.processosDistintos === 0)
    .map((r) => caso("CNPJ valido sem processo direto", "sorteio deterministico no estrato",
      "Confirmar se a entidade realmente nao tem processo, ou se a busca nao a alcancou.", { cnpj: r.cnpj }));

  const cnpjsMultiplosCadastros = [...e.cnpjs.entries()]
    .filter(([, i]) => i.valido && i.cadastros.size > 1)
    .map(([cnpj, i]) => caso("CNPJ em multiplos cadastros", "sorteio deterministico no estrato",
      `Confirmar se os ${i.cadastros.size} cadastros sao a mesma entidade.`, { cnpj }));

  const nomesMultiplosCnpjs = [...e.nomesComMultiplosCnpjs.entries()]
    .map(([, cnpjs]) => caso("Nome em multiplos CNPJs", "sorteio deterministico no estrato",
      `Confirmar se os ${cnpjs.size} CNPJs sao filiais, homonimos ou duplicidade.`, { cnpj: [...cnpjs][0] ?? null }));

  const maiorCardinalidadeProcessual = [...resumos]
    .filter((r) => r.cnpjValido)
    .sort((a, b) => b.processosDistintos - a.processosDistintos)
    .slice(0, 10)
    .map((r) => caso("CNPJ com maior cardinalidade processual", "top 10 por processos distintos (deterministico)",
      `Conferir amostra dos ${r.processosDistintos} processos.`, { cnpj: r.cnpj }));

  const comJulgamento = e.processosComJulgamento;
  const processosSemJulgamento = [...new Map(
    e.processos.filter((p) => !comJulgamento.has(p.codProcesso)).map((p) => [p.codProcesso, p])
  ).values()].map((p) => caso("Processo sem julgamento localizado", "sorteio deterministico no estrato",
    "Confirmar se o processo esta em curso ou se o julgamento nao foi alcancado pelo protocolo.",
    { cnpj: p.cnpjNormalizado, codPessoa: p.codPessoa, processo: p.codProcesso }));

  const transitosInvertidos = e.julgamentos.filter((j) => j.transitoInvertido)
    .map((j) => caso("Transito invertido na fonte", "censo do estrato quando pequeno",
      "Definir qual das duas datas prevalece.",
      { cnpj: j.cnpjNormalizado, codPessoa: j.codPessoa, processo: j.codProcesso, julgamento: j.codRegistroJulgamento }));

  const processosAnterioresAoEscopo = [...new Map(
    e.processos.filter((p) => p.anoProcesso !== null && p.anoProcesso < e.anoInicioDeclarado)
      .map((p) => [p.codProcesso, p])
  ).values()].map((p) => caso("Processo anterior ao escopo declarado", "censo do estrato",
    `Confirmar se o ano ${p.anoProcesso} e real ou erro de digitacao.`,
    { cnpj: p.cnpjNormalizado, codPessoa: p.codPessoa, processo: p.codProcesso }));

  const datasFuturasExtremas = e.julgamentos.filter((j) =>
    [j.dataDecisao, j.dataInicioTransito, j.dataFimTransito]
      .filter((d): d is Date => d !== null)
      .some((d) => d.getFullYear() > ANO_LIMITE_FUTURO)
  ).map((j) => caso("Data futura extrema", "censo do estrato",
    "Confirmar se e erro de digitacao ou codificacao especial.",
    { cnpj: j.cnpjNormalizado, processo: j.codProcesso, julgamento: j.codRegistroJulgamento }));

  const gruposConsolidacao = e.grupos.map((g) => caso("Grupo de consolidacao", "censo do estrato",
    `Grupo em status '${g.descricaoStatus ?? "?"}', tipo '${g.descricaoTipo ?? "?"}', com ${g.quantidadeItens} item(ns).`,
    { grupo: g.codGrupo }));

  const candidatosNovos = e.candidatos.filter((c) => !c.jaLocalizadoDiretamente)
    .map((c) => caso("Processo candidato novo", "sorteio deterministico no estrato",
      "Confirmar se o processo do cadastro relacionado pertence a mesma entidade.",
      { cnpj: c.cnpjNormalizado, codPessoa: c.codPessoaOrigem, processo: c.codProcesso, grupo: c.codGrupo }));

  const sobreposicoesDiretas = e.candidatos.filter((c) => c.jaLocalizadoDiretamente)
    .map((c) => caso("Candidato sobreposto ao direto", "sorteio deterministico no estrato",
      "Conferir que o par ja existe no bloco direto: nao pode contar como novidade.",
      { cnpj: c.cnpjNormalizado, codPessoa: c.codPessoaOrigem, processo: c.codProcesso, grupo: c.codGrupo }));

  const classificacoesAmbiguas = e.julgamentos.filter((j) => j.classificacao.categoria === "AMBIGUO")
    .map((j) => caso("Classificacao textual ambigua", "sorteio deterministico no estrato",
      "Ler o acordao e confirmar a leitura da triagem.",
      { cnpj: j.cnpjNormalizado, processo: j.codProcesso, julgamento: j.codRegistroJulgamento }));

  return {
    cnpjsValidosSemProcesso, cnpjsMultiplosCadastros, nomesMultiplosCnpjs,
    maiorCardinalidadeProcessual, processosSemJulgamento, transitosInvertidos,
    processosAnterioresAoEscopo, datasFuturasExtremas, gruposConsolidacao,
    candidatosNovos, sobreposicoesDiretas, classificacoesAmbiguas
  };
}
