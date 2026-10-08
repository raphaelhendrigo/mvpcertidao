/** Operação derivada no piloto. Console e relatório contêm somente agregados. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";

const flag = (nome: string) => process.argv.includes(`--${nome}`) || (nome==="executar" && process.argv.includes("--retomar"));
const arg = (nome: string) => {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const BANCO = "mvp_certidoes_piloto_real_202609";
const SNAPSHOT = "mvp_certidoes_snapshot_real_20260923";
for (const k of ["SQLSERVER_HOST", "SQLSERVER_DATABASE", "SQLSERVER_USER", "SQLSERVER_PASSWORD"]) process.env[k] = "";
Object.assign(process.env, {
  ENABLE_REAL_DB: "false", FONTE_MODO: "snapshot_real", PILOTO_REAL_HABILITADO: "true",
  APP_DB_DATABASE: BANCO, APP_DB_HOST: "localhost", APP_DB_PORT: "14333", APP_DB_INSTANCE: "MVPCERTIDOES",
  APP_DB_AUTH_MODE:"windows", APP_DB_USER:"", APP_DB_PASSWORD:"",
  // Mesmos valores do piloto.env (certificado autoassinado da instancia local); nao depende do .env do diretorio.
  APP_DB_ENCRYPT:"true", APP_DB_TRUST_SERVER_CERTIFICATE:"true",
  APP_DB_OPERATION_MODE: flag("migrar") ? "migrator" : "runtime",
  APP_DB_EXECUTAR_COMO_USUARIO: flag("migrar") ? "" : "piloto_runtime",
  PILOTO_SNAPSHOT_BANCO: SNAPSHOT
});

async function main() {
  const acoes=["migrar","executar","dry-run","status","cancelar","reverter","ensaio","amostra"].filter(flag);
  if(acoes.length>1)throw new Error("Informe somente uma acao; dry-run nunca pode acompanhar escrita.");
  const db = await import("../../src/server/db/appDb/sqlServerProvider");
  const repo = await import("../../src/server/domain/consolidacao/repository");
  const piloto = await import("../../src/server/domain/pilotoReal/pilotoRepository");
  const motor = await import("../../src/server/domain/consolidacao/motor");
  const fonte = await import("../../src/server/domain/consolidacao/fonte");
  const leitor = await import("../../src/server/domain/pilotoReal/leitorSnapshotReal");
  const {somenteLeitura}=await import("../../src/server/domain/consolidacao/somenteLeitura");
  if (flag("migrar")) db.usarModoMigrator();
  const conectado = await db.createSqlServerProvider();
  const escrita=flag("migrar")||flag("executar")||flag("cancelar")||flag("reverter")||flag("ensaio");
  const p=escrita ? conectado : somenteLeitura(conectado);
  let c: Awaited<ReturnType<typeof leitor.ConexaoSnapshot.abrir>> | undefined;
  try {
    const alvo = await p.get<{banco: string; instancia: string}>("SELECT DB_NAME() banco,CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)) instancia");
    if (alvo?.banco !== BANCO || alvo.instancia !== "MVPCERTIDOES") throw new Error("CONSOLIDACAO_ALVO_INDEVIDO");
    if (flag("migrar")) {
      if (arg("confirmo") !== BANCO) throw new Error("Migration exige --confirmo com o banco exato.");
      const { runAppDbMigrations,planMigrations } = await import("../../src/server/db/appDb/appDbMigrations");
      const {APP_DB_MIGRATIONS}=await import("../../src/server/db/appDb/appDbMigrationList");
      const aplicadas=await p.all<{migration_id:string;checksum:string}>("SELECT migration_id,checksum FROM audit.schema_migrations ORDER BY migration_id");
      const planoMigration=planMigrations(APP_DB_MIGRATIONS,aplicadas);
      // Somente as migrations aditivas da consolidacao; qualquer outra pendencia indica base inesperada.
      const permitidas=["0011_consolidacao_robotica","0012_revisores_plenos"];
      if(planoMigration.pendentes.some(m=>!permitidas.includes(m.id)))throw new Error("CONSOLIDACAO_BASE_DE_MIGRACOES_INCOMPLETA");
      console.log(JSON.stringify(await runAppDbMigrations(p, APP_DB_MIGRATIONS.filter(m=>permitidas.includes(m.id)), {expectedDatabase:BANCO,expectedInstance:"MVPCERTIDOES"})));
      return;
    }
    if (flag("ensaio")) {
      const {ensaiarConsolidacao}=await import("./ensaio-consolidacao");
      console.log(JSON.stringify(await ensaiarConsolidacao(p)));return;
    }
    if(flag("amostra")) {
      const id=arg("run"); const saida=arg("saida");
      if(!id||!saida)throw new Error("Amostra exige --run e --saida fora do Git.");
      const raiz=path.resolve("../piloto-real/evidencias"); const destino=path.resolve(saida);
      const relativo=path.relative(raiz,destino);
      if(!relativo||relativo.startsWith("..")||path.isAbsolute(relativo))throw new Error("Amostra somente na area restrita de evidencias.");
      const sementes=arg("semente")??"TCC-20261006-v1";
      const integralMod=await import("../../src/server/domain/consolidacao/integral");
      if(fs.existsSync(destino))throw new Error("Amostra existente preservada; informe arquivo novo.");
      const entidades=[];
      for(let offset=0;;offset+=100){const pagina=await repo.listarEntidades(p,id,100,offset);entidades.push(...pagina);if(pagina.length<100)break;}
      const estratos=new Map<string,Array<{entidadeId:string;versao:number;estrato:string;prioridade:string;entidadeIds?:string[];versoes?:number[]}>>();
      const incluir=(estrato:string,chave:string,item:{entidadeId:string;versao:number;entidadeIds?:string[];versoes?:number[]})=>{
        const itens=estratos.get(estrato)??[];itens.push({...item,estrato,prioridade:createHash("sha256").update(`${sementes}:${chave}`).digest("hex")});estratos.set(estrato,itens);};
      for(const e of entidades){
        // Integral: abstencao e CNPJ invalido sao estratos distintos. Historico mantem a estratificacao da amostra antiga.
        const conflito=e.empresarial?(e.conflitos.length?[...e.conflitos].sort().join("+"):"SEM_CONFLITO"):(e.conflitos.length?"CONFLITO":"SEM_CONFLITO");
        incluir(`${e.regra}:${conflito}:${e.membros.length>1?"GRUPO":"INDIVIDUAL"}`,e.id,{entidadeId:e.id,versao:e.versao});
      }
      // Pares fora do blocking por CNPJ igual: mesmo nome normalizado com CNPJ distinto, e mesma raiz com estabelecimento distinto.
      const ativos=entidades.filter(e=>e.estadoTecnico==="ATIVO"&&e.empresarial);
      for(const [estrato,chaveDe] of [["PAR_FORA_BLOCKING:MESMO_NOME_CNPJ_DISTINTO",(e:typeof ativos[number])=>integralMod.chaveNome(e.nomeDerivado)],
        ["PAR_FORA_BLOCKING:MESMA_RAIZ_ESTABELECIMENTO_DISTINTO",(e:typeof ativos[number])=>/^\d{14}$/.test(e.empresarial!.cnpjCanonico)?e.empresarial!.cnpjCanonico.slice(0,8):""]] as const){
        const porChave=new Map<string,typeof ativos>();
        for(const e of ativos){const k=chaveDe(e);if(k.length<5)continue;const l=porChave.get(k)??[];l.push(e);porChave.set(k,l);}
        for(const l of porChave.values())for(let i=0;i<l.length;i++)for(let j=i+1;j<l.length;j++){
          if(l[i].empresarial!.cnpjCanonico===l[j].empresarial!.cnpjCanonico)continue;
          const par=[l[i],l[j]].sort((a,b)=>a.id.localeCompare(b.id));
          incluir(estrato,par.map(e=>e.id).join(":"),{entidadeId:par[0].id,versao:par[0].versao,entidadeIds:par.map(e=>e.id),versoes:par.map(e=>e.versao)});
        }
      }
      const amostra=[...estratos.values()].flatMap(itens=>itens.sort((a,b)=>a.prioridade.localeCompare(b.prioridade)).slice(0,10).map(({prioridade,...item})=>({...item,rotuloIdentidade:null,rotuloAtributo:null,revisor:null,adjudicacao:null})));
      fs.mkdirSync(raiz,{recursive:true});fs.writeFileSync(destino,JSON.stringify({runId:id,semente:sementes,rotulosPendentes:true,amostra,denominadores:[...estratos.entries()].map(([estrato,itens])=>({estrato,populacao:itens.length,selecionados:Math.min(10,itens.length)}))},null,2));
      console.log(JSON.stringify({runId:id,amostra:amostra.length,estratos:estratos.size,rotulos:"pendentes"}));return;
    }
    if (flag("status")) {
      const id = arg("run");
      console.log(JSON.stringify(id ? await repo.obterExecucao(p, id) : await repo.listarExecucoes(p), null, 2));
      return;
    }
    if (flag("cancelar") || flag("reverter")) {
      const id = arg("run"); const motivo = arg("motivo") ?? "";
      if (!id || motivo.length < 10 || arg("confirmo") !== BANCO) throw new Error("Informe --run, --motivo e --confirmo banco exato.");
      if (flag("reverter")) await repo.reverterExecucao(p, id, motivo);
      else await repo.cancelarExecucao(p, id, motivo);
      console.log(JSON.stringify(await repo.obterExecucao(p, id))); return;
    }
    const inicioPreflight = Date.now();
    const integralArquivo=arg("fonte-integral");
    const integral=await import("../../src/server/domain/consolidacao/integral");
    const contratoIntegral=await import("../../src/server/domain/consolidacao/fonteIntegral");
    let snapshotIntegral:import("../../src/server/domain/consolidacao/fonteIntegral").SnapshotIntegral|undefined;
    let snap:{snapshotId:string;inventarioHashAplicavel:string;dataCorteDados:string;coletadoEm:string};
    if(integralArquivo){
      const raiz=path.resolve("../piloto-real/evidencias");const arquivo=path.resolve(integralArquivo);const rel=path.relative(raiz,arquivo);
      if(rel.startsWith("..")||path.isAbsolute(rel))throw new Error("INTEGRAL_ARQUIVO_FORA_EVIDENCIAS");
      const conteudo=fs.readFileSync(arquivo);const inventario=createHash("sha256").update(conteudo).digest("hex");
      const custodia=JSON.parse(fs.readFileSync(`${arquivo}.manifesto.json`,"utf8"));
      snapshotIntegral=JSON.parse(conteudo.toString("utf8"));contratoIntegral.validarSnapshotIntegral(snapshotIntegral!);
      if(custodia.inventarioSha256!==inventario||custodia.snapshotId!==snapshotIntegral!.snapshotId||custodia.isolamento!=="SERIALIZABLE")throw new Error("INTEGRAL_INVENTARIO_DIVERGENTE");
      snap={snapshotId:snapshotIntegral!.snapshotId,inventarioHashAplicavel:inventario,dataCorteDados:snapshotIntegral!.fimColeta,coletadoEm:snapshotIntegral!.fimColeta};
    }else{
      const antigo=await piloto.obterSnapshotAtivo(p);
      if(!antigo||antigo.bancoSnapshot!==SNAPSHOT)throw new Error("CONSOLIDACAO_FONTE_INDEVIDA");
      snap=antigo;
      c=await leitor.ConexaoSnapshot.abrir(leitor.configLeitorDoAmbiente());
      const preflight=await leitor.preflightSnapshotReal(c,antigo);
      if(!preflight.aprovado)throw new Error(`CONSOLIDACAO_PREFLIGHT_${preflight.codigo}`);
    }
    const inicio = Date.now();
    const registros = snapshotIntegral?snapshotIntegral.registros:await fonte.lerCadastrosSnapshot(c!, snap.snapshotId);
    const leituraMs = Date.now()-inicio;
    const inicioMotor = Date.now();
    const plano = snapshotIntegral?{...integral.consolidarIntegral(registros),excluidos:snapshotIntegral.excluidos}:motor.consolidar(registros);
    const motorMs = Date.now()-inicioMotor;
    const checkout=path.resolve(__dirname,"../..");
    const git=(args:string[])=>execFileSync("git",["-c",`safe.directory=${checkout.replace(/\\/g,"/")}`,"-C",checkout,...args],{encoding:"utf8",windowsHide:true}).trim();
    const commit=git(["rev-parse","HEAD"]);const checkoutLimpo=!git(["status","--porcelain"]);
    if(flag("executar")&&!checkoutLimpo)throw new Error("CONSOLIDACAO_APPLY_EXIGE_COMMIT_LIMPO");
    const arquivosCodigo=["scripts/piloto-real/consolidar.ts","src/server/domain/consolidacao/motor.ts","src/server/domain/consolidacao/fonte.ts","src/server/domain/consolidacao/repository.ts","src/server/domain/consolidacao/somenteLeitura.ts","src/server/domain/consolidacao/integral.ts","src/server/domain/consolidacao/fonteIntegral.ts"];
    const codigoSha256=createHash("sha256").update(arquivosCodigo.map(a=>`${a}:${createHash("sha256").update(fs.readFileSync(path.join(checkout,a))).digest("hex")}`).join("\n")).digest("hex");
    let manifesto = {
      snapshotId: snap.snapshotId, inventarioHashAplicavel: snap.inventarioHashAplicavel,
      dataCorteDados: snap.dataCorteDados, coletadoEm: snap.coletadoEm,
      escopo: snapshotIntegral?"PJ_ESTABELECIMENTO_ETCM_INTEGRAL_ATUAL":"PJ_ALIASES_ULTIMO_RUN", versaoRegras: snapshotIntegral?integral.VERSAO_INTEGRAL:motor.VERSAO_REGRAS,
      commit, config: {politica:snapshotIntegral?"cnpj-integral":"conservadora",lote:Number(arg("lote") ?? "20"),codigoSha256,
        ...(snapshotIntegral?{fonte:snapshotIntegral.fonte,natureza:snapshotIntegral.natureza,inicioColeta:snapshotIntegral.inicioColeta}:{} )},
      metricas: {...plano.metricas,...(snapshotIntegral?{lidos:snapshotIntegral.classificacao.total,excluidos:snapshotIntegral.excluidos.length,
        classificacao:snapshotIntegral.classificacao,reclassificacaoAnterior:snapshotIntegral.reclassificacaoAnterior}:{} )}, totalEntidades: plano.entidades.length, totalExcluidos: plano.excluidos.length
    };
    const lote = manifesto.config.lote;
    if (!Number.isInteger(lote) || lote < 1 || lote > 100) throw new Error("Lote entre 1 e 100.");
    let runId: string | null = null;
    let checkpoint = 0;
    const inicioPersistencia=Date.now();
    if (flag("executar")) {
      if (arg("confirmo") !== BANCO) throw new Error("Apply exige --confirmo com o banco exato.");
      const anteriorId=arg("run");
      if(anteriorId){
        const anterior=await repo.obterExecucao(p,anteriorId);
        if(!anterior)throw new Error("CONSOLIDACAO_EXECUCAO_INEXISTENTE");
        const m=anterior.manifesto;
        if(m.snapshotId!==manifesto.snapshotId||m.inventarioHashAplicavel!==manifesto.inventarioHashAplicavel||m.versaoRegras!==manifesto.versaoRegras||
          JSON.stringify(m.config)!==JSON.stringify(manifesto.config)||m.totalEntidades!==manifesto.totalEntidades)throw new Error("CONSOLIDACAO_RETOMADA_MANIFESTO_DIVERGENTE");
        manifesto={...manifesto,commit:m.commit};
      }
      const run = await repo.criarOuRetomarExecucao(p, manifesto);
      runId = run.id; checkpoint = run.checkpoint;
      const maxLotes = Number(arg("max-lotes") ?? "100000");
      if (!Number.isInteger(maxLotes) || maxLotes < 1) throw new Error("max-lotes inteiro positivo.");
      for (let n = 0; checkpoint < plano.entidades.length && n < maxLotes; n++) {
        const fim = Math.min(checkpoint + lote, plano.entidades.length);
        await repo.aplicarLote(p, runId, plano.entidades.slice(checkpoint, fim), checkpoint, fim);
        checkpoint = fim;
        console.log(`LOTE checkpoint=${checkpoint}/${plano.entidades.length}`);
      }
      if (checkpoint === plano.entidades.length) await repo.finalizarExecucao(p, runId);
    }
    const relatorio = {
      formato:"consolidacao-avaliacao/1", geradoEm:new Date().toISOString(), dryRun:!flag("executar"),
      checkoutLimpo,checkoutCommitAtual:commit,
      runId, checkpoint, manifesto, duracaoMs:Date.now()-inicio,
      fasesMs:{preflight:inicio-inicioPreflight,leitura:leituraMs,motor:motorMs,persistencia:flag("executar")?Date.now()-inicioPersistencia:0},
      ambiente:{node:process.version,plataforma:process.platform,cpu:os.cpus()[0]?.model,nucleos:os.cpus().length,memoriaRssBytes:process.memoryUsage().rss},
      idadeDadosDias:Math.floor((Date.now()-Date.parse(snap.dataCorteDados))/86400000),
      qualidade:{precisao:"nao avaliada",recall:"nao avaliado",f1:"nao avaliado",rotulosHumanos:0},
      limitacoes:[...(snapshotIntegral?["Novo universo cadastral atual; nao substitui corte historico nem aprovacoes humanas.","PJ/PF conflitante excluido; nomes distintos com mesmo CNPJ permanecem em abstencao."]:["Snapshot pseudonimizado; nome parcial e ausencia de identificador completo individual.","Somente ultimo run; aliases historicos e linhas de tabelas nao sao entidades."]),
        "Consolidacao tecnica pendente de conferencia; sem efeito na certidao.",
        "Login de conexao pode acessar laboratorio fora da impersonacao; conta dedicada pendente."]
    };
    const saida = arg("saida");
    if (saida) { fs.mkdirSync(path.dirname(path.resolve(saida)),{recursive:true}); fs.writeFileSync(saida,JSON.stringify(relatorio,null,2)); }
    console.log(JSON.stringify(relatorio,null,2));
  } finally { await c?.fechar(); await p.close(); await db.closeAppDbPool(); }
}
main().catch(e => { console.error(e instanceof Error ? e.message : "CONSOLIDACAO_FALHOU");process.exitCode=1; });
