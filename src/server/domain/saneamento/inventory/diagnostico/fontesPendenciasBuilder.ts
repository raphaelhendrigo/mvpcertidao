/**
 * ABAS `Fontes_Por_CNPJ` e `Pendencias_Qualidade` (Fases 6 e 7).
 *
 * ## Fontes_Por_CNPJ
 *
 * Uma linha por (CNPJ x fonte x tipo de cobertura), montada por AGREGACAO
 * set-based sobre o que ja foi lido — nunca por uma consulta por CNPJ. Com 3.162
 * CNPJs, consultar um a um seria o problema N+1 que este projeto combate desde a
 * primeira rodada.
 *
 * A aba responde uma pergunta de auditoria: "para ESTA entidade, o que foi
 * consultado, por qual caminho, com que resultado e com qual limitacao".
 *
 * ## Pendencias_Qualidade
 *
 * Uma linha por pendencia CONSOLIDADA — nao por ocorrencia. A diferenca importa:
 * 22.039 cadastros sem CNPJ sao UMA pendencia com 22.039 afetados, e nao 22.039
 * pendencias. Tratar cada ocorrencia como pendencia propria destruiria qualquer
 * priorizacao.
 */

import { AUSENCIA } from "../../cnpjInventoryMissingValues";
import type { DefinicaoColuna } from "../processos/processosSheetBuilder";
import type { Dimensao, Severidade } from "./evidenciasBuilder";

// ---------------------------------------------------------------------------
// FONTES POR CNPJ
// ---------------------------------------------------------------------------

export type FonteDeclarada = {
  chave: string;
  schema: string;
  tabela: string;
  colunaChave: string;
  relacionamento: string;
  metodo: string;
  tipoCobertura: "cadastral" | "processual" | "julgamento" | "consolidacao";
  confiancaEstrutural: string;
  confiancaSemantica: string;
  homologacao: string;
  limitacao: string;
};

/**
 * Fontes efetivamente percorridas.
 *
 * Declaradas aqui, e nao inferidas: se o exportador deixar de consultar uma
 * tabela, a aba precisa passar a dizer isso — e nao continuar afirmando uma
 * cobertura que nao existe mais.
 */
export const FONTES_DO_INVENTARIO: ReadonlyArray<FonteDeclarada> = [
  {
    chave: "cadastral",
    schema: "comum",
    tabela: "comum.pessoa + comum.pessoa_juridica + comum.tipo_classificacao",
    colunaChave: "pessoa.cod = pessoa_juridica.cod_pessoa",
    relacionamento: "FK_CONFIRMADA",
    metodo: "keyset pagination por pessoa.cod, lote configuravel",
    tipoCobertura: "cadastral",
    confiancaEstrutural: "ALTA - chave estrangeira declarada",
    confiancaSemantica: "ALTA - identificacao do documento e do nome",
    homologacao: AUSENCIA.NAO_APLICAVEL,
    limitacao:
      "Endereco, municipio, UF, CEP, e-mail e telefone NAO existem em comum.pessoa_juridica. " +
      "CPF jamais selecionado (apenas IS NULL)."
  },
  {
    chave: "processual",
    schema: "etce",
    tabela: "etce.interessado_processo + etce.processo + etce.tipo_processo",
    colunaChave: "interessado_processo.cod_processo = processo.cod",
    relacionamento: "FK_CONFIRMADA",
    metodo: "consulta set-based sobre lotes de cod_pessoa",
    tipoCobertura: "processual",
    confiancaEstrutural: "ALTA - chave estrangeira declarada",
    confiancaSemantica: "MEDIA - codigos de tipo, qualificacao e situacao sem dominio homologado",
    homologacao: "PENDENTE (codigos de dominio)",
    limitacao:
      "Cobre SOMENTE interessado_processo. Vinculos por outras formas (responsavel em relatorio de " +
      "fiscalizacao, 'Texto no Arquivo', sistema Visoes) NAO estao integrados."
  },
  {
    chave: "julgamento",
    schema: "etce",
    tabela: "etce.Resultado_Sessao_Item + etce.Resultado_Sessao_Item_Julgamento",
    colunaChave: "processo.cod_protocolo = Resultado_Sessao_Item.cod_protocolo",
    relacionamento: "JOIN_POR_PROTOCOLO",
    metodo: "consulta set-based sobre lotes de cod_pessoa, via protocolo",
    tipoCobertura: "julgamento",
    confiancaEstrutural: "ALTA_EMPIRICA_PENDENTE_HOMOLOGACAO - nao existe FK; ambiguidade medida a cada execucao",
    confiancaSemantica: "BAIXA - classificacao derivada de texto livre",
    homologacao: "PENDENTE (join e vocabulario)",
    limitacao:
      "Ausencia de julgamento NAO significa regularidade. Decisoes fora da trilha do protocolo " +
      "(monocraticas, embargos) podem nao ser alcancadas."
  },
  {
    chave: "consolidacao",
    schema: "comum",
    tabela: "comum.tConsolidacaoPessoa + comum.tConsolidacaoPessoaItem",
    colunaChave: "tConsolidacaoPessoaItem.cod_ConsolidacaoPessoa = tConsolidacaoPessoa.cod",
    relacionamento: "FK_CONFIRMADA no grupo; SEM_FK em cod_pessoa_substituido",
    metodo: "arestas em estrela, UM salto, sem fecho transitivo",
    tipoCobertura: "consolidacao",
    confiancaEstrutural: "ALTA - integridade verificada a cada execucao (CONS-03)",
    confiancaSemantica: "NAO AVALIAVEL - grupos em Rascunho e do tipo Unidade Gestora",
    homologacao: "PENDENTE (status, tipo e efeito)",
    limitacao:
      "Grupo NAO e identidade. Replica pode nao conter grupos criados apos o clone. " +
      "Fecho transitivo NAO percorrido."
  }
];

export type ResumoPorCnpj = {
  cnpj: string;
  cadastros: number;
  linhasProcessuais: number;
  processosDistintos: number;
  linhasJulgamento: number;
  julgamentosDistintos: number;
  linhasConsolidacao: number;
  candidatosNovos: number;
  cnpjValido: boolean;
  primeiraDataProcessual: Date | null;
  ultimaDataProcessual: Date | null;
  primeiraDataJulgamento: Date | null;
  ultimaDataJulgamento: Date | null;
};

export function construirLinhasFonte(r: ResumoPorCnpj): Array<Record<string, string | number | Date | null>> {
  const formatarCnpj = (n: string) =>
    n.length === 14 ? `${n.slice(0, 2)}.${n.slice(2, 5)}.${n.slice(5, 8)}/${n.slice(8, 12)}-${n.slice(12)}` : n;

  return FONTES_DO_INVENTARIO.map((f) => {
    // Documento invalido nunca chega a ser consultado alem do cadastral: dizer
    // "0 registros" seria afirmar ausencia sem ter olhado.
    const naoConsultado = !r.cnpjValido && f.chave !== "cadastral";
    const registros = naoConsultado
      ? null
      : f.chave === "cadastral" ? r.cadastros
        : f.chave === "processual" ? r.linhasProcessuais
          : f.chave === "julgamento" ? r.linhasJulgamento
            : r.linhasConsolidacao;

    const primeira = f.chave === "processual" ? r.primeiraDataProcessual
      : f.chave === "julgamento" ? r.primeiraDataJulgamento : null;
    const ultima = f.chave === "processual" ? r.ultimaDataProcessual
      : f.chave === "julgamento" ? r.ultimaDataJulgamento : null;

    const statusConsulta = naoConsultado
      ? "NAO CONSULTADA - documento sem digito verificador valido"
      : registros === 0
        ? "CONSULTADA - nenhum registro localizado (NAO prova inexistencia)"
        : "CONSULTADA - registros localizados";

    return {
      cnpj_normalizado: r.cnpj,
      cnpj_formatado: formatarCnpj(r.cnpj),
      tipo_cobertura: f.tipoCobertura,
      schema: f.schema,
      tabela_ou_view: f.tabela,
      coluna_chave: f.colunaChave,
      relacionamento: f.relacionamento,
      metodo: f.metodo,
      registros_localizados: registros,
      primeira_data: primeira,
      ultima_data: ultima,
      cobertura_cadastral: f.chave === "cadastral" ? `${r.cadastros} cadastro(s)` : AUSENCIA.NAO_APLICAVEL,
      cobertura_processual: naoConsultado ? AUSENCIA.NAO_APLICAVEL : `${r.processosDistintos} processo(s) distinto(s)`,
      cobertura_julgamento: naoConsultado ? AUSENCIA.NAO_APLICAVEL : `${r.julgamentosDistintos} julgamento(s) distinto(s)`,
      cobertura_consolidacao: naoConsultado
        ? AUSENCIA.NAO_APLICAVEL
        : r.linhasConsolidacao > 0
          ? `${r.linhasConsolidacao} relacao(oes); ${r.candidatosNovos} par(es) candidato(s) novo(s) - NAO homologado`
          : AUSENCIA.SEM_CONSOLIDACAO,
      confianca_estrutural: f.confiancaEstrutural,
      confianca_semantica: f.confiancaSemantica,
      homologacao: f.homologacao,
      status_consulta: statusConsulta,
      limitacao: f.limitacao,
      observacao:
        f.chave === "consolidacao"
          ? "Consolidacao e EVIDENCIA. Nao altera cobertura confirmada."
          : "Ausencia de registro NAO prova inexistencia."
    };
  });
}

export const COLUNAS_FONTES: ReadonlyArray<DefinicaoColuna> = [
  { header: "cnpj_normalizado", key: "cnpj_normalizado", width: 20, description: "CNPJ com 14 posicoes. Dado RESTRITO. Compoe a chave da aba." },
  { header: "cnpj_formatado", key: "cnpj_formatado", width: 22, description: "CNPJ com mascara. Dado RESTRITO." },
  { header: "tipo_cobertura", key: "tipo_cobertura", width: 20, description: "cadastral, processual, julgamento ou consolidacao. Compoe a chave da aba." },
  { header: "schema", key: "schema", width: 12, description: "Schema consultado." },
  { header: "tabela_ou_view", key: "tabela_ou_view", width: 70, description: "Objetos fisicos percorridos." },
  { header: "coluna_chave", key: "coluna_chave", width: 56, description: "Predicado de juncao." },
  { header: "relacionamento", key: "relacionamento", width: 44, description: "FK_CONFIRMADA, JOIN_POR_PROTOCOLO ou SEM_FK." },
  { header: "metodo", key: "metodo", width: 52, description: "Como a consulta foi feita. Sempre set-based, nunca por CNPJ." },
  { header: "registros_localizados", key: "registros_localizados", width: 24, vazioExplicadoPor: "status_consulta", description: "Vazio quando a fonte NAO foi consultada; zero quando foi e nada retornou." },
  { header: "primeira_data", key: "primeira_data", width: 22, numFmt: "yyyy-mm-dd hh:mm:ss", vazioExplicadoPor: "status_consulta", description: "Menor data mapeada nesta fonte." },
  { header: "ultima_data", key: "ultima_data", width: 22, numFmt: "yyyy-mm-dd hh:mm:ss", vazioExplicadoPor: "status_consulta", description: "Maior data mapeada nesta fonte." },
  { header: "cobertura_cadastral", key: "cobertura_cadastral", width: 26, description: "Cadastros do CNPJ." },
  { header: "cobertura_processual", key: "cobertura_processual", width: 30, description: "Processos DIRETOS distintos." },
  { header: "cobertura_julgamento", key: "cobertura_julgamento", width: 30, description: "Julgamentos distintos." },
  { header: "cobertura_consolidacao", key: "cobertura_consolidacao", width: 70, description: "Relacoes e candidatos NAO homologados." },
  { header: "confianca_estrutural", key: "confianca_estrutural", width: 70, description: "Integridade do caminho no esquema." },
  { header: "confianca_semantica", key: "confianca_semantica", width: 60, description: "Se o significado foi confirmado." },
  { header: "homologacao", key: "homologacao", width: 30, description: "Estado da homologacao institucional." },
  { header: "status_consulta", key: "status_consulta", width: 56, description: "Distingue 'nao consultada' de 'consultada sem resultado'." },
  { header: "limitacao", key: "limitacao", width: 100, description: "O que esta fonte NAO cobre." },
  { header: "observacao", key: "observacao", width: 60, description: "Ressalva de leitura." }
];

// ---------------------------------------------------------------------------
// PENDENCIAS DE QUALIDADE
// ---------------------------------------------------------------------------

export type Pendencia = {
  dimensao: Dimensao;
  severidade: Severidade;
  universo: string;
  unidade: string;
  quantidadeAfetada: number;
  codigo: string;
  descricao: string;
  evidencia: string;
  riscoParaCertidao: string;
  riscoParaTcc: string;
  acaoTecnica: string;
  decisaoNegocial: string;
  responsavelSugerido: string;
  prioridade: "ALTA" | "MEDIA" | "BAIXA";
  prazoSugerido: string;
  dependencia: string;
  observacao: string;
};

export function construirLinhaPendencia(p: Pendencia, indice: number): Record<string, string | number | null> {
  return {
    pendencia_id: `PQ-${String(indice + 1).padStart(3, "0")}`,
    dimensao: p.dimensao,
    severidade: p.severidade,
    universo: p.universo,
    unidade: p.unidade,
    quantidade_afetada: p.quantidadeAfetada,
    codigo: p.codigo,
    descricao: p.descricao,
    evidencia: p.evidencia,
    risco_para_certidao: p.riscoParaCertidao,
    risco_para_tcc: p.riscoParaTcc,
    acao_tecnica: p.acaoTecnica,
    decisao_negocial_necessaria: p.decisaoNegocial,
    responsavel_sugerido: p.responsavelSugerido,
    prioridade: p.prioridade,
    prazo_sugerido: p.prazoSugerido,
    // Nenhuma pendencia nasce resolvida: o status e para preenchimento humano.
    status: "ABERTA",
    dependencia: p.dependencia,
    observacao: p.observacao
  };
}

export const COLUNAS_PENDENCIAS: ReadonlyArray<DefinicaoColuna> = [
  { header: "pendencia_id", key: "pendencia_id", width: 16, description: "Identificador estavel da pendencia." },
  { header: "dimensao", key: "dimensao", width: 26, description: "Dimensao de qualidade afetada." },
  { header: "severidade", key: "severidade", width: 20, description: "ERRO, ALERTA, PENDENTE_DECISAO ou INFORMATIVO." },
  { header: "universo", key: "universo", width: 44, description: "Conjunto medido." },
  { header: "unidade", key: "unidade", width: 26, description: "Unidade da quantidade afetada." },
  { header: "quantidade_afetada", key: "quantidade_afetada", width: 22, description: "Quantos registros a pendencia atinge. Uma pendencia consolidada, nao uma por ocorrencia." },
  { header: "codigo", key: "codigo", width: 38, description: "Codigo da categoria." },
  { header: "descricao", key: "descricao", width: 90, description: "O que foi observado." },
  { header: "evidencia", key: "evidencia", width: 60, description: "Onde conferir no proprio arquivo." },
  { header: "risco_para_certidao", key: "risco_para_certidao", width: 90, description: "Consequencia se a pendencia for ignorada na emissao." },
  { header: "risco_para_tcc", key: "risco_para_tcc", width: 80, description: "Consequencia metodologica." },
  { header: "acao_tecnica", key: "acao_tecnica", width: 80, description: "O que a engenharia pode fazer sozinha." },
  { header: "decisao_negocial_necessaria", key: "decisao_negocial_necessaria", width: 90, description: "O que depende de decisao institucional." },
  { header: "responsavel_sugerido", key: "responsavel_sugerido", width: 34, description: "Sugestao, nao designacao." },
  { header: "prioridade", key: "prioridade", width: 14, description: "ALTA, MEDIA ou BAIXA." },
  { header: "prazo_sugerido", key: "prazo_sugerido", width: 26, description: "Sugestao de horizonte." },
  { header: "status", key: "status", width: 14, description: "Sempre ABERTA na geracao." },
  { header: "dependencia", key: "dependencia", width: 40, description: "Outra pendencia ou decisao que precede esta." },
  { header: "observacao", key: "observacao", width: 80, description: "Ressalva." }
];
