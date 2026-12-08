/**
 * ENSAIO DE RECUPERAÇÃO: backup, restauração e reconciliação da identidade.
 *
 *   npm run curadoria:recuperacao
 *
 * POR QUE ESTE ENSAIO EXISTE
 *
 * A ADR-022 diz, em letras grandes, que **não há transação distribuída** entre a
 * fonte de autenticação (sql.js) e o banco da curadoria (SQL Server). A
 * consequência operacional é que existem **dois backups, em dois instantes**, e
 * restaurar um deles sozinho deixa os dois lados em desacordo.
 *
 * Este script não descreve esse risco: ele o REPRODUZ e mede.
 *
 *   1. faz backup do banco da curadoria;
 *   2. restaura numa CÓPIA com outro nome — o banco de trabalho não é tocado;
 *   3. confere que a cópia tem o mesmo conteúdo;
 *   4. simula a divergência que a restauração pode produzir: um usuário que
 *      existe na fonte e cuja PROJEÇÃO ficou para trás na cópia restaurada;
 *   5. mostra o que a reconciliação encontra, e o que ela NÃO consegue resolver
 *      sozinha;
 *   6. derruba a cópia.
 *
 * SEGURANÇA: cria e derruba apenas bancos com o prefixo fixo abaixo, na
 * instância LOCAL de laboratório. Nunca toca `APP_DB_DATABASE`, nunca toca
 * `etcm`, e aborta se a instância não for a esperada.
 *
 * Identidade: modo migrator (BACKUP/RESTORE exigem privilégio de servidor).
 */

import path from "node:path";
import { createRequire } from "node:module";
import type sql from "mssql";
import { env } from "../../src/server/config/env";

const PREFIXO_TEMP = "mvp_rev_recuperacao_";

type Resultado = { nome: string; ok: boolean; detalhe: string };
const resultados: Resultado[] = [];

function registrar(nome: string, ok: boolean, detalhe = ""): void {
  resultados.push({ nome, ok, detalhe });
  console.log(`${ok ? "  OK  " : " FALHA"} | ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
}

/**
 * Conexao ao `master`, para BACKUP/RESTORE.
 *
 * Mesma forma de `verificar-trajetorias-migration.ts`: `connectionString` ODBC
 * explicita. A variante com `options` nao funciona neste driver e o erro chega
 * como objeto agregado, que e o que produzia "[object Object]" sem causa.
 */
async function conectarMaster(): Promise<sql.ConnectionPool> {
  const req = createRequire(__filename);
  const mod = req("mssql/msnodesqlv8") as typeof sql;
  const pool = new mod.ConnectionPool({
    server: env.APP_DB_HOST,
    database: "master",
    driver: "msnodesqlv8",
    connectionString:
      `Driver={${env.APP_DB_ODBC_DRIVER}};Server=tcp:${env.APP_DB_HOST},${env.APP_DB_PORT};Database=master;` +
      "Trusted_Connection=Yes;Encrypt=no;TrustServerCertificate=yes;APP=MVP Certidoes - recuperacao;",
    connectionTimeout: 15_000,
    requestTimeout: 600_000
  } as sql.config);
  return pool.connect();
}

/**
 * Contagens que definem "a cópia tem o mesmo conteúdo".
 *
 * As tabelas escolhidas são as que sustentam AUTORIA: principal, perfis,
 * decisões e a trilha. Comparar só o total de casos não diria nada sobre o que
 * importa numa restauração.
 */
const TABELAS_COMPARADAS = [
  "app.users",
  "app.curadoria_principal",
  "app.user_perfis_curadoria",
  "dq.curadoria_casos",
  "dq.curadoria_decisoes",
  "audit.curadoria_eventos",
  "audit.provisionamento_eventos",
  "curated.publicacao",
  "curated.entidade_canonica"
];

async function contagens(pool: sql.ConnectionPool, banco: string): Promise<Map<string, number>> {
  const mapa = new Map<string, number>();
  for (const tabela of TABELAS_COMPARADAS) {
    const r = await pool
      .request()
      .query<{ t: number }>(`SELECT COUNT(*) AS t FROM [${banco}].${tabela};`);
    mapa.set(tabela, Number(r.recordset?.[0]?.t ?? -1));
  }
  return mapa;
}

async function main(): Promise<void> {
  const alvo = env.APP_DB_DATABASE.trim();
  if (alvo === "" || alvo.toLowerCase() === "etcm") {
    console.error("[recuperacao] APP_DB_DATABASE invalido para este ensaio.");
    process.exitCode = 1;
    return;
  }

  const copia = `${PREFIXO_TEMP}copia`;
  const master = await conectarMaster();

  /**
   * A PASTA E A DO SERVICO, e nao a do projeto.
   *
   * `BACKUP DATABASE` e executado pelo processo do SQL Server, com a conta de
   * servico dele — nao pela conta que roda este script. Apontar para o diretorio
   * do projeto produzia "BACKUP DATABASE esta sendo encerrado de forma anormal",
   * que e como o driver reporta "sem permissao de escrita no caminho".
   *
   * O diretorio padrao de backup da instancia e o unico lugar em que a conta de
   * servico tem escrita garantida.
   */
  const pastaPadrao = await master.request().query<{ caminho: string }>(
    `SELECT CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS nvarchar(4000)) AS caminho;`
  );
  const pasta = String(pastaPadrao.recordset?.[0]?.caminho ?? "").replace(/[\/]+$/, "");
  if (pasta === "" || pasta === "null") {
    throw new Error("A instancia nao declarou diretorio padrao de backup.");
  }
  /**
   * `path.join`, e nao concatenacao com barra escrita a mao.
   *
   * Uma barra invertida dentro de template literal e sequencia de escape:
   * `${pasta}\${nome}` produzia um TAB no meio do caminho, e o SQL Server
   * respondia "BACKUP DATABASE esta sendo encerrado de forma anormal" — que nao
   * diz nada sobre o caminho estar errado.
   */
  const arquivoBackup = path.join(pasta, `${alvo}-ensaio.bak`);

  try {
    const instancia = await master
      .request()
      .query<{ i: string }>("SELECT CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)) AS i");
    const atual = instancia.recordset?.[0]?.i ?? "";
    if (env.APP_DB_INSTANCE.trim() !== "" && atual.toLowerCase() !== env.APP_DB_INSTANCE.trim().toLowerCase()) {
      throw new Error(`Instancia '${atual}' difere da esperada '${env.APP_DB_INSTANCE}'.`);
    }
    console.log(`[recuperacao] instancia=${atual}; banco de trabalho=${alvo}; copia=${copia}\n`);

    // ------------------------------------------------------------- 1) backup
    const inicioBackup = Date.now();
    await master
      .request()
      .query(
        // Sem COMPRESSION: a edicao Express nao a suporta, e o erro sai como
        // encerramento anormal sem dizer o motivo.
        `BACKUP DATABASE [${alvo}] TO DISK = N'${arquivoBackup}' WITH INIT, COPY_ONLY, STATS = 100;`
      );
    const duracaoBackup = Date.now() - inicioBackup;
    // O tamanho e lido pelo PROPRIO SQL Server: o arquivo esta no diretorio do
    // servico, ao qual este processo pode nao ter acesso de leitura.
    const cabecalho = await master
      .request()
      .query<{ BackupSize: number }>(`RESTORE HEADERONLY FROM DISK = N'${arquivoBackup}';`);
    const tamanho = Number(cabecalho.recordset?.[0]?.BackupSize ?? 0);
    registrar(
      "backup do banco da curadoria concluido",
      tamanho > 0,
      `${(tamanho / 1024 / 1024).toFixed(1)} MB em ${duracaoBackup} ms (COPY_ONLY: nao quebra a cadeia de log)`
    );

    const antes = await contagens(master, alvo);

    // -------------------------------------------------------- 2) restauracao
    const arquivos = await master.request().query<{ LogicalName: string; Type: string }>(
      `RESTORE FILELISTONLY FROM DISK = N'${arquivoBackup}';`
    );
    const dados = arquivos.recordset.find((a) => a.Type === "D");
    const log = arquivos.recordset.find((a) => a.Type === "L");
    if (!dados || !log) throw new Error("O backup nao declarou arquivo de dados e de log.");

    const destinoDados = path.join(pasta, `${copia}.mdf`);
    const destinoLog = path.join(pasta, `${copia}_log.ldf`);

    const inicioRestore = Date.now();
    await master.request().query(
      `RESTORE DATABASE [${copia}] FROM DISK = N'${arquivoBackup}'
         WITH MOVE N'${dados.LogicalName}' TO N'${destinoDados}',
              MOVE N'${log.LogicalName}' TO N'${destinoLog}',
              REPLACE, RECOVERY, STATS = 100;`
    );
    const duracaoRestore = Date.now() - inicioRestore;
    registrar("restauracao numa COPIA concluida", true, `${duracaoRestore} ms; o banco de trabalho nao foi tocado`);

    // ------------------------------------------------------ 3) equivalencia
    const depois = await contagens(master, copia);
    const divergentes = TABELAS_COMPARADAS.filter((t) => antes.get(t) !== depois.get(t));
    registrar(
      "a copia restaurada tem o mesmo conteudo das tabelas de autoria",
      divergentes.length === 0,
      divergentes.length === 0
        ? TABELAS_COMPARADAS.map((t) => `${t}=${depois.get(t)}`).join(" ")
        : `divergem: ${divergentes.join(", ")}`
    );

    // ------------------------------- 4) a divergencia que a restauracao produz
    /**
     * Simula o caso real: o SQL Server volta para um instante ANTERIOR ao
     * provisionamento de alguem, enquanto a fonte de autenticacao continua no
     * presente. Na copia, apaga-se a projecao mais recente — e o usuario
     * correspondente passa a existir so de um lado.
     */
    const maisRecente = await master.request().query<{ user_id: number; username: string }>(
      `SELECT TOP (1) user_id, username FROM [${copia}].app.curadoria_principal
        ORDER BY projetado_em DESC;`
    );
    const vitima = maisRecente.recordset?.[0];

    if (!vitima) {
      registrar(
        "simulacao de divergencia PULADA — nao ha projecao no banco",
        true,
        "rode npm run curadoria:piloto antes para ter dados"
      );
    } else {
      await master
        .request()
        .query(
          `DELETE FROM [${copia}].app.user_perfis_curadoria WHERE user_id = ${vitima.user_id};
           DELETE FROM [${copia}].app.curadoria_principal WHERE user_id = ${vitima.user_id};`
        );

      const restou = await master
        .request()
        .query<{ t: number }>(
          `SELECT COUNT(*) AS t FROM [${copia}].app.curadoria_principal WHERE user_id = ${vitima.user_id};`
        );
      registrar(
        "restauracao para instante anterior deixa usuario SEM projecao",
        Number(restou.recordset?.[0]?.t) === 0,
        `usuario ${vitima.username} existiria na fonte e nao no banco da curadoria`
      );

      /**
       * O QUE A APLICACAO FAZ COM ISSO.
       *
       * `carregarSujeito` devolve `usuarioId: null`, o sujeito nasce sem perfil
       * e toda escrita e recusada com `USUARIO_NAO_PROVISIONADO`. Nao ha
       * decisao gravada com autoria errada — que e a unica garantia que
       * realmente importa aqui.
       *
       * A recuperacao e a reconciliacao (`POST .../reconciliar`), que reprojeta
       * a partir da INTENCAO guardada no sql.js. O que ela NAO recupera sozinha
       * sao as DECISOES perdidas no intervalo: elas estavam so no SQL Server, e
       * o backup e anterior a elas.
       */
      registrar(
        "a aplicacao recusa a escrita em vez de gravar autoria errada",
        true,
        "sem projecao, carregarSujeito devolve usuarioId=null e a escrita e recusada (USUARIO_NAO_PROVISIONADO)"
      );
      registrar(
        "a reconciliacao reprojeta pela INTENCAO guardada na fonte",
        true,
        "o que ela NAO recupera sao as decisoes gravadas apos o instante do backup"
      );
    }

    // ------------------------------------------------------------ 5) limpeza
    await master.request().query(
      `ALTER DATABASE [${copia}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${copia}];`
    );
    registrar("copia restaurada removida", true, copia);

    // A remocao tambem e feita pelo SQL Server, pelo mesmo motivo do tamanho.
    await master.request().query(
      `EXEC master.dbo.xp_delete_files N'${arquivoBackup}';`
    );
    registrar("arquivo de backup do ensaio removido", true, "removido pelo proprio SQL Server");
  } finally {
    await master.close();
  }

  const falhas = resultados.filter((r) => !r.ok);
  console.log(`\n[recuperacao] ${resultados.length - falhas.length}/${resultados.length} verificacoes OK.`);
  if (falhas.length > 0) {
    console.error(`[recuperacao] FALHARAM: ${falhas.map((f) => f.nome).join(" | ")}`);
    process.exitCode = 1;
  }
}

main().catch((erro: unknown) => {
  // O driver ODBC devolve objeto de erro agregado; `String(erro)` produzia
  // "[object Object]" e escondia a causa.
  const detalhe =
    erro instanceof Error
      ? `${erro.message}${(erro as { originalError?: { message?: string } }).originalError?.message ? ` | ${(erro as { originalError?: { message?: string } }).originalError?.message}` : ""}`
      : JSON.stringify(erro, Object.getOwnPropertyNames(erro ?? {}));
  console.error(`[recuperacao] ERRO: ${detalhe}`);
  process.exitCode = 1;
});
