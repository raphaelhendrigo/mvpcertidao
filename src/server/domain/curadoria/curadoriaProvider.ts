/**
 * ACESSO À PERSISTÊNCIA DA CURADORIA.
 *
 * POR QUE ESTE MÓDULO EXISTE, em vez do acesso síncrono ao sql.js que o resto
 * do MVP usa:
 *
 * (Nota: este arquivo evita citar o nome daquela função de propósito. O teste
 * arquitetural de `cutoverReadiness` procura o identificador por TEXTO em todo
 * `src/server` fora da camada de persistência, e uma menção em comentário seria
 * contada como um consumidor síncrono novo. A detecção textual é grosseira, mas
 * é o que torna impossível acrescentar um consumidor sem registrá-lo.)
 *
 * O repositório da curadoria fala T-SQL (ROWVERSION, `OUTPUT`, `SYSUTCDATETIME`,
 * `CONVERT(BINARY(8), ?, 1)`, `OFFSET/FETCH`). Nada disso roda em sql.js. A
 * única implementação viva do contrato assíncrono `PersistenceProvider` é
 * `SqlServerPersistenceProvider`. Logo a curadoria precisa de SQL Server, e o
 * runtime do MVP ainda usa sql.js.
 *
 * A saída NÃO é enfraquecer a guarda do corte. `cutoverReadiness` recusa
 * `APP_PERSISTENCE_PROVIDER=sqlserver` porque, com 9 consumidores síncronos
 * pendentes, o servidor anunciaria um corte que não aconteceu. Isso continua
 * valendo, e este módulo não toca nesse flag.
 *
 * Em vez disso, a curadoria abre a SUA PRÓPRIA conexão, atrás de
 * `CURADORIA_ENABLED` (padrão `false`). Ligar esse flag diz "este módulo usa o
 * banco próprio em SQL Server", e não "a persistência do MVP migrou".
 *
 * Quando indisponível, a resposta é um ESTADO TIPADO, não um erro genérico. A
 * §6 exige distinguir fila vazia de fonte indisponível, e a §11 exige que a tela
 * diferencie "nenhum caso encontrado" de "não foi possível carregar".
 */

import { env } from "../../config/env";
import type { PersistenceProvider } from "../../db/appDb/persistenceProvider";
import { createSqlServerProvider } from "../../db/appDb/sqlServerProvider";
import { logger } from "../../utils/logger";
import { estadoPiloto } from "../../config/pilotoReal";
import { obterSnapshotAtivo } from "../pilotoReal/pilotoRepository";

export type DisponibilidadeCuradoria =
  | { disponivel: true; provider: PersistenceProvider }
  | { disponivel: false; codigo: CodigoIndisponibilidade; mensagem: string };

export type CodigoIndisponibilidade = "CURADORIA_DESABILITADA" | "CURADORIA_SEM_BANCO" | "PILOTO_SNAPSHOT_DIVERGENTE";

/**
 * Mensagem para o operador. Deliberadamente SEM host, instância ou login: a
 * política de `AppError` proíbe topologia na resposta HTTP.
 */
const MENSAGEM_DESABILITADA =
  "O modulo de curadoria esta desabilitado nesta instalacao (CURADORIA_ENABLED). " +
  "Isto nao e uma falha: e uma configuracao.";

const MENSAGEM_SEM_BANCO =
  "O modulo de curadoria esta habilitado, mas o banco proprio nao respondeu. " +
  "Nenhum caso pode ser lido ou decidido agora. Procure o suporte tecnico.";

let cache: PersistenceProvider | null = null;

/**
 * Obtém o provider da curadoria.
 *
 * Falha de conexão NÃO lança: devolve o estado tipado. Uma exceção aqui viraria
 * 500 genérico, e a tela mostraria "erro" onde a verdade é "o módulo não está
 * disponível" — exatamente a confusão que a §6 manda evitar.
 */
export async function obterProviderCuradoria(): Promise<DisponibilidadeCuradoria> {
  if (!env.CURADORIA_ENABLED) {
    return { disponivel: false, codigo: "CURADORIA_DESABILITADA", mensagem: MENSAGEM_DESABILITADA };
  }

  if (cache) return { disponivel: true, provider: cache };

  try {
    const provider = await createSqlServerProvider();
    const recusa = await conferirSnapshotDoPiloto(provider);
    if (recusa) {
      await provider.close();
      logger.error(`[piloto-real] banco do piloto RECUSADO: ${recusa}`);
      return {
        disponivel: false,
        codigo: "PILOTO_SNAPSHOT_DIVERGENTE",
        mensagem:
          "O banco do piloto nao corresponde ao snapshot declarado no manifesto da release. Nenhum caso pode " +
          "ser lido ou decidido ate a equipe tecnica conferir o ambiente."
      };
    }
    cache = provider;
    return { disponivel: true, provider: cache };
  } catch (erro) {
    // Log COM detalhe (o logger redige documentos sensiveis), resposta SEM.
    logger.error(
      `Curadoria habilitada mas sem banco proprio: ${erro instanceof Error ? erro.message : String(erro)}`
    );
    cache = null;
    return { disponivel: false, codigo: "CURADORIA_SEM_BANCO", mensagem: MENSAGEM_SEM_BANCO };
  }
}

/**
 * PILOTO: o banco conectado tem de trazer o MESMO snapshot do manifesto (id,
 * hash do inventario aplicavel e instante de corte). Um banco de piloto
 * reconstruido de outro snapshot, ou adulterado, responde como indisponivel —
 * falha fechada, e nao uma fila que parece normal. Devolve o motivo da recusa
 * (sem dado) ou `null`.
 */
async function conferirSnapshotDoPiloto(provider: PersistenceProvider): Promise<string | null> {
  const { ativo, manifesto } = estadoPiloto();
  if (!ativo) return null;
  if (!manifesto) return "piloto ativo sem manifesto";
  const snap = await obterSnapshotAtivo(provider);
  if (!snap) return "sem snapshot ATIVO registrado";
  if (snap.snapshotId !== manifesto.snapshotId) return "snapshotId difere do manifesto";
  if (snap.inventarioHashAplicavel !== manifesto.inventarioHashAplicavel) return "hash do inventario difere do manifesto";
  if (Date.parse(snap.dataCorteDados) !== Date.parse(manifesto.snapshotDataCorte)) return "data de corte difere do manifesto";
  return null;
}

/** Libera o provider em cache (desligamento e testes). */
export async function fecharProviderCuradoria(): Promise<void> {
  const atual = cache;
  cache = null;
  if (atual) await atual.close();
}
