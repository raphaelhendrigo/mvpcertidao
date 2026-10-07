import { api } from "./client";

const BASE = "/api/piloto/emissao";
const post = <T,>(url: string, corpo: unknown) => api<T>(url, { method: "POST", body: JSON.stringify(corpo) });
export const novaChave = () => crypto.randomUUID();

export type ItemChecklist = { id: string; texto: string };
export type RegistroReceita = {
  cnpj: string; razaoSocial: string | null; nomeFantasia: string | null; situacao: string; situacaoDescricao: string | null; dataSituacao: string | null;
  motivoSituacao: string | null; dataInicioAtividade: string | null; naturezaJuridica: string | null; matrizFilial: string | null; municipio: string | null; uf: string | null;
};
export type ResumoFonte = { fonte: string; natureza: string; dataReferencia: string | null; versao: string; consultadoEm: string; status: string; motivo?: string };
export type Candidato = {
  codPessoa: number; tipo: string; cnpj: string | null; cnpjValido: boolean; nome: string | null; motivo: string; processosIncluidos: number;
  achados: Array<{ fonte: string; criterio: string }>;
};
export type Avaliacao = {
  cnpj: string; raiz: string; avaliadoEm: string;
  receita: { status: string; fonteUsada: ResumoFonte | null; consultas: ResumoFonte[]; registro: RegistroReceita | null; hashRegistro: string | null; avisos: string[]; exigeConferencia: boolean };
  fonteEtcm: { disponivel: boolean; id: string | null; dataCorte: string | null; coletadoEm: string | null; motivo?: string };
  forte: { cadastros: Array<{ codPessoa: number; origem: string; tipo: string; cnpj: string | null; nome: string | null; razaoSocial: string | null }>;
    processos: { incluidos: number; excluidosAdministrativos: number; excluidosAposentadoriaPensao: number; sigilosos: number; anteriores1986: number } };
  ampliada: { executada: boolean; candidatos: Candidato[]; descartadosPorDecisaoHumana: number[]; nomesConsultados: number };
  cobertura: { pesquisado: string[]; naoPesquisado: string[]; dataCorteEtcm: string | null; dataReferenciaRfb: string | null; cadastrosPorRaiz: number;
    candidatosPorNome: number; descartadosPorDecisaoHumana: number; publicacoesLegadasVigentes: number };
  decisao: { desfecho: string; classe: string; emissivel: boolean; exigeConferencia: boolean; checklist: ItemChecklist[]; modelo: string | null;
    trechoDescoberto: { dataCorte: string; dias: number } | null; motivos: string[]; avisos: string[]; versoes: Record<string, string> };
};
export type Pedido = {
  id: string; cnpj: string; cnpjFormatado: string; raiz: string; origem: string; loteId: string | null; solicitante: number; desfecho: string; classe: string;
  estado: string; exigeConferencia: boolean; avaliacao: Avaliacao; avaliacoes: number; versao: number; criadoEm: string; atualizadoEm: string;
};
export type PedidoResumo = Omit<Pedido, "avaliacao"> & { razaoSocial: string | null; rfbStatus: string; numeroMinuta: string | null };
export type MinutaResumo = { numero: string; natureza: string; emitidaEm: string; validaAte: string; emitidaPor: number; codigoVerificacao?: string } | null;
export type Lote = { id: string; criadoPor: number; total: number; invalidos: number; duplicados: number; processados: number; estado: string; invalidosLista: string[]; criadoEm: string };
export type Situacao = {
  fonteEtcm: { disponivel: boolean; id: string | null; dataCorte: string | null; coletadoEm: string | null };
  rfb: { local: string; espelho: string | null }; politica: string; validadeOficial: boolean; semCadastroAutomatica: boolean; segregacao: string;
  conferentesAtivos: number; voce: number; capacidades: string[];
};

export const situacao = () => api<Situacao>(`${BASE}/situacao`);
export const consultar = (cnpj: string) => post<{ pedido: Pedido }>(`${BASE}/consultar`, { cnpj });
export const pedidos = (estado: string, offset = 0, lote?: string) =>
  api<{ total: number; pedidos: PedidoResumo[] }>(`${BASE}/pedidos?offset=${offset}${estado ? `&estado=${encodeURIComponent(estado)}` : ""}${lote ? `&lote=${lote}` : ""}`);
export const pedido = (id: string) => api<{ pedido: Pedido; minuta: MinutaResumo }>(`${BASE}/pedidos/${encodeURIComponent(id)}`);
export const reavaliar = (id: string, versao: number) => post<{ pedido: Pedido }>(`${BASE}/pedidos/${encodeURIComponent(id)}/reavaliar`, { versao });
export const conferir = (id: string, versao: number, decisao: "CONFERIDO" | "RECUSADO", checklist: string[], justificativa: string) =>
  post<{ pedido: Pedido; minuta: { numero: string; natureza: string } | null }>(`${BASE}/pedidos/${encodeURIComponent(id)}/conferir`, { versao, decisao, checklist, justificativa, chaveIdempotencia: novaChave() });
export const emitir = (id: string, versao: number) => post<{ pedido: Pedido }>(`${BASE}/pedidos/${encodeURIComponent(id)}/emitir`, { versao });
export const urlPdf = (id: string) => `${BASE}/pedidos/${encodeURIComponent(id)}/minuta.pdf`;
export const criarLote = (texto: string) => post<{ lote: Lote; repetido: boolean }>(`${BASE}/lotes`, { texto, chaveIdempotencia: novaChave() });
export const lotes = () => api<{ lotes: Lote[] }>(`${BASE}/lotes`);
export const lote = (id: string) =>
  api<{ lote: Lote; itens: Array<{ seq: number; estado: string; pedidoId: string | null; erro: string | null; cnpjFormatado: string }>; pedidos: PedidoResumo[]; porDesfecho: Record<string, number> }>(
    `${BASE}/lotes/${encodeURIComponent(id)}`
  );
export const conferirLote = (id: string, pedidoIds: string[], checklist: string[], justificativa: string, confirmacao: string) =>
  post<{ resultados: Array<{ pedidoId: string; ok: boolean; codigo?: string; numero?: string }>; emitidos: number }>(`${BASE}/lotes/${encodeURIComponent(id)}/conferir`, {
    pedidoIds, checklist, justificativa, confirmacao, chaveIdempotencia: novaChave()
  });
export const urlLote = (id: string, arquivo: "minutas.zip" | "relatorio.csv" | "relatorio.xlsx") => `${BASE}/lotes/${encodeURIComponent(id)}/${arquivo}`;
export const metricas = () => api<{ metricas: Record<string, unknown>; versaoRegra: string }>(`${BASE}/metricas`);

export type CasoResumo = { id: string; cnpjFormatado: string; raiz: string; estado: string; candidatos: number; versao: number; atualizadoEm: string; origem: string };
export type CasoFicha = {
  caso: { id: string; cnpjFormatado: string; raiz: string; estado: string; versao: number; rfb: { registro: RegistroReceita | null; fonte: ResumoFonte | null; status: string }; origem: string };
  candidatos: Array<Candidato & { cnpjFormatado: string | null; vigente: string | null; podeDesfazer: boolean; podeRefazer: boolean }>;
  historico: Array<{ seq: number; codPessoa: number; acao: string; ator: number; justificativa: string; criadoEm: string }>;
  pedidosEmSaneamento: string[];
};
export const casos = (estado: string, offset = 0) => api<{ total: number; casos: CasoResumo[] }>(`${BASE}/casos?offset=${offset}${estado ? `&estado=${estado}` : ""}`);
export const caso = (id: string) => api<CasoFicha>(`${BASE}/casos/${encodeURIComponent(id)}`);
export const decidirCaso = (id: string, codPessoa: number, acao: string, justificativa: string, versao: number) =>
  post<{ caso: { id: string; estado: string; versao: number }; repetida: boolean; reavaliados: Array<{ pedidoId: string; antes: string; depois: string }> }>(
    `${BASE}/casos/${encodeURIComponent(id)}/decidir`, { codPessoa, acao, justificativa, versao, chaveIdempotencia: novaChave() }
  );

/** Explicação em linguagem simples de cada desfecho (mesma tabela do OPERACAO_EMISSAO.md). */
export const DESFECHOS: Record<string, { rotulo: string; explicacao: string }> = {
  NAO_EMITIR: { rotulo: "Não emitir — consta processo", explicacao: "Há processo de controle externo com a requerente (raiz do CNPJ ou cadastro vinculado) como interessada." },
  EMITIR: { rotulo: "Emitir (cadastro localizado)", explicacao: "Cadastro localizado pela raiz do CNPJ, sem processo aplicável. No piloto, passa por conferência." },
  ELEGIVEL_COM_CONFERENCIA: { rotulo: "Elegível com conferência", explicacao: "CNPJ confirmado na Receita, nenhum cadastro pela raiz e nenhum candidato por nome. Só sai minuta depois da conferência." },
  ABSTER_SANEAMENTO: { rotulo: "Abster — saneamento", explicacao: "Há cadastros candidatos (sem CNPJ, CNPJ inválido, outro CNPJ ou grupo). Um revisor decide antes de qualquer emissão." },
  ABSTER: { rotulo: "Abster", explicacao: "A política vigente ou a base disponível não permitem concluir. Revisão humana." },
  RFB_NAO_ENCONTRADO: { rotulo: "CNPJ não encontrado na Receita", explicacao: "Confira a digitação. Nenhuma certidão é emitida." },
  RFB_INDISPONIVEL: { rotulo: "Receita indisponível", explicacao: "Sem validação na Receita não há emissão (falha fechada). Tente mais tarde." },
  RFB_SITUACAO_NAO_ATIVA: { rotulo: "Situação não ativa na Receita", explicacao: "Baixada, inapta, suspensa ou nula: não emite automaticamente; revisão humana (regra definitiva pendente com a CP)." }
};

export const CHECKLIST_CONHECIDO: ItemChecklist[] = [
  { id: "RFB_CONFERIDA", texto: "Conferi os dados da Receita Federal e a natureza da fonte." },
  { id: "ESPELHO_COMPROVANTE", texto: "Dado de espelho: conferi no comprovante de inscrição da Receita." },
  { id: "TRECHO_DESCOBERTO", texto: "Conferi no eTCM de produção o período posterior à data de corte." },
  { id: "PUBLICACOES_LEGADAS", texto: "Conferi as publicações vigentes da curadoria legada." },
  { id: "RAZAO_DIVERGENTE", texto: "A razão social da Receita e o nome no eTCM são da mesma pessoa jurídica." },
  { id: "CADASTROS_CONFERIDOS", texto: "Os cadastros localizados pela raiz pertencem à requerente e não têm processo." },
  { id: "SEM_CADASTRO_PRODUCAO", texto: "Não há cadastro no eTCM de produção pela raiz nem pela razão social/nome fantasia." },
  { id: "COBERTURA_LIDA", texto: "Li a cobertura declarada e as fontes não pesquisadas." }
];
