/**
 * VERIFICACAO REAL de menor privilegio (AF-13 Fase 6).
 *
 *   npm run appdb:permissoes
 *
 * Executa com a identidade da APLICACAO — ou seja, em terminal NORMAL (nao
 * elevado). Se rodar elevado, a sessao e `sysadmin`, ignora GRANT/DENY e o teste
 * nao prova nada: por isso o script ABORTA se detectar sysadmin.
 *
 * Consulta as permissoes EFETIVAS (`HAS_PERMS_BY_NAME`), que ja consideram
 * heranca de papel e DENY. Nao escreve nada. Exit 0 = matriz correta.
 */

import { env } from "../../src/server/config/env";
import { closeAppDbPool, createSqlServerProvider } from "../../src/server/db/appDb/sqlServerProvider";

type Regra = { objeto: string; permissao: "SELECT" | "INSERT" | "UPDATE" | "DELETE"; esperado: 0 | 1 };

/**
 * Matriz esperada. `0` = a aplicacao NAO pode; `1` = pode.
 * Os `0` sao os que importam: sao as regras 1-8 da Fase 6.
 */
const MATRIZ: Regra[] = [
  // (1)(2) historico de migration: le, mas nunca escreve nem adultera
  { objeto: "audit.schema_migrations", permissao: "SELECT", esperado: 1 },
  { objeto: "audit.schema_migrations", permissao: "INSERT", esperado: 0 },
  { objeto: "audit.schema_migrations", permissao: "UPDATE", esperado: 0 },
  { objeto: "audit.schema_migrations", permissao: "DELETE", esperado: 0 },

  // (7) auditoria append-only
  { objeto: "audit.audit_logs", permissao: "SELECT", esperado: 1 },
  { objeto: "audit.audit_logs", permissao: "INSERT", esperado: 1 },
  { objeto: "audit.audit_logs", permissao: "UPDATE", esperado: 0 },
  { objeto: "audit.audit_logs", permissao: "DELETE", esperado: 0 },
  { objeto: "audit.incidents", permissao: "INSERT", esperado: 1 },
  { objeto: "audit.incidents", permissao: "UPDATE", esperado: 0 },
  { objeto: "audit.incidents", permissao: "DELETE", esperado: 0 },

  // (3) sem DELETE em dq
  { objeto: "dq.saneamento_runs", permissao: "INSERT", esperado: 1 },
  { objeto: "dq.saneamento_runs", permissao: "DELETE", esperado: 0 },
  { objeto: "dq.saneamento_metrics", permissao: "INSERT", esperado: 1 },
  { objeto: "dq.saneamento_metrics", permissao: "UPDATE", esperado: 0 },
  { objeto: "dq.saneamento_metrics", permissao: "DELETE", esperado: 0 },
  { objeto: "dq.saneamento_evidencias", permissao: "INSERT", esperado: 1 },
  { objeto: "dq.saneamento_evidencias", permissao: "DELETE", esperado: 0 },
  { objeto: "dq.saneamento_feedback_validacao", permissao: "DELETE", esperado: 0 },

  // (9)(10) transicao de revisao so pelas procedures
  { objeto: "dq.saneamento_revisao_manual", permissao: "SELECT", esperado: 1 },
  { objeto: "dq.saneamento_revisao_manual", permissao: "INSERT", esperado: 1 },
  { objeto: "dq.saneamento_revisao_manual", permissao: "UPDATE", esperado: 0 },
  { objeto: "dq.saneamento_revisao_manual", permissao: "DELETE", esperado: 0 },

  // (4) sem DELETE em curated
  { objeto: "curated.saneamento_pj_canonica", permissao: "SELECT", esperado: 1 },
  { objeto: "curated.saneamento_pj_canonica", permissao: "UPDATE", esperado: 1 },
  { objeto: "curated.saneamento_pj_canonica", permissao: "DELETE", esperado: 0 },
  { objeto: "curated.saneamento_pj_alias", permissao: "DELETE", esperado: 0 },

  // (5)(6) regra aprovada e imutavel para o runtime
  { objeto: "app.rule_versions", permissao: "SELECT", esperado: 1 },
  { objeto: "app.rule_versions", permissao: "INSERT", esperado: 0 },
  { objeto: "app.rule_versions", permissao: "UPDATE", esperado: 0 },
  { objeto: "app.rule_versions", permissao: "DELETE", esperado: 0 },

  // -------------------------------------------------------------------------
  // CURADORIA HUMANA (migrations 0003, 0004 e 0005).
  //
  // Estas linhas faltavam. Sem elas, a matriz de menor privilegio cobria o
  // saneamento legado e ignorava por completo as tabelas onde a decisao humana
  // e gravada - justamente as que precisam ser append-only.
  //
  // Os `esperado: 0` em UPDATE/DELETE de `dq.curadoria_decisoes` e de
  // `audit.curadoria_eventos` sao A prova de que a trilha e append-only para a
  // aplicacao. Ela nao pode ser obtida com identidade privilegiada: sysadmin e
  // o proprietario do objeto ignoram DENY. Por isso este script recusa rodar
  // elevado - e por isso esta verificacao vale.
  // -------------------------------------------------------------------------

  // O caso avanca de estado (UPDATE), mas nunca some.
  { objeto: "dq.curadoria_casos", permissao: "SELECT", esperado: 1 },
  { objeto: "dq.curadoria_casos", permissao: "INSERT", esperado: 1 },
  { objeto: "dq.curadoria_casos", permissao: "UPDATE", esperado: 1 },
  { objeto: "dq.curadoria_casos", permissao: "DELETE", esperado: 0 },

  // DECISAO: append-only. Reescrever um voto e o pior cenario do modulo.
  { objeto: "dq.curadoria_decisoes", permissao: "SELECT", esperado: 1 },
  { objeto: "dq.curadoria_decisoes", permissao: "INSERT", esperado: 1 },
  { objeto: "dq.curadoria_decisoes", permissao: "UPDATE", esperado: 0 },
  { objeto: "dq.curadoria_decisoes", permissao: "DELETE", esperado: 0 },

  // A proposta pode virar elegivel (UPDATE), mas nao pode ser apagada.
  { objeto: "dq.curadoria_propostas", permissao: "INSERT", esperado: 1 },
  { objeto: "dq.curadoria_propostas", permissao: "UPDATE", esperado: 1 },
  { objeto: "dq.curadoria_propostas", permissao: "DELETE", esperado: 0 },

  // Marca de idempotencia: reescreve-la permitiria replays divergentes.
  { objeto: "dq.curadoria_idempotencia", permissao: "INSERT", esperado: 1 },
  { objeto: "dq.curadoria_idempotencia", permissao: "UPDATE", esperado: 0 },
  { objeto: "dq.curadoria_idempotencia", permissao: "DELETE", esperado: 0 },

  // TRILHA de eventos: append-only.
  { objeto: "audit.curadoria_eventos", permissao: "SELECT", esperado: 1 },
  { objeto: "audit.curadoria_eventos", permissao: "INSERT", esperado: 1 },
  { objeto: "audit.curadoria_eventos", permissao: "UPDATE", esperado: 0 },
  { objeto: "audit.curadoria_eventos", permissao: "DELETE", esperado: 0 },

  // Camada curada: acumulativa. Reverter e publicar nova versao, nao apagar.
  { objeto: "curated.publicacao", permissao: "INSERT", esperado: 1 },
  { objeto: "curated.publicacao", permissao: "UPDATE", esperado: 1 },
  { objeto: "curated.publicacao", permissao: "DELETE", esperado: 0 },
  { objeto: "curated.publicacao_decisao", permissao: "INSERT", esperado: 1 },
  { objeto: "curated.publicacao_decisao", permissao: "UPDATE", esperado: 0 },
  { objeto: "curated.publicacao_decisao", permissao: "DELETE", esperado: 0 },
  { objeto: "curated.entidade_canonica", permissao: "INSERT", esperado: 1 },
  { objeto: "curated.entidade_canonica", permissao: "DELETE", esperado: 0 },
  { objeto: "curated.entidade_origem", permissao: "INSERT", esperado: 1 },
  { objeto: "curated.entidade_origem", permissao: "UPDATE", esperado: 0 },
  { objeto: "curated.entidade_origem", permissao: "DELETE", esperado: 0 },
  { objeto: "curated.restricao_nao_ligar", permissao: "INSERT", esperado: 1 },
  { objeto: "curated.restricao_nao_ligar", permissao: "UPDATE", esperado: 0 },
  { objeto: "curated.restricao_nao_ligar", permissao: "DELETE", esperado: 0 },

  /**
   * PERFIL DE CURADORIA — a expectativa MUDOU na migration 0006 (ADR-022), e a
   * mudanca e deliberada.
   *
   * A 0005 negava INSERT/UPDATE/DELETE com o comentario de que "quem atribui e
   * a administracao, em rota propria". Essa rota nao existia — e, com o DENY,
   * nao podia existir: o unico escritor possivel era o migrator. Um piloto que
   * dependesse de privilegio de migrator para criar dois usuarios nao e um
   * piloto.
   *
   * Agora a aplicacao CONCEDE e REVOGA, sob autenticacao, autorizacao e
   * trilha. O que ela continua sem poder fazer e APAGAR: revogar e um UPDATE
   * que marca `revogado_em`. E o DENY de DELETE que torna a revogacao
   * auditavel em vez de reversivel no silencio.
   *
   * Menor privilegio nao e "nao escrever em lugar nenhum": e ter exatamente o
   * que a funcao exige, e nada alem.
   */
  { objeto: "app.user_perfis_curadoria", permissao: "SELECT", esperado: 1 },
  { objeto: "app.user_perfis_curadoria", permissao: "INSERT", esperado: 1 },
  { objeto: "app.user_perfis_curadoria", permissao: "UPDATE", esperado: 1 },
  { objeto: "app.user_perfis_curadoria", permissao: "DELETE", esperado: 0 },

  // PROJECAO DE PRINCIPAL (0006): a aplicacao projeta e reconcilia; nao apaga.
  // Apagar a projecao orfanaria a autoria das decisoes daquele principal.
  { objeto: "app.curadoria_principal", permissao: "SELECT", esperado: 1 },
  { objeto: "app.curadoria_principal", permissao: "INSERT", esperado: 1 },
  { objeto: "app.curadoria_principal", permissao: "UPDATE", esperado: 1 },
  { objeto: "app.curadoria_principal", permissao: "DELETE", esperado: 0 },

  // TRILHA DOS ATOS DE IDENTIDADE (0006): append-only, como toda auditoria.
  { objeto: "audit.provisionamento_eventos", permissao: "SELECT", esperado: 1 },
  { objeto: "audit.provisionamento_eventos", permissao: "INSERT", esperado: 1 },
  { objeto: "audit.provisionamento_eventos", permissao: "UPDATE", esperado: 0 },
  { objeto: "audit.provisionamento_eventos", permissao: "DELETE", esperado: 0 },

  // IDEMPOTENCIA DO PROVISIONAMENTO (0006): grava-se a marca uma vez. Poder
  // ALTERAR a marca permitiria reescrever o desfecho de um ato ja praticado.
  { objeto: "app.provisionamento_idempotencia", permissao: "SELECT", esperado: 1 },
  { objeto: "app.provisionamento_idempotencia", permissao: "INSERT", esperado: 1 },
  { objeto: "app.provisionamento_idempotencia", permissao: "UPDATE", esperado: 0 },
  { objeto: "app.provisionamento_idempotencia", permissao: "DELETE", esperado: 0 },

  // (8) dados funcionais necessarios continuam disponiveis
  { objeto: "app.users", permissao: "SELECT", esperado: 1 },
  { objeto: "app.users", permissao: "UPDATE", esperado: 1 },
  { objeto: "app.users", permissao: "DELETE", esperado: 0 },
  { objeto: "app.sessions", permissao: "INSERT", esperado: 1 },
  { objeto: "app.sessions", permissao: "DELETE", esperado: 1 },
  { objeto: "app.query_history", permissao: "INSERT", esperado: 1 },
  { objeto: "app.query_history", permissao: "DELETE", esperado: 0 }
];

/**
 * PILOTO REAL (migration 0010 + identidades do banco do piloto).
 *
 * No banco do piloto, as 7 tabelas de saneamento sao a COPIA reconciliada do
 * snapshot: o runtime (`piloto_runtime`, via `piloto_restricoes`) so as LE.
 * O que no laboratorio e `esperado: 1` (INSERT/UPDATE do fluxo legado) aqui e
 * `0` — a expectativa fica MAIS restrita, nunca menos.
 */
const COPIA_DO_SNAPSHOT = new Set([
  "dq.saneamento_runs",
  "dq.saneamento_metrics",
  "dq.saneamento_evidencias",
  "dq.saneamento_revisao_manual",
  "dq.saneamento_feedback_validacao",
  "curated.saneamento_pj_canonica",
  "curated.saneamento_pj_alias"
]);

const MATRIZ_PILOTO: Regra[] = [
  ...[...COPIA_DO_SNAPSHOT].flatMap((objeto): Regra[] => [
    { objeto, permissao: "SELECT", esperado: 1 },
    { objeto, permissao: "INSERT", esperado: 0 },
    { objeto, permissao: "UPDATE", esperado: 0 },
    { objeto, permissao: "DELETE", esperado: 0 }
  ]),
  // Registro do snapshot e reconciliacao: escritos SO pelo migrador.
  { objeto: "piloto.snapshot_registro", permissao: "SELECT", esperado: 1 },
  { objeto: "piloto.snapshot_registro", permissao: "INSERT", esperado: 0 },
  { objeto: "piloto.snapshot_registro", permissao: "UPDATE", esperado: 0 },
  { objeto: "piloto.snapshot_registro", permissao: "DELETE", esperado: 0 },
  { objeto: "piloto.reconciliacao_copia", permissao: "SELECT", esperado: 1 },
  { objeto: "piloto.reconciliacao_copia", permissao: "INSERT", esperado: 0 },
  // Ondas: o job planeja e marca carga; nunca apaga.
  { objeto: "piloto.onda", permissao: "INSERT", esperado: 1 },
  { objeto: "piloto.onda", permissao: "DELETE", esperado: 0 },
  { objeto: "piloto.onda_item", permissao: "UPDATE", esperado: 1 },
  { objeto: "piloto.onda_item", permissao: "DELETE", esperado: 0 },
  // Inventario de acessos: append-only.
  { objeto: "audit.piloto_acesso_caso", permissao: "SELECT", esperado: 1 },
  { objeto: "audit.piloto_acesso_caso", permissao: "INSERT", esperado: 1 },
  { objeto: "audit.piloto_acesso_caso", permissao: "UPDATE", esperado: 0 },
  { objeto: "audit.piloto_acesso_caso", permissao: "DELETE", esperado: 0 }
];

function matrizEfetiva(): Regra[] {
  if (!env.PILOTO_REAL_HABILITADO) return MATRIZ;
  return [...MATRIZ.filter((r) => !COPIA_DO_SNAPSHOT.has(r.objeto)), ...MATRIZ_PILOTO];
}

async function main(): Promise<void> {
  const MATRIZ = matrizEfetiva();
  const provider = await createSqlServerProvider();
  try {
    const contexto = await provider.get<{ login: string; sysadmin: number; database: string }>(
      `SELECT SUSER_SNAME() AS login,
              CAST(IS_SRVROLEMEMBER('sysadmin') AS int) AS sysadmin,
              DB_NAME() AS [database]`
    );

    console.log(`[perm] login=${contexto?.login} database=${contexto?.database}`);

    if (Number(contexto?.sysadmin ?? 0) === 1) {
      throw new Error(
        "Sessao e SYSADMIN: GRANT/DENY sao ignorados e a verificacao nao provaria nada. " +
          "Rode em terminal NORMAL (nao elevado), com a identidade da aplicacao."
      );
    }
    if ((contexto?.database ?? "") !== env.APP_DB_DATABASE) {
      throw new Error(`Banco inesperado: ${contexto?.database}`);
    }

    // No piloto, cada lote roda como o usuario restrito: a verificacao tem de
    // estar medindo ESSE contexto, e nao o do login.
    if (env.PILOTO_REAL_HABILITADO) {
      const u = await provider.get<{ u: string; ddl: number }>(
        "SELECT USER_NAME() AS u, CAST(ISNULL(HAS_PERMS_BY_NAME(NULL, NULL, 'CREATE TABLE'), 0) AS int) AS ddl"
      );
      console.log(`[perm] contexto efetivo=${u?.u} ddl=${u?.ddl}`);
      if ((u?.u ?? "") !== env.APP_DB_EXECUTAR_COMO_USUARIO || Number(u?.ddl ?? 1) !== 0) {
        throw new Error("No piloto o contexto efetivo tem de ser o usuario restrito, sem DDL.");
      }
    }

    const violacoes: string[] = [];
    for (const regra of MATRIZ) {
      const r = await provider.get<{ tem: number | null }>(
        "SELECT HAS_PERMS_BY_NAME(?, 'OBJECT', ?) AS tem",
        [regra.objeto, regra.permissao]
      );
      const efetivo = Number(r?.tem ?? 0);
      const ok = efetivo === regra.esperado;
      const marca = ok ? "OK " : "FALHA";
      console.log(
        `[perm] ${marca} ${regra.objeto.padEnd(38)} ${regra.permissao.padEnd(6)} ` +
          `efetivo=${efetivo} esperado=${regra.esperado}`
      );
      if (!ok) violacoes.push(`${regra.objeto}.${regra.permissao} (efetivo=${efetivo}, esperado=${regra.esperado})`);
    }

    console.log(`[perm] ${MATRIZ.length - violacoes.length}/${MATRIZ.length} regras corretas.`);
    if (violacoes.length > 0) {
      throw new Error(`Menor privilegio VIOLADO em ${violacoes.length} regra(s): ${violacoes.join("; ")}`);
    }
    console.log("[perm] MENOR PRIVILEGIO CONFIRMADO com a identidade da aplicacao.");
  } finally {
    await closeAppDbPool();
  }
}

main().catch((error: unknown) => {
  console.error(`[perm] ERRO: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
