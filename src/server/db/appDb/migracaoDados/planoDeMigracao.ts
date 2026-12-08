/**
 * PLANO DE MIGRAÇÃO `data/app.sqlite` → SQL Server. O CONTRATO, não um script.
 *
 * Este arquivo existe para que a migração seja REVISÁVEL antes de rodar. Um
 * `INSERT INTO ... SELECT *` genérico não é auditável: ninguém consegue dizer,
 * lendo-o, o que acontece com `success INTEGER` indo para `BIT`, ou com
 * `created_at TEXT` indo para `DATETIME2(3)`. Aqui cada coluna declara a
 * origem, o destino, o tipo do destino e a CONVERSÃO aplicada — e o teste
 * `planoDeMigracao.test.ts` confere este plano contra o DDL real das duas
 * pontas, de modo que um desvio quebra o build em vez de corromper dado.
 *
 * O QUE ESTE PLANO NÃO FAZ, DE PROPÓSITO:
 *
 *   - Não migra `etcm`. A réplica institucional é FONTE de leitura do
 *     saneamento e não tem nada a ver com este processo. O guarda
 *     `assertNotReadOnlyDatabase` recusa o database `etcm` como DESTINO.
 *   - Não migra `stage.*`. É área de trabalho intermediária: se houver algo
 *     lá, é refugo de execução, não estado do sistema.
 *   - Não migra as tabelas de CURADORIA (`app.curadoria_casos`,
 *     `app.user_perfis_curadoria`, `audit.provisionamento_eventos`,
 *     `app.execucao_deteccao`). Elas nasceram nas migrations 0003–0007 e NUNCA
 *     existiram no sql.js: não há origem para elas. Migrar "o que houver"
 *     criaria a ilusão de que o histórico de curadoria foi transportado.
 *   - Não migra `sessions`. Ver `SESSOES_NAO_MIGRADAS`.
 */

/** Como o valor da origem vira valor do destino. */
export type Conversao =
  /** TEXT → NVARCHAR. Passa direto; Unicode preservado pelo driver. */
  | "texto"
  /** INTEGER → INT/BIGINT. */
  | "inteiro"
  /** REAL → FLOAT. */
  | "real"
  /** INTEGER 0/1 → BIT. Qualquer outro valor é ERRO, não "truthy". */
  | "bit"
  /**
   * TEXT (UTC) → DATETIME2(3). A conversão mais perigosa do plano; ver
   * `conversores.ts`. O SQLite grava `CURRENT_TIMESTAMP` como
   * `'YYYY-MM-DD HH:MM:SS'` em UTC, e o SQL Server usa `SYSUTCDATETIME()`,
   * também UTC — as duas pontas concordam. O que NÃO concorda é o JavaScript:
   * `new Date("2026-09-19 12:05:26")` interpreta o texto como hora LOCAL.
   * Nesta máquina (UTC−3) isso deslocaria TODA a trilha de auditoria em três
   * horas, sem erro nenhum.
   */
  | "datahora-utc";

export type ColunaPlano = {
  /** Coluna na origem (sql.js). */
  origem: string;
  /** Coluna no destino (SQL Server). */
  destino: string;
  /** Tipo declarado no destino — documentação e conferência do teste. */
  tipoDestino: string;
  conversao: Conversao;
  /** `true` se o destino aceita NULL. */
  nulo: boolean;
  /**
   * `true` quando a coluna PODE não existir na origem.
   *
   * Existe por um motivo concreto e verificado: `users.ativo` e
   * `users.deve_trocar_senha` foram criadas pela ADR-022 via `garantirColuna`
   * (commit 8f1a0d5). Uma base gravada por binário ANTERIOR a esse commit não
   * as tem — é exatamente o caso do `data/app.sqlite` desta máquina, escrito
   * pelo processo em `a4a27f7`. Já uma base tocada pelo código atual as tem.
   *
   * O migrador precisa servir as duas. Quando a coluna EXISTE, ela é
   * transportada; quando não existe, o destino aplica o DEFAULT da 0008.
   *
   * POR QUE NÃO BASTA SEMPRE USAR O DEFAULT: se a origem tiver `ativo = 0`
   * (conta revogada) e a migração ignorasse a coluna, o destino gravaria
   * `ativo = 1` e a conta REVOGADA VOLTARIA A ENTRAR. Um "campo pequeno"
   * viraria concessão de acesso.
   */
  opcionalNaOrigem?: boolean;
};

export type ColunaNaoTransportada = {
  coluna: string;
  motivo: string;
};

export type ChavePlano =
  | {
      /**
       * PK `IDENTITY` no destino. A migração PRESERVA o id da origem com
       * `SET IDENTITY_INSERT ... ON`, e é isso que torna todo o processo
       * idempotente por construção: repetir a carga esbarra na PK.
       */
      tipo: "identity";
      coluna: string;
    }
  | {
      /** PK natural (texto) — `dq.saneamento_runs.id` é um UUID da origem. */
      tipo: "natural";
      coluna: string;
    };

export type TabelaPlano = {
  /**
   * Ordem de carga. É a ordem TOPOLÓGICA das FKs: `users` antes de tudo que
   * referencia `users`; `saneamento_runs` antes dos seus filhos. Carregar fora
   * de ordem falha por FK — comportamento certo, mas tarde demais.
   */
  ordem: number;
  origem: string;
  destinoSchema: "app" | "audit" | "dq" | "curated";
  destinoTabela: string;
  chave: ChavePlano;
  colunas: ColunaPlano[];
  /** Colunas do DESTINO que esta migração NÃO preenche, e por quê. */
  naoTransportadas: ColunaNaoTransportada[];
  /**
   * FKs que a validação confere na ORIGEM antes de carregar. Órfão na origem
   * vira erro de validação, não erro de FK no meio do lote.
   */
  fks: Array<{ coluna: string; referencia: string; colunaReferencia: string }>;
};

/** Nome qualificado do destino. */
export function destinoQualificado(t: TabelaPlano): string {
  return `${t.destinoSchema}.${t.destinoTabela}`;
}

const dt = (origem: string, nulo = false): ColunaPlano => ({
  origem,
  destino: origem,
  tipoDestino: "DATETIME2(3)",
  conversao: "datahora-utc",
  nulo
});
const txt = (origem: string, tipoDestino: string, nulo = false): ColunaPlano => ({
  origem,
  destino: origem,
  tipoDestino,
  conversao: "texto",
  nulo
});
const int = (origem: string, tipoDestino = "INT", nulo = false): ColunaPlano => ({
  origem,
  destino: origem,
  tipoDestino,
  conversao: "inteiro",
  nulo
});
const bit = (origem: string, nulo = false): ColunaPlano => ({
  origem,
  destino: origem,
  tipoDestino: "BIT",
  conversao: "bit",
  nulo
});

/**
 * POR QUE `sessions` NÃO É MIGRADA.
 *
 * `app.sessions.token_hash` é o hash do cookie que o navegador guarda. Migrar
 * a linha faria a sessão continuar válida depois do corte — e o corte é
 * exatamente o momento em que a identidade muda de banco. Uma sessão que
 * atravessa isso não foi reautenticada contra o estado novo: se a conta foi
 * desativada entre o snapshot e o corte, ela continuaria entrando.
 *
 * A decisão é INVALIDAR: ninguém atravessa o corte logado. O efeito
 * operacional é um só — todo mundo faz login de novo — e precisa estar no
 * aviso da janela, porque é visível para o usuário.
 *
 * Na base de hoje isto é gratuito: `sessions` tem ZERO linhas (o
 * `sqlite_sequence` registra 28 sessões já criadas, todas expiradas/removidas).
 * Mas a regra não depende disso: `--incluir-sessoes` não existe, de propósito.
 */
export const SESSOES_NAO_MIGRADAS = {
  tabelaOrigem: "sessions",
  destino: "app.sessions",
  motivo:
    "Token de sessao nao atravessa o corte: a sessao seria valida sem reautenticacao contra o " +
    "estado novo. Todos os usuarios refazem login apos o corte (avisar na janela)."
} as const;

/**
 * Tabelas da origem que EXIGEM REGRA DE NEGÓCIO antes de migrar.
 *
 * Criadas pelo esquema sql.js do código novo (`src/server/db/migrations.ts`),
 * não pelo serviço antigo. Guardam estado de retomada do provisionamento de
 * identidade (pendência `PENDENTE_SINCRONIZACAO`, perfis a projetar, tentativas)
 * e a idempotência dos atos administrativos. O destino tem análogos
 * (`app.curadoria_principal`, `app.provisionamento_idempotencia`,
 * `audit.provisionamento_eventos`), mas o mapeamento não é 1:1 — decidir se uma
 * pendência vira projeção, evento ou é descartada é regra de negócio, não de
 * transporte.
 *
 * Regra do migrador: VAZIA passa com aviso; COM LINHAS, a migração RECUSA.
 * Nunca descarta em silêncio.
 */
export const ORIGEM_EXIGE_REGRA: ReadonlyArray<{ tabela: string; motivo: string }> = [
  {
    tabela: "curadoria_provisionamento",
    motivo:
      "estado de retomada/autoria do provisionamento (pendencias, perfis a projetar); " +
      "sem regra aprovada de conversao para app.curadoria_principal"
  },
  {
    tabela: "curadoria_provisionamento_idem",
    motivo:
      "idempotencia de atos administrativos do lado sql.js; sem regra aprovada de " +
      "conversao para app.provisionamento_idempotencia"
  }
];

/**
 * Tabelas da origem EXCLUÍDAS de propósito, com motivo. Toda tabela da origem
 * tem de estar no plano, aqui ou em `ORIGEM_EXIGE_REGRA` — tabela desconhecida
 * faz a migração recusar (ver `classificarTabelasDaOrigem`).
 */
export const ORIGEM_EXCLUIDAS: ReadonlyArray<{ tabela: string; motivo: string }> = [
  { tabela: SESSOES_NAO_MIGRADAS.tabelaOrigem, motivo: SESSOES_NAO_MIGRADAS.motivo }
];

export type ClassificacaoOrigem = {
  migradas: Array<{ tabela: string; linhas: number }>;
  excluidas: Array<{ tabela: string; linhas: number; motivo: string }>;
  exigemRegra: Array<{ tabela: string; linhas: number; motivo: string }>;
  desconhecidas: Array<{ tabela: string; linhas: number }>;
};

/** Classifica TODAS as tabelas de usuário da origem. Pura. */
export function classificarTabelasDaOrigem(
  tabelas: ReadonlyArray<{ tabela: string; linhas: number }>
): ClassificacaoOrigem {
  const noPlano = new Set(PLANO_DE_MIGRACAO.map((t) => t.origem));
  const excl = new Map(ORIGEM_EXCLUIDAS.map((e) => [e.tabela, e.motivo]));
  const regra = new Map(ORIGEM_EXIGE_REGRA.map((e) => [e.tabela, e.motivo]));
  const r: ClassificacaoOrigem = { migradas: [], excluidas: [], exigemRegra: [], desconhecidas: [] };
  for (const t of tabelas) {
    if (noPlano.has(t.tabela)) r.migradas.push(t);
    else if (excl.has(t.tabela)) r.excluidas.push({ ...t, motivo: excl.get(t.tabela) as string });
    else if (regra.has(t.tabela)) r.exigemRegra.push({ ...t, motivo: regra.get(t.tabela) as string });
    else r.desconhecidas.push(t);
  }
  return r;
}

/**
 * Tabelas da CURADORIA que existem só no destino. Não são "esquecidas": não
 * têm origem. Declaradas aqui para que o relatório origem × destino consiga
 * dizer isso explicitamente, em vez de omiti-las.
 */
export const SOMENTE_DESTINO = [
  "app.curadoria_casos",
  "app.user_perfis_curadoria",
  "app.curadoria_principal",
  "app.provisionamento_idempotencia",
  "app.execucao_deteccao",
  "audit.provisionamento_eventos"
] as const;

export const PLANO_DE_MIGRACAO: TabelaPlano[] = [
  // -------------------------------------------------------------------------
  // LOTE B (parcial) — identidade. Primeiro: todo o resto referencia users.
  // -------------------------------------------------------------------------
  {
    ordem: 1,
    origem: "users",
    destinoSchema: "app",
    destinoTabela: "users",
    chave: { tipo: "identity", coluna: "id" },
    colunas: [
      int("id"),
      txt("username", "NVARCHAR(150)"),
      // O hash bcrypt ($2b$..., 60 chars) é TEXTO PORTÁVEL: atravessa como
      // string e continua verificável pelo mesmo `bcryptjs`. Nenhuma senha é
      // redefinida, e o hash NUNCA aparece em log, CSV ou relatório.
      txt("password_hash", "NVARCHAR(300)"),
      txt("role", "NVARCHAR(20)"),
      bit("can_view_full_cnpj"),
      int("failed_attempts"),
      dt("locked_until", true),
      dt("created_at"),
      dt("updated_at"),
      // OPCIONAIS NA ORIGEM — ver `opcionalNaOrigem`. Transportadas quando a
      // base já passou pela ADR-022; caso contrário o destino aplica o DEFAULT
      // da 0008 (`ativo=1`, `deve_trocar_senha=0`), que é o mesmo `?? 1` /
      // `?? 0` que `toAuthUser` sempre aplicou ao ler base antiga.
      { ...bit("ativo"), opcionalNaOrigem: true },
      { ...bit("deve_trocar_senha"), opcionalNaOrigem: true },
      // Prazo da senha provisória (0014): texto ISO, igual ao sql.js.
      { ...txt("senha_provisoria_expira_em", "NVARCHAR(30)", true), opcionalNaOrigem: true }
    ],
    naoTransportadas: [],
    fks: []
  },

  // -------------------------------------------------------------------------
  // LOTE C — configuração de regras (sem FK).
  // -------------------------------------------------------------------------
  {
    ordem: 2,
    origem: "rule_versions",
    destinoSchema: "app",
    destinoTabela: "rule_versions",
    chave: { tipo: "identity", coluna: "id" },
    colunas: [
      int("id"),
      txt("version", "NVARCHAR(60)"),
      txt("description", "NVARCHAR(600)"),
      dt("created_at")
    ],
    naoTransportadas: [],
    fks: []
  },

  // -------------------------------------------------------------------------
  // LOTE A — trilha e histórico. Depende de users.
  // -------------------------------------------------------------------------
  {
    ordem: 3,
    origem: "audit_logs",
    destinoSchema: "audit",
    destinoTabela: "audit_logs",
    // BIGINT IDENTITY no destino: o id da origem é INTEGER e cabe.
    chave: { tipo: "identity", coluna: "id" },
    colunas: [
      int("id", "BIGINT"),
      int("user_id", "INT", true),
      txt("username", "NVARCHAR(150)", true),
      dt("occurred_at"),
      txt("ip", "NVARCHAR(60)", true),
      txt("method", "NVARCHAR(10)"),
      txt("route", "NVARCHAR(400)"),
      txt("action", "NVARCHAR(120)"),
      txt("cnpj_hash", "NVARCHAR(128)", true),
      txt("cnpj_masked", "NVARCHAR(32)", true),
      txt("class_returned", "NVARCHAR(60)", true),
      int("response_time_ms", "INT", true),
      bit("success"),
      txt("error_message", "NVARCHAR(2000)", true),
      txt("rule_version", "NVARCHAR(60)", true)
    ],
    naoTransportadas: [],
    // A origem tem FK para users; o destino NÃO declara essa FK (a trilha
    // sobrevive à remoção do usuário). Validamos na origem mesmo assim: um
    // órfão aqui indicaria corrupção da base de origem.
    fks: [{ coluna: "user_id", referencia: "users", colunaReferencia: "id" }]
  },
  {
    ordem: 4,
    origem: "incidents",
    destinoSchema: "audit",
    destinoTabela: "incidents",
    chave: { tipo: "identity", coluna: "id" },
    colunas: [
      int("id"),
      txt("level", "NVARCHAR(20)"),
      txt("message", "NVARCHAR(1000)"),
      txt("details", "NVARCHAR(MAX)", true),
      dt("created_at")
    ],
    naoTransportadas: [],
    fks: []
  },
  {
    ordem: 5,
    origem: "query_history",
    destinoSchema: "app",
    destinoTabela: "query_history",
    chave: { tipo: "identity", coluna: "id" },
    colunas: [
      int("id"),
      int("user_id", "INT", true),
      txt("cnpj_hash", "NVARCHAR(128)"),
      txt("cnpj_masked", "NVARCHAR(32)"),
      txt("class_returned", "NVARCHAR(60)"),
      dt("created_at")
    ],
    naoTransportadas: [],
    fks: [{ coluna: "user_id", referencia: "users", colunaReferencia: "id" }]
  },
  {
    ordem: 6,
    origem: "feedback",
    destinoSchema: "app",
    destinoTabela: "feedback",
    chave: { tipo: "identity", coluna: "id" },
    colunas: [
      int("id"),
      int("user_id", "INT", true),
      txt("cnpj_hash", "NVARCHAR(128)", true),
      txt("cnpj_masked", "NVARCHAR(32)", true),
      txt("type", "NVARCHAR(60)"),
      txt("observation", "NVARCHAR(2000)", true),
      txt("status", "NVARCHAR(30)"),
      txt("class_returned", "NVARCHAR(60)", true),
      dt("created_at"),
      dt("updated_at")
    ],
    naoTransportadas: [],
    fks: [{ coluna: "user_id", referencia: "users", colunaReferencia: "id" }]
  },
  {
    ordem: 7,
    origem: "suggestions",
    destinoSchema: "app",
    destinoTabela: "suggestions",
    chave: { tipo: "identity", coluna: "id" },
    colunas: [
      int("id"),
      int("user_id", "INT", true),
      txt("title", "NVARCHAR(300)"),
      txt("description", "NVARCHAR(4000)"),
      txt("status", "NVARCHAR(30)"),
      dt("created_at"),
      dt("updated_at")
    ],
    naoTransportadas: [],
    fks: [{ coluna: "user_id", referencia: "users", colunaReferencia: "id" }]
  },

  // -------------------------------------------------------------------------
  // LOTE D — saneamento. `saneamento_runs` é o pai de TODOS os demais.
  // -------------------------------------------------------------------------
  {
    ordem: 8,
    origem: "saneamento_runs",
    destinoSchema: "dq",
    destinoTabela: "saneamento_runs",
    chave: { tipo: "natural", coluna: "id" },
    colunas: [
      txt("id", "NVARCHAR(80)"),
      dt("started_at"),
      dt("finished_at", true),
      txt("status", "NVARCHAR(20)"),
      txt("mode", "NVARCHAR(20)"),
      txt("source_database", "NVARCHAR(200)"),
      txt("rule_version", "NVARCHAR(60)"),
      int("total_records"),
      int("total_errors"),
      txt("notes", "NVARCHAR(2000)", true)
    ],
    naoTransportadas: [],
    fks: []
  },
  {
    ordem: 9,
    origem: "saneamento_metrics",
    destinoSchema: "dq",
    destinoTabela: "saneamento_metrics",
    chave: { tipo: "identity", coluna: "id" },
    colunas: [
      int("id"),
      txt("run_id", "NVARCHAR(80)"),
      txt("metric_key", "NVARCHAR(120)"),
      { origem: "metric_value", destino: "metric_value", tipoDestino: "FLOAT", conversao: "real", nulo: false },
      txt("metric_group", "NVARCHAR(80)"),
      txt("description", "NVARCHAR(600)")
    ],
    naoTransportadas: [],
    fks: [{ coluna: "run_id", referencia: "saneamento_runs", colunaReferencia: "id" }]
  },
  {
    ordem: 10,
    origem: "saneamento_evidencias",
    destinoSchema: "dq",
    destinoTabela: "saneamento_evidencias",
    chave: { tipo: "identity", coluna: "id" },
    colunas: [
      int("id"),
      txt("run_id", "NVARCHAR(80)"),
      txt("cnpj_hash", "NVARCHAR(128)"),
      txt("tipo", "NVARCHAR(80)"),
      txt("severidade", "NVARCHAR(20)"),
      txt("origem_schema", "NVARCHAR(120)", true),
      txt("origem_tabela", "NVARCHAR(200)", true),
      txt("origem_campo", "NVARCHAR(200)", true),
      txt("processo_masked", "NVARCHAR(60)", true),
      txt("descricao", "NVARCHAR(1000)"),
      txt("recomendacao", "NVARCHAR(1000)"),
      txt("payload_json", "NVARCHAR(MAX)", true)
    ],
    naoTransportadas: [],
    fks: [{ coluna: "run_id", referencia: "saneamento_runs", colunaReferencia: "id" }]
  },
  {
    ordem: 11,
    origem: "saneamento_revisao_manual",
    destinoSchema: "dq",
    destinoTabela: "saneamento_revisao_manual",
    chave: { tipo: "identity", coluna: "id" },
    colunas: [
      int("id"),
      txt("run_id", "NVARCHAR(80)"),
      txt("cnpj_hash", "NVARCHAR(128)"),
      txt("cnpj_masked", "NVARCHAR(32)"),
      txt("motivo", "NVARCHAR(1000)"),
      txt("prioridade", "NVARCHAR(20)"),
      txt("status", "NVARCHAR(20)"),
      txt("observacao", "NVARCHAR(2000)", true),
      dt("created_at")
    ],
    // As quatro colunas abaixo nasceram na migration 0002, que criou a
    // SEGREGAÇÃO revisor × aprovador (quatro olhos) por stored procedure. Elas
    // nunca existiram no sql.js — `src/server/db/migrations.ts` não as tem — e
    // por isso não há o que transportar. São NULL e passam a ser preenchidas
    // pelas procedures do destino, a partir do primeiro ato de revisão feito
    // DEPOIS do corte.
    //
    // Isto tem uma consequência que precisa estar dita em vez de descoberta: o
    // histórico de revisão manual migrado chega ao destino SEM revisor e SEM
    // aprovador registrados. As linhas mantêm `status`, mas não a autoria da
    // decisão, porque a origem nunca a guardou. Se a CP precisar dessa autoria
    // para as 714 linhas existentes, ela não sai da migração: é reconstituição
    // documental, e uma decisão de negócio (D-01..D-10).
    naoTransportadas: [
      {
        coluna: "revisor",
        motivo:
          "Criada pela 0002 (segregacao revisor x aprovador). Sem coluna correspondente no sql.js: " +
          "a origem nunca registrou QUEM revisou. Fica NULL e e preenchida pelas procedures do " +
          "destino a partir do primeiro ato posterior ao corte."
      },
      {
        coluna: "revisado_em",
        motivo: "Idem revisor: a origem nao registra o momento da revisao. Fica NULL."
      },
      {
        coluna: "aprovador",
        motivo:
          "Idem revisor. A 0002 PROIBE aprovador igual ao revisor; a migracao nao inventa nenhum " +
          "dos dois, o que preserva a regra de quatro olhos em vez de fingir que ela foi cumprida."
      },
      {
        coluna: "aprovado_em",
        motivo: "Idem aprovador: a origem nao registra o momento da aprovacao. Fica NULL."
      }
    ],
    fks: [{ coluna: "run_id", referencia: "saneamento_runs", colunaReferencia: "id" }]
  },
  {
    ordem: 12,
    origem: "saneamento_feedback_validacao",
    destinoSchema: "dq",
    destinoTabela: "saneamento_feedback_validacao",
    chave: { tipo: "identity", coluna: "id" },
    colunas: [
      int("id"),
      txt("run_id", "NVARCHAR(80)"),
      txt("cnpj_hash", "NVARCHAR(128)"),
      txt("classe_sistema", "NVARCHAR(60)"),
      txt("classe_validada", "NVARCHAR(60)"),
      bit("falso_positivo"),
      bit("falso_negativo"),
      txt("observacao", "NVARCHAR(2000)", true),
      txt("usuario", "NVARCHAR(150)"),
      dt("created_at")
    ],
    naoTransportadas: [],
    fks: [{ coluna: "run_id", referencia: "saneamento_runs", colunaReferencia: "id" }]
  },

  // -------------------------------------------------------------------------
  // LOTE E — cadastro canônico (`curated.*`).
  //
  // ATENÇÃO DE GOVERNANÇA: estas duas tabelas saíram de execuções com
  // `source_database = 'etcm'`. São dado institucional DERIVADO da réplica —
  // pseudonimizado (`cnpj_hash`, `nome_hash`), mas com `cnpj_masked` e
  // `nome_preview` legíveis. Migrá-las move o derivado de lugar; NÃO autoriza
  // ligá-las à certidão oficial, o que exige decisão da CP (D-01..D-10).
  // -------------------------------------------------------------------------
  {
    ordem: 13,
    origem: "saneamento_pj_canonica",
    destinoSchema: "curated",
    destinoTabela: "saneamento_pj_canonica",
    chave: { tipo: "identity", coluna: "id" },
    colunas: [
      int("id"),
      txt("run_id", "NVARCHAR(80)"),
      txt("cnpj_hash", "NVARCHAR(128)"),
      txt("cnpj_masked", "NVARCHAR(32)"),
      txt("cnpj_raiz_hash", "NVARCHAR(128)", true),
      bit("cnpj_valido"),
      int("total_cod_pessoa"),
      int("total_processos"),
      int("total_julgamentos"),
      int("total_irregular_8_anos"),
      txt("classe_qualidade", "NVARCHAR(60)"),
      txt("classe_certidao_1", "NVARCHAR(60)"),
      txt("classe_certidao_2", "NVARCHAR(60)"),
      bit("requer_revisao_manual"),
      txt("motivos_json", "NVARCHAR(MAX)", true),
      dt("created_at")
    ],
    naoTransportadas: [],
    fks: [{ coluna: "run_id", referencia: "saneamento_runs", colunaReferencia: "id" }]
  },
  {
    ordem: 14,
    origem: "saneamento_pj_alias",
    destinoSchema: "curated",
    destinoTabela: "saneamento_pj_alias",
    chave: { tipo: "identity", coluna: "id" },
    colunas: [
      int("id"),
      txt("run_id", "NVARCHAR(80)"),
      txt("cnpj_hash", "NVARCHAR(128)"),
      int("cod_pessoa"),
      txt("nome_hash", "NVARCHAR(128)"),
      txt("nome_preview", "NVARCHAR(120)"),
      txt("origem_match", "NVARCHAR(60)"),
      bit("tem_cnpj"),
      bit("possivel_pf_migrada"),
      txt("qualidade", "NVARCHAR(60)")
    ],
    naoTransportadas: [],
    fks: [{ coluna: "run_id", referencia: "saneamento_runs", colunaReferencia: "id" }]
  }
];

/**
 * Colunas que a migração de fato usa, dadas as colunas presentes na ORIGEM.
 *
 * Uma coluna obrigatória ausente é ERRO (tratado pelo migrador); uma coluna
 * `opcionalNaOrigem` ausente simplesmente sai da lista, e o destino aplica o
 * próprio DEFAULT. A MESMA lista precisa ser usada para converter, inserir e
 * hashear — senão a reconciliação compararia conjuntos de colunas diferentes
 * nos dois lados e acusaria divergência falsa.
 */
export function colunasEfetivas(t: TabelaPlano, presentesNaOrigem: ReadonlySet<string>): ColunaPlano[] {
  return t.colunas.filter((c) => !c.opcionalNaOrigem || presentesNaOrigem.has(c.origem));
}

/** Colunas opcionais que NÃO vieram — o destino aplica o DEFAULT. */
export function opcionaisAusentes(t: TabelaPlano, presentesNaOrigem: ReadonlySet<string>): ColunaPlano[] {
  return t.colunas.filter((c) => c.opcionalNaOrigem && !presentesNaOrigem.has(c.origem));
}

/** Plano em ordem de carga (topológica das FKs). */
export function planoEmOrdem(): TabelaPlano[] {
  return [...PLANO_DE_MIGRACAO].sort((a, b) => a.ordem - b.ordem);
}

/** Plano em ordem INVERSA — a ordem de limpeza/rollback. */
export function planoEmOrdemInversa(): TabelaPlano[] {
  return [...PLANO_DE_MIGRACAO].sort((a, b) => b.ordem - a.ordem);
}

export function acharTabela(origem: string): TabelaPlano | undefined {
  return PLANO_DE_MIGRACAO.find((t) => t.origem === origem);
}
