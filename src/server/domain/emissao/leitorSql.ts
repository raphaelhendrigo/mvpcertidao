/**
 * Leitor de evidências no BANCO DO PILOTO (recorte do eTCM carregado em
 * `emissao.fonte_*`, consolidação em `curated.consolidacao_*`, decisões de
 * saneamento em `emissao.caso_decisao`). Só leitura.
 */
import type { PersistenceProvider } from "../../db/appDb/persistenceProvider";
import type { CadastroEtcm, DecisaoSaneamentoLinha, LeitorEvidencias, ProcessosPorPessoa } from "./avaliacao";
import { IndiceNomes } from "./nomes";
import type { FonteEtcmEstado, ProcessosForte, TipoCadastroEtcm } from "./pipeline";

type Row = Record<string, unknown>;

/** Entidade da consolidação conta como decisão HUMANA vigente? (fusão do robô não conferida: não). */
export function ehDecisaoHumanaVigente(e: { estadoTecnico: string; estadoRevisao: string; versaoHumana: number }): boolean {
  return e.estadoTecnico === "ATIVO" && ["CONFIRMADO", "CORRIGIDO", "UNIDO"].includes(e.estadoRevisao) && e.versaoHumana > 0;
}

const cadastro = (r: Row): CadastroEtcm => ({
  codPessoa: Number(r.cod_pessoa),
  tipo: String(r.tipo) as TipoCadastroEtcm,
  cnpj: r.cnpj === null || r.cnpj === undefined ? null : String(r.cnpj),
  cnpjValido: Boolean(Number(r.cnpj_valido)),
  razaoSocial: r.razao_social === null || r.razao_social === undefined ? null : String(r.razao_social),
  nome: r.nome === null || r.nome === undefined ? null : String(r.nome)
});

const COLS = "cod_pessoa, tipo, cnpj, cnpj_valido, razao_social, nome";
const lista = (codigos: number[]) => JSON.stringify([...new Set(codigos)].filter((c) => Number.isInteger(c)));

export class LeitorEvidenciasSql implements LeitorEvidencias {
  private indice: { fonteId: string; indice: IndiceNomes } | null = null;

  constructor(private readonly p: PersistenceProvider) {}

  async fonteAtiva(): Promise<FonteEtcmEstado> {
    const r = await this.p.get<Row>(
      "SELECT TOP (1) id, CONVERT(char(10), data_corte, 23) AS data_corte, coletado_em FROM emissao.fonte_etcm WHERE ativa = 1 AND estado = 'PRONTA'"
    );
    if (!r) return { disponivel: false, id: null, dataCorte: null, coletadoEm: null, motivo: "nenhum recorte do eTCM carregado" };
    return { disponivel: true, id: String(r.id), dataCorte: String(r.data_corte), coletadoEm: new Date(String(r.coletado_em)).toISOString() };
  }

  async cadastrosPorRaiz(fonteId: string, raiz: string): Promise<CadastroEtcm[]> {
    return (await this.p.all<Row>(// `raiz IS NOT NULL` explícito: sem ele o índice filtrado não casa com o parâmetro e a consulta varre o recorte inteiro.
      `SELECT TOP (500) ${COLS} FROM emissao.fonte_pessoa WHERE fonte_id = ? AND raiz = ? AND raiz IS NOT NULL ORDER BY cod_pessoa`, [fonteId, raiz])).map(cadastro);
  }

  async cadastrosPorCodigos(fonteId: string, codigos: number[]): Promise<CadastroEtcm[]> {
    if (!codigos.length) return [];
    return (await this.p.all<Row>(
      `SELECT ${COLS} FROM emissao.fonte_pessoa WHERE fonte_id = ? AND cod_pessoa IN (SELECT CAST([value] AS int) FROM OPENJSON(?)) ORDER BY cod_pessoa`,
      [fonteId, lista(codigos)]
    )).map(cadastro);
  }

  async processosDe(fonteId: string, codigos: number[]): Promise<{ total: ProcessosForte; porPessoa: ProcessosPorPessoa[] }> {
    const vazio = { incluidos: 0, excluidosAdministrativos: 0, excluidosAposentadoriaPensao: 0, sigilosos: 0, anteriores1986: 0 };
    if (!codigos.length) return { total: vazio, porPessoa: [] };
    const filtro = "fonte_id = ? AND cod_pessoa IN (SELECT CAST([value] AS int) FROM OPENJSON(?))";
    const t = await this.p.get<Row>(
      `SELECT COUNT(DISTINCT CASE WHEN incluido = 1 THEN cod_processo END) AS incluidos,
              COUNT(DISTINCT CASE WHEN motivo_exclusao = 'COMPETENCIA_ADMINISTRATIVA' THEN cod_processo END) AS adm,
              COUNT(DISTINCT CASE WHEN motivo_exclusao = 'APOSENTADORIA_PENSAO' THEN cod_processo END) AS apos,
              COUNT(DISTINCT CASE WHEN incluido = 1 AND sigiloso = 1 THEN cod_processo END) AS sigilosos,
              COUNT(DISTINCT CASE WHEN incluido = 1 AND anterior_1986 = 1 THEN cod_processo END) AS antigos
         FROM emissao.fonte_vinculo WHERE ${filtro}`,
      [fonteId, lista(codigos)]
    );
    const porPessoa = await this.p.all<Row>(
      `SELECT cod_pessoa, COUNT(DISTINCT cod_processo) AS incluidos,
              CONVERT(char(10), MIN(data_autuacao), 23) AS primeira, CONVERT(char(10), MAX(data_autuacao), 23) AS ultima
         FROM emissao.fonte_vinculo WHERE ${filtro} AND incluido = 1 GROUP BY cod_pessoa`,
      [fonteId, lista(codigos)]
    );
    return {
      total: {
        incluidos: Number(t?.incluidos ?? 0),
        excluidosAdministrativos: Number(t?.adm ?? 0),
        excluidosAposentadoriaPensao: Number(t?.apos ?? 0),
        sigilosos: Number(t?.sigilosos ?? 0),
        anteriores1986: Number(t?.antigos ?? 0)
      },
      porPessoa: porPessoa.map((r) => ({
        codPessoa: Number(r.cod_pessoa),
        incluidos: Number(r.incluidos),
        primeira: r.primeira ? String(r.primeira) : null,
        ultima: r.ultima ? String(r.ultima) : null
      }))
    };
  }

  async indiceNomes(fonteId: string): Promise<IndiceNomes> {
    if (this.indice?.fonteId === fonteId) return this.indice.indice;
    const linhas = await this.p.all<Row>("SELECT cod_pessoa, razao_social, nome FROM emissao.fonte_pessoa WHERE fonte_id = ?", [fonteId]);
    const entradas: Array<{ codPessoa: number; nome: string | null; campo: "RAZAO_SOCIAL" | "NOME" }> = [];
    for (const l of linhas) {
      const cod = Number(l.cod_pessoa);
      if (l.nome) entradas.push({ codPessoa: cod, nome: String(l.nome), campo: "NOME" });
      if (l.razao_social && l.razao_social !== l.nome) entradas.push({ codPessoa: cod, nome: String(l.razao_social), campo: "RAZAO_SOCIAL" });
    }
    const indice = new IndiceNomes(entradas);
    this.indice = { fonteId, indice };
    return indice;
  }

  async gruposEtcmDe(fonteId: string, codigos: number[]): Promise<Array<{ grupo: number; codPessoa: number; processado: boolean }>> {
    if (!codigos.length) return [];
    return (await this.p.all<Row>(
      `SELECT g.grupo, g.cod_pessoa, g.processado FROM emissao.fonte_grupo_etcm g
        WHERE g.fonte_id = ? AND g.grupo IN (SELECT grupo FROM emissao.fonte_grupo_etcm WHERE fonte_id = ? AND cod_pessoa IN (SELECT CAST([value] AS int) FROM OPENJSON(?)))`,
      [fonteId, fonteId, lista(codigos)]
    )).map((r) => ({ grupo: Number(r.grupo), codPessoa: Number(r.cod_pessoa), processado: Boolean(Number(r.processado)) }));
  }

  private async entidadesQueContem(codigos: number[]): Promise<Array<{ membros: number[]; nome: string; estadoTecnico: string; estadoRevisao: string; versaoHumana: number }>> {
    if (!codigos.length) return [];
    const linhas = await this.p.all<Row>(
      `SELECT e.estado_tecnico, e.estado_revisao, e.versao_humana, e.payload_atual_json FROM curated.consolidacao_entidade e
        WHERE e.estado_tecnico = 'ATIVO' AND e.versao_humana > 0 AND e.estado_revisao IN ('CONFIRMADO', 'CORRIGIDO', 'UNIDO')
          AND EXISTS (SELECT 1 FROM OPENJSON(e.payload_atual_json, '$.membros') WITH (codPessoa int '$.codPessoa') m
          WHERE m.codPessoa IN (SELECT CAST([value] AS int) FROM OPENJSON(?)))`,
      [lista(codigos)]
    );
    return linhas.map((l) => {
      const payload = JSON.parse(String(l.payload_atual_json)) as { membros?: Array<{ codPessoa: number }>; nomeDerivado?: string };
      return {
        membros: (payload.membros ?? []).map((m) => Number(m.codPessoa)),
        nome: payload.nomeDerivado ?? "",
        estadoTecnico: String(l.estado_tecnico),
        estadoRevisao: String(l.estado_revisao),
        versaoHumana: Number(l.versao_humana)
      };
    });
  }

  async consolidacaoHumanaDe(codigos: number[]): Promise<number[][]> {
    return (await this.entidadesQueContem(codigos)).filter(ehDecisaoHumanaVigente).filter((e) => e.membros.length > 1).map((e) => e.membros);
  }

  async nomesCorrigidosConsolidacao(): Promise<Array<{ nome: string; membros: number[] }>> {
    const linhas = await this.p.all<Row>(
      `SELECT TOP (2000) payload_atual_json FROM curated.consolidacao_entidade WHERE estado_tecnico = 'ATIVO' AND estado_revisao = 'CORRIGIDO' AND versao_humana > 0`
    );
    return linhas
      .map((l) => JSON.parse(String(l.payload_atual_json)) as { membros?: Array<{ codPessoa: number }>; nomeDerivado?: string })
      .filter((p) => p.nomeDerivado)
      .map((p) => ({ nome: p.nomeDerivado!, membros: (p.membros ?? []).map((m) => Number(m.codPessoa)) }));
  }

  async publicacoesLegadasVigentes(): Promise<number> {
    const r = await this.p.get<Row>("SELECT COUNT(*) AS n FROM curated.publicacao WHERE revertida_em IS NULL");
    return Number(r?.n ?? 0);
  }

  async decisoesSaneamento(raiz: string): Promise<DecisaoSaneamentoLinha[]> {
    return (await this.p.all<Row>("SELECT seq, cod_pessoa, acao FROM emissao.caso_decisao WHERE raiz = ? ORDER BY seq", [raiz])).map((r) => ({
      seq: Number(r.seq),
      codPessoa: Number(r.cod_pessoa),
      acao: String(r.acao) as DecisaoSaneamentoLinha["acao"]
    }));
  }
}
