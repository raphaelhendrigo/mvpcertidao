/**
 * OPERAÇÃO da emissão por CNPJ no piloto (ADR-025). Console e relatório só com agregados.
 *
 *   --migrar --confirmo <banco>                     (terminal ELEVADO) aplica SÓ as da emissão (0013/0014)
 *   --carregar-fonte <arquivo> --confirmo <banco>   (rebaixado) carrega o recorte do eTCM e o torna ativo
 *   --status                                        (rebaixado) recorte ativo e pedidos por desfecho
 *   --ensaio                                        (rebaixado) fluxo completo sintético em transação SEMPRE desfeita
 *
 * Alvo fixo: banco do piloto na instância local MVPCERTIDOES. Nunca etcm.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const flag = (n: string) => process.argv.includes(`--${n}`);
const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const BANCO = "mvp_certidoes_piloto_real_202609";
for (const k of ["SQLSERVER_HOST", "SQLSERVER_DATABASE", "SQLSERVER_USER", "SQLSERVER_PASSWORD"]) process.env[k] = "";
Object.assign(process.env, {
  ENABLE_REAL_DB: "false", FONTE_MODO: "snapshot_real", PILOTO_REAL_HABILITADO: "true",
  APP_DB_DATABASE: BANCO, APP_DB_HOST: "localhost", APP_DB_PORT: "14333", APP_DB_INSTANCE: "MVPCERTIDOES",
  APP_DB_AUTH_MODE: "windows", APP_DB_USER: "", APP_DB_PASSWORD: "",
  APP_DB_OPERATION_MODE: flag("migrar") ? "migrator" : "runtime",
  APP_DB_EXECUTAR_COMO_USUARIO: flag("migrar") ? "" : "piloto_runtime"
});

class Desfazer extends Error {}

async function main() {
  const acoes = ["migrar", "carregar-fonte", "status", "ensaio"].filter(flag);
  if (acoes.length !== 1) throw new Error("Informe exatamente uma acao: --migrar, --carregar-fonte, --status ou --ensaio.");
  const db = await import("../../src/server/db/appDb/sqlServerProvider");
  if (flag("migrar")) db.usarModoMigrator();
  const p = await db.createSqlServerProvider();
  try {
    const alvo = await p.get<{ banco: string; instancia: string }>("SELECT DB_NAME() banco, CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)) instancia");
    if (alvo?.banco !== BANCO || alvo.instancia !== "MVPCERTIDOES") throw new Error("EMISSAO_ALVO_INDEVIDO");

    if (flag("migrar")) {
      if (arg("confirmo") !== BANCO) throw new Error("Migration exige --confirmo com o banco exato.");
      const { runAppDbMigrations, planMigrations } = await import("../../src/server/db/appDb/appDbMigrations");
      const { APP_DB_MIGRATIONS } = await import("../../src/server/db/appDb/appDbMigrationList");
      const aplicadas = await p.all<{ migration_id: string; checksum: string }>("SELECT migration_id, checksum FROM audit.schema_migrations ORDER BY migration_id");
      const plano = planMigrations(APP_DB_MIGRATIONS, aplicadas);
      // Só as migrations da emissão; a 0013 já está no piloto e a 0014 é a desta fatia.
      const permitidas = ["0013_emissao_cnpj", "0014_prontidao_emissao"];
      // Qualquer outra pendência indica base inesperada (ex.: outra 0013 criada no saneamento).
      if (plano.pendentes.some((m) => !permitidas.includes(m.id))) throw new Error(`EMISSAO_BASE_DE_MIGRACOES_INESPERADA: ${plano.pendentes.map((m) => m.id).join(",")}`);
      console.log(JSON.stringify(await runAppDbMigrations(p, APP_DB_MIGRATIONS.filter((m) => permitidas.includes(m.id)), { expectedDatabase: BANCO, expectedInstance: "MVPCERTIDOES" })));
      return;
    }

    if (flag("carregar-fonte")) {
      if (arg("confirmo") !== BANCO) throw new Error("Carga exige --confirmo com o banco exato.");
      const { validarFonteEmissao } = await import("../../src/server/domain/emissao/fonteEtcm");
      const arquivo = path.resolve(arg("carregar-fonte") ?? "");
      const raiz = path.resolve("../piloto-real/evidencias");
      const rel = path.relative(raiz, arquivo);
      if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("EMISSAO_FONTE_FORA_DAS_EVIDENCIAS");
      const bruto = fs.readFileSync(arquivo);
      const sha = createHash("sha256").update(bruto).digest("hex");
      const manifesto = JSON.parse(fs.readFileSync(`${arquivo}.manifesto.json`, "utf8")) as { arquivoSha256: string };
      if (manifesto.arquivoSha256 !== sha) throw new Error("EMISSAO_FONTE_SHA_DIVERGENTE");
      const fonte = JSON.parse(bruto.toString("utf8"));
      validarFonteEmissao(fonte);
      const ja = await p.get<{ estado: string }>("SELECT estado FROM emissao.fonte_etcm WHERE id = ?", [fonte.id]);
      if (ja?.estado === "PRONTA") {
        console.log(JSON.stringify({ id: fonte.id, acao: "JA_CARREGADA" }));
        return;
      }
      const t0 = Date.now();
      if (ja) {
        // Carga anterior interrompida: refaz do zero.
        for (const t of ["fonte_vinculo", "fonte_pessoa", "fonte_grupo_etcm"]) await p.run(`DELETE FROM emissao.${t} WHERE fonte_id = ?`, [fonte.id]);
      } else {
        await p.run(
          "INSERT INTO emissao.fonte_etcm (id, coletado_em, data_corte, arquivo_sha256, consulta_sha256, manifesto_json, estado, ativa) VALUES (?,?,?,?,?,?, 'CARREGANDO', 0)",
          [fonte.id, fonte.fimColeta, fonte.dataCorte, sha, fonte.fonte.consultasSha256, JSON.stringify({ ...manifesto, contagens: fonte.contagens, evidenciaCorte: fonte.evidenciaCorte })]
        );
      }
      const lote = 4000;
      for (let i = 0; i < fonte.pessoas.length; i += lote) {
        await p.run(
          `INSERT INTO emissao.fonte_pessoa (fonte_id, cod_pessoa, tipo, cnpj, raiz, cnpj_valido, razao_social, nome)
           SELECT ?, c, t, j, r, v, rs, n FROM OPENJSON(?) WITH (c int '$[0]', t nvarchar(12) '$[1]', j nvarchar(20) '$[2]', r nvarchar(8) '$[3]', v bit '$[4]', rs nvarchar(255) '$[5]', n nvarchar(255) '$[6]')`,
          [fonte.id, JSON.stringify(fonte.pessoas.slice(i, i + lote))]
        );
      }
      for (let i = 0; i < fonte.vinculos.length; i += lote) {
        await p.run(
          `INSERT INTO emissao.fonte_vinculo (fonte_id, cod_pessoa, cod_processo, incluido, motivo_exclusao, sigiloso, anterior_1986)
           SELECT ?, c, pr, i, m, s, a FROM OPENJSON(?) WITH (c int '$[0]', pr nvarchar(40) '$[1]', i bit '$[2]', m nvarchar(30) '$[3]', s bit '$[4]', a bit '$[5]')`,
          [fonte.id, JSON.stringify(fonte.vinculos.slice(i, i + lote))]
        );
      }
      if (fonte.grupos.length) {
        await p.run(
          `INSERT INTO emissao.fonte_grupo_etcm (fonte_id, grupo, cod_pessoa, papel, processado)
           SELECT ?, g, c, pa, pr FROM OPENJSON(?) WITH (g int '$[0]', c int '$[1]', pa nvarchar(12) '$[2]', pr bit '$[3]')`,
          [fonte.id, JSON.stringify(fonte.grupos)]
        );
      }
      const conta = async (t: string) => Number((await p.get<{ n: number }>(`SELECT COUNT_BIG(*) AS n FROM emissao.${t} WHERE fonte_id = ?`, [fonte.id]))?.n ?? -1);
      const contagens = { pessoas: await conta("fonte_pessoa"), vinculos: await conta("fonte_vinculo"), grupos: await conta("fonte_grupo_etcm") };
      if (contagens.pessoas !== fonte.pessoas.length || contagens.vinculos !== fonte.vinculos.length || contagens.grupos !== fonte.grupos.length) {
        throw new Error(`EMISSAO_CARGA_RECONCILIACAO_FALHOU ${JSON.stringify(contagens)}`);
      }
      const anteriores = await p.all<{ id: string }>("SELECT id FROM emissao.fonte_etcm WHERE ativa = 1");
      await p.transaction(async (tx) => {
        await tx.run("UPDATE emissao.fonte_etcm SET ativa = 0, estado = 'SUBSTITUIDA' WHERE ativa = 1");
        await tx.run("UPDATE emissao.fonte_etcm SET ativa = 1, estado = 'PRONTA' WHERE id = ?", [fonte.id]);
      });
      // Recortes substituídos não precisam das linhas (o pedido guarda a avaliação completa).
      if (!flag("manter-anteriores")) {
        for (const a of anteriores) for (const t of ["fonte_vinculo", "fonte_pessoa", "fonte_grupo_etcm"]) await p.run(`DELETE FROM emissao.${t} WHERE fonte_id = ?`, [a.id]);
      }
      console.log(JSON.stringify({ id: fonte.id, acao: "CARREGADA_E_ATIVA", dataCorte: fonte.dataCorte, contagens, substituidas: anteriores.length, segundos: Math.round((Date.now() - t0) / 1000) }));
      return;
    }

    if (flag("status")) {
      const fonte = await p.get<Record<string, unknown>>("SELECT TOP (1) id, CONVERT(char(10), data_corte, 23) AS data_corte, coletado_em, estado FROM emissao.fonte_etcm WHERE ativa = 1");
      const contar = async (t: string, onde = "") => Number((await p.get<{ n: number }>(`SELECT COUNT_BIG(*) AS n FROM emissao.${t} ${onde}`))?.n ?? 0);
      const porDesfecho = await p.all<{ desfecho: string; n: number }>("SELECT desfecho, COUNT(*) AS n FROM emissao.pedido GROUP BY desfecho");
      console.log(JSON.stringify({
        fonteAtiva: fonte ?? null,
        linhasFonteAtiva: fonte ? { pessoas: await contar("fonte_pessoa", `WHERE fonte_id = '${String(fonte.id).replace(/'/g, "")}'`) } : null,
        pedidos: await contar("pedido"), porDesfecho: Object.fromEntries(porDesfecho.map((r) => [r.desfecho, Number(r.n)])),
        minutas: await contar("minuta"), conferencias: await contar("conferencia"), casos: await contar("caso_saneamento"), lotes: await contar("lote")
      }));
      return;
    }

    if (flag("ensaio")) {
      const { ensaiarEmissao } = await import("./ensaio-emissao");
      console.log(JSON.stringify(await ensaiarEmissao(p, Desfazer)));
    }
  } finally {
    await p.close();
  }
}

main().catch((e) => {
  console.error(String(e?.message ?? e).slice(0, 300));
  process.exitCode = 1;
});
