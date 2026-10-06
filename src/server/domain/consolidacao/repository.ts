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
export type ExecucaoConsolidacao = { id: string; estado: string; checkpoint: number; manifesto: ManifestoConsolidacao; decisoesHumanas?: number };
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
  return { id: String(r.id).toLowerCase(), estado: String(r.estado), checkpoint: Number(r.checkpoint), manifesto: JSON.parse(String(r.manifesto_json)),
    ...(r.decisoes_humanas !== undefined ? { decisoesHumanas: Number(r.decisoes_humanas) } : {}) };
}
function entidade(r: Row): EntidadeConsolidada {
  return { ...JSON.parse(String(r.payload_atual_json)), id: String(r.id).toLowerCase(), execucaoId: String(r.execucao_id).toLowerCase(), escopo: String(r.escopo),
    estadoTecnico: String(r.estado_tecnico), estadoRevisao: String(r.estado_revisao), versao: Number(r.versao), versaoHumana: Number(r.versao_humana) };
}
async function lock(tx: PersistenceProvider, escopo: string): Promise<void> {
  const r = await tx.get<{ resultado: number }>(`DECLARE @r INT; EXEC @r = sys.sp_getapplock @Resource=?, @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=10000; SELECT @r AS resultado;`, [`consolidacao:${escopo}`]);
  if (!r || r.resultado < 0) erro("Outra operacao de consolidacao esta em andamento.");
}
async function historico(tx: PersistenceProvider, run: string, id: string | null, acao: string, antes: unknown, depois: unknown, ator: number | null = null, justificativa = "Operacao tecnica automatica", chave?: string): Promise<void> {
  const valores = [id, run, acao, ator, justificativa, antes === null ? null : JSON.stringify(antes), JSON.stringify(depois)];
  // A coluna so existe a partir da 0012; atos tecnicos nao a usam.
  if (chave) await tx.run(`INSERT INTO curated.consolidacao_historico(entidade_id,execucao_id,acao,ator,justificativa,antes_json,depois_json,chave_idempotencia) VALUES(?,?,?,?,?,?,?,?)`, [...valores, chave]);
  else await tx.run(`INSERT INTO curated.consolidacao_historico(entidade_id,execucao_id,acao,ator,justificativa,antes_json,depois_json) VALUES(?,?,?,?,?,?,?)`, valores);
}
export async function obterExecucao(p: PersistenceProvider, id: string): Promise<ExecucaoConsolidacao | null> {
  const r = await p.get<Row>(`SELECT ${RUN_COLS} FROM curated.consolidacao_execucao WHERE id=?`, [id]); return r ? execucao(r) : null;
}
export async function listarExecucoes(p: PersistenceProvider): Promise<ExecucaoConsolidacao[]> {
  return (await p.all<Row>(`SELECT TOP (100) ${RUN_COLS},(SELECT COUNT(*) FROM curated.consolidacao_historico h WHERE h.execucao_id=e.id AND h.ator IS NOT NULL) decisoes_humanas
    FROM curated.consolidacao_execucao e ORDER BY criado_em DESC,id`)).map(execucao);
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
  // Padrao: excluidas fora da lista. EXCLUIDO mostra somente as excluidas logicamente.
  const filtro=`execucao_id=? AND ((?='EXCLUIDO' AND estado_tecnico='EXCLUIDA') OR (?<>'EXCLUIDO' AND estado_tecnico<>'EXCLUIDA' AND (?='' OR estado_revisao=?))) AND (?='' OR
    JSON_VALUE(payload_atual_json,'$.nomeDerivado') LIKE ? ESCAPE '\\' OR
    JSON_VALUE(payload_atual_json,'$.empresarial.cnpjCanonico') LIKE ? ESCAPE '\\' OR
    JSON_VALUE(payload_atual_json,'$.empresarial.razaoSocial') LIKE ? ESCAPE '\\' OR
    JSON_VALUE(payload_atual_json,'$.empresarial.nomeRegistrado') LIKE ? ESCAPE '\\')`;
  const valores=[runId,estado,estado,estado,estado,termo,busca,busca,busca,busca];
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
/** Pilha por entidade: decisao nova empilha e invalida o refazer; DESFAZER/REFAZER movem o topo entre as pilhas. */
export function pilhaDecisoes<T extends {acao:string}>(linhas:T[]):{feitas:T[];desfeitas:T[]} {
  const feitas:T[]=[];const desfeitas:T[]=[];
  for(const l of linhas){
    if(l.acao==="DESFAZER"){const d=feitas.pop();if(d)desfeitas.push(d);}
    else if(l.acao==="REFAZER"){const r=desfeitas.pop();if(r)feitas.push(r);}
    else{feitas.push(l);desfeitas.length=0;}
  }
  return {feitas,desfeitas};
}
// Decisoes em ordem de seq; vale a pilha vigente de cada entidade apos DESFAZER/REFAZER.
export function paresRecusadosPorPessoas(decisoes:DecisaoHumana[]):Set<string> {
  const porEntidade=new Map<string,DecisaoHumana[]>();
  for(const d of decisoes){const l=porEntidade.get(d.entidadeId)??[];l.push(d);porEntidade.set(d.entidadeId,l);}
  const pares=new Set<string>();
  for(const linhas of porEntidade.values())for(const d of pilhaDecisoes(linhas).feitas){
    if(d.acao!=="SEPARAR"&&d.acao!=="REJEITAR")continue;
    for(let i=0;i<d.particoes.length;i++)for(let j=i+1;j<d.particoes.length;j++)for(const a of d.particoes[i])for(const b of d.particoes[j])pares.add(par(a,b));
  }
  return pares;
}
// Chave de ligacao e codPessoa: vale entre escopos e cortes, que mudam a chave de origem.
async function carregarParesRecusados(tx:PersistenceProvider):Promise<Set<string>> {
  const linhas=await tx.all<Row>(`SELECT entidade_id,acao,depois_json FROM curated.consolidacao_historico
    WHERE ator IS NOT NULL AND entidade_id IS NOT NULL AND acao IN(${ACOES_PILHA.map(a=>`'${a}'`).join(",")}) ORDER BY seq`);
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
export async function reverterExecucao(p: PersistenceProvider,id: string,motivo = "Reversao tecnica solicitada",opcoes:{comDecisoes?:boolean;ator?:number|null}={}): Promise<ExecucaoConsolidacao> {
  return comExecucao(p,id,async(tx,run) => {
    if (run.estado === "REVERTIDA") return run;
    const humanas = Number((await tx.get<{n:number}>("SELECT COUNT(*) n FROM curated.consolidacao_historico WHERE execucao_id=? AND ator IS NOT NULL", [id]))?.n ?? 0);
    const conferida = await tx.get<Row>("SELECT TOP (1) id FROM curated.consolidacao_entidade WHERE execucao_id=? AND versao_humana>0", [id]);
    // Padrao conservador: decisao humana posterior impede reversao. A variante explicita (ADR-024) preserva
    // historico e memoria negativa; so desativa vinculos e entidades.
    if ((conferida || humanas > 0) && !opcoes.comDecisoes) erro("Conferencia humana posterior impede reversao automatica.");
    await tx.run("UPDATE curated.consolidacao_vinculo SET ativo=0 WHERE entidade_id IN(SELECT id FROM curated.consolidacao_entidade WHERE execucao_id=?)", [id]);
    await tx.run("UPDATE curated.consolidacao_entidade SET estado_tecnico=CASE WHEN estado_tecnico='EXCLUIDA' THEN estado_tecnico ELSE 'INATIVO' END,versao=versao+1 WHERE execucao_id=?", [id]);
    await tx.run("UPDATE curated.consolidacao_execucao SET estado='REVERTIDA',atualizado_em=SYSUTCDATETIME() WHERE id=?", [id]);
    const depois={...run,estado:"REVERTIDA",decisoesHumanasPreservadas:humanas,comDecisoes:Boolean(opcoes.comDecisoes)};
    await historico(tx,id,null,"REVERTER",run,depois,opcoes.ator??null,motivo); return depois;
  });
}

// ---------------------------------------------------------------------------
// Atos humanos sobre a consolidacao (ADR-023 e ADR-024)
// ---------------------------------------------------------------------------

/** Decisoes que entram na pilha da entidade. DESFAZER/REFAZER movem itens entre as pilhas. */
export const DECISOES_HUMANAS = ["CONFIRMAR","CORRIGIR","SEPARAR","REJEITAR","UNIR","UNIR_ORIGEM","EXCLUIR","RESTAURAR"] as const;
const ACOES_PILHA = [...DECISOES_HUMANAS,"DESFAZER","REFAZER"];
export const JUSTIFICATIVA_MINIMA = 10;
export const JUSTIFICATIVA_MINIMA_DESTRUTIVA = 20;
type LinhaPilha = {seq:number;acao:string;antes:Record<string,unknown>|null;depois:Record<string,unknown>};
export type AtoHumano = {ator:number;justificativa:string;chaveIdempotencia?:string};
export type ResultadoAto = EntidadeConsolidada & {repetida?:boolean;alertas?:string[]};

const payloadDe=(e:EntidadePlano):EntidadePlano=>({chaveEstavel:e.chaveEstavel,membros:e.membros,nomeDerivado:e.nomeDerivado,regra:e.regra,motivos:e.motivos,conflitos:e.conflitos,
  ...(e.candidatos?{candidatos:e.candidatos}:{}),...(e.empresarial?{empresarial:e.empresarial}:{})});

async function pilhaDe(tx:PersistenceProvider,id:string){
  const linhas=await tx.all<Row>(`SELECT seq,acao,antes_json,depois_json FROM curated.consolidacao_historico
    WHERE entidade_id=? AND ator IS NOT NULL AND acao IN(${ACOES_PILHA.map(a=>`'${a}'`).join(",")}) ORDER BY seq`,[id]);
  return pilhaDecisoes(linhas.map(l=>({seq:Number(l.seq),acao:String(l.acao),antes:l.antes_json?JSON.parse(String(l.antes_json)):null,depois:JSON.parse(String(l.depois_json))} as LinhaPilha)));
}
async function exigirEntidade(tx:PersistenceProvider,id:string):Promise<EntidadeConsolidada>{
  const e=await obterEntidade(tx,id); if(!e) erro("Entidade nao encontrada."); return e;
}
async function gravarEstado(tx:PersistenceProvider,e:EntidadeConsolidada,payload:EntidadePlano,estadoTecnico:string,estadoRevisao:string,humano=true):Promise<EntidadeConsolidada>{
  await tx.run(`UPDATE curated.consolidacao_entidade SET payload_atual_json=?,estado_tecnico=?,estado_revisao=?,versao=versao+1,versao_humana=versao_humana+? WHERE id=? AND versao=?`,
    [JSON.stringify(payload),estadoTecnico,estadoRevisao,humano?1:0,e.id,e.versao]);
  return {...e,...payload,estadoTecnico,estadoRevisao,versao:e.versao+1,versaoHumana:e.versaoHumana+(humano?1:0)};
}
async function desativarVinculos(tx:PersistenceProvider,id:string){
  await tx.run("UPDATE curated.consolidacao_vinculo SET ativo=0 WHERE entidade_id=? AND ativo=1",[id]);
}
async function ativarVinculos(tx:PersistenceProvider,e:{id:string;escopo:string;membros:RegistroOrigem[]}){
  for(const m of e.membros){
    const ocupado=await tx.get<Row>("SELECT entidade_id FROM curated.consolidacao_vinculo WHERE escopo=? AND chave_origem=? AND ativo=1",[e.escopo,m.chave]);
    if(ocupado){ if(String(ocupado.entidade_id).toLowerCase()===e.id)continue; erro("Membro ja vinculado a outra entidade ativa; resolva essa entidade antes."); }
    await tx.run("IF EXISTS(SELECT 1 FROM curated.consolidacao_vinculo WHERE escopo=? AND chave_origem=? AND entidade_id=?) UPDATE curated.consolidacao_vinculo SET ativo=1 WHERE escopo=? AND chave_origem=? AND entidade_id=? ELSE INSERT INTO curated.consolidacao_vinculo(escopo,chave_origem,entidade_id,ativo) VALUES(?,?,?,1)",
      [e.escopo,m.chave,e.id,e.escopo,m.chave,e.id,e.escopo,m.chave,e.id]);
  }
}
/** Pilha vazia = nenhuma decisao humana vigente sobre a entidade. */
async function intocada(tx:PersistenceProvider,id:string){ return (await pilhaDe(tx,id)).feitas.length===0; }

/**
 * Moldura comum: valida ator/justificativa, trava o escopo, aplica idempotencia por chave e controle otimista.
 * A chave so e gravada na linha principal do ato; reenvio com a mesma chave devolve o estado atual.
 */
async function atoHumano(p:PersistenceProvider,entidadeId:string,ato:AtoHumano,acao:string,minimo:number,
  work:(tx:PersistenceProvider,run:ExecucaoConsolidacao)=>Promise<ResultadoAto>):Promise<ResultadoAto>{
  if(!Number.isInteger(ato.ator)||ato.ator<1)erro("Ator obrigatorio.");
  if((ato.justificativa??"").trim().length<minimo||ato.justificativa.length>2000)erro(`Justificativa obrigatoria com ao menos ${minimo} caracteres.`);
  if(ato.chaveIdempotencia!==undefined&&!/^[A-Za-z0-9-]{8,80}$/.test(ato.chaveIdempotencia))erro("Chave de idempotencia invalida.");
  const inicial=await obterEntidade(p,entidadeId); if(!inicial) erro("Entidade nao encontrada.");
  return comExecucao(p,inicial.execucaoId,async(tx,run)=>{
    if(ato.chaveIdempotencia){
      const anterior=await tx.get<Row>("SELECT acao,entidade_id FROM curated.consolidacao_historico WHERE chave_idempotencia=?",[ato.chaveIdempotencia]);
      if(anterior){
        if(String(anterior.acao)!==acao)erro("Chave de idempotencia ja usada para outro ato.");
        return {...await exigirEntidade(tx,String(anterior.entidade_id).toLowerCase()),repetida:true};
      }
    }
    if(run.estado!=="CONCLUIDA")erro("Somente resultados de execucao concluida podem ser conferidos.");
    return work(tx,run);
  });
}
function exigirVersao(e:EntidadeConsolidada,versao:number){ if(e.versao!==versao)erro("Versao divergente; recarregue a entidade."); }

export type ConferirEntidadeInput = { id: string; versao: number; acao: "CONFIRMAR"|"CORRIGIR"|"SEPARAR"|"REJEITAR"|"DESFAZER"; justificativa: string; ator: number;
  nomeDerivado?: string; membrosSeparar?: string[]; sobrevivente?: string; chaveIdempotencia?: string };
export async function conferirEntidade(p: PersistenceProvider,input: ConferirEntidadeInput): Promise<ResultadoAto> {
  if(input.acao==="DESFAZER")return desfazerDecisao(p,input);
  return atoHumano(p,input.id,input,input.acao,JUSTIFICATIVA_MINIMA,async(tx,run)=>{
    const atual=await exigirEntidade(tx,input.id); exigirVersao(atual,input.versao);
    if(atual.estadoTecnico!=="ATIVO")erro("Somente entidade ativa pode ser conferida.");
    if(input.acao==="SEPARAR"||(input.acao==="REJEITAR"&&atual.membros.length>1)){
      const selecionados=input.acao==="REJEITAR"?atual.membros.map(m=>m.chave):input.membrosSeparar??[];
      if(atual.membros.length<2||!selecionados.length||new Set(selecionados).size!==selecionados.length||selecionados.some(k=>!atual.membros.some(m=>m.chave===k)))erro("Selecao de separacao invalida.");
      if(input.acao==="SEPARAR"&&selecionados.length===atual.membros.length)erro("Selecione um subconjunto; para desfazer a fusao inteira use Rejeitar.");
      const partes=atual.membros.filter(m=>selecionados.includes(m.chave)).map(m=>[m]);
      const restantes=atual.membros.filter(m=>!selecionados.includes(m.chave));if(restantes.length)partes.push(restantes);
      await desativarVinculos(tx,atual.id);
      const sucessores:string[]=[];
      for(let i=0;i<partes.length;i++){
        const id=randomUUID();const membros=partes[i];const chaveEstavel=createHash("sha256").update(`sucessora:${atual.id}:${atual.versao}:${i}`).digest("hex");
        const empresarial=escolherAtributos(membros);
        const payload:EntidadePlano={chaveEstavel,membros,nomeDerivado:empresarial?(empresarial.razaoSocial||empresarial.nomeRegistrado):normalizarPreview(membros[0].nomePreview).derivado,
          ...(empresarial?{empresarial}:{}),regra:"SEPARACAO_HUMANA",motivos:["SUCESSORA_DE_SEPARACAO","ATRIBUTO_REQUER_CONFERENCIA"],conflitos:[]};
        await tx.run("INSERT INTO curated.consolidacao_entidade(id,escopo,chave_estavel,execucao_id,payload_original_json,payload_atual_json,estado_tecnico,estado_revisao,versao,versao_humana) VALUES(?,?,?,?,?,?,'ATIVO','NAO_CONFERIDO',1,0)",[id,atual.escopo,chaveEstavel,run.id,JSON.stringify(payload),JSON.stringify(payload)]);
        await ativarVinculos(tx,{id,escopo:atual.escopo,membros});
        await historico(tx,run.id,id,"CRIAR_SUCESSORA",null,{...payload,predecessora:atual.id},input.ator,input.justificativa);sucessores.push(id);
      }
      const depois=await gravarEstado(tx,atual,payloadDe(atual),"INATIVO",input.acao==="REJEITAR"?"REJEITADO":"SEPARADO");
      await historico(tx,run.id,atual.id,input.acao,atual,{...depois,sucessores},input.ator,input.justificativa,input.chaveIdempotencia);
      return depois;
    }
    let payload=payloadDe(atual);
    const estado = input.acao === "CONFIRMAR" ? "CONFIRMADO" : input.acao === "REJEITAR" ? "REJEITADO" : "CORRIGIDO";
    if (input.acao === "CORRIGIR") {
      if(!input.nomeDerivado?.trim()&&!input.sobrevivente)erro("Informe o nome derivado ou o membro sobrevivente.");
      if(input.nomeDerivado!==undefined&&(!input.nomeDerivado.trim()||input.nomeDerivado.length>255))erro("Nome derivado invalido.");
      if(input.sobrevivente){
        // Corrige o atributo derivado escolhendo outro membro como fonte; originais e alternativos ficam preservados.
        if(!atual.empresarial||!atual.membros.some(m=>m.chave===input.sobrevivente))erro("Sobrevivente fora da entidade ou sem dados integrais.");
        const empresarial=escolherAtributos(atual.membros,input.sobrevivente)!;
        payload={...payload,empresarial,nomeDerivado:empresarial.razaoSocial||empresarial.nomeRegistrado};
      }
      if(input.nomeDerivado?.trim())payload={...payload,nomeDerivado:input.nomeDerivado.trim()};
    }
    const depois=await gravarEstado(tx,atual,payload,"ATIVO",estado);
    await historico(tx,run.id,atual.id,input.acao,atual,depois,input.ator,input.justificativa,input.chaveIdempotencia);
    return depois;
  });
}

export type UnirInput = AtoHumano & { ids: string[]; versoes: number[]; forcarSobreRecusa?: boolean };
/**
 * Consolidacao manual: 2+ entidades ativas do mesmo run viram uma sucessora. A uniao humana NAO vira
 * evidencia positiva para o robo em outro corte; so a memoria negativa atravessa escopos.
 */
export async function unirEntidades(p:PersistenceProvider,input:UnirInput):Promise<ResultadoAto>{
  if(input.ids.length<2||input.ids.length>50||new Set(input.ids).size!==input.ids.length||input.versoes.length!==input.ids.length)erro("Selecione de 2 a 50 entidades distintas.");
  const forcar=Boolean(input.forcarSobreRecusa);
  return atoHumano(p,input.ids[0],input,"UNIR",forcar?JUSTIFICATIVA_MINIMA_DESTRUTIVA:JUSTIFICATIVA_MINIMA,async(tx,run)=>{
    const origens:EntidadeConsolidada[]=[];
    for(let i=0;i<input.ids.length;i++){
      const e=await exigirEntidade(tx,input.ids[i]);exigirVersao(e,input.versoes[i]);
      if(e.execucaoId!==run.id||e.estadoTecnico!=="ATIVO")erro("Somente entidades ativas da mesma execucao podem ser unidas.");
      origens.push(e);
    }
    const membros=origens.flatMap(e=>e.membros);
    const recusados=await carregarParesRecusados(tx);
    let sobreRecusa=false;
    for(let i=0;i<membros.length;i++)for(let j=i+1;j<membros.length;j++)if(recusados.has(par(membros[i].codPessoa,membros[j].codPessoa)))sobreRecusa=true;
    if(sobreRecusa&&!forcar)erro("Ha par ja separado ou rejeitado por pessoa; confirme explicitamente a uniao sobre a recusa.");
    const cnpjs=new Set(membros.map(m=>m.empresarial?.cnpjCanonico??"").filter(Boolean));
    const alertas=[...(cnpjs.size>1?["CNPJS_DISTINTOS_CONFIRME_MESMA_EMPRESA"]:[]),...(sobreRecusa?["UNIAO_SOBRE_RECUSA_HUMANA"]:[])];
    const ids=origens.map(e=>e.id).sort();
    const id=randomUUID();
    const empresarial=membros.every(m=>m.empresarial)?escolherAtributos(membros):undefined;
    const payload:EntidadePlano={chaveEstavel:createHash("sha256").update(`uniao:${ids.join(",")}:${origens.map(e=>e.versao).join(",")}`).digest("hex"),membros,
      nomeDerivado:empresarial?(empresarial.razaoSocial||empresarial.nomeRegistrado):origens[0].nomeDerivado,...(empresarial?{empresarial}:{}),
      regra:"UNIAO_HUMANA",motivos:["UNIAO_HUMANA","ORIGINAIS_E_ALTERNATIVOS_PRESERVADOS"],conflitos:alertas};
    const antes=[];
    for(const e of origens){
      await desativarVinculos(tx,e.id);
      const depois=await gravarEstado(tx,e,payloadDe(e),"INATIVO","UNIDO");
      await historico(tx,run.id,e.id,"UNIR_ORIGEM",e,{...depois,sucessora:id},input.ator,input.justificativa);
      antes.push(e);
    }
    await tx.run("INSERT INTO curated.consolidacao_entidade(id,escopo,chave_estavel,execucao_id,payload_original_json,payload_atual_json,estado_tecnico,estado_revisao,versao,versao_humana) VALUES(?,?,?,?,?,?,'ATIVO','UNIDO',1,1)",
      [id,origens[0].escopo,payload.chaveEstavel,run.id,JSON.stringify(payload),JSON.stringify(payload)]);
    await ativarVinculos(tx,{id,escopo:origens[0].escopo,membros});
    const criada=await exigirEntidade(tx,id);
    await historico(tx,run.id,id,"UNIR",{predecessoras:antes},{...criada,predecessoras:ids,forcarSobreRecusa:sobreRecusa,alertas},input.ator,input.justificativa,input.chaveIdempotencia);
    return {...criada,alertas};
  });
}

export type AtoSobreEntidade = AtoHumano & { id: string; versao: number };
/** Exclusao LOGICA: entidade sai das listas e os vinculos ficam inativos. Nada e apagado. */
export async function excluirEntidade(p:PersistenceProvider,input:AtoSobreEntidade):Promise<ResultadoAto>{
  return atoHumano(p,input.id,input,"EXCLUIR",JUSTIFICATIVA_MINIMA_DESTRUTIVA,async(tx,run)=>{
    const atual=await exigirEntidade(tx,input.id);exigirVersao(atual,input.versao);
    if(atual.estadoTecnico!=="ATIVO")erro("Somente entidade ativa pode ser excluida.");
    await desativarVinculos(tx,atual.id);
    const depois=await gravarEstado(tx,atual,payloadDe(atual),"EXCLUIDA",atual.estadoRevisao);
    await historico(tx,run.id,atual.id,"EXCLUIR",atual,depois,input.ator,input.justificativa,input.chaveIdempotencia);
    return depois;
  });
}
export async function restaurarEntidade(p:PersistenceProvider,input:AtoSobreEntidade):Promise<ResultadoAto>{
  return atoHumano(p,input.id,input,"RESTAURAR",JUSTIFICATIVA_MINIMA,async(tx,run)=>{
    const atual=await exigirEntidade(tx,input.id);exigirVersao(atual,input.versao);
    if(atual.estadoTecnico!=="EXCLUIDA")erro("Somente entidade excluida pode ser restaurada.");
    await ativarVinculos(tx,atual);
    const depois=await gravarEstado(tx,atual,payloadDe(atual),"ATIVO",atual.estadoRevisao);
    await historico(tx,run.id,atual.id,"RESTAURAR",atual,depois,input.ator,input.justificativa,input.chaveIdempotencia);
    return depois;
  });
}

/** Qual decisao DESFAZER/REFAZER atingiria agora (para a interface mostrar antes de agir). */
export async function proximasDecisoes(p:PersistenceProvider,id:string){
  const pilha=await pilhaDe(p,id);const d=pilha.feitas.at(-1),r=pilha.desfeitas.at(-1);
  return {desfazer:d?{seq:d.seq,acao:d.acao}:null,refazer:r?{seq:r.seq,acao:r.acao}:null};
}

const snapshotEstado=(s:Record<string,unknown>)=>({payload:payloadDe(s as unknown as EntidadePlano),estadoTecnico:String(s.estadoTecnico),estadoRevisao:String(s.estadoRevisao)});

/**
 * DESFAZER retira a decisao do topo da pilha da entidade e a guarda para REFAZER. Atos que criaram ou
 * inativaram outras entidades so voltam se essas entidades nao tiverem decisao humana vigente.
 */
export async function desfazerDecisao(p:PersistenceProvider,input:AtoSobreEntidade):Promise<ResultadoAto>{
  return atoHumano(p,input.id,input,"DESFAZER",JUSTIFICATIVA_MINIMA,async(tx,run)=>{
    const atual=await exigirEntidade(tx,input.id);exigirVersao(atual,input.versao);
    const topo=(await pilhaDe(tx,atual.id)).feitas.at(-1);
    if(!topo)erro("Nao ha decisao humana vigente para desfazer.");
    if(topo.acao==="UNIR_ORIGEM")erro("Esta entidade foi unida a outra; desfaca a uniao na entidade resultante.");
    const antes=topo.antes as Record<string,unknown>;
    let depois:EntidadeConsolidada;
    if(topo.acao==="UNIR"){
      if(atual.estadoTecnico!=="ATIVO")erro("Uniao ja inativa.");
      const predecessoras=(antes.predecessoras as Array<Record<string,unknown>>);
      await desativarVinculos(tx,atual.id);
      depois=await gravarEstado(tx,atual,payloadDe(atual),"INATIVO",atual.estadoRevisao);
      for(const anterior of predecessoras){
        const e=await exigirEntidade(tx,String(anterior.id));
        const pe=(await pilhaDe(tx,e.id)).feitas.at(-1);
        if(e.estadoTecnico!=="INATIVO"||pe?.acao!=="UNIR_ORIGEM"||(pe.depois as {sucessora?:string}).sucessora!==atual.id)erro("Entidade de origem alterada; resolver dependencias antes de desfazer.");
        await ativarVinculos(tx,e);
        const s=snapshotEstado(anterior);
        const restaurada=await gravarEstado(tx,e,s.payload,"ATIVO",s.estadoRevisao);
        await historico(tx,run.id,e.id,"DESFAZER",e,{...restaurada,desfeita:pe.seq,acaoDesfeita:pe.acao,pelaEntidade:atual.id},input.ator,input.justificativa);
      }
    }else if(Array.isArray((topo.depois as {sucessores?:string[]}).sucessores)&&(topo.depois as {sucessores:string[]}).sucessores.length){
      for(const id of (topo.depois as {sucessores:string[]}).sucessores){
        const filho=await exigirEntidade(tx,id);
        if(filho.estadoTecnico!=="ATIVO"||!(await intocada(tx,id)))erro("Sucessora alterada; resolver dependencias antes de desfazer.");
        await desativarVinculos(tx,id);
        const inativo=await gravarEstado(tx,filho,payloadDe(filho),"INATIVO",filho.estadoRevisao,false);
        await historico(tx,run.id,id,"REVERTER_SUCESSORA",filho,inativo,input.ator,input.justificativa);
      }
      await ativarVinculos(tx,atual);
      const s=snapshotEstado(antes);
      depois=await gravarEstado(tx,atual,s.payload,"ATIVO",s.estadoRevisao);
    }else{
      const s=snapshotEstado(antes);
      if(s.estadoTecnico==="ATIVO"&&atual.estadoTecnico!=="ATIVO")await ativarVinculos(tx,atual);
      if(s.estadoTecnico!=="ATIVO"&&atual.estadoTecnico==="ATIVO")await desativarVinculos(tx,atual.id);
      depois=await gravarEstado(tx,atual,s.payload,s.estadoTecnico,s.estadoRevisao);
    }
    await historico(tx,run.id,atual.id,"DESFAZER",atual,{...depois,desfeita:topo.seq,acaoDesfeita:topo.acao},input.ator,input.justificativa,input.chaveIdempotencia);
    return depois;
  });
}

/** REFAZER reaplica a ultima decisao desfeita; qualquer decisao nova na entidade invalida a pilha de refazer. */
export async function refazerDecisao(p:PersistenceProvider,input:AtoSobreEntidade):Promise<ResultadoAto>{
  return atoHumano(p,input.id,input,"REFAZER",JUSTIFICATIVA_MINIMA,async(tx,run)=>{
    const atual=await exigirEntidade(tx,input.id);exigirVersao(atual,input.versao);
    const topo=(await pilhaDe(tx,atual.id)).desfeitas.at(-1);
    if(!topo)erro("Nao ha decisao desfeita para refazer.");
    const final=topo.depois as Record<string,unknown>;
    let depois:EntidadeConsolidada;
    if(topo.acao==="UNIR"){
      if(atual.estadoTecnico!=="INATIVO")erro("Uniao ja ativa.");
      const ids=(final.predecessoras as string[]);
      if(!final.forcarSobreRecusa){
        const recusados=await carregarParesRecusados(tx);const membros=atual.membros;
        for(let i=0;i<membros.length;i++)for(let j=i+1;j<membros.length;j++)if(recusados.has(par(membros[i].codPessoa,membros[j].codPessoa)))erro("Par separado ou rejeitado por pessoa depois do desfazer; una novamente de forma explicita.");
      }
      for(const id of ids){
        const e=await exigirEntidade(tx,id);
        const pe=(await pilhaDe(tx,id)).desfeitas.at(-1);
        if(e.estadoTecnico!=="ATIVO"||pe?.acao!=="UNIR_ORIGEM"||(pe.depois as {sucessora?:string}).sucessora!==atual.id)erro("Entidade de origem recebeu decisao nova; refazer invalidado.");
        await desativarVinculos(tx,id);
        const inativa=await gravarEstado(tx,e,payloadDe(e),"INATIVO","UNIDO");
        await historico(tx,run.id,id,"REFAZER",e,{...inativa,refeita:pe.seq,acaoRefeita:pe.acao,pelaEntidade:atual.id},input.ator,input.justificativa);
      }
      await ativarVinculos(tx,atual);
      depois=await gravarEstado(tx,atual,payloadDe(atual),"ATIVO",atual.estadoRevisao);
    }else if(Array.isArray((final as {sucessores?:string[]}).sucessores)&&(final as {sucessores:string[]}).sucessores.length){
      if(atual.estadoTecnico!=="ATIVO")erro("Entidade precisa estar ativa para refazer a separacao.");
      await desativarVinculos(tx,atual.id);
      for(const id of (final as {sucessores:string[]}).sucessores){
        const filho=await exigirEntidade(tx,id);
        if(filho.estadoTecnico!=="INATIVO"||!(await intocada(tx,id)))erro("Sucessora alterada; refazer invalidado.");
        await ativarVinculos(tx,filho);
        const ativo=await gravarEstado(tx,filho,payloadDe(filho),"ATIVO",filho.estadoRevisao,false);
        await historico(tx,run.id,id,"REATIVAR_SUCESSORA",filho,ativo,input.ator,input.justificativa);
      }
      const s=snapshotEstado(final);
      depois=await gravarEstado(tx,atual,s.payload,"INATIVO",s.estadoRevisao);
    }else{
      const s=snapshotEstado(final);
      if(s.estadoTecnico==="ATIVO"&&atual.estadoTecnico!=="ATIVO")await ativarVinculos(tx,atual);
      if(s.estadoTecnico!=="ATIVO"&&atual.estadoTecnico==="ATIVO")await desativarVinculos(tx,atual.id);
      depois=await gravarEstado(tx,atual,s.payload,s.estadoTecnico,s.estadoRevisao);
    }
    await historico(tx,run.id,atual.id,"REFAZER",atual,{...depois,refeita:topo.seq,acaoRefeita:topo.acao},input.ator,input.justificativa,input.chaveIdempotencia);
    return depois;
  });
}

export async function listarHistoricoEntidade(p:PersistenceProvider,id:string){
  return p.all<{acao:string;ator:number|null;atorUsername:string|null;justificativa:string;criadoEm:string}>(`SELECT h.acao,h.ator,pr.username atorUsername,h.justificativa,CONVERT(varchar(33),h.criado_em,126) criadoEm
    FROM curated.consolidacao_historico h LEFT JOIN app.curadoria_principal pr ON pr.user_id=h.ator WHERE h.entidade_id=? ORDER BY h.seq DESC`,[id]);
}
