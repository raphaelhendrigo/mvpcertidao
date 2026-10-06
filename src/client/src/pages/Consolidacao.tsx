import {useEffect,useState} from "react";
import * as dados from "../api/consolidacao";
import {obterSituacao} from "../api/curadoria";
import type {User} from "../types";
const rotulos:Record<string,string>={NAO_CONFERIDO:"Ainda não conferido",CONFIRMADO:"Confirmado por pessoa",CORRIGIDO:"Corrigido por pessoa",REJEITADO:"Rejeitado por pessoa",
  SEPARADO:"Separado por pessoa",UNIDO:"Unido por pessoa",EXCLUIDO:"Excluídas (lógico)"};
const acoesLegiveis:Record<string,string>={CONFIRMAR:"confirmação",CORRIGIR:"correção",SEPARAR:"separação",REJEITAR:"rejeição",UNIR:"união",UNIR_ORIGEM:"união (origem)",EXCLUIR:"exclusão",RESTAURAR:"restauração"};
const data=(s:string)=>new Date(s).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"});
type Modal={titulo:string;efeito:string;palavra:string;opcaoDecisoes?:number;executar:(justificativa:string,confirmacao:string,comDecisoes:boolean)=>Promise<void>};

/** Ação destrutiva: resumo do efeito, justificativa e digitação da palavra de confirmação. */
function ModalDestrutivo({modal,onFechar,busy}:{modal:Modal;onFechar:()=>void;busy:boolean}){
  const [justificativa,setJustificativa]=useState("");const [palavra,setPalavra]=useState("");const [comDecisoes,setComDecisoes]=useState(false);
  const exigeDecisoes=Boolean(modal.opcaoDecisoes);
  const pronto=justificativa.trim().length>=20&&palavra===modal.palavra&&(!exigeDecisoes||comDecisoes);
  return <div role="dialog" aria-modal="true" aria-labelledby="modal-titulo" className="panel" style={{border:"2px solid currentColor"}}>
    <h3 id="modal-titulo">{modal.titulo}</h3><p>{modal.efeito}</p>
    {exigeDecisoes&&<label style={{display:"flex",gap:8,alignItems:"center"}}><input type="checkbox" style={{width:"auto"}} checked={comDecisoes} onChange={e=>setComDecisoes(e.target.checked)}/>
      Reverter mesmo com {modal.opcaoDecisoes} decisões humanas (o histórico e a memória de separações são preservados)</label>}
    <label>Justificativa (mínimo de 20 caracteres)<textarea value={justificativa} maxLength={400} onChange={e=>setJustificativa(e.target.value)}/></label>
    <label>Digite {modal.palavra} para confirmar<input value={palavra} onChange={e=>setPalavra(e.target.value)}/></label>
    <div><button disabled={busy||!pronto} onClick={()=>void modal.executar(justificativa,palavra,comDecisoes)}>Confirmar {modal.palavra.toLowerCase()}</button> <button className="secondary-button" onClick={onFechar}>Cancelar</button></div>
  </div>;
}

export function Consolidacao({user}:{user:User}){
  const [runs,setRuns]=useState<dados.Execucao[]>([]);const [runId,setRunId]=useState("");
  const [lista,setLista]=useState<dados.ResumoEntidade[]>([]);const [total,setTotal]=useState(0);const [offset,setOffset]=useState(0);
  const [ficha,setFicha]=useState<dados.Ficha|null>(null);const [modal,setModal]=useState<Modal|null>(null);
  const [erro,setErro]=useState("");const [aviso,setAviso]=useState("");const [busy,setBusy]=useState(false);const [caps,setCaps]=useState<string[]>([]);
  const [termo,setTermo]=useState("");const [busca,setBusca]=useState("");const [filtro,setFiltro]=useState("");const [justificativa,setJustificativa]=useState("");
  const [nome,setNome]=useState("");const [sobrevivente,setSobrevivente]=useState("");const [selecionados,setSelecionados]=useState<string[]>([]);
  const [paraUnir,setParaUnir]=useState<dados.ResumoEntidade[]>([]);const [forcar,setForcar]=useState(false);
  const pode=(c:string)=>caps.includes(c);
  async function carregar(){setErro("");try{const r=await dados.execucoes();setRuns(r.execucoes);if(!runId&&r.execucoes[0])setRunId(r.execucoes[0].id);}catch(e){setErro((e as Error).message);}}
  useEffect(()=>{void carregar();void obterSituacao().then(r=>setCaps(r.sujeito?.usuarioId?r.sujeito.capacidades:[])).catch(()=>setCaps([]));},[]);
  async function recarregarLista(){const r=await dados.entidades(runId,offset,busca,filtro);setLista(r.entidades);setTotal(r.total);}
  useEffect(()=>{let ativo=true;setFicha(null);if(!runId)return;
    setBusy(true);void dados.entidades(runId,offset,busca,filtro).then(r=>{if(ativo){setLista(r.entidades);setTotal(r.total);}}).catch(e=>{if(ativo)setErro(e.message);}).finally(()=>{if(ativo)setBusy(false);});
    return()=>{ativo=false;};},[runId,offset,busca,filtro]);
  async function abrir(id:string){setBusy(true);setErro("");setSelecionados([]);setNome("");setSobrevivente("");setJustificativa("");try{setFicha(await dados.ficha(id));}catch(e){setErro((e as Error).message);}finally{setBusy(false);}}
  /** Executa, mostra alertas do servidor e recarrega ficha, lista e execuções. */
  async function agir(fazer:()=>Promise<dados.Desfecho|{ok:true}>,abrirDepois?:string):Promise<boolean>{setBusy(true);setErro("");setAviso("");try{
    const r=await fazer();const alertas=(r as dados.Desfecho).alertas??[];
    if(alertas.includes("CNPJS_DISTINTOS_CONFIRME_MESMA_EMPRESA"))setAviso("CNPJs distintos — confirme que é a mesma empresa. A união foi registrada e pode ser desfeita.");
    setModal(null);setJustificativa("");
    const id=abrirDepois??(r as dados.Desfecho).id??ficha?.entidade.id;if(id)setFicha(await dados.ficha(id));
    await recarregarLista();await carregar();return true;
  }catch(e){setErro((e as Error).message);return false;}finally{setBusy(false);}}
  const decidir=(acao:string)=>ficha&&agir(()=>dados.conferir(ficha.entidade.id,{versao:ficha.entidade.versao,acao,justificativa,
    ...(acao==="CORRIGIR"?{...(nome.trim()?{nomeDerivado:nome}:{}),...(sobrevivente?{sobrevivente}:{})}:{}),...(acao==="SEPARAR"?{membrosSeparar:selecionados}:{})}));
  const run=runs.find(r=>r.id===runId);const metricas=run?.manifesto.metricas;const f=ficha?.entidade;
  const justOk=justificativa.trim().length>=10;
  return <div className="page-stack">
    <div className="page-title-row"><h1>Cadastros consolidados pelo robô</h1><button className="secondary-button" disabled={busy} onClick={()=>void carregar()}>Atualizar execuções</button></div>
    <div className="panel" role="note"><p>Consolidação técnica para conferência posterior. Sem efeito na certidão oficial.</p><p>Dados empresariais integrais estão disponíveis para contas ativas autenticadas quando presentes na fonte. O recorte histórico continua parcial. Fusões do robô usam CNPJ completo válido e evidência nominal compatível; casos conflitantes permanecem separados. Exclusões são lógicas e reversíveis.</p></div>
    {erro&&<div className="error-box" role="alert">{erro} {ficha&&<button className="secondary-button" onClick={()=>void abrir(ficha.entidade.id)}>Recarregar ficha</button>}</div>}
    {aviso&&<div className="panel" role="status"><strong>{aviso}</strong></div>}
    {modal&&<ModalDestrutivo key={modal.titulo} modal={modal} busy={busy} onFechar={()=>setModal(null)}/>}
    <label>Execução<select value={runId} onChange={e=>{setRunId(e.target.value);setOffset(0);setParaUnir([]);}}><option value="">Selecione</option>{runs.map(r=><option key={r.id} value={r.id}>{r.id.slice(0,8)} · {r.estado} · {r.checkpoint}/{r.manifesto.totalEntidades}</option>)}</select></label>
    {!runs.length&&!erro&&<p>Nenhuma execução materializada disponível.</p>}
    {run&&<div className="panel"><p>Fonte: {run.manifesto.snapshotId}</p><p>{run.manifesto.snapshotId.startsWith("INTPJ-")?"Estado observado na coleta":"Corte histórico"}: {data(run.manifesto.dataCorteDados)} · Coleta: {data(run.manifesto.coletadoEm)}</p>
      <p>Idade do corte: {Math.floor((Date.now()-Date.parse(run.manifesto.dataCorteDados))/86400000)} dias. Regra: {run.manifesto.versaoRegras}</p>
      <p>Lidos: {String(metricas?.lidos??"—")} · Elegíveis: {String(metricas?.elegiveis??"—")} · Excluídos da fonte: {String(metricas?.excluidos??"—")} · Entidades previstas: {run.manifesto.totalEntidades} · Fusões do robô: {String(metricas?.gruposAplicados??"—")} · Abstenções: {String(metricas?.abstencoesFusao??"—")} · Decisões humanas: {run.decisoesHumanas??0}</p>
      <p>Precisão e recall: não avaliados; dependem de rótulos humanos independentes.</p>
      {run.estado==="CONCLUIDA"&&pode("consolidacao.execucao.reverter")&&<button className="secondary-button" disabled={busy} onClick={()=>setModal({titulo:`Reverter execução ${run.id.slice(0,8)}`,palavra:"REVERTER",
        opcaoDecisoes:(run.decisoesHumanas??0)>0&&pode("consolidacao.execucao.reverterComDecisoes")?run.decisoesHumanas:undefined,
        efeito:`Desativa logicamente todas as ${run.manifesto.totalEntidades}+ entidades e os vínculos ativos desta execução. Nada é apagado; o histórico permanece. ${(run.decisoesHumanas??0)>0?`Há ${run.decisoesHumanas} decisões humanas registradas.`:"Não há decisões humanas."}`,
        executar:async(j,c,com)=>{await agir(()=>dados.reverterExecucao(run.id,j,c,com));}})}>Reverter execução</button>}</div>}
    {runId&&<><form onSubmit={e=>{e.preventDefault();setBusca(termo);setOffset(0);}}><label>Buscar nome ou CNPJ sem pontuação<input value={termo} maxLength={255} onChange={e=>setTermo(e.target.value)}/></label><button disabled={busy} type="submit">Buscar</button></form><label>Situação<select value={filtro} onChange={e=>{setFiltro(e.target.value);setOffset(0);}}><option value="">Todas (sem excluídas)</option>{Object.entries(rotulos).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      {pode("consolidacao.entidade.unir")&&paraUnir.length>0&&<div className="panel"><p>Selecionadas para unir: {paraUnir.length} ({paraUnir.reduce((s,e)=>s+e.membros,0)} cadastros).{new Set(paraUnir.map(e=>e.cnpj).filter(Boolean)).size>1&&<strong> CNPJs distintos — confirme que é a mesma empresa.</strong>}</p>
        <label>Justificativa da união (mínimo 10; 20 se houver recusa anterior)<textarea value={justificativa} maxLength={400} onChange={e=>setJustificativa(e.target.value)}/></label>
        <label style={{display:"flex",gap:8,alignItems:"center"}}><input type="checkbox" style={{width:"auto"}} checked={forcar} onChange={e=>setForcar(e.target.checked)}/>Unir mesmo se alguma pessoa já separou ou rejeitou estes cadastros</label>
        <button disabled={busy||paraUnir.length<2||!justOk} onClick={()=>void agir(()=>dados.unir(paraUnir.map(e=>({id:e.id,versao:e.versao})),justificativa,forcar)).then(ok=>{if(ok){setParaUnir([]);setForcar(false);}})}>Unir {paraUnir.length} entidades</button> <button className="secondary-button" onClick={()=>setParaUnir([])}>Limpar seleção</button></div>}
      <div className="panel"><table><thead><tr>{pode("consolidacao.entidade.unir")&&<th>Unir</th>}<th>Entidade</th><th>Nome empresarial / prévia parcial</th><th>CNPJ</th><th>Membros</th><th>Conferência</th><th>Consulta</th></tr></thead><tbody>{lista.map(e=><tr key={e.id}>
        {pode("consolidacao.entidade.unir")&&<td><input type="checkbox" aria-label={`Selecionar ${e.id.slice(0,8)} para unir`} style={{width:"auto"}} disabled={e.estadoTecnico!=="ATIVO"} checked={paraUnir.some(x=>x.id===e.id)} onChange={ev=>setParaUnir(ev.target.checked?[...paraUnir,e]:paraUnir.filter(x=>x.id!==e.id))}/></td>}
        <td>{e.id.slice(0,8)} · v{e.versao}{e.estadoTecnico==="INATIVO"&&" · inativa"}{e.estadoTecnico==="EXCLUIDA"&&" · excluída"}</td><td style={{overflowWrap:"anywhere"}} title={e.nome}>{e.nome}{!e.dadosIntegrais&&" (parcial)"}</td><td style={{whiteSpace:"nowrap"}}>{e.cnpj??"Indisponível"}</td><td>{e.membros}</td><td>{rotulos[e.estadoHumano]??e.estadoHumano}</td><td><button className="secondary-button" disabled={busy} onClick={()=>void abrir(e.id)}>Abrir</button></td></tr>)}</tbody></table>
      {!lista.length&&<p>Nenhuma entidade corresponde à busca.</p>}
      <p>Página {Math.floor(offset/50)+1} · {total} registros de entidade, incluindo versões inativadas por separação ou união.</p>
      <button className="secondary-button" disabled={busy||offset===0} onClick={()=>setOffset(offset-50)}>Anterior</button> <button className="secondary-button" disabled={busy||offset+50>=total} onClick={()=>setOffset(offset+50)}>Próxima</button></div></>}
    {ficha&&f&&<section className="panel"><h2>Entidade {f.id.slice(0,8)} · versão {f.versao}{f.estadoTecnico==="EXCLUIDA"&&" · EXCLUÍDA"}{f.estadoTecnico==="INATIVO"&&" · inativa"}</h2>
      <p><strong>{f.estadoHumano==="NAO_CONFERIDO"?"Consolidado pelo robô, ainda não conferido":rotulos[f.estadoHumano]??f.estadoHumano}</strong></p><p>Nome derivado: {f.nome}{!f.dadosIntegrais&&" (parcial)"} · Regra: {f.regra}</p>
      {f.dadosIntegrais&&<div><p>CNPJ completo: {f.cnpj} · original: {f.cnpjOriginal}</p><p>Razão social registrada: {f.razaoSocial??"Indisponível"}</p><p>Nome registrado: {f.nomeRegistrado}</p><p>Nome fantasia: indisponível na fonte</p><p>Nomes alternativos: {f.nomesAlternativos.join(" · ")}</p><p>Política do sobrevivente: {f.politicaSobrevivencia}. Os outros nomes foram preservados.</p>{f.proveniencia&&<p>Proveniência: {Object.entries(f.proveniencia).map(([k,v])=>`${k}=${v}`).join(" · ")}</p>}</div>}<ul>{[...f.motivos,...f.conflitos].map((m,i)=><li key={i}>{m}</li>)}</ul>
      <table><thead><tr><th>Membro</th><th>Nome registrado / prévia</th><th>Razão social</th><th>CNPJ</th><th>Origem do vínculo</th><th>CNPJ informado</th><th>Separar</th></tr></thead><tbody>{f.membros.map(m=><tr key={m.chave}><td>{m.rotulo}{m.sobrevivente&&" · sobrevivente"}</td><td>{m.nome}{!m.dadosIntegrais&&" (parcial)"}</td><td>{m.razaoSocial??"Indisponível"}</td><td>{m.cnpj??"Indisponível"}</td><td>{m.origemMatch}</td><td>{m.temCnpj?"Sim":"Não"} · validade indicada pela política: {m.cnpjValido?"sim":"não"}</td><td>{pode("consolidacao.decisao.registrar")&&f.membros.length>1&&f.estadoTecnico==="ATIVO"&&<input type="checkbox" aria-label={`Separar ${m.rotulo}`} style={{width:"auto"}} checked={selecionados.includes(m.chave)} onChange={e=>setSelecionados(e.target.checked?[...selecionados,m.chave]:selecionados.filter(k=>k!==m.chave))}/>}</td></tr>)}</tbody></table>
      {caps.some(c=>c.startsWith("consolidacao.")&&c!=="consolidacao.entidade.ler")?<>
        <label>Justificativa (mínimo de 10 caracteres)<textarea value={justificativa} maxLength={400} onChange={e=>setJustificativa(e.target.value)}/></label>
        {pode("consolidacao.decisao.registrar")&&f.estadoTecnico==="ATIVO"&&<>
          <label>Correção do nome derivado (preserva o nome de origem)<input value={nome} maxLength={255} onChange={e=>setNome(e.target.value)}/></label>
          {f.dadosIntegrais&&f.membros.length>1&&<label>Corrigir sobrevivente<select value={sobrevivente} onChange={e=>setSobrevivente(e.target.value)}><option value="">Manter</option>{f.membros.map(m=><option key={m.chave} value={m.chave}>{m.rotulo}</option>)}</select></label>}
          <div><button disabled={busy||!justOk} onClick={()=>void decidir("CONFIRMAR")}>Confirmar esta versão</button> <button disabled={busy||!justOk||(!nome.trim()&&!sobrevivente)} onClick={()=>void decidir("CORRIGIR")}>Corrigir atributo</button> <button disabled={busy||!justOk||!selecionados.length||selecionados.length===f.membros.length} onClick={()=>void decidir("SEPARAR")}>Separar selecionados</button> <button disabled={busy||!justOk} onClick={()=>void decidir("REJEITAR")}>Rejeitar resultado</button></div></>}
        <div style={{marginTop:8}}>
          {pode("consolidacao.decisao.desfazer")&&<button className="secondary-button" disabled={busy||!justOk||!ficha.proximas.desfazer} onClick={()=>void agir(()=>dados.atoSimples(f.id,"desfazer",f.versao,justificativa))}>Desfazer {ficha.proximas.desfazer?acoesLegiveis[ficha.proximas.desfazer.acao]??ficha.proximas.desfazer.acao:"(nada)"}</button>} {pode("consolidacao.decisao.refazer")&&<button className="secondary-button" disabled={busy||!justOk||!ficha.proximas.refazer} onClick={()=>void agir(()=>dados.atoSimples(f.id,"refazer",f.versao,justificativa))}>Refazer {ficha.proximas.refazer?acoesLegiveis[ficha.proximas.refazer.acao]??ficha.proximas.refazer.acao:"(nada)"}</button>} {pode("consolidacao.entidade.excluir")&&f.estadoTecnico==="ATIVO"&&<button className="secondary-button" disabled={busy} onClick={()=>setModal({titulo:`Excluir entidade ${f.id.slice(0,8)}`,palavra:"EXCLUIR",
            efeito:`Exclusão lógica de 1 entidade: ${f.membros.length} vínculo(s) ficam inativos e a entidade sai da lista padrão. Pode ser restaurada.`,
            executar:async(j,c)=>{await agir(()=>dados.excluir(f.id,f.versao,j,c));}})}>Excluir</button>} {pode("consolidacao.entidade.restaurar")&&f.estadoTecnico==="EXCLUIDA"&&<button disabled={busy||!justOk} onClick={()=>void agir(()=>dados.atoSimples(f.id,"restaurar",f.versao,justificativa))}>Restaurar</button>}
        </div></>:<p>A conta {user.username} pode consultar dados empresariais. Conferência exige perfil institucional e conta provisionada.</p>}
      <h3>Histórico</h3><ul>{ficha.historico.map((h,i)=><li key={i}>{h.acao} · {data(`${h.criadoEm}Z`)} · {h.ator===null?"robô":h.atorUsername??`principal ${h.ator}`} · {h.justificativa}</li>)}</ul>
    </section>}
  </div>;
}
