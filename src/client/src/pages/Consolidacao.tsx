import {useEffect,useState} from "react";
import * as dados from "../api/consolidacao";
import {obterSituacao} from "../api/curadoria";
import type {User} from "../types";
const rotulos:Record<string,string>={NAO_CONFERIDO:"Ainda não conferido",CONFIRMADO:"Confirmado por pessoa",CORRIGIDO:"Corrigido por pessoa",REJEITADO:"Rejeitado por pessoa"};
const data=(s:string)=>new Date(s).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"});
export function Consolidacao({user}:{user:User}){
  const [runs,setRuns]=useState<dados.Execucao[]>([]);const [runId,setRunId]=useState("");
  const [lista,setLista]=useState<dados.ResumoEntidade[]>([]);const [total,setTotal]=useState(0);const [offset,setOffset]=useState(0);
  const [ficha,setFicha]=useState<dados.Ficha|null>(null);
  const [erro,setErro]=useState("");const [busy,setBusy]=useState(false);const [podeConferir,setPodeConferir]=useState(false);
  const [termo,setTermo]=useState("");const [busca,setBusca]=useState("");const [filtro,setFiltro]=useState("");const [justificativa,setJustificativa]=useState("");const [nome,setNome]=useState("");const [selecionados,setSelecionados]=useState<string[]>([]);
  async function carregar(){setErro("");try{const r=await dados.execucoes();setRuns(r.execucoes);if(!runId&&r.execucoes[0])setRunId(r.execucoes[0].id);}catch(e){setErro((e as Error).message);}}
  useEffect(()=>{void carregar();void obterSituacao().then(r=>setPodeConferir(Boolean(r.sujeito?.usuarioId&&r.sujeito.capacidades.includes("curadoria.decisao.registrar")))).catch(()=>setPodeConferir(false));},[]);
  useEffect(()=>{let ativo=true;setFicha(null);if(!runId)return;
    setBusy(true);void dados.entidades(runId,offset,busca,filtro).then(r=>{if(ativo){setLista(r.entidades);setTotal(r.total);}}).catch(e=>{if(ativo)setErro(e.message);}).finally(()=>{if(ativo)setBusy(false);});
    return()=>{ativo=false;};},[runId,offset,busca,filtro]);
  async function abrir(id:string){setBusy(true);setErro("");setSelecionados([]);setNome("");setJustificativa("");try{setFicha(await dados.ficha(id));}catch(e){setErro((e as Error).message);}finally{setBusy(false);}}
  async function decidir(acao:string){if(!ficha)return;setBusy(true);setErro("");try{
    await dados.conferir(ficha.entidade.id,{versao:ficha.entidade.versao,acao,justificativa,
      ...(acao==="CORRIGIR"?{nomeDerivado:nome}:{}),...(acao==="SEPARAR"?{membrosSeparar:selecionados}:{})});
    setFicha(await dados.ficha(ficha.entidade.id));
    const r=await dados.entidades(runId,offset,busca,filtro);setLista(r.entidades);setTotal(r.total);
  }catch(e){setErro((e as Error).message);}finally{setBusy(false);}}
  const run=runs.find(r=>r.id===runId);const metricas=run?.manifesto.metricas;
  const visiveis=lista;
  return <div className="page-stack">
    <div className="page-title-row"><h1>Cadastros consolidados pelo robô</h1><button className="secondary-button" disabled={busy} onClick={()=>void carregar()}>Atualizar execuções</button></div>
    <div className="panel" role="note"><p>Consolidação técnica para conferência posterior. Sem efeito na certidão oficial.</p><p>Dados empresariais integrais estão disponíveis para contas ativas autenticadas quando presentes na fonte. O recorte histórico continua parcial. Fusões usam CNPJ completo válido e evidência nominal compatível; casos conflitantes permanecem separados.</p></div>
    {erro&&<div className="error-box" role="alert">{erro} {ficha&&<button className="secondary-button" onClick={()=>void abrir(ficha.entidade.id)}>Recarregar ficha</button>}</div>}
    <label>Execução<select value={runId} onChange={e=>{setRunId(e.target.value);setOffset(0);}}><option value="">Selecione</option>{runs.map(r=><option key={r.id} value={r.id}>{r.id.slice(0,8)} · {r.estado} · {r.checkpoint}/{r.manifesto.totalEntidades}</option>)}</select></label>
    {!runs.length&&!erro&&<p>Nenhuma execução materializada disponível.</p>}
    {run&&<div className="panel"><p>Fonte: {run.manifesto.snapshotId}</p><p>{run.manifesto.snapshotId.startsWith("INTPJ-")?"Estado observado na coleta":"Corte histórico"}: {data(run.manifesto.dataCorteDados)} · Coleta: {data(run.manifesto.coletadoEm)}</p>
      <p>Idade do corte: {Math.floor((Date.now()-Date.parse(run.manifesto.dataCorteDados))/86400000)} dias. Regra: {run.manifesto.versaoRegras}</p>
      <p>Lidos: {String(metricas?.lidos??"—")} · Elegíveis: {String(metricas?.elegiveis??"—")} · Excluídos: {String(metricas?.excluidos??"—")} · Entidades previstas: {run.manifesto.totalEntidades} · Fusões aplicadas: {String(metricas?.gruposAplicados??"—")} · Abstenções de fusão: {String(metricas?.abstencoesFusao??"—")}</p>
      <p>Precisão e recall: não avaliados; dependem de rótulos humanos independentes.</p></div>}
    {runId&&<><form onSubmit={e=>{e.preventDefault();setBusca(termo);setOffset(0);}}><label>Buscar nome ou CNPJ sem pontuação<input value={termo} maxLength={255} onChange={e=>setTermo(e.target.value)}/></label><button disabled={busy} type="submit">Buscar</button></form><label>Situação<select value={filtro} onChange={e=>{setFiltro(e.target.value);setOffset(0);}}><option value="">Todas</option>{Object.entries(rotulos).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <div className="panel"><table><thead><tr><th>Entidade</th><th>Nome empresarial / prévia parcial</th><th>CNPJ</th><th>Membros</th><th>Conferência</th><th>Consulta</th></tr></thead><tbody>{visiveis.map(e=><tr key={e.id}><td>{e.id.slice(0,8)} · v{e.versao}{e.estadoTecnico!=="ATIVO"&&" · inativa"}</td><td style={{overflowWrap:"anywhere"}} title={e.nome}>{e.nome}{!e.dadosIntegrais&&" (parcial)"}</td><td style={{whiteSpace:"nowrap"}}>{e.cnpj??"Indisponível"}</td><td>{e.membros}</td><td>{rotulos[e.estadoHumano]??e.estadoHumano}</td><td><button className="secondary-button" disabled={busy} onClick={()=>void abrir(e.id)}>Abrir</button></td></tr>)}</tbody></table>
      {!visiveis.length&&<p>Nenhuma entidade corresponde à busca.</p>}
      <p>Página {Math.floor(offset/50)+1} · {total} registros de entidade, incluindo versões inativadas por separação.</p>
      <button className="secondary-button" disabled={busy||offset===0} onClick={()=>setOffset(offset-50)}>Anterior</button> <button className="secondary-button" disabled={busy||offset+50>=total} onClick={()=>setOffset(offset+50)}>Próxima</button></div></>}
    {ficha&&<section className="panel"><h2>Entidade {ficha.entidade.id.slice(0,8)} · versão {ficha.entidade.versao}</h2>
      <p><strong>{ficha.entidade.estadoHumano==="NAO_CONFERIDO"?"Consolidado pelo robô, ainda não conferido":rotulos[ficha.entidade.estadoHumano]}</strong></p><p>Nome derivado: {ficha.entidade.nome}{!ficha.entidade.dadosIntegrais&&" (parcial)"} · Regra: {ficha.entidade.regra}</p>
      {ficha.entidade.dadosIntegrais&&<div><p>CNPJ completo: {ficha.entidade.cnpj} · original: {ficha.entidade.cnpjOriginal}</p><p>Razão social registrada: {ficha.entidade.razaoSocial??"Indisponível"}</p><p>Nome registrado: {ficha.entidade.nomeRegistrado}</p><p>Nome fantasia: indisponível na fonte</p><p>Nomes alternativos: {ficha.entidade.nomesAlternativos.join(" · ")}</p><p>Nome escolhido pela data de alteração disponível, com desempate pela chave de origem. Os outros nomes foram preservados.</p></div>}<ul>{[...ficha.entidade.motivos,...ficha.entidade.conflitos].map((m,i)=><li key={i}>{m}</li>)}</ul>
      <table><thead><tr><th>Membro</th><th>Nome registrado / prévia</th><th>Razão social</th><th>CNPJ</th><th>Origem do vínculo</th><th>CNPJ informado</th><th>Selecionar para separar</th></tr></thead><tbody>{ficha.entidade.membros.map(m=><tr key={m.chave}><td>{m.rotulo}</td><td>{m.nome}{!m.dadosIntegrais&&" (parcial)"}</td><td>{m.razaoSocial??"Indisponível"}</td><td>{m.cnpj??"Indisponível"}</td><td>{m.origemMatch}</td><td>{m.temCnpj?"Sim":"Não"} · validade indicada pela política: {m.cnpjValido?"sim":"não"}</td><td>{podeConferir&&ficha.entidade.membros.length>1&&<input type="checkbox" style={{width:"auto"}} checked={selecionados.includes(m.chave)} onChange={e=>setSelecionados(e.target.checked?[...selecionados,m.chave]:selecionados.filter(k=>k!==m.chave))}/>}</td></tr>)}</tbody></table>
      {podeConferir?<><label>Justificativa (mínimo de 10 caracteres)<textarea value={justificativa} maxLength={400} onChange={e=>setJustificativa(e.target.value)}/></label>
        <label>Correção do nome derivado (preserva o nome de origem)<input value={nome} maxLength={255} onChange={e=>setNome(e.target.value)}/></label>
        <div><button disabled={busy||justificativa.trim().length<10||ficha.entidade.estadoTecnico!=="ATIVO"} onClick={()=>void decidir("CONFIRMAR")}>Confirmar esta versão</button> <button disabled={busy||justificativa.trim().length<10||!nome.trim()||ficha.entidade.estadoTecnico!=="ATIVO"} onClick={()=>void decidir("CORRIGIR")}>Corrigir atributo</button> <button disabled={busy||justificativa.trim().length<10||!selecionados.length||ficha.entidade.estadoTecnico!=="ATIVO"} onClick={()=>void decidir("SEPARAR")}>Separar selecionados</button> <button disabled={busy||justificativa.trim().length<10||ficha.entidade.estadoTecnico!=="ATIVO"} onClick={()=>void decidir("REJEITAR")}>Rejeitar resultado</button> <button disabled={busy||justificativa.trim().length<10} onClick={()=>void decidir("DESFAZER")}>Desfazer última conferência</button></div>
      </>:<p>A conta {user.username} pode consultar dados empresariais. Conferência exige perfil institucional e conta provisionada.</p>}
      <h3>Histórico</h3><ul>{ficha.historico.map((h,i)=><li key={i}>{h.acao} · {data(`${h.criadoEm}Z`)} · {h.ator===null?"robô":`principal ${h.ator}`} · {h.justificativa}</li>)}</ul>
    </section>}
  </div>;
}
