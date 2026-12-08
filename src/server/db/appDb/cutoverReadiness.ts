/**
 * PRONTIDÃO PARA O CORTE DE PROVIDER (Fase 4).
 *
 * O PROBLEMA: `APP_PERSISTENCE_PROVIDER=sqlserver` era aceito pelo startup, mas
 * `app.ts`, `AuthService`, a auditoria e vários repositórios continuavam
 * chamando `getLocalDb()` — ou seja, o servidor subiria anunciando "SQL Server"
 * enquanto **toda** a persistência real continuava no `data/app.sqlite`.
 *
 * Isso é pior do que não ter o flag: cria a impressão de que o corte aconteceu.
 * Um operador poderia apagar o SQLite acreditando que os dados estão no SQL
 * Server, ou confiar em backups do banco errado.
 *
 * Enquanto existir **um** consumidor síncrono, o servidor RECUSA iniciar com
 * `sqlserver` (`SQLSERVER_CUTOVER_NOT_READY`) e diz **quais** faltam converter.
 *
 * Esta lista é mantida à mão de propósito: ela é o CONTRATO do corte. Só se
 * remove um item quando o consumidor foi de fato convertido para o contrato
 * assíncrono (`PersistenceProvider`), com contract tests. O teste arquitetural
 * (`cutoverReadiness.test.ts`) recusa a lista silenciosamente desatualizada.
 */

/** Consumidores que ainda dependem do `sql.js` síncrono (`getLocalDb`). */
export const CONSUMIDORES_SINCRONOS_PENDENTES = [
] as const;

/**
 * CONVERTIDOS — historico do corte, para que a lista acima encolher signifique
 * alguma coisa. Cada item saiu daqui por conversao REAL ao contrato
 * assincrono, verificada pela varredura em `cutoverReadiness.test.ts`, e nao
 * por edicao de contagem.
 *
 *   src/server/routes/healthRoutes.ts — `/health/local-db` passa pelo
 *   `providerResolver`; a resposta declara `provider` e `alvo` em vez de
 *   supor SQLite.
 */
export const CONSUMIDORES_CONVERTIDOS = [
  "src/server/routes/healthRoutes.ts",
  "src/server/domain/services/feedbackService.ts",
  "src/server/audit/auditRepository.ts",
  "src/server/routes/adminRoutes.ts",
  "src/server/domain/repositories/dashboardRepository.ts",
  "src/server/auth/authService.ts",
  "src/server/domain/services/cnpjClassificationService.ts",
  "src/server/domain/saneamento/saneamentoRepository.ts",
  "src/server/app.ts"
] as const;

/**
 * SEGUNDA DIMENSÃO DO CORTE: consumidores cujo SQL ainda é **dialeto SQLite**.
 *
 * Converter a FORMA (síncrono → assíncrono) não torna a consulta executável no
 * SQL Server. Medido no código: todos os consumidores escrevem `FROM feedback`,
 * `FROM users`, `FROM audit_logs` — sem schema —, enquanto a `0001_init` cria
 * `app.feedback`, `app.users` e `audit.audit_logs`. `feedbackService` ainda usa
 * `last_insert_rowid()`, que não existe em T-SQL.
 *
 * Sem esta lista, esvaziar `CONSUMIDORES_SINCRONOS_PENDENTES` liberaria o
 * provider `sqlserver` com toda consulta falhando por tabela inexistente — o
 * mesmo corte FALSO, um nível mais fundo.
 *
 * O teste arquitetural verifica esta lista contra o código
 * (`analisarPortabilidadeSql`), como faz com a de forma.
 */
export const CONSUMIDORES_COM_SQL_NAO_PORTAVEL = [
] as const;

/**
 * TERCEIRA DIMENSÃO: PRECONDIÇÕES **OPERACIONAIS**.
 *
 * As duas listas acima esvaziaram. Isso significa que o CÓDIGO terminou — e é
 * exatamente o momento em que a armadilha muda de forma.
 *
 * Um guarda que olhasse só o código liberaria `APP_PERSISTENCE_PROVIDER=
 * sqlserver` agora. O servidor subiria, anunciaria SQL Server, e estaria certo
 * sobre o código. Só que:
 *
 *   - **os dados continuam no `data/app.sqlite`**. Ninguém os migrou. O sistema
 *     subiria com usuários, sessões, trilha e histórico VAZIOS — e o operador
 *     veria uma aplicação funcionando, não um erro;
 *   - a identidade que a aplicação usaria **nunca foi verificada** sem
 *     privilégio (bloqueio B-01): a prova de menor privilégio de hoje depende
 *     de terminal não elevado, que é um token restrito, não uma conta;
 *   - **não houve ensaio de corte** com congelamento, reconciliação e plano de
 *     retorno.
 *
 * É a terceira versão do CORTE FALSO, e a pior: as duas primeiras quebravam
 * visivelmente (persistência no lugar errado; consulta em objeto inexistente).
 * Esta não quebra — ela **perde os dados em silêncio** e parece sucesso.
 *
 * Por isso estas precondições não são deriváveis do código: nenhuma varredura
 * prova que um backup foi conferido ou que um DBA criou uma conta. Elas saem
 * daqui quando **alguém verificou**, com a evidência registrada em
 * `docs/producao/MATRIZ_GATES_PRODUCAO.md`.
 */
export const PRECONDICOES_OPERACIONAIS_PENDENTES = [
  "migracao-de-dados-sqljs-para-sqlserver-ensaiada-e-reconciliada (PRD-03)",
  "identidade-dedicada-de-runtime-verificada-sem-privilegio (PRD-09, bloqueio B-01)",
  "ensaio-de-corte-com-congelamento-reconciliacao-e-rollback (PRD-03, PRD-17)"
] as const;

/** Lotes do plano de conversão (ver `PLANO_ALINHAMENTO_FUNDAMENTACAO.md`). */
export const LOTES_DO_CORTE = {
  A: ["audit_logs", "incidents", "query_history"],
  B: ["users", "sessions"],
  C: ["feedback", "suggestions", "rule_versions"],
  D: ["saneamento_*"],
  E: ["curated.*"]
} as const;

export type ProntidaoCorte = {
  pronto: boolean;
  /** Consumidores que ainda falam a API SINCRONA do sql.js. */
  pendentes: readonly string[];
  /** Consumidores cujo SQL ainda e dialeto SQLite (nao roda no SQL Server). */
  naoPortaveis: readonly string[];
  /** Precondicoes que NENHUMA varredura de codigo pode provar. */
  operacionais: readonly string[];
  motivo: string;
};

/** Avalia a prontidão. PURA — testável sem servidor. */
export function avaliarProntidaoCorte(
  pendentes: readonly string[] = CONSUMIDORES_SINCRONOS_PENDENTES,
  naoPortaveis: readonly string[] = CONSUMIDORES_COM_SQL_NAO_PORTAVEL,
  operacionais: readonly string[] = PRECONDICOES_OPERACIONAIS_PENDENTES
): ProntidaoCorte {
  if (pendentes.length === 0 && naoPortaveis.length === 0 && operacionais.length === 0) {
    return {
      pronto: true,
      pendentes: [],
      naoPortaveis: [],
      operacionais: [],
      motivo:
        "Codigo convertido, SQL portavel e precondicoes operacionais verificadas."
    };
  }

  const motivos: string[] = [];
  if (pendentes.length > 0) {
    motivos.push(
      `${pendentes.length} consumidor(es) ainda usam o sql.js de forma SINCRONA e nao seriam ` +
        "afetados pela troca de provider. Ativar 'sqlserver' agora criaria um corte FALSO: o " +
        `anuncio mudaria, a persistencia nao. Pendentes: ${pendentes.join(", ")}.`
    );
  }
  if (naoPortaveis.length > 0) {
    motivos.push(
      `${naoPortaveis.length} consumidor(es) ainda escrevem SQL no dialeto do SQLite (tabela sem ` +
        "schema, last_insert_rowid, LIMIT). Converter a FORMA nao torna a consulta executavel: no " +
        "SQL Server elas falhariam por objeto inexistente. Nao portaveis: " +
        `${naoPortaveis.join(", ")}.`
    );
  }
  if (operacionais.length > 0) {
    motivos.push(
      "CORTE FALSO, terceira forma: o CODIGO esta convertido, mas faltam precondicoes que nenhuma " +
        "varredura prova. Ativar " +
        "'sqlserver' agora subiria a aplicacao com usuarios, sessoes, trilha e historico VAZIOS, " +
        "porque os dados continuam no data/app.sqlite — e isso NAO quebra, parece sucesso. " +
        `Pendentes: ${operacionais.join("; ")}.`
    );
  }
  return { pronto: false, pendentes, naoPortaveis, operacionais, motivo: motivos.join(" ") };
}

/**
 * Mensagem de bloqueio do startup. Não lança aqui: `startupChecks` decide, para
 * manter a política de falha segura concentrada em um só lugar.
 */
export function mensagemBloqueioCorte(): string {
  const r = avaliarProntidaoCorte();
  return (
    `APP_PERSISTENCE_PROVIDER=sqlserver RECUSADO (SQLSERVER_CUTOVER_NOT_READY). ${r.motivo} ` +
    "Converta os consumidores em lotes (ver LOTES_DO_CORTE e a Fase 12 do plano), " +
    "com contract tests e shadow read, antes de ativar o provider."
  );
}
