/** Fixtures sintéticas em transação sempre desfeita; não cria revisão humana real. */
import {randomUUID} from "node:crypto";
import type {PersistenceProvider} from "../../src/server/db/appDb/persistenceProvider";
import * as repo from "../../src/server/domain/consolidacao/repository";
import type {RegistroOrigem} from "../../src/server/domain/consolidacao/motor";
import {AppError} from "../../src/server/utils/errors";
import {consolidarIntegral} from "../../src/server/domain/consolidacao/integral";
import {ensaiarAtosHumanos} from "./ensaio-atos-humanos";

export async function ensaiarConsolidacao(p:PersistenceProvider) {
  const provas:string[]=[];
  const checar=(nome:string,ok:boolean)=>{if(!ok)throw new Error(`ENSAIO_FALHOU_${nome}`);provas.push(nome);};
  const rollback=new Error("ROLLBACK_SINTETICO_OBRIGATORIO");
  let extra:unknown=null;
  try {
    await p.transaction(async tx=>{
      const origem=(n:number):RegistroOrigem=>({chave:`fixture:${n}`,runOrigem:"fixture",chaveBloco:"fixture-bloco",codPessoa:n,
        nomeHash:`fixture-nome-${n}`,nomePreview:"EMPRESA SINTETICA",origemMatch:"cnpj",temCnpj:true,cnpjValido:true,possivelPfMigrada:false,qualidade:"alta"});
      const integral=(n:number,cnpj="04252011000110"):RegistroOrigem=>({...origem(n),empresarial:{cnpjOriginal:cnpj,cnpjCanonico:cnpj,razaoSocial:"EMPRESA SINTETICA LTDA",nomeRegistrado:"EMPRESA SINTETICA LTDA",nomeFantasia:null,atualizadoEm:null,classificacao:"PJ",granularidade:"ESTABELECIMENTO",proveniencia:{banco:"FIXTURE",tabela:"pessoa_juridica",chave:"cod_pessoa",colunaCnpj:"cnpj",colunaRazaoSocial:"razao_social",colunaNome:"pessoa.nome"}}});
      const plano=consolidarIntegral([integral(1),integral(3,"11222333000181"),integral(2)]);
      const grupo=plano.entidades.find(e=>e.membros.length===2)!;
      const outro=plano.entidades.find(e=>e.membros.length===1)!;
      checar("algoritmo_funde_cnpj_valido_integral_igual",plano.metricas.gruposAplicados===1&&grupo.membros.length===2);
      checar("grupo_global_nao_fragmenta_em_lotes",grupo.membros.map(m=>m.codPessoa).join(",")==="1,2");
      const manifesto={snapshotId:"FIXTURE_TRANSACIONAL",inventarioHashAplicavel:"0".repeat(64),dataCorteDados:"2026-01-01T00:00:00.000Z",coletadoEm:"2026-01-02T00:00:00.000Z",
        escopo:`ENSAIO_${randomUUID()}`,versaoRegras:"fixture",commit:"0".repeat(40),config:{lote:1},metricas:{sintetico:true},totalEntidades:2,totalExcluidos:0};
      const run=await repo.criarOuRetomarExecucao(tx,manifesto);
      let concorrenteRecusada=false;
      try{await repo.criarOuRetomarExecucao(p,{...manifesto,config:{lote:2}});}catch(e){if(!(e instanceof AppError))throw e;concorrenteRecusada=e.statusCode===409;}
      checar("duas_execucoes_concorrentes_recusadas",concorrenteRecusada);
      await repo.aplicarLote(tx,run.id,[grupo],0,1);
      const retomado=await repo.criarOuRetomarExecucao(tx,manifesto);
      checar("retomada_checkpoint",retomado.id===run.id&&retomado.checkpoint===1);
      await repo.aplicarLote(tx,run.id,[grupo],0,1);
      checar("lote_idempotente",(await repo.listarEntidades(tx,run.id)).length===1);
      await repo.aplicarLote(tx,run.id,[outro],1,2);
      await repo.finalizarExecucao(tx,run.id);
      const busca=await repo.buscarEntidades(tx,run.id,"04252011000110","NAO_CONFERIDO",0,50);
      checar("busca_sql_integral_sem_query_string",busca.total===1&&busca.entidades[0].membros.length===2);
      let e=(await repo.listarEntidades(tx,run.id))[0];
      if(e.membros.length!==2)e=(await repo.listarEntidades(tx,run.id)).find(x=>x.membros.length===2)!;
      checar("materializacao_sem_humano",e.estadoRevisao==="NAO_CONFERIDO"&&e.versaoHumana===0);
      const corrigida=await repo.conferirEntidade(tx,{id:e.id,versao:e.versao,acao:"CORRIGIR",justificativa:"Correcao de fixture sintetica",ator:987654321,nomeDerivado:"EMPRESA SINTETICA CORRIGIDA"});
      checar("correcao_versionada",corrigida.versao>e.versao&&corrigida.estadoRevisao==="CORRIGIDO");
      const desfeita=await repo.conferirEntidade(tx,{id:e.id,versao:corrigida.versao,acao:"DESFAZER",justificativa:"Reversao de fixture sintetica",ator:987654321});
      checar("desfazer_preserva_original",desfeita.nomeDerivado===e.nomeDerivado&&desfeita.versao>corrigida.versao);
      const separada=await repo.conferirEntidade(tx,{id:e.id,versao:desfeita.versao,acao:"SEPARAR",justificativa:"Separacao de fixture sintetica",ator:987654321,membrosSeparar:[e.membros[0].chave]});
      const entidades=await repo.listarEntidades(tx,run.id);
      checar("separacao_sem_perda",entidades.filter(x=>x.estadoTecnico==="ATIVO").reduce((s,x)=>s+x.membros.length,0)===3);
      checar("separacao_preserva_dados_integrais_e_proveniencia",entidades.filter(x=>x.estadoTecnico==="ATIVO").every(x=>x.empresarial?.cnpjCanonico===x.membros[0].empresarial?.cnpjCanonico&&Boolean(x.empresarial?.proveniencia)));
      // Controle otimista: mesma versão anterior já não pode ser confirmada.
      let recusou=false;
      try{await repo.conferirEntidade(tx,{id:e.id,versao:desfeita.versao,acao:"CONFIRMAR",justificativa:"Versao desatualizada sintetica",ator:987654321});}catch(e){if(!(e instanceof AppError))throw e;recusou=e.statusCode===409;}
      checar("conferencia_concorrente_recusada",recusou&&separada.versao>desfeita.versao);
      const agrupada=await repo.conferirEntidade(tx,{id:e.id,versao:separada.versao,acao:"DESFAZER",justificativa:"Desfazer separacao sintetica",ator:987654321});
      checar("desfazer_separacao_recompoe_vinculos",agrupada.estadoTecnico==="ATIVO"&&agrupada.membros.length===2);
      checar("desfazer_recompoe_atributos_integrais",agrupada.empresarial?.cnpjCanonico===grupo.empresarial?.cnpjCanonico&&agrupada.empresarial?.nomesAlternativos.join(",")===grupo.empresarial?.nomesAlternativos.join(","));
      await repo.conferirEntidade(tx,{id:e.id,versao:agrupada.versao,acao:"REJEITAR",justificativa:"Rejeicao de fusao sintetica",ator:987654321});
      checar("rejeicao_retira_fusao_sem_perder_cadastros",(await repo.listarEntidades(tx,run.id)).filter(x=>x.estadoTecnico==="ATIVO").every(x=>x.membros.length===1));
      // Novo corte (outra chave de origem) e outro escopo com os mesmos cadastros: a fusao recusada nao volta sozinha.
      const novoCorte={...grupo,chaveEstavel:"f".repeat(64),membros:grupo.membros.map(m=>({...m,chave:`fixture-novo-corte:${m.codPessoa}`}))};
      const outroEscopo=await repo.criarOuRetomarExecucao(tx,{...manifesto,escopo:`${manifesto.escopo}_NOVO_CORTE`,totalEntidades:1});
      let reaplicacaoBloqueada=false;
      try{await repo.aplicarLote(tx,outroEscopo.id,[novoCorte],0,1);}catch(e){if(!(e instanceof AppError))throw e;reaplicacaoBloqueada=e.statusCode===409;}
      checar("fusao_rejeitada_nao_reaplicada_em_outro_corte_ou_escopo",reaplicacaoBloqueada&&(await repo.listarEntidades(tx,outroEscopo.id)).length===0);
      await repo.aplicarLote(tx,outroEscopo.id,[{...outro,chaveEstavel:"e".repeat(64),membros:outro.membros.map(m=>({...m,chave:`fixture-novo-corte:${m.codPessoa}`}))}],0,1);
      checar("trava_nao_impede_cadastro_individual",(await repo.listarEntidades(tx,outroEscopo.id)).length===1);
      let bloqueou=false;try{await repo.reverterExecucao(tx,run.id);}catch(e){if(!(e instanceof AppError))throw e;bloqueou=e.statusCode===409;}
      checar("reversao_tecnica_nao_apaga_humano",bloqueou);
      const cancelavel=await repo.criarOuRetomarExecucao(tx,{...manifesto,escopo:`${manifesto.escopo}_CANCELAR`});
      await repo.aplicarLote(tx,cancelavel.id,[outro],0,1);
      const cancelada=await repo.cancelarExecucao(tx,cancelavel.id);
      checar("cancelamento_preserva_lote",cancelada.estado==="CANCELADA"&&cancelada.checkpoint===1&&(await repo.listarEntidades(tx,cancelavel.id)).length===1);
      await repo.reverterExecucao(tx,cancelavel.id);
      checar("reversao_logica_preserva_historico",(await repo.listarEntidades(tx,cancelavel.id))[0].estadoTecnico==="INATIVO");
      extra=await ensaiarAtosHumanos(tx,checar,manifesto);
      throw rollback;
    });
  }catch(e){if(e!==rollback)throw e;}
  return {sintetico:true,rollback:true,provas,total:provas.length,extra};
}
