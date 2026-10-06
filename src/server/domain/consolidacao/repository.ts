import { createHash, randomUUID } from "node:crypto";
import type { PersistenceProvider } from "../../db/appDb/persistenceProvider";
import { AppError } from "../../utils/errors";
import type { RegistroOrigem,CandidatoConsolidacao } from "./motor";
import { normalizarPreview } from "./motor";
import {escolherAtributos,type AtributosEmpresariais} from "./integral";

export type ManifestoConsolidacao = {
  snapshotId: string; inventarioHashAplicavel: string; dataCorteDados: string; coletadoEm: string;
  escopo: string; versaoRegras: string; commit: string; config: unknown; metricas: unknown;
  totalEntidades: number; totalExcluidos: number;
};
export type EntidadePlano = { chaveEstavel: string; membros: RegistroOrigem[];
  nomeDerivado: string; regra: string; motivos: string[]; conflitos: string[];candidatos?:CandidatoConsolidacao[];
  empresarial?:AtributosEmpresariais };
export type ExecucaoConsolidacao = { id: string; estado: string; checkpoint: number; manifesto: ManifestoConsolidacao };
export type EntidadeConsolidada = EntidadePlano & { id: string; execucaoId: string; escopo: string;
  estadoTecnico: string; estadoRevisao: string; versao: number; versaoHumana: number };
type Row = Record<string, unknown>;
const RUN_COLS = "id,idempotencia,escopo,manifesto_json,estado,[checkpoint],criado_em,atualizado_em";
const ENTITY_COLS = "id,escopo,chave_estavel,execucao_id,payload_original_json,payload_atual_json,estado_tecnico,estado_revisao,versao,versao_humana";
function erro(message: string): never { throw new AppError(message, 409, "CONSOLIDACAO_CONFLITO"); }
function canonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonico).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonico((v as Row)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}
export function chaveIdempotencia(m: ManifestoConsolidacao): string {
  return createHash("sha256").update(canonico(m)).digest("hex");
}
function execucao(r: Row): ExecucaoConsolidacao {
  return { id: String(r.id).toLowerCase(), estado: String(r.estado), checkpoint: Number(r.checkpoint), manifesto: JSON.parse(String(r.manifesto_json)) };
}
function entidade(r: Row): EntidadeConsolidada {
  return { ...JSON.parse(String(r.payload_atual_json)), id: String(r.id).toLowerCase(), execucaoId: String(r.execucao_id).toLowerCase(), escopo: String(r.escopo),
    estadoTecnico: String(r.estado_tecnico), estadoRevisao: String(r.estado_revisao), versao: Number(r.versao), versaoHumana: Number(r.versao_humana) };
}
async function lock(tx: PersistenceProvider, escopo: string): Promise<void> {
  const r = await tx.get<{ resultado: number }>(`DECLARE @r INT; EXEC @r = sys.sp_getapplock @Resource=?, @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=10000; SELECT @r AS resultado;`, [`consolidacao:${escopo}`]);
  if (!r || r.resultado < 0) erro("Outra operacao de consolidacao esta em andamento.");
}
async function historico(tx: PersistenceProvider, run: string, id: string | null, acao: string, antes: unknown, depois: unknown, ator: number | null = null, justificativa = "Operacao tecnica automatica"): Promise<void> {
  await tx.run(`INSERT INTO curated.consolidacao_historico(entidade_id,execucao_id,acao,ator,justificativa,antes_json,depois_json) VALUES(?,?,?,?,?,?,?)`,
    [id, run, acao, ator, justificativa, antes === null ? null : JSON.stringify(antes), JSON.stringify(depois)]);
}
export async function obterExecucao(p: PersistenceProvider, id: string): Promise<ExecucaoConsolidacao | null> {
  const r = await p.get<Row>(`SELECT ${RUN_COLS} FROM curated.consolidacao_execucao WHERE id=?`, [id]); return r ? execucao(r) : null;
}
export async function listarExecucoes(p: PersistenceProvider): Promise<ExecucaoConsolidacao[]> {
  return (await p.all<Row>(`SELECT TOP (100) ${RUN_COLS} FROM curated.consolidacao_execucao ORDER BY criado_em DESC,id`)).map(execucao);
}
export async function obterEntidade(p: PersistenceProvider, id: string): Promise<EntidadeConsolidada | null> {
  const r = await p.get<Row>(`SELECT ${ENTITY_COLS} FROM curated.consolidacao_entidade WHERE id=?`, [id]); return r ? entidade(r) : null;
}
export async function listarEntidades(p: PersistenceProvider, runId: string, limit = 100, offset = 0): Promise<EntidadeConsolidada[]> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000 || !Number.isInteger(offset) || offset < 0) erro("Paginacao invalida.");
  return (await p.all<Row>(`SELECT ${ENTITY_COLS} FROM curated.consolidacao_entidade WHERE execucao_id=? ORDER BY chave_estavel OFFSET ? ROWS FETCH NEXT ? ROWS ONLY`, [runId, offset, limit])).map(entidade);
}
export async function contarEntidades(p:PersistenceProvider,runId:string):Promise<number>{
  return Number((await p.get<{total:number}>("SELECT COUNT(*) total FROM curated.consolidacao_entidade WHERE execucao_id=?",[runId]))?.total??0);
}
export async function buscarEntidades(p:PersistenceProvider,runId:string,termo:string,estado:string,offset:number,limite:number){
  if(termo.length>255||!Number.isInteger(offset)||offset<0||!Number.isInteger(limite)||limite<1||limite>100)erro("Busca invalida.");
  const busca=`%${termo.replace(/[\\%_\[]/g,c=>`\\${c}`)}%`;
  const filtro=`execucao_id=? AND (?='' OR estado_revisao=?) AND (?='' OR
    JSON_VALUE(payload_atual_json,'$.nomeDerivado') LIKE ? ESCAPE '\\' OR
    JSON_VALUE(payload_atual_json,'$.empresarial.cnpjCanonico') LIKE ? ESCAPE '\\' OR
    JSON_VALUE(payload_atual_json,'$.empresarial.razaoSocial') LIKE ? ESCAPE '\\' OR
    JSON_VALUE(payload_atual_json,'$.empresarial.nomeRegistrado') LIKE ? ESCAPE '\\')`;
  const valores=[runId,estado,estado,termo,busca,busca,busca,busca];
  const total=Number((await p.get<{total:number}>(`SELECT COUNT(*) total FROM curated.consolidacao_entidade WHERE ${filtro}`,valores))?.total??0);
  const entidades=(await p.all<Row>(`SELECT ${ENTITY_COLS} FROM curated.consolidacao_entidade WHERE ${filtro} ORDER BY chave_estavel OFFSET ? ROWS FETCH NEXT ? ROWS ONLY`,[...valores,offset,limite])).map(entidade);
  return {total,entidades};
}
export async function criarOuRetomarExecucao(p: PersistenceProvider, m: ManifestoConsolidacao): Promise<ExecucaoConsolidacao> {
  if (!m.snapshotId || !m.inventarioHashAplicavel || !m.escopo || m.escopo.length > 160 || !m.versaoRegras || !m.commit ||
    !Number.isInteger(m.totalEntidades) || m.totalEntidades < 0 || !Number.isInteger(m.totalExcluidos) || m.totalExcluidos < 0) erro("Manifesto incompleto.");
  return p.transaction(async tx => {
    await lock(tx, m.escopo);
    const chave = chaveIdempotencia(m);
    const anterior = await tx.get<Row>(`SELECT ${RUN_COLS} FROM curated.consolidacao_execucao WHERE idempotencia=?`, [chave]);
    if (anterior) return execucao(anterior);
    const ativo = await tx.get<Row>("SELECT TOP (1) id FROM curated.consolidacao_execucao WHERE escopo=? AND estado IN ('EXECUTANDO','CONCLUIDA','CANCELADA')", [m.escopo]);
    if (ativo) erro("Reverta a execucao anterior deste escopo antes de executar outro manifesto.");
    const id = randomUUID();
    await tx.run("INSERT INTO curated.consolidacao_execucao(id,idempotencia,escopo,manifesto_json,estado,[checkpoint]) VALUES(?,?,?,?,'EXECUTANDO',0)", [id,chave,m.escopo,JSON.stringify(m)]);
    const run: ExecucaoConsolidacao = { id, estado: "EXECUTANDO", checkpoint: 0, manifesto: m };
    await historico(tx,id,null,"CRIAR",null,run); return run;
  });
}
async function comExecucao<T>(p: PersistenceProvider, id: string, work: (tx: PersistenceProvider, run: ExecucaoConsolidacao) => Promise<T>): Promise<T> {
  return p.transaction(async tx => {
    const inicial = await obterExecucao(tx,id); if (!inicial) erro("Execucao nao encontrada.");
    await lock(tx,inicial.manifesto.escopo);
    const atual = await obterExecucao(tx,id); if (!atual) erro("Execucao nao encontrada.");
    return work(tx,atual);
  });
}
const par=(a:number,b:number)=>a<b?`${a}:${b}`:`${b}:${a}`;
export type DecisaoHumana={entidadeId:string;acao:string;particoes:number[][]};
// Decisoes em ordem de seq. DESFAZER anula a decisao humana anterior da mesma entidade (nunca duas seguidas).
export function paresRecusadosPorPessoas(decisoes:DecisaoHumana[]):Set<string> {
  const vigentes=new Map<string,DecisaoHumana[]>();
  for(const d of decisoes){const pilha=vigentes.get(d.entidadeId)??[];if(d.acao==="DESFAZER")pilha.pop();else pilha.push(d);vigentes.set(d.entidadeId,pilha);}
  const pares=new Set<string>();
  for(const pilha of vigentes.values())for(const d of pilha){
    if(d.acao!=="SEPARAR"&&d.acao!=="REJEITAR")continue;
    for(let i=0;i<d.particoes.length;i++)for(let j=i+1;j<d.particoes.length;j++)for(const a of d.particoes[i])for(const b of d.particoes[j])pares.add(par(a,b));
  }
  return pares;
}
// Chave de ligacao e codPessoa: vale entre escopos e cortes, que mudam a chave de origem.
async function carregarParesRecusados(tx:PersistenceProvider):Promise<Set<string>> {
  const linhas=await tx.all<Row>(`SELECT entidade_id,acao,depois_json FROM curated.consolidacao_historico
    WHERE ator IS NOT NULL AND entidade_id IS NOT NULL AND acao IN('CONFIRMAR','CORRIGIR','SEPARAR','REJEITAR','DESFAZER') ORDER BY seq`);
  const decisoes:DecisaoHumana[]=[];
  for(const l of linhas){
    const particoes:number[][]=[];
    for(const id of (JSON.parse(String(l.depois_json??"{}")) as {sucessores?:string[]}).sucessores??[]){
      const s=await tx.get<Row>("SELECT payload_original_json FROM curated.consolidacao_entidade WHERE id=?",[id]);
      if(!s)erro("Sucessora de decisao humana ausente; reaplicacao bloqueada.");
      particoes.push((JSON.parse(String(s.payload_original_json)) as EntidadePlano).membros.map(m=>m.codPessoa));
    }
    decisoes.push({entidadeId:String(l.entidade_id).toLowerCase(),acao:String(l.acao),particoes});
  }
  return paresRecusadosPorPessoas(decisoes);
}
export async function aplicarLote(p: PersistenceProvider, runId: string, entidades: EntidadePlano[], inicio: number, fim: number): Promise<ExecucaoConsolidacao> {
  return comExecucao(p,runId,async (tx,run) => {
    if (!Number.isInteger(inicio) || !Number.isInteger(fim) || inicio < 0 || fim <= inicio || fim-inicio !== entidades.length || fim > run.manifesto.totalEntidades) erro("Lote invalido.");
    if (run.estado !== "EXECUTANDO") erro("Execucao nao permite materializacao.");
    if (fim <= run.checkpoint) return run;
    if (inicio !== run.checkpoint) erro("Checkpoint divergiu; retome do ultimo lote confirmado.");
    if (entidades.some(e=>e.membros.length>1)) {
      const recusados=await carregarParesRecusados(tx);
      for(const e of entidades)for(let i=0;i<e.membros.length;i++)for(let j=i+1;j<e.membros.length;j++)
        if(recusados.has(par(e.membros[i].codPessoa,e.membros[j].codPessoa)))erro("Fusao separada ou rejeitada por pessoa; reaplicacao automatica bloqueada.");
    }
    for (const e of entidades) {
      if (!e.chaveEstavel || e.chaveEstavel.length > 64 || !e.membros.length || e.membros.some(m => !m.chave || m.chave.length > 200)) erro("Entidade invalida.");
      const anterior = await tx.get<Row>(`SELECT ${ENTITY_COLS} FROM curated.consolidacao_entidade WHERE escopo=? AND chave_estavel=?`, [run.manifesto.escopo,e.chaveEstavel]);
      if (anterior && (Number(anterior.versao_humana)>0 || anterior.estado_tecnico !== "INATIVO")) erro("Entidade possui estado posterior; reaplicacao bloqueada.");
      const id = anterior ? String(anterior.id).toLowerCase() : randomUUID(); const payload = JSON.stringify(e);
      if (anterior) await tx.run("UPDATE curated.consolidacao_entidade SET execucao_id=?,payload_original_json=?,payload_atual_json=?,estado_tecnico='ATIVO',estado_revisao='NAO_CONFERIDO',versao=versao+1 WHERE id=?", [runId,payload,payload,id]);
      else await tx.run("INSERT INTO curated.consolidacao_entidade(id,escopo,chave_estavel,execucao_id,payload_original_json,payload_atual_json,estado_tecnico,estado_revisao,versao,versao_humana) VALUES(?,?,?,?,?,?,'ATIVO','NAO_CONFERIDO',1,0)", [id,run.manifesto.escopo,e.chaveEstavel,runId,payload,payload]);
      for (const m of e.membros) {
        const ocupado = await tx.get<Row>("SELECT entidade_id FROM curated.consolidacao_vinculo WHERE escopo=? AND chave_origem=? AND ativo=1", [run.manifesto.escopo,m.chave]);
        if (ocupado) erro("Origem ja vinculada a entidade ativa.");
        await tx.run("IF EXISTS(SELECT 1 FROM curated.consolidacao_vinculo WHERE escopo=? AND chave_origem=? AND entidade_id=?) UPDATE curated.consolidacao_vinculo SET ativo=1 WHERE escopo=? AND chave_origem=? AND entidade_id=? ELSE INSERT INTO curated.consolidacao_vinculo(escopo,chave_origem,entidade_id,ativo) VALUES(?,?,?,1)", [run.manifesto.escopo,m.chave,id,run.manifesto.escopo,m.chave,id,run.manifesto.escopo,m.chave,id]);
      }
      await historico(tx,runId,id,"MATERIALIZAR",anterior,e);
    }
    await tx.run("UPDATE curated.consolidacao_execucao SET [checkpoint]=?,atualizado_em=SYSUTCDATETIME() WHERE id=?", [fim,runId]);
    await historico(tx,runId,null,"CHECKPOINT",{checkpoint:inicio},{checkpoint:fim}); return {...run,checkpoint:fim};
  });
}
export async function finalizarExecucao(p: PersistenceProvider,id: string): Promise<ExecucaoConsolidacao> {
  return comExecucao(p,id,async (tx,run) => {
    if (run.estado === "CONCLUIDA") return run;
    if (run.estado !== "EXECUTANDO" || run.checkpoint !== run.manifesto.totalEntidades) erro("Execucao incompleta.");
    const contagens=await tx.get<{entidades:number;vinculos:number;membros:number}>(`SELECT
      (SELECT COUNT(*) FROM curated.consolidacao_entidade WHERE execucao_id=? AND estado_tecnico='ATIVO') entidades,
      (SELECT COUNT(*) FROM curated.consolidacao_vinculo v JOIN curated.consolidacao_entidade e ON e.id=v.entidade_id WHERE e.execucao_id=? AND v.ativo=1) vinculos,
      (SELECT COUNT(*) FROM curated.consolidacao_entidade e CROSS APPLY OPENJSON(e.payload_atual_json,'$.membros') WHERE e.execucao_id=? AND e.estado_tecnico='ATIVO') membros`,[id,id,id]);
    const esperado=(run.manifesto.metricas as {membrosAplicados?:number}|null)?.membrosAplicados;
    if(!contagens||Number(contagens.entidades)!==run.manifesto.totalEntidades||Number(contagens.vinculos)!==Number(contagens.membros)||
      (esperado!==undefined&&Number(contagens.membros)!==esperado))erro("Materializacao nao reconciliada com o plano.");
    await tx.run("UPDATE curated.consolidacao_execucao SET estado='CONCLUIDA',atualizado_em=SYSUTCDATETIME() WHERE id=?", [id]);
    const depois={...run,estado:"CONCLUIDA"}; await historico(tx,id,null,"FINALIZAR",run,depois); return depois;
  });
}
export async function cancelarExecucao(p: PersistenceProvider,id: string,motivo = "Cancelamento solicitado"): Promise<ExecucaoConsolidacao> {
  return comExecucao(p,id,async(tx,run) => {
    if (run.estado === "CANCELADA") return run;
    if (run.estado !== "EXECUTANDO") erro("Somente execucao em andamento pode ser cancelada.");
    await tx.run("UPDATE curated.consolidacao_execucao SET estado='CANCELADA',atualizado_em=SYSUTCDATETIME() WHERE id=?", [id]);
    const depois={...run,estado:"CANCELADA"}; await historico(tx,id,null,"CANCELAR",run,depois,null,motivo); return depois;
  });
}
export async function reverterExecucao(p: PersistenceProvider,id: string,motivo = "Reversao tecnica solicitada"): Promise<ExecucaoConsolidacao> {
  return comExecucao(p,id,async(tx,run) => {
    if (run.estado === "REVERTIDA") return run;
    const conferida = await tx.get<Row>("SELECT TOP (1) id FROM curated.consolidacao_entidade WHERE execucao_id=? AND versao_humana>0", [id]);
    if (conferida) erro("Conferencia humana posterior impede reversao automatica.");
    await tx.run("UPDATE curated.consolidacao_vinculo SET ativo=0 WHERE entidade_id IN(SELECT id FROM curated.consolidacao_entidade WHERE execucao_id=?)", [id]);
    await tx.run("UPDATE curated.consolidacao_entidade SET estado_tecnico='INATIVO',versao=versao+1 WHERE execucao_id=?", [id]);
    await tx.run("UPDATE curated.consolidacao_execucao SET estado='REVERTIDA',atualizado_em=SYSUTCDATETIME() WHERE id=?", [id]);
    const depois={...run,estado:"REVERTIDA"}; await historico(tx,id,null,"REVERTER",run,depois,null,motivo); return depois;
  });
}
export type ConferirEntidadeInput = { id: string; versao: number; acao: "CONFIRMAR"|"CORRIGIR"|"SEPARAR"|"REJEITAR"|"DESFAZER"; justificativa: string; ator: number; nomeDerivado?: string; membrosSeparar?: string[] };
export async function conferirEntidade(p: PersistenceProvider,input: ConferirEntidadeInput): Promise<EntidadeConsolidada> {
  if (!input.justificativa.trim() || input.justificativa.length>2000 || !Number.isInteger(input.ator) || input.ator<1) erro("Ator e justificativa obrigatorios.");
  const inicial = await obterEntidade(p,input.id); if (!inicial) erro("Entidade nao encontrada.");
  return comExecucao(p,inicial.execucaoId,async(tx,run) => {
    const atual = await obterEntidade(tx,input.id); if (!atual || atual.versao !== input.versao) erro("Versao divergente; recarregue a entidade.");
    if (run.estado !== "CONCLUIDA" || (atual.estadoTecnico !== "ATIVO"&&input.acao!=="DESFAZER")) erro("Somente resultados de execucao concluida podem ser conferidos.");
    if(input.acao==="SEPARAR"||(input.acao==="REJEITAR"&&atual.membros.length>1)){
      const selecionados=input.acao==="REJEITAR"?atual.membros.map(m=>m.chave):input.membrosSeparar??[];
      if(atual.membros.length<2||!selecionados.length||new Set(selecionados).size!==selecionados.length||selecionados.some(k=>!atual.membros.some(m=>m.chave===k)))erro("Selecao de separacao invalida.");
      const partes=atual.membros.filter(m=>selecionados.includes(m.chave)).map(m=>[m]);
      const restantes=atual.membros.filter(m=>!selecionados.includes(m.chave));if(restantes.length)partes.push(restantes);
      await tx.run("UPDATE curated.consolidacao_vinculo SET ativo=0 WHERE entidade_id=?",[atual.id]);
      const sucessores:string[]=[];
      for(let i=0;i<partes.length;i++){
        const id=randomUUID();const membros=partes[i];const chaveEstavel=createHash("sha256").update(`sucessora:${atual.id}:${atual.versao}:${i}`).digest("hex");
        const empresarial=escolherAtributos(membros);
        const payload:EntidadePlano={chaveEstavel,membros,nomeDerivado:empresarial?(empresarial.razaoSocial||empresarial.nomeRegistrado):normalizarPreview(membros[0].nomePreview).derivado,
          ...(empresarial?{empresarial}:{}),regra:"SEPARACAO_HUMANA",motivos:["SUCESSORA_DE_SEPARACAO","ATRIBUTO_REQUER_CONFERENCIA"],conflitos:[]};
        await tx.run("INSERT INTO curated.consolidacao_entidade(id,escopo,chave_estavel,execucao_id,payload_original_json,payload_atual_json,estado_tecnico,estado_revisao,versao,versao_humana) VALUES(?,?,?,?,?,?,'ATIVO','NAO_CONFERIDO',1,0)",[id,atual.escopo,chaveEstavel,run.id,JSON.stringify(payload),JSON.stringify(payload)]);
        for(const m of membros)await tx.run("INSERT INTO curated.consolidacao_vinculo(escopo,chave_origem,entidade_id,ativo) VALUES(?,?,?,1)",[atual.escopo,m.chave,id]);
        await historico(tx,run.id,id,"CRIAR_SUCESSORA",null,{...payload,predecessora:atual.id},input.ator,input.justificativa);sucessores.push(id);
      }
      const depois={...atual,estadoTecnico:"INATIVO",estadoRevisao:input.acao==="REJEITAR"?"REJEITADO":"CORRIGIDO",versao:atual.versao+1,versaoHumana:atual.versaoHumana+1,sucessores};
      await tx.run("UPDATE curated.consolidacao_entidade SET estado_tecnico='INATIVO',estado_revisao=?,versao=versao+1,versao_humana=versao_humana+1 WHERE id=? AND versao=?",[depois.estadoRevisao,atual.id,input.versao]);
      await historico(tx,run.id,atual.id,input.acao,atual,depois,input.ator,input.justificativa);return depois;
    }
    let payload: EntidadePlano = {chaveEstavel:atual.chaveEstavel,membros:atual.membros,nomeDerivado:atual.nomeDerivado,regra:atual.regra,motivos:atual.motivos,conflitos:atual.conflitos,...(atual.candidatos?{candidatos:atual.candidatos}:{}),...(atual.empresarial?{empresarial:atual.empresarial}:{})};
    let estado = input.acao === "CONFIRMAR" ? "CONFIRMADO" : input.acao === "REJEITAR" ? "REJEITADO" : "CORRIGIDO";
    if (input.acao === "CORRIGIR") {
      if (!input.nomeDerivado?.trim() || input.nomeDerivado.length>255) erro("Nome derivado invalido.");
      payload={...payload,nomeDerivado:input.nomeDerivado.trim()};
    } else if (input.acao === "DESFAZER") {
      const ultima = await tx.get<Row>("SELECT TOP (1) acao,antes_json,depois_json FROM curated.consolidacao_historico WHERE entidade_id=? AND acao IN('CONFIRMAR','CORRIGIR','SEPARAR','REJEITAR','DESFAZER') AND ator IS NOT NULL ORDER BY seq DESC", [input.id]);
      if (!ultima?.antes_json) erro("Nao ha conferencia anterior para desfazer.");
      if(ultima.acao==="DESFAZER")erro("A ultima conferencia ja foi desfeita.");
      const antes=JSON.parse(String(ultima.antes_json)) as EntidadeConsolidada;
      const sucessores=(JSON.parse(String(ultima.depois_json)) as {sucessores?:string[]}).sucessores??[];
      for(const id of sucessores){
        const filho=await obterEntidade(tx,id);
        if(!filho||filho.versao!==1||filho.versaoHumana!==0||filho.estadoTecnico!=="ATIVO")erro("Sucessora alterada; resolver dependencias antes de desfazer.");
        await tx.run("UPDATE curated.consolidacao_vinculo SET ativo=0 WHERE entidade_id=?",[id]);
        await tx.run("UPDATE curated.consolidacao_entidade SET estado_tecnico='INATIVO',versao=versao+1 WHERE id=?",[id]);
        await historico(tx,run.id,id,"REVERTER_SUCESSORA",filho,{...filho,estadoTecnico:"INATIVO",versao:filho.versao+1},input.ator,input.justificativa);
      }
      if(sucessores.length){
        for(const m of antes.membros){
          const ocupado=await tx.get<Row>("SELECT entidade_id FROM curated.consolidacao_vinculo WHERE escopo=? AND chave_origem=? AND ativo=1",[antes.escopo,m.chave]);
          if(ocupado)erro("Vinculo posterior impede restaurar agrupamento.");
          await tx.run("UPDATE curated.consolidacao_vinculo SET ativo=1 WHERE escopo=? AND chave_origem=? AND entidade_id=?",[antes.escopo,m.chave,antes.id]);
        }
      }
      payload={chaveEstavel:antes.chaveEstavel,membros:antes.membros,nomeDerivado:antes.nomeDerivado,regra:antes.regra,motivos:antes.motivos,conflitos:antes.conflitos,...(antes.candidatos?{candidatos:antes.candidatos}:{}),...(antes.empresarial?{empresarial:antes.empresarial}:{})}; estado=antes.estadoRevisao;
    }
    const depois={...atual,...payload,estadoTecnico:"ATIVO",estadoRevisao:estado,versao:atual.versao+1,versaoHumana:atual.versaoHumana+1};
    await tx.run("UPDATE curated.consolidacao_entidade SET payload_atual_json=?,estado_tecnico='ATIVO',estado_revisao=?,versao=versao+1,versao_humana=versao_humana+1 WHERE id=? AND versao=?", [JSON.stringify(payload),estado,input.id,input.versao]);
    await historico(tx,run.id,input.id,input.acao,atual,depois,input.ator,input.justificativa); return depois;
  });
}

export async function listarHistoricoEntidade(p:PersistenceProvider,id:string){
  return p.all<{acao:string;ator:number|null;justificativa:string;criadoEm:string}>(`SELECT acao,ator,justificativa,CONVERT(varchar(33),criado_em,126) criadoEm
    FROM curated.consolidacao_historico WHERE entidade_id=? ORDER BY seq DESC`,[id]);
}
