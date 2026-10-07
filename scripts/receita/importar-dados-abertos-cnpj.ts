/**
 * IMPORTA a base pública do CNPJ (RFB) de um mês para o banco próprio
 * `rfb_cnpj_AAAAMM`, na instância local MVPCERTIDOES.
 *
 *   npx tsx scripts/receita/importar-dados-abertos-cnpj.ts --mes AAAA-MM --pasta C:\Users\20386\certidao\rfb-dados-abertos\AAAA-MM --confirmo rfb_cnpj_AAAAMM
 *
 * Opções:
 *   --apenas Empresas1.zip   ensaio com um arquivo (não publica);
 *   --lote 5000              linhas por INSERT (OPENJSON);
 *   --sem-finalizar          carrega e para antes da troca atômica;
 *   --login-leitura DOM\usr  login do processo REBAIXADO do piloto (padrão: PILOTO_LOGIN_RUNTIME ou TCM\20386);
 *   --evidencias <dir>       padrão ../piloto-real/evidencias/rfb (fora do Git).
 *
 * IDENTIDADE: terminal ELEVADO (cria banco e concede leitura). Idempotente e
 * retomável por arquivo (ver lib/importadorRfb.ts). Saída: só contagens,
 * tempos, tamanhos e hashes — nenhum CNPJ ou nome.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { argumento, conectar, exigirMigrador, temFlag } from "../piloto-real/lib/sqlLocal";
import { BancoRfbSqlServer, LIMITE_EXPRESS_MB, nomeBancoDoMes, prepararBanco, prepararEsquemas } from "./lib/bancoRfbSqlServer";
import { importarArquivo, ordenarPlano, primeiraChaveDoTexto, prontoParaFinalizar, type ArquivoPlano } from "./lib/importadorRfb";
import { VERSAO_LAYOUT_RFB, motivoIgnorado, tipoDoArquivo } from "./lib/layoutRfb";
import { abrirEntradaZip, listarEntradasZip } from "./lib/zipLeitura";

const log = (o: Record<string, unknown>) => console.log(JSON.stringify(o));

async function sha256(arquivo: string): Promise<string> {
  const h = createHash("sha256");
  await pipeline(fs.createReadStream(arquivo), h);
  return h.digest("hex");
}

/** Primeira chave do arquivo, lendo só o primeiro bloco descompactado. */
async function primeiraChave(a: ArquivoPlano): Promise<string | null> {
  const [entrada] = listarEntradasZip(a.caminho);
  if (!entrada) return null;
  const fluxo = abrirEntradaZip(a.caminho, entrada);
  for await (const bloco of fluxo) {
    fluxo.destroy();
    return primeiraChaveDoTexto(a.tipo, (bloco as Buffer).toString("latin1"));
  }
  return null;
}

function espacoLivreGb(caminho: string): number {
  const s = fs.statfsSync(caminho);
  return (s.bavail * s.bsize) / 1e9;
}

async function main() {
  const mes = argumento("mes") ?? "";
  const banco = nomeBancoDoMes(mes);
  const pasta = path.resolve(argumento("pasta") ?? "");
  if (argumento("confirmo") !== banco) throw new Error(`Confirme o banco de destino: --confirmo ${banco}`);
  if (!fs.existsSync(pasta)) throw new Error("Pasta dos ZIPs inexistente.");
  const apenas = argumento("apenas");
  const tamanhoLote = Number(argumento("lote") ?? 5000);
  const loginLeitura = argumento("login-leitura") ?? process.env.PILOTO_LOGIN_RUNTIME ?? "TCM\\20386";
  const dirEvid = path.resolve(argumento("evidencias") ?? "../piloto-real/evidencias/rfb");
  fs.mkdirSync(dirEvid, { recursive: true });
  const t0 = Date.now();

  // ---------------------------------------------------------------- plano
  const zips = fs.readdirSync(pasta).filter((n) => n.toLowerCase().endsWith(".zip")).sort();
  const ignorados = zips.filter((n) => !tipoDoArquivo(n)).map((n) => ({ nome: n, motivo: motivoIgnorado(n) }));
  const plano: ArquivoPlano[] = [];
  for (const nome of zips.filter((n) => tipoDoArquivo(n) && (!apenas || n === apenas))) {
    const caminho = path.join(pasta, nome);
    plano.push({ nome, caminho, tipo: tipoDoArquivo(nome)!, bytes: fs.statSync(caminho).size, sha256: await sha256(caminho) });
  }
  if (plano.length === 0) throw new Error("Nenhum ZIP aplicavel na pasta.");
  const bytesPlano = plano.reduce((s, a) => s + a.bytes, 0);
  const livreAntes = espacoLivreGb(pasta);
  // Estimativa conservadora: banco final ~ 0,8 x ZIPs + ordenação no tempdb ~ 0,5 x ZIPs.
  const necessarioGb = (bytesPlano * 1.3) / 1e9;
  log({ etapa: "plano", banco, mes, arquivos: plano.length, gbZips: +(bytesPlano / 1e9).toFixed(2), gbLivre: +livreAntes.toFixed(1), gbNecessarioEstimado: +necessarioGb.toFixed(1), ignorados: ignorados.length });
  if (livreAntes < necessarioGb && !temFlag("forcar-espaco")) {
    throw new Error(`Espaco em disco insuficiente: livre ${livreAntes.toFixed(1)} GB, estimado ${necessarioGb.toFixed(1)} GB.`);
  }

  // ---------------------------------------------------------------- banco
  const master = await conectar("master", "rfb-importador");
  await exigirMigrador(master);
  const { criado, edicao } = await prepararBanco(master, banco);
  await master.close();
  const db = await conectar(banco, "rfb-importador", { timeoutMs: 6 * 3600_000 });
  const express = /express/i.test(edicao);
  try {
    await prepararEsquemas(db);
    const adaptador = new BancoRfbSqlServer(db);
    log({ etapa: "banco", banco, criado, edicao, recuperacao: "SIMPLE" });

    const chaves = new Map<string, string>();
    for (const a of plano) {
      const k = await primeiraChave(a);
      if (k !== null) chaves.set(a.nome, k);
    }
    const ultimaPorTipo = new Map<string, string>();
    let arquivosForaDeOrdemGlobal = 0;
    const resultados = [];
    for (const a of ordenarPlano(plano, chaves)) {
      const [entrada, ...outras] = listarEntradasZip(a.caminho);
      if (!entrada || outras.length) throw new Error(`ZIP com ${outras.length + (entrada ? 1 : 0)} entradas: ${a.nome}`);
      let ultimo = 0;
      const r = await importarArquivo(adaptador, a, (p) => abrirEntradaZip(p.caminho, entrada), {
        tamanhoLote,
        aoProgredir: (lidas) => {
          if (lidas - ultimo >= 2_000_000) {
            ultimo = lidas;
            log({ etapa: "progresso", arquivo: a.nome, lidas, segundos: Math.round((Date.now() - t0) / 1000) });
          }
        }
      });
      const faixa = r.contagens?.faixa ?? null;
      const anterior = ultimaPorTipo.get(a.tipo);
      // Faixa que começa antes do fim do arquivo anterior: insere no meio do índice (correto, porém mais lento e maior).
      const ordemGlobal = faixa === null || anterior === undefined || faixa.primeira > anterior;
      if (!ordemGlobal) arquivosForaDeOrdemGlobal++;
      if (faixa) ultimaPorTipo.set(a.tipo, faixa.ultima);
      const usadoMb = await adaptador.espacoUsadoMb();
      // A faixa de chaves fica fora da evidência: são CNPJs reais.
      const { faixa: _faixa, ...contagensSemFaixa } = r.contagens ?? ({} as NonNullable<typeof r.contagens>);
      resultados.push({ nome: r.nome, acao: r.acao, contagens: r.contagens ? contagensSemFaixa : undefined, ordemGlobal, sha256: a.sha256, bytes: a.bytes, bytesDescompactados: entrada.tamanhoOriginal, usadoMbAposArquivo: usadoMb });
      log({ etapa: "arquivo", arquivo: a.nome, acao: r.acao, ordemGlobal, ...(r.contagens ? { lidas: r.contagens.lidas, inseridas: r.contagens.inseridas, rejeitadas: r.contagens.rejeitadasCsv + r.contagens.rejeitadasMapeamento, cpfRemovidos: r.contagens.cpfRemovidos, segundos: r.contagens.segundos } : {}), usadoMb });
      if (express && usadoMb > LIMITE_EXPRESS_MB * 0.92) throw new Error(`Banco perto do limite do Express (${usadoMb} MB de ${LIMITE_EXPRESS_MB}).`);
    }

    const estados = await adaptador.estadoArquivos();
    const pronto = prontoParaFinalizar(plano, estados);
    let publicacao: unknown = null;
    if (!apenas && !temFlag("sem-finalizar") && pronto.pronto) {
      const tf = Date.now();
      publicacao = await adaptador.finalizar(mes, loginLeitura, { layout: VERSAO_LAYOUT_RFB, arquivos: plano.map((a) => ({ nome: a.nome, sha256: a.sha256 })) });
      log({ etapa: "publicado", banco, segundos: Math.round((Date.now() - tf) / 1000), ...(publicacao as object) });
    } else {
      log({ etapa: "nao-publicado", motivo: apenas ? "ensaio com --apenas" : temFlag("sem-finalizar") ? "--sem-finalizar" : "plano incompleto", faltando: pronto.faltando.slice(0, 10) });
    }

    const evidencia = {
      formato: "rfb-cnpj-importacao/1",
      banco,
      mesReferencia: mes,
      layout: VERSAO_LAYOUT_RFB,
      edicao,
      iniciadoEm: new Date(t0).toISOString(),
      concluidoEm: new Date().toISOString(),
      duracaoSegundos: Math.round((Date.now() - t0) / 1000),
      espaco: { gbLivreAntes: +livreAntes.toFixed(2), gbLivreDepois: +espacoLivreGb(pasta).toFixed(2), mbDadosBanco: await adaptador.tamanhoDadosMb(), mbUsadoBanco: await adaptador.espacoUsadoMb() },
      arquivos: resultados,
      arquivosForaDeOrdemGlobal,
      ignorados,
      publicacao,
      semDadosCadastrais: true
    };
    const arq = path.join(dirEvid, `importacao-${banco}-${new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "")}${apenas ? "-ensaio" : ""}.json`);
    fs.writeFileSync(arq, JSON.stringify(evidencia, null, 2), { flag: "wx" });
    log({ etapa: "concluido", evidencia: arq, segundos: evidencia.duracaoSegundos });
  } finally {
    await db.close();
  }
}

main().catch((e) => {
  console.error(String(e?.message ?? e).slice(0, 400));
  process.exitCode = 1;
});
