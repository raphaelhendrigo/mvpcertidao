/**
 * VERIFICAÇÃO DO TRECHO DESCOBERTO como evidência estruturada. Módulo PURO.
 *
 * Enquanto a réplica do eTCM estiver defasada, todo pedido emissível depende de
 * uma consulta humana ao eTCM de PRODUÇÃO no período posterior à data de corte.
 * Antes era um item de checklist; agora é um formulário que o servidor exige:
 *
 *   - data e hora da verificação na produção;
 *   - critérios usados (raiz do CNPJ, razão social, nome fantasia);
 *   - período verificado (de/até), cobrindo da data de corte até a data do pedido;
 *   - resultado: nenhum processo | processo(s) encontrado(s), com a QUANTIDADE
 *     (o número do processo não é pedido nem registrado);
 *   - opcionalmente, um anexo (comprovante) já enviado para este pedido.
 *
 * Resultado "nenhum processo" exige pelo menos a raiz e a razão social (e o nome
 * fantasia quando a Receita registra um): é ele que sustenta a minuta negativa.
 */

export const VERIFICACAO_TRECHO_VERSION = "2026.10.07-verificacao-trecho-1";

export type CriterioVerificacao = "RAIZ_CNPJ" | "RAZAO_SOCIAL" | "NOME_FANTASIA";
export type ResultadoVerificacao = "NENHUM_PROCESSO" | "PROCESSOS_ENCONTRADOS";

export type VerificacaoTrecho = {
  verificadoEm: string;
  criterios: CriterioVerificacao[];
  periodoDe: string;
  periodoAte: string;
  resultado: ResultadoVerificacao;
  quantidade: number | null;
  anexoId?: string | null;
};

/** Registro gravado na conferência (com autoria e versão da regra). */
export type VerificacaoRegistrada = VerificacaoTrecho & { versao: string; conferente: number; conferenteNome: string | null };

const data = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(`${s}T00:00:00Z`));
const diaSp = (instante: Date) => instante.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const somarDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export type ContextoVerificacao = {
  /** Data de corte do recorte usado na avaliação (AAAA-MM-DD). */
  dataCorte: string;
  /** Instante de criação do pedido: a verificação tem de alcançar esse dia. */
  pedidoCriadoEm: string;
  /** A Receita registra nome fantasia? Então ele entra nos critérios exigidos. */
  temNomeFantasia: boolean;
  /** Anexos já enviados para este pedido (ids). */
  anexosDoPedido: string[];
  agora: Date;
};

/** Lista de problemas (vazia = formulário completo e coerente). */
export function validarVerificacaoTrecho(v: VerificacaoTrecho | null | undefined, c: ContextoVerificacao): string[] {
  if (!v) return ["FORMULARIO_AUSENTE"];
  const p: string[] = [];
  const instante = Date.parse(v.verificadoEm);
  if (!Number.isFinite(instante)) p.push("DATA_HORA_INVALIDA");
  else {
    if (instante > c.agora.getTime() + 5 * 60_000) p.push("DATA_HORA_NO_FUTURO");
    if (instante < Date.parse(c.pedidoCriadoEm) - 24 * 3_600_000) p.push("VERIFICACAO_ANTERIOR_AO_PEDIDO");
  }
  const criterios = [...new Set(v.criterios ?? [])];
  if (criterios.length === 0) p.push("SEM_CRITERIO");
  if (!data(v.periodoDe) || !data(v.periodoAte)) p.push("PERIODO_INVALIDO");
  else {
    if (v.periodoDe > v.periodoAte) p.push("PERIODO_INVERTIDO");
    // Cobertura: começa no máximo no dia seguinte ao corte e vai até o dia do pedido.
    if (v.periodoDe > somarDias(c.dataCorte, 1)) p.push("PERIODO_NAO_COBRE_O_CORTE");
    if (v.periodoAte < diaSp(new Date(c.pedidoCriadoEm))) p.push("PERIODO_NAO_ALCANCA_O_PEDIDO");
    if (Number.isFinite(instante) && v.periodoAte > diaSp(new Date(instante))) p.push("PERIODO_ALEM_DA_VERIFICACAO");
  }
  if (v.resultado === "PROCESSOS_ENCONTRADOS") {
    if (!Number.isInteger(v.quantidade) || (v.quantidade ?? 0) < 1) p.push("QUANTIDADE_OBRIGATORIA");
  } else if (v.resultado === "NENHUM_PROCESSO") {
    if (v.quantidade) p.push("QUANTIDADE_COM_NENHUM_PROCESSO");
    if (!criterios.includes("RAIZ_CNPJ")) p.push("CRITERIO_RAIZ_OBRIGATORIO");
    if (!criterios.includes("RAZAO_SOCIAL")) p.push("CRITERIO_RAZAO_SOCIAL_OBRIGATORIO");
    if (c.temNomeFantasia && !criterios.includes("NOME_FANTASIA")) p.push("CRITERIO_NOME_FANTASIA_OBRIGATORIO");
  } else p.push("RESULTADO_INVALIDO");
  if (v.anexoId && !c.anexosDoPedido.includes(v.anexoId)) p.push("ANEXO_DE_OUTRO_PEDIDO");
  return p;
}

const dataBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const ROTULO: Record<CriterioVerificacao, string> = { RAIZ_CNPJ: "raiz do CNPJ", RAZAO_SOCIAL: "razão social", NOME_FANTASIA: "nome fantasia" };

/** Frase da minuta: a verificação foi feita, por quem e quando (sem número de processo). */
export function fraseVerificacao(v: Pick<VerificacaoRegistrada, "verificadoEm" | "criterios" | "periodoDe" | "periodoAte" | "conferenteNome">): string {
  const quando = new Date(v.verificadoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
  const criterios = v.criterios.map((c) => ROTULO[c]).join(", ");
  return (
    `A verificação do período não coberto pela base replicada (${dataBr(v.periodoDe)} a ${dataBr(v.periodoAte)}) foi feita no sistema eTCM de produção ` +
    `em ${quando}${v.conferenteNome ? ` por ${v.conferenteNome}` : ""}, pela ${criterios}, sem localizar processo com a requerente como interessada.`
  );
}
