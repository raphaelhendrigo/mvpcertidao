/**
 * SIMULAÇÃO da emissão por CNPJ — SOMENTE LEITURA, sem efeito colateral.
 *
 *   powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/emissao.ts --simular --amostra 2000" -Saida ../piloto-real/evidencias/simulacao-emissao.txt
 *
 * Roda o pipeline completo (Receita pela base RFB LOCAL, busca forte, busca
 * ampliada, decisão) sobre uma amostra reprodutível de CNPJs da própria base
 * RFB, SEM criar pedido, minuta, caso ou evento: só lê. As contagens de todas
 * as tabelas `emissao.*` são conferidas antes e depois (falha se mudarem).
 *
 * Amostra (semente registrada): TABLESAMPLE SYSTEM ... REPEATABLE sobre
 * `rfb.estabelecimento`, um estabelecimento por raiz (evita o agrupamento da
 * amostragem por página), metade no município de São Paulo e metade nos
 * demais (São Paulo SOBRE-REPRESENTADO de propósito: é a jurisdição; a fração
 * do quadro fica registrada para ponderar). Mais uma amostra menor de CNPJs NÃO
 * ativos, separada, para a pendência 13. O espelho de terceiro NÃO é usado.
 *
 * Saída fora do Git: JSON e tabelas LaTeX só com contagens agregadas, tempos e
 * proporções. Nenhum CNPJ, nome ou razão social sai do banco.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { PersistenceProvider } from "../../src/server/db/appDb/persistenceProvider";
import { faixaAbertura, grupoNatureza } from "../../src/server/domain/emissao/estratos";

type Estabelecimento = { cnpj: string; mf: number | null; sit: number | null; mun: number | null; uf: string | null; abertura: string | null };
type Resultado = {
  estrato: { municipio: string; matrizFilial: string; natureza: string; faixaAbertura: string; situacao: string };
  raiz: string;
  desfecho: string;
  cadastrosPorRaiz: number;
  candidatos: number;
  candidatosComFiltroProposto: number | null;
  niveis: number[];
  comProcessoNoForte: boolean;
  etapas: Record<string, number>;
};

const TABELAS = ["fonte_etcm", "pedido", "conferencia", "minuta", "lote", "lote_item", "caso_saneamento", "caso_decisao", "evento", "anexo", "frescor_medicao"];
const SITUACAO: Record<number, string> = { 1: "NULA", 2: "ATIVA", 3: "SUSPENSA", 4: "INAPTA", 8: "BAIXADA" };
const PILOTO_ENV = "C:\\Users\\20386\\certidao\\piloto-real\\runtime\\config\\piloto.env";

/** PRNG determinístico (mulberry32). */
function prng(semente: number) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function embaralhar<T>(xs: T[], r: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function percentil(v: number[], p: number): number | null {
  const s = v.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const pos = (s.length - 1) * p;
  const i = Math.floor(pos);
  return Math.round((s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (pos - i)) * 10) / 10;
}
const media = (v: number[]) => (v.length ? Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 100) / 100 : null);

function resumir(rs: Resultado[]) {
  const desfechos: Record<string, number> = {};
  for (const r of rs) desfechos[r.desfecho] = (desfechos[r.desfecho] ?? 0) + 1;
  const comAmpliada = rs.filter((r) => r.desfecho !== "RFB_NAO_ENCONTRADO" && r.desfecho !== "RFB_INDISPONIVEL" && !r.comProcessoNoForte);
  const c = comAmpliada.map((r) => r.candidatos);
  const filtrados = comAmpliada.filter((r) => r.candidatosComFiltroProposto !== null);
  return {
    n: rs.length,
    desfechos,
    candidatosPorPedido: { pedidosComBuscaAmpliada: c.length, media: media(c), p50: percentil(c, 0.5), p95: percentil(c, 0.95), maximo: c.length ? Math.max(...c) : null,
      comAoMenosUm: c.filter((x) => x > 0).length },
    casosDeSaneamentoQueSeriamAbertos: new Set(rs.filter((r) => r.desfecho === "ABSTER_SANEAMENTO").map((r) => r.raiz)).size,
    comCadastroPelaRaiz: rs.filter((r) => r.cadastrosPorRaiz > 0).length,
    comProcessoAplicavel: rs.filter((r) => r.comProcessoNoForte).length,
    filtroProposto: filtrados.length
      ? {
          pedidosReavaliados: filtrados.length,
          candidatosAntes: { media: media(filtrados.map((r) => r.candidatos)), p50: percentil(filtrados.map((r) => r.candidatos), 0.5) },
          candidatosDepois: { media: media(filtrados.map((r) => r.candidatosComFiltroProposto!)), p50: percentil(filtrados.map((r) => r.candidatosComFiltroProposto!), 0.5) },
          pedidosQueFicariamSemCandidato: filtrados.filter((r) => r.candidatosComFiltroProposto === 0).length
        }
      : null
  };
}

function porDimensao(rs: Resultado[], dim: keyof Resultado["estrato"]) {
  const grupos = new Map<string, Resultado[]>();
  for (const r of rs) grupos.set(r.estrato[dim], [...(grupos.get(r.estrato[dim]) ?? []), r]);
  return Object.fromEntries([...grupos].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, resumir(v)]));
}

const esc = (s: string) => s.replace(/_/g, "\\_");

function tabelasLatex(r: { ativas: ReturnType<typeof resumir>; porEstrato: Record<string, Record<string, ReturnType<typeof resumir>>>; latencias: Record<string, unknown>; semente: string; naoAtivas: ReturnType<typeof resumir> | null }): string {
  const desf = ["NAO_EMITIR", "EMITIR", "ELEGIVEL_COM_CONFERENCIA", "ABSTER_SANEAMENTO", "ABSTER", "RFB_SITUACAO_NAO_ATIVA"];
  const linhas: string[] = [];
  linhas.push(`% Gerado por simulacao-emissao.ts (semente ${r.semente}). So contagens agregadas.`);
  linhas.push("\\begin{table}[htbp]\\centering\\small");
  linhas.push("\\caption{Desfechos simulados da emissão por estrato (CNPJs ativos da base RFB)}\\label{tab:simulacao-desfechos}");
  linhas.push(`\\begin{tabular}{ll r ${desf.map(() => "r").join(" ")}}`);
  linhas.push("\\hline");
  linhas.push(`Dimensão & Estrato & n & ${desf.map((d) => esc(d)).join(" & ")} \\\\`);
  linhas.push("\\hline");
  for (const [dim, grupos] of Object.entries(r.porEstrato)) {
    for (const [k, v] of Object.entries(grupos)) linhas.push(`${esc(dim)} & ${esc(k)} & ${v.n} & ${desf.map((d) => v.desfechos[d] ?? 0).join(" & ")} \\\\`);
  }
  linhas.push(`Total & --- & ${r.ativas.n} & ${desf.map((d) => r.ativas.desfechos[d] ?? 0).join(" & ")} \\\\`);
  linhas.push("\\hline\\end{tabular}\\end{table}");
  linhas.push("");
  linhas.push("\\begin{table}[htbp]\\centering\\small");
  linhas.push("\\caption{Candidatos por nome por pedido na busca ampliada}\\label{tab:simulacao-candidatos}");
  linhas.push("\\begin{tabular}{l r r r r r}\\hline");
  linhas.push("Estrato & pedidos & média & p50 & p95 & máximo \\\\\\hline");
  const cand = (nome: string, v: ReturnType<typeof resumir>) =>
    `${esc(nome)} & ${v.candidatosPorPedido.pedidosComBuscaAmpliada} & ${v.candidatosPorPedido.media ?? "--"} & ${v.candidatosPorPedido.p50 ?? "--"} & ${v.candidatosPorPedido.p95 ?? "--"} & ${v.candidatosPorPedido.maximo ?? "--"} \\\\`;
  for (const [k, v] of Object.entries(r.porEstrato.municipio ?? {})) linhas.push(cand(k, v));
  linhas.push(cand("Total", r.ativas));
  linhas.push("\\hline\\end{tabular}\\end{table}");
  linhas.push("");
  linhas.push("\\begin{table}[htbp]\\centering\\small");
  linhas.push("\\caption{Latência por etapa do pipeline (ms)}\\label{tab:simulacao-latencia}");
  linhas.push("\\begin{tabular}{l r r r}\\hline");
  linhas.push("Etapa & p50 & p95 & p99 \\\\\\hline");
  for (const [k, v] of Object.entries(r.latencias)) {
    const x = v as { p50: number | null; p95: number | null; p99: number | null };
    linhas.push(`${esc(k)} & ${x.p50 ?? "--"} & ${x.p95 ?? "--"} & ${x.p99 ?? "--"} \\\\`);
  }
  linhas.push("\\hline\\end{tabular}\\end{table}");
  if (r.naoAtivas) {
    linhas.push("");
    linhas.push("\\begin{table}[htbp]\\centering\\small");
    linhas.push("\\caption{CNPJs não ativos na Receita: desfechos simulados (pendência 13)}\\label{tab:simulacao-nao-ativas}");
    linhas.push("\\begin{tabular}{l r}\\hline Desfecho & n \\\\\\hline");
    for (const [k, v] of Object.entries(r.naoAtivas.desfechos)) linhas.push(`${esc(k)} & ${v} \\\\`);
    linhas.push(`com cadastro pela raiz & ${r.naoAtivas.comCadastroPelaRaiz} \\\\`);
    linhas.push(`com processo aplicável & ${r.naoAtivas.comProcessoAplicavel} \\\\`);
    linhas.push("\\hline\\end{tabular}\\end{table}");
  }
  return linhas.join("\n") + "\n";
}

function configDoPiloto(): Record<string, string> {
  const r: Record<string, string> = {};
  try {
    for (const l of fs.readFileSync(PILOTO_ENV, "utf8").split(/\r?\n/)) {
      const m = /^(NO_ENTITY_MATCH_POLICY|EMISSAO_[A-Z_]+)=(.*)$/.exec(l.trim());
      if (m) r[m[1]] = m[2];
    }
  } catch {
    /* sem acesso: usa os valores do configurar.mjs */
  }
  return r;
}

export async function simularEmissao(p: PersistenceProvider, opcoes: { amostra: number; semente: string; saida?: string; naoAtivas?: number }) {
  const { consultarRfb, bancoRfbConfigurado } = await import("../../src/server/db/rfbDb");
  const { LeitorEvidenciasSql } = await import("../../src/server/domain/emissao/leitorSql");
  const { DadosAbertosRfbLocal } = await import("../../src/server/domain/emissao/receitaFontes");
  const { avaliarCnpj } = await import("../../src/server/domain/emissao/avaliacao");
  const banco = bancoRfbConfigurado();
  if (!banco) throw new Error("SIMULACAO_SEM_BASE_RFB: informe --rfb-banco rfb_cnpj_AAAAMM.");
  const n = Math.min(Math.max(Math.floor(opcoes.amostra), 10), 10_000);
  const nNaoAtivas = Math.min(Math.max(Math.floor(opcoes.naoAtivas ?? 500), 0), 5000);
  const contar = async () => {
    const c: Record<string, number> = {};
    for (const t of TABELAS) c[t] = Number((await p.get<{ n: number }>(`SELECT COUNT_BIG(*) AS n FROM emissao.${t}`))?.n ?? -1);
    return c;
  };
  const antes = await contar();
  const t0 = Date.now();
  const sementeInt = Number.parseInt(createHash("sha256").update(opcoes.semente).digest("hex").slice(0, 8), 16) & 0x7fffffff;
  const r = prng(sementeInt);

  // ------------------------------------------------------------ amostra (só no banco RFB, como rfb_leitor)
  const mesRef = (await consultarRfb<{ mes: string }>("SELECT TOP (1) mes_referencia AS mes FROM rfb.metadados"))[0]?.mes ?? null;
  const sp = (await consultarRfb<{ codigo: number }>("SELECT codigo FROM rfb.municipio WHERE descricao = @p0", ["SAO PAULO"])).map((x) => Number(x.codigo));
  const percentual = 0.2;
  const quadro = await consultarRfb<Estabelecimento>(
    `SELECT e.cnpj, e.matriz_filial AS mf, e.situacao AS sit, e.municipio AS mun, e.uf, CONVERT(char(10), e.data_inicio_atividade, 23) AS abertura
       FROM rfb.estabelecimento e TABLESAMPLE SYSTEM (${percentual} PERCENT) REPEATABLE (${sementeInt})`
  );
  const ehSp = (e: Estabelecimento) => e.uf === "SP" && e.mun !== null && sp.includes(Number(e.mun));
  const umPorRaiz = (xs: Estabelecimento[]) => {
    const vistos = new Set<string>();
    return embaralhar(xs, r).filter((e) => (vistos.has(e.cnpj.slice(0, 8)) ? false : (vistos.add(e.cnpj.slice(0, 8)), true)));
  };
  const ativas = quadro.filter((e) => Number(e.sit) === 2);
  const spAtivas = umPorRaiz(ativas.filter(ehSp));
  const outrasAtivas = umPorRaiz(ativas.filter((e) => !ehSp(e)));
  const metade = Math.floor(n / 2);
  const amostraAtivas = [...spAtivas.slice(0, metade), ...outrasAtivas.slice(0, n - Math.min(metade, spAtivas.length))].slice(0, n);
  const vistasRaiz = new Set(amostraAtivas.map((e) => e.cnpj.slice(0, 8)));
  const amostraNaoAtivas = umPorRaiz(quadro.filter((e) => Number(e.sit) !== 2 && !vistasRaiz.has(e.cnpj.slice(0, 8)))).slice(0, nNaoAtivas);
  const raizes = [...new Set([...amostraAtivas, ...amostraNaoAtivas].map((e) => e.cnpj.slice(0, 8)))];
  const natureza = new Map<string, number | null>();
  for (let i = 0; i < raizes.length; i += 1000) {
    for (const x of await consultarRfb<{ b: string; nat: number | null }>(
      "SELECT cnpj_basico AS b, natureza_juridica AS nat FROM rfb.empresa WHERE cnpj_basico IN (SELECT CAST([value] AS char(8)) FROM OPENJSON(@p0))",
      [JSON.stringify(raizes.slice(i, i + 1000))]
    )) natureza.set(String(x.b), x.nat === null ? null : Number(x.nat));
  }

  // ------------------------------------------------------------ pipeline (sem gravar)
  const envPiloto = configDoPiloto();
  const config = {
    politica: (envPiloto.NO_ENTITY_MATCH_POLICY ?? "EMITIR_COM_RFB_E_BUSCA_AMPLIADA") as "EMITIR_COM_RFB_E_BUSCA_AMPLIADA",
    conferenciaCadastroEncontrado: (envPiloto.EMISSAO_CONFERENCIA_CADASTRO_ENCONTRADO ?? "true") === "true",
    semCadastroAutomatica: false,
    toleranciaDias: Number(envPiloto.EMISSAO_FONTE_TOLERANCIA_DIAS ?? 1),
    ampliadaTambemComCadastro: (envPiloto.EMISSAO_AMPLIADA_TAMBEM_COM_CADASTRO ?? "true") === "true",
    checagemEspelho: "SO_AUSENTES" as const,
    filtroGenericos: false
  };
  const leitor = new LeitorEvidenciasSql(p);
  const fonte = await leitor.fonteAtiva();
  if (!fonte.disponivel || !fonte.id) throw new Error("SIMULACAO_SEM_RECORTE_DO_ETCM");
  const ti = Date.now();
  await leitor.indiceNomes(fonte.id);
  const msIndice = Date.now() - ti;
  const fontes = { local: new DadosAbertosRfbLocal(consultarRfb, `Base de dados abertos do CNPJ (RFB) em ${banco}`), espelho: null };
  const agora = new Date();
  const latencias: Record<string, number[]> = { receita: [], forte: [], ampliada: [], decisao: [], total: [] };

  async function avaliar(e: Estabelecimento): Promise<Resultado> {
    const etapas: Record<string, number> = {};
    const a = await avaliarCnpj(e.cnpj, leitor, fontes, config, agora, (k, ms) => (etapas[k] = Math.round(ms * 10) / 10));
    for (const [k, v] of Object.entries(etapas)) latencias[k]?.push(v);
    let comFiltro: number | null = null;
    if (a.ampliada.candidatos.length > 0) {
      const b = await avaliarCnpj(e.cnpj, leitor, fontes, { ...config, filtroGenericos: true }, agora);
      comFiltro = b.ampliada.candidatos.length;
    }
    return {
      estrato: {
        municipio: ehSp(e) ? "SAO_PAULO_CAPITAL" : "DEMAIS_MUNICIPIOS",
        matrizFilial: Number(e.mf) === 1 ? "MATRIZ" : Number(e.mf) === 2 ? "FILIAL" : "SEM_INFO",
        natureza: grupoNatureza(natureza.get(e.cnpj.slice(0, 8)) ?? null),
        faixaAbertura: faixaAbertura(e.abertura),
        situacao: SITUACAO[Number(e.sit)] ?? "OUTRA"
      },
      raiz: e.cnpj.slice(0, 8),
      desfecho: a.decisao.desfecho,
      cadastrosPorRaiz: a.cobertura.cadastrosPorRaiz,
      candidatos: a.ampliada.candidatos.length,
      candidatosComFiltroProposto: comFiltro,
      niveis: a.ampliada.candidatos.map((c) => c.evidencia?.nivel ?? 5),
      comProcessoNoForte: a.forte.processos.incluidos > 0,
      etapas
    };
  }

  const resAtivas: Resultado[] = [];
  for (const e of amostraAtivas) resAtivas.push(await avaliar(e));
  const resNaoAtivas: Resultado[] = [];
  for (const e of amostraNaoAtivas) resNaoAtivas.push(await avaliar(e));

  const depois = await contar();
  const diferencas = TABELAS.filter((t) => antes[t] !== depois[t]);
  if (diferencas.length) throw new Error(`SIMULACAO_TEVE_EFEITO_COLATERAL ${diferencas.join(",")}`);

  const niveis: Record<string, number> = {};
  for (const x of resAtivas.flatMap((r) => r.niveis)) niveis[String(x)] = (niveis[String(x)] ?? 0) + 1;
  const ativasResumo = resumir(resAtivas);
  const porEstrato = {
    municipio: porDimensao(resAtivas, "municipio"),
    matrizFilial: porDimensao(resAtivas, "matrizFilial"),
    natureza: porDimensao(resAtivas, "natureza"),
    faixaAbertura: porDimensao(resAtivas, "faixaAbertura")
  };
  const lat = Object.fromEntries(Object.entries(latencias).map(([k, v]) => [k, { n: v.length, p50: percentil(v, 0.5), p95: percentil(v, 0.95), p99: percentil(v, 0.99) }]));
  const naoAtivasResumo = resNaoAtivas.length ? { ...resumir(resNaoAtivas), porSituacao: porDimensao(resNaoAtivas, "situacao") } : null;
  const resultado = {
    formato: "simulacao-emissao/1",
    geradoEm: new Date().toISOString(),
    semente: opcoes.semente,
    sementeInteira: sementeInt,
    baseRfb: { banco, mesReferencia: mesRef },
    recorteEtcm: { id: fonte.id, dataCorte: fonte.dataCorte },
    config,
    desenho: {
      quadro: `TABLESAMPLE SYSTEM (${percentual} PERCENT) REPEATABLE (${sementeInt}) sobre rfb.estabelecimento; um estabelecimento por raiz`,
      quadroLinhas: quadro.length,
      quadroAtivas: ativas.length,
      fracaoSpNoQuadroAtivo: ativas.length ? Math.round((ativas.filter(ehSp).length / ativas.length) * 10000) / 10000 : null,
      alocacao: { saoPauloCapital: Math.min(metade, spAtivas.length), demais: amostraAtivas.length - Math.min(metade, spAtivas.length) },
      naoAtivas: amostraNaoAtivas.length,
      espelhoUsado: false
    },
    ativas: { ...ativasResumo, niveisDeEvidenciaDosCandidatos: niveis },
    porEstrato,
    naoAtivas: naoAtivasResumo,
    latenciasMs: lat,
    indiceDeNomes: { msConstrucao: msIndice },
    semEfeitoColateral: { antes, depois, diferencas: diferencas.length },
    duracaoSegundos: Math.round((Date.now() - t0) / 1000),
    semDadosCadastrais: true
  };
  const raiz = path.resolve("../piloto-real/evidencias");
  const saida = path.resolve(opcoes.saida ?? path.join(raiz, `simulacao-emissao-${resultado.geradoEm.replace(/[-:]/g, "").replace(/\..*$/, "")}.json`));
  const rel = path.relative(raiz, saida);
  if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("SIMULACAO_SAIDA_FORA_DAS_EVIDENCIAS");
  fs.mkdirSync(path.dirname(saida), { recursive: true });
  fs.writeFileSync(saida, JSON.stringify(resultado, null, 2), { flag: "wx" });
  fs.writeFileSync(saida.replace(/\.json$/, ".tex"), tabelasLatex({ ativas: ativasResumo, porEstrato, latencias: lat, semente: opcoes.semente, naoAtivas: naoAtivasResumo }), { flag: "wx" });
  return {
    arquivo: saida,
    amostra: resAtivas.length,
    naoAtivas: resNaoAtivas.length,
    desfechos: ativasResumo.desfechos,
    candidatos: ativasResumo.candidatosPorPedido,
    casosDeSaneamento: ativasResumo.casosDeSaneamentoQueSeriamAbertos,
    latenciaTotalMs: lat.total,
    semEfeitoColateral: diferencas.length === 0,
    duracaoSegundos: resultado.duracaoSegundos
  };
}
