/**
 * IMPORTA a base pública do CNPJ (RFB) de um mês para o banco próprio
 * `rfb_cnpj_AAAAMM`, na instância local MVPCERTIDOES.
 *
 *   npx tsx scripts/receita/importar-dados-abertos-cnpj.ts --mes AAAA-MM --pasta C:\Users\20386\certidao\rfb-dados-abertos\AAAA-MM --confirmo rfb_cnpj_AAAAMM
 *
 * Opções:
 *   --baixar                        baixa da RFB arquivo a arquivo (em vez de usar os ZIPs da pasta);
 *   --descartar-zip-apos-importar   apaga cada ZIP depois de importado E reconciliado; o
 *                                   manifesto guarda URL, tamanho e SHA-256 para auditoria e
 *                                   novo download. Com --baixar, o pico de disco é o maior ZIP
 *                                   mais o banco (e não todos os ZIPs mais o banco);
 *   --so-preflight                  só calcula o espaço e o limite do Express e sai (nada é criado);
 *   --apenas Empresas1.zip          ensaio com um arquivo (não publica);
 *   --lote 5000                     linhas por INSERT (OPENJSON);
 *   --sem-finalizar                 carrega e para antes da troca atômica;
 *   --login-leitura DOM\usr         login do processo REBAIXADO do piloto (padrão: PILOTO_LOGIN_RUNTIME ou TCM\20386);
 *   --evidencias <dir>              padrão ../piloto-real/evidencias/rfb (fora do Git);
 *   --base <url> --token <t>        fonte alternativa (se a RFB mudar de endereço).
 *
 * PREFLIGHT (antes de criar o banco): recusa se o disco não comportar dados +
 * log + ZIPs que ficarão no disco + 20%, ou se o banco estimado passar de 95%
 * dos 10 GB do SQL Server Express; a mensagem diz quanto falta e o que pode ser
 * liberado. Depois de publicar, reduz o log (recuperação SIMPLE).
 *
 * IDENTIDADE: terminal ELEVADO (cria banco e concede leitura). Idempotente e
 * retomável por arquivo (ver lib/importadorRfb.ts). Saída: só contagens,
 * tempos, tamanhos e hashes — nenhum CNPJ ou nome.
 */
import fs from "node:fs";
import path from "node:path";
import { argumento, conectar, exigirMigrador, temFlag } from "../piloto-real/lib/sqlLocal";
import { BancoRfbSqlServer, LIMITE_EXPRESS_MB, nomeBancoDoMes, prepararBanco, prepararEsquemas, reduzirLog, tamanhosDoBanco } from "./lib/bancoRfbSqlServer";
import { avaliarPreflight, mensagemRecusa, ordemDeCarga, type ModoCarga } from "./lib/capacidade";
import { baixarArquivo, compartilhamento, FONTE_PADRAO, listarMes, livreBytes, mesmoVolume, sha256Arquivo, urlDoArquivo, type FonteRfb, type ItemRemoto } from "./lib/downloadRfb";
import { importarArquivo, importarEDescartar, ordenarPlano, primeiraChaveDoTexto, prontoParaFinalizar, type ArquivoPlano } from "./lib/importadorRfb";
import { VERSAO_LAYOUT_RFB, motivoIgnorado, tipoDoArquivo } from "./lib/layoutRfb";
import { bancosRfbLiberaveis, hibernacaoLiberavel, releasesLiberaveis, zipsLiberaveis } from "./lib/liberaveis";
import { abrirEntradaZip, listarEntradasZip } from "./lib/zipLeitura";

const log = (o: Record<string, unknown>) => console.log(JSON.stringify(o));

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

/** Ordem de carga observada na importação mais recente (evidência fora do Git). */
function ordemAnterior(dirEvid: string): string[] {
  try {
    const ultimas = fs.readdirSync(dirEvid).filter((n) => /^importacao-rfb_cnpj_\d{6}-\d{8}T\d{6}\.json$/.test(n)).sort();
    const ev = JSON.parse(fs.readFileSync(path.join(dirEvid, ultimas[ultimas.length - 1]), "utf8")) as { arquivos: Array<{ nome: string }> };
    return ev.arquivos.map((a) => a.nome);
  } catch {
    return [];
  }
}

type EntradaManifesto = { nome: string; tipo: string | null; bytes: number; modificadoNaFonte: string | null; sha256: string; url?: string; descartadoEm?: string | null };

async function main() {
  const mes = argumento("mes") ?? "";
  const banco = nomeBancoDoMes(mes);
  const pasta = path.resolve(argumento("pasta") ?? "");
  if (argumento("confirmo") !== banco) throw new Error(`Confirme o banco de destino: --confirmo ${banco}`);
  const baixar = temFlag("baixar");
  const descartar = temFlag("descartar-zip-apos-importar");
  if (baixar) fs.mkdirSync(pasta, { recursive: true });
  if (!fs.existsSync(pasta)) throw new Error("Pasta dos ZIPs inexistente.");
  const apenas = argumento("apenas");
  const tamanhoLote = Number(argumento("lote") ?? 5000);
  const loginLeitura = argumento("login-leitura") ?? process.env.PILOTO_LOGIN_RUNTIME ?? "TCM\\20386";
  const dirEvid = path.resolve(argumento("evidencias") ?? "../piloto-real/evidencias/rfb");
  const fonte: FonteRfb = { base: argumento("base") ?? FONTE_PADRAO.base, token: argumento("token") ?? FONTE_PADRAO.token };
  fs.mkdirSync(dirEvid, { recursive: true });
  const t0 = Date.now();
  const arqManifesto = path.join(pasta, apenas ? `manifesto-download-${apenas}.json` : "manifesto-download.json");
  const manifestoAnterior = (() => {
    try {
      return JSON.parse(fs.readFileSync(arqManifesto, "utf8")) as { arquivos: EntradaManifesto[] };
    } catch {
      return null;
    }
  })();

  // ---------------------------------------------------------------- plano
  let remotos: ItemRemoto[] = [];
  let ignorados: Array<{ nome: string; motivo: string | null }> = [];
  const planoLocal: ArquivoPlano[] = [];
  if (baixar) {
    const todos = await listarMes(fonte, mes);
    if (!todos.length) throw new Error(`RFB_MES_SEM_ARQUIVOS ${mes}`);
    ignorados = todos.filter((i) => !tipoDoArquivo(i.nome)).map((i) => ({ nome: i.nome, motivo: motivoIgnorado(i.nome) }));
    const usados = todos.filter((i) => tipoDoArquivo(i.nome) && (!apenas || i.nome === apenas));
    const ordem = ordemDeCarga(usados.map((i) => i.nome), ordemAnterior(dirEvid));
    remotos = ordem.map((n) => usados.find((i) => i.nome === n)!);
  } else {
    const zips = fs.readdirSync(pasta).filter((n) => n.toLowerCase().endsWith(".zip")).sort();
    ignorados = zips.filter((n) => !tipoDoArquivo(n)).map((n) => ({ nome: n, motivo: motivoIgnorado(n) }));
    for (const nome of zips.filter((n) => tipoDoArquivo(n) && (!apenas || n === apenas))) {
      const caminho = path.join(pasta, nome);
      planoLocal.push({ nome, caminho, tipo: tipoDoArquivo(nome)!, bytes: fs.statSync(caminho).size, sha256: await sha256Arquivo(caminho) });
    }
    if (planoLocal.length === 0) throw new Error("Nenhum ZIP aplicavel na pasta.");
  }
  const bytesPlano = baixar ? remotos.reduce((s, i) => s + i.bytes, 0) : planoLocal.reduce((s, a) => s + a.bytes, 0);

  // ---------------------------------------------------------------- preflight (antes de criar o banco)
  const master = await conectar("master", "rfb-importador");
  await exigirMigrador(master);
  const prop = (await master.request().query<{ dados: string; edicao: string }>(
    "SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS nvarchar(260)) AS dados, CAST(SERVERPROPERTY('Edition') AS nvarchar(128)) AS edicao"
  )).recordset[0];
  const atuais = await tamanhosDoBanco(master, banco);
  const jaConcluidos = new Set<string>();
  if (atuais.dados > 0) {
    // Retomada: arquivos já concluídos neste banco não serão baixados de novo.
    const db0 = await conectar(banco, "rfb-importador");
    try {
      const ctl = await db0.request().query<{ nome: string }>("IF OBJECT_ID(N'ctl.arquivo', N'U') IS NOT NULL SELECT nome FROM ctl.arquivo WHERE estado = 'CONCLUIDO'");
      for (const x of ctl.recordset ?? []) jaConcluidos.add(x.nome);
    } finally {
      await db0.close();
    }
  }
  const presentes = (i: ItemRemoto) => fs.existsSync(path.join(pasta, i.nome)) && fs.statSync(path.join(pasta, i.nome)).size === i.bytes;
  const aBaixar = baixar ? remotos.filter((i) => !jaConcluidos.has(i.nome) && !presentes(i)) : [];
  const modo: ModoCarga = baixar ? (descartar ? "BAIXA_IMPORTA_DESCARTA" : "BAIXA_E_IMPORTA") : "PASTA_LOCAL";
  const pf = avaliarPreflight({
    modo,
    bytesZips: bytesPlano,
    bytesZipsAusentes: aBaixar.reduce((s, i) => s + i.bytes, 0),
    bytesMaiorZip: Math.max(0, ...(baixar ? aBaixar.map((i) => i.bytes) : planoLocal.map((a) => a.bytes))),
    bytesDadosBancoDestino: atuais.dados,
    bytesLogBancoDestino: atuais.log,
    livreDiscoDados: livreBytes(prop.dados),
    livreDiscoPasta: livreBytes(pasta),
    mesmoDisco: mesmoVolume(prop.dados, pasta),
    express: /express/i.test(prop.edicao)
  });
  log({ etapa: "plano", banco, mes, modo, arquivos: baixar ? remotos.length : planoLocal.length, gbZips: +(bytesPlano / 1e9).toFixed(2),
    gbLivreDados: +(livreBytes(prop.dados) / 1e9).toFixed(2), gbNecessario: +(pf.necessarioDiscoDados / 1e9).toFixed(2), gbBancoEstimado: +(pf.bancoEstimadoBytes / 1e9).toFixed(2),
    preflightOk: pf.ok, ignorados: ignorados.length });
  if (temFlag("so-preflight")) {
    const liberaveis = [...zipsLiberaveis().filter((l) => !l.descricao.includes(mes)), ...(await bancosRfbLiberaveis(master, banco)), ...releasesLiberaveis(), ...hibernacaoLiberavel()];
    await master.close();
    log({ etapa: "so-preflight", ok: pf.ok, motivos: pf.motivos, liberaveis: liberaveis.map((l) => ({ descricao: l.descricao, gb: +(l.bytes / 1024 ** 3).toFixed(2), comando: l.comando })) });
    return;
  }
  if (!pf.ok) {
    const liberaveis = [...zipsLiberaveis().filter((l) => !l.descricao.includes(mes)), ...(await bancosRfbLiberaveis(master, banco)), ...releasesLiberaveis(), ...hibernacaoLiberavel()];
    await master.close();
    throw new Error(mensagemRecusa(pf, liberaveis));
  }
  const livreAntes = livreBytes(prop.dados) / 1e9;

  // ---------------------------------------------------------------- banco
  const { criado, edicao } = await prepararBanco(master, banco);
  await master.close();
  const db = await conectar(banco, "rfb-importador", { timeoutMs: 6 * 3600_000 });
  const express = /express/i.test(edicao);
  const manifesto: EntradaManifesto[] = [...(manifestoAnterior?.arquivos ?? [])];
  const gravarManifesto = () =>
    fs.writeFileSync(arqManifesto, JSON.stringify({
      formato: "rfb-cnpj-download/1",
      mesReferencia: mes,
      fonte: { compartilhamento: compartilhamento(fonte), webdav: `${fonte.base}/Dados/Cadastros/CNPJ/${mes}/`, verificadaEm: new Date().toISOString() },
      arquivos: manifesto,
      totalBytes: manifesto.reduce((s, a) => s + a.bytes, 0),
      modo
    }, null, 2));
  const registrar = (e: EntradaManifesto) => {
    const i = manifesto.findIndex((x) => x.nome === e.nome);
    if (i >= 0) manifesto[i] = { ...manifesto[i], ...e };
    else manifesto.push(e);
    gravarManifesto();
  };
  try {
    await prepararEsquemas(db);
    const adaptador = new BancoRfbSqlServer(db);
    log({ etapa: "banco", banco, criado, edicao, recuperacao: "SIMPLE" });

    const ultimaPorTipo = new Map<string, string>();
    let arquivosForaDeOrdemGlobal = 0;
    const resultados: Array<Record<string, unknown>> = [];
    const planoFinal: ArquivoPlano[] = [];

    const processar = async (a: ArquivoPlano, origem: { url?: string; modificado?: string | null }) => {
      const [entrada, ...outras] = listarEntradasZip(a.caminho);
      if (!entrada || outras.length) throw new Error(`ZIP com ${outras.length + (entrada ? 1 : 0)} entradas: ${a.nome}`);
      let ultimo = 0;
      // ZIP só sai do disco depois de importado E reconciliado (importarArquivo lança se não reconciliar).
      const { resultado: r, descartado } = await importarEDescartar(() => importarArquivo(adaptador, a, (p) => abrirEntradaZip(p.caminho, entrada), {
        tamanhoLote,
        aoProgredir: (lidas) => {
          if (lidas - ultimo >= 2_000_000) {
            ultimo = lidas;
            log({ etapa: "progresso", arquivo: a.nome, lidas, segundos: Math.round((Date.now() - t0) / 1000) });
          }
        }
      }), () => fs.rmSync(a.caminho, { force: true }), descartar && !apenas);
      const descartadoEm = descartado ? new Date().toISOString() : null;
      const faixa = r.contagens?.faixa ?? null;
      const anterior = ultimaPorTipo.get(a.tipo);
      // Faixa que começa antes do fim do arquivo anterior: insere no meio do índice (correto, porém mais lento e maior).
      const ordemGlobal = faixa === null || anterior === undefined || faixa.primeira > anterior;
      if (!ordemGlobal) arquivosForaDeOrdemGlobal++;
      if (faixa) ultimaPorTipo.set(a.tipo, faixa.ultima);
      const usadoMb = await adaptador.espacoUsadoMb();
      // A faixa de chaves fica fora da evidência: são CNPJs reais.
      const { faixa: _faixa, ...contagensSemFaixa } = r.contagens ?? ({} as NonNullable<typeof r.contagens>);
      registrar({ nome: a.nome, tipo: a.tipo, bytes: a.bytes, modificadoNaFonte: origem.modificado ?? null, sha256: a.sha256, url: origem.url, descartadoEm });
      resultados.push({ nome: r.nome, acao: r.acao, contagens: r.contagens ? contagensSemFaixa : undefined, ordemGlobal, sha256: a.sha256, bytes: a.bytes, bytesDescompactados: entrada.tamanhoOriginal,
        usadoMbAposArquivo: usadoMb, zipDescartado: Boolean(descartadoEm) });
      log({ etapa: "arquivo", arquivo: a.nome, acao: r.acao, ordemGlobal, ...(r.contagens ? { lidas: r.contagens.lidas, inseridas: r.contagens.inseridas, rejeitadas: r.contagens.rejeitadasCsv + r.contagens.rejeitadasMapeamento, cpfRemovidos: r.contagens.cpfRemovidos, segundos: r.contagens.segundos } : {}), usadoMb, zipDescartado: Boolean(descartadoEm) });
      if (express && usadoMb > LIMITE_EXPRESS_MB * 0.92) throw new Error(`Banco perto do limite do Express (${usadoMb} MB de ${LIMITE_EXPRESS_MB}).`);
    };

    if (baixar) {
      for (const item of remotos) {
        const estados = await adaptador.estadoArquivos();
        const feito = estados.find((e) => e.nome === item.nome && e.estado === "CONCLUIDO");
        const doManifesto = manifesto.find((m) => m.nome === item.nome);
        if (feito && (!doManifesto || doManifesto.sha256 === feito.sha256)) {
          // Concluído em execução anterior: não baixa de novo.
          planoFinal.push({ nome: item.nome, caminho: path.join(pasta, item.nome), tipo: tipoDoArquivo(item.nome)!, bytes: item.bytes, sha256: feito.sha256 });
          resultados.push({ nome: item.nome, acao: "IGNORADO_JA_CONCLUIDO", sha256: feito.sha256, bytes: item.bytes });
          continue;
        }
        const tb = Date.now();
        const caminho = await baixarArquivo(fonte, mes, pasta, item);
        const a: ArquivoPlano = { nome: item.nome, caminho, tipo: tipoDoArquivo(item.nome)!, bytes: item.bytes, sha256: await sha256Arquivo(caminho) };
        log({ etapa: "baixado", arquivo: item.nome, mb: +(item.bytes / 1e6).toFixed(1), segundos: Math.round((Date.now() - tb) / 1000) });
        planoFinal.push(a);
        await processar(a, { url: urlDoArquivo(fonte, mes, item.nome), modificado: item.modificado });
      }
    } else {
      const chaves = new Map<string, string>();
      for (const a of planoLocal) {
        const k = await primeiraChave(a);
        if (k !== null) chaves.set(a.nome, k);
      }
      for (const a of ordenarPlano(planoLocal, chaves)) {
        planoFinal.push(a);
        await processar(a, { modificado: manifesto.find((m) => m.nome === a.nome)?.modificadoNaFonte ?? null });
      }
    }

    const estados = await adaptador.estadoArquivos();
    const pronto = prontoParaFinalizar(planoFinal, estados);
    let publicacao: unknown = null;
    let log_: unknown = null;
    if (!apenas && !temFlag("sem-finalizar") && pronto.pronto) {
      const tf = Date.now();
      publicacao = await adaptador.finalizar(mes, loginLeitura, { layout: VERSAO_LAYOUT_RFB, arquivos: planoFinal.map((a) => ({ nome: a.nome, sha256: a.sha256 })) });
      log({ etapa: "publicado", banco, segundos: Math.round((Date.now() - tf) / 1000), ...(publicacao as object) });
      log_ = await reduzirLog(db);
      log({ etapa: "log-reduzido", banco, ...(log_ as object) });
    } else {
      log({ etapa: "nao-publicado", motivo: apenas ? "ensaio com --apenas" : temFlag("sem-finalizar") ? "--sem-finalizar" : "plano incompleto", faltando: pronto.faltando.slice(0, 10) });
    }

    const evidencia = {
      formato: "rfb-cnpj-importacao/1",
      banco,
      mesReferencia: mes,
      layout: VERSAO_LAYOUT_RFB,
      edicao,
      modo,
      preflight: { necessarioGb: +(pf.necessarioDiscoDados / 1e9).toFixed(2), bancoEstimadoGb: +(pf.bancoEstimadoBytes / 1e9).toFixed(2) },
      iniciadoEm: new Date(t0).toISOString(),
      concluidoEm: new Date().toISOString(),
      duracaoSegundos: Math.round((Date.now() - t0) / 1000),
      espaco: { gbLivreAntes: +livreAntes.toFixed(2), gbLivreDepois: +(livreBytes(prop.dados) / 1e9).toFixed(2), mbDadosBanco: await adaptador.tamanhoDadosMb(), mbUsadoBanco: await adaptador.espacoUsadoMb(), log: log_ },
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
  console.error(String(e?.message ?? e).slice(0, 3000));
  process.exitCode = 1;
});
