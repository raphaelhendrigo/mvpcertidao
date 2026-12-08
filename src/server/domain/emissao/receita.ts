import { createHash } from "node:crypto";

/**
 * RECEITA FEDERAL NA EMISSÃO POR CNPJ — fontes em camadas atrás de uma
 * interface única (ADR-025, §2 do pedido).
 *
 * Nesta fluxo a Receita deixa de ser informativa e passa a ser PRÉ-REQUISITO:
 * sem confirmação de existência e situação, não há emissão. Cada fonte declara
 * o que é, para que a tela e a certidão nunca apresentem dado de espelho de
 * terceiro como "consulta oficial à Receita".
 *
 *   OFICIAL_ARQUIVO  — base pública mensal da RFB importada para banco próprio;
 *   OFICIAL_API      — API de consulta contratada (Serpro ou equivalente): vazia;
 *   TERCEIRO_ESPELHO — espelho HTTP de terceiro (BrasilAPI): checagem cruzada
 *                      para CNPJ aberto depois da referência e contingência.
 *
 * Módulo PURO: só tipos e regras. Os adaptadores fazem o I/O.
 */

export const RFB_EMISSAO_RULE_VERSION = "2026.10.07-rfb-emissao-1";

export type NaturezaFonteReceita = "OFICIAL_ARQUIVO" | "OFICIAL_API" | "TERCEIRO_ESPELHO";
export type SituacaoCadastralRfb = "ATIVA" | "BAIXADA" | "INAPTA" | "SUSPENSA" | "NULA" | "DESCONHECIDA";

export type RegistroReceita = {
  cnpj: string;
  razaoSocial: string | null;
  nomeFantasia: string | null;
  situacao: SituacaoCadastralRfb;
  /** Texto como veio da fonte (ex.: "ATIVA", "BAIXADA"). */
  situacaoDescricao: string | null;
  dataSituacao: string | null;
  motivoSituacao: string | null;
  dataInicioAtividade: string | null;
  naturezaJuridica: string | null;
  matrizFilial: "MATRIZ" | "FILIAL" | null;
  municipio: string | null;
  uf: string | null;
};

/** Outro estabelecimento da mesma raiz (só a base local devolve). */
export type EstabelecimentoMesmaRaiz = { cnpj: string; nomeFantasia: string | null; situacao: SituacaoCadastralRfb; matrizFilial: "MATRIZ" | "FILIAL" | null };

export type StatusFonteReceita = "ENCONTRADO" | "NAO_ENCONTRADO" | "INDISPONIVEL" | "NAO_CONFIGURADO";

export type ConsultaFonteReceita = {
  fonte: string;
  natureza: NaturezaFonteReceita;
  /** Mês de referência da base (AAAA-MM) ou null para consulta em tempo real. */
  dataReferencia: string | null;
  versao: string;
  consultadoEm: string;
  status: StatusFonteReceita;
  registro: RegistroReceita | null;
  /** Só a base local: demais estabelecimentos da mesma raiz (limitado). */
  mesmaRaiz?: EstabelecimentoMesmaRaiz[];
  /** Motivo técnico curto (sem dado cadastral) quando indisponível. */
  motivo?: string;
};

export interface ProvedorReceitaCnpj {
  readonly fonte: string;
  readonly natureza: NaturezaFonteReceita;
  readonly versao: string;
  /** Recebe o CNPJ já normalizado e com DV válido. Envia SOMENTE o CNPJ. */
  consultar(cnpj: string): Promise<ConsultaFonteReceita>;
  /** Mês de referência da base (AAAA-MM), quando a fonte é mensal. Sem exceção: indisponível = null. */
  referencia?(): Promise<string | null>;
}

export type StatusReceitaEmissao =
  /** Base oficial local encontrou, situação ATIVA. */
  | "RFB_OK"
  /** Só o espelho encontrou (CNPJ posterior à referência ou contingência): segue com conferência humana. */
  | "RFB_ESPELHO"
  | "RFB_NAO_ENCONTRADO"
  | "RFB_INDISPONIVEL"
  /** Baixada, inapta, suspensa ou nula: não emite automaticamente; revisão humana. */
  | "RFB_SITUACAO_NAO_ATIVA";

export type ResumoConsultaFonte = Pick<ConsultaFonteReceita, "fonte" | "natureza" | "dataReferencia" | "versao" | "consultadoEm" | "status" | "motivo">;

export type EvidenciaReceita = {
  status: StatusReceitaEmissao;
  /** Fonte cujo registro foi usado (null quando nenhuma encontrou). */
  fonteUsada: ResumoConsultaFonte | null;
  /** Todas as fontes consultadas, na ordem. */
  consultas: ResumoConsultaFonte[];
  registro: RegistroReceita | null;
  /** SHA-256 do registro canônico usado (evidência sem guardar resposta bruta). */
  hashRegistro: string | null;
  /** Nomes da mesma raiz para a busca ampliada (só fantasia; base local). */
  nomesFantasiaMesmaRaiz: string[];
  exigeConferencia: boolean;
  podeSeguir: boolean;
  avisos: string[];
  regra: string;
};

/** Situação oficial a partir de código ("02") ou descrição ("ATIVA"). */
export function situacaoDe(valor: string | number | null | undefined): SituacaoCadastralRfb {
  const v = String(valor ?? "").trim().toUpperCase();
  if (["2", "02", "ATIVA"].includes(v)) return "ATIVA";
  if (["8", "08", "BAIXADA"].includes(v)) return "BAIXADA";
  if (["4", "04", "INAPTA"].includes(v)) return "INAPTA";
  if (["3", "03", "SUSPENSA"].includes(v)) return "SUSPENSA";
  if (["1", "01", "NULA"].includes(v)) return "NULA";
  return "DESCONHECIDA";
}

/** Hash canônico do registro usado (campos fixos, ordem fixa). */
export function hashRegistroReceita(r: RegistroReceita, fonte: ResumoConsultaFonte): string {
  const canonico = JSON.stringify([
    fonte.natureza, fonte.dataReferencia, r.cnpj, r.razaoSocial, r.nomeFantasia, r.situacao, r.dataSituacao,
    r.dataInicioAtividade, r.naturezaJuridica, r.matrizFilial, r.municipio, r.uf
  ]);
  return createHash("sha256").update(canonico).digest("hex");
}

const resumo = (c: ConsultaFonteReceita): ResumoConsultaFonte => ({
  fonte: c.fonte, natureza: c.natureza, dataReferencia: c.dataReferencia, versao: c.versao, consultadoEm: c.consultadoEm, status: c.status,
  ...(c.motivo ? { motivo: c.motivo } : {})
});

const formatarData = (iso: string | null) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "data nao informada");

/**
 * Regra 2026.10.07-rfb-emissao-1 (tabela do §2.2). PURA.
 *
 * `local` é a base oficial importada; `espelho` é o espelho de terceiro (ou
 * null quando desligado/não consultado).
 */
export function avaliarReceita(local: ConsultaFonteReceita, espelho: ConsultaFonteReceita | null): EvidenciaReceita {
  const consultas = [resumo(local), ...(espelho ? [resumo(espelho)] : [])];
  const avisos: string[] = [];
  const base = { consultas, regra: RFB_EMISSAO_RULE_VERSION };
  const localDisponivel = local.status === "ENCONTRADO" || local.status === "NAO_ENCONTRADO";
  const ref = local.dataReferencia ?? "AAAA-MM";

  const comRegistro = (fonte: ConsultaFonteReceita, exigeConferencia: boolean): EvidenciaReceita => {
    const registro = fonte.registro!;
    const usada = resumo(fonte);
    let status: StatusReceitaEmissao = fonte.natureza === "TERCEIRO_ESPELHO" ? "RFB_ESPELHO" : "RFB_OK";
    let conferir = exigeConferencia;
    // Espelho consultado como checagem cruzada: a informação mais nova e mais grave prevalece.
    if (fonte === local && espelho?.status === "ENCONTRADO" && espelho.registro && espelho.registro.situacao !== registro.situacao) {
      avisos.push(
        `Situacao divergente entre a base oficial local (${registro.situacao}, referencia ${ref}) e o espelho de terceiro ` +
          `(${espelho.registro.situacao}); conferir no comprovante de inscricao da Receita Federal.`
      );
      conferir = true;
      if (espelho.registro.situacao !== "ATIVA") {
        status = "RFB_SITUACAO_NAO_ATIVA";
      }
    }
    if (registro.situacao !== "ATIVA") status = "RFB_SITUACAO_NAO_ATIVA";
    if (status === "RFB_SITUACAO_NAO_ATIVA") {
      const sit = registro.situacao !== "ATIVA" ? registro : espelho?.registro ?? registro;
      avisos.push(
        `Situacao cadastral na Receita Federal: ${sit.situacao} desde ${formatarData(sit.dataSituacao)}. ` +
          "Nao emite automaticamente; revisao humana obrigatoria (regra definitiva pendente com a CP)."
      );
    }
    return {
      ...base,
      status,
      fonteUsada: usada,
      registro,
      hashRegistro: hashRegistroReceita(registro, usada),
      nomesFantasiaMesmaRaiz: [...new Set((local.mesmaRaiz ?? []).map((e) => e.nomeFantasia).filter((n): n is string => Boolean(n)))],
      exigeConferencia: conferir || status !== "RFB_OK",
      podeSeguir: status === "RFB_OK" || status === "RFB_ESPELHO",
      avisos
    };
  };

  if (local.status === "ENCONTRADO" && local.registro) return comRegistro(local, false);

  if (espelho?.status === "ENCONTRADO" && espelho.registro) {
    if (local.status === "NAO_ENCONTRADO") {
      avisos.push(`Dado de espelho de terceiro; a base oficial local de ${ref} ainda nao contem este CNPJ. Exige conferencia humana.`);
      const inicio = espelho.registro.dataInicioAtividade;
      if (inicio && local.dataReferencia && inicio.slice(0, 7) < local.dataReferencia) {
        avisos.push(
          `O espelho informa inicio de atividade em ${formatarData(inicio)}, anterior a referencia ${ref}: o CNPJ deveria constar da base oficial. Conferir com atencao.`
        );
      }
    } else {
      avisos.push(`Contingencia: base oficial local indisponivel (${local.motivo ?? local.status}); dado de espelho de terceiro, nao e consulta oficial. Exige conferencia humana.`);
    }
    return comRegistro(espelho, true);
  }

  if (local.status === "NAO_ENCONTRADO") {
    if (!espelho || espelho.status !== "NAO_ENCONTRADO") {
      avisos.push(
        `CNPJ nao consta da base oficial local (referencia ${ref}). ` +
          (espelho ? "O espelho de terceiro estava indisponivel; " : "O espelho de terceiro esta desligado; ") +
          "se o CNPJ foi aberto depois da referencia, tente novamente mais tarde."
      );
    }
    avisos.push("CNPJ nao encontrado na Receita Federal: confira a digitacao. Nenhuma certidao e emitida.");
    return { ...base, status: "RFB_NAO_ENCONTRADO", fonteUsada: null, registro: null, hashRegistro: null, nomesFantasiaMesmaRaiz: [], exigeConferencia: false, podeSeguir: false, avisos };
  }

  // Base local indisponível e espelho sem registro: falha fechada.
  avisos.push(
    "Validacao na Receita Federal indisponivel" +
      (localDisponivel ? "" : ` (base oficial local: ${local.motivo ?? local.status}`) +
      (espelho ? `; espelho: ${espelho.status === "NAO_ENCONTRADO" ? "nao encontrou, mas sozinho nao comprova inexistencia" : espelho.motivo ?? espelho.status})` : ")") +
      ". Nenhuma certidao e emitida sem a validacao (falha fechada)."
  );
  return { ...base, status: "RFB_INDISPONIVEL", fonteUsada: null, registro: null, hashRegistro: null, nomesFantasiaMesmaRaiz: [], exigeConferencia: false, podeSeguir: false, avisos };
}

/**
 * Orquestra as fontes: base local primeiro; espelho quando a local não tem o
 * CNPJ, está indisponível, ou sempre (modo SEMPRE). A API oficial entra no
 * lugar da base local quando vier a ser contratada.
 */
export async function consultarReceitaEmCamadas(
  cnpj: string,
  fontes: { local: ProvedorReceitaCnpj; espelho: ProvedorReceitaCnpj | null; checagemEspelho: "SO_AUSENTES" | "SEMPRE" }
): Promise<EvidenciaReceita> {
  const local = await fontes.local.consultar(cnpj);
  const precisaEspelho = fontes.espelho && (local.status !== "ENCONTRADO" || fontes.checagemEspelho === "SEMPRE");
  const espelho = precisaEspelho ? await fontes.espelho!.consultar(cnpj) : null;
  return avaliarReceita(local, espelho);
}
