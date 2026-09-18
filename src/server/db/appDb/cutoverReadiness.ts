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
  "src/server/app.ts",
  "src/server/audit/auditRepository.ts",
  "src/server/auth/authService.ts",
  "src/server/domain/repositories/dashboardRepository.ts",
  "src/server/domain/saneamento/saneamentoRepository.ts",
  "src/server/domain/services/cnpjClassificationService.ts",
  "src/server/domain/services/feedbackService.ts",
  "src/server/routes/adminRoutes.ts"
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
export const CONSUMIDORES_CONVERTIDOS = ["src/server/routes/healthRoutes.ts"] as const;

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
  pendentes: readonly string[];
  motivo: string;
};

/** Avalia a prontidão. PURA — testável sem servidor. */
export function avaliarProntidaoCorte(
  pendentes: readonly string[] = CONSUMIDORES_SINCRONOS_PENDENTES
): ProntidaoCorte {
  if (pendentes.length === 0) {
    return { pronto: true, pendentes: [], motivo: "Nenhum consumidor sincrono pendente." };
  }
  return {
    pronto: false,
    pendentes,
    motivo:
      `${pendentes.length} consumidor(es) ainda usam o sql.js de forma SINCRONA e nao seriam ` +
      "afetados pela troca de provider. Ativar 'sqlserver' agora criaria um corte FALSO: o " +
      `anuncio mudaria, a persistencia nao. Pendentes: ${pendentes.join(", ")}.`
  };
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
