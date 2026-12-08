/**
 * PERSISTÊNCIA DA CURADORIA (§10.4 do prompt de evolução).
 *
 * Escrito contra o contrato ASSÍNCRONO `PersistenceProvider` (ADR-020), que já
 * tem implementação viva em `SqlServerPersistenceProvider`. Consequência
 * deliberada: este módulo NÃO entra em `CONSUMIDORES_SINCRONOS_PENDENTES`, ou
 * seja, não aumenta a dívida que bloqueia o corte de provider.
 *
 * PLACEHOLDERS: o provider usa `?` POSICIONAL e converte para `@mvpPn` em
 * `toNamedParameters`. Escrever `@p0` à mão não funciona — o provider contaria
 * zero parâmetros e recusaria a chamada com `APP_DB_PARAM_MISMATCH`. Como `?` é
 * posicional, um mesmo valor usado duas vezes na consulta é passado duas vezes
 * na lista.
 *
 * Quatro mecanismos de concorrência, e o motivo de cada um:
 *
 *   1. RESERVA por UPDATE condicional com OUTPUT. Dois revisores clicando
 *      "assumir" ao mesmo tempo: o primeiro UPDATE encontra a linha livre, o
 *      segundo encontra zero linhas. Sem lock explícito e sem `SELECT` antes do
 *      `UPDATE` — a checagem e a escrita são o mesmo statement.
 *
 *   2. CONCORRÊNCIA OTIMISTA por `rowversion`. A decisão declara qual versão do
 *      caso o revisor tinha na tela. Se a linha mudou desde então, o UPDATE não
 *      casa e a operação devolve conflito em vez de sobrescrever.
 *
 *      O token trafega como a STRING HEXADECIMAL do rowversion ('0x0000...'),
 *      convertida no banco por `CONVERT(BINARY(8), ?, 1)`. Nunca vira número:
 *      um rowversion de 8 bytes não cabe em `number` sem perder precisão, e a
 *      §8 exige token opaco. Isso também mantém o valor dentro de `SqlParam`.
 *
 *   3. IDEMPOTÊNCIA por chave + hash do payload. Mesma chave e mesmo payload
 *      devolve o resultado original (o revisor clicou duas vezes, ou a rede caiu
 *      depois de o servidor confirmar). Mesma chave com payload diferente é
 *      CONFLITO — senão uma chave reaproveitada mascararia uma decisão distinta.
 *
 *   4. TRANSAÇÃO ÚNICA para decisão + transição + proposta + evento de
 *      auditoria. Nenhum desses quatro pode existir sem os outros.
 *
 * NENHUM caminho aqui toca a base institucional `etcm`. Todas as tabelas são do
 * banco próprio, nos schemas `dq` e `audit`.
 */

import { createHash } from "node:crypto";
import type { PersistenceProvider, SqlParam } from "../../db/appDb/persistenceProvider";
import { validarDecisao, type EntradaDecisao, type RodadaDecisao } from "./decisoes";
import { avaliarTransicao, type EstadoCaso, type MotivoTransicao } from "./estadosCaso";
import type { FilaCuradoria } from "./politicaDuplaRevisao";

/**
 * Token opaco de versão. É a representação hexadecimal do `rowversion`.
 * O cliente devolve exatamente o que recebeu; ninguém interpreta o conteúdo.
 */
export type TokenVersao = string;

const PADRAO_TOKEN_VERSAO = /^0x[0-9A-Fa-f]{16}$/;

export function ehTokenVersaoValido(token: string): boolean {
  return PADRAO_TOKEN_VERSAO.test(token);
}

/** Expressão que lê o rowversion como token opaco. Usada em todo SELECT de caso. */
const VERSAO_COMO_TOKEN = "CONVERT(VARCHAR(34), CAST(versao AS BINARY(8)), 1)";

/**
 * Executa uma ESCRITA que devolve linhas (`UPDATE ... OUTPUT`).
 *
 * POR QUE ISTO EXISTE: o contrato `PersistenceProvider` não tem método de
 * "escrita que retorna linhas". O caminho óbvio seria `provider.all(...)`, mas
 * `all` é uma LEITURA e, no `SqlServerPersistenceProvider`, passa por
 * `executeRead` — que **reexecuta automaticamente** em erro transitório. Um
 * `UPDATE` reexecutado assim poderia aplicar a reserva ou a transição duas
 * vezes, que é exatamente o risco que `run` evita ao nunca ter retry.
 *
 * Dentro de uma transação o provider usa `tentativas = 1`, então envolver a
 * escrita numa transação desliga o retry e ainda a torna atômica. É a forma
 * correta de obter `OUTPUT` sem abrir uma brecha de repetição.
 */
async function escritaComRetorno<T extends Record<string, unknown>>(
  provider: PersistenceProvider,
  sql: string,
  params: SqlParam[]
): Promise<T[]> {
  return provider.transaction(async (tx) => tx.all<T>(sql, params));
}

export type CasoCuradoria = {
  id: string;
  codigoPublico: string;
  assunto: string;
  fila: FilaCuradoria;
  estado: EstadoCaso;
  prioridade: number;
  motivoPrioridade: string;
  exigeDoisUsuarios: boolean;
  afetaCertidao: boolean;
  runId: string | null;
  snapshotId: string | null;
  reservadoPor: number | null;
  reservadoAte: string | null;
  versao: TokenVersao;
  criadoEm: string;
  atualizadoEm: string;
};

function mapearCaso(row: Record<string, unknown>): CasoCuradoria {
  return {
    id: String(row.id),
    codigoPublico: String(row.codigo_publico),
    assunto: String(row.assunto),
    fila: String(row.fila) as FilaCuradoria,
    estado: String(row.estado) as EstadoCaso,
    prioridade: Number(row.prioridade ?? 0),
    motivoPrioridade: String(row.motivo_prioridade ?? ""),
    exigeDoisUsuarios: Boolean(row.exige_dois_usuarios),
    afetaCertidao: Boolean(row.afeta_certidao),
    runId: row.run_id === null || row.run_id === undefined ? null : String(row.run_id),
    snapshotId: row.snapshot_id === null || row.snapshot_id === undefined ? null : String(row.snapshot_id),
    reservadoPor:
      row.reservado_por === null || row.reservado_por === undefined ? null : Number(row.reservado_por),
    reservadoAte:
      row.reservado_ate === null || row.reservado_ate === undefined ? null : String(row.reservado_ate),
    versao: String(row.versao),
    criadoEm: String(row.criado_em),
    atualizadoEm: String(row.atualizado_em)
  };
}

const COLUNAS_CASO =
  `id, codigo_publico, assunto, fila, estado, prioridade, motivo_prioridade, exige_dois_usuarios, ` +
  `afeta_certidao, run_id, snapshot_id, reservado_por, reservado_ate, criado_em, atualizado_em, ` +
  `${VERSAO_COMO_TOKEN} AS versao`;

// ---------------------------------------------------------------------------
// Detecção — o robô registra candidatos, e só isso
// ---------------------------------------------------------------------------

export type CasoDetectado = {
  codigoPublico: string;
  assunto: string;
  fila: FilaCuradoria;
  prioridade: number;
  motivoPrioridade: string;
  exigeDoisUsuarios: boolean;
  afetaCertidao: boolean;
  runId: string | null;
  snapshotId: string | null;
  /** Impressão digital do achado: a mesma evidência reencontra o mesmo caso. */
  fingerprint: string;
  observacoesRobo?: string | null;
};

/**
 * Registra um caso detectado. IDEMPOTENTE por `fingerprint`: reexecutar a
 * detecção não cria fila duplicada (§8).
 *
 * O caso nasce em `NOVO` e sem decisão. O robô não aprova nada (§6).
 *
 * O `fingerprint` aparece DUAS vezes na lista de parâmetros porque `?` é
 * posicional: uma vez no `IF NOT EXISTS`, outra no `VALUES`.
 */
export async function registrarCasoDetectado(
  provider: PersistenceProvider,
  caso: CasoDetectado
): Promise<void> {
  await provider.runIdempotent(
    `IF NOT EXISTS (SELECT 1 FROM dq.curadoria_casos WHERE fingerprint = ?)
     INSERT INTO dq.curadoria_casos
       (codigo_publico, assunto, fila, estado, prioridade, motivo_prioridade,
        exige_dois_usuarios, afeta_certidao, run_id, snapshot_id, fingerprint, observacoes_robo)
     VALUES (?, ?, ?, N'NOVO', ?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      caso.fingerprint,
      caso.codigoPublico,
      caso.assunto,
      caso.fila,
      caso.prioridade,
      caso.motivoPrioridade,
      caso.exigeDoisUsuarios,
      caso.afetaCertidao,
      caso.runId,
      caso.snapshotId,
      caso.fingerprint,
      caso.observacoesRobo ?? null
    ],
    {
      kind: "unique-constraint",
      constraint: "UQ_dq_curadoria_casos_fp"
    }
  );
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export async function obterCaso(
  provider: PersistenceProvider,
  casoId: string
): Promise<CasoCuradoria | null> {
  const row = await provider.get<Record<string, unknown>>(
    `SELECT ${COLUNAS_CASO} FROM dq.curadoria_casos WHERE id = ?;`,
    [casoId]
  );
  return row ? mapearCaso(row) : null;
}

export type FiltroFila = {
  fila: FilaCuradoria;
  estados?: readonly EstadoCaso[];
  reservadoPor?: number | null;
  pagina: number;
  tamanhoPagina: number;
};

/**
 * §11 exige paginação REAL no servidor, com total explícito. Uma amostra dos 20
 * primeiros apresentada como "a fila" foi um dos problemas apontados.
 */
export const TAMANHO_MAXIMO_PAGINA = 100;

export type PaginaFila = {
  itens: CasoCuradoria[];
  total: number;
  pagina: number;
  tamanhoPagina: number;
  /** O total foi limitado por teto de contagem? A UI precisa saber. */
  totalExato: boolean;
};

export async function listarFila(
  provider: PersistenceProvider,
  filtro: FiltroFila
): Promise<PaginaFila> {
  const tamanho = Math.min(Math.max(1, filtro.tamanhoPagina), TAMANHO_MAXIMO_PAGINA);
  const pagina = Math.max(1, filtro.pagina);
  const offset = (pagina - 1) * tamanho;

  const condicoes: string[] = ["fila = ?"];
  const params: SqlParam[] = [filtro.fila];

  if (filtro.estados && filtro.estados.length > 0) {
    condicoes.push(`estado IN (${filtro.estados.map(() => "?").join(", ")})`);
    params.push(...filtro.estados);
  }

  if (filtro.reservadoPor !== undefined && filtro.reservadoPor !== null) {
    condicoes.push("reservado_por = ?");
    params.push(filtro.reservadoPor);
  }

  const where = condicoes.join(" AND ");

  const totalRow = await provider.get<{ total: number }>(
    `SELECT COUNT(*) AS total FROM dq.curadoria_casos WHERE ${where};`,
    params
  );

  const itens = await provider.all<Record<string, unknown>>(
    `SELECT ${COLUNAS_CASO} FROM dq.curadoria_casos WHERE ${where}
     ORDER BY prioridade DESC, criado_em ASC, id ASC
     OFFSET ? ROWS FETCH NEXT ? ROWS ONLY;`,
    [...params, offset, tamanho]
  );

  return {
    itens: itens.map(mapearCaso),
    total: Number(totalRow?.total ?? 0),
    pagina,
    tamanhoPagina: tamanho,
    totalExato: true
  };
}

// ---------------------------------------------------------------------------
// Reserva de tarefa
// ---------------------------------------------------------------------------

export type ResultadoReserva =
  | { reservado: true; casoId: string; versao: TokenVersao; reservadoAte: string }
  | { reservado: false; codigo: "JA_RESERVADO" | "ESTADO_INCOMPATIVEL"; mensagem: string };

/**
 * Estados a partir dos quais um caso pode ser assumido.
 *
 * `AGUARDANDO_CONFERENCIA` e `DIVERGENTE` estão aqui porque a segunda revisão e
 * a adjudicação TAMBÉM precisam de reserva — sem isso, duas pessoas conferem o
 * mesmo caso ao mesmo tempo. Quem NÃO pode assumi-los é quem já decidiu, e essa
 * checagem é do serviço (`assumirCaso`), que conhece o histórico de decisões.
 */
const ESTADOS_ASSUMIVEIS: readonly EstadoCaso[] = [
  "NOVO",
  "REABERTO",
  "AGUARDANDO_EVIDENCIA",
  "AGUARDANDO_CONFERENCIA",
  "DIVERGENTE"
];

/**
 * Estados que a reserva converte em `EM_ANALISE`.
 *
 * Assumir um caso que aguarda conferência NÃO pode rebaixá-lo para
 * `EM_ANALISE`: isso apagaria o fato de que já existe uma primeira decisão, e a
 * rodada seguinte seria calculada como se fosse a primeira — destruindo a dupla
 * revisão. Nesses casos a reserva muda o dono e preserva o estado.
 */
const ESTADOS_QUE_VIRAM_EM_ANALISE: readonly EstadoCaso[] = ["NOVO", "REABERTO", "AGUARDANDO_EVIDENCIA"];

/**
 * Assume o caso de forma ATÔMICA.
 *
 * A condição `reservado_por IS NULL OR reservado_ate < SYSUTCDATETIME()` faz a
 * reserva expirada ser reaproveitável sem job de limpeza: quem abandonou a
 * tarefa não trava a fila.
 *
 * Zero linhas afetadas significa que outra pessoa ganhou a corrida, ou que o
 * estado mudou. As duas situações são reportadas de forma distinta — a §6 exige
 * que estados diferentes não sejam representados pelo mesmo desfecho.
 */
export async function reservarCaso(
  provider: PersistenceProvider,
  casoId: string,
  usuarioId: number,
  duracaoMinutos: number
): Promise<ResultadoReserva> {
  const linhas = await escritaComRetorno<Record<string, unknown>>(
    provider,
    `UPDATE dq.curadoria_casos
     SET reservado_por = ?,
         reservado_ate = DATEADD(MINUTE, ?, SYSUTCDATETIME()),
         reserva_heartbeat = SYSUTCDATETIME(),
         estado = CASE WHEN estado IN (${ESTADOS_QUE_VIRAM_EM_ANALISE.map(() => "?").join(", ")})
                       THEN N'EM_ANALISE' ELSE estado END,
         atualizado_em = SYSUTCDATETIME()
     OUTPUT inserted.id AS id,
            CONVERT(VARCHAR(34), CAST(inserted.versao AS BINARY(8)), 1) AS versao,
            CONVERT(VARCHAR(33), inserted.reservado_ate, 126) AS reservado_ate
     WHERE id = ?
       AND estado IN (${ESTADOS_ASSUMIVEIS.map(() => "?").join(", ")})
       AND (reservado_por IS NULL OR reservado_ate < SYSUTCDATETIME());`,
    [usuarioId, duracaoMinutos, ...ESTADOS_QUE_VIRAM_EM_ANALISE, casoId, ...ESTADOS_ASSUMIVEIS]
  );

  if (linhas.length > 0) {
    const linha = linhas[0];
    return {
      reservado: true,
      casoId: String(linha.id),
      versao: String(linha.versao),
      reservadoAte: String(linha.reservado_ate)
    };
  }

  // Descobrir POR QUE falhou, para dar ao operador a mensagem certa.
  const atual = await obterCaso(provider, casoId);
  if (atual && !ESTADOS_ASSUMIVEIS.includes(atual.estado)) {
    return {
      reservado: false,
      codigo: "ESTADO_INCOMPATIVEL",
      mensagem: `O caso esta em ${atual.estado} e nao pode ser assumido agora.`
    };
  }
  return {
    reservado: false,
    codigo: "JA_RESERVADO",
    mensagem: "Outro usuario assumiu este caso primeiro."
  };
}

/** Renova a reserva de quem está com a tela aberta. Só o dono renova. */
export async function renovarReserva(
  provider: PersistenceProvider,
  casoId: string,
  usuarioId: number,
  duracaoMinutos: number
): Promise<boolean> {
  const linhas = await escritaComRetorno<{ id: string }>(
    provider,
    `UPDATE dq.curadoria_casos
     SET reserva_heartbeat = SYSUTCDATETIME(),
         reservado_ate = DATEADD(MINUTE, ?, SYSUTCDATETIME())
     OUTPUT inserted.id AS id
     WHERE id = ? AND reservado_por = ? AND reservado_ate >= SYSUTCDATETIME();`,
    [duracaoMinutos, casoId, usuarioId]
  );
  return linhas.length > 0;
}

/**
 * Libera a reserva e devolve o caso à fila.
 *
 * Só volta a `NOVO` quem estava em `EM_ANALISE`. Um caso reservado em
 * `AGUARDANDO_CONFERENCIA` perde apenas o dono: rebaixá-lo para `NOVO` apagaria
 * o fato de já existir uma primeira decisão, e a próxima rodada seria calculada
 * como se fosse a primeira.
 */
export async function liberarReserva(
  provider: PersistenceProvider,
  casoId: string,
  usuarioId: number
): Promise<boolean> {
  const linhas = await escritaComRetorno<{ id: string }>(
    provider,
    `UPDATE dq.curadoria_casos
     SET reservado_por = NULL, reservado_ate = NULL, reserva_heartbeat = NULL,
         estado = CASE WHEN estado = N'EM_ANALISE' THEN N'NOVO' ELSE estado END,
         atualizado_em = SYSUTCDATETIME()
     OUTPUT inserted.id AS id
     WHERE id = ? AND reservado_por = ?;`,
    [casoId, usuarioId]
  );
  return linhas.length > 0;
}

// ---------------------------------------------------------------------------
// Idempotência
// ---------------------------------------------------------------------------

/**
 * Serialização CANÔNICA: chaves de objeto em ordem alfabética, em qualquer
 * profundidade.
 *
 * POR QUE NÃO `JSON.stringify` DIRETO: ele preserva a ordem de inserção das
 * chaves. O payload da decisão é montado a partir de um spread do corpo da
 * requisição, então uma reordenação inocente de campos — na rota, no DTO ou num
 * refactor — mudaria o hash do MESMO conteúdo. O efeito não seria um erro
 * visível: seria um reenvio legítimo classificado como `IDEMPOTENCIA_CONFLITO`,
 * dizendo ao revisor que ele usou a mesma chave para uma decisão diferente.
 */
export function canonicalizar(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(canonicalizar);
  if (valor && typeof valor === "object") {
    const origem = valor as Record<string, unknown>;
    const ordenado: Record<string, unknown> = {};
    for (const chave of Object.keys(origem).sort()) {
      // `undefined` some no JSON; normalizar para `null` evita que a presenca
      // ou ausencia do campo mude o hash de formas diferentes.
      ordenado[chave] = origem[chave] === undefined ? null : canonicalizar(origem[chave]);
    }
    return ordenado;
  }
  return valor;
}

export function hashPayload(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(canonicalizar(payload)) ?? "null", "utf8").digest("hex");
}

export type EstadoIdempotencia =
  | { situacao: "NOVA" }
  | { situacao: "REPETIDA"; resultadoJson: string | null }
  | { situacao: "CONFLITO"; mensagem: string };

/**
 * Consulta a chave de idempotência ANTES de executar a operação.
 *
 * A distinção entre REPETIDA e CONFLITO é o ponto: repetir a mesma requisição
 * tem de devolver o resultado original; reusar a chave com outro conteúdo tem de
 * falhar, senão uma decisão diferente seria silenciosamente descartada.
 */
export async function avaliarIdempotencia(
  provider: PersistenceProvider,
  chave: string,
  payloadHash: string
): Promise<EstadoIdempotencia> {
  const row = await provider.get<Record<string, unknown>>(
    `SELECT payload_hash, resultado_json FROM dq.curadoria_idempotencia WHERE chave = ?;`,
    [chave]
  );
  if (!row) return { situacao: "NOVA" };
  if (String(row.payload_hash) !== payloadHash) {
    return {
      situacao: "CONFLITO",
      mensagem:
        "A chave de idempotencia ja foi usada com um conteudo diferente. " +
        "Gere uma chave nova para uma decisao diferente."
    };
  }
  return {
    situacao: "REPETIDA",
    resultadoJson:
      row.resultado_json === null || row.resultado_json === undefined ? null : String(row.resultado_json)
  };
}

// ---------------------------------------------------------------------------
// Registro de decisão — decisão + transição + proposta + evento, atomicamente
// ---------------------------------------------------------------------------

export type PropostaEntrada = {
  campo: string;
  valorOriginalMascarado: string | null;
  valorOriginalHash: string | null;
  valorPropostoMascarado: string | null;
  valorPropostoHash: string | null;
  origem: "ROBO" | "REVISOR" | "ADJUDICACAO";
};

export type RegistroDecisao = {
  casoId: string;
  /** Vem da SESSÃO autenticada. Nunca do corpo da requisição (§6). */
  autorUsuarioId: number;
  rodada: RodadaDecisao;
  decisao: EntradaDecisao;
  /** Token opaco que o revisor tinha na tela. */
  versaoCasoVista: TokenVersao;
  estadoAlvo: EstadoCaso;
  motivoTransicao: MotivoTransicao;
  proposta?: PropostaEntrada | null;
  versaoProposta?: string | null;
  idempotencyKey: string;
  correlacao?: string | null;
};

export type ResultadoRegistroDecisao =
  | { registrado: true; casoId: string; estadoAnterior: EstadoCaso; estadoNovo: EstadoCaso; versao: TokenVersao }
  | { registrado: false; codigo: CodigoRecusaRegistro; mensagem: string };

export type CodigoRecusaRegistro =
  | "CASO_INEXISTENTE"
  | "TOKEN_VERSAO_INVALIDO"
  | "CONFLITO_VERSAO"
  | "DECISAO_INVALIDA"
  | "TRANSICAO_INVALIDA"
  | "IDEMPOTENCIA_CONFLITO";

/** Erro interno usado para abortar a transação em conflito de versão. */
export class ConflitoVersaoError extends Error {
  constructor() {
    super("CONFLITO_VERSAO");
    this.name = "ConflitoVersaoError";
  }
}

/**
 * Persiste uma decisão humana.
 *
 * Revalida decisão e transição aqui de propósito: a rota já validou, mas um bug
 * de chamador não pode conseguir gravar um estado impossível. Defesa em
 * profundidade — o mesmo princípio que levou a `0002` a colocar a segregação de
 * função também em stored procedure.
 */
/**
 * Hash do PEDIDO de decisao, para a chave de idempotencia.
 *
 * ESCOPO DELIBERADO: ator + caso + o que o CLIENTE enviou. Nada derivado do
 * servidor entra aqui.
 *
 * POR QUE ISSO IMPORTA (o erro que esta funcao corrige): a versao anterior
 * incluia `rodada` e `estadoAlvo` no hash. Os dois sao DERIVADOS do estado do
 * caso no instante da chamada. No reenvio apos uma resposta perdida, o caso ja
 * avancou - entao o servidor recalculava outra rodada e outro estado alvo, o
 * hash dava diferente, e a MESMA requisicao era classificada como
 * `IDEMPOTENCIA_CONFLITO`: "voce usou a mesma chave para uma decisao
 * diferente". Era a acusacao exatamente oposta ao que acontecera.
 */
export function hashPedidoDecisao(pedido: {
  casoId: string;
  autorUsuarioId: number;
  decisao: EntradaDecisao;
  proposta?: PropostaEntrada | null;
}): string {
  return hashPayload({
    casoId: pedido.casoId,
    autor: pedido.autorUsuarioId,
    resultado: pedido.decisao.resultado,
    relacao: pedido.decisao.relacao ?? null,
    justificativa: pedido.decisao.justificativa ?? null,
    evidencias: [...pedido.decisao.evidenciasVistas],
    propoeValor: pedido.decisao.propoeValor,
    contradizEvidencia: pedido.decisao.contradizEvidencia ?? false,
    proposta: pedido.proposta ?? null
  });
}

/**
 * A requisicao ja foi executada? Devolve o desfecho original, ou `null` se for
 * nova.
 *
 * Existe como funcao PROPRIA porque o servico precisa consulta-la ANTES de
 * autorizar. Sem isso, o reenvio de uma primeira decisao ja gravada bate na
 * segregacao de funcoes - o caso agora esta em `AGUARDANDO_CONFERENCIA`, e quem
 * reenvia e justamente o autor da primeira decisao, que nao pode conferir. O
 * revisor recebia `SEGREGACAO_FUNCOES` e concluia que a decisao nao fora
 * registrada. Encontrado pelo teste de fluxo HTTP, nao pelo teste de
 * repositorio: o repositorio sozinho nunca ve a checagem de autorizacao.
 */
export async function reproduzirDecisaoIdempotente(
  provider: PersistenceProvider,
  pedido: {
    casoId: string;
    autorUsuarioId: number;
    decisao: EntradaDecisao;
    proposta?: PropostaEntrada | null;
    idempotencyKey: string;
    versaoCasoVista: TokenVersao;
  }
): Promise<ResultadoRegistroDecisao | null> {
  const hash = hashPedidoDecisao(pedido);
  const idem = await avaliarIdempotencia(provider, pedido.idempotencyKey, hash);
  if (idem.situacao === "NOVA") return null;
  if (idem.situacao === "CONFLITO") {
    return { registrado: false, codigo: "IDEMPOTENCIA_CONFLITO", mensagem: idem.mensagem };
  }
  return reproduzirDesfecho(
    provider,
    { ...pedido, rodada: "PRIMEIRA", estadoAlvo: "NOVO", motivoTransicao: "REGISTRAR_DECISAO" } as RegistroDecisao,
    idem.resultadoJson
  );
}

export async function registrarDecisao(
  provider: PersistenceProvider,
  registro: RegistroDecisao
): Promise<ResultadoRegistroDecisao> {
  if (!ehTokenVersaoValido(registro.versaoCasoVista)) {
    return {
      registrado: false,
      codigo: "TOKEN_VERSAO_INVALIDO",
      mensagem: "O token de versao do caso nao tem o formato esperado. Recarregue o caso."
    };
  }

  const validacao = validarDecisao(registro.decisao);
  if (!validacao.valida) {
    return { registrado: false, codigo: "DECISAO_INVALIDA", mensagem: validacao.mensagem };
  }

  const payloadHash = hashPedidoDecisao(registro);

  /**
   * A IDEMPOTÊNCIA É CONSULTADA ANTES DAS GUARDAS DE ESTADO E DE VERSÃO.
   *
   * POR QUE A ORDEM IMPORTA: o cenário que a idempotência existe para resolver
   * é o da resposta perdida DEPOIS do commit. Nesse cenário o caso já avançou
   * (`EM_ANALISE` -> `AGUARDANDO_CONFERENCIA`) e o `rowversion` já é outro.
   * Com as guardas na frente, o reenvio batia em `TRANSICAO_INVALIDA` (ou em
   * `CONFLITO_VERSAO`) e o revisor concluía que a decisão não fora registrada —
   * quando ela estava gravada. A chave de idempotência é justamente a prova de
   * que a operação é a MESMA; consultá-la depois de recusar é consultá-la tarde
   * demais.
   */
  const idem = await avaliarIdempotencia(provider, registro.idempotencyKey, payloadHash);
  if (idem.situacao === "CONFLITO") {
    return { registrado: false, codigo: "IDEMPOTENCIA_CONFLITO", mensagem: idem.mensagem };
  }
  if (idem.situacao === "REPETIDA") {
    return reproduzirDesfecho(provider, registro, idem.resultadoJson);
  }

  const caso = await obterCaso(provider, registro.casoId);
  if (!caso) {
    return { registrado: false, codigo: "CASO_INEXISTENTE", mensagem: "Caso nao encontrado." };
  }

  const transicao = avaliarTransicao(caso.estado, registro.estadoAlvo, registro.motivoTransicao, {
    possuiPropostaElegivel: Boolean(registro.proposta)
  });
  if (!transicao.permitida) {
    return { registrado: false, codigo: "TRANSICAO_INVALIDA", mensagem: transicao.mensagem };
  }

  return provider
    .transaction(async (tx) => {
      // 1) A trava de concorrência: só atualiza se a versão ainda for a que o
      //    revisor viu. Zero linhas => alguém mudou o caso no meio do caminho.
      // A decisao ENCERRA o turno do revisor, entao libera a reserva na mesma
      // transacao.
      //
      // POR QUE ISTO E OBRIGATORIO, e nao um detalhe de higiene: sem liberar,
      // o caso sai da primeira revisao para AGUARDANDO_CONFERENCIA ainda
      // reservado por quem acabou de decidir. O segundo revisor entao recebe
      // `RESERVA_DE_OUTRO_USUARIO` e a conferencia fica travada ate a reserva
      // expirar sozinha — ou seja, a dupla revisao simplesmente nao acontece.
      // Encontrado pela verificacao de fluxo contra o banco real.
      const atualizadas = await tx.all<{ versao: string }>(
        `UPDATE dq.curadoria_casos
         SET estado = ?, atualizado_em = SYSUTCDATETIME(),
             reservado_por = NULL, reservado_ate = NULL, reserva_heartbeat = NULL
         OUTPUT CONVERT(VARCHAR(34), CAST(inserted.versao AS BINARY(8)), 1) AS versao
         WHERE id = ? AND versao = CONVERT(BINARY(8), ?, 1);`,
        [registro.estadoAlvo, registro.casoId, registro.versaoCasoVista]
      );

      if (atualizadas.length === 0) {
        // Lançar aqui aborta a transação inteira: nada é gravado pela metade.
        throw new ConflitoVersaoError();
      }

      const novaVersao = String(atualizadas[0].versao);

      // 2) A decisão em si (append-only).
      const decisaoIdRow = await tx.all<{ id: string }>(
        `INSERT INTO dq.curadoria_decisoes
           (caso_id, rodada, autor_user_id, resultado, relacao, justificativa,
            evidencias_json, versao_caso_vista, versao_proposta)
         OUTPUT inserted.id AS id
         VALUES (?, ?, ?, ?, ?, ?, ?, CONVERT(BINARY(8), ?, 1), ?);`,
        [
          registro.casoId,
          registro.rodada,
          registro.autorUsuarioId,
          registro.decisao.resultado,
          registro.decisao.relacao ?? null,
          registro.decisao.justificativa ?? null,
          JSON.stringify(registro.decisao.evidenciasVistas),
          registro.versaoCasoVista,
          registro.versaoProposta ?? null
        ]
      );
      const decisaoId = decisaoIdRow.length > 0 ? String(decisaoIdRow[0].id) : null;

      // 3) A proposta, quando existe. Separada da decisão de propósito:
      //    `elegivel_publicacao` só vira 1 quando o caso chega a VALIDADO.
      if (registro.proposta) {
        await tx.run(
          `INSERT INTO dq.curadoria_propostas
             (caso_id, decisao_id, campo, valor_original_masc, valor_original_hash,
              valor_proposto_masc, valor_proposto_hash, origem, elegivel_publicacao)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            registro.casoId,
            decisaoId,
            registro.proposta.campo,
            registro.proposta.valorOriginalMascarado,
            registro.proposta.valorOriginalHash,
            registro.proposta.valorPropostoMascarado,
            registro.proposta.valorPropostoHash,
            registro.proposta.origem,
            registro.estadoAlvo === "VALIDADO"
          ]
        );
      }

      // 4) O evento de auditoria. Em UTC.
      await tx.run(
        `INSERT INTO audit.curadoria_eventos
           (caso_id, ator_user_id, ator_tipo, acao, estado_anterior, estado_posterior, correlacao, detalhe_json)
         VALUES (?, ?, N'USUARIO', ?, ?, ?, ?, ?);`,
        [
          registro.casoId,
          registro.autorUsuarioId,
          `curadoria_decisao:${registro.rodada}`,
          caso.estado,
          registro.estadoAlvo,
          registro.correlacao ?? null,
          JSON.stringify({
            resultado: registro.decisao.resultado,
            relacao: registro.decisao.relacao ?? null,
            evidencias: registro.decisao.evidenciasVistas.length,
            motivoTransicao: registro.motivoTransicao
          })
        ]
      );

      // 5) A marca de idempotência, dentro da MESMA transação. Se ficasse fora,
      //    uma falha entre a decisão e a marca permitiria gravar duas vezes.
      await tx.run(
        `INSERT INTO dq.curadoria_idempotencia (chave, operacao, payload_hash, resultado_json)
         VALUES (?, N'registrarDecisao', ?, ?);`,
        [
          registro.idempotencyKey,
          payloadHash,
          // Desfecho COMPLETO: e isto que um reenvio precisa reproduzir sem
          // depender do estado atual do caso, que ja tera mudado.
          JSON.stringify({
            casoId: registro.casoId,
            estadoAnterior: caso.estado,
            estadoNovo: registro.estadoAlvo,
            versao: novaVersao
          })
        ]
      );

      return {
        registrado: true as const,
        casoId: registro.casoId,
        estadoAnterior: caso.estado,
        estadoNovo: registro.estadoAlvo,
        versao: novaVersao
      };
    })
    .catch(async (erro: unknown) => {
      if (erro instanceof ConflitoVersaoError) {
        /**
         * DUPLO ENVIO SIMULTÂNEO (duplo clique, ou reenvio do navegador).
         *
         * As duas requisições leram a idempotência como `NOVA` antes de
         * qualquer uma gravar. Uma venceu a trava de versão; a outra chega
         * aqui. Se a chave já existir agora com o MESMO payload, o conflito foi
         * contra a própria gêmea — e o desfecho correto é reproduzir o
         * resultado, não acusar conflito de versão ao usuário.
         */
        const depois = await avaliarIdempotencia(provider, registro.idempotencyKey, payloadHash);
        if (depois.situacao === "REPETIDA") {
          return reproduzirDesfecho(provider, registro, depois.resultadoJson);
        }
        return {
          registrado: false as const,
          codigo: "CONFLITO_VERSAO" as const,
          mensagem:
            "O caso mudou desde que voce o abriu. Recarregue, confira o que mudou e decida de novo."
        };
      }
      throw erro;
    });
}

/**
 * Reproduz o desfecho de uma operação já gravada, a partir do que foi
 * persistido na marca de idempotência.
 *
 * Linhas antigas guardavam só `{casoId, estadoNovo}`; para elas o estado
 * anterior e a versão são lidos do caso. Nunca grava nada.
 */
async function reproduzirDesfecho(
  provider: PersistenceProvider,
  registro: RegistroDecisao,
  resultadoJson: string | null
): Promise<ResultadoRegistroDecisao> {
  let gravado: Record<string, unknown> = {};
  if (typeof resultadoJson === "string" && resultadoJson.trim() !== "") {
    try {
      const bruto: unknown = JSON.parse(resultadoJson);
      if (bruto && typeof bruto === "object") gravado = bruto as Record<string, unknown>;
    } catch {
      // Marca corrompida nao pode transformar um reenvio em erro: cai no
      // caminho de compatibilidade abaixo.
      gravado = {};
    }
  }

  // O gravado tem precedencia sempre: `registro.estadoAlvo` pode ser um
  // placeholder quando o replay vem do servico, antes de calcular o desfecho.
  const estadoNovo = (gravado.estadoNovo as EstadoCaso | undefined) ?? registro.estadoAlvo;
  if (typeof gravado.estadoAnterior === "string" && typeof gravado.versao === "string") {
    return {
      registrado: true,
      casoId: registro.casoId,
      estadoAnterior: gravado.estadoAnterior as EstadoCaso,
      estadoNovo,
      versao: gravado.versao
    };
  }

  const caso = await obterCaso(provider, registro.casoId);
  return {
    registrado: true,
    casoId: registro.casoId,
    estadoAnterior: caso?.estado ?? estadoNovo,
    estadoNovo,
    versao: caso?.versao ?? registro.versaoCasoVista
  };
}

/** Decisões já registradas no caso — insumo da segregação de funções. */
export async function listarAutoresDeDecisoes(
  provider: PersistenceProvider,
  casoId: string
): Promise<number[]> {
  const linhas = await provider.all<{ autor_user_id: number }>(
    `SELECT DISTINCT autor_user_id FROM dq.curadoria_decisoes WHERE caso_id = ?;`,
    [casoId]
  );
  return linhas.map((l) => Number(l.autor_user_id));
}

export type DecisaoPersistida = {
  id: string;
  casoId: string;
  rodada: RodadaDecisao;
  autorUsuarioId: number;
  autorUsername: string | null;
  resultado: EntradaDecisao["resultado"];
  relacao: EntradaDecisao["relacao"];
  justificativa: string | null;
  evidenciasVistas: string[];
  registradoEm: string;
};

function parseEvidencias(bruto: unknown): string[] {
  if (typeof bruto !== "string") return [];
  try {
    const valor: unknown = JSON.parse(bruto);
    return Array.isArray(valor) ? valor.map((v) => String(v)) : [];
  } catch {
    // Coluna corrompida nao pode derrubar a tela de revisao: o revisor precisa
    // ver a decisao mesmo que a lista de evidencias esteja ilegivel.
    return [];
  }
}

/** Decisões do caso, em ordem cronológica, com o nome do autor. */
export async function listarDecisoesDoCaso(
  provider: PersistenceProvider,
  casoId: string
): Promise<DecisaoPersistida[]> {
  const linhas = await provider.all<Record<string, unknown>>(
    `SELECT d.id, d.caso_id, d.rodada, d.autor_user_id, u.username, d.resultado, d.relacao,
            d.justificativa, d.evidencias_json, d.registrado_em
     FROM dq.curadoria_decisoes d
     LEFT JOIN app.users u ON u.id = d.autor_user_id
     WHERE d.caso_id = ?
     ORDER BY d.registrado_em ASC, d.id ASC;`,
    [casoId]
  );
  return linhas.map((row) => ({
    id: String(row.id),
    casoId: String(row.caso_id),
    rodada: String(row.rodada) as RodadaDecisao,
    autorUsuarioId: Number(row.autor_user_id),
    autorUsername: row.username === null || row.username === undefined ? null : String(row.username),
    resultado: String(row.resultado) as EntradaDecisao["resultado"],
    relacao:
      row.relacao === null || row.relacao === undefined
        ? null
        : (String(row.relacao) as EntradaDecisao["relacao"]),
    justificativa:
      row.justificativa === null || row.justificativa === undefined ? null : String(row.justificativa),
    evidenciasVistas: parseEvidencias(row.evidencias_json),
    registradoEm: String(row.registrado_em)
  }));
}

/**
 * O usuario da SESSAO existe no banco da CURADORIA?
 *
 * POR QUE ISTO PRECISA SER PERGUNTADO: a autenticacao e a sessao vivem em
 * `sql.js` (`APP_PERSISTENCE_PROVIDER=sqljs`), e um usuario criado pela
 * aplicacao e inserido SO la. A curadoria, por outro lado, vive no SQL Server, e
 * suas tabelas tem FK para `app.users` DAQUELE banco:
 *
 *   FK_dq_curadoria_casos_reserva     (reservado_por)
 *   FK_dq_curadoria_decisoes_autor    (autor_user_id)
 *   FK_app_perfis_curadoria_user      (user_id)
 *
 * Os dois `app.users` so coincidem por causa da migracao shadow, e nada os
 * mantem sincronizados. Sem esta checagem, o primeiro usuario criado depois
 * daquela migracao recebia uma violacao de FOREIGN KEY ao tentar assumir um
 * caso — que vira 500 "erro interno", sem dizer a ninguem qual e o problema
 * nem como resolve-lo. Verificado contra o banco de laboratorio.
 *
 * Provisionar automaticamente seria pior: criaria identidade num segundo
 * armazenamento sem nenhuma decisao a respeito. A resposta certa e recusar com
 * clareza e mandar provisionar.
 */
export async function usuarioExisteNaCuradoria(
  provider: PersistenceProvider,
  usuarioId: number
): Promise<boolean> {
  const row = await provider.get<{ total: number }>(`SELECT COUNT(*) AS total FROM app.users WHERE id = ?;`, [
    usuarioId
  ]);
  return Number(row?.total ?? 0) > 0;
}

/**
 * Perfis de curadoria VIGENTES do principal (`app.user_perfis_curadoria`).
 *
 * `revogado_em IS NULL` e a metade que importa: desde a migration `0006`
 * revogar e um UPDATE que marca, nao um DELETE que apaga (ADR-022). Sem este
 * filtro a revogacao nao teria efeito nenhum sobre a autorizacao — a linha
 * continuaria la e o perfil continuaria valendo.
 *
 * O parametro e o id do PRINCIPAL, nao o da sessao. Quem resolve um no outro e
 * `carregarSujeito`.
 */
export async function listarPerfisDoUsuario(
  provider: PersistenceProvider,
  principalUserId: number
): Promise<string[]> {
  const linhas = await provider.all<{ perfil: string }>(
    `SELECT perfil FROM app.user_perfis_curadoria
      WHERE user_id = ? AND revogado_em IS NULL
      ORDER BY perfil;`,
    [principalUserId]
  );
  return linhas.map((l) => String(l.perfil));
}

export type PropostaPersistida = {
  id: string;
  campo: string;
  valorOriginalMascarado: string | null;
  valorOriginalHash: string | null;
  valorPropostoMascarado: string | null;
  valorPropostoHash: string | null;
  origem: string;
};

/**
 * Propostas do caso, em ordem de criação.
 *
 * A publicação precisa do CONTEÚDO, não só de saber que existe: é daqui que
 * saem os identificadores protegidos gravados em `curated.entidade_canonica`.
 * Nada aqui devolve CNPJ completo — só hash, máscara e preview, como o resto do
 * projeto.
 */
export async function listarPropostasDoCaso(
  provider: PersistenceProvider,
  casoId: string
): Promise<PropostaPersistida[]> {
  const linhas = await provider.all<Record<string, unknown>>(
    `SELECT id, campo, valor_original_masc, valor_original_hash,
            valor_proposto_masc, valor_proposto_hash, origem
       FROM dq.curadoria_propostas WHERE caso_id = ? ORDER BY criado_em;`,
    [casoId]
  );
  const texto = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
  return linhas.map((row) => ({
    id: String(row.id),
    campo: String(row.campo),
    valorOriginalMascarado: texto(row.valor_original_masc),
    valorOriginalHash: texto(row.valor_original_hash),
    valorPropostoMascarado: texto(row.valor_proposto_masc),
    valorPropostoHash: texto(row.valor_proposto_hash),
    origem: String(row.origem)
  }));
}

/** Há proposta registrada para o caso? Insumo da guarda de publicação. */
export async function casoPossuiProposta(
  provider: PersistenceProvider,
  casoId: string
): Promise<boolean> {
  const row = await provider.get<{ total: number }>(
    `SELECT COUNT(*) AS total FROM dq.curadoria_propostas WHERE caso_id = ?;`,
    [casoId]
  );
  return Number(row?.total ?? 0) > 0;
}
