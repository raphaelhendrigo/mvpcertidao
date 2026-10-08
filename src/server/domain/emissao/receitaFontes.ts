/**
 * ADAPTADORES da Receita Federal para a emissão (ver receita.ts).
 *
 *   DadosAbertosRfbLocal — base oficial mensal no banco próprio (primário);
 *   ProvedorHttpEspelho  — espelho de terceiro (BrasilAPI), sempre TERCEIRO_ESPELHO;
 *   ApiOficialRfb        — vazio, pronto para contrato (docs/receita/ACESSO_API_OFICIAL.md).
 *
 * Todos enviam/consultam SOMENTE o CNPJ. Em log, só a máscara.
 */
import { env } from "../../config/env";
import { logger } from "../../utils/logger";
import { maskCnpj } from "../cnpj";
import { consultarProvedorPublico, type RespostaProvedor } from "../services/cnpjReceitaService";
import { situacaoDe, type ConsultaFonteReceita, type ProvedorReceitaCnpj, type RegistroReceita } from "./receita";

type Executor = <T>(sql: string, params: Array<string | number | null>) => Promise<T[]>;

type LinhaLocal = {
  cnpj: string;
  matrizFilial: number | null;
  nomeFantasia: string | null;
  situacao: number | null;
  dataSituacao: string | null;
  motivo: string | null;
  dataInicio: string | null;
  municipio: string | null;
  uf: string | null;
  razaoSocial: string | null;
  natureza: string | null;
};

const matrizFilial = (v: number | null | undefined) => (v === 1 ? "MATRIZ" : v === 2 ? "FILIAL" : null);
const MAX_MESMA_RAIZ = 50;

export class DadosAbertosRfbLocal implements ProvedorReceitaCnpj {
  readonly natureza = "OFICIAL_ARQUIVO" as const;
  readonly versao = "dados-abertos-cnpj-local-1";
  private mesReferencia: string | null = null;

  constructor(private readonly executar: Executor | null, readonly fonte: string) {}

  async referencia(): Promise<string | null> {
    if (!this.executar) return null;
    try {
      if (!this.mesReferencia) this.mesReferencia = (await this.executar<{ mes: string }>("SELECT TOP (1) mes_referencia AS mes FROM rfb.metadados", []))[0]?.mes ?? null;
      return this.mesReferencia;
    } catch {
      return null;
    }
  }

  async consultar(cnpj: string): Promise<ConsultaFonteReceita> {
    const consultadoEm = new Date().toISOString();
    const base = { fonte: this.fonte, natureza: this.natureza, versao: this.versao, consultadoEm };
    if (!this.executar) return { ...base, dataReferencia: null, status: "NAO_CONFIGURADO", registro: null, motivo: "base local nao configurada" };
    try {
      if (!this.mesReferencia) {
        const m = await this.executar<{ mes: string }>("SELECT TOP (1) mes_referencia AS mes FROM rfb.metadados", []);
        this.mesReferencia = m[0]?.mes ?? null;
        if (!this.mesReferencia) return { ...base, dataReferencia: null, status: "INDISPONIVEL", registro: null, motivo: "base local sem publicacao" };
      }
      const linhas = await this.executar<LinhaLocal>(
        `SELECT TOP (1) e.cnpj, e.matriz_filial AS matrizFilial, e.nome_fantasia AS nomeFantasia, e.situacao,
           CONVERT(char(10), e.data_situacao, 23) AS dataSituacao, mo.descricao AS motivo,
           CONVERT(char(10), e.data_inicio_atividade, 23) AS dataInicio, mu.descricao AS municipio, e.uf,
           em.razao_social AS razaoSocial, na.descricao AS natureza
         FROM rfb.estabelecimento e
         LEFT JOIN rfb.empresa em ON em.cnpj_basico = LEFT(e.cnpj, 8)
         LEFT JOIN rfb.motivo mo ON mo.codigo = e.motivo
         LEFT JOIN rfb.municipio mu ON mu.codigo = e.municipio
         LEFT JOIN rfb.natureza na ON na.codigo = em.natureza_juridica
         WHERE e.cnpj = CAST(@p0 AS char(14))`,
        [cnpj]
      );
      const l = linhas[0];
      if (!l) return { ...base, dataReferencia: this.mesReferencia, status: "NAO_ENCONTRADO", registro: null };
      const mesmaRaiz = await this.executar<{ cnpj: string; nomeFantasia: string | null; situacao: number | null; matrizFilial: number | null }>(
        // Busca por FAIXA da chave com CAST explícito: o driver manda os parâmetros como nvarchar(MAX) e,
        // comparado a char(14), o LIKE virava varredura de 73 milhões de linhas (10 s de CPU, estouro do tempo).
        `SELECT TOP (${MAX_MESMA_RAIZ}) cnpj, nome_fantasia AS nomeFantasia, situacao, matriz_filial AS matrizFilial
         FROM rfb.estabelecimento
         WHERE cnpj >= CAST(@p0 AS char(14)) AND cnpj <= CAST(@p1 AS char(14)) AND cnpj <> CAST(@p2 AS char(14)) ORDER BY cnpj`,
        [`${cnpj.slice(0, 8)}000000`, `${cnpj.slice(0, 8)}ZZZZZZ`, cnpj]
      );
      const registro: RegistroReceita = {
        cnpj,
        razaoSocial: l.razaoSocial?.trim() || null,
        nomeFantasia: l.nomeFantasia?.trim() || null,
        situacao: situacaoDe(l.situacao),
        situacaoDescricao: situacaoDe(l.situacao),
        dataSituacao: l.dataSituacao,
        motivoSituacao: l.motivo,
        dataInicioAtividade: l.dataInicio,
        naturezaJuridica: l.natureza,
        matrizFilial: matrizFilial(l.matrizFilial),
        municipio: l.municipio,
        uf: l.uf
      };
      return {
        ...base,
        dataReferencia: this.mesReferencia,
        status: "ENCONTRADO",
        registro,
        mesmaRaiz: mesmaRaiz.map((e) => ({ cnpj: e.cnpj, nomeFantasia: e.nomeFantasia?.trim() || null, situacao: situacaoDe(e.situacao), matrizFilial: matrizFilial(e.matrizFilial) }))
      };
    } catch (erro) {
      logger.warn(`Base RFB local indisponivel para CNPJ ${maskCnpj(cnpj)}: ${(erro as { code?: string }).code ?? "erro"}.`);
      return { ...base, dataReferencia: this.mesReferencia, status: "INDISPONIVEL", registro: null, motivo: "erro de acesso a base local" };
    }
  }
}

/** Converte "2005-07-22" ou "22/07/2005" em AAAA-MM-DD. */
function dataIso(v: string | null | undefined): string | null {
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

export function registroDoEspelho(cnpj: string, p: RespostaProvedor): RegistroReceita {
  const situacao = situacaoDe(p.descricao_situacao_cadastral ?? p.situacao_cadastral ?? null);
  return {
    cnpj,
    razaoSocial: p.razao_social?.trim() || null,
    nomeFantasia: p.nome_fantasia?.trim() || null,
    situacao,
    situacaoDescricao: p.descricao_situacao_cadastral?.trim() || null,
    dataSituacao: dataIso(p.data_situacao_cadastral),
    motivoSituacao: p.descricao_motivo_situacao_cadastral?.trim() || null,
    dataInicioAtividade: dataIso(p.data_inicio_atividade),
    naturezaJuridica: p.natureza_juridica?.trim() || null,
    matrizFilial: matrizFilial(p.identificador_matriz_filial ?? null),
    municipio: p.municipio?.trim() || null,
    uf: p.uf?.trim() || null
  };
}

/**
 * Espelho de terceiro com limite de ritmo próprio (respeita o provedor público
 * no modo lote) e o cache de 12h do serviço existente. NUNCA é apresentado
 * como consulta oficial à Receita.
 */
export class ProvedorHttpEspelho implements ProvedorReceitaCnpj {
  readonly natureza = "TERCEIRO_ESPELHO" as const;
  readonly versao = "brasilapi-cnpj-v1";
  private proximaJanela = 0;

  constructor(
    readonly fonte: string = `${env.CNPJ_RECEITA_PROVIDER_URL} (espelho de terceiro dos dados publicos da RFB)`,
    private readonly consulta = consultarProvedorPublico,
    private readonly intervaloMs = 1100
  ) {}

  private async aguardarVez(): Promise<void> {
    const agora = Date.now();
    const espera = Math.max(0, this.proximaJanela - agora);
    this.proximaJanela = Math.max(agora, this.proximaJanela) + this.intervaloMs;
    if (espera > 0) await new Promise((r) => setTimeout(r, espera));
  }

  async consultar(cnpj: string): Promise<ConsultaFonteReceita> {
    await this.aguardarVez();
    const r = await this.consulta(cnpj);
    const base = { fonte: this.fonte, natureza: this.natureza, versao: this.versao, dataReferencia: null, consultadoEm: r.consultadoEm };
    if (r.status === "INDISPONIVEL") return { ...base, status: "INDISPONIVEL", registro: null, motivo: r.motivo };
    if (r.status === "NAO_ENCONTRADO") return { ...base, status: "NAO_ENCONTRADO", registro: null };
    return { ...base, status: "ENCONTRADO", registro: registroDoEspelho(cnpj, r.payload) };
  }
}

/**
 * API OFICIAL de consulta CNPJ (Serpro ou equivalente) — VAZIA de propósito.
 * O projeto decidiu não acrescentar API paga; o que pedir para contratar está
 * em docs/receita/ACESSO_API_OFICIAL.md. Nenhuma chamada real é feita.
 */
export class ApiOficialRfb implements ProvedorReceitaCnpj {
  readonly natureza = "OFICIAL_API" as const;
  readonly versao = "api-oficial-nao-contratada";
  readonly fonte = "API oficial de consulta CNPJ (nao contratada)";
  async consultar(): Promise<ConsultaFonteReceita> {
    return { fonte: this.fonte, natureza: this.natureza, versao: this.versao, dataReferencia: null, consultadoEm: new Date().toISOString(), status: "NAO_CONFIGURADO", registro: null, motivo: "sem contrato" };
  }
}
