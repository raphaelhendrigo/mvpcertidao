/**
 * ADAPTADOR DE FONTE `snapshot_real` — lê o SNAPSHOT-BASE REAL congelado.
 *
 * Não é a réplica e não finge ser `production_readonly`. É uma cópia imutável
 * (banco READ_ONLY) dos dados reais que a migração de 23/09 reconciliou, com
 * identificador, instante de corte e hash de inventário próprios.
 *
 * INVARIANTES, e o que cada um evita:
 *
 *   1. SÓ SELECT EXPLÍCITO, nas 7 tabelas aplicáveis. Cada lote roda como o
 *      usuário SEM LOGIN `piloto_leitor_snapshot` (EXECUTE AS USER), que só tem
 *      SELECT nelas. Escrever é recusado pelo banco duas vezes: pela permissão
 *      e porque o banco é READ_ONLY. O contexto é restrito ao banco: o SQL
 *      Server recusa, nesse contexto, qualquer outro banco (etcm, lab, ensaios).
 *   2. PREFLIGHT ANTES DO PRIMEIRO LOTE: processo não privilegiado, banco
 *      certo, contexto certo, READ_ONLY, idade conhecida e — o principal — o
 *      hash do inventário lido AGORA igual ao registrado no banco do piloto.
 *      Snapshot sem identificação, sem idade ou com hash divergente é recusa.
 *   3. SEM CONEXÃO COM A RÉPLICA: este módulo não importa `db/sqlServer.ts`
 *      (pool do etcm) e não usa credencial de réplica. A conexão é própria,
 *      Windows, na instância local do projeto.
 *   4. O QUE SAI DAQUI é pseudônimo (`cnpj_hash`) e contagem. Nomes, prévias e
 *      processos não são lidos pelo job: a ficha do caso lê a cópia do banco
 *      do piloto, pelo runtime.
 *
 * Quem usa: o job controlado (`scripts/piloto-real/detectar-onda.ts`). O
 * servidor HTTP RECUSA iniciar com `PILOTO_SNAPSHOT_BANCO` configurado.
 */

import { createRequire } from "node:module";
import type sql from "mssql";
import { env } from "../../config/env";
import { prefixoImpersonacao } from "../../db/appDb/sqlServerProvider";
import type { Achado, CategoriaAchado } from "../curadoria/deteccao";
import { avaliarAtualidade, type IdentidadeFonte } from "../fonte/contratoFonte";
import type { LeitorRecorte, LoteLido, ResultadoPreflight } from "../fonte/leitorFonte";
import type { ProcedenciaExecucao } from "../curadoria/execucaoDeteccao";
import type { EntidadeUniverso } from "./amostragemOnda";
import {
  itemDoInventario,
  montarInventario,
  sqlLeituraTabela,
  tabelasDoInventario
} from "./inventarioSnapshot";
import type { ValorLido } from "../../db/appDb/migracaoDados/reconciliacao";

export const PADRAO_BANCO_SNAPSHOT = /^mvp_certidoes_snapshot_real_\d{8}$/;

/** Linha do recorte: uma ENTIDADE (cnpj_hash) do run mais recente do snapshot. */
export type LinhaEntidadeSnapshot = EntidadeUniverso & {
  classeCertidao1: string;
  classeCertidao2: string;
  origensMatch: string;
};

export type RegistroEsperado = {
  snapshotId: string;
  inventarioHashAplicavel: string;
  dataCorteDados: string;
  coletadoEm: string;
  origemLogica: string;
};

// ---------------------------------------------------------------------------
// SQL — sempre SELECT explícito, sempre das 7 tabelas aplicáveis
// ---------------------------------------------------------------------------

/** Run de saneamento mais recente concluído. É dele que a onda sorteia. */
const SQL_RUN_MAIS_RECENTE = `
  SELECT TOP 1 id FROM dq.saneamento_runs WHERE status = N'concluido' ORDER BY finished_at DESC, id DESC`;

/**
 * Entidades do run mais recente com os agregados que a triagem e a
 * estratificação usam. `@chaves` (JSON) restringe à onda; `@ultima` pagina por
 * chave (texto, ordem estável); `@lote` limita NO SERVIDOR.
 */
export const SQL_ENTIDADES = `
  SELECT TOP (@lote)
    c.cnpj_hash AS chave, c.run_id AS runId, c.classe_qualidade AS classeQualidade,
    c.classe_certidao_1 AS classeCertidao1, c.classe_certidao_2 AS classeCertidao2,
    CAST(c.requer_revisao_manual AS int) AS requerRevisao, c.total_processos AS totalProcessos,
    (SELECT COUNT(*) FROM curated.saneamento_pj_alias a WHERE a.run_id = c.run_id AND a.cnpj_hash = c.cnpj_hash) AS cadastros,
    (SELECT COUNT(*) FROM curated.saneamento_pj_alias a WHERE a.run_id = c.run_id AND a.cnpj_hash = c.cnpj_hash
       AND a.possivel_pf_migrada = 1) AS suspeitosPf,
    (SELECT STRING_AGG(o.origem_match, N',') FROM (SELECT DISTINCT a.origem_match FROM curated.saneamento_pj_alias a
       WHERE a.run_id = c.run_id AND a.cnpj_hash = c.cnpj_hash) o) AS origensMatch,
    (SELECT COUNT(*) FROM dq.saneamento_evidencias e WHERE e.run_id = c.run_id AND e.cnpj_hash = c.cnpj_hash) AS evidencias,
    (SELECT COUNT(*) FROM dq.saneamento_revisao_manual r WHERE r.cnpj_hash = c.cnpj_hash) AS revisoesLegado
  FROM curated.saneamento_pj_canonica c
  WHERE c.run_id = (${SQL_RUN_MAIS_RECENTE})
    AND c.cnpj_hash > @ultima
    AND (@chaves IS NULL OR c.cnpj_hash IN (SELECT [value] FROM OPENJSON(@chaves)))
  ORDER BY c.cnpj_hash`;

export const SQL_COBERTURA = `
  SELECT
    (SELECT COUNT(*) FROM dq.saneamento_runs) AS runs,
    (${SQL_RUN_MAIS_RECENTE}) AS runMaisRecente,
    (SELECT COUNT(DISTINCT cnpj_hash) FROM curated.saneamento_pj_canonica) AS entidadesDistintas,
    (SELECT COUNT(*) FROM curated.saneamento_pj_canonica WHERE run_id = (${SQL_RUN_MAIS_RECENTE})) AS entidadesUltimoRun,
    (SELECT COUNT(*) FROM dq.saneamento_evidencias) AS evidenciasTotais,
    (SELECT COUNT(*) FROM dq.saneamento_evidencias WHERE run_id = (${SQL_RUN_MAIS_RECENTE})) AS evidenciasUltimoRun,
    (SELECT COUNT(*) FROM curated.saneamento_pj_alias) AS cadastrosTotais,
    (SELECT COUNT(*) FROM dq.saneamento_revisao_manual) AS revisoesLegado,
    (SELECT COUNT(*) FROM dq.saneamento_revisao_manual WHERE revisor IS NOT NULL OR aprovador IS NOT NULL) AS revisoesLegadoComRevisor,
    (SELECT CONVERT(varchar(33), MAX(finished_at), 126) FROM dq.saneamento_runs WHERE status = N'concluido') AS dataCorte`;

// ---------------------------------------------------------------------------
// Conexão
// ---------------------------------------------------------------------------

function mssql(): typeof sql {
  const req = createRequire(__filename);
  return req("mssql/msnodesqlv8") as typeof sql;
}

export type ConfigLeitorSnapshot = {
  banco: string;
  usuarioLeitor: string;
  host: string;
  porta: number;
  driverOdbc: string;
};

export function configLeitorDoAmbiente(): ConfigLeitorSnapshot {
  return {
    banco: env.PILOTO_SNAPSHOT_BANCO.trim(),
    usuarioLeitor: env.PILOTO_SNAPSHOT_USUARIO_LEITOR.trim(),
    host: env.APP_DB_HOST.trim() || "localhost",
    porta: env.APP_DB_PORT,
    driverOdbc: env.APP_DB_ODBC_DRIVER
  };
}

export type IdentidadeLogin = { banco: string; login: string; sysadmin: boolean; instancia: string; versao: string };

/** Consulta como o LEITOR. O prefixo reimpersona se o contexto tiver sido revertido. */
export class ConexaoSnapshot {
  private constructor(
    private readonly pool: sql.ConnectionPool,
    private readonly prefixo: string,
    readonly config: ConfigLeitorSnapshot,
    /**
     * Identidade do LOGIN, lida na abertura — ANTES de qualquer impersonacao.
     * Depois do primeiro `EXECUTE AS`, `IS_SRVROLEMEMBER('sysadmin')` responde
     * pelo usuario impersonado (sempre 0) e esconderia um processo elevado.
     */
    readonly login: IdentidadeLogin
  ) {}

  static async abrir(config: ConfigLeitorSnapshot): Promise<ConexaoSnapshot> {
    if (!PADRAO_BANCO_SNAPSHOT.test(config.banco)) {
      throw new Error("PILOTO_SNAPSHOT_BANCO fora do padrao mvp_certidoes_snapshot_real_AAAAMMDD.");
    }
    const pool = new (mssql().ConnectionPool)({
      server: config.host,
      database: config.banco,
      driver: "msnodesqlv8",
      connectionString:
        `Driver={${config.driverOdbc}};Server=tcp:${config.host},${config.porta};Database=${config.banco};` +
        "Trusted_Connection=Yes;Encrypt=no;TrustServerCertificate=yes;APP=MVP piloto-real leitor-snapshot;",
      connectionTimeout: 15_000,
      requestTimeout: 120_000,
      // UMA conexao: a identidade lida na abertura e a mesma de todas as leituras.
      pool: { max: 1, min: 0 }
    } as sql.config);
    await pool.connect();
    const r = await pool.request().query<{ banco: string; login: string; sa: number; inst: string; ver: string }>(
      `SELECT DB_NAME() AS banco, SUSER_SNAME() AS login, IS_SRVROLEMEMBER('sysadmin') AS sa,
              CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)) AS inst,
              CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(60)) AS ver`
    );
    const l = r.recordset[0];
    const login: IdentidadeLogin = {
      banco: l.banco,
      login: l.login,
      sysadmin: Number(l.sa) === 1,
      instancia: l.inst ?? "",
      versao: l.ver ?? ""
    };
    return new ConexaoSnapshot(pool, prefixoImpersonacao(config.usuarioLeitor), config, login);
  }

  /** Só SELECT: qualquer outra coisa é recusada ANTES de ir ao banco. */
  async selecionar<T>(texto: string, parametros: Record<string, string | number | null> = {}): Promise<T[]> {
    const limpo = texto.trim();
    // Palavras-chave dentro de LITERAIS (ex.: N'INSERT' em HAS_PERMS_BY_NAME) nao
    // sao comandos: sao removidas antes da verificacao.
    const semLiterais = limpo.replace(/N?'(?:[^']|'')*'/g, "''");
    if (!/^SELECT\b/i.test(limpo) || /\b(INSERT|UPDATE|DELETE|MERGE|ALTER|DROP|CREATE|EXEC|EXECUTE|GRANT|REVOKE|DENY|INTO)\b/i.test(semLiterais)) {
      throw new Error("Leitor do snapshot aceita somente SELECT explicito, sem INTO.");
    }
    const r = this.pool.request();
    for (const [k, v] of Object.entries(parametros)) r.input(k, v);
    const res = await r.query<T>(this.prefixo + limpo);
    return res.recordset ?? [];
  }

  async fechar(): Promise<void> {
    await this.pool.close();
  }
}

// ---------------------------------------------------------------------------
// Preflight
// ---------------------------------------------------------------------------

export type ResultadoPreflightSnapshot = ResultadoPreflight & { inventarioHashLido?: string };

/** Recalcula o inventário das 7 tabelas aplicáveis COMO LEITOR. */
export async function inventarioAplicavel(c: ConexaoSnapshot): Promise<{ hash: string; linhas: number }> {
  const itens = [];
  for (const t of tabelasDoInventario("aplicavel")) {
    const linhas = await c.selecionar<Record<string, ValorLido>>(sqlLeituraTabela(t));
    itens.push(itemDoInventario(t, linhas));
  }
  const inv = montarInventario("aplicavel", itens);
  return { hash: inv.inventarioHash, linhas: inv.totalLinhas };
}

export async function preflightSnapshotReal(
  c: ConexaoSnapshot,
  esperado: RegistroEsperado,
  agora: Date = new Date()
): Promise<ResultadoPreflightSnapshot> {
  if (!/^SNAPREAL-\d{8}-[0-9A-F]{8}$/.test(esperado.snapshotId) || !/^[0-9a-f]{64}$/.test(esperado.inventarioHashAplicavel)) {
    return { aprovado: false, codigo: "SNAPSHOT_NAO_IDENTIFICADO", mensagem: "Snapshot sem identificador ou sem hash de inventario registrado." };
  }
  if (!esperado.dataCorteDados || Number.isNaN(Date.parse(esperado.dataCorteDados))) {
    return { aprovado: false, codigo: "SNAPSHOT_SEM_IDADE", mensagem: "Snapshot sem instante de corte dos dados: a idade seria desconhecida." };
  }

  const login = c.login;
  if (login.sysadmin) {
    return {
      aprovado: false,
      codigo: "IDENTIDADE_PRIVILEGIADA",
      mensagem: "O job do snapshot roda REBAIXADO: o processo atual e sysadmin. Use scripts/piloto-real/rebaixado.ps1."
    };
  }
  if (login.banco.toLowerCase() !== c.config.banco.toLowerCase()) {
    return { aprovado: false, codigo: "BANCO_INESPERADO", mensagem: "A conexao nao chegou ao snapshot-base configurado." };
  }

  const [ctx] = await c.selecionar<{ u: string; upd: string; ins: number; ddl: number }>(
    `SELECT USER_NAME() AS u, CAST(DATABASEPROPERTYEX(DB_NAME(), 'Updateability') AS nvarchar(20)) AS upd,
            CAST(ISNULL(HAS_PERMS_BY_NAME(N'dq.saneamento_evidencias', N'OBJECT', N'INSERT'), 0) AS int) AS ins,
            CAST(ISNULL(HAS_PERMS_BY_NAME(NULL, NULL, N'CREATE TABLE'), 0) AS int) AS ddl`
  );
  if (!ctx || ctx.u.toLowerCase() !== c.config.usuarioLeitor.toLowerCase()) {
    return { aprovado: false, codigo: "IDENTIDADE_PRIVILEGIADA", mensagem: "O contexto de leitura nao e o usuario leitor do snapshot." };
  }
  if (Number(ctx.ins) === 1 || Number(ctx.ddl) === 1) {
    return { aprovado: false, codigo: "IDENTIDADE_PRIVILEGIADA", mensagem: "O leitor do snapshot tem permissao de escrita ou DDL." };
  }
  if (String(ctx.upd).toUpperCase() !== "READ_ONLY") {
    return { aprovado: false, codigo: "SNAPSHOT_NAO_IMUTAVEL", mensagem: "O snapshot-base nao esta READ_ONLY: nao e fonte imutavel." };
  }

  const inv = await inventarioAplicavel(c);
  if (inv.hash !== esperado.inventarioHashAplicavel) {
    return {
      aprovado: false,
      codigo: "SNAPSHOT_DIVERGENTE",
      mensagem:
        "O inventario lido agora difere do registrado no banco do piloto: o snapshot mudou ou nao e o mesmo. " +
        "Nenhum caso sera criado."
    };
  }

  const avaliacao = avaliarAtualidade(identidadeDoSnapshot(esperado, c.config.banco), agora, env.FONTE_TOLERANCIA_HORAS);
  return {
    aprovado: true,
    modo: "snapshot_real",
    bancoConectado: login.banco,
    instancia: login.instancia,
    versaoProduto: login.versao,
    atualidade: avaliacao.situacao,
    avisos: [
      `Snapshot ${esperado.snapshotId}: dados ate ${esperado.dataCorteDados.slice(0, 10)}; ${avaliacao.explicacao}`,
      "Fonte CONGELADA: nenhum caso daqui sustenta conclusao sobre a situacao atual no e-TCM."
    ],
    inventarioHashLido: inv.hash
  };
}

export function identidadeDoSnapshot(esperado: RegistroEsperado, banco: string): IdentidadeFonte {
  return {
    modo: "snapshot_real",
    ambiente: "piloto-real-snapshot",
    databaseVerificado: banco,
    esquemaVersao: null,
    mecanismo: "COPIA_RESTAURADA",
    atualizadaEm: esperado.dataCorteDados,
    qualidadeAtualidade: "MEDIDA",
    leituraInicio: null,
    leituraFim: null,
    limitacoesCobertura: limitacoesDoSnapshot()
  };
}

export function limitacoesDoSnapshot(): string[] {
  return [
    "Snapshot CONGELADO: os dados vao ate o fim do run de saneamento mais recente e nao recebem atualizacao.",
    "O saneamento cobriu uma AMOSTRA de 400 entidades (dois runs identicos), nao a base inteira do e-TCM.",
    "As 714 revisoes legadas nao tem revisor nem aprovador identificados: sao contexto, nao dupla revisao.",
    "O snapshot nao traz CNPJ nem nome completos: so hash, mascara e previa truncada."
  ];
}

export function procedenciaDoSnapshot(esperado: RegistroEsperado, banco: string, versaoRegras: string): ProcedenciaExecucao {
  return {
    modoFonte: "snapshot_real",
    snapshotId: esperado.snapshotId,
    ambiente: "piloto-real-snapshot",
    databaseVerificado: banco,
    esquemaVersao: null,
    mecanismo: "COPIA_RESTAURADA",
    atualizadaEm: esperado.dataCorteDados,
    qualidadeAtualidade: "MEDIDA",
    limitacoes: limitacoesDoSnapshot(),
    versaoRegras
  };
}

// ---------------------------------------------------------------------------
// Universo e leitura por onda
// ---------------------------------------------------------------------------

type LinhaBruta = Record<string, unknown>;

function paraLinha(l: LinhaBruta): LinhaEntidadeSnapshot {
  return {
    chave: String(l.chave).trim(),
    runId: String(l.runId),
    classeQualidade: String(l.classeQualidade),
    classeCertidao1: String(l.classeCertidao1),
    classeCertidao2: String(l.classeCertidao2),
    requerRevisao: Number(l.requerRevisao) === 1,
    totalProcessos: Number(l.totalProcessos ?? 0),
    cadastros: Number(l.cadastros ?? 0),
    suspeitosPf: Number(l.suspeitosPf ?? 0),
    origensMatch: String(l.origensMatch ?? ""),
    evidencias: Number(l.evidencias ?? 0),
    revisoesLegado: Number(l.revisoesLegado ?? 0)
  };
}

/** Universo inteiro (entidades do run mais recente), para planejar a onda. */
export async function lerUniverso(c: ConexaoSnapshot): Promise<LinhaEntidadeSnapshot[]> {
  const linhas = await c.selecionar<LinhaBruta>(SQL_ENTIDADES, { lote: 100_000, ultima: "", chaves: null });
  return linhas.map(paraLinha);
}

export async function lerCobertura(c: ConexaoSnapshot): Promise<Record<string, unknown>> {
  const [l] = await c.selecionar<Record<string, unknown>>(SQL_COBERTURA);
  return l ?? {};
}

const CATEGORIA_POR_CLASSE: Record<string, CategoriaAchado> = {
  CNPJ_VALIDO_DUPLICADO: "MESMO_CNPJ_VARIOS_CADASTROS",
  CNPJ_INVALIDO: "CNPJ_INVALIDO"
};

/** Categoria do achado a partir da classe do robô e dos sinais da entidade. */
export function categoriaDaEntidade(l: LinhaEntidadeSnapshot): CategoriaAchado {
  const direta = CATEGORIA_POR_CLASSE[l.classeQualidade];
  if (direta) return direta;
  if (l.classeQualidade === "CADASTRO_SEM_CNPJ") {
    return l.suspeitosPf > 0 ? "POSSIVEL_PJ_EM_CLASSIFICACAO_INADEQUADA" : "CNPJ_AUSENTE";
  }
  if (l.cadastros > 1) return "ALIAS_OU_RAZAO_HISTORICA";
  return "CONSOLIDACAO_SEM_HOMOLOGACAO";
}

/**
 * Achado de uma entidade do snapshot.
 *
 * A chave de origem é `snapreal:<snapshotId>:<cnpj_hash>`: prefixada para
 * nunca coincidir com a de outro recorte, e com o snapshot dentro para que o
 * mesmo pseudônimo num snapshot futuro seja OUTRO caso (outra versão da fonte).
 * A observação do robô só tem contagens e classes — nenhum nome, CNPJ ou processo.
 */
export function achadoDaEntidade(
  l: LinhaEntidadeSnapshot,
  contexto: { runId: string; snapshotId: string | null }
): Achado {
  const categoria = categoriaDaEntidade(l);
  const incerteza =
    l.suspeitosPf > 0 || l.classeQualidade === "CNPJ_INVALIDO" ? 0.7 : l.classeQualidade === "CNPJ_VALIDO_DUPLICADO" ? 0.6 : 0.3;
  const podeAfetar =
    l.requerRevisao || /IRREGULAR|REVISAO/.test(l.classeCertidao1) || /IRREGULAR|REVISAO/.test(l.classeCertidao2);
  return {
    categoria,
    chavesOrigem: [`snapreal:${contexto.snapshotId ?? "?"}:${l.chave}`],
    alcanceCadastros: l.cadastros,
    processosPotencialmenteAfetados: l.totalProcessos,
    evidenciasDisponiveis: l.evidencias,
    diasPendente: 0,
    incerteza,
    podeAfetarCertidao: podeAfetar,
    runId: contexto.runId,
    snapshotId: contexto.snapshotId,
    observacao:
      `Classe do robo: ${l.classeQualidade}. ${l.cadastros} cadastro(s) vinculado(s)` +
      (l.origensMatch ? ` (origem: ${l.origensMatch})` : "") +
      `, ${l.suspeitosPf} suspeito(s) de PF migrada, ${l.totalProcessos} processo(s), ` +
      `${l.evidencias} evidencia(s) no snapshot, ${l.revisoesLegado} revisao(oes) legada(s) nao homologada(s).`
  };
}

/**
 * Leitor do recorte de UMA ONDA: só as chaves sorteadas, paginadas por chave.
 * O total declarado é o tamanho da onda — e a cobertura relativa ao universo
 * fica registrada na própria onda (`universo_json`).
 */
export class LeitorOndaSnapshot implements LeitorRecorte<LinhaEntidadeSnapshot> {
  readonly nome = "snapshot-real-onda";

  constructor(
    private readonly conexao: ConexaoSnapshot,
    private readonly chaves: readonly string[]
  ) {}

  async contarTotal(): Promise<number | null> {
    return this.chaves.length;
  }

  async lerLote(ultimaChave: string | null, tamanho: number): Promise<LoteLido<LinhaEntidadeSnapshot>> {
    const linhas = (
      await this.conexao.selecionar<LinhaBruta>(SQL_ENTIDADES, {
        lote: tamanho,
        ultima: ultimaChave ?? "",
        chaves: JSON.stringify(this.chaves)
      })
    ).map(paraLinha);
    return { linhas, proximaChave: linhas.length > 0 ? linhas[linhas.length - 1].chave : null };
  }

  paraAchado(linha: LinhaEntidadeSnapshot, contexto: { runId: string; snapshotId: string | null }): Achado {
    return achadoDaEntidade(linha, contexto);
  }
}
