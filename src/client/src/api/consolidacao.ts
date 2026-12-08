import {api} from "./client";
export type Execucao={id:string;estado:string;checkpoint:number;decisoesHumanas?:number;manifesto:{snapshotId:string;dataCorteDados:string;coletadoEm:string;versaoRegras:string;totalEntidades:number;metricas:Record<string,number|Record<string,number>>}};
export type ResumoEntidade={id:string;versao:number;estadoTecnico:string;estadoHumano:string;nome:string;regra:string;membros:number;conflitos:string[];
  cnpj:string|null;dadosIntegrais:boolean;razaoSocial:string|null;nomeRegistrado:string|null};
export type Membro={chave:string;rotulo:string;nome:string;origemMatch:string;qualidade:string;temCnpj:boolean;cnpjValido:boolean;cnpj:string|null;cnpjOriginal:string|null;dadosIntegrais:boolean;razaoSocial:string|null;sobrevivente:boolean};
export type Decisao={seq:number;acao:string}|null;
export type Ficha={entidade:Omit<ResumoEntidade,"membros">&{membros:Membro[];motivos:string[];nomeFantasia:null;cnpjOriginal:string|null;nomesAlternativos:string[];
  proveniencia:Record<string,string>|null;politicaSobrevivencia:string|null};proximas:{desfazer:Decisao;refazer:Decisao};
  historico:Array<{acao:string;ator:number|null;atorUsername:string|null;justificativa:string;criadoEm:string}>};
export type Desfecho={ok:true;id:string;versao:number;estadoTecnico:string;estadoHumano:string;repetida:boolean;alertas:string[]};
const BASE="/api/piloto/consolidacao";
const post=<T,>(url:string,corpo:unknown)=>api<T>(url,{method:"POST",body:JSON.stringify(corpo)});
/** Uma chave por clique: reenvio da mesma requisição devolve o mesmo desfecho. */
export const novaChave=()=>crypto.randomUUID();
export const execucoes=()=>api<{execucoes:Execucao[]}>(`${BASE}/execucoes`);
export const entidades=(runId:string,offset:number,termo="",estado="")=>post<{entidades:ResumoEntidade[];total:number}>(`${BASE}/buscar`,{runId,offset,termo,estado,limite:50});
export const ficha=(id:string)=>api<Ficha>(`${BASE}/entidades/${encodeURIComponent(id)}`);
export const conferir=(id:string,pedido:{versao:number;acao:string;justificativa:string;nomeDerivado?:string;membrosSeparar?:string[];sobrevivente?:string})=>
  post<Desfecho>(`${BASE}/entidades/${encodeURIComponent(id)}/conferencia`,{...pedido,chaveIdempotencia:novaChave()});
export const atoSimples=(id:string,ato:"desfazer"|"refazer"|"restaurar",versao:number,justificativa:string)=>
  post<Desfecho>(`${BASE}/entidades/${encodeURIComponent(id)}/${ato}`,{versao,justificativa,chaveIdempotencia:novaChave()});
export const excluir=(id:string,versao:number,justificativa:string,confirmacao:string)=>
  post<Desfecho>(`${BASE}/entidades/${encodeURIComponent(id)}/excluir`,{versao,justificativa,confirmacao,chaveIdempotencia:novaChave()});
export const unir=(itens:Array<{id:string;versao:number}>,justificativa:string,forcarSobreRecusa:boolean)=>
  post<Desfecho>(`${BASE}/unir`,{entidades:itens,justificativa,forcarSobreRecusa,chaveIdempotencia:novaChave()});
export const reverterExecucao=(id:string,justificativa:string,confirmacao:string,comDecisoes:boolean)=>
  post<{ok:true;id:string;estado:string}>(`${BASE}/execucoes/${encodeURIComponent(id)}/reverter`,{justificativa,confirmacao,comDecisoes});
