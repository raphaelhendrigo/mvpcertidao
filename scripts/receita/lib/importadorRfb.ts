/**
 * NÚCLEO do importador da base pública do CNPJ (RFB), independente do banco.
 *
 * Garantias, todas testadas sem SQL Server (`importadorRfb.test.ts`):
 *   - IDEMPOTENTE por arquivo: arquivo CONCLUIDO com o mesmo SHA-256 não é
 *     relido; com SHA diferente, a importação é recusada (outro mês = outro banco);
 *   - RETOMÁVEL: arquivo que ficou IMPORTANDO (queda no meio) tem as linhas
 *     parciais apagadas da staging e é refeito do início;
 *   - RECONCILIADO: linhas lidas = inseridas + rejeitadas, e inseridas = linhas
 *     na staging para aquele arquivo. Qualquer diferença aborta e deixa o
 *     arquivo IMPORTANDO, para a próxima execução refazer;
 *   - STREAMING: nunca há mais que um lote de linhas em memória.
 *
 * A troca atômica para o esquema publicado só acontece em `finalizar`, quando
 * TODOS os arquivos planejados estão concluídos.
 */
import type { Readable } from "node:stream";
import { ParserCsvRfb, type Rejeicao } from "./csvRfb";
import type { TipoArquivoRfb } from "./layoutRfb";
import { colunasDoTipo, mapearLinha, type Mapeado } from "./registrosRfb";

/** Chave de ordenação da tabela final (a mesma do índice clusterizado). */
function chaveDaLinha(m: Extract<Mapeado, { ok: true }>): string {
  if (m.tipo === "EMPRESAS") return m.linha.b;
  if (m.tipo === "ESTABELECIMENTOS") return m.linha.c;
  return String(m.linha.c).padStart(6, "0");
}

export type ArquivoPlano = { nome: string; caminho: string; tipo: TipoArquivoRfb; bytes: number; sha256: string };
export type EstadoArquivo = {
  id: number;
  nome: string;
  sha256: string;
  estado: "IMPORTANDO" | "CONCLUIDO";
  lidas: number;
  inseridas: number;
  rejeitadas: number;
};
export type Contagens = {
  /** Primeira e última chave inseridas (ordem do arquivo); servem de faixa para contar sem varrer a tabela. */
  faixa: { primeira: string; ultima: string } | null;
  /** Linhas cuja chave veio menor que a anterior (o arquivo deixou de estar ordenado). */
  foraDeOrdem: number;
  lidas: number;
  inseridas: number;
  rejeitadasCsv: number;
  rejeitadasMapeamento: number;
  cpfRemovidos: number;
  amostraRejeicoes: Rejeicao[];
  segundos: number;
};

export interface BancoImportacao {
  estadoArquivos(): Promise<EstadoArquivo[]>;
  /** Marca IMPORTANDO (cria ou reaproveita a linha de controle) e devolve o id do arquivo. */
  iniciarArquivo(a: ArquivoPlano): Promise<number>;
  limparStaging(tipo: TipoArquivoRfb, arquivoId: number): Promise<void>;
  inserir(tipo: TipoArquivoRfb, arquivoId: number, linhas: unknown[]): Promise<void>;
  contarStaging(tipo: TipoArquivoRfb, arquivoId: number, faixa: { primeira: string; ultima: string } | null): Promise<number>;
  concluirArquivo(arquivoId: number, c: Contagens): Promise<void>;
}

export type FonteTexto = (a: ArquivoPlano) => Readable;

export type ResultadoArquivo = { nome: string; acao: "IGNORADO_JA_CONCLUIDO" | "IMPORTADO" | "REFEITO_APOS_QUEDA"; contagens?: Contagens };

export async function importarArquivo(
  banco: BancoImportacao,
  plano: ArquivoPlano,
  abrir: FonteTexto,
  opcoes: { tamanhoLote: number; aoProgredir?: (lidas: number) => void }
): Promise<ResultadoArquivo> {
  const anterior = (await banco.estadoArquivos()).find((e) => e.nome === plano.nome);
  if (anterior?.estado === "CONCLUIDO") {
    if (anterior.sha256 !== plano.sha256) {
      throw new Error(`RFB_ARQUIVO_MUDOU ${plano.nome}: ja importado com outro SHA-256. Use outro banco/mes.`);
    }
    return { nome: plano.nome, acao: "IGNORADO_JA_CONCLUIDO" };
  }
  const t0 = Date.now();
  const id = await banco.iniciarArquivo(plano);
  // Queda anterior no meio do arquivo: as linhas parciais nao valem.
  if (anterior?.estado === "IMPORTANDO") await banco.limparStaging(plano.tipo, id);

  const parser = new ParserCsvRfb(colunasDoTipo(plano.tipo));
  let lote: unknown[] = [];
  let inseridas = 0;
  let rejeitadasMapeamento = 0;
  let cpfRemovidos = 0;
  let primeira: string | null = null;
  let ultima: string | null = null;
  let foraDeOrdem = 0;
  const descarregar = async () => {
    if (lote.length === 0) return;
    await banco.inserir(plano.tipo, id, lote);
    inseridas += lote.length;
    lote = [];
  };
  const consumir = async (linhas: ReturnType<ParserCsvRfb["push"]>) => {
    for (const l of linhas) {
      const m = mapearLinha(plano.tipo, l.campos);
      if (!m.ok) {
        rejeitadasMapeamento++;
        continue;
      }
      if (m.tipo === "EMPRESAS" && m.cpfRemovido) cpfRemovidos++;
      const chave = chaveDaLinha(m);
      if (ultima !== null && chave < ultima) foraDeOrdem++;
      if (primeira === null) primeira = chave;
      ultima = chave;
      lote.push(m.linha);
      if (lote.length >= opcoes.tamanhoLote) await descarregar();
    }
  };

  for await (const bloco of abrir(plano)) {
    await consumir(parser.push((bloco as Buffer).toString("latin1")));
    opcoes.aoProgredir?.(parser.linhasLidas);
  }
  await consumir(parser.fim());
  await descarregar();

  const faixa = primeira !== null && ultima !== null && foraDeOrdem === 0 ? { primeira, ultima } : null;
  const naStaging = await banco.contarStaging(plano.tipo, id, faixa);
  const contagens: Contagens = {
    faixa,
    foraDeOrdem,
    lidas: parser.linhasLidas,
    inseridas,
    rejeitadasCsv: parser.totalRejeitadas,
    rejeitadasMapeamento,
    cpfRemovidos,
    amostraRejeicoes: parser.rejeitadas,
    segundos: Math.round((Date.now() - t0) / 1000)
  };
  if (naStaging !== inseridas || contagens.lidas !== inseridas + contagens.rejeitadasCsv + rejeitadasMapeamento) {
    throw new Error(
      `RFB_RECONCILIACAO_FALHOU ${plano.nome}: lidas=${contagens.lidas} inseridas=${inseridas} staging=${naStaging} ` +
        `rejeitadas=${contagens.rejeitadasCsv + rejeitadasMapeamento}`
    );
  }
  await banco.concluirArquivo(id, contagens);
  return { nome: plano.nome, acao: anterior?.estado === "IMPORTANDO" ? "REFEITO_APOS_QUEDA" : "IMPORTADO", contagens };
}

/**
 * Ordem de importação: domínios primeiro (pequenos), depois empresas e
 * estabelecimentos. Dentro do tipo, pela PRIMEIRA CHAVE de cada arquivo
 * (`primeiraChave`, quando informada): os arquivos da RFB vêm ordenados e com
 * faixas disjuntas, então carregar nessa ordem só acrescenta no fim do índice
 * clusterizado — sem divisão de páginas nem reconstrução posterior.
 */
export function ordenarPlano(arquivos: ArquivoPlano[], primeiraChave: Map<string, string> = new Map()): ArquivoPlano[] {
  const peso: Record<TipoArquivoRfb, number> = { NATUREZAS: 0, MOTIVOS: 1, MUNICIPIOS: 2, EMPRESAS: 3, ESTABELECIMENTOS: 4 };
  return [...arquivos].sort((a, b) => {
    if (peso[a.tipo] !== peso[b.tipo]) return peso[a.tipo] - peso[b.tipo];
    const ka = primeiraChave.get(a.nome);
    const kb = primeiraChave.get(b.nome);
    if (ka !== undefined && kb !== undefined && ka !== kb) return ka < kb ? -1 : 1;
    return a.nome.localeCompare(b.nome, "en", { numeric: true });
  });
}

/** Primeira chave de um texto CSV já decodificado (usa só a primeira linha válida). */
export function primeiraChaveDoTexto(tipo: TipoArquivoRfb, texto: string): string | null {
  const p = new ParserCsvRfb(colunasDoTipo(tipo));
  for (const l of [...p.push(texto), ...p.fim()]) {
    const m = mapearLinha(tipo, l.campos);
    if (m.ok) return chaveDaLinha(m);
  }
  return null;
}

/**
 * Um mês só pode ser publicado quando o plano é COMPLETO (todos os tipos
 * presentes) e todos os arquivos dele estão concluídos com o mesmo SHA.
 */
export function prontoParaFinalizar(plano: ArquivoPlano[], estados: EstadoArquivo[]): { pronto: boolean; faltando: string[] } {
  const tipos = new Set(plano.map((a) => a.tipo));
  const faltando = (["NATUREZAS", "MOTIVOS", "MUNICIPIOS", "EMPRESAS", "ESTABELECIMENTOS"] as TipoArquivoRfb[])
    .filter((t) => !tipos.has(t))
    .map((t) => `tipo ${t} ausente do plano`);
  for (const a of plano) {
    const e = estados.find((x) => x.nome === a.nome);
    if (!e || e.estado !== "CONCLUIDO" || e.sha256 !== a.sha256) faltando.push(a.nome);
  }
  return { pronto: faltando.length === 0, faltando };
}

/**
 * Importa e, SÓ se a importação terminar reconciliada, descarta o ZIP. Qualquer
 * falha (queda, reconciliação, SHA diferente) propaga e o ZIP fica no disco
 * para a próxima execução.
 */
export async function importarEDescartar(
  importar: () => Promise<ResultadoArquivo>,
  descartarZip: () => void,
  ativo: boolean
): Promise<{ resultado: ResultadoArquivo; descartado: boolean }> {
  const resultado = await importar();
  if (!ativo) return { resultado, descartado: false };
  descartarZip();
  return { resultado, descartado: true };
}
