/**
 * MIGRADOR DE DADOS sql.js → SQL Server (PRD-03).
 *
 * TRÊS MODOS, e a diferença entre eles é o que pode ser GRAVADO:
 *
 *   `dry-run`     — lê a origem, converte CADA linha, valida FK, mede
 *                   contagens e checksums. NÃO grava nada, nem o livro de
 *                   execuções. É o que se roda contra a base viva.
 *   `laboratorio` — grava num banco de ensaio. Exige origem congelada.
 *   `corte`       — grava no banco do corte. Exige, além de tudo, que o
 *                   operador DIGITE o nome do banco de destino.
 *
 * A REGRA QUE ORGANIZA O ARQUIVO: **falha fechada**. Parâmetro faltando,
 * destino que não confere, migration pendente, origem viva, órfão de FK,
 * conversão duvidosa — tudo isso PARA antes de gravar a primeira linha. O
 * único caminho que grava é aquele em que todas as respostas foram sim.
 *
 * IDEMPOTÊNCIA POR CONSTRUÇÃO. A carga preserva o id da origem como PK do
 * destino (`SET IDENTITY_INSERT`) e insere com `WHERE NOT EXISTS`. Rodar duas
 * vezes não duplica nada — não porque o código "lembra", mas porque a segunda
 * inserção não tem para onde ir. O checkpoint (0009) é a SEGUNDA defesa, para
 * retomada eficiente e trilha.
 */

import { randomUUID } from "node:crypto";
import { AppError } from "../../../utils/errors";
import { logger } from "../../../utils/logger";
import type { PersistenceProvider, SqlParam } from "../persistenceProvider";
import { assertNotReadOnlyDatabase } from "../etcmGuard";
import { converterLinha, type ValorOrigem } from "./conversores";
import {
  assertOrigemCongelada,
  inspecionarOrigem,
  type EstadoDaOrigem,
  type FonteDeDados
} from "./fonteSqlJs";
import {
  compararTabela,
  hashLinha,
  type ComparacaoTabela,
  type ValorLido
} from "./reconciliacao";
import {
  classificarTabelasDaOrigem,
  colunasEfetivas,
  type ClassificacaoOrigem,
  destinoQualificado,
  opcionaisAusentes,
  planoEmOrdem,
  SESSOES_NAO_MIGRADAS,
  type ColunaPlano,
  type TabelaPlano
} from "./planoDeMigracao";

export type ModoMigracao = "dry-run" | "laboratorio" | "corte";

export type OpcoesMigracao = {
  /** Caminho do arquivo de origem, COMO INFORMADO pelo operador. */
  origem: string;
  /** Nome do database de destino, COMO INFORMADO pelo operador. */
  destino: string;
  modo: ModoMigracao;
  /**
   * Em `corte`, precisa ser igual a `destino` — o operador digita o nome do
   * banco. Em `laboratorio`, precisa ser a string `"laboratorio"`.
   */
  confirmacao?: string;
  /** Reaproveita uma execução anterior (retomada). */
  execucaoId?: string;
  tamanhoLote?: number;
};

export type ResultadoTabela = {
  origem: string;
  destino: string;
  linhasOrigem: number;
  linhasInseridas: number;
  linhasJaPresentes: number;
  avisos: string[];
};

export type ResultadoMigracao = {
  execucaoId: string;
  modo: ModoMigracao;
  origem: EstadoDaOrigem;
  destinoDatabase: string;
  principalEfetivo: string;
  tabelas: ResultadoTabela[];
  reconciliacao: ComparacaoTabela[];
  /** Mapa id-de-origem → id-de-destino de `users` (projeção ADR-022). */
  projecaoPrincipal: Array<{ origemUserId: number; userId: number; username: string }>;
  /** Toda tabela da origem, em uma das categorias (ver `classificarTabelasDaOrigem`). */
  classificacaoOrigem: ClassificacaoOrigem;
  avisos: string[];
  ok: boolean;
};

const LOTE_PADRAO = 500;

/** Nome de coluna/tabela seguro para interpolação. */
function ident(nome: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(nome)) {
    throw new AppError(`Identificador invalido: ${JSON.stringify(nome)}`, 500, "MIGRACAO_IDENT");
  }
  return `[${nome}]`;
}

/**
 * PROVIDER SOMENTE LEITURA para as etapas que não gravam (validação e dry-run).
 *
 * Enquanto o bloqueio B-01 existir, a única identidade desta máquina é
 * sysadmin, e o pool entregue ao migrador é GRAVÁVEL. Sem esta trava, a
 * garantia "dry-run não grava" seria só o caminho do código — um SELECT trocado
 * por MERGE numa manutenção futura passaria calado. Aqui a recusa é mecânica:
 * `run`/`runMany`/`runIdempotent`/`transaction` lançam, e `get`/`all` só
 * aceitam UM statement que comece por SELECT e não tenha `INTO`.
 *
 * Não substitui conta de leitura dedicada; é defesa em profundidade até ela
 * existir.
 */
export function somenteLeitura(p: PersistenceProvider): PersistenceProvider {
  const recusar = (op: string): never => {
    throw new AppError(
      `Operacao de ESCRITA '${op}' recusada: esta etapa da migracao e somente leitura.`,
      500,
      "MIGRACAO_ETAPA_SOMENTE_LEITURA"
    );
  };
  const assertSelect = (sqlText: string): void => {
    const t = sqlText.trim();
    const ehSelect = /^SELECT\b/i.test(t);
    const semSegundoStatement = !/;\s*\S/.test(t);
    const semInto = !/\bINTO\b/i.test(t);
    if (!ehSelect || !semSegundoStatement || !semInto) recusar(t.slice(0, 40));
  };
  return {
    kind: p.kind,
    get: (sqlText, params) => {
      assertSelect(sqlText);
      return p.get(sqlText, params);
    },
    all: (sqlText, params) => {
      assertSelect(sqlText);
      return p.all(sqlText, params);
    },
    run: () => Promise.resolve().then(() => recusar("run")),
    runIdempotent: () => Promise.resolve().then(() => recusar("runIdempotent")),
    runMany: () => Promise.resolve().then(() => recusar("runMany")),
    transaction: () => Promise.resolve().then(() => recusar("transaction")),
    close: () => Promise.resolve()
  };
}

/**
 * VALIDAÇÃO DOS PARÂMETROS. Falha fechada.
 *
 * Nada aqui tem valor padrão "conveniente": um destino omitido não vira o do
 * `.env`. A migração é a operação em que o padrão silencioso custa mais caro —
 * o `.env` desta máquina aponta para `mvp_certidoes_lab`, e herdar isso faria
 * um `--modo corte` gravar no laboratório sem avisar.
 */
export function validarOpcoes(o: Partial<OpcoesMigracao>): OpcoesMigracao {
  const faltando: string[] = [];
  if (!o.origem || o.origem.trim() === "") faltando.push("--origem <caminho do app.sqlite>");
  if (!o.destino || o.destino.trim() === "") faltando.push("--destino <nome do database>");
  if (!o.modo) faltando.push("--modo dry-run|laboratorio|corte");
  if (faltando.length > 0) {
    throw new AppError(
      `Migracao RECUSADA: faltam parametros obrigatorios: ${faltando.join(", ")}. ` +
        "Nenhum deles tem valor padrao, de proposito: herdar o destino do .env faria um corte " +
        "gravar no laboratorio sem avisar.",
      500,
      "MIGRACAO_PARAMETROS_INCOMPLETOS"
    );
  }

  const modo = o.modo as ModoMigracao;
  if (!["dry-run", "laboratorio", "corte"].includes(modo)) {
    throw new AppError(`Modo invalido: ${String(modo)}`, 500, "MIGRACAO_MODO_INVALIDO");
  }

  const destino = (o.destino as string).trim();

  // O GUARDA DA RÉPLICA. `etcm` nunca é destino de escrita — nem por engano de
  // digitação, nem por `.env` mal editado.
  assertNotReadOnlyDatabase(destino, "migracao de dados");

  if (modo === "corte" && o.confirmacao !== destino) {
    throw new AppError(
      `Modo 'corte' exige --confirmo <nome do database>, digitado por extenso e igual a ` +
        `--destino (${destino}). Isto nao e burocracia: e a ultima chance de perceber que o ` +
        "destino apontado nao e o pretendido.",
      500,
      "MIGRACAO_CONFIRMACAO_AUSENTE"
    );
  }
  if (modo === "laboratorio" && o.confirmacao !== "laboratorio") {
    throw new AppError(
      "Modo 'laboratorio' exige --confirmo laboratorio.",
      500,
      "MIGRACAO_CONFIRMACAO_AUSENTE"
    );
  }

  const tamanhoLote = o.tamanhoLote ?? LOTE_PADRAO;
  if (!Number.isInteger(tamanhoLote) || tamanhoLote < 1 || tamanhoLote > 10000) {
    throw new AppError(`Tamanho de lote invalido: ${String(tamanhoLote)}`, 500, "MIGRACAO_LOTE");
  }

  return {
    origem: (o.origem as string).trim(),
    destino,
    modo,
    confirmacao: o.confirmacao,
    execucaoId: o.execucaoId,
    tamanhoLote
  };
}

/** Lê database e principal EFETIVOS da conexão — não o que o `.env` prometia. */
async function lerContexto(p: PersistenceProvider): Promise<{ database: string; principal: string }> {
  const r = await p.get<{ db: string; principal: string }>(
    "SELECT DB_NAME() AS db, SUSER_SNAME() AS principal"
  );
  return { database: String(r?.db ?? ""), principal: String(r?.principal ?? "(desconhecido)") };
}

/**
 * O DESTINO CONECTADO TEM DE SER O DESTINO NOMEADO.
 *
 * O operador diz `--destino X`; a conexão vem do `.env`. Se os dois divergem,
 * quem manda é a recusa: seguir com a conexão significaria gravar num banco
 * que ninguém nomeou. Já aconteceu de `.env` apontar para um lugar e a
 * intenção ser outra — é literalmente o estado desta máquina hoje.
 */
function assertDestinoConfere(conectado: string, nomeado: string): void {
  assertNotReadOnlyDatabase(conectado, "migracao de dados (conexao)");
  if (conectado.toLowerCase() !== nomeado.toLowerCase()) {
    throw new AppError(
      `Destino DIVERGENTE: a conexao esta em '${conectado}', mas --destino diz '${nomeado}'. ` +
        "A migracao nao adivinha qual dos dois vale. Ajuste APP_DB_DATABASE ou --destino.",
      500,
      "MIGRACAO_DESTINO_DIVERGENTE"
    );
  }
}

/** Todas as migrations de esquema precisam estar aplicadas antes de carregar dado. */
async function assertEsquemaPronto(p: PersistenceProvider, plano: TabelaPlano[]): Promise<void> {
  const faltando: string[] = [];
  for (const t of plano) {
    const r = await p.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id " +
        "WHERE s.name = ? AND t.name = ?",
      [t.destinoSchema, t.destinoTabela]
    );
    if (Number(r?.n ?? 0) === 0) faltando.push(destinoQualificado(t));
  }
  const ctrl = await p.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id " +
      "WHERE s.name = 'app' AND t.name = 'migracao_dados_execucao'"
  );
  if (Number(ctrl?.n ?? 0) === 0) faltando.push("app.migracao_dados_execucao (migration 0009)");

  if (faltando.length > 0) {
    throw new AppError(
      `Esquema do destino INCOMPLETO. Ausentes: ${faltando.join(", ")}. ` +
        "Rode 'npm run appdb:migrate' antes. Carregar dado em esquema incompleto deixaria a " +
        "migracao pela metade com as contagens parecendo certas.",
      500,
      "MIGRACAO_ESQUEMA_INCOMPLETO"
    );
  }
}

/** Confere que a origem tem todas as colunas que o plano promete ler. */
function assertOrigemCompativel(fonte: FonteDeDados, plano: TabelaPlano[]): string[] {
  const avisos: string[] = [];
  const problemas: string[] = [];
  for (const t of plano) {
    if (!fonte.tabelaExiste(t.origem)) {
      // Tabela ausente na origem NÃO é erro: uma base antiga pode não ter a
      // tabela ainda. É registrada, e a carga a trata como zero linhas.
      avisos.push(`Tabela de origem ausente (tratada como vazia): ${t.origem}`);
      continue;
    }
    const cols = new Set(fonte.colunas(t.origem));
    // OBRIGATÓRIA ausente é erro; OPCIONAL ausente é registrada e o destino
    // aplica o DEFAULT (ver `opcionalNaOrigem`).
    const ausentes = t.colunas
      .filter((c) => !c.opcionalNaOrigem && !cols.has(c.origem))
      .map((c) => c.origem);
    if (ausentes.length > 0) {
      problemas.push(`${t.origem}: colunas ausentes na origem -> ${ausentes.join(", ")}`);
    }
    for (const c of opcionaisAusentes(t, cols)) {
      const confirmar =
        c.origem === "deve_trocar_senha"
          ? "Confirme se alguma conta (ex.: admin com senha inicial) deveria ser obrigada a trocar a senha."
          : "Confirme que nenhuma conta deveria estar revogada.";
      avisos.push(
        `${t.origem}.${c.origem} nao existe nesta origem: o destino aplicara o DEFAULT da ` +
          `migration 0008. ${confirmar}`
      );
    }
    // Coluna a MAIS na origem: não é erro, mas precisa ser dita. É assim que
    // se descobre que alguém acrescentou campo no sql.js e esqueceu o plano.
    const noPlano = new Set(t.colunas.map((c) => c.origem));
    const extras = [...cols].filter((c) => !noPlano.has(c));
    if (extras.length > 0) {
      avisos.push(
        `${t.origem}: colunas presentes na origem e NAO transportadas -> ${extras.join(", ")} ` +
          "(se alguma delas importa, o plano esta desatualizado)"
      );
    }
  }
  if (problemas.length > 0) {
    throw new AppError(
      `Origem INCOMPATIVEL com o plano: ${problemas.join(" | ")}`,
      500,
      "MIGRACAO_ORIGEM_INCOMPATIVEL"
    );
  }
  return avisos;
}

/**
 * TODA tabela da origem precisa estar classificada. Tabela desconhecida ou
 * tabela que exige regra de negócio COM linhas faz a migração recusar: o
 * migrador não descarta estado que ninguém decidiu descartar.
 */
function assertOrigemClassificada(fonte: FonteDeDados): { classificacao: ClassificacaoOrigem; avisos: string[] } {
  const classificacao = classificarTabelasDaOrigem(
    fonte.tabelas().map((tabela) => ({ tabela, linhas: fonte.contar(tabela) }))
  );
  const problemas: string[] = [];
  const avisos: string[] = [];
  for (const d of classificacao.desconhecidas) {
    problemas.push(`${d.tabela} (${d.linhas} linha(s)) nao esta no plano, nem excluida, nem classificada`);
  }
  for (const r of classificacao.exigemRegra) {
    if (r.linhas > 0) {
      problemas.push(`${r.tabela} tem ${r.linhas} linha(s) e exige regra de negocio: ${r.motivo}`);
    } else {
      avisos.push(`${r.tabela} existe na origem e esta VAZIA; nada a migrar (${r.motivo}).`);
    }
  }
  if (problemas.length > 0) {
    throw new AppError(
      `Origem com tabelas NAO CLASSIFICADAS para migracao: ${problemas.join(" | ")}. ` +
        "Defina e teste a regra antes de migrar; o migrador nao descarta dado em silencio.",
      500,
      "MIGRACAO_ORIGEM_NAO_CLASSIFICADA"
    );
  }
  return { classificacao, avisos };
}

/** Órfãos de FK na ORIGEM. Um só já impede a carga. */
function assertSemOrfaos(fonte: FonteDeDados, plano: TabelaPlano[]): void {
  const achados: string[] = [];
  for (const t of plano) {
    if (!fonte.tabelaExiste(t.origem)) continue;
    for (const fk of t.fks) {
      if (!fonte.tabelaExiste(fk.referencia)) continue;
      const n = fonte.contarOrfaos(t.origem, fk.coluna, fk.referencia, fk.colunaReferencia);
      if (n > 0) {
        achados.push(
          `${t.origem}.${fk.coluna} -> ${fk.referencia}.${fk.colunaReferencia}: ${n} linha(s) orfa(s)`
        );
      }
    }
  }
  if (achados.length > 0) {
    throw new AppError(
      `Origem com INTEGRIDADE REFERENCIAL quebrada: ${achados.join(" | ")}. ` +
        "Carregar assim faria a FK do SQL Server falhar no MEIO do lote, com parte do dado ja " +
        "dentro. Corrija a origem (ou decida explicitamente o que fazer com as orfas) antes.",
      500,
      "MIGRACAO_ORIGEM_COM_ORFAOS"
    );
  }
}

/** Lê TODA a tabela de origem, em lotes, convertendo e hasheando. */
function lerOrigemCompleta(
  fonte: FonteDeDados,
  t: TabelaPlano,
  efetivas: readonly ColunaPlano[],
  tamanhoLote: number
): { linhas: Array<Record<string, ValorOrigem>>; hashes: string[]; avisos: string[] } {
  const linhas: Array<Record<string, ValorOrigem>> = [];
  const hashes: string[] = [];
  const avisos = new Set<string>();
  if (!fonte.tabelaExiste(t.origem)) return { linhas, hashes, avisos: [] };

  const colunas = efetivas.map((c) => c.origem);
  let cursor: string | number | null = null;
  for (;;) {
    const lote = fonte.lerLote(t.origem, colunas, t.chave.coluna, cursor, tamanhoLote);
    if (lote.length === 0) break;
    for (const l of lote) {
      // Converte AGORA, mesmo em dry-run: é aqui que truncamento, data
      // inválida e BIT fora do domínio aparecem — antes de qualquer escrita.
      const r = converterLinha(t.origem, efetivas, l);
      for (const a of r.avisos) avisos.add(a);
      linhas.push(l);
      hashes.push(hashLinha(l as Record<string, ValorLido>, efetivas, "origem"));
    }
    const ultima = lote[lote.length - 1][t.chave.coluna];
    cursor = typeof ultima === "number" || typeof ultima === "string" ? ultima : null;
    if (cursor === null) break;
    if (lote.length < tamanhoLote) break;
  }
  return { linhas, hashes, avisos: [...avisos] };
}

/** Lê o destino inteiro para reconciliar. */
async function lerDestinoCompleto(
  p: PersistenceProvider,
  t: TabelaPlano,
  efetivas: readonly ColunaPlano[]
): Promise<string[]> {
  const lista = efetivas.map((c) => ident(c.destino)).join(", ");
  const alvo = `${ident(t.destinoSchema)}.${ident(t.destinoTabela)}`;
  const linhas = await p.all<Record<string, ValorLido>>(
    `SELECT ${lista} FROM ${alvo} ORDER BY ${ident(t.chave.coluna)}`
  );
  // O MESMO conjunto de colunas dos dois lados: comparar conjuntos
  // diferentes acusaria divergência falsa em toda a tabela.
  return linhas.map((l) => hashLinha(l, efetivas, "destino"));
}

/**
 * Carrega UMA tabela, em lotes transacionais com checkpoint.
 *
 * O `WHERE NOT EXISTS` é o que torna a repetição inofensiva. Note que ele
 * também torna a carga NÃO-DESTRUTIVA: linhas que já estavam no destino com o
 * mesmo id são PRESERVADAS, não sobrescritas. Isso é deliberado — sobrescrever
 * seria adivinhar que a origem é mais nova que o destino, e no corte é o
 * contrário do que se quer (o destino é o que acabou de ser validado).
 * Divergência entre linhas de mesmo id aparece na reconciliação por hash.
 */
async function carregarTabela(
  p: PersistenceProvider,
  t: TabelaPlano,
  efetivas: readonly ColunaPlano[],
  linhas: Array<Record<string, ValorOrigem>>,
  execucaoId: string,
  tamanhoLote: number
): Promise<ResultadoTabela> {
  const alvo = `${ident(t.destinoSchema)}.${ident(t.destinoTabela)}`;
  const colsDestino = efetivas.map((c) => ident(c.destino)).join(", ");
  const placeholders = efetivas.map(() => "?").join(", ");
  const identity = t.chave.tipo === "identity";

  // Retomada: de onde parar de reler.
  const ckpt = await p.get<{ ultima_chave: string | null; linhas_carregadas: number; concluida: boolean }>(
    "SELECT ultima_chave, linhas_carregadas, concluida FROM app.migracao_dados_checkpoint " +
      "WHERE execucao_id = ? AND tabela = ?",
    [execucaoId, t.origem]
  );
  const jaConcluida = ckpt?.concluida === true;
  const ultimaChave = ckpt?.ultima_chave ?? null;

  let pular = 0;
  if (ultimaChave !== null) {
    // As linhas vêm ordenadas pela chave; tudo até `ultimaChave` já entrou.
    pular = linhas.findIndex((l) => String(l[t.chave.coluna]) === ultimaChave) + 1;
    if (pular <= 0) pular = 0;
  }
  if (jaConcluida) pular = linhas.length;

  const pendentes = linhas.slice(pular);
  let inseridas = 0;
  let jaPresentes = 0;

  for (let i = 0; i < pendentes.length; i += tamanhoLote) {
    const lote = pendentes.slice(i, i + tamanhoLote);

    await p.transaction(async (tx) => {
      // IDENTITY_INSERT é de SESSÃO. Dentro da transação a conexão está
      // fixada, então o ON/OFF e os INSERTs falam com a mesma sessão. Fora de
      // transação, o pool poderia entregar outra conexão e o INSERT falharia
      // com "não é possível inserir valor explícito" — em algumas linhas, não
      // em todas, que é o tipo de falha que leva horas para entender.
      if (identity) await tx.run(`SET IDENTITY_INSERT ${alvo} ON`);
      try {
        for (const linha of lote) {
          const { valores } = converterLinha(t.origem, efetivas, linha);
          const chaveValor = valores[efetivas.findIndex((c) => c.origem === t.chave.coluna)];
          const antes = await tx.get<{ n: number }>(
            `SELECT COUNT(*) AS n FROM ${alvo} WHERE ${ident(t.chave.coluna)} = ?`,
            [chaveValor as SqlParam]
          );
          if (Number(antes?.n ?? 0) > 0) {
            jaPresentes += 1;
            continue;
          }
          await tx.run(
            `INSERT INTO ${alvo} (${colsDestino}) VALUES (${placeholders})`,
            valores as SqlParam[]
          );
          inseridas += 1;
        }
      } finally {
        if (identity) await tx.run(`SET IDENTITY_INSERT ${alvo} OFF`);
      }

      // CHECKPOINT NA MESMA TRANSAÇÃO. É o ponto inteiro do desenho: ou o lote
      // e o seu checkpoint entram juntos, ou nenhum dos dois entra.
      const ultima = String(lote[lote.length - 1][t.chave.coluna]);
      await tx.run(
        `MERGE app.migracao_dados_checkpoint AS d
           USING (SELECT ? AS execucao_id, ? AS tabela) AS s
              ON d.execucao_id = s.execucao_id AND d.tabela = s.tabela
         WHEN MATCHED THEN UPDATE SET ultima_chave = ?, linhas_carregadas = d.linhas_carregadas + ?,
                                      atualizado_em = SYSUTCDATETIME()
         WHEN NOT MATCHED THEN INSERT (execucao_id, tabela, ultima_chave, linhas_carregadas)
                               VALUES (?, ?, ?, ?);`,
        [execucaoId, t.origem, ultima, lote.length, execucaoId, t.origem, ultima, lote.length]
      );
    });
  }

  await p.run(
    "UPDATE app.migracao_dados_checkpoint SET concluida = 1, atualizado_em = SYSUTCDATETIME() " +
      "WHERE execucao_id = ? AND tabela = ?",
    [execucaoId, t.origem]
  );
  if (pendentes.length === 0 && ckpt === undefined) {
    // Tabela vazia: registra o checkpoint mesmo assim, para o relatório não ter buraco.
    await p.run(
      "INSERT INTO app.migracao_dados_checkpoint (execucao_id, tabela, ultima_chave, linhas_carregadas, concluida) " +
        "VALUES (?, ?, NULL, 0, 1)",
      [execucaoId, t.origem]
    );
  }

  return {
    origem: t.origem,
    destino: destinoQualificado(t),
    linhasOrigem: linhas.length,
    linhasInseridas: inseridas,
    linhasJaPresentes: jaPresentes + pular,
    avisos: []
  };
}

/**
 * RESEED DO IDENTITY.
 *
 * Depois de inserir ids explícitos, o contador do IDENTITY continua onde
 * estava — tipicamente em 0. O primeiro INSERT normal da aplicação tentaria
 * id 1 e bateria na PK. A aplicação subiria e quebraria no primeiro uso.
 *
 * O reseed usa o MAIOR entre o max(id) carregado e o high-water mark da
 * origem (`sqlite_sequence`), quando informado. Usar só `max(id)` REUTILIZARIA
 * ids de linhas apagadas — aceitável numa tabela comum, ruim numa trilha de
 * auditoria, onde o id repetido sugere adulteração.
 */
async function reseedIdentity(
  p: PersistenceProvider,
  t: TabelaPlano,
  highWaterMark: number | null
): Promise<void> {
  if (t.chave.tipo !== "identity") return;
  const alvo = `${t.destinoSchema}.${t.destinoTabela}`;
  const r = await p.get<{ m: number | null }>(
    `SELECT MAX(${ident(t.chave.coluna)}) AS m FROM ${ident(t.destinoSchema)}.${ident(t.destinoTabela)}`
  );
  const maxDestino = Number(r?.m ?? 0);
  const novo = Math.max(maxDestino, highWaterMark ?? 0);
  if (novo <= 0) return;
  // `DBCC CHECKIDENT` não aceita parâmetro; `novo` é um inteiro derivado de
  // MAX() e de sqlite_sequence, validado aqui antes de virar texto.
  if (!Number.isSafeInteger(novo) || novo < 1) {
    throw new AppError(`Reseed invalido para ${alvo}: ${String(novo)}`, 500, "MIGRACAO_RESEED");
  }
  await p.run(`DBCC CHECKIDENT ('${alvo}', RESEED, ${novo})`);
}

/**
 * PROJEÇÃO DE PRINCIPAL (ADR-022).
 *
 * NÃO se apoia em coincidência de IDENTITY. A carga preserva o id, então hoje
 * origem e destino coincidem — mas isso é um FATO OBSERVADO, não uma premissa:
 * o `user_id` gravado aqui é lido do DESTINO, por `username`, depois da carga.
 * Se um dia o destino já tiver usuários e os ids divergirem, a projeção
 * continua correta e é ela — não a coincidência — que liga autor, revisão,
 * decisão e publicação.
 *
 * NÃO FUNDE POR NOME NEM POR E-MAIL. O casamento é por `username`, que é a
 * chave UNIQUE de `app.users` e a mesma identidade de login das duas pontas.
 * Fundir por nome de pessoa exigiria regra de identidade aprovada, que não
 * existe.
 */
async function projetarPrincipais(
  p: PersistenceProvider,
  usuariosOrigem: Array<Record<string, ValorOrigem>>
): Promise<Array<{ origemUserId: number; userId: number; username: string }>> {
  const mapa: Array<{ origemUserId: number; userId: number; username: string }> = [];
  for (const u of usuariosOrigem) {
    const username = String(u.username);
    const origemUserId = Number(u.id);
    const alvo = await p.get<{ id: number }>("SELECT id FROM app.users WHERE username = ?", [username]);
    if (!alvo) {
      throw new AppError(
        `Usuario '${username}' nao encontrado no destino apos a carga: a projecao de principal ` +
          "nao pode ser feita e o vinculo autor->decisao ficaria orfao.",
        500,
        "MIGRACAO_PRINCIPAL_AUSENTE"
      );
    }
    const userId = Number(alvo.id);
    await p.run(
      `MERGE app.curadoria_principal AS d
         USING (SELECT ? AS user_id, N'sqljs' AS origem, ? AS origem_user_id, ? AS username) AS s
            ON d.origem = s.origem AND d.origem_user_id = s.origem_user_id
       WHEN MATCHED THEN UPDATE SET username = s.username, reconciliado_em = SYSUTCDATETIME(),
                                    atualizado_em = SYSUTCDATETIME()
       WHEN NOT MATCHED THEN INSERT (user_id, origem, origem_user_id, username, estado, projetado_em, atualizado_em)
                             VALUES (s.user_id, s.origem, s.origem_user_id, s.username, N'ATIVO',
                                     SYSUTCDATETIME(), SYSUTCDATETIME());`,
      [userId, origemUserId, username]
    );
    mapa.push({ origemUserId, userId, username });
  }
  return mapa;
}

/** Executa a migração segundo as opções. */
export async function migrarDados(
  p: PersistenceProvider,
  fonte: FonteDeDados,
  opcoesBrutas: Partial<OpcoesMigracao>,
  highWaterMarks: Record<string, number> = {}
): Promise<ResultadoMigracao> {
  const o = validarOpcoes(opcoesBrutas);
  const plano = planoEmOrdem();
  const avisos: string[] = [];

  // ---- 1. ORIGEM -----------------------------------------------------------
  const origem = inspecionarOrigem(o.origem);
  avisos.push(...assertOrigemCongelada(origem, o.modo));
  const integridade = fonte.integridade();
  origem.integridade = integridade;
  if (integridade !== "ok") {
    throw new AppError(
      `PRAGMA integrity_check da origem devolveu '${integridade}'. Migrar de base corrompida ` +
        "propagaria a corrupcao para o destino.",
      500,
      "MIGRACAO_ORIGEM_CORROMPIDA"
    );
  }

  // ---- 2. DESTINO ----------------------------------------------------------
  // Tudo até o fim do dry-run passa por `leitura`: nenhuma escrita é possível
  // aqui, em qualquer modo. Só a partir da etapa 5 o provider gravável é usado.
  const leitura = somenteLeitura(p);
  const ctx = await lerContexto(leitura);
  assertDestinoConfere(ctx.database, o.destino);
  await assertEsquemaPronto(leitura, plano);

  // ---- 3. VALIDAÇÃO SEM ESCRITA -------------------------------------------
  avisos.push(...assertOrigemCompativel(fonte, plano));
  const { classificacao: classificacaoOrigem, avisos: avisosClassif } = assertOrigemClassificada(fonte);
  avisos.push(...avisosClassif);
  assertSemOrfaos(fonte, plano);
  avisos.push(
    `${SESSOES_NAO_MIGRADAS.tabelaOrigem} NAO e migrada para ${SESSOES_NAO_MIGRADAS.destino}: ` +
      SESSOES_NAO_MIGRADAS.motivo
  );

  // COLUNAS EFETIVAS, resolvidas UMA vez por tabela e usadas em todas as
  // etapas — ler, converter, inserir, hashear os dois lados. Resolver de novo
  // em cada etapa abriria espaço para listas diferentes entre elas.
  const efetivasPorTabela = new Map<string, ColunaPlano[]>();
  for (const t of plano) {
    const presentes = new Set(fonte.tabelaExiste(t.origem) ? fonte.colunas(t.origem) : []);
    efetivasPorTabela.set(t.origem, colunasEfetivas(t, presentes));
  }

  const lidas = new Map<string, { linhas: Array<Record<string, ValorOrigem>>; hashes: string[] }>();
  for (const t of plano) {
    const efetivas = efetivasPorTabela.get(t.origem) ?? t.colunas;
    const r = lerOrigemCompleta(fonte, t, efetivas, o.tamanhoLote ?? LOTE_PADRAO);
    avisos.push(...r.avisos);
    lidas.set(t.origem, { linhas: r.linhas, hashes: r.hashes });
  }

  // ---- 4. DRY-RUN PARA AQUI ------------------------------------------------
  if (o.modo === "dry-run") {
    const reconc: ComparacaoTabela[] = [];
    for (const t of plano) {
      const src = lidas.get(t.origem);
      const hashesDestino = await lerDestinoCompleto(
        leitura,
        t,
        efetivasPorTabela.get(t.origem) ?? t.colunas
      );
      reconc.push(
        compararTabela({
          tabela: t.origem,
          destino: destinoQualificado(t),
          hashesOrigem: src?.hashes ?? [],
          hashesDestino
        })
      );
    }
    return {
      execucaoId: "(dry-run: nenhuma execucao registrada)",
      modo: o.modo,
      origem,
      destinoDatabase: ctx.database,
      principalEfetivo: ctx.principal,
      tabelas: plano.map((t) => ({
        origem: t.origem,
        destino: destinoQualificado(t),
        linhasOrigem: lidas.get(t.origem)?.linhas.length ?? 0,
        linhasInseridas: 0,
        linhasJaPresentes: 0,
        avisos: []
      })),
      reconciliacao: reconc,
      projecaoPrincipal: [],
      classificacaoOrigem,
      avisos,
      ok: true
    };
  }

  // ---- 5. LIVRO DE EXECUÇÃO -----------------------------------------------
  const execucaoId = o.execucaoId ?? randomUUID();
  const existente = await p.get<{ origem_sha256: string; status: string; modo: string }>(
    "SELECT origem_sha256, status, modo FROM app.migracao_dados_execucao WHERE execucao_id = ?",
    [execucaoId]
  );
  if (existente) {
    if (existente.origem_sha256 !== origem.sha256) {
      throw new AppError(
        `Retomada RECUSADA: a execucao ${execucaoId} comecou sobre um arquivo de origem com ` +
          "outro sha256. Retomar sobre origem diferente misturaria dois estados da base " +
          "(metade das linhas de antes, metade de depois). Comece uma execucao nova.",
        500,
        "MIGRACAO_RETOMADA_ORIGEM_DIFERENTE"
      );
    }
    if (existente.status === "CONCLUIDA") {
      avisos.push(`Execucao ${execucaoId} ja estava CONCLUIDA; a reexecucao e idempotente.`);
    }
  } else {
    await p.run(
      "INSERT INTO app.migracao_dados_execucao " +
        "(execucao_id, origem_caminho, origem_sha256, origem_bytes, modo, status, executada_por) " +
        "VALUES (?, ?, ?, ?, ?, 'EM_ANDAMENTO', ?)",
      [execucaoId, origem.caminho, origem.sha256, origem.bytes, o.modo, ctx.principal]
    );
  }

  // ---- 6. CARGA ------------------------------------------------------------
  const tabelas: ResultadoTabela[] = [];
  try {
    for (const t of plano) {
      const src = lidas.get(t.origem);
      const r = await carregarTabela(
        p,
        t,
        efetivasPorTabela.get(t.origem) ?? t.colunas,
        src?.linhas ?? [],
        execucaoId,
        o.tamanhoLote ?? LOTE_PADRAO
      );
      tabelas.push(r);
      await reseedIdentity(p, t, highWaterMarks[t.origem] ?? null);
      logger.info(
        `[migracao] ${t.origem} -> ${destinoQualificado(t)}: ` +
          `${r.linhasInseridas} inserida(s), ${r.linhasJaPresentes} ja presente(s).`
      );
    }
  } catch (erro) {
    await p.run(
      "UPDATE app.migracao_dados_execucao SET status = 'ABORTADA', concluida_em = SYSUTCDATETIME(), " +
        "observacao = ? WHERE execucao_id = ?",
      [(erro instanceof Error ? erro.message : String(erro)).slice(0, 2000), execucaoId]
    );
    throw erro;
  }

  // ---- 7. PROJEÇÃO DE PRINCIPAL -------------------------------------------
  const projecao = await projetarPrincipais(p, lidas.get("users")?.linhas ?? []);

  // ---- 8. RECONCILIAÇÃO ----------------------------------------------------
  const reconciliacao: ComparacaoTabela[] = [];
  for (const t of plano) {
    const src = lidas.get(t.origem);
    const hashesDestino = await lerDestinoCompleto(p, t, efetivasPorTabela.get(t.origem) ?? t.colunas);
    const c = compararTabela({
      tabela: t.origem,
      destino: destinoQualificado(t),
      hashesOrigem: src?.hashes ?? [],
      hashesDestino
    });
    reconciliacao.push(c);
    await p.run(
      `MERGE app.migracao_dados_reconciliacao AS d
         USING (SELECT ? AS execucao_id, ? AS tabela) AS s
            ON d.execucao_id = s.execucao_id AND d.tabela = s.tabela
       WHEN MATCHED THEN UPDATE SET destino = ?, linhas_origem = ?, linhas_destino = ?,
                                    hash_origem = ?, hash_destino = ?, contagem_bate = ?, hash_bate = ?,
                                    verificada_em = SYSUTCDATETIME()
       WHEN NOT MATCHED THEN INSERT (execucao_id, tabela, destino, linhas_origem, linhas_destino,
                                     hash_origem, hash_destino, contagem_bate, hash_bate)
                             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        execucaoId, c.tabela,
        c.destino, c.linhasOrigem, c.linhasDestino, c.hashOrigem, c.hashDestino, c.contagemBate, c.hashBate,
        execucaoId, c.tabela, c.destino, c.linhasOrigem, c.linhasDestino, c.hashOrigem, c.hashDestino,
        c.contagemBate, c.hashBate
      ]
    );
  }

  const divergentes = reconciliacao.filter((c) => !c.contagemBate || !c.hashBate);
  const ok = divergentes.length === 0;

  await p.run(
    "UPDATE app.migracao_dados_execucao SET status = ?, concluida_em = SYSUTCDATETIME(), observacao = ? " +
      "WHERE execucao_id = ?",
    [
      ok ? "CONCLUIDA" : "ABORTADA",
      ok
        ? `Reconciliacao OK em ${reconciliacao.length} tabela(s).`
        : `Divergencia em: ${divergentes.map((d) => d.tabela).join(", ")}`,
      execucaoId
    ]
  );

  if (!ok) {
    throw new AppError(
      `Migracao NAO reconciliou. Tabelas divergentes: ` +
        divergentes
          .map(
            (d) =>
              `${d.tabela} (origem ${d.linhasOrigem}/destino ${d.linhasDestino}, ` +
              `hash ${d.hashBate ? "igual" : "DIFERENTE"})`
          )
          .join("; ") +
        ". A execucao foi marcada ABORTADA. NAO ative o provider sqlserver.",
      500,
      "MIGRACAO_NAO_RECONCILIOU"
    );
  }

  return {
    execucaoId,
    modo: o.modo,
    origem,
    destinoDatabase: ctx.database,
    principalEfetivo: ctx.principal,
    tabelas,
    reconciliacao,
    projecaoPrincipal: projecao,
    classificacaoOrigem,
    avisos,
    ok
  };
}
