/**
 * TEXTO E NUMERAÇÃO da minuta/certidão da emissão por CNPJ. PURO.
 *
 * Modelo da CP (respostas 1-4): sem a expressão genérica de inexistência;
 * afirma especificamente a inexistência de processo de controle externo com a
 * requerente como interessada. Razão social da Receita (respostas 9-10 e 21).
 * Validade de 30 dias, código e link de verificação. Cargos que aprovam o
 * modelo conforme a resposta 8, sem nome de titular.
 *
 * Para a classe sem cadastro, a própria certidão declara que a pesquisa foi
 * feita pela raiz do CNPJ e pela razão social e nome fantasia da Receita, e
 * até que data a base do eTCM cobre.
 */
import { CERTIDAO_VALIDADE_DIAS } from "../services/certidaoAuthenticity";
import type { ModeloMinuta } from "./pipeline";
import type { NaturezaFonteReceita } from "./receita";
import { fraseVerificacao, type CriterioVerificacao } from "./verificacaoTrecho";

export const MINUTA_TEXTO_VERSION = "2026.10.07-minuta-pj-2";
export const MARCA_MINUTA = "MINUTA — sujeita a conferência e assinatura da Coordenadoria Processual";
export const TITULO_CERTIDAO = "CERTIDÃO DE NÃO CONSTA COMO INTERESSADO EM PROCESSO DE CONTROLE EXTERNO – PESSOA JURÍDICA";
export const CARGOS_APROVADORES = "Coordenador(a) Processual, Secretário(a)-Geral e Presidência (resposta 8 da Coordenadoria Processual)";

export function numeroMinuta(ano: number, seq: number): string {
  return `MINUTA-${ano}-${String(seq).padStart(6, "0")}`;
}

export function numeroCertidao(ano: number, seq: number): string {
  return `CERT-PJ-${String(seq).padStart(6, "0")}/${ano}`;
}

export function formatarCnpj(cnpj: string): string {
  return `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12, 14)}`;
}

const dataBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const dataBrDeInstante = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

export type DadosMinuta = {
  modelo: ModeloMinuta;
  natureza: "MINUTA" | "CERTIDAO";
  numero: string;
  cnpj: string;
  razaoSocial: string;
  nomeFantasia: string | null;
  emitidaEm: string;
  validaAte: string;
  /** Receita: natureza da fonte, mês de referência e instante da consulta. */
  rfb: { natureza: NaturezaFonteReceita; dataReferencia: string | null; consultadoEm: string };
  /** Data de corte evidenciada da base replicada do eTCM (AAAA-MM-DD). */
  dataCorteEtcm: string;
  /** A conferência humana cobriu o período posterior à data de corte. */
  trechoDescobertoConferido: boolean;
  /** Verificação estruturada do trecho descoberto: quem, quando, período e critérios (sem número de processo). */
  verificacaoTrecho?: { verificadoEm: string; criterios: CriterioVerificacao[]; periodoDe: string; periodoAte: string; conferenteNome: string | null } | null;
  codigoVerificacao: string;
  urlVerificacao: string;
  piloto: boolean;
};

export type MinutaMontada = { titulo: string; cabecalho: string | null; marcaDagua: string | null; paragrafos: string[]; texto: string };

function descricaoFonteRfb(r: DadosMinuta["rfb"]): string {
  if (r.natureza === "OFICIAL_ARQUIVO") return `base de dados abertos do CNPJ da Receita Federal, referência ${r.dataReferencia ?? "-"}`;
  if (r.natureza === "OFICIAL_API") return "serviço oficial de consulta do CNPJ";
  return "espelho de terceiro dos dados públicos da Receita Federal, conferido pelo servidor no comprovante de inscrição";
}

export function montarMinuta(d: DadosMinuta): MinutaMontada {
  const cnpjF = formatarCnpj(d.cnpj);
  const raizF = `${d.cnpj.slice(0, 2)}.${d.cnpj.slice(2, 5)}.${d.cnpj.slice(5, 8)}`;
  const base = d.trechoDescobertoConferido
    ? `na base replicada do sistema eTCM, com registros até ${dataBr(d.dataCorteEtcm)}, complementada pela conferência do período posterior no sistema de origem`
    : `na base replicada do sistema eTCM, com registros até ${dataBr(d.dataCorteEtcm)}`;
  const certifico =
    `CERTIFICO, a pedido de ${d.razaoSocial}, inscrita no CNPJ ${cnpjF}, que, até a data da solicitação, não há processo de controle ` +
    "externo autuado neste Tribunal tendo como interessada a requerente.";
  const pesquisa =
    d.modelo === "NAO_CONSTA_SEM_CADASTRO_RFB"
      ? `A pesquisa foi realizada pela raiz do CNPJ (${raizF}) e pela razão social` +
        (d.nomeFantasia ? ` e pelo nome fantasia (${d.nomeFantasia})` : " (sem nome fantasia registrado)") +
        ` constantes da Receita Federal em ${dataBrDeInstante(d.rfb.consultadoEm)} (${descricaoFonteRfb(d.rfb)}), ${base}. ` +
        "Não foi localizado cadastro da requerente nessa base, e a pesquisa abrangeu todos os estabelecimentos com a mesma raiz de CNPJ."
      : `A pesquisa abrangeu todos os cadastros e estabelecimentos vinculados à mesma raiz de CNPJ (${raizF}), ${base}. ` +
        `A razão social adotada é a constante da Receita Federal em ${dataBrDeInstante(d.rfb.consultadoEm)} (${descricaoFonteRfb(d.rfb)}).`;
  const escopo =
    "Não abrange processos administrativos internos deste Tribunal, inclusive contratações e licitações promovidas pelo próprio Tribunal, " +
    "nem processos de aposentadoria e pensão.";
  const validade = `Validade: ${CERTIDAO_VALIDADE_DIAS} dias a contar da emissão (${dataBrDeInstante(d.emitidaEm)}), até ${dataBrDeInstante(d.validaAte)}.`;
  const verificacao = `Código de verificação: ${d.codigoVerificacao}. Verificação: ${d.urlVerificacao}`;
  const aprovacao = `Modelo aprovado por: ${CARGOS_APROVADORES}.`;
  const trecho = d.verificacaoTrecho ? [fraseVerificacao(d.verificacaoTrecho)] : [];
  const paragrafos = [certifico, pesquisa, ...trecho, escopo, validade, verificacao, aprovacao];
  const minuta = d.natureza === "MINUTA";
  const marcas = [minuta ? MARCA_MINUTA : null, d.piloto ? "SEM VALIDADE — PILOTO" : null].filter(Boolean).join(" · ");
  return {
    titulo: `${TITULO_CERTIDAO} — ${d.numero}`,
    cabecalho: marcas || null,
    marcaDagua: minuta ? (d.piloto ? "MINUTA · SEM VALIDADE — PILOTO" : "MINUTA — SEM VALIDADE DE CERTIDÃO") : null,
    paragrafos,
    texto: [marcas, TITULO_CERTIDAO, d.numero, ...paragrafos].filter(Boolean).join("\n\n")
  };
}
