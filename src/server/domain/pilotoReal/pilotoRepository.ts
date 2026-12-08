/**
 * PERSISTÊNCIA DO PILOTO REAL — banco de trabalho isolado.
 *
 * Tudo aqui lê ou grava o banco do PILOTO (`mvp_certidoes_piloto_real_*`) pelo
 * provider do runtime, que em modo piloto roda cada lote como o usuário sem
 * login restrito. As tabelas `dq.saneamento_*` e `curated.saneamento_*` deste
 * banco são a CÓPIA reconciliada do snapshot-base: o runtime tem DENY de
 * escrita nelas e só as lê para montar a ficha do caso.
 *
 * NENHUM valor lido aqui é registrado em log. As funções devolvem dados brutos
 * para o serviço mascarar; quem decide o que sai para a tela é
 * `pilotoService`/`mascaramento`.
 */

import type { PersistenceProvider, SqlParam } from "../../db/appDb/persistenceProvider";
import type { CadastroBruto } from "./mascaramento";

function texto(v: unknown): string | null {
  return v === null || v === undefined ? null : String(v);
}

function iso(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  const s = String(v).trim();
  return /Z$|[+-]\d{2}:?\d{2}$/.test(s) ? new Date(s).toISOString() : new Date(`${s.replace(" ", "T")}Z`).toISOString();
}

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

export type CoberturaSnapshot = {
  runs: number;
  runMaisRecente: string | null;
  entidadesDistintas: number;
  entidadesUltimoRun: number;
  evidenciasTotais: number;
  evidenciasUltimoRun: number;
  cadastrosTotais: number;
  revisoesLegado: number;
  revisoesLegadoComRevisor: number;
  limitacoes: string[];
};

export type SnapshotRegistro = {
  snapshotId: string;
  bancoSnapshot: string;
  instancia: string;
  origemLogica: string;
  origemSha256: string | null;
  dataCorteDados: string;
  coletadoEm: string;
  inventarioHashCompleto: string;
  inventarioHashAplicavel: string;
  cobertura: CoberturaSnapshot;
  estado: "ATIVO" | "REVOGADO";
  registradoEm: string;
};

export async function obterSnapshotAtivo(p: PersistenceProvider): Promise<SnapshotRegistro | null> {
  const r = await p.get<Record<string, unknown>>(
    `SELECT snapshot_id, banco_snapshot, instancia, origem_logica, origem_sha256, data_corte_dados,
            coletado_em, inventario_hash_completo, inventario_hash_aplicavel, cobertura_json, estado, registrado_em
     FROM piloto.snapshot_registro WHERE estado = N'ATIVO';`
  );
  if (!r) return null;
  return {
    snapshotId: String(r.snapshot_id),
    bancoSnapshot: String(r.banco_snapshot),
    instancia: String(r.instancia),
    origemLogica: String(r.origem_logica),
    origemSha256: texto(r.origem_sha256),
    dataCorteDados: iso(r.data_corte_dados) ?? "",
    coletadoEm: iso(r.coletado_em) ?? "",
    inventarioHashCompleto: String(r.inventario_hash_completo),
    inventarioHashAplicavel: String(r.inventario_hash_aplicavel),
    cobertura: JSON.parse(String(r.cobertura_json)) as CoberturaSnapshot,
    estado: String(r.estado) as "ATIVO" | "REVOGADO",
    registradoEm: iso(r.registrado_em) ?? ""
  };
}

// ---------------------------------------------------------------------------
// Ondas
// ---------------------------------------------------------------------------

export type OndaResumo = {
  id: string;
  numero: number;
  tamanho: number;
  estado: string;
  criterio: string;
  criadaPor: string;
  criadaEm: string;
  carregadaEm: string | null;
  universo: Record<string, unknown>;
};

export async function listarOndas(p: PersistenceProvider, snapshotId: string): Promise<OndaResumo[]> {
  const linhas = await p.all<Record<string, unknown>>(
    `SELECT id, numero, tamanho, estado, criterio, criada_por, criada_em, carregada_em, universo_json
     FROM piloto.onda WHERE snapshot_id = ? ORDER BY numero;`,
    [snapshotId]
  );
  return linhas.map((l) => ({
    id: String(l.id),
    numero: Number(l.numero),
    tamanho: Number(l.tamanho),
    estado: String(l.estado),
    criterio: String(l.criterio),
    criadaPor: String(l.criada_por),
    criadaEm: iso(l.criada_em) ?? "",
    carregadaEm: iso(l.carregada_em),
    universo: JSON.parse(String(l.universo_json)) as Record<string, unknown>
  }));
}

export type NovaOnda = {
  snapshotId: string;
  numero: number;
  criterio: string;
  semente: string;
  universo: Record<string, unknown>;
  justificativa: string;
  criadaPor: string;
  itens: Array<{ chaveEntidade: string; runId: string; estrato: string; ordem: number; motivoSelecao: string }>;
};

/** Grava a onda e seus itens numa transação. Recusa por UNIQUE uma onda repetida. */
export async function criarOnda(p: PersistenceProvider, onda: NovaOnda): Promise<string> {
  return p.transaction(async (tx) => {
    const linhas = await tx.all<{ id: string }>(
      `INSERT INTO piloto.onda (snapshot_id, numero, criterio, semente, tamanho, universo_json, justificativa, criada_por)
       OUTPUT inserted.id AS id
       VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        onda.snapshotId,
        onda.numero,
        onda.criterio,
        onda.semente,
        onda.itens.length,
        JSON.stringify(onda.universo),
        onda.justificativa,
        onda.criadaPor
      ]
    );
    const id = String(linhas[0].id);
    for (const item of onda.itens) {
      await tx.run(
        `INSERT INTO piloto.onda_item (onda_id, chave_entidade, run_id, estrato, ordem, motivo_selecao)
         VALUES (?, ?, ?, ?, ?, ?);`,
        [id, item.chaveEntidade, item.runId, item.estrato, item.ordem, item.motivoSelecao]
      );
    }
    return id;
  });
}

export async function obterOnda(
  p: PersistenceProvider,
  snapshotId: string,
  numero: number
): Promise<{ id: string; estado: string; tamanho: number } | null> {
  const r = await p.get<Record<string, unknown>>(
    `SELECT id, estado, tamanho FROM piloto.onda WHERE snapshot_id = ? AND numero = ?;`,
    [snapshotId, numero]
  );
  return r ? { id: String(r.id), estado: String(r.estado), tamanho: Number(r.tamanho) } : null;
}

export async function listarItensDaOnda(
  p: PersistenceProvider,
  ondaId: string
): Promise<Array<{ chaveEntidade: string; runId: string; estrato: string; ordem: number; casoId: string | null }>> {
  const linhas = await p.all<Record<string, unknown>>(
    `SELECT chave_entidade, run_id, estrato, ordem, caso_id FROM piloto.onda_item WHERE onda_id = ? ORDER BY chave_entidade;`,
    [ondaId]
  );
  return linhas.map((l) => ({
    chaveEntidade: String(l.chave_entidade),
    runId: String(l.run_id),
    estrato: String(l.estrato),
    ordem: Number(l.ordem),
    casoId: texto(l.caso_id)
  }));
}

/** Chaves já sorteadas em QUALQUER onda do snapshot: uma entidade não entra duas vezes. */
export async function chavesJaSelecionadas(p: PersistenceProvider, snapshotId: string): Promise<Set<string>> {
  const linhas = await p.all<{ chave_entidade: string }>(
    `SELECT i.chave_entidade FROM piloto.onda_item i
     JOIN piloto.onda o ON o.id = i.onda_id
     WHERE o.snapshot_id = ? AND o.estado <> N'CANCELADA';`,
    [snapshotId]
  );
  return new Set(linhas.map((l) => String(l.chave_entidade)));
}

/** Liga o item ao caso pelo FINGERPRINT (idempotente: reexecutar não muda nada). */
export async function vincularCasosDaOnda(
  p: PersistenceProvider,
  ondaId: string,
  fingerprints: ReadonlyArray<{ chaveEntidade: string; fingerprint: string }>
): Promise<number> {
  let vinculados = 0;
  for (const f of fingerprints) {
    await p.runIdempotent(
      `UPDATE i SET caso_id = c.id
       FROM piloto.onda_item i
       JOIN dq.curadoria_casos c ON c.fingerprint = ?
       WHERE i.onda_id = ? AND i.chave_entidade = ? AND (i.caso_id IS NULL OR i.caso_id = c.id);`,
      [f.fingerprint, ondaId, f.chaveEntidade],
      { kind: "naturally-idempotent", motivo: "UPDATE para o mesmo valor derivado do fingerprint" }
    );
    vinculados += 1;
  }
  return vinculados;
}

/**
 * PROPOSTA DO ROBÔ para um caso do piloto: a consolidação que o saneamento já
 * fez — "estes N cadastros são a entidade canônica X". É o que
 * `CONFIRMAR_CORRECAO_PROPOSTA` confirma, e o que a publicação grava na camada
 * curada DO PILOTO.
 *
 * Os valores protegidos (hash e máscara do CNPJ, hash do nome) vêm da CÓPIA do
 * snapshot no próprio banco, por SQL — nunca do cliente. IDEMPOTENTE: uma
 * proposta do robô por caso.
 */
export async function registrarPropostaDoRobo(
  p: PersistenceProvider,
  casoId: string,
  runId: string,
  chaveEntidade: string
): Promise<void> {
  await p.runIdempotent(
    `IF NOT EXISTS (SELECT 1 FROM dq.curadoria_propostas WHERE caso_id = ? AND origem = N'ROBO')
     INSERT INTO dq.curadoria_propostas
       (caso_id, campo, valor_original_masc, valor_original_hash, valor_proposto_masc, valor_proposto_hash, origem)
     SELECT ?, N'vinculo_cadastros_entidade_canonica',
            CONCAT(CAST(c.total_cod_pessoa AS nvarchar(10)), N' cadastro(s) vinculado(s) pelo saneamento'),
            (SELECT TOP (1) a.nome_hash FROM curated.saneamento_pj_alias a
              WHERE a.run_id = c.run_id AND a.cnpj_hash = c.cnpj_hash ORDER BY a.cod_pessoa),
            c.cnpj_masked, c.cnpj_hash, N'ROBO'
     FROM curated.saneamento_pj_canonica c
     WHERE c.run_id = ? AND c.cnpj_hash = ?;`,
    [casoId, casoId, runId, chaveEntidade],
    { kind: "naturally-idempotent", motivo: "IF NOT EXISTS por caso e origem ROBO" }
  );
}

export async function marcarOndaCarregada(p: PersistenceProvider, ondaId: string, execucaoId: string): Promise<void> {
  await p.runIdempotent(
    `UPDATE piloto.onda SET estado = N'CARREGADA', carregada_em = COALESCE(carregada_em, SYSUTCDATETIME()), execucao_id = ?
     WHERE id = ? AND estado IN (N'PLANEJADA', N'CARREGADA');`,
    [execucaoId, ondaId],
    { kind: "naturally-idempotent", motivo: "transicao para o mesmo estado final" }
  );
}

// ---------------------------------------------------------------------------
// Ficha do caso
// ---------------------------------------------------------------------------

export type ItemDoCaso = {
  ondaNumero: number;
  estrato: string;
  ordem: number;
  motivoSelecao: string;
  chaveEntidade: string;
  runId: string;
  snapshotId: string;
  tamanhoOnda: number;
};

export async function obterItemDoCaso(p: PersistenceProvider, casoId: string): Promise<ItemDoCaso | null> {
  const r = await p.get<Record<string, unknown>>(
    `SELECT o.numero, o.tamanho, o.snapshot_id, i.estrato, i.ordem, i.motivo_selecao, i.chave_entidade, i.run_id
     FROM piloto.onda_item i JOIN piloto.onda o ON o.id = i.onda_id
     WHERE i.caso_id = ?;`,
    [casoId]
  );
  if (!r) return null;
  return {
    ondaNumero: Number(r.numero),
    tamanhoOnda: Number(r.tamanho),
    snapshotId: String(r.snapshot_id),
    estrato: String(r.estrato),
    ordem: Number(r.ordem),
    motivoSelecao: String(r.motivo_selecao),
    chaveEntidade: String(r.chave_entidade),
    runId: String(r.run_id)
  };
}

export type EntidadeSnapshot = {
  cnpjMasked: string;
  cnpjValido: boolean;
  totalCodPessoa: number;
  totalProcessos: number;
  totalJulgamentos: number;
  totalIrregular8Anos: number;
  classeQualidade: string;
  classeCertidao1: string;
  classeCertidao2: string;
  requerRevisaoManual: boolean;
  motivos: string[];
};

export async function obterEntidade(p: PersistenceProvider, runId: string, chave: string): Promise<EntidadeSnapshot | null> {
  const r = await p.get<Record<string, unknown>>(
    `SELECT cnpj_masked, cnpj_valido, total_cod_pessoa, total_processos, total_julgamentos, total_irregular_8_anos,
            classe_qualidade, classe_certidao_1, classe_certidao_2, requer_revisao_manual, motivos_json
     FROM curated.saneamento_pj_canonica WHERE run_id = ? AND cnpj_hash = ?;`,
    [runId, chave]
  );
  if (!r) return null;
  let motivos: string[] = [];
  try {
    const bruto = JSON.parse(String(r.motivos_json ?? "[]")) as unknown;
    motivos = Array.isArray(bruto) ? bruto.map(String) : [];
  } catch {
    motivos = [];
  }
  return {
    cnpjMasked: String(r.cnpj_masked),
    cnpjValido: Boolean(r.cnpj_valido),
    totalCodPessoa: Number(r.total_cod_pessoa),
    totalProcessos: Number(r.total_processos),
    totalJulgamentos: Number(r.total_julgamentos),
    totalIrregular8Anos: Number(r.total_irregular_8_anos),
    classeQualidade: String(r.classe_qualidade),
    classeCertidao1: String(r.classe_certidao_1),
    classeCertidao2: String(r.classe_certidao_2),
    requerRevisaoManual: Boolean(r.requer_revisao_manual),
    motivos
  };
}

export async function listarCadastros(p: PersistenceProvider, runId: string, chave: string): Promise<CadastroBruto[]> {
  const linhas = await p.all<Record<string, unknown>>(
    `SELECT cod_pessoa, nome_hash, nome_preview, origem_match, tem_cnpj, possivel_pf_migrada, qualidade
     FROM curated.saneamento_pj_alias WHERE run_id = ? AND cnpj_hash = ? ORDER BY cod_pessoa;`,
    [runId, chave]
  );
  return linhas.map((l) => ({
    codPessoa: Number(l.cod_pessoa),
    nomeHash: String(l.nome_hash),
    nomePreview: String(l.nome_preview),
    origemMatch: String(l.origem_match),
    temCnpj: Boolean(l.tem_cnpj),
    possivelPfMigrada: Boolean(l.possivel_pf_migrada),
    qualidade: String(l.qualidade)
  }));
}

export type EvidenciaBruta = {
  id: number;
  tipo: string;
  severidade: string;
  origem: string | null;
  processoMasked: string | null;
  descricao: string;
  recomendacao: string;
};

/** Evidências do run da entidade. `payload_json` NÃO é lido: não é necessário para decidir. */
export async function listarEvidencias(p: PersistenceProvider, runId: string, chave: string): Promise<EvidenciaBruta[]> {
  const linhas = await p.all<Record<string, unknown>>(
    `SELECT id, tipo, severidade, origem_schema, origem_tabela, origem_campo, processo_masked, descricao, recomendacao
     FROM dq.saneamento_evidencias WHERE run_id = ? AND cnpj_hash = ? ORDER BY id;`,
    [runId, chave]
  );
  return linhas.map((l) => ({
    id: Number(l.id),
    tipo: String(l.tipo),
    severidade: String(l.severidade),
    origem:
      l.origem_schema || l.origem_tabela
        ? [l.origem_schema, l.origem_tabela, l.origem_campo].filter(Boolean).map(String).join(".")
        : null,
    processoMasked: texto(l.processo_masked),
    descricao: String(l.descricao),
    recomendacao: String(l.recomendacao)
  }));
}

export type RevisaoLegado = {
  runId: string;
  prioridade: string;
  status: string;
  motivo: string;
  temRevisor: boolean;
  temAprovador: boolean;
  criadaEm: string | null;
};

/** Revisões LEGADAS da entidade, de TODOS os runs. Contexto não homologado. */
export async function listarLegado(p: PersistenceProvider, chave: string): Promise<RevisaoLegado[]> {
  const linhas = await p.all<Record<string, unknown>>(
    `SELECT run_id, prioridade, status, motivo, revisor, aprovador, created_at
     FROM dq.saneamento_revisao_manual WHERE cnpj_hash = ? ORDER BY created_at, id;`,
    [chave]
  );
  return linhas.map((l) => ({
    runId: String(l.run_id),
    prioridade: String(l.prioridade),
    status: String(l.status),
    motivo: String(l.motivo),
    temRevisor: l.revisor !== null && l.revisor !== undefined,
    temAprovador: l.aprovador !== null && l.aprovador !== undefined,
    criadaEm: iso(l.created_at)
  }));
}

// ---------------------------------------------------------------------------
// Trilha de acesso
// ---------------------------------------------------------------------------

export type AcaoAcesso = "VER_FICHA" | "VER_AMPLIADO" | "VER_LEGADO" | "VER_SIMULACAO";

export async function registrarAcesso(
  p: PersistenceProvider,
  a: {
    casoId: string;
    principalUserId: number | null;
    origemUserId: number;
    acao: AcaoAcesso;
    justificativa: string | null;
    correlacao: string | null;
  }
): Promise<void> {
  // Append-only: o runtime tem DENY de UPDATE/DELETE nesta tabela.
  await p.run(
    `INSERT INTO audit.piloto_acesso_caso (caso_id, principal_user_id, origem_user_id, acao, justificativa, correlacao)
     VALUES (?, ?, ?, ?, ?, ?);`,
    [a.casoId, a.principalUserId, a.origemUserId, a.acao, a.justificativa, a.correlacao] as SqlParam[]
  );
}

export type AcessoRegistrado = {
  seq: number;
  usuario: string | null;
  origemUserId: number;
  acao: AcaoAcesso;
  comJustificativa: boolean;
  ocorridoEm: string;
};

/** Quem acessou o caso. A justificativa não é devolvida (pode conter dado); só se existe. */
export async function listarAcessos(p: PersistenceProvider, casoId: string): Promise<AcessoRegistrado[]> {
  const linhas = await p.all<Record<string, unknown>>(
    `SELECT a.seq, u.username, a.origem_user_id, a.acao, CASE WHEN a.justificativa IS NULL THEN 0 ELSE 1 END AS com_just,
            a.ocorrido_em
     FROM audit.piloto_acesso_caso a
     LEFT JOIN app.users u ON u.id = a.principal_user_id
     WHERE a.caso_id = ? ORDER BY a.seq;`,
    [casoId]
  );
  return linhas.map((l) => ({
    seq: Number(l.seq),
    usuario: texto(l.username),
    origemUserId: Number(l.origem_user_id),
    acao: String(l.acao) as AcaoAcesso,
    comJustificativa: Number(l.com_just) === 1,
    ocorridoEm: iso(l.ocorrido_em) ?? ""
  }));
}

/** Casos da fila PILOTO_REAL por estado. */
export async function contarCasosPorEstado(p: PersistenceProvider): Promise<Record<string, number>> {
  const linhas = await p.all<{ estado: string; n: number }>(
    `SELECT estado, COUNT(*) AS n FROM dq.curadoria_casos WHERE fila = N'PILOTO_REAL' GROUP BY estado;`
  );
  const r: Record<string, number> = {};
  for (const l of linhas) r[String(l.estado)] = Number(l.n);
  return r;
}
