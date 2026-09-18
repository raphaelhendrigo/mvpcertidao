/**
 * AGREGADOS DOS INDICADORES, calculados no SERVIDOR.
 *
 * A §11 é explícita: paginação, filtros e agregados no servidor. A tela recebe
 * números prontos e não soma nada — porque somar no cliente exigiria trazer a
 * fila inteira para o navegador, o que é ao mesmo tempo lento e uma exposição
 * desnecessária de casos que aquele usuário talvez não precisasse ver.
 *
 * `GROUP BY` no banco, com o filtro de fila aplicado na consulta. Nenhuma
 * consulta aqui devolve linha de caso: só contagens.
 */

import type { PersistenceProvider } from "../../db/appDb/persistenceProvider";
import type { EstadoCaso } from "./estadosCaso";
import type { FilaCuradoria } from "./politicaDuplaRevisao";
import type { ContagemPorAssunto, ContagemPorEstado, EntradaIndicadores } from "./indicadores";

/**
 * Casos em `DIVERGENTE`, separados por natureza.
 *
 * A distinção vem da TRILHA, não de um campo paralelo: o estado persistido é o
 * mesmo para quem discordou e para quem pediu orientação. Um caso é
 * ESCALONAMENTO quando **todas** as decisões da rodada corrente pedem
 * supervisão; qualquer outra combinação é divergência real.
 *
 * Um campo `natureza` na tabela de casos poderia divergir da trilha — e a
 * trilha é append-only, então ela é a fonte.
 */
const SQL_NATUREZA_DA_PENDENCIA = `
  SELECT
    SUM(CASE WHEN x.encaminhamentos = x.decisoes THEN 1 ELSE 0 END) AS escalonamento,
    SUM(CASE WHEN x.encaminhamentos < x.decisoes THEN 1 ELSE 0 END) AS divergencia
  FROM (
    SELECT c.id,
           COUNT(d.id) AS decisoes,
           SUM(CASE WHEN d.resultado = N'ENCAMINHAR_SUPERVISAO' THEN 1 ELSE 0 END) AS encaminhamentos
    FROM dq.curadoria_casos c
    INNER JOIN dq.curadoria_decisoes d ON d.caso_id = c.id
    WHERE c.fila = ? AND c.estado = N'DIVERGENTE'
    GROUP BY c.id
  ) AS x
`;

export async function coletarIndicadores(
  provider: PersistenceProvider,
  fila: FilaCuradoria,
  principalUserId: number | null
): Promise<EntradaIndicadores> {
  const porEstado = (
    await provider.all<{ estado: string; total: number }>(
      `SELECT estado, COUNT(*) AS total FROM dq.curadoria_casos WHERE fila = ? GROUP BY estado;`,
      [fila]
    )
  ).map((r): ContagemPorEstado => ({ estado: String(r.estado) as EstadoCaso, total: Number(r.total) }));

  const porAssunto = (
    await provider.all<{ assunto: string; total: number }>(
      `SELECT TOP (10) assunto, COUNT(*) AS total FROM dq.curadoria_casos
        WHERE fila = ? GROUP BY assunto ORDER BY COUNT(*) DESC;`,
      [fila]
    )
  ).map((r): ContagemPorAssunto => ({ assunto: String(r.assunto), total: Number(r.total) }));

  /**
   * MINHA FILA usa o PRINCIPAL, e não o id de sessão (ADR-022). Com `null`, o
   * usuário não tem projeção — e um usuário sem principal não reservou nada,
   * então zero é a resposta correta e não um filtro que pega tudo.
   */
  const minha = principalUserId === null
    ? { total: 0 }
    : await provider.get<{ total: number }>(
        `SELECT COUNT(*) AS total FROM dq.curadoria_casos
          WHERE fila = ? AND reservado_por = ? AND reservado_ate > SYSUTCDATETIME();`,
        [fila, principalUserId]
      );

  const disponivel = await provider.get<{ total: number }>(
    `SELECT COUNT(*) AS total FROM dq.curadoria_casos
      WHERE fila = ?
        AND (reservado_por IS NULL OR reservado_ate IS NULL OR reservado_ate <= SYSUTCDATETIME())
        AND estado IN (N'NOVO', N'EM_ANALISE', N'AGUARDANDO_CONFERENCIA', N'DIVERGENTE',
                       N'REABERTO', N'AGUARDANDO_EVIDENCIA');`,
    [fila]
  );

  const natureza = await provider.get<{ escalonamento: number | null; divergencia: number | null }>(
    SQL_NATUREZA_DA_PENDENCIA,
    [fila]
  );

  /**
   * IDADE MAXIMA por estado — em horas, a partir de `atualizado_em`.
   *
   * É idade NA FILA, e não tempo ativo de trabalho: não existe marca de "comecei
   * a trabalhar neste caso" separada da reserva. O rótulo na tela diz isso; um
   * rótulo de "tempo de análise" aqui seria uma medida diferente da que o número
   * representa.
   */
  const idades = (
    await provider.all<{ estado: string; horas: number | null }>(
      `SELECT estado, MAX(DATEDIFF(hour, atualizado_em, SYSUTCDATETIME())) AS horas
         FROM dq.curadoria_casos
        WHERE fila = ? AND estado IN (N'NOVO', N'EM_ANALISE', N'AGUARDANDO_EVIDENCIA',
                                      N'AGUARDANDO_CONFERENCIA', N'DIVERGENTE', N'REABERTO')
        GROUP BY estado;`,
      [fila]
    )
  ).map((r) => ({
    estado: String(r.estado) as EstadoCaso,
    horas: r.horas === null || r.horas === undefined ? null : Number(r.horas)
  }));

  const decisoes7d = await provider.get<{ total: number }>(
    `SELECT COUNT(*) AS total FROM dq.curadoria_decisoes d
       INNER JOIN dq.curadoria_casos c ON c.id = d.caso_id
      WHERE c.fila = ? AND d.registrado_em >= DATEADD(day, -7, SYSUTCDATETIME());`,
    [fila]
  );

  const reaberturas7d = await provider.get<{ total: number }>(
    `SELECT COUNT(*) AS total FROM audit.curadoria_eventos e
       INNER JOIN dq.curadoria_casos c ON c.id = e.caso_id
      WHERE c.fila = ? AND e.acao = N'REABRIR'
        AND e.ocorrido_em >= DATEADD(day, -7, SYSUTCDATETIME());`,
    [fila]
  );

  const publicacoes7d = await provider.get<{ total: number }>(
    `SELECT COUNT(*) AS total FROM audit.curadoria_eventos e
       INNER JOIN dq.curadoria_casos c ON c.id = e.caso_id
      WHERE c.fila = ? AND e.acao = N'PUBLICAR'
        AND e.ocorrido_em >= DATEADD(day, -7, SYSUTCDATETIME());`,
    [fila]
  );

  /**
   * CASOS QUE CHEGARAM A `VALIDADO` — o denominador honesto de "publicados
   * sobre validados".
   *
   * Vem da TRILHA (`estado_posterior = 'VALIDADO'`), e não do estado atual: um
   * caso publicado já saiu de `VALIDADO`, e usar o estado atual daria um
   * denominador que encolhe cada vez que alguém publica — a taxa subiria
   * sozinha.
   */
  const chegaramAValidado = await provider.get<{ total: number }>(
    `SELECT COUNT(DISTINCT e.caso_id) AS total FROM audit.curadoria_eventos e
       INNER JOIN dq.curadoria_casos c ON c.id = e.caso_id
      WHERE c.fila = ? AND e.estado_posterior = N'VALIDADO';`,
    [fila]
  );

  const publicados = await provider.get<{ total: number }>(
    `SELECT COUNT(DISTINCT e.caso_id) AS total FROM audit.curadoria_eventos e
       INNER JOIN dq.curadoria_casos c ON c.id = e.caso_id
      WHERE c.fila = ? AND e.acao = N'PUBLICAR';`,
    [fila]
  );

  return {
    fila,
    porEstado,
    porAssunto,
    minhaFila: Number(minha?.total ?? 0),
    filaDisponivel: Number(disponivel?.total ?? 0),
    divergenciaReal: Number(natureza?.divergencia ?? 0),
    escalonamento: Number(natureza?.escalonamento ?? 0),
    idadeMaximaHorasPorEstado: idades,
    decisoesUltimos7Dias: Number(decisoes7d?.total ?? 0),
    reaberturasUltimos7Dias: Number(reaberturas7d?.total ?? 0),
    publicacoesUltimos7Dias: Number(publicacoes7d?.total ?? 0),
    casosQueChegaramAValidado: Number(chegaramAValidado?.total ?? 0),
    casosPublicados: Number(publicados?.total ?? 0)
  };
}

/** Última execução do detector, para o bloco de procedência do painel. */
export async function ultimaExecucaoDoDetector(
  provider: PersistenceProvider
): Promise<{
  id: string;
  estado: string;
  escopo: string;
  modoFonte: string;
  encerradaEm: string | null;
  lidos: number;
  detectados: number;
  totalDeclarado: number | null;
} | null> {
  const row = await provider.get<Record<string, unknown>>(
    `SELECT TOP (1) id, estado, escopo, modo_fonte, leitura_fim, lidos, detectados, total_declarado
       FROM dq.deteccao_execucoes ORDER BY criado_em DESC;`
  );
  if (!row) return null;
  return {
    id: String(row.id),
    estado: String(row.estado),
    escopo: String(row.escopo),
    modoFonte: String(row.modo_fonte),
    encerradaEm: row.leitura_fim === null || row.leitura_fim === undefined ? null : String(row.leitura_fim),
    lidos: Number(row.lidos ?? 0),
    detectados: Number(row.detectados ?? 0),
    totalDeclarado:
      row.total_declarado === null || row.total_declarado === undefined ? null : Number(row.total_declarado)
  };
}
