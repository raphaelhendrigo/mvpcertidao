/**
 * JOB CONTROLADO DO PILOTO REAL — planeja uma ONDA e a carrega na fila
 * PILOTO_REAL a partir do SNAPSHOT-BASE (adaptador `snapshot_real`).
 *
 * RODA REBAIXADO (identidade de runtime), por `rebaixado.ps1`:
 *
 *   planejar:  npx tsx scripts/piloto-real/detectar-onda.ts --planejar --onda 1 --tamanho 24 --minimo 4 \
 *                --semente <texto> --justificativa "<por que>" --confirmo-onda 1
 *   carregar:  npx tsx scripts/piloto-real/detectar-onda.ts --executar --onda 1 [--lote 5] [--max-lotes N] [--nao-retomar]
 *   cancelar:  npx tsx scripts/piloto-real/detectar-onda.ts --cancelar <execucaoId> --motivo "<texto>"
 *   situacao:  npx tsx scripts/piloto-real/detectar-onda.ts --situacao
 *
 * Lê o snapshot como `piloto_leitor_snapshot` (SELECT) e grava SÓ no banco do
 * piloto como `piloto_runtime`. O checkpoint, a retomada, o cancelamento entre
 * lotes e a idempotência por fingerprint são os do job de detecção já testado
 * (`jobDeteccao.ts`) — este script só fornece a fonte, o preflight e a onda.
 *
 * Ampliar a fila = planejar uma onda NOVA (número seguinte), com justificativa
 * e `--confirmo-onda <n>` repetindo o número: é o ato "consciente e auditado".
 *
 * Nada de CNPJ, nome ou processo sai no console: só contagens, estratos e ids.
 */

// A conexão com a réplica/etcm fica DESLIGADA antes de qualquer import que leia
// o `.env`: o dotenv não sobrescreve variável já definida (mesmo vazia).
for (const k of ["SQLSERVER_HOST", "SQLSERVER_DATABASE", "SQLSERVER_USER", "SQLSERVER_PASSWORD"]) process.env[k] = "";
process.env.ENABLE_REAL_DB = "false";
process.env.APP_DB_OPERATION_MODE = "runtime";
process.env.FONTE_MODO = "snapshot_real";
process.env.PILOTO_REAL_HABILITADO = "true";
process.env.APP_DB_DATABASE = process.env.PILOTO_BANCO ?? "mvp_certidoes_piloto_real_202609";
process.env.APP_DB_EXECUTAR_COMO_USUARIO = "piloto_runtime";
process.env.PILOTO_SNAPSHOT_BANCO = process.env.PILOTO_SNAPSHOT_BANCO || "mvp_certidoes_snapshot_real_20260923";

function arg(nome: string): string | null {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}
const flag = (nome: string) => process.argv.includes(`--${nome}`);

async function main(): Promise<void> {
  const { createSqlServerProvider, closeAppDbPool } = await import("../../src/server/db/appDb/sqlServerProvider");
  const repo = await import("../../src/server/domain/pilotoReal/pilotoRepository");
  const leitorMod = await import("../../src/server/domain/pilotoReal/leitorSnapshotReal");
  const { planejarOnda } = await import("../../src/server/domain/pilotoReal/amostragemOnda");
  const { executarDeteccao, VERSAO_REGRAS_DETECCAO, OPCOES_PADRAO } = await import("../../src/server/domain/curadoria/jobDeteccao");
  const { fingerprintAchado } = await import("../../src/server/domain/curadoria/deteccao");
  const { solicitarCancelamento } = await import("../../src/server/domain/curadoria/execucaoDeteccaoRepository");

  const provider = await createSqlServerProvider();
  let conexao: Awaited<ReturnType<typeof leitorMod.ConexaoSnapshot.abrir>> | null = null;
  try {
    const snap = await repo.obterSnapshotAtivo(provider);
    if (!snap) throw new Error("Banco do piloto sem snapshot ATIVO registrado.");
    const esperado = {
      snapshotId: snap.snapshotId,
      inventarioHashAplicavel: snap.inventarioHashAplicavel,
      dataCorteDados: snap.dataCorteDados,
      coletadoEm: snap.coletadoEm,
      origemLogica: snap.origemLogica
    };
    const executor = `${process.env.USERDOMAIN ?? ""}\\${process.env.USERNAME ?? "job"}`;

    if (flag("situacao")) {
      const ondas = await repo.listarOndas(provider, snap.snapshotId);
      const porEstado = await repo.contarCasosPorEstado(provider);
      console.log(`SNAPSHOT ${snap.snapshotId} dados_ate=${snap.dataCorteDados} entidades_ultimo_run=${snap.cobertura.entidadesUltimoRun} evidencias=${snap.cobertura.evidenciasTotais}`);
      for (const o of ondas) console.log(`ONDA ${o.numero} tamanho=${o.tamanho} estado=${o.estado} criada=${o.criadaEm} carregada=${o.carregadaEm ?? "-"}`);
      console.log(`CASOS PILOTO_REAL ${JSON.stringify(porEstado)}`);
      return;
    }

    const cancelar = arg("cancelar");
    if (cancelar) {
      const motivo = arg("motivo") ?? "";
      if (motivo.trim().length < 10) throw new Error("--motivo com ao menos 10 caracteres.");
      const r = await solicitarCancelamento(provider, cancelar, `${executor}: ${motivo}`);
      console.log(`CANCELAMENTO ${JSON.stringify(r)}`);
      return;
    }

    conexao = await leitorMod.ConexaoSnapshot.abrir(leitorMod.configLeitorDoAmbiente());
    const preflight = await leitorMod.preflightSnapshotReal(conexao, esperado);
    if (!preflight.aprovado) throw new Error(`PREFLIGHT RECUSADO ${preflight.codigo}: ${preflight.mensagem}`);
    console.log(`PREFLIGHT aprovado: modo=${preflight.modo} banco=${preflight.bancoConectado} atualidade=${preflight.atualidade}`);
    for (const a of preflight.avisos) console.log(`  aviso: ${a}`);

    const numero = Number(arg("onda") ?? "0");
    if (!Number.isInteger(numero) || numero < 1) throw new Error("--onda <n> obrigatorio (inteiro >= 1).");

    // ------------------------------------------------------------------ planejar
    if (flag("planejar")) {
      if (Number(arg("confirmo-onda")) !== numero) {
        throw new Error(`Planejar a onda ${numero} exige --confirmo-onda ${numero}: ampliar a fila e ato consciente.`);
      }
      const justificativa = (arg("justificativa") ?? "").trim();
      if (justificativa.length < 20) throw new Error("--justificativa com ao menos 20 caracteres.");
      const anterior = await repo.obterOnda(provider, snap.snapshotId, numero);
      if (anterior) throw new Error(`A onda ${numero} ja existe (${anterior.estado}). Ondas nao sao reescritas.`);
      if (numero > 1 && !(await repo.obterOnda(provider, snap.snapshotId, numero - 1))) {
        throw new Error(`A onda ${numero - 1} nao existe: ondas sao sequenciais.`);
      }
      const universo = await leitorMod.lerUniverso(conexao);
      const ja = await repo.chavesJaSelecionadas(provider, snap.snapshotId);
      const plano = planejarOnda(universo, {
        tamanho: Number(arg("tamanho") ?? "24"),
        minimoPorEstrato: Number(arg("minimo") ?? "4"),
        semente: arg("semente") ?? `${snap.snapshotId}:onda-${numero}`,
        jaSelecionadas: ja
      });
      const universoJson = {
        universoEntidadesUltimoRun: universo.length,
        universoElegivel: plano.universoElegivel,
        excluidosPorOndaAnterior: plano.excluidosPorOndaAnterior,
        evidenciasNoSnapshot: snap.cobertura.evidenciasTotais,
        evidenciasUltimoRun: snap.cobertura.evidenciasUltimoRun,
        cadastrosNoSnapshot: snap.cobertura.cadastrosTotais,
        alocacao: plano.alocacao
      };
      const ondaId = await repo.criarOnda(provider, {
        snapshotId: snap.snapshotId,
        numero,
        criterio: plano.criterio,
        semente: plano.semente,
        universo: universoJson,
        justificativa,
        criadaPor: executor,
        itens: plano.itens
      });
      console.log(`ONDA ${numero} planejada (${ondaId}): ${plano.itens.length} itens de ${plano.universoElegivel} elegiveis.`);
      for (const a of plano.alocacao) console.log(`  estrato ${a.estrato}: ${a.selecionados} de ${a.populacao} (alvo proporcional ${a.alvoProporcional})`);
      return;
    }

    // ------------------------------------------------------------------ executar
    if (flag("executar")) {
      const onda = await repo.obterOnda(provider, snap.snapshotId, numero);
      if (!onda) throw new Error(`Onda ${numero} nao planejada.`);
      if (onda.estado === "CANCELADA") throw new Error(`Onda ${numero} cancelada.`);
      const itens = await repo.listarItensDaOnda(provider, onda.id);
      const base = new leitorMod.LeitorOndaSnapshot(conexao, itens.map((i) => i.chaveEntidade));
      // `--atraso-ms`: SO para ensaio de cancelamento (da tempo de pedir o cancelamento
      // entre dois lotes). Nao altera o que e lido nem como e gravado.
      const atraso = Number(arg("atraso-ms") ?? "0");
      const leitor =
        atraso > 0
          ? {
              nome: base.nome,
              contarTotal: () => base.contarTotal(),
              lerLote: async (u: string | null, t: number) => {
                await new Promise((res) => setTimeout(res, atraso));
                return base.lerLote(u, t);
              },
              paraAchado: base.paraAchado.bind(base)
            }
          : base;
      const c = conexao;
      const r = await executarDeteccao(provider, {
        escopo: `piloto-real:${snap.snapshotId.toLowerCase()}:onda-${numero}`,
        fila: "PILOTO_REAL",
        modoEsperado: "snapshot_real",
        snapshotId: snap.snapshotId,
        leitor,
        executor,
        tamanhoLote: Number(arg("lote") ?? "5"),
        maximoLotes: Number(arg("max-lotes") ?? String(OPCOES_PADRAO.maximoLotes)),
        tetoCasos: 60,
        leaseMinutos: OPCOES_PADRAO.leaseMinutos,
        retomar: !flag("nao-retomar"),
        dryRun: flag("dry-run"),
        exigirAtualidade: false,
        preflight: () => leitorMod.preflightSnapshotReal(c, esperado),
        procedencia: leitorMod.procedenciaDoSnapshot(esperado, process.env.PILOTO_SNAPSHOT_BANCO ?? "", VERSAO_REGRAS_DETECCAO)
      });
      if (!r.ok) throw new Error(`JOB RECUSADO ${r.codigo}: ${r.mensagem}`);
      console.log(
        `EXECUCAO ${r.execucaoId} estado=${r.desfecho.estado} lotes=${r.lotes} contagens=${JSON.stringify(r.contagens)} ` +
          `cobertura=${r.desfecho.cobertura.lidos}/${r.desfecho.cobertura.totalDeclarado ?? "?"} dryRun=${r.dryRun}`
      );
      console.log(`  motivo: ${r.desfecho.motivo}`);
      if (!r.dryRun) {
        // O fingerprint e o mesmo que o job gravou: categoria + chave de origem
        // (independe do run). Recalculado a partir da mesma leitura do snapshot.
        const universo = await leitorMod.lerUniverso(conexao);
        const porChave = new Map(universo.map((u) => [u.chave, u]));
        const fps = itens.flatMap((i) => {
          const u = porChave.get(i.chaveEntidade);
          return u
            ? [{ chaveEntidade: i.chaveEntidade, fingerprint: fingerprintAchado(leitorMod.achadoDaEntidade(u, { runId: r.execucaoId, snapshotId: snap.snapshotId })) }]
            : [];
        });
        await repo.vincularCasosDaOnda(provider, onda.id, fps);
        const ligados = (await repo.listarItensDaOnda(provider, onda.id)).filter((i) => i.casoId !== null);
        // Proposta do robo (consolidacao do saneamento) para cada caso ligado: idempotente.
        for (const item of ligados) await repo.registrarPropostaDoRobo(provider, item.casoId!, item.runId, item.chaveEntidade);
        console.log(`PROPOSTAS do robo garantidas para ${ligados.length} caso(s).`);
        const vinculados = ligados.length;
        if (r.desfecho.estado === "CONCLUIDO") await repo.marcarOndaCarregada(provider, onda.id, r.execucaoId);
        console.log(`VINCULO onda ${numero}: ${vinculados}/${itens.length} itens ligados a caso; onda ${r.desfecho.estado === "CONCLUIDO" ? "CARREGADA" : "ainda nao carregada"}.`);
      }
      return;
    }

    throw new Error("Use --planejar, --executar, --cancelar ou --situacao.");
  } finally {
    if (conexao) await conexao.fechar();
    await closeAppDbPool();
  }
}

main().catch((e: unknown) => {
  console.error(`ERRO: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
