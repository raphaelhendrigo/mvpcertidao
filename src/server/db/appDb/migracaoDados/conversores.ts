/**
 * CONVERSÃO DE VALORES sql.js → SQL Server.
 *
 * Funções PURAS, testadas sem banco. Cada uma falha ALTO em vez de adivinhar:
 * numa migração, o valor "quase certo" é pior que a parada, porque ele entra e
 * ninguém percebe.
 */

import { AppError } from "../../../utils/errors";
import type { ColunaPlano } from "./planoDeMigracao";

/** Valor cru vindo do sql.js. */
export type ValorOrigem = string | number | Uint8Array | null;

/** Valor aceito pelo `PersistenceProvider` como parâmetro. */
export type ValorDestino = string | number | boolean | null;

export class ErroDeConversao extends AppError {
  constructor(
    readonly tabela: string,
    readonly coluna: string,
    readonly detalhe: string
  ) {
    // A MENSAGEM NÃO CARREGA O VALOR. Uma coluna que falha a conversão pode ser
    // `password_hash`, `cnpj_masked` ou `nome_preview`; imprimir "valor
    // inesperado: X" colocaria o dado no log da migração, que é justamente o
    // arquivo que circula em anexo de e-mail para o DBA.
    super(
      `Conversao recusada em ${tabela}.${coluna}: ${detalhe}. ` +
        "O valor NAO e exibido de proposito (pode ser hash de senha ou dado pessoal).",
      500,
      "MIGRACAO_CONVERSAO_INVALIDA"
    );
  }
}

/**
 * `YYYY-MM-DD HH:MM:SS` ou `YYYY-MM-DDTHH:MM:SS`, com fração e `Z` opcionais.
 * O grupo de fração é capturado para não ser perdido silenciosamente.
 */
const PADRAO_DATA =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,7}))?(Z|[+-]\d{2}:?\d{2})?$/;

/**
 * TEXTO UTC DO SQLITE → LITERAL `DATETIME2(3)` DO SQL SERVER.
 *
 * ESTE É O PONTO EM QUE UMA MIGRAÇÃO SILENCIOSAMENTE ERRADA NASCE.
 *
 * O SQLite grava `CURRENT_TIMESTAMP` como `'2026-09-19 12:05:26'` — e esse
 * texto é UTC, sem marcador. O caminho "natural" em JavaScript seria
 * `new Date(texto).toISOString()`. Ele está ERRADO: o formato com espaço não é
 * ISO-8601, então a especificação manda o motor tratá-lo como hora LOCAL.
 * Nesta máquina (UTC−3) cada `occurred_at` da trilha entraria no SQL Server
 * três horas adiantado. Nada falharia. O relatório de contagem bateria.
 *
 * Por isso aqui NÃO se usa `Date` para converter: o texto é decomposto pelo
 * regex e remontado. `Date` entra só como VALIDADOR de calendário, construído
 * explicitamente em UTC (`Date.UTC`), para recusar `2026-02-30`.
 *
 * SAÍDA: `YYYY-MM-DDTHH:mm:ss.SSS`, sem sufixo de fuso. É a forma que o SQL
 * Server interpreta de modo independente de `SET LANGUAGE`/`DATEFORMAT`. Não
 * se emite o `Z`: `DATETIME2` não tem fuso, e o sufixo faz a conversão
 * literal falhar ou deslocar, dependendo do caminho. As duas pontas já são
 * UTC, então o relógio de parede é o próprio valor.
 *
 * FRAÇÃO: `DATETIME2(3)` guarda milissegundos. Uma fração com mais de 3
 * dígitos é ARREDONDADA pelo SQL Server; aqui ela é TRUNCADA de forma
 * explícita e o chamador é avisado, para que a perda seja registrada em vez de
 * descoberta na reconciliação por checksum.
 */
export function paraDataHoraUtc(
  valor: ValorOrigem,
  ctx: { tabela: string; coluna: string; nulo: boolean }
): { valor: string | null; truncouFracao: boolean } {
  if (valor === null || valor === undefined || valor === "") {
    if (!ctx.nulo) {
      throw new ErroDeConversao(ctx.tabela, ctx.coluna, "NULL/vazio numa coluna NOT NULL do destino");
    }
    return { valor: null, truncouFracao: false };
  }
  if (typeof valor !== "string") {
    throw new ErroDeConversao(
      ctx.tabela,
      ctx.coluna,
      `esperado TEXT de data, veio ${typeof valor}`
    );
  }

  const m = PADRAO_DATA.exec(valor.trim());
  if (!m) {
    throw new ErroDeConversao(
      ctx.tabela,
      ctx.coluna,
      `texto nao casa com 'YYYY-MM-DD HH:MM:SS' nem ISO-8601 (comprimento ${valor.length})`
    );
  }

  const [, ano, mes, dia, hora, min, seg, fracao, fuso] = m;

  // FUSO EXPLÍCITO. Só `Z` (ou `+00:00`) é aceito. Um offset diferente
  // significaria que a base guardou hora local em algum momento — e converter
  // isso por conta própria seria adivinhar qual metade da tabela está em qual
  // fuso. Falha alto e o operador decide.
  if (fuso !== undefined && fuso !== "Z" && fuso !== "+00:00" && fuso !== "+0000") {
    throw new ErroDeConversao(
      ctx.tabela,
      ctx.coluna,
      `offset de fuso '${fuso}' diferente de UTC; a base deveria estar toda em UTC`
    );
  }

  const n = {
    ano: Number(ano),
    mes: Number(mes),
    dia: Number(dia),
    hora: Number(hora),
    min: Number(min),
    seg: Number(seg)
  };

  // VALIDAÇÃO DE CALENDÁRIO em UTC. `Date.UTC` normaliza (31/02 vira 03/03),
  // então comparamos de volta: se qualquer campo mudou, a data não existia.
  const d = new Date(Date.UTC(n.ano, n.mes - 1, n.dia, n.hora, n.min, n.seg));
  const valida =
    d.getUTCFullYear() === n.ano &&
    d.getUTCMonth() === n.mes - 1 &&
    d.getUTCDate() === n.dia &&
    d.getUTCHours() === n.hora &&
    d.getUTCMinutes() === n.min &&
    d.getUTCSeconds() === n.seg;
  if (!valida) {
    throw new ErroDeConversao(ctx.tabela, ctx.coluna, "data inexistente no calendario");
  }

  // `DATETIME2` cobre 0001-01-01..9999-12-31; fora disso o INSERT falharia.
  if (n.ano < 1 || n.ano > 9999) {
    throw new ErroDeConversao(ctx.tabela, ctx.coluna, `ano ${n.ano} fora do dominio de DATETIME2`);
  }

  const fracaoBruta = fracao ?? "";
  const ms = (fracaoBruta + "000").slice(0, 3);
  const truncouFracao = fracaoBruta.length > 3 && /[1-9]/.test(fracaoBruta.slice(3));

  return {
    valor: `${ano}-${mes}-${dia}T${hora}:${min}:${seg}.${ms}`,
    truncouFracao
  };
}

/**
 * INTEGER 0/1 → BIT.
 *
 * Não se usa `Boolean(valor)`. No SQLite a coluna é `INTEGER` com CHECK
 * ausente: um `2` cabe. `Boolean(2)` daria `true` e a migração inventaria um
 * significado que a origem não tinha. Aqui `2` é ERRO.
 */
export function paraBit(
  valor: ValorOrigem,
  ctx: { tabela: string; coluna: string; nulo: boolean }
): boolean | null {
  if (valor === null || valor === undefined) {
    if (!ctx.nulo) throw new ErroDeConversao(ctx.tabela, ctx.coluna, "NULL numa coluna BIT NOT NULL");
    return null;
  }
  if (valor === 0 || valor === 1) return valor === 1;
  // O sql.js pode devolver o inteiro como texto dependendo da coluna.
  if (valor === "0" || valor === "1") return valor === "1";
  throw new ErroDeConversao(
    ctx.tabela,
    ctx.coluna,
    `esperado 0 ou 1 para BIT, veio valor fora do dominio (tipo ${typeof valor})`
  );
}

/** INTEGER → INT/BIGINT, recusando fração e valores fora do inteiro seguro. */
export function paraInteiro(
  valor: ValorOrigem,
  ctx: { tabela: string; coluna: string; nulo: boolean; tipoDestino: string }
): number | null {
  if (valor === null || valor === undefined) {
    if (!ctx.nulo) throw new ErroDeConversao(ctx.tabela, ctx.coluna, "NULL numa coluna NOT NULL");
    return null;
  }
  const n = typeof valor === "number" ? valor : Number(valor);
  if (!Number.isFinite(n)) {
    throw new ErroDeConversao(ctx.tabela, ctx.coluna, "valor nao numerico numa coluna inteira");
  }
  if (!Number.isInteger(n)) {
    throw new ErroDeConversao(ctx.tabela, ctx.coluna, "valor com parte fracionaria numa coluna inteira");
  }
  if (!Number.isSafeInteger(n)) {
    // BIGINT do SQL Server vai além do inteiro seguro do JS. Se isso aparecer,
    // o transporte via `number` já perdeu precisão ANTES desta checagem — daí
    // ser erro, e não truncamento.
    throw new ErroDeConversao(ctx.tabela, ctx.coluna, "inteiro fora da faixa segura do JavaScript");
  }
  // INT do SQL Server é 32 bits com sinal. Estourar isso é erro de destino
  // errado (ou de id vindo de outra base), não algo a acomodar.
  if (ctx.tipoDestino.toUpperCase().startsWith("INT") && (n < -2147483648 || n > 2147483647)) {
    throw new ErroDeConversao(ctx.tabela, ctx.coluna, `valor fora da faixa de INT (${ctx.tipoDestino})`);
  }
  return n;
}

/** REAL → FLOAT. */
export function paraReal(
  valor: ValorOrigem,
  ctx: { tabela: string; coluna: string; nulo: boolean }
): number | null {
  if (valor === null || valor === undefined) {
    if (!ctx.nulo) throw new ErroDeConversao(ctx.tabela, ctx.coluna, "NULL numa coluna FLOAT NOT NULL");
    return null;
  }
  const n = typeof valor === "number" ? valor : Number(valor);
  if (!Number.isFinite(n)) {
    throw new ErroDeConversao(ctx.tabela, ctx.coluna, "valor nao finito numa coluna FLOAT");
  }
  return n;
}

/** Comprimento declarado de um `NVARCHAR(n)`; `null` para `NVARCHAR(MAX)`. */
export function limiteNvarchar(tipoDestino: string): number | null {
  const m = /^NVARCHAR\((\d+|MAX)\)$/i.exec(tipoDestino.trim());
  if (!m) return null;
  return m[1].toUpperCase() === "MAX" ? null : Number(m[1]);
}

/**
 * TEXT → NVARCHAR.
 *
 * O TRUNCAMENTO É VERIFICADO AQUI, e não deixado para o servidor. O SQL Server
 * responderia com o erro 8152/2628 ("String or binary data would be
 * truncated") no meio do lote — depois de o lote anterior já ter entrado, e
 * sem dizer QUAL coluna. Medir antes transforma isso num relatório de
 * validação, que é o que o DBA precisa ler antes da janela.
 *
 * O comprimento é medido em UNIDADES UTF-16, que é como `NVARCHAR(n)` conta.
 * `.length` do JavaScript já é isso — logo um emoji (par surrogate) ocupa 2,
 * igual nos dois lados. Caracteres acentuados ocupam 1 em ambos.
 */
export function paraTexto(
  valor: ValorOrigem,
  ctx: { tabela: string; coluna: string; nulo: boolean; tipoDestino: string }
): string | null {
  if (valor === null || valor === undefined) {
    if (!ctx.nulo) throw new ErroDeConversao(ctx.tabela, ctx.coluna, "NULL numa coluna NOT NULL");
    return null;
  }
  if (valor instanceof Uint8Array) {
    throw new ErroDeConversao(
      ctx.tabela,
      ctx.coluna,
      "BLOB numa coluna de texto: o plano nao transporta binario"
    );
  }
  const s = typeof valor === "string" ? valor : String(valor);
  const limite = limiteNvarchar(ctx.tipoDestino);
  if (limite !== null && s.length > limite) {
    throw new ErroDeConversao(
      ctx.tabela,
      ctx.coluna,
      `texto com ${s.length} unidades UTF-16 nao cabe em ${ctx.tipoDestino}`
    );
  }
  return s;
}

export type ResultadoConversaoLinha = {
  valores: ValorDestino[];
  /** Avisos que NÃO impedem a carga, mas entram no relatório. */
  avisos: string[];
};

/** Converte uma linha inteira segundo o plano da tabela. */
export function converterLinha(
  tabela: string,
  colunas: readonly ColunaPlano[],
  linha: Record<string, ValorOrigem>
): ResultadoConversaoLinha {
  const valores: ValorDestino[] = [];
  const avisos: string[] = [];

  for (const c of colunas) {
    const bruto = Object.prototype.hasOwnProperty.call(linha, c.origem) ? linha[c.origem] : undefined;
    if (bruto === undefined) {
      throw new ErroDeConversao(tabela, c.origem, "coluna ausente na linha lida da origem");
    }
    const ctx = { tabela, coluna: c.origem, nulo: c.nulo, tipoDestino: c.tipoDestino };
    switch (c.conversao) {
      case "texto":
        valores.push(paraTexto(bruto, ctx));
        break;
      case "inteiro":
        valores.push(paraInteiro(bruto, ctx));
        break;
      case "real":
        valores.push(paraReal(bruto, ctx));
        break;
      case "bit":
        valores.push(paraBit(bruto, ctx));
        break;
      case "datahora-utc": {
        const r = paraDataHoraUtc(bruto, ctx);
        if (r.truncouFracao) {
          avisos.push(`${tabela}.${c.origem}: fracao de segundo truncada para 3 casas (DATETIME2(3))`);
        }
        valores.push(r.valor);
        break;
      }
      default: {
        // Exaustividade verificada pelo compilador: uma `Conversao` nova sem
        // tratamento aqui quebra o build em vez de cair num `default` mudo.
        const _exaustivo: never = c.conversao;
        throw new ErroDeConversao(tabela, c.origem, `conversao desconhecida ${String(_exaustivo)}`);
      }
    }
  }

  return { valores, avisos };
}
