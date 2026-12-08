/**
 * COLETA o recorte do eTCM usado pela emissão por CNPJ no piloto (ADR-025).
 *
 *   node --env-file=../mvp-certidoes-etcm/.env --import tsx scripts/piloto-real/coletar-fonte-emissao.ts --saida ../piloto-real/evidencias/fonte-emissao-AAAAMMDD.json
 *
 * Somente leitura na réplica institucional (conta configurada, sem sysadmin nem
 * db_owner), transação SERIALIZABLE de leitura, contagens reconciliadas dentro
 * da mesma transação. Arquivo imutável (criação exclusiva) + manifesto com
 * SHA-256 na pasta restrita de evidências. Nenhum valor cadastral vai para o
 * console, para erros ou para relatório.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import sql from "mssql";
import { assertReadOnly, closeSqlPool, getSqlPool } from "../../src/server/db/sqlServer";
import { env } from "../../src/server/config/env";
import {
  SQL_DATA_CORTE,
  SQL_PESSOAS_EMISSAO,
  SQL_PESSOAS_EMISSAO_CONTAGEM,
  SQL_VINCULOS_EMISSAO,
  SQL_VINCULOS_EMISSAO_CONTAGEM,
  montarFonteEmissao,
  type LinhaGrupoEtcm,
  type LinhaPessoaEtcm,
  type LinhaVinculoEtcm
} from "../../src/server/domain/emissao/fonteEtcm";
import { descobrirEstruturasConsolidacao, isConsolidacaoClearlyProcessed } from "../../src/server/domain/saneamento/pessoaConsolidationRepository";

const argumento = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const ident = (v: string) => {
  if (!/^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)?$/.test(v)) throw new Error("EMISSAO_IDENTIFICADOR_INVALIDO");
  return v.split(".").map((p) => `[${p}]`).join(".");
};

async function main() {
  if (env.SQLSERVER_DATABASE !== "etcm" || !env.SQLSERVER_READONLY) throw new Error("EMISSAO_FONTE_INDEVIDA");
  const raiz = path.resolve("../piloto-real/evidencias");
  const saida = path.resolve(argumento("saida") ?? "");
  const rel = path.relative(raiz, saida);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || fs.existsSync(saida)) throw new Error("EMISSAO_DESTINO_RESTRITO_NOVO_EXIGIDO");

  // Estrutura da consolidação de pessoas descoberta por metadados (fora da transação).
  const d = await descobrirEstruturasConsolidacao();
  const sqlGrupos =
    d.disponivel && d.tabelaCabecalho && d.tabelaItem && d.colunaItemFk && d.colunaItemPessoa
      ? `SELECT h.[cod] AS grupo, h.[cod_pessoa_principal] AS principal, i.${ident(d.colunaItemPessoa)} AS item,
           ${d.colunaStatus?.toLowerCase() === "cod_status" && d.tabelaStatus ? "CONVERT(varchar(80), st.[descricao])" : d.colunaStatus ? `CONVERT(varchar(80), h.${ident(d.colunaStatus)})` : "CAST(NULL AS varchar(80))"} AS status
         FROM ${ident(d.tabelaCabecalho)} h
         LEFT JOIN ${ident(d.tabelaItem)} i ON i.${ident(d.colunaItemFk)} = h.[cod]
         ${d.colunaStatus?.toLowerCase() === "cod_status" && d.tabelaStatus ? `LEFT JOIN ${ident(d.tabelaStatus)} st ON st.[cod] = h.[cod_status]` : ""}`
      : null;

  const pool = await getSqlPool();
  const tx = pool.transaction();
  let aberta = false;
  try {
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    aberta = true;
    const id = (await tx.request().query(`SELECT DB_NAME() banco, IS_SRVROLEMEMBER('sysadmin') sysadmin, IS_ROLEMEMBER('db_owner') dbOwner`)).recordset[0];
    if (id.banco !== "etcm" || id.sysadmin !== 0 || id.dbOwner !== 0) throw new Error("EMISSAO_IDENTIDADE_INDEVIDA");
    const inicioColeta = new Date().toISOString();
    for (const q of [SQL_PESSOAS_EMISSAO, SQL_VINCULOS_EMISSAO, SQL_DATA_CORTE, ...(sqlGrupos ? [sqlGrupos] : [])]) assertReadOnly(q);

    const pessoas = (await tx.request().query<LinhaPessoaEtcm>(SQL_PESSOAS_EMISSAO)).recordset;
    const totalPessoas = Number((await tx.request().query(SQL_PESSOAS_EMISSAO_CONTAGEM)).recordset[0].total);
    if (totalPessoas !== pessoas.length) throw new Error("EMISSAO_CONTAGEM_PESSOAS_DIVERGENTE");
    const vinculos = (await tx.request().query<LinhaVinculoEtcm>(SQL_VINCULOS_EMISSAO)).recordset;
    const totalVinculos = Number((await tx.request().query(SQL_VINCULOS_EMISSAO_CONTAGEM)).recordset[0].total);
    if (totalVinculos !== new Set(vinculos.map((v) => `${v.codPessoa}|${v.codProcesso}`)).size) throw new Error("EMISSAO_CONTAGEM_VINCULOS_DIVERGENTE");
    const corte = (await tx.request().query<{ maxAutuacao: string | null; maxAlteracaoPessoa: string | null }>(SQL_DATA_CORTE)).recordset[0];
    const grupos: LinhaGrupoEtcm[] = [];
    if (sqlGrupos) {
      for (const g of (await tx.request().query<{ grupo: number; principal: number; item: number | null; status: string | null }>(sqlGrupos)).recordset) {
        const processado = isConsolidacaoClearlyProcessed(g.status);
        if (!grupos.some((x) => x.grupo === g.grupo && x.codPessoa === g.principal)) grupos.push({ grupo: g.grupo, codPessoa: g.principal, papel: "PRINCIPAL", processado });
        if (g.item != null && !grupos.some((x) => x.grupo === g.grupo && x.codPessoa === g.item)) grupos.push({ grupo: g.grupo, codPessoa: g.item, papel: "SUBSTITUIDO", processado });
      }
    }
    const fimColeta = new Date().toISOString();
    await tx.commit();
    aberta = false;

    const idFonte = `EMISETCM-${fimColeta.replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z")}-${randomUUID().slice(0, 8)}`;
    const fonte = montarFonteEmissao(
      { pessoas, vinculos, grupos, maxAutuacao: corte.maxAutuacao, maxAlteracaoPessoa: corte.maxAlteracaoPessoa },
      { id: idFonte, host: env.SQLSERVER_HOST, banco: env.SQLSERVER_DATABASE, inicioColeta, fimColeta }
    );
    const conteudo = JSON.stringify(fonte);
    const sha = createHash("sha256").update(conteudo).digest("hex");
    fs.mkdirSync(raiz, { recursive: true });
    fs.writeFileSync(saida, conteudo, { flag: "wx" });
    const manifesto = { id: idFonte, formato: fonte.formato, versao: fonte.versao, fonte: fonte.fonte, inicioColeta, fimColeta, isolamento: "SERIALIZABLE",
      dataCorte: fonte.dataCorte, evidenciaCorte: fonte.evidenciaCorte, contagens: fonte.contagens, arquivoSha256: sha };
    fs.writeFileSync(`${saida}.manifesto.json`, JSON.stringify(manifesto, null, 2), { flag: "wx" });
    console.log(JSON.stringify({ id: idFonte, dataCorte: fonte.dataCorte, contagens: fonte.contagens, arquivoSha256: sha, semValoresCadastrais: true }));
  } finally {
    if (aberta) await tx.rollback();
    await closeSqlPool();
  }
}

main().catch((e) => {
  const codigo = String(e?.message ?? "").match(/^EMISSAO_[A-Z_]+/)?.[0] ?? "EMISSAO_COLETA_FALHOU_SEM_DADOS_NO_LOG";
  console.error(codigo);
  process.exitCode = 1;
});
