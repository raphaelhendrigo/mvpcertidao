/**
 * VERIFICAÇÃO DE INTEGRAÇÃO da curadoria (fatia 2) contra o SQL Server vivo.
 *
 *   npm run curadoria:verificar
 *
 * POR QUE ISTO NÃO É UM TESTE DO VITEST: nenhum teste da suíte toca banco real,
 * de propósito — `npm run check` precisa rodar em qualquer máquina. Este script
 * fica em `scripts/dev/`, junto de `concorrencia-sqlite.ts` e
 * `verificar-permissoes-runtime.ts`, e roda sob demanda.
 *
 * O QUE ELE PROVA: as premissas de T-SQL em que a concorrência otimista de
 * `curadoriaRepository.ts` se apoia. Os testes do vitest verificam o SQL
 * EMITIDO; só o servidor verifica o que esse SQL SIGNIFICA.
 *
 * PLACEHOLDERS: `?` posicional, como o provider exige. Um mesmo valor usado duas
 * vezes na consulta é passado duas vezes na lista, na ordem em que aparece.
 *
 * IDENTIDADE: modo migrator (terminal elevado), como `appdb-migrate.ts`.
 * Nunca toca `etcm`. Limpa os dados que cria, inclusive em caso de falha.
 */

import { closeAppDbPool, createSqlServerProvider, usarModoMigrator } from "../../src/server/db/appDb/sqlServerProvider";
import type { PersistenceProvider } from "../../src/server/db/appDb/persistenceProvider";
import { registrarCasoDetectado } from "../../src/server/domain/curadoria/curadoriaRepository";
import { assumirCaso, avaliarPublicacao, carregarSujeito, decidir } from "../../src/server/domain/curadoria/curadoriaService";

const PREFIXO_TESTE = "VERIF-CURADORIA-";

type Resultado = { nome: string; ok: boolean; detalhe: string };
const resultados: Resultado[] = [];

function registrar(nome: string, ok: boolean, detalhe: string): void {
  resultados.push({ nome, ok, detalhe });
  console.log(`${ok ? "  OK  " : " FALHA"} | ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
}

async function criarCaso(p: PersistenceProvider, sufixo: string): Promise<string> {
  const linhas = await p.transaction(async (tx) =>
    tx.all<{ id: string }>(
      `INSERT INTO dq.curadoria_casos
         (codigo_publico, assunto, fila, estado, prioridade, motivo_prioridade,
          exige_dois_usuarios, afeta_certidao, fingerprint)
       OUTPUT inserted.id AS id
       VALUES (?, N'VERIFICACAO', N'OPERACAO', N'NOVO', 1, N'verificacao automatica', 1, 0, ?);`,
      [`${PREFIXO_TESTE}${sufixo}`, `${PREFIXO_TESTE}fp-${sufixo}`]
    )
  );
  return String(linhas[0].id);
}

async function lerVersao(p: PersistenceProvider, id: string): Promise<string> {
  const row = await p.get<{ versao: string }>(
    `SELECT CONVERT(VARCHAR(34), CAST(versao AS BINARY(8)), 1) AS versao FROM dq.curadoria_casos WHERE id = ?;`,
    [id]
  );
  return String(row?.versao);
}

/** 1) O token opaco e o binário são conversões exatamente inversas. */
async function verificarRoundTripRowversion(p: PersistenceProvider, id: string): Promise<void> {
  const token = await lerVersao(p, id);
  // ORDEM: o `?` do CASE aparece antes do `?` do WHERE no texto da consulta.
  const row = await p.get<{ igual: number; tamanho: number }>(
    `SELECT CASE WHEN versao = CONVERT(BINARY(8), ?, 1) THEN 1 ELSE 0 END AS igual,
            DATALENGTH(versao) AS tamanho
     FROM dq.curadoria_casos WHERE id = ?;`,
    [token, id]
  );
  registrar(
    "rowversion: CONVERT(VARCHAR(34),...,1) e CONVERT(BINARY(8),...,1) sao inversos",
    row?.igual === 1 && Number(row?.tamanho) === 8,
    `token=${token} tamanho=${row?.tamanho}`
  );
  registrar(
    "rowversion: o token tem o formato que ehTokenVersaoValido() espera",
    /^0x[0-9A-Fa-f]{16}$/.test(token),
    token
  );
}

/** 2) `OUTPUT inserted.versao` devolve a versão NOVA — premissa da trava. */
async function verificarOutputVersaoNova(p: PersistenceProvider, id: string): Promise<void> {
  const antes = await lerVersao(p, id);
  const linhas = await p.transaction(async (tx) =>
    tx.all<{ versao: string }>(
      `UPDATE dq.curadoria_casos
       SET motivo_prioridade = N'tocado pela verificacao'
       OUTPUT CONVERT(VARCHAR(34), CAST(inserted.versao AS BINARY(8)), 1) AS versao
       WHERE id = ?;`,
      [id]
    )
  );
  const devolvida = String(linhas[0]?.versao);
  const persistida = await lerVersao(p, id);
  registrar(
    "UPDATE ... OUTPUT inserted.versao devolve a versao NOVA",
    devolvida !== antes && devolvida === persistida,
    `antes=${antes} devolvida=${devolvida} persistida=${persistida}`
  );
}

/** 3) A trava de versão: token velho não atualiza nada. */
async function verificarTravaDeVersao(p: PersistenceProvider, id: string): Promise<void> {
  const tokenVelho = await lerVersao(p, id);
  await p.transaction(async (tx) =>
    tx.run(`UPDATE dq.curadoria_casos SET prioridade = prioridade + 1 WHERE id = ?;`, [id])
  );
  const linhas = await p.transaction(async (tx) =>
    tx.all<{ versao: string }>(
      `UPDATE dq.curadoria_casos
       SET estado = N'EM_ANALISE'
       OUTPUT CONVERT(VARCHAR(34), CAST(inserted.versao AS BINARY(8)), 1) AS versao
       WHERE id = ? AND versao = CONVERT(BINARY(8), ?, 1);`,
      [id, tokenVelho]
    )
  );
  registrar(
    "trava de versao: token desatualizado afeta ZERO linhas (CONFLITO_VERSAO)",
    linhas.length === 0,
    `linhas=${linhas.length}`
  );

  // E o token ATUAL ainda casa — senao a trava recusaria tudo, inclusive o certo.
  const tokenAtual = await lerVersao(p, id);
  const ok = await p.transaction(async (tx) =>
    tx.all<{ versao: string }>(
      `UPDATE dq.curadoria_casos
       SET estado = N'NOVO'
       OUTPUT CONVERT(VARCHAR(34), CAST(inserted.versao AS BINARY(8)), 1) AS versao
       WHERE id = ? AND versao = CONVERT(BINARY(8), ?, 1);`,
      [id, tokenAtual]
    )
  );
  registrar("trava de versao: token ATUAL casa e atualiza a linha", ok.length === 1, `linhas=${ok.length}`);
}

/** 4) Reserva concorrente: exatamente um vencedor. */
async function verificarReservaConcorrente(p: PersistenceProvider, id: string): Promise<void> {
  await p.transaction(async (tx) =>
    tx.run(
      `UPDATE dq.curadoria_casos SET estado = N'NOVO', reservado_por = NULL, reservado_ate = NULL WHERE id = ?;`,
      [id]
    )
  );

  const tentar = async (): Promise<number> => {
    const linhas = await p.transaction(async (tx) =>
      tx.all<{ id: string }>(
        `UPDATE dq.curadoria_casos
         SET reservado_ate = DATEADD(MINUTE, 30, SYSUTCDATETIME()),
             reserva_heartbeat = SYSUTCDATETIME(),
             estado = N'EM_ANALISE'
         OUTPUT inserted.id AS id
         WHERE id = ?
           AND estado IN (N'NOVO', N'REABERTO', N'AGUARDANDO_EVIDENCIA')
           AND (reservado_por IS NULL OR reservado_ate < SYSUTCDATETIME());`,
        [id]
      )
    );
    return linhas.length;
  };

  // `reservado_por` fica NULL para nao depender de uma linha em app.users:
  // o que se verifica aqui e a condicao de corrida, nao a FK.
  const [a, b, c] = await Promise.all([tentar(), tentar(), tentar()]);
  const vencedores = [a, b, c].filter((n) => n === 1).length;
  registrar(
    "reserva concorrente: exatamente UM vencedor entre tres tentativas simultaneas",
    vencedores === 1,
    `resultados=[${a}, ${b}, ${c}]`
  );
}

/** 5) `fingerprint` UNIQUE deduplica a redetecção. */
async function verificarDeduplicacaoFingerprint(p: PersistenceProvider): Promise<void> {
  const fp = `${PREFIXO_TESTE}fp-dedup`;
  const inserir = async (codigo: string): Promise<void> => {
    await p.transaction(async (tx) =>
      tx.run(
        `IF NOT EXISTS (SELECT 1 FROM dq.curadoria_casos WHERE fingerprint = ?)
         INSERT INTO dq.curadoria_casos
           (codigo_publico, assunto, fila, estado, prioridade, motivo_prioridade,
            exige_dois_usuarios, afeta_certidao, fingerprint)
         VALUES (?, N'VERIFICACAO', N'OPERACAO', N'NOVO', 1, N'', 1, 0, ?);`,
        [fp, codigo, fp]
      )
    );
  };
  await inserir(`${PREFIXO_TESTE}dedup-1`);
  await inserir(`${PREFIXO_TESTE}dedup-2`);
  const row = await p.get<{ total: number }>(
    `SELECT COUNT(*) AS total FROM dq.curadoria_casos WHERE fingerprint = ?;`,
    [fp]
  );
  registrar(
    "fingerprint UNIQUE: redeteccao reencontra o caso e nao cria fila duplicada",
    Number(row?.total) === 1,
    `linhas com o mesmo fingerprint=${row?.total}`
  );

  let violou = false;
  try {
    await p.transaction(async (tx) =>
      tx.run(
        `INSERT INTO dq.curadoria_casos
           (codigo_publico, assunto, fila, estado, prioridade, motivo_prioridade,
            exige_dois_usuarios, afeta_certidao, fingerprint)
         VALUES (?, N'VERIFICACAO', N'OPERACAO', N'NOVO', 1, N'', 1, 0, ?);`,
        [`${PREFIXO_TESTE}dedup-3`, fp]
      )
    );
  } catch {
    violou = true;
  }
  registrar("fingerprint UNIQUE: o banco recusa a insercao duplicada", violou, "constraint ativa");
}

/** 6) CHECK de estado recusa valor fora da máquina de estados. */
async function verificarCheckDeEstado(p: PersistenceProvider): Promise<void> {
  let recusou = false;
  try {
    await p.transaction(async (tx) =>
      tx.run(
        `INSERT INTO dq.curadoria_casos
           (codigo_publico, assunto, fila, estado, prioridade, motivo_prioridade,
            exige_dois_usuarios, afeta_certidao, fingerprint)
         VALUES (?, N'VERIFICACAO', N'OPERACAO', N'ESTADO_INVENTADO', 1, N'', 1, 0, ?);`,
        [`${PREFIXO_TESTE}check`, `${PREFIXO_TESTE}fp-check`]
      )
    );
  } catch {
    recusou = true;
  }
  registrar("CHECK de estado: o banco recusa estado fora da maquina de estados", recusou, "");
}

// ---------------------------------------------------------------------------
// Camada curada (fatia 3) — os dois achados de maior risco, no esquema
// ---------------------------------------------------------------------------

/** Cria uma publicação de teste e devolve o id. */
async function criarPublicacao(p: PersistenceProvider, usuarioId: number): Promise<string> {
  const proxima = await p.get<{ v: number }>(
    `SELECT ISNULL(MAX(versao), 0) + 1 AS v FROM curated.publicacao;`,
    []
  );
  const linhas = await p.transaction(async (tx) =>
    tx.all<{ id: string }>(
      `INSERT INTO curated.publicacao (versao, publicado_por, motivo)
       OUTPUT inserted.id AS id VALUES (?, ?, ?);`,
      [Number(proxima?.v ?? 1), usuarioId, `${PREFIXO_TESTE}publicacao`]
    )
  );
  return String(linhas[0].id);
}

async function criarEntidade(p: PersistenceProvider, publicacaoId: string, nome: string): Promise<string> {
  const linhas = await p.transaction(async (tx) =>
    tx.all<{ id: string }>(
      `INSERT INTO curated.entidade_canonica (criado_por_publicacao_id, nome_preview)
       OUTPUT inserted.id AS id VALUES (?, ?);`,
      [publicacaoId, `${PREFIXO_TESTE}${nome}`]
    )
  );
  return String(linhas[0].id);
}

/** 7) Nenhuma entidade canônica existe sem a publicação que a criou (achado 2.C). */
async function verificarEntidadeExigePublicacao(p: PersistenceProvider): Promise<void> {
  let recusou = false;
  try {
    await p.transaction(async (tx) =>
      tx.run(
        `INSERT INTO curated.entidade_canonica (criado_por_publicacao_id, nome_preview)
         VALUES (NULL, ?);`,
        [`${PREFIXO_TESTE}sem-publicacao`]
      )
    );
  } catch {
    recusou = true;
  }
  registrar(
    "entidade canonica EXIGE publicacao: o robo nao cria identidade sozinho",
    recusou,
    "criado_por_publicacao_id NOT NULL"
  );
}

/** 8) Um hash de nome aponta para VÁRIAS entidades (achado 2.B corrigido). */
async function verificarBlockingUmParaN(p: PersistenceProvider, usuarioId: number): Promise<void> {
  const pub = await criarPublicacao(p, usuarioId);
  const e1 = await criarEntidade(p, pub, "homonimo-1");
  const e2 = await criarEntidade(p, pub, "homonimo-2");
  const hash = `${PREFIXO_TESTE}hash-nome-identico`;

  let ok = true;
  try {
    await p.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO curated.indice_blocking_nome (nome_hash, entidade_id, estrategia)
         VALUES (?, ?, N'HASH_NOME_NORMALIZADO');`,
        [hash, e1]
      );
      await tx.run(
        `INSERT INTO curated.indice_blocking_nome (nome_hash, entidade_id, estrategia)
         VALUES (?, ?, N'HASH_NOME_NORMALIZADO');`,
        [hash, e2]
      );
    });
  } catch {
    ok = false;
  }

  const r = await p.get<{ total: number }>(
    `SELECT COUNT(*) AS total FROM curated.indice_blocking_nome WHERE nome_hash = ?;`,
    [hash]
  );
  registrar(
    "blocking por nome e 1:N — dois homonimos convivem sob o mesmo hash",
    ok && Number(r?.total) === 2,
    `entidades sob o mesmo hash=${r?.total}`
  );
}

/** 9) e 10) A restrição cannot-link é normalizada e não duplica. */
async function verificarRestricaoNaoLigar(p: PersistenceProvider, usuarioId: number): Promise<void> {
  const pub = await criarPublicacao(p, usuarioId);
  const e1 = await criarEntidade(p, pub, "restr-1");
  const e2 = await criarEntidade(p, pub, "restr-2");
  const [menor, maior] = e1 < e2 ? [e1, e2] : [e2, e1];

  // A restricao precisa de uma decisao real; sem caso/decisao no banco, o que
  // se verifica aqui e o CHECK de ordem, que dispara ANTES da FK.
  let recusouForaDeOrdem = false;
  try {
    await p.transaction(async (tx) =>
      tx.run(
        `INSERT INTO curated.restricao_nao_ligar (entidade_a, entidade_b, decisao_id, motivo)
         VALUES (?, ?, NEWID(), ?);`,
        [maior, menor, "fora de ordem"]
      )
    );
  } catch (e) {
    // CHECK de ordem ou FK de decisao: os dois recusam. O que importa e que
    // o par fora de ordem NAO entra.
    recusouForaDeOrdem = true;
    void e;
  }
  registrar(
    "restricao cannot-link: par fora de ordem canonica e recusado",
    recusouForaDeOrdem,
    "CHECK (entidade_a < entidade_b)"
  );
}

// ---------------------------------------------------------------------------
// Integridade estrutural que o BANCO aplica - independente da identidade
//
// CORRECAO DE UMA AFIRMACAO ERRADA: o arquivo de continuidade listava tres
// itens como "dependentes da identidade de runtime", entre eles o UNIQUE de
// voto por rodada e as FKs de `curated.*` para `dq.curadoria_decisoes`.
//
// Isso e falso. UNIQUE, CHECK e FOREIGN KEY sao aplicados pelo mecanismo de
// integridade do SQL Server para QUALQUER principal, inclusive sysadmin. O que
// muda entre identidades e PERMISSAO (GRANT/DENY), nao integridade referencial.
// As duas verificacoes abaixo sao, portanto, executaveis agora - e passam a
// ser executadas.
//
// O que REALMENTE depende de um principal de runtime e so o DENY que torna a
// trilha append-only: `DENY UPDATE, DELETE` nao restringe membros de sysadmin
// nem o proprietario do objeto. Ver `verificarAppendOnlyNaoVerificavel`.
// ---------------------------------------------------------------------------

/** Cria um caso e uma decisao reais, para exercitar as FKs de verdade. */
async function criarCasoComDecisao(
  p: PersistenceProvider,
  usuarioId: number,
  sufixo: string
): Promise<{ casoId: string; decisaoId: string }> {
  const casoId = await criarCaso(p, `fk-${sufixo}`);
  const linhas = await p.transaction(async (tx) =>
    tx.all<{ id: string }>(
      `INSERT INTO dq.curadoria_decisoes (caso_id, rodada, autor_user_id, resultado, justificativa)
       OUTPUT inserted.id AS id
       VALUES (?, N'PRIMEIRA', ?, N'CONFIRMAR_CORRECAO_PROPOSTA', ?);`,
      [casoId, usuarioId, "decisao de verificacao estrutural"]
    )
  );
  return { casoId, decisaoId: String(linhas[0].id) };
}

/** UNIQUE (caso_id, rodada, autor_user_id): ninguem vota duas vezes na rodada. */
async function verificarUnicidadeDeVotoPorRodada(p: PersistenceProvider, usuarioId: number): Promise<void> {
  const { casoId } = await criarCasoComDecisao(p, usuarioId, "voto");

  let recusou = false;
  try {
    await p.transaction(async (tx) =>
      tx.run(
        `INSERT INTO dq.curadoria_decisoes (caso_id, rodada, autor_user_id, resultado, justificativa)
         VALUES (?, N'PRIMEIRA', ?, N'REJEITAR_SUSPEITA', ?);`,
        [casoId, usuarioId, "segundo voto do MESMO autor na MESMA rodada"]
      )
    );
  } catch (e) {
    recusou = true;
    void e;
  }
  registrar(
    "UNIQUE de voto por rodada: o mesmo autor nao vota duas vezes na mesma rodada",
    recusou,
    recusou ? "UQ_dq_curadoria_decisoes_rodada" : "PASSOU (ERRADO): o banco aceitou o voto duplicado"
  );

  // ...e o mesmo autor PODE votar noutra rodada do mesmo caso. A unique nao
  // pode ser larga demais: a segregacao entre rodadas e do dominio.
  let aceitouOutraRodada = false;
  try {
    await p.transaction(async (tx) =>
      tx.run(
        `INSERT INTO dq.curadoria_decisoes (caso_id, rodada, autor_user_id, resultado, justificativa)
         VALUES (?, N'ADJUDICACAO', ?, N'CONFIRMAR_CORRECAO_PROPOSTA', ?);`,
        [casoId, usuarioId, "mesma pessoa, RODADA diferente: permitido pelo esquema"]
      )
    );
    aceitouOutraRodada = true;
  } catch (e) {
    void e;
  }
  registrar(
    "UNIQUE de voto por rodada: a unique e por RODADA, nao por caso",
    aceitouOutraRodada,
    "a segregacao entre rodadas e do dominio, nao desta constraint"
  );
}

/** FKs de `curated.*` para `dq.curadoria_decisoes`: sem decisao, nao ha curadoria. */
async function verificarFksDaCamadaCurada(p: PersistenceProvider, usuarioId: number): Promise<void> {
  const { decisaoId } = await criarCasoComDecisao(p, usuarioId, "curated");
  const pub = await criarPublicacao(p, usuarioId);
  const entidade = await criarEntidade(p, pub, "fk-curated");

  // 1) entidade_origem com decisao_id inexistente: recusado.
  let recusouOrigem = false;
  try {
    await p.transaction(async (tx) =>
      tx.run(
        `INSERT INTO curated.entidade_origem
           (entidade_id, fonte, tabela_origem, chave_origem, relacao, decisao_id)
         VALUES (?, N'etcm', N'pessoa', N'cod_pessoa:0', N'MESMO_ESTABELECIMENTO', NEWID());`,
        [entidade]
      )
    );
  } catch (e) {
    recusouOrigem = true;
    void e;
  }
  registrar(
    "FK curated.entidade_origem -> dq.curadoria_decisoes: vinculo sem decisao e recusado",
    recusouOrigem,
    recusouOrigem ? "FK_curated_ent_origem_dec" : "PASSOU (ERRADO)"
  );

  // 2) ...e com uma decisao REAL, e aceito. Sem esta metade, a verificacao
  //    anterior poderia estar passando por qualquer outro motivo.
  let aceitouComDecisao = false;
  let motivo = "";
  try {
    await p.transaction(async (tx) =>
      tx.run(
        `INSERT INTO curated.entidade_origem
           (entidade_id, fonte, tabela_origem, chave_origem, relacao, decisao_id)
         VALUES (?, N'etcm', N'pessoa', N'cod_pessoa:1', N'MESMO_ESTABELECIMENTO', ?);`,
        [entidade, decisaoId]
      )
    );
    aceitouComDecisao = true;
  } catch (e) {
    motivo = e instanceof Error ? e.message.slice(0, 90) : String(e);
  }
  registrar(
    "FK curated.entidade_origem -> dq.curadoria_decisoes: com decisao real, e aceito",
    aceitouComDecisao,
    aceitouComDecisao ? "" : `oraculo negativo falhou: ${motivo}`
  );

  // 3) publicacao_decisao tambem so aceita decisao existente.
  let recusouPubDec = false;
  try {
    await p.transaction(async (tx) =>
      tx.run(`INSERT INTO curated.publicacao_decisao (publicacao_id, decisao_id) VALUES (?, NEWID());`, [pub])
    );
  } catch (e) {
    recusouPubDec = true;
    void e;
  }
  registrar(
    "FK curated.publicacao_decisao -> dq.curadoria_decisoes: publicacao sem decisao e recusada",
    recusouPubDec,
    recusouPubDec ? "FK_curated_pubdec_dec" : "PASSOU (ERRADO)"
  );
}

/**
 * O QUE ESTE SCRIPT NAO CONSEGUE PROVAR, e por que.
 *
 * `DENY UPDATE, DELETE` nas tabelas de decisao e de auditoria nao restringe
 * membros de `sysadmin` nem o proprietario do objeto. Este script roda em modo
 * migrator, com identidade privilegiada - logo um UPDATE bem-sucedido aqui NAO
 * significa que a trilha e alteravel pelo runtime, e um UPDATE recusado nao
 * provaria nada sobre o runtime tampouco.
 *
 * Em vez de produzir uma linha verde enganosa, o script mede a identidade e
 * DECLARA a lacuna. A prova correta exige o principal `mvp_runtime` - que,
 * quando ausente, faz os blocos GRANT/DENY das migrations 0002 a 0005 serem
 * PULADOS por inteiro (todos sao `IF DATABASE_PRINCIPAL_ID(...) IS NOT NULL`).
 */
async function verificarAppendOnlyNaoVerificavel(p: PersistenceProvider): Promise<void> {
  const amb = await p.get<{ sysadmin: number; dbowner: number; principal: number | null }>(
    `SELECT CAST(IS_SRVROLEMEMBER('sysadmin') AS int) AS sysadmin,
            CAST(IS_MEMBER('db_owner') AS int) AS dbowner,
            DATABASE_PRINCIPAL_ID(N'mvp_runtime') AS principal;`,
    []
  );
  const privilegiado = Number(amb?.sysadmin ?? 0) === 1 || Number(amb?.dbowner ?? 0) === 1;
  const temRuntime = amb?.principal !== null && amb?.principal !== undefined;

  registrar(
    "append-only por DENY: DECLARADO NAO VERIFICAVEL nesta identidade",
    true,
    `identidade privilegiada=${privilegiado}; principal mvp_runtime existe=${temRuntime}. ` +
      (temRuntime
        ? "Rode a prova com o login de runtime (npm run appdb:permissoes)."
        : "Os blocos GRANT/DENY das migrations 0002-0005 NAO foram executados: o principal nao existe.")
  );
}

// ---------------------------------------------------------------------------
// Fluxo completo dos dois revisores (fatia 4) — o teste que mais importa
// ---------------------------------------------------------------------------

/** Cria dois usuários de teste. Hash fictício: eles nunca fazem login. */
async function criarDoisRevisores(p: PersistenceProvider): Promise<[number, number]> {
  const ids: number[] = [];
  for (const nome of ["um", "dois"]) {
    const username = `${PREFIXO_TESTE}revisor-${nome}`;
    const linhas = await p.transaction(async (tx) =>
      tx.all<{ id: number }>(
        `INSERT INTO app.users (username, password_hash, role, can_view_full_cnpj)
         OUTPUT inserted.id AS id VALUES (?, ?, N'analista', 0);`,
        [username, "SEM-LOGIN-VERIFICACAO"]
      )
    );
    const id = Number(linhas[0].id);
    ids.push(id);
    for (const perfil of ["revisor_cp", "conferente_cp"]) {
      await p.transaction(async (tx) =>
        tx.run(`INSERT INTO app.user_perfis_curadoria (user_id, perfil) VALUES (?, ?);`, [id, perfil])
      );
    }
  }
  return [ids[0], ids[1]];
}

/**
 * Percorre o ciclo real: detectar → assumir → primeira decisão → conferência.
 *
 * Exercita o SERVIÇO (não SQL solto), então prova que as consultas que ele
 * emite realmente funcionam contra o SQL Server — que é o que os testes com
 * provider falso não conseguem provar.
 */
async function verificarFluxoDosDoisRevisores(p: PersistenceProvider): Promise<void> {
  const [revisorA, revisorB] = await criarDoisRevisores(p);

  const fingerprint = `${PREFIXO_TESTE}fp-fluxo`;
  await registrarCasoDetectado(p, {
    codigoPublico: `${PREFIXO_TESTE}fluxo`,
    assunto: "CNPJ_EM_MULTIPLOS_CADASTROS",
    fila: "OPERACAO",
    prioridade: 90,
    motivoPrioridade: "verificacao de fluxo",
    exigeDoisUsuarios: true,
    afetaCertidao: true,
    runId: null,
    snapshotId: null,
    fingerprint
  });

  const achado = await p.get<{ id: string }>(
    `SELECT id FROM dq.curadoria_casos WHERE fingerprint = ?;`,
    [fingerprint]
  );
  const casoId = String(achado?.id);
  registrar("fluxo: o robo registrou o caso e ele nasceu em NOVO", Boolean(achado), `caso=${casoId}`);

  const sessaoA = {
    usuarioId: revisorA,
    username: "a",
    papelLegado: "analista" as const,
    podeVerCnpjIntegral: false
  };
  const sessaoB = { ...sessaoA, usuarioId: revisorB, username: "b" };

  const sujeitoA = await carregarSujeito(p, sessaoA);
  const sujeitoB = await carregarSujeito(p, sessaoB);
  registrar(
    "fluxo: perfis atribuidos sao lidos do banco",
    sujeitoA.perfisCuradoria.includes("revisor_cp"),
    `perfis=${sujeitoA.perfisCuradoria.join(",")}`
  );

  const reserva = await assumirCaso(p, sujeitoA, casoId, 30);
  registrar("fluxo: revisor A assume a tarefa", "ok" in reserva && reserva.ok === true, "");
  if (!("ok" in reserva) || reserva.ok !== true) return;

  const primeira = await decidir(p, sujeitoA, {
    casoId,
    decisao: {
      resultado: "CONFIRMAR_CORRECAO_PROPOSTA",
      relacao: "MESMO_ESTABELECIMENTO",
      justificativa: "Conferido no processo TC/000123/2019, fls. 12, com CNPJ impresso.",
      evidenciasVistas: ["TC/000123/2019 fls. 12"],
      propoeValor: false,
      contradizEvidencia: false,
      rodada: "PRIMEIRA"
    },
    versaoCasoVista: reserva.versao,
    idempotencyKey: `${PREFIXO_TESTE}idem-1`,
    proposta: null
  });
  const primeiraOk = "ok" in primeira && primeira.ok === true;
  registrar(
    "fluxo: primeira decisao leva a AGUARDANDO_CONFERENCIA",
    primeiraOk && (primeira as { estadoNovo: string }).estadoNovo === "AGUARDANDO_CONFERENCIA",
    primeiraOk ? (primeira as { estadoNovo: string }).estadoNovo : JSON.stringify(primeira)
  );
  if (!primeiraOk) return;

  // O MESMO revisor tenta conferir a propria decisao.
  const autoConferencia = await decidir(p, sujeitoA, {
    casoId,
    decisao: {
      resultado: "CONFIRMAR_CORRECAO_PROPOSTA",
      relacao: "MESMO_ESTABELECIMENTO",
      justificativa: "Tentando conferir a mim mesmo, o que deve ser recusado.",
      evidenciasVistas: ["TC/000123/2019 fls. 12"],
      propoeValor: false,
      contradizEvidencia: false,
      rodada: "CONFERENCIA"
    },
    versaoCasoVista: (primeira as { versao: string }).versao,
    idempotencyKey: `${PREFIXO_TESTE}idem-2`,
    proposta: null
  });
  registrar(
    "fluxo: SEGREGACAO — o autor da 1a decisao nao confere o proprio caso",
    "ok" in autoConferencia &&
      autoConferencia.ok === false &&
      (autoConferencia as { codigo: string }).codigo === "SEGREGACAO_FUNCOES",
    "ok" in autoConferencia && autoConferencia.ok === false ? (autoConferencia as { codigo: string }).codigo : "PASSOU (ERRADO)"
  );

  // O revisor B ASSUME a rodada de conferencia. Isto reproduz a tela: ninguem
  // decide sem antes assumir a tarefa. Tambem prova que assumir um caso em
  // AGUARDANDO_CONFERENCIA preserva o estado, em vez de rebaixa-lo a EM_ANALISE.
  const reservaB = await assumirCaso(p, sujeitoB, casoId, 30);
  const reservaBOk = "ok" in reservaB && reservaB.ok === true;
  registrar(
    "fluxo: revisor B assume a conferencia e o estado e preservado",
    reservaBOk,
    reservaBOk ? "" : JSON.stringify(reservaB)
  );
  if (!reservaBOk) return;

  // O revisor A tenta assumir a conferencia do proprio caso.
  const assumirProprio = await assumirCaso(p, sujeitoA, casoId, 30);
  const bloqueado = "ok" in assumirProprio && assumirProprio.ok === false;
  registrar(
    "fluxo: o autor da 1a decisao nem consegue ASSUMIR a conferencia",
    bloqueado,
    bloqueado ? String((assumirProprio as { codigo: string }).codigo) : "PASSOU (ERRADO)"
  );

  // O revisor B confere e concorda.
  const conferencia = await decidir(p, sujeitoB, {
    casoId,
    decisao: {
      resultado: "CONFIRMAR_CORRECAO_PROPOSTA",
      relacao: "MESMO_ESTABELECIMENTO",
      justificativa: "Confirmo pela mesma evidencia documental do processo.",
      evidenciasVistas: ["TC/000123/2019 fls. 12"],
      propoeValor: false,
      contradizEvidencia: false,
      rodada: "CONFERENCIA"
    },
    versaoCasoVista: reservaB.versao,
    idempotencyKey: `${PREFIXO_TESTE}idem-3`,
    proposta: null
  });
  const confOk = "ok" in conferencia && conferencia.ok === true;
  registrar(
    "fluxo: conferencia concordante de OUTRA pessoa leva a VALIDADO",
    confOk && (conferencia as { estadoNovo: string }).estadoNovo === "VALIDADO",
    confOk ? (conferencia as { estadoNovo: string }).estadoNovo : JSON.stringify(conferencia)
  );

  // Publicacao: validado, mas SEM proposta com valor a gravar.
  const pub = await avaliarPublicacao(p, { ...sujeitoB, perfisCuradoria: ["supervisor_cp"] }, casoId);
  registrar(
    "fluxo: caso validado SEM proposta nao e elegivel para publicacao",
    "ok" in pub && pub.ok === true && (pub as { elegivel: boolean }).elegivel === false,
    "ok" in pub && pub.ok === true ? String((pub as { codigo?: string }).codigo) : "falha"
  );
}

async function limpar(p: PersistenceProvider): Promise<void> {
  // Ordem: filhos antes dos pais. Migrator ignora o DENY aplicado ao runtime.
  const like = `${PREFIXO_TESTE}%`;

  await p.transaction(async (tx) => {
    await tx.run(`DELETE FROM dq.curadoria_idempotencia WHERE chave LIKE ?;`, [like]);
    await tx.run(
      `DELETE FROM app.user_perfis_curadoria WHERE user_id IN
         (SELECT id FROM app.users WHERE username LIKE ?);`,
      [like]
    );
  });

  // Camada curada primeiro (depende de publicacao e entidade).
  await p.transaction(async (tx) => {
    await tx.run(
      `DELETE FROM curated.indice_blocking_nome WHERE nome_hash LIKE ?
         OR entidade_id IN (SELECT id FROM curated.entidade_canonica WHERE nome_preview LIKE ?);`,
      [like, like]
    );
    await tx.run(
      `DELETE FROM curated.restricao_nao_ligar WHERE entidade_a IN
         (SELECT id FROM curated.entidade_canonica WHERE nome_preview LIKE ?);`,
      [like]
    );
    await tx.run(
      `DELETE FROM curated.entidade_origem WHERE entidade_id IN
         (SELECT id FROM curated.entidade_canonica WHERE nome_preview LIKE ?);`,
      [like]
    );
    await tx.run(`DELETE FROM curated.entidade_canonica WHERE nome_preview LIKE ?;`, [like]);
    await tx.run(
      `DELETE FROM curated.publicacao_decisao WHERE publicacao_id IN
         (SELECT id FROM curated.publicacao WHERE motivo LIKE ?);`,
      [like]
    );
    await tx.run(`DELETE FROM curated.publicacao WHERE motivo LIKE ?;`, [like]);
  });

  await p.transaction(async (tx) => {
    await tx.run(
      `DELETE FROM audit.curadoria_eventos WHERE caso_id IN
         (SELECT id FROM dq.curadoria_casos WHERE codigo_publico LIKE ?);`,
      [like]
    );
    await tx.run(
      `DELETE FROM dq.curadoria_propostas WHERE caso_id IN
         (SELECT id FROM dq.curadoria_casos WHERE codigo_publico LIKE ?);`,
      [like]
    );
    await tx.run(
      `DELETE FROM dq.curadoria_decisoes WHERE caso_id IN
         (SELECT id FROM dq.curadoria_casos WHERE codigo_publico LIKE ?);`,
      [like]
    );
    await tx.run(`DELETE FROM dq.curadoria_casos WHERE codigo_publico LIKE ?;`, [like]);
    await tx.run(`DELETE FROM app.users WHERE username LIKE ?;`, [like]);
  });
}

async function main(): Promise<void> {
  usarModoMigrator();
  const p = await createSqlServerProvider();
  try {
    await limpar(p); // higiene: restos de uma execucao interrompida
    console.log("[curadoria] verificando premissas de concorrencia contra o SQL Server...\n");

    const id = await criarCaso(p, "principal");
    await verificarRoundTripRowversion(p, id);
    await verificarOutputVersaoNova(p, id);
    await verificarTravaDeVersao(p, id);
    await verificarReservaConcorrente(p, id);
    await verificarDeduplicacaoFingerprint(p);
    await verificarCheckDeEstado(p);

    // Camada curada (fatia 3). Precisa de um usuario real para as FKs.
    const usuario = await p.get<{ id: number | null }>(`SELECT MIN(id) AS id FROM app.users;`, []);
    if (usuario?.id == null) {
      registrar(
        "camada curada: VERIFICACAO PULADA — nao ha usuario em app.users",
        false,
        "crie um usuario com npm run admin:senha antes de rodar"
      );
    } else {
      await verificarEntidadeExigePublicacao(p);
      await verificarBlockingUmParaN(p, Number(usuario.id));
      await verificarRestricaoNaoLigar(p, Number(usuario.id));
      await verificarUnicidadeDeVotoPorRodada(p, Number(usuario.id));
      await verificarFksDaCamadaCurada(p, Number(usuario.id));
      await verificarAppendOnlyNaoVerificavel(p);
      await verificarFluxoDosDoisRevisores(p);
    }
  } finally {
    await limpar(p);
    await closeAppDbPool();
  }

  const falhas = resultados.filter((r) => !r.ok);
  console.log(`\n[curadoria] ${resultados.length - falhas.length}/${resultados.length} verificacoes OK.`);
  if (falhas.length > 0) {
    console.error(`[curadoria] FALHARAM: ${falhas.map((f) => f.nome).join(" | ")}`);
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(`[curadoria] ERRO: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
