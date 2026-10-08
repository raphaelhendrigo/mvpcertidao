/**
 * Provas dos atos humanos da ADR-024 dentro da transacao SEMPRE desfeita do ensaio.
 *
 * Cada ato roda sob SAVE TRANSACTION: em producao cada ato e uma transacao propria e
 * uma recusa desfaz tudo; aqui, aninhado, o savepoint reproduz essa semantica.
 * Fixtures sinteticas com cod_pessoa proprios; nenhum dado real e lido ou alterado.
 */
import {randomUUID} from "node:crypto";
import type {PersistenceProvider} from "../../src/server/db/appDb/persistenceProvider";
import * as repo from "../../src/server/domain/consolidacao/repository";
import type {RegistroOrigem} from "../../src/server/domain/consolidacao/motor";
import {consolidarIntegral} from "../../src/server/domain/consolidacao/integral";
import {AppError} from "../../src/server/utils/errors";

const ATOR=987654321;
type Checar=(nome:string,ok:boolean)=>void;
function registro(n:number,cnpj:string):RegistroOrigem{
  return {chave:`fixture-atos:${n}`,runOrigem:"fixture",chaveBloco:"",codPessoa:n,nomeHash:"",nomePreview:"",origemMatch:"cnpj",temCnpj:true,cnpjValido:true,possivelPfMigrada:false,qualidade:"fixture",
    empresarial:{cnpjOriginal:cnpj,cnpjCanonico:cnpj,razaoSocial:`EMPRESA SINTETICA ${cnpj.slice(0,4)} LTDA`,nomeRegistrado:`EMPRESA SINTETICA ${cnpj.slice(0,4)} LTDA`,nomeFantasia:null,atualizadoEm:null,
      classificacao:"PJ",granularidade:"ESTABELECIMENTO",proveniencia:{banco:"FIXTURE",tabela:"pessoa_juridica",chave:"cod_pessoa",colunaCnpj:"cnpj",colunaRazaoSocial:"razao_social",colunaNome:"pessoa.nome"}}};
}
/** PRNG deterministico (mulberry32) para o teste de propriedade. */
function prng(semente:number){let a=semente>>>0;return()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296;};}

export async function ensaiarAtosHumanos(tx:PersistenceProvider,checar:Checar,manifestoBase:repo.ManifestoConsolidacao){
  let n=0;
  const tentar=async<T>(f:()=>Promise<T>):Promise<{ok:true;v:T}|{ok:false;e:AppError}>=>{
    const sp=`ensaio_ato_${++n}`;await tx.run(`SAVE TRANSACTION ${sp}`);
    try{return {ok:true,v:await f()};}catch(e){if(!(e instanceof AppError))throw e;await tx.run(`ROLLBACK TRANSACTION ${sp}`);return {ok:false,e};}
  };
  const recusa=async(f:()=>Promise<unknown>)=>{const r=await tentar(f);return !r.ok&&r.e.statusCode===409;};
  const ent=(id:string)=>repo.obterEntidade(tx,id).then(e=>e!);
  async function materializar(escopo:string,registros:RegistroOrigem[]){
    const plano=consolidarIntegral(registros);
    const run=await repo.criarOuRetomarExecucao(tx,{...manifestoBase,escopo,totalEntidades:plano.entidades.length,metricas:{sintetico:true,membrosAplicados:registros.length}});
    await repo.aplicarLote(tx,run.id,plano.entidades,0,plano.entidades.length);await repo.finalizarExecucao(tx,run.id);
    return {run,entidades:await repo.listarEntidades(tx,run.id,1000)};
  }
  const porCod=(lista:repo.EntidadeConsolidada[],cod:number)=>lista.find(e=>e.membros.some(m=>m.codPessoa===cod))!;
  const ato=(e:repo.EntidadeConsolidada,justificativa="Ato sintetico do ensaio de revisores",chave?:string)=>({id:e.id,versao:e.versao,ator:ATOR,justificativa,chaveIdempotencia:chave});

  // ------------------------------------------------------------ cenario dirigido
  const G="99970008000148";
  const {run,entidades}=await materializar(`${manifestoBase.escopo}_ATOS`,[registro(9101,G),registro(9102,G),registro(9103,"FX000000009103"),registro(9104,"FX000000009104"),registro(9105,"FX000000009105")]);
  const grupo=porCod(entidades,9101),i3=porCod(entidades,9103),i4=porCod(entidades,9104),i5=porCod(entidades,9105);
  checar("atos_fixture_materializada",grupo.membros.length===2&&entidades.length===4);

  checar("versao_divergente_409",await recusa(()=>repo.excluirEntidade(tx,{...ato(i5,"Exclusao com versao antiga do ensaio"),versao:i5.versao+7})));
  checar("justificativa_curta_destrutiva_recusada",await recusa(()=>repo.excluirEntidade(tx,ato(i5,"curta demais"))));

  const chaveUniao=randomUUID();
  const uniao=await repo.unirEntidades(tx,{ids:[i3.id,i4.id],versoes:[i3.versao,i4.versao],ator:ATOR,justificativa:"Uniao manual sintetica do ensaio",chaveIdempotencia:chaveUniao});
  const [o3,o4]=[await ent(i3.id),await ent(i4.id)];
  checar("unir_cria_sucessora_e_inativa_origens",uniao.membros.length===2&&uniao.estadoTecnico==="ATIVO"&&uniao.estadoRevisao==="UNIDO"&&o3.estadoTecnico==="INATIVO"&&o4.estadoRevisao==="UNIDO"&&uniao.regra==="UNIAO_HUMANA");
  checar("unir_alerta_cnpjs_distintos",(uniao.alertas??[]).includes("CNPJS_DISTINTOS_CONFIRME_MESMA_EMPRESA"));
  const repetida=await repo.unirEntidades(tx,{ids:[i3.id,i4.id],versoes:[i3.versao,i4.versao],ator:ATOR,justificativa:"Uniao manual sintetica do ensaio",chaveIdempotencia:chaveUniao});
  checar("idempotencia_por_chave",repetida.repetida===true&&repetida.id===uniao.id&&(await repo.listarEntidades(tx,run.id,1000)).length===5);
  checar("chave_reusada_em_outro_ato_recusada",await recusa(()=>repo.excluirEntidade(tx,ato(i5,"Exclusao com chave de outro ato no ensaio",chaveUniao))));

  let s=await ent(uniao.id);
  s=await repo.desfazerDecisao(tx,ato(s));
  checar("desfazer_uniao_recompoe_origens",s.estadoTecnico==="INATIVO"&&(await ent(i3.id)).estadoTecnico==="ATIVO"&&(await ent(i4.id)).estadoTecnico==="ATIVO");
  s=await repo.refazerDecisao(tx,ato(s));
  checar("refazer_uniao",s.estadoTecnico==="ATIVO"&&(await ent(i3.id)).estadoTecnico==="INATIVO");
  s=await repo.desfazerDecisao(tx,ato(s));
  await repo.conferirEntidade(tx,{...ato(await ent(i3.id)),acao:"CONFIRMAR"});
  checar("refazer_invalidado_por_decisao_nova",await recusa(()=>repo.refazerDecisao(tx,ato(s))));

  // separacao, memoria negativa e uniao forcada
  const sep=await repo.conferirEntidade(tx,{...ato(grupo),acao:"SEPARAR",membrosSeparar:[grupo.membros[0].chave]});
  const sucessoras=(await repo.listarEntidades(tx,run.id,1000)).filter(e=>e.estadoTecnico==="ATIVO"&&e.regra==="SEPARACAO_HUMANA");
  checar("separar_marca_estado_separado",sep.estadoRevisao==="SEPARADO"&&sucessoras.length===2);
  const [s1,s2]=sucessoras;
  checar("unir_par_recusado_bloqueado",await recusa(()=>repo.unirEntidades(tx,{ids:[s1.id,s2.id],versoes:[s1.versao,s2.versao],ator:ATOR,justificativa:"Tentativa de reunir par separado"})));
  const forcada=await repo.unirEntidades(tx,{ids:[s1.id,s2.id],versoes:[s1.versao,s2.versao],ator:ATOR,justificativa:"Uniao forcada sobre recusa humana registrada no ensaio",forcarSobreRecusa:true});
  const hist=await repo.listarHistoricoEntidade(tx,forcada.id);
  checar("unir_forcado_aceito_e_auditado",forcada.estadoTecnico==="ATIVO"&&(forcada.alertas??[]).includes("UNIAO_SOBRE_RECUSA_HUMANA")&&hist.some(h=>h.acao==="UNIR"&&h.ator===ATOR));
  checar("desfazer_separacao_com_sucessora_alterada_bloqueado",await recusa(()=>repo.desfazerDecisao(tx,ato(sep))));
  await repo.desfazerDecisao(tx,ato(await ent(forcada.id)));
  const s1b=await repo.conferirEntidade(tx,{...ato(await ent(s1.id)),acao:"CONFIRMAR"});
  checar("sucessora_confirmada_bloqueia_desfazer_separacao",await recusa(async()=>repo.desfazerDecisao(tx,ato(await ent(grupo.id)))));
  await repo.desfazerDecisao(tx,ato(s1b));
  const recomposta=await repo.desfazerDecisao(tx,ato(await ent(grupo.id)));
  checar("desfazer_separacao_com_sucessoras_intocadas",recomposta.estadoTecnico==="ATIVO"&&recomposta.membros.length===2);
  await repo.refazerDecisao(tx,ato(recomposta));
  checar("refazer_separacao_reusa_sucessoras",(await ent(grupo.id)).estadoTecnico==="INATIVO"&&(await ent(s1.id)).estadoTecnico==="ATIVO"&&(await ent(s2.id)).estadoTecnico==="ATIVO");

  // exclusao logica e restauracao
  const excl=await repo.excluirEntidade(tx,ato(i5,"Exclusao logica sintetica do ensaio"));
  const vincI5=async()=>Number((await tx.get<{n:number}>("SELECT COUNT(*) n FROM curated.consolidacao_vinculo WHERE escopo=? AND chave_origem=? AND ativo=1",[run.manifesto.escopo,i5.membros[0].chave]))?.n);
  const padrao=await repo.buscarEntidades(tx,run.id,"","",0,100);const soExcl=await repo.buscarEntidades(tx,run.id,"","EXCLUIDO",0,100);
  checar("excluir_logico_sai_da_lista",excl.estadoTecnico==="EXCLUIDA"&&await vincI5()===0&&!padrao.entidades.some(e=>e.id===i5.id)&&soExcl.entidades.some(e=>e.id===i5.id));
  const rest=await repo.restaurarEntidade(tx,ato(excl));
  checar("restaurar_ida_e_volta",rest.estadoTecnico==="ATIVO"&&await vincI5()===1);
  const desfeita=await repo.desfazerDecisao(tx,ato(rest));
  checar("desfazer_restauracao_exclui_de_novo",desfeita.estadoTecnico==="EXCLUIDA"&&await vincI5()===0);
  // Vinculo novo do mesmo membro (alteracao concorrente simulada) impede restaurar.
  await tx.run("INSERT INTO curated.consolidacao_vinculo(escopo,chave_origem,entidade_id,ativo) VALUES(?,?,?,1)",[run.manifesto.escopo,i5.membros[0].chave,uniao.id]);
  checar("restaurar_bloqueado_por_vinculo_novo",await recusa(()=>repo.restaurarEntidade(tx,ato(desfeita))));
  await tx.run("UPDATE curated.consolidacao_vinculo SET ativo=0 WHERE escopo=? AND chave_origem=? AND entidade_id=?",[run.manifesto.escopo,i5.membros[0].chave,uniao.id]);

  // reversao da execucao com decisoes humanas
  const antesHist=Number((await tx.get<{n:number}>("SELECT COUNT(*) n FROM curated.consolidacao_historico WHERE execucao_id=?",[run.id]))?.n);
  checar("reverter_com_decisoes_sem_flag_recusado",await recusa(()=>repo.reverterExecucao(tx,run.id,"Reversao sintetica sem flag do ensaio")));
  const revertida=await repo.reverterExecucao(tx,run.id,"Reversao sintetica com decisoes do ensaio",{comDecisoes:true,ator:ATOR});
  const depoisHist=Number((await tx.get<{n:number}>("SELECT COUNT(*) n FROM curated.consolidacao_historico WHERE execucao_id=?",[run.id]))?.n);
  const ativos=Number((await tx.get<{n:number}>("SELECT COUNT(*) n FROM curated.consolidacao_vinculo WHERE escopo=? AND ativo=1",[run.manifesto.escopo]))?.n);
  checar("reverter_com_flag_preserva_historico",revertida.estado==="REVERTIDA"&&depoisHist===antesHist+1&&ativos===0);
  const novoCorte=await repo.criarOuRetomarExecucao(tx,{...manifestoBase,escopo:`${manifestoBase.escopo}_ATOS_NOVO_CORTE`,totalEntidades:1});
  const grupoNovo={...grupo,chaveEstavel:"d".repeat(64),membros:grupo.membros.map(m=>({...m,chave:`fixture-atos-novo:${m.codPessoa}`}))};
  checar("memoria_negativa_sobrevive_a_reversao",await recusa(()=>repo.aplicarLote(tx,novoCorte.id,[grupoNovo],0,1)));

  // --------------------------------------------------- propriedade com semente fixa
  const rnd=prng(20261006);
  const regs=Array.from({length:10},(_,k)=>registro(9201+k,k<3?"99970011000161":`FY${String(k).padStart(12,"0")}`));
  const prop=await materializar(`${manifestoBase.escopo}_PROPRIEDADE`,regs);
  const contagem:Record<string,number>={};let aceitos=0;
  const invariantes=async()=>{
    const dup=Number((await tx.get<{n:number}>(`SELECT COUNT(*) n FROM (SELECT v.chave_origem FROM curated.consolidacao_vinculo v WHERE v.escopo=? AND v.ativo=1 GROUP BY v.chave_origem HAVING COUNT(*)>1) d`,[prop.run.manifesto.escopo]))?.n);
    const lista=await repo.listarEntidades(tx,prop.run.id,1000);
    const membrosAtivos=lista.filter(e=>e.estadoTecnico==="ATIVO").flatMap(e=>e.membros.map(m=>m.codPessoa));
    const vinc=(await tx.all<{chave_origem:string;entidade_id:string}>("SELECT chave_origem,entidade_id FROM curated.consolidacao_vinculo WHERE escopo=? AND ativo=1",[prop.run.manifesto.escopo]));
    const consistentes=vinc.every(v=>lista.some(e=>e.id===String(v.entidade_id).toLowerCase()&&e.estadoTecnico==="ATIVO"&&e.membros.some(m=>m.chave===v.chave_origem)));
    return dup===0&&new Set(membrosAtivos).size===membrosAtivos.length&&membrosAtivos.length===vinc.length&&consistentes;
  };
  let violacao=false;
  for(let passo=0;passo<80;passo++){
    const lista=await repo.listarEntidades(tx,prop.run.id,1000);
    const ativas=lista.filter(e=>e.estadoTecnico==="ATIVO");const qualquer=lista[Math.floor(rnd()*lista.length)];
    const escolha=Math.floor(rnd()*8);let nome="";
    const r=await tentar(async()=>{
      switch(escolha){
        // Sem duas ativas (todas excluidas/unidas) nao ha o que unir: recusa, nao TypeError (o sorteio depende da ordem dos UUIDs).
        case 0:{nome="UNIR";if(ativas.length<2)throw new AppError("Sem entidades ativas suficientes para unir.",409,"PROPRIEDADE_SEM_ATIVAS");const a=ativas[Math.floor(rnd()*ativas.length)],b=ativas[Math.floor(rnd()*ativas.length)];
          return repo.unirEntidades(tx,{ids:[a.id,b.id],versoes:[a.versao,b.versao],ator:ATOR,justificativa:"Uniao aleatoria do teste de propriedade",forcarSobreRecusa:rnd()<0.3});}
        case 1:nome="EXCLUIR";return repo.excluirEntidade(tx,ato(qualquer,"Exclusao aleatoria do teste de propriedade"));
        case 2:nome="RESTAURAR";return repo.restaurarEntidade(tx,ato(qualquer));
        case 3:nome="DESFAZER";return repo.desfazerDecisao(tx,ato(qualquer));
        case 4:nome="REFAZER";return repo.refazerDecisao(tx,ato(qualquer));
        case 5:nome="CONFIRMAR";return repo.conferirEntidade(tx,{...ato(qualquer),acao:"CONFIRMAR"});
        case 6:nome="SEPARAR";return repo.conferirEntidade(tx,{...ato(qualquer),acao:"SEPARAR",membrosSeparar:qualquer.membros.slice(0,1).map(m=>m.chave)});
        default:nome="REJEITAR";return repo.conferirEntidade(tx,{...ato(qualquer),acao:"REJEITAR"});
      }
    });
    if(r.ok){aceitos++;contagem[nome]=(contagem[nome]??0)+1;}
    if(!(await invariantes())){violacao=true;break;}
  }
  checar("propriedade_um_vinculo_ativo_por_cadastro_80_passos",!violacao&&aceitos>10);
  return {propriedade:{semente:20261006,passos:80,aceitos,porAcao:contagem}};
}
