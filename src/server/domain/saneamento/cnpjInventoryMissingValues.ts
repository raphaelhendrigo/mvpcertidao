/**
 * VOCABULARIO DE AUSENCIA para o inventario de CNPJs (Fase 3).
 *
 * ## Por que isto existe
 *
 * Numa planilha de saneamento, celula vazia e `N/A` sao ARMADILHAS: quem le nao
 * distingue "o cadastro nao informou", "a fonte nao foi consultada", "a coluna
 * nao existe no esquema", "a consulta foi truncada" e "o dado conflita". Cada um
 * desses casos exige uma acao DIFERENTE do analista, e confundi-los produz
 * conclusao errada — inclusive a mais perigosa, que e tratar "nao localizei"
 * como "nao existe".
 *
 * Cada codigo abaixo responde a uma pergunta distinta, e o dicionario da planilha
 * documenta quando usar e quando NAO usar cada um.
 */

/** Codigos de ausencia. O valor e o texto que aparece na celula. */
export const AUSENCIA = {
  /** A fonte foi consultada e nao retornou o registro. NAO prova inexistencia. */
  NAO_LOCALIZADO: "NAO LOCALIZADO NA FONTE CONSULTADA",
  /** A fonte tem o registro, mas o campo esta vazio/nulo no cadastro. */
  NAO_INFORMADO: "NAO INFORMADO NO CADASTRO",
  /** A coluna simplesmente NAO EXISTE no esquema da replica. */
  NAO_MAPEADO: "NAO MAPEADO NO ESQUEMA",
  /** O campo nao faz sentido para este registro (ex.: CNPJ de empresa sem CNPJ). */
  NAO_APLICAVEL: "NAO APLICAVEL",
  /** Ha dados, mas insuficientes para concluir. */
  NAO_AVALIAVEL: "NAO AVALIAVEL COM OS DADOS DISPONIVEIS",
  /** Duas fontes/registros discordam entre si. */
  CONFLITANTE: "DADO CONFLITANTE",
  /** Existe, mas a semantica ainda nao foi homologada institucionalmente. */
  PENDENTE_HOMOLOGACAO: "PENDENTE DE HOMOLOGACAO INSTITUCIONAL",
  /** Deliberadamente NAO consultado (risco de LGPD ou de carga). */
  NAO_CONSULTADO_SEGURANCA: "CONSULTA NAO REALIZADA POR SEGURANCA",
  /** O valor nao cabe na celula; o detalhe esta na aba propria. */
  TRUNCADO: "TRUNCADO - CONSULTE A ABA DETALHADA",
  /** Nenhum vinculo processual retornado pela fonte consultada. */
  SEM_PROCESSO: "SEM PROCESSO LOCALIZADO NA FONTE CONSULTADA",
  /** Nenhum julgamento retornado pela fonte consultada. */
  SEM_JULGAMENTO: "SEM JULGAMENTO LOCALIZADO NA FONTE CONSULTADA",
  /** Nenhum grupo de consolidacao localizado na replica. */
  SEM_CONSOLIDACAO: "SEM CONSOLIDACAO LOCALIZADA NA REPLICA",
  /** A replica pode estar atras da base de origem. */
  REPLICA_DESATUALIZADA: "REPLICA POSSIVELMENTE DESATUALIZADA"
} as const;

export type CodigoAusencia = (typeof AUSENCIA)[keyof typeof AUSENCIA];

/** Todos os textos de ausencia, para validacao e para o dicionario. */
export const TEXTOS_AUSENCIA: readonly string[] = Object.values(AUSENCIA);

/**
 * Documentacao de cada codigo, exportada para a aba `Dicionario_Dados`.
 * O campo `quandoNaoUsar` e o que evita o uso preguicoso de um codigo generico.
 */
export const DICIONARIO_AUSENCIA: ReadonlyArray<{
  codigo: string;
  significado: string;
  quandoUsar: string;
  quandoNaoUsar: string;
  exemplo: string;
}> = [
  {
    codigo: AUSENCIA.NAO_LOCALIZADO,
    significado: "A fonte foi consultada e nao retornou registro para esta chave.",
    quandoUsar: "Consulta executada com sucesso, resultado vazio.",
    quandoNaoUsar: "Quando a fonte nao foi consultada (use CONSULTA NAO REALIZADA) ou quando a coluna nao existe (use NAO MAPEADO). NUNCA para afirmar inexistencia.",
    exemplo: "CNPJ sem correspondencia em comum.pessoa_juridica."
  },
  {
    codigo: AUSENCIA.NAO_INFORMADO,
    significado: "O registro existe, mas o campo esta nulo ou vazio no cadastro.",
    quandoUsar: "Ha linha na fonte e a coluna especifica esta vazia.",
    quandoNaoUsar: "Quando nao ha registro algum (use NAO LOCALIZADO).",
    exemplo: "pessoa_juridica.razao_social nulo."
  },
  {
    codigo: AUSENCIA.NAO_MAPEADO,
    significado: "A coluna/tabela nao existe no esquema da replica.",
    quandoUsar: "Verificado em INFORMATION_SCHEMA que o campo nao existe.",
    quandoNaoUsar: "Quando existe mas esta vazio (use NAO INFORMADO).",
    exemplo: "Endereco corporativo: comum.pessoa_juridica nao possui coluna de endereco."
  },
  {
    codigo: AUSENCIA.NAO_APLICAVEL,
    significado: "O campo nao faz sentido para este registro.",
    quandoUsar: "A pergunta nao se aplica ao tipo de linha.",
    quandoNaoUsar: "Quando se aplica mas falta dado.",
    exemplo: "cnpj_formatado em linha da aba Empresas_Sem_CNPJ."
  },
  {
    codigo: AUSENCIA.NAO_AVALIAVEL,
    significado: "Ha dados, porem insuficientes ou ambiguos para concluir.",
    quandoUsar: "A regra exige informacao que nao esta disponivel com a qualidade necessaria.",
    quandoNaoUsar: "Quando ha conclusao possivel.",
    exemplo: "Validade de documento com caracteres nao reconhecidos."
  },
  {
    codigo: AUSENCIA.CONFLITANTE,
    significado: "Fontes ou registros discordam entre si.",
    quandoUsar: "Duas razoes sociais distintas para o mesmo CNPJ, por exemplo.",
    quandoNaoUsar: "Quando ha apenas variacao de grafia ja normalizada.",
    exemplo: "Mesmo CNPJ com duas razoes sociais divergentes."
  },
  {
    codigo: AUSENCIA.PENDENTE_HOMOLOGACAO,
    significado: "O dado existe, mas sua semantica nao foi homologada institucionalmente.",
    quandoUsar: "Campo descoberto no esquema sem confirmacao de significado.",
    quandoNaoUsar: "Quando a semantica esta confirmada com o DBA/CP.",
    exemplo: "Status de consolidacao cuja regra de negocio nao foi validada."
  },
  {
    codigo: AUSENCIA.NAO_CONSULTADO_SEGURANCA,
    significado: "A consulta foi deliberadamente NAO executada.",
    quandoUsar: "Risco de LGPD (dado pessoal) ou de carga sobre a replica.",
    quandoNaoUsar: "Quando a consulta foi feita e nao retornou nada.",
    exemplo: "Campos que poderiam conter dado pessoal de pessoa fisica."
  },
  {
    codigo: AUSENCIA.TRUNCADO,
    significado: "O conteudo nao cabe na celula; o detalhe esta na aba propria.",
    quandoUsar: "Lista agregada acima do limite da celula do Excel.",
    quandoNaoUsar: "Quando o conteudo cabe integralmente.",
    exemplo: "CNPJ com centenas de processos vinculados."
  },
  {
    codigo: AUSENCIA.SEM_PROCESSO,
    significado: "Nenhum vinculo processual retornado pela fonte consultada.",
    quandoUsar: "Consulta a etce.interessado_processo sem resultado.",
    quandoNaoUsar: "Como afirmacao de que a entidade nao tem processo. A cobertura e parcial.",
    exemplo: "CNPJ cadastrado sem vinculo em interessado_processo."
  },
  {
    codigo: AUSENCIA.SEM_JULGAMENTO,
    significado: "Nenhum julgamento retornado pela fonte consultada.",
    quandoUsar: "Ha processo, porem sem item de julgamento localizado.",
    quandoNaoUsar: "Como prova de que nao houve julgamento.",
    exemplo: "Processo autuado e ainda sem sessao."
  },
  {
    codigo: AUSENCIA.SEM_CONSOLIDACAO,
    significado: "Nenhum grupo de consolidacao de pessoas localizado na replica.",
    quandoUsar: "Consulta as tabelas de consolidacao sem resultado.",
    quandoNaoUsar: "Como prova de que a pessoa nunca foi consolidada.",
    exemplo: "cod_pessoa fora de qualquer grupo."
  },
  {
    codigo: AUSENCIA.REPLICA_DESATUALIZADA,
    significado: "A replica pode estar atras da base de origem.",
    quandoUsar: "Sempre que a conclusao depender de atualidade nao verificavel.",
    quandoNaoUsar: "Quando ha confirmacao de sincronismo.",
    exemplo: "Consolidacao recente ainda nao replicada."
  }
];

/**
 * Normaliza um texto para celula: nunca devolve vazio.
 * @param valor valor bruto
 * @param ausente codigo aplicavel quando o valor esta vazio
 */
export function textoOu(valor: string | null | undefined, ausente: CodigoAusencia): string {
  const limpo = (valor ?? "").trim();
  return limpo === "" ? ausente : limpo;
}

/** Junta uma lista em celula, aplicando o codigo de ausencia quando vazia. */
export function listaOu(
  valores: Iterable<string | null | undefined>,
  ausente: CodigoAusencia,
  limite = 32_000
): { texto: string; truncado: boolean } {
  const unicos = [...new Set([...valores].map((v) => (v ?? "").trim()).filter((v) => v !== ""))].sort();
  if (unicos.length === 0) return { texto: ausente, truncado: false };
  const juntado = unicos.join(" | ");
  if (juntado.length <= limite) return { texto: juntado, truncado: false };
  return { texto: AUSENCIA.TRUNCADO, truncado: true };
}

/**
 * Status para uma CONTAGEM. Existe porque `0` e ambiguo: pode ser "consultei e
 * nao achei", "nao consultei" ou "a consulta foi truncada". A coluna de
 * quantidade fica numerica (permite soma e grafico) e o status explica o zero.
 */
export function statusDeContagem(
  quantidade: number,
  contexto: { consultada: boolean; truncada: boolean; ausenteQuandoZero: CodigoAusencia }
): string {
  if (!contexto.consultada) return AUSENCIA.NAO_CONSULTADO_SEGURANCA;
  if (contexto.truncada) return AUSENCIA.TRUNCADO;
  if (quantidade === 0) return contexto.ausenteQuandoZero;
  return "OK - REGISTROS LOCALIZADOS";
}

/** Data em texto explicito; datas ausentes nunca viram celula vazia. */
export function dataOu(valor: Date | string | null | undefined, ausente: CodigoAusencia): string {
  if (valor === null || valor === undefined || valor === "") return ausente;
  const data = valor instanceof Date ? valor : new Date(String(valor));
  if (Number.isNaN(data.getTime())) return AUSENCIA.NAO_AVALIAVEL;
  return data.toISOString().slice(0, 19).replace("T", " ");
}

/** true se o texto e um dos codigos de ausencia (usado na validacao do XLSX). */
export function ehCodigoDeAusencia(texto: string): boolean {
  return TEXTOS_AUSENCIA.includes(texto.trim());
}
