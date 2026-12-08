/**
 * ADAPTADOR SQL Server do importador RFB: banco PRÓPRIO por mês
 * (`rfb_cnpj_AAAAMM`) na instância local MVPCERTIDOES, separado do banco do
 * piloto e do snapshot. Nunca toca `etcm`.
 *
 * Esquemas:
 *   ctl   — controle da importação (arquivo, SHA-256, contagens, estado);
 *   stage — heaps de carga (compressão ROW), uma coluna `arquivo` por linha
 *           para apagar o parcial de um arquivo que caiu no meio;
 *   rfb   — tabelas PUBLICADAS, que a aplicação lê. Só recebem dados pela troca
 *           atômica (`ALTER SCHEMA ... TRANSFER` numa transação) em `finalizar`.
 *
 * Identidades (mesmo padrão do snapshot-base do piloto): o login do processo
 * rebaixado só tem CONNECT + IMPERSONATE; `rfb_leitor` é usuário SEM LOGIN com
 * SELECT no esquema `rfb` e mais nada.
 *
 * SQL Server Express limita cada banco a 10 GB de dados. Os arquivos da RFB
 * vêm ordenados pela chave e com faixas disjuntas; o importador os carrega na
 * ordem da chave direto na tabela já clusterizada (compressão PAGE), então não
 * há heap intermediária nem reconstrução de índice — e nenhum pico de espaço.
 * O tamanho é medido a cada arquivo.
 */
import type sql from "mssql";
import type { TipoArquivoRfb } from "./layoutRfb";
import type { ArquivoPlano, BancoImportacao, Contagens, EstadoArquivo } from "./importadorRfb";

export const USUARIO_LEITOR_RFB = "rfb_leitor";
export const LIMITE_EXPRESS_MB = 10_240;

const STAGING: Record<TipoArquivoRfb, { tabela: string; ddl: string; insert: string }> = {
  EMPRESAS: {
    tabela: "stage.empresa",
    ddl: `CREATE TABLE stage.empresa (arquivo smallint NOT NULL, cnpj_basico char(8) NOT NULL,
      razao_social varchar(200) NOT NULL, natureza_juridica smallint NULL);
      CREATE CLUSTERED INDEX CX_empresa ON stage.empresa(cnpj_basico) WITH (DATA_COMPRESSION = PAGE);`,
    insert: `INSERT INTO stage.empresa WITH (TABLOCK) (arquivo, cnpj_basico, razao_social, natureza_juridica)
      SELECT @a, b, r, n FROM OPENJSON(@j) WITH (b char(8) '$.b', r varchar(200) '$.r', n smallint '$.n');`
  },
  ESTABELECIMENTOS: {
    tabela: "stage.estabelecimento",
    ddl: `CREATE TABLE stage.estabelecimento (arquivo smallint NOT NULL, cnpj char(14) NOT NULL, matriz_filial tinyint NULL,
      nome_fantasia varchar(120) NULL, situacao tinyint NULL, data_situacao date NULL, motivo smallint NULL,
      data_inicio_atividade date NULL, municipio smallint NULL, uf char(2) NULL);
      CREATE CLUSTERED INDEX CX_estabelecimento ON stage.estabelecimento(cnpj) WITH (DATA_COMPRESSION = PAGE);`,
    insert: `INSERT INTO stage.estabelecimento WITH (TABLOCK) (arquivo, cnpj, matriz_filial, nome_fantasia, situacao, data_situacao, motivo,
      data_inicio_atividade, municipio, uf)
      SELECT @a, c, m, f, s, ds, mo, di, mu, uf FROM OPENJSON(@j) WITH (c char(14) '$.c', m tinyint '$.m', f varchar(120) '$.f',
      s tinyint '$.s', ds date '$.ds', mo smallint '$.mo', di date '$.di', mu smallint '$.mu', uf char(2) '$.uf');`
  },
  NATUREZAS: {
    tabela: "stage.natureza",
    ddl: "CREATE TABLE stage.natureza (arquivo smallint NOT NULL, codigo smallint NOT NULL, descricao varchar(200) NOT NULL); CREATE CLUSTERED INDEX CX_natureza ON stage.natureza(codigo);",
    insert: "INSERT INTO stage.natureza WITH (TABLOCK) (arquivo, codigo, descricao) SELECT @a, c, d FROM OPENJSON(@j) WITH (c smallint '$.c', d varchar(200) '$.d');"
  },
  MOTIVOS: {
    tabela: "stage.motivo",
    ddl: "CREATE TABLE stage.motivo (arquivo smallint NOT NULL, codigo smallint NOT NULL, descricao varchar(200) NOT NULL); CREATE CLUSTERED INDEX CX_motivo ON stage.motivo(codigo);",
    insert: "INSERT INTO stage.motivo WITH (TABLOCK) (arquivo, codigo, descricao) SELECT @a, c, d FROM OPENJSON(@j) WITH (c smallint '$.c', d varchar(200) '$.d');"
  },
  MUNICIPIOS: {
    tabela: "stage.municipio",
    ddl: "CREATE TABLE stage.municipio (arquivo smallint NOT NULL, codigo smallint NOT NULL, descricao varchar(200) NOT NULL); CREATE CLUSTERED INDEX CX_municipio ON stage.municipio(codigo);",
    insert: "INSERT INTO stage.municipio WITH (TABLOCK) (arquivo, codigo, descricao) SELECT @a, c, d FROM OPENJSON(@j) WITH (c smallint '$.c', d varchar(200) '$.d');"
  }
};

/** Chave do índice clusterizado de cada tabela (criado junto com a tabela de carga). */
const CHAVE_FINAL: Record<TipoArquivoRfb, string> = {
  EMPRESAS: "cnpj_basico",
  ESTABELECIMENTOS: "cnpj",
  NATUREZAS: "codigo",
  MOTIVOS: "codigo",
  MUNICIPIOS: "codigo"
};

export function nomeBancoDoMes(mes: string): string {
  if (!/^\d{4}-\d{2}$/.test(mes)) throw new Error("Mes deve ser AAAA-MM.");
  return `rfb_cnpj_${mes.replace("-", "")}`;
}

export async function prepararBanco(master: sql.ConnectionPool, banco: string): Promise<{ criado: boolean; edicao: string }> {
  if (!/^rfb_cnpj_\d{6}$/.test(banco)) throw new Error("Banco RFB fora do padrao rfb_cnpj_AAAAMM.");
  const r = await master.request().input("b", banco).query<{ existe: number; edicao: string }>(
    "SELECT CASE WHEN DB_ID(@b) IS NULL THEN 0 ELSE 1 END AS existe, CAST(SERVERPROPERTY('Edition') AS nvarchar(128)) AS edicao"
  );
  const { existe, edicao } = r.recordset[0];
  if (!existe) {
    await master.request().batch(`CREATE DATABASE [${banco}]; ALTER DATABASE [${banco}] SET RECOVERY SIMPLE; ALTER AUTHORIZATION ON DATABASE::[${banco}] TO [sa];`);
  }
  return { criado: !existe, edicao };
}

export async function prepararEsquemas(db: sql.ConnectionPool): Promise<void> {
  await db.request().batch(`
    IF SCHEMA_ID(N'ctl') IS NULL EXEC(N'CREATE SCHEMA ctl');
    IF SCHEMA_ID(N'stage') IS NULL EXEC(N'CREATE SCHEMA stage');
    IF SCHEMA_ID(N'rfb') IS NULL EXEC(N'CREATE SCHEMA rfb');
    IF OBJECT_ID(N'ctl.arquivo', N'U') IS NULL CREATE TABLE ctl.arquivo (
      id smallint IDENTITY(1,1) PRIMARY KEY, nome varchar(80) NOT NULL UNIQUE, tipo varchar(20) NOT NULL,
      sha256 char(64) NOT NULL, bytes bigint NOT NULL, estado varchar(12) NOT NULL CHECK (estado IN ('IMPORTANDO','CONCLUIDO')),
      lidas bigint NOT NULL DEFAULT 0, inseridas bigint NOT NULL DEFAULT 0, rejeitadas bigint NOT NULL DEFAULT 0,
      cpf_removidos bigint NOT NULL DEFAULT 0, amostra_rejeicoes nvarchar(max) NULL, segundos int NULL,
      iniciado_em datetime2(3) NOT NULL DEFAULT SYSUTCDATETIME(), concluido_em datetime2(3) NULL);
    IF OBJECT_ID(N'ctl.publicacao', N'U') IS NULL CREATE TABLE ctl.publicacao (
      seq int IDENTITY(1,1) PRIMARY KEY, mes_referencia char(7) NOT NULL, publicado_em datetime2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
      resumo_json nvarchar(max) NOT NULL);`);
  for (const s of Object.values(STAGING)) {
    await db.request().batch(`IF OBJECT_ID(N'${s.tabela}', N'U') IS NULL BEGIN ${s.ddl} END`);
  }
}

export class BancoRfbSqlServer implements BancoImportacao {
  constructor(private readonly db: sql.ConnectionPool) {}

  async estadoArquivos(): Promise<EstadoArquivo[]> {
    const r = await this.db.request().query<EstadoArquivo>(
      "SELECT id, nome, sha256, estado, lidas, inseridas, rejeitadas FROM ctl.arquivo ORDER BY id"
    );
    return r.recordset.map((e) => ({ ...e, lidas: Number(e.lidas), inseridas: Number(e.inseridas), rejeitadas: Number(e.rejeitadas) }));
  }

  async iniciarArquivo(a: ArquivoPlano): Promise<number> {
    const r = await this.db.request().input("n", a.nome).input("t", a.tipo).input("s", a.sha256).input("b", a.bytes).query<{ id: number }>(
      `MERGE ctl.arquivo AS d USING (SELECT @n AS nome) AS o ON d.nome = o.nome
       WHEN MATCHED THEN UPDATE SET estado = 'IMPORTANDO', sha256 = @s, bytes = @b, iniciado_em = SYSUTCDATETIME(), concluido_em = NULL
       WHEN NOT MATCHED THEN INSERT (nome, tipo, sha256, bytes, estado) VALUES (@n, @t, @s, @b, 'IMPORTANDO')
       OUTPUT inserted.id;`
    );
    return r.recordset[0].id;
  }

  async limparStaging(tipo: TipoArquivoRfb, arquivoId: number): Promise<void> {
    // Em blocos, para o log (recuperação SIMPLE) não crescer de uma vez.
    for (;;) {
      const r = await this.db.request().input("a", arquivoId).query(`DELETE TOP (500000) FROM ${STAGING[tipo].tabela} WHERE arquivo = @a`);
      if ((r.rowsAffected[0] ?? 0) === 0) break;
    }
  }

  async inserir(tipo: TipoArquivoRfb, arquivoId: number, linhas: unknown[]): Promise<void> {
    await this.db.request().input("a", arquivoId).input("j", JSON.stringify(linhas)).query(STAGING[tipo].insert);
  }

  async contarStaging(tipo: TipoArquivoRfb, arquivoId: number, faixa: { primeira: string; ultima: string } | null): Promise<number> {
    // Com a faixa de chaves do arquivo, a contagem é uma busca por intervalo no índice; sem ela, varredura.
    const usaFaixa = faixa !== null && (tipo === "EMPRESAS" || tipo === "ESTABELECIMENTOS");
    const filtro = usaFaixa ? `${CHAVE_FINAL[tipo]} BETWEEN @p AND @u AND arquivo = @a` : "arquivo = @a";
    const req = this.db.request().input("a", arquivoId);
    if (usaFaixa) req.input("p", faixa.primeira).input("u", faixa.ultima);
    const r = await req.query<{ n: number }>(`SELECT COUNT_BIG(*) AS n FROM ${STAGING[tipo].tabela} WHERE ${filtro}`);
    return Number(r.recordset[0].n);
  }

  async concluirArquivo(arquivoId: number, c: Contagens): Promise<void> {
    await this.db.request().input("id", arquivoId).input("l", c.lidas).input("i", c.inseridas)
      .input("r", c.rejeitadasCsv + c.rejeitadasMapeamento).input("cpf", c.cpfRemovidos)
      .input("am", JSON.stringify(c.amostraRejeicoes.slice(0, 20))).input("s", c.segundos)
      .query(`UPDATE ctl.arquivo SET estado = 'CONCLUIDO', lidas = @l, inseridas = @i, rejeitadas = @r, cpf_removidos = @cpf,
        amostra_rejeicoes = @am, segundos = @s, concluido_em = SYSUTCDATETIME() WHERE id = @id`);
  }

  async tamanhoDadosMb(): Promise<number> {
    const r = await this.db.request().query<{ mb: number }>("SELECT CAST(SUM(CAST(size AS bigint)) * 8 / 1024 AS int) AS mb FROM sys.database_files WHERE type = 0");
    return Number(r.recordset[0].mb);
  }

  async espacoUsadoMb(): Promise<number> {
    const r = await this.db.request().query<{ mb: number }>(
      "SELECT CAST(SUM(CAST(FILEPROPERTY(name, 'SpaceUsed') AS bigint)) * 8 / 1024 AS int) AS mb FROM sys.database_files WHERE type = 0"
    );
    return Number(r.recordset[0].mb);
  }

  /**
   * Confere duplicidade de chave, publica por troca atômica e concede leitura.
   * Reexecutável: o que já foi publicado não é refeito.
   */
  async finalizar(mes: string, loginLeitura: string, resumo: unknown): Promise<{ duplicados: Record<string, number>; linhas: Record<string, number> }> {
    if (!/^[A-Za-z0-9_.\\-]{3,120}$/.test(loginLeitura)) throw new Error("Login de leitura invalido.");
    const duplicados: Record<string, number> = {};
    const linhas: Record<string, number> = {};
    for (const [tipo, s] of Object.entries(STAGING) as Array<[TipoArquivoRfb, (typeof STAGING)[TipoArquivoRfb]]>) {
      const nomeFinal = s.tabela.replace("stage.", "rfb.");
      const jaPublicada = (await this.db.request().query(`SELECT OBJECT_ID(N'${nomeFinal}', N'U') AS id`)).recordset[0].id !== null;
      const alvo = jaPublicada ? nomeFinal : s.tabela;
      const chave = CHAVE_FINAL[tipo];
      duplicados[tipo] = Number((await this.db.request().query<{ n: number }>(
        `SELECT COUNT_BIG(*) AS n FROM (SELECT ${chave} FROM ${alvo} GROUP BY ${chave} HAVING COUNT_BIG(*) > 1) d`
      )).recordset[0].n);
      linhas[tipo] = Number((await this.db.request().query<{ n: number }>(`SELECT COUNT_BIG(*) AS n FROM ${alvo}`)).recordset[0].n);
    }
    // Troca atômica: tudo ou nada.
    const transferencias = Object.values(STAGING)
      .map((s) => `IF OBJECT_ID(N'${s.tabela.replace("stage.", "rfb.")}', N'U') IS NULL ALTER SCHEMA rfb TRANSFER ${s.tabela};`)
      .join("\n");
    await this.db.request().input("m", mes).input("r", JSON.stringify({ ...((resumo as object) ?? {}), duplicados, linhas })).batch(`
      SET XACT_ABORT ON; BEGIN TRAN;
      ${transferencias}
      IF OBJECT_ID(N'rfb.metadados', N'U') IS NULL CREATE TABLE rfb.metadados (mes_referencia char(7) NOT NULL, publicado_em datetime2(3) NOT NULL,
        layout varchar(60) NOT NULL, natureza varchar(30) NOT NULL);
      DELETE FROM rfb.metadados;
      INSERT INTO rfb.metadados (mes_referencia, publicado_em, layout, natureza) VALUES (@m, SYSUTCDATETIME(), 'rfb-cnpj-dados-abertos-layout-2023', 'OFICIAL_ARQUIVO');
      INSERT INTO ctl.publicacao (mes_referencia, resumo_json) VALUES (@m, @r);
      COMMIT;`);
    await this.db.request().batch(`
      IF DATABASE_PRINCIPAL_ID(N'${USUARIO_LEITOR_RFB}') IS NULL CREATE USER [${USUARIO_LEITOR_RFB}] WITHOUT LOGIN WITH DEFAULT_SCHEMA = [rfb];
      GRANT SELECT ON SCHEMA::[rfb] TO [${USUARIO_LEITOR_RFB}];
      DENY SELECT, INSERT, UPDATE, DELETE, ALTER ON SCHEMA::[stage] TO [${USUARIO_LEITOR_RFB}];
      DENY SELECT, INSERT, UPDATE, DELETE, ALTER ON SCHEMA::[ctl] TO [${USUARIO_LEITOR_RFB}];
      IF DATABASE_PRINCIPAL_ID(N'${loginLeitura}') IS NULL CREATE USER [${loginLeitura}] FOR LOGIN [${loginLeitura}] WITH DEFAULT_SCHEMA = [rfb];
      DENY SELECT, INSERT, UPDATE, DELETE, ALTER, EXECUTE, CONTROL ON SCHEMA::[rfb] TO [${loginLeitura}];
      DENY SELECT, INSERT, UPDATE, DELETE, ALTER, EXECUTE, CONTROL ON SCHEMA::[stage] TO [${loginLeitura}];
      DENY SELECT, INSERT, UPDATE, DELETE, ALTER, EXECUTE, CONTROL ON SCHEMA::[ctl] TO [${loginLeitura}];
      DENY CREATE TABLE, CREATE VIEW, CREATE PROCEDURE, CREATE FUNCTION, CREATE SCHEMA, BACKUP DATABASE, SHOWPLAN TO [${loginLeitura}];
      GRANT IMPERSONATE ON USER::[${USUARIO_LEITOR_RFB}] TO [${loginLeitura}];`);
    return { duplicados, linhas };
  }
}

/** Tamanhos alocados (bytes) de dados e log do banco, ou zeros se ele não existe. */
export async function tamanhosDoBanco(master: sql.ConnectionPool, banco: string): Promise<{ dados: number; log: number }> {
  const r = await master.request().input("b", banco).query<{ tipo: number; bytes: number }>(
    "SELECT type AS tipo, SUM(CAST(size AS bigint)) * 8192 AS bytes FROM sys.master_files WHERE database_id = DB_ID(@b) GROUP BY type"
  );
  return { dados: Number(r.recordset.find((x) => Number(x.tipo) === 0)?.bytes ?? 0), log: Number(r.recordset.find((x) => Number(x.tipo) === 1)?.bytes ?? 0) };
}

/**
 * Redução CONTROLADA do log depois da carga (recuperação SIMPLE): CHECKPOINT e
 * SHRINKFILE do log para 256 MB. Não toca nos dados; se a próxima carga precisar,
 * o log cresce de novo.
 */
export async function reduzirLog(db: sql.ConnectionPool): Promise<{ antesMb: number; depoisMb: number }> {
  const arq = (await db.request().query<{ nome: string; mb: number }>("SELECT name AS nome, CAST(size AS bigint) * 8 / 1024 AS mb FROM sys.database_files WHERE type = 1")).recordset[0];
  if (!arq || !/^[A-Za-z0-9_]+$/.test(arq.nome)) throw new Error("RFB_LOG_NAO_ENCONTRADO");
  const rec = (await db.request().query<{ r: string }>("SELECT recovery_model_desc AS r FROM sys.databases WHERE database_id = DB_ID()")).recordset[0]?.r;
  if (rec !== "SIMPLE") throw new Error(`RFB_RECUPERACAO_NAO_SIMPLE (${rec})`);
  await db.request().batch(`CHECKPOINT; DBCC SHRINKFILE (N'${arq.nome}', 256) WITH NO_INFOMSGS;`);
  const depois = (await db.request().query<{ mb: number }>("SELECT CAST(size AS bigint) * 8 / 1024 AS mb FROM sys.database_files WHERE type = 1")).recordset[0];
  return { antesMb: Number(arq.mb), depoisMb: Number(depois.mb) };
}
