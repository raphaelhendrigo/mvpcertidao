/**
 * ADAPTADOR DE LEITURA DA FONTE, PARA O DETECTOR (§7 e §9.3).
 *
 * TRÊS INVARIANTES, e o que cada um evita:
 *
 * 1. **SOMENTE LEITURA, provado antes de ler.** Este módulo não recebe conexão
 *    de escrita, não executa DDL nem DML, não altera isolamento global e não usa
 *    `NOLOCK` como solução de consistência. `NOLOCK` não é "ler sem atrapalhar":
 *    é ler linhas que podem estar sendo escritas, e um detector que lê sujo
 *    produz achado sobre um estado que nunca existiu.
 *
 * 2. **PREFLIGHT ANTES DO PRIMEIRO LOTE.** Ambiente, banco, permissões, schema e
 *    atualidade são conferidos contra a conexão ABERTA, não contra o `.env`.
 *    Nome de banco no arquivo de configuração não é proteção: aponta-se para o
 *    lugar errado com a mesma facilidade com que se digita.
 *
 * 3. **ORDEM ESTÁVEL E CHAVES COMO TEXTO.** A leitura é paginada por chave, em
 *    ordem determinística, e as chaves nunca viram número. Converter
 *    `cod_processo` para inteiro produz `NaN` e colapsa a cardinalidade — é uma
 *    regressão já registrada no repositório.
 *
 * O QUE ESTE MÓDULO NÃO FAZ: não decide o que vira caso (isso é `deteccao.ts`) e
 * não grava nada (isso é `curadoriaRepository`). Ele lê e descreve o que leu.
 */

import { env } from "../../config/env";
import { executeReadOnlyQuery } from "../../db/sqlServer";
import type { Achado, CategoriaAchado } from "../curadoria/deteccao";
import { avaliarFonteAgora, identidadeFonteConfigurada, resolverModoConfigurado } from "./fonteAtual";
import type { ModoFonte } from "./contratoFonte";

// ---------------------------------------------------------------------------
// Read model
// ---------------------------------------------------------------------------

/**
 * Consulta de leitura do recorte "mesmo CNPJ em vários cadastros".
 *
 * TABELAS E COLUNAS reais, já inventariadas por `cnpjInventoryRepository.ts`:
 * `comum.pessoa`, `comum.pessoa_juridica`. O recorte é o que a §9 chama de
 * `MESMO_CNPJ_VARIOS_CADASTROS`, que é a categoria de maior valor por item — ao
 * contrário de `CNPJ_AUSENTE`, que alcança 22.039 cadastros e não é acionável
 * item a item.
 *
 * A paginação é por `cnpj` (o agrupador), com `> @ultimaChave`: ordem estável,
 * sem `OFFSET` crescente. `OFFSET` num recorte grande relê e descarta as páginas
 * anteriores a cada lote, e o custo cresce com o quadrado do número de lotes.
 *
 * `TOP (@lote)` limita o lote no SERVIDOR. Sem isso, um recorte inesperadamente
 * grande traria tudo para a memória do Node.
 */
export const SQL_CNPJ_EM_VARIOS_CADASTROS = `
  SELECT TOP (@lote)
    pj.cnpj                       AS chave,
    COUNT(DISTINCT pe.cod)        AS cadastros,
    MIN(pe.nome)                  AS nomeExemplo,
    COUNT(DISTINCT pj.razao_social) AS razoesSociaisDistintas
  FROM comum.pessoa_juridica pj
  INNER JOIN comum.pessoa pe ON pe.cod = pj.cod_pessoa
  WHERE pj.cnpj IS NOT NULL
    AND LEN(LTRIM(RTRIM(pj.cnpj))) > 0
    AND pj.cnpj > @ultimaChave
  GROUP BY pj.cnpj
  HAVING COUNT(DISTINCT pe.cod) > 1
  ORDER BY pj.cnpj
`;

/**
 * Total DECLARADO do recorte, para a cobertura ter denominador.
 *
 * Roda uma vez, antes do primeiro lote. Sem ele, `avaliarCobertura` devolve
 * `fracao: null` e a execução nunca pode ser `CONCLUIDO` — que é o
 * comportamento correto, e não uma limitação a contornar.
 */
export const SQL_TOTAL_CNPJ_EM_VARIOS_CADASTROS = `
  SELECT COUNT(*) AS total
  FROM (
    SELECT pj.cnpj
    FROM comum.pessoa_juridica pj
    INNER JOIN comum.pessoa pe ON pe.cod = pj.cod_pessoa
    WHERE pj.cnpj IS NOT NULL
      AND LEN(LTRIM(RTRIM(pj.cnpj))) > 0
    GROUP BY pj.cnpj
    HAVING COUNT(DISTINCT pe.cod) > 1
  ) AS recorte
`;

/** Consulta do preflight de schema: as colunas precisam existir com o tipo certo. */
export const SQL_PREFLIGHT_SCHEMA = `
  SELECT c.TABLE_SCHEMA AS esquema, c.TABLE_NAME AS tabela, c.COLUMN_NAME AS coluna,
         c.DATA_TYPE AS tipo
  FROM INFORMATION_SCHEMA.COLUMNS c
  WHERE (c.TABLE_SCHEMA = 'comum' AND c.TABLE_NAME = 'pessoa' AND c.COLUMN_NAME IN ('cod', 'nome'))
     OR (c.TABLE_SCHEMA = 'comum' AND c.TABLE_NAME = 'pessoa_juridica'
         AND c.COLUMN_NAME IN ('cod_pessoa', 'cnpj', 'razao_social'))
`;

/** Identidade verificada APÓS conectar, não o que o `.env` pedia. */
export const SQL_PREFLIGHT_IDENTIDADE = `
  SELECT DB_NAME() AS bancoConectado,
         CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)) AS instancia,
         SUSER_SNAME() AS principal,
         IS_SRVROLEMEMBER('sysadmin') AS ehSysadmin,
         IS_ROLEMEMBER('db_owner') AS ehDbOwner,
         CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(60)) AS versaoProduto
`;

export const COLUNAS_EXIGIDAS: ReadonlyArray<{ esquema: string; tabela: string; coluna: string }> = [
  { esquema: "comum", tabela: "pessoa", coluna: "cod" },
  { esquema: "comum", tabela: "pessoa", coluna: "nome" },
  { esquema: "comum", tabela: "pessoa_juridica", coluna: "cod_pessoa" },
  { esquema: "comum", tabela: "pessoa_juridica", coluna: "cnpj" },
  { esquema: "comum", tabela: "pessoa_juridica", coluna: "razao_social" }
];

// ---------------------------------------------------------------------------
// Preflight
// ---------------------------------------------------------------------------

export const CODIGOS_PREFLIGHT = [
  "MODO_RECUSADO",
  "BANCO_INESPERADO",
  "IDENTIDADE_PRIVILEGIADA",
  "SCHEMA_INCOMPATIVEL",
  "CONEXAO_INDISPONIVEL",
  "ATUALIDADE_INSUFICIENTE",
  // Adaptador snapshot_real (piloto real): a fonte congelada precisa provar
  // identidade, imutabilidade, idade e integridade antes do primeiro lote.
  "SNAPSHOT_NAO_IDENTIFICADO",
  "SNAPSHOT_NAO_IMUTAVEL",
  "SNAPSHOT_SEM_IDADE",
  "SNAPSHOT_DIVERGENTE"
] as const;

export type CodigoPreflight = (typeof CODIGOS_PREFLIGHT)[number];

export type ResultadoPreflight =
  | {
      aprovado: true;
      modo: ModoFonte;
      bancoConectado: string;
      instancia: string;
      versaoProduto: string;
      atualidade: string;
      avisos: readonly string[];
    }
  | { aprovado: false; codigo: CodigoPreflight; mensagem: string };

/**
 * Preflight da fonte. Falha ANTES de processar qualquer lote.
 *
 * `exigirAtualidade` fica separado do resto porque atualidade desconhecida
 * **não** impede detectar — impede publicar. Um caso nascido de fonte de idade
 * desconhecida é um caso legítimo com procedência declarada; o que ele não pode
 * é virar publicação. Misturar as duas coisas ou bloquearia a detecção sem
 * necessidade, ou deixaria passar a publicação.
 */
export async function preflightFonte(opcoes: {
  modoEsperado: ModoFonte;
  exigirAtualidade: boolean;
}): Promise<ResultadoPreflight> {
  const resolucao = resolverModoConfigurado();
  if (!resolucao.permitido) {
    return { aprovado: false, codigo: "MODO_RECUSADO", mensagem: resolucao.mensagem };
  }
  if (resolucao.modo !== opcoes.modoEsperado) {
    return {
      aprovado: false,
      codigo: "MODO_RECUSADO",
      mensagem:
        `A execucao pediu modo "${opcoes.modoEsperado}" e a instalacao esta em "${resolucao.modo}". ` +
        "O modo nao e ajustado pelo pedido: ele descreve a instalacao."
    };
  }

  let identidade: {
    bancoConectado: string;
    instancia: string;
    principal: string;
    ehSysadmin: number;
    ehDbOwner: number | null;
    versaoProduto: string;
  };

  try {
    const linhas = await executeReadOnlyQuery<typeof identidade>(SQL_PREFLIGHT_IDENTIDADE);
    if (linhas.length !== 1) {
      return {
        aprovado: false,
        codigo: "CONEXAO_INDISPONIVEL",
        mensagem: "A consulta de identidade da fonte nao devolveu resultado."
      };
    }
    identidade = linhas[0];
  } catch (erro) {
    // A mensagem NAO repassa host, instancia nem login: a politica de erros
    // proibe topologia na resposta, e uma falha de conexao e exatamente onde o
    // driver costuma despejar a string inteira.
    return {
      aprovado: false,
      codigo: "CONEXAO_INDISPONIVEL",
      mensagem:
        "Nao foi possivel conectar a fonte para o preflight. Verifique com o DBA/NTI se a leitura " +
        "esta autorizada e se a rede alcanca o servidor. " +
        `Classe do erro: ${erro instanceof Error ? erro.name : "desconhecida"}.`
    };
  }

  const esperado = env.SQLSERVER_DATABASE.trim().toLowerCase();
  if (esperado !== "" && identidade.bancoConectado.trim().toLowerCase() !== esperado) {
    return {
      aprovado: false,
      codigo: "BANCO_INESPERADO",
      mensagem:
        "O banco ao qual a conexao chegou nao e o configurado. Isto e verificado DEPOIS de conectar " +
        "de proposito: o nome no arquivo de configuracao nao prova onde a conexao foi parar."
    };
  }

  /**
   * Identidade privilegiada na FONTE é recusa, não aviso.
   *
   * Um detector que lê a base institucional com `sysadmin` tem, por construção,
   * permissão de escrever nela. A garantia de "zero escrita" passa a depender
   * de o código estar correto — e a §7 pede prova, não promessa.
   */
  if (Number(identidade.ehSysadmin) === 1 || Number(identidade.ehDbOwner ?? 0) === 1) {
    return {
      aprovado: false,
      codigo: "IDENTIDADE_PRIVILEGIADA",
      mensagem:
        "A identidade conectada a fonte e sysadmin ou db_owner. A leitura do detector precisa de uma " +
        "conta com SELECT e nada mais: com privilegio de escrita, 'zero escrita' seria uma promessa " +
        "do codigo, nao uma propriedade do banco. Peca ao DBA a conta de leitura descrita no " +
        "pacote DBA/NTI."
    };
  }

  let colunas: Array<{ esquema: string; tabela: string; coluna: string; tipo: string }>;
  try {
    colunas = await executeReadOnlyQuery(SQL_PREFLIGHT_SCHEMA);
  } catch {
    return {
      aprovado: false,
      codigo: "SCHEMA_INCOMPATIVEL",
      mensagem: "Nao foi possivel inspecionar o schema da fonte. A conta de leitura precisa ver INFORMATION_SCHEMA."
    };
  }

  const presentes = new Set(colunas.map((c) => `${c.esquema}.${c.tabela}.${c.coluna}`.toLowerCase()));
  const faltando = COLUNAS_EXIGIDAS.filter(
    (c) => !presentes.has(`${c.esquema}.${c.tabela}.${c.coluna}`.toLowerCase())
  );
  if (faltando.length > 0) {
    return {
      aprovado: false,
      codigo: "SCHEMA_INCOMPATIVEL",
      mensagem:
        "A fonte nao tem as colunas que o read model exige: " +
        faltando.map((c) => `${c.esquema}.${c.tabela}.${c.coluna}`).join(", ") +
        ". Processar assim produziria achado sobre um esquema que nao e o esperado."
    };
  }

  const avaliacao = avaliarFonteAgora(resolucao.modo);
  if (opcoes.exigirAtualidade && !avaliacao.sustentaConclusaoNegativa) {
    return {
      aprovado: false,
      codigo: "ATUALIDADE_INSUFICIENTE",
      mensagem: `Atualidade insuficiente para o que foi pedido: ${avaliacao.explicacao}`
    };
  }

  const avisos = [...resolucao.avisos];
  if (!avaliacao.sustentaConclusaoNegativa) {
    avisos.push(
      `Atualidade ${avaliacao.situacao}: ${avaliacao.explicacao} Os casos nascem detectaveis, mas a ` +
        "publicacao continuara bloqueada ate o DBA confirmar o mecanismo de atualizacao."
    );
  }

  return {
    aprovado: true,
    modo: resolucao.modo,
    bancoConectado: identidade.bancoConectado,
    instancia: identidade.instancia ?? "",
    versaoProduto: identidade.versaoProduto ?? "",
    atualidade: avaliacao.situacao,
    avisos
  };
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export type LinhaRecorte = {
  /** Chave de agrupamento, SEMPRE texto. */
  chave: string;
  cadastros: number;
  nomeExemplo: string | null;
  razoesSociaisDistintas: number;
};

export type LoteLido<L extends { chave: string } = LinhaRecorte> = {
  linhas: L[];
  /** Chave a usar como `>` no próximo lote. `null` quando acabou. */
  proximaChave: string | null;
};

/**
 * Contrato do leitor, para que o job não dependa do motor.
 *
 * É esta interface que permite exercitar o job inteiro — retomada, cancelamento,
 * reconciliação de cobertura — sem réplica nenhuma, e é ela que o pacote
 * DBA/NTI substitui quando a réplica for liberada.
 */
export interface LeitorRecorte<L extends { chave: string } = LinhaRecorte> {
  /** Identidade do recorte, para o log e para a trilha. */
  readonly nome: string;
  /** Total declarado do recorte. `null` quando a fonte não sabe dizer. */
  contarTotal(): Promise<number | null>;
  lerLote(ultimaChave: string | null, tamanho: number): Promise<LoteLido<L>>;
  /** Converte a linha lida no achado que `deteccao.ts` entende. */
  paraAchado(linha: L, contexto: { runId: string; snapshotId: string | null }): Achado;
}

const CHAVE_INICIAL = "";

/** Leitor do recorte "mesmo CNPJ em vários cadastros" contra o SQL Server real. */
export class LeitorCnpjEmVariosCadastros implements LeitorRecorte {
  readonly nome = "cnpj-em-varios-cadastros";

  constructor(private readonly timeoutMs: number = env.SQLSERVER_REQUEST_TIMEOUT_MS) {}

  async contarTotal(): Promise<number | null> {
    const linhas = await executeReadOnlyQuery<{ total: number }>(SQL_TOTAL_CNPJ_EM_VARIOS_CADASTROS);
    const total = linhas[0]?.total;
    return total === undefined || total === null ? null : Number(total);
  }

  async lerLote(ultimaChave: string | null, tamanho: number): Promise<LoteLido> {
    const linhas = await executeReadOnlyQuery<LinhaRecorte>(SQL_CNPJ_EM_VARIOS_CADASTROS, (request) =>
      request
        .input("lote", tamanho)
        // A chave trafega como TEXTO. Um `Number(chave)` aqui colapsaria a
        // paginacao: CNPJs com zero a esquerda comparariam iguais.
        .input("ultimaChave", ultimaChave ?? CHAVE_INICIAL)
    );

    return {
      linhas: linhas.map((l) => ({
        chave: String(l.chave).trim(),
        cadastros: Number(l.cadastros),
        nomeExemplo: l.nomeExemplo === null || l.nomeExemplo === undefined ? null : String(l.nomeExemplo),
        razoesSociaisDistintas: Number(l.razoesSociaisDistintas ?? 0)
      })),
      proximaChave: linhas.length > 0 ? String(linhas[linhas.length - 1].chave).trim() : null
    };
  }

  paraAchado(linha: LinhaRecorte, contexto: { runId: string; snapshotId: string | null }): Achado {
    return montarAchadoDeRecorte(linha, contexto);
  }
}

const CATEGORIA_RECORTE: CategoriaAchado = "MESMO_CNPJ_VARIOS_CADASTROS";

/**
 * Converte a linha do recorte em achado.
 *
 * FORA da classe para que o job em modo *dry run* e os testes usem exatamente a
 * mesma conversão que a leitura real — se a conversão divergisse, o ensaio não
 * ensaiaria nada.
 *
 * A chave de origem entra como `cnpj:<valor>`: prefixada para que o
 * `fingerprint` de dois recortes diferentes nunca coincida por acaso, e sem
 * conversão numérica.
 */
export function montarAchadoDeRecorte(
  linha: LinhaRecorte,
  contexto: { runId: string; snapshotId: string | null }
): Achado {
  return {
    categoria: CATEGORIA_RECORTE,
    chavesOrigem: [`cnpj:${linha.chave}`],
    alcanceCadastros: linha.cadastros,
    // O recorte NAO conta processos: contar exigiria outra leitura, e declarar
    // zero seria afirmar que nenhum processo esta em jogo. Zero aqui significa
    // "nao medido neste recorte", e a triagem trata pelo alcance.
    processosPotencialmenteAfetados: 0,
    // Evidencia disponivel: os proprios cadastros que compartilham o CNPJ.
    evidenciasDisponiveis: linha.cadastros,
    diasPendente: 0,
    /**
     * INCERTEZA a partir da divergencia de razao social.
     *
     * Mesmo CNPJ com uma unica razao social e quase certamente o mesmo
     * estabelecimento; com varias, pode ser alteracao de denominacao ao longo do
     * tempo OU erro de digitacao que juntou empresas diferentes. O robo nao sabe
     * qual — e, pela §9.2, incerteza SOBE a prioridade em vez de descer.
     */
    incerteza: linha.razoesSociaisDistintas > 1 ? 0.7 : 0.2,
    podeAfetarCertidao: true,
    runId: contexto.runId,
    snapshotId: contexto.snapshotId,
    observacao:
      `${linha.cadastros} cadastros compartilham o mesmo CNPJ` +
      (linha.razoesSociaisDistintas > 1
        ? `, com ${linha.razoesSociaisDistintas} razoes sociais distintas.`
        : ", com razao social unica.")
  };
}

/** Procedência da fonte configurada, para copiar na linha da execução. */
export function procedenciaAtual(modo: ModoFonte, snapshotId: string | null, versaoRegras: string) {
  const identidade = identidadeFonteConfigurada(modo);
  return {
    modoFonte: modo,
    snapshotId,
    ambiente: identidade.ambiente,
    databaseVerificado: identidade.databaseVerificado,
    esquemaVersao: identidade.esquemaVersao,
    mecanismo: identidade.mecanismo as string,
    atualizadaEm: identidade.atualizadaEm,
    qualidadeAtualidade: identidade.qualidadeAtualidade as string,
    limitacoes: identidade.limitacoesCobertura,
    versaoRegras
  };
}
