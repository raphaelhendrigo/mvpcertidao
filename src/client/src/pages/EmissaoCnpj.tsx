import { useEffect, useMemo, useState } from "react";
import * as e from "../api/emissao";

/**
 * EMITIR CERTIDÃO POR CNPJ (ADR-025) — tela autenticada do piloto.
 *
 * Um campo de CNPJ (numérico ou alfanumérico, com ou sem máscara) conduz o
 * caso: Receita Federal obrigatória, busca no eTCM, busca ampliada, conferência
 * humana e MINUTA. Nada aqui é certidão: o documento sai como minuta para
 * assinatura da Coordenadoria Processual.
 */

const ESTADOS: Array<{ chave: string; rotulo: string }> = [
  { chave: "AGUARDANDO_CONFERENCIA", rotulo: "Aguardando conferência" },
  { chave: "EM_SANEAMENTO", rotulo: "Em saneamento" },
  { chave: "REVISAO_HUMANA", rotulo: "Revisão humana" },
  { chave: "EMITIDO", rotulo: "Minuta emitida" },
  { chave: "RECUSADO_NA_CONFERENCIA", rotulo: "Recusado na conferência" },
  { chave: "ENCERRADO_SEM_EMISSAO", rotulo: "Encerrado sem emissão" },
  { chave: "NAO_EMITIR_POR_CONFERENCIA_PRODUCAO", rotulo: "Não emitir — processo na produção" },
  { chave: "", rotulo: "Todos" }
];
const dataBr = (iso: string | null | undefined) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "—");
const dataHora = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "—");
const natureza = (n?: string | null) => (n === "OFICIAL_ARQUIVO" ? "Base oficial (dados abertos da RFB)" : n === "TERCEIRO_ESPELHO" ? "Espelho de terceiro — não é consulta oficial" : n === "OFICIAL_API" ? "API oficial" : "—");

type Aba = "consultar" | "pedidos" | "lotes" | "indicadores";

/** Faixa PERMANENTE do frescor do eTCM: texto + nível (nunca só cor). */
export function FaixaFrescor({ frescor }: { frescor: e.FrescorEtcm | null | undefined }) {
  if (!frescor) return null;
  const r = frescor.recorte;
  const rotulo = { VERDE: "atualizado", AMARELO: "atenção", VERMELHO: "defasado", INDISPONIVEL: "indisponível" }[r.nivel];
  return (
    <div className={`faixa-frescor faixa-frescor-${r.nivel}`} role="status" aria-live="polite">
      <strong>{r.texto}</strong>
      <span>— {rotulo}{r.nivel === "VERMELHO" || r.nivel === "AMARELO" ? ": todo pedido emissível exige a verificação do período posterior no eTCM de produção" : ""}</span>
      <span className="faixa-frescor-detalhe">
        {frescor.replica
          ? `Réplica medida em ${dataBr(frescor.replica.medidoEm)}: ${frescor.replica.texto.replace("Dados do eTCM", "registros")} (${frescor.replica.recomendacao === "RECOLETAR" ? "réplica avançou: recoletar o recorte" : frescor.replica.recomendacao === "SEM_NOVIDADE" ? "sem novidade na réplica" : frescor.replica.recomendacao})`
          : "Réplica ainda não medida pelo diagnóstico."}
      </span>
    </div>
  );
}

export function EmissaoCnpj({ onAbrirCasos }: { onAbrirCasos?: () => void }) {
  const [aba, setAba] = useState<Aba>("consultar");
  const [sit, setSit] = useState<e.Situacao | null>(null);
  const [erro, setErro] = useState("");
  const [pedidoAberto, setPedidoAberto] = useState<string | null>(null);
  useEffect(() => {
    void e.situacao().then(setSit).catch((x) => setErro((x as Error).message));
  }, []);
  const pode = (c: string) => Boolean(sit?.capacidades.includes(c));
  const idade = sit?.fonteEtcm.dataCorte ? Math.floor((Date.now() - Date.parse(`${sit.fonteEtcm.dataCorte}T23:59:59Z`)) / 86_400_000) : null;
  return (
    <div className="page-stack">
      <div className="page-title-row"><h1>Emitir certidão por CNPJ</h1></div>
      <div className="panel" role="note">
        <p><strong>Piloto: todo documento sai como MINUTA</strong>, sujeita a conferência e assinatura da Coordenadoria Processual. A verificação responde "minuta, não certidão".</p>
        <p>A validação na Receita Federal é obrigatória neste fluxo. Sem cadastro no eTCM, a emissão só é possível após conferência humana e quando a busca por razão social e nome fantasia não encontra candidatos.</p>
      </div>
      {erro && <div className="error-box" role="alert">{erro}</div>}
      <FaixaFrescor frescor={sit?.frescor} />
      {sit && (
        <div className="panel">
          <p>Base do eTCM: registros até <strong>{dataBr(sit.fonteEtcm.dataCorte)}</strong>{idade !== null ? ` (${idade} dias)` : ""} · recorte {sit.fonteEtcm.id ?? "não carregado"}</p>
          <p>Receita: {sit.rfb.local}{sit.rfb.espelho ? ` · espelho: ${sit.rfb.espelho}` : " · espelho desligado"}</p>
          <p>Política: {sit.politica} · conferentes ativos: {sit.conferentesAtivos} · segregação: {sit.segregacao}{sit.validadeOficial ? "" : " · validade oficial: desligada (minuta)"}</p>
          {!pode("certidao.emissao.solicitar") && <p><strong>Seu perfil não tem a capacidade de emissão.</strong></p>}
        </div>
      )}
      <nav className="curadoria-abas" aria-label="Seções da emissão">
        {([["consultar", "Consultar CNPJ"], ["pedidos", "Pedidos e conferência"], ["lotes", "Lotes"], ["indicadores", "Indicadores"]] as Array<[Aba, string]>).map(([k, r]) => (
          <button key={k} type="button" className={`nav-button ${aba === k ? "active" : ""}`} aria-current={aba === k ? "page" : undefined} onClick={() => { setAba(k); setPedidoAberto(null); }}>{r}</button>
        ))}
      </nav>
      {aba === "consultar" && <Consultar pode={pode} anexos={Boolean(sit?.anexosHabilitados)} onAbrirCasos={onAbrirCasos} />}
      {aba === "pedidos" && (pedidoAberto
        ? <FichaCarregada id={pedidoAberto} pode={pode} anexos={Boolean(sit?.anexosHabilitados)} onVoltar={() => setPedidoAberto(null)} onAbrirCasos={onAbrirCasos} />
        : <Pedidos onAbrir={setPedidoAberto} />)}
      {aba === "lotes" && <Lotes pode={pode} onAbrir={(id) => { setAba("pedidos"); setPedidoAberto(id); }} />}
      {aba === "indicadores" && <Indicadores />}
    </div>
  );
}

function Consultar({ pode, anexos, onAbrirCasos }: { pode: (c: string) => boolean; anexos: boolean; onAbrirCasos?: () => void }) {
  const [cnpj, setCnpj] = useState("");
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState("");
  const [r, setR] = useState<{ pedido: e.Pedido; minuta: e.MinutaResumo } | null>(null);
  async function enviar(ev: React.FormEvent) {
    ev.preventDefault();
    setBusy(true); setErro(""); setR(null);
    try {
      const { pedido } = await e.consultar(cnpj);
      setR({ pedido, minuta: null });
    } catch (x) { setErro((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <>
      <form className="query-bar" onSubmit={enviar}>
        <label>CNPJ (numérico ou alfanumérico, com ou sem máscara)
          <input value={cnpj} maxLength={32} autoComplete="off" onChange={(x) => setCnpj(x.target.value)} placeholder="CNPJ com ou sem máscara" />
        </label>
        <button className="primary-button" disabled={busy || cnpj.trim().length < 14 || !pode("certidao.emissao.solicitar")}>{busy ? "Consultando..." : "Consultar"}</button>
      </form>
      {erro && <div className="error-box" role="alert">{erro}</div>}
      {r && <Ficha dados={r} pode={pode} anexos={anexos} onMudou={setR} onAbrirCasos={onAbrirCasos} />}
    </>
  );
}

function FichaCarregada({ id, pode, anexos, onVoltar, onAbrirCasos }: { id: string; pode: (c: string) => boolean; anexos: boolean; onVoltar: () => void; onAbrirCasos?: () => void }) {
  const [d, setD] = useState<{ pedido: e.Pedido; minuta: e.MinutaResumo } | null>(null);
  const [erro, setErro] = useState("");
  useEffect(() => { void e.pedido(id).then(setD).catch((x) => setErro((x as Error).message)); }, [id]);
  return (
    <>
      <button className="secondary-button" onClick={onVoltar}>Voltar à lista</button>
      {erro && <div className="error-box" role="alert">{erro}</div>}
      {d && <Ficha dados={d} pode={pode} anexos={anexos} onMudou={setD} onAbrirCasos={onAbrirCasos} />}
    </>
  );
}

function Ficha({ dados, pode, anexos, onMudou, onAbrirCasos }: { dados: { pedido: e.Pedido; minuta: e.MinutaResumo }; pode: (c: string) => boolean; anexos: boolean; onMudou: (d: { pedido: e.Pedido; minuta: e.MinutaResumo }) => void; onAbrirCasos?: () => void }) {
  const { pedido: p, minuta } = dados;
  const a = p.avaliacao;
  const reg = a.receita.registro;
  const des = e.DESFECHOS[p.desfecho] ?? { rotulo: p.desfecho, explicacao: "" };
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState("");
  const recarregar = async () => onMudou(await e.pedido(p.id));
  async function agir(f: () => Promise<unknown>) {
    setBusy(true); setErro("");
    try { await f(); await recarregar(); } catch (x) { setErro((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <div className="page-stack">
      <div className="panel">
        <h2>{p.cnpjFormatado} — {reg?.razaoSocial ?? "razão social não disponível"}</h2>
        <p><strong>{des.rotulo}</strong> ({p.classe}) · estado: {p.estado}</p>
        <p>{des.explicacao}</p>
        <ul>{a.decisao.motivos.map((m, i) => <li key={i}>{m}</li>)}</ul>
        {a.decisao.avisos.length > 0 && <ul className="compact-list">{a.decisao.avisos.map((m, i) => <li key={i}>{m}</li>)}</ul>}
      </div>

      <div className="two-col">
        <div className="panel">
          <h3>Receita Federal</h3>
          <p>Fonte: {a.receita.fonteUsada?.fonte ?? "—"}</p>
          <p>Natureza: <strong>{natureza(a.receita.fonteUsada?.natureza)}</strong>{a.receita.fonteUsada?.dataReferencia ? ` · referência ${a.receita.fonteUsada.dataReferencia}` : ""}</p>
          <p>Consultado em: {dataHora(a.receita.fonteUsada?.consultadoEm)} · status: {a.receita.status}</p>
          {reg && <>
            <p>Situação: <strong>{reg.situacao}</strong> desde {dataBr(reg.dataSituacao)}{reg.motivoSituacao ? ` (${reg.motivoSituacao})` : ""}</p>
            <p>Razão social: {reg.razaoSocial ?? "—"}</p>
            <p>Nome fantasia: {reg.nomeFantasia ?? "—"}</p>
            <p>Abertura: {dataBr(reg.dataInicioAtividade)} · {reg.matrizFilial ?? "—"} · {reg.municipio ?? "—"}/{reg.uf ?? "—"}</p>
          </>}
          <p className="muted">Hash do registro usado: {a.receita.hashRegistro?.slice(0, 16) ?? "—"}…</p>
        </div>
        <div className="panel">
          <h3>eTCM</h3>
          <p>Base com registros até <strong>{dataBr(a.fonteEtcm.dataCorte)}</strong>{a.decisao.trechoDescoberto ? ` — trecho descoberto de ${a.decisao.trechoDescoberto.dias} dias` : ""}</p>
          <p><strong>{a.cobertura.cadastrosPorRaiz} cadastro(s) pela raiz</strong> · <strong>{a.cobertura.candidatosPorNome} candidato(s) por nome</strong>{a.cobertura.descartadosPorDecisaoHumana ? ` · ${a.cobertura.descartadosPorDecisaoHumana} descartado(s) por revisor` : ""}</p>
          <p>Processos aplicáveis como interessada: <strong>{a.forte.processos.incluidos}</strong> (sigilosos {a.forte.processos.sigilosos}) · excluídos: administrativos {a.forte.processos.excluidosAdministrativos}, aposentadoria/pensão {a.forte.processos.excluidosAposentadoriaPensao}</p>
          {a.forte.cadastros.length > 0 && <table className="tabela-compacta"><thead><tr><th>Cadastro</th><th>Origem</th><th>CNPJ</th><th>Nome</th></tr></thead>
            <tbody>{a.forte.cadastros.map((c) => <tr key={c.codPessoa}><td>{c.codPessoa}</td><td>{c.origem}</td><td>{c.cnpj ?? "—"}</td><td>{c.razaoSocial ?? c.nome ?? "—"}</td></tr>)}</tbody></table>}
          {a.ampliada.candidatos.length > 0 && <>
            <h4>Candidatos da busca ampliada</h4>
            <TabelaCandidatos candidatos={a.ampliada.candidatos} />
            {onAbrirCasos && <button className="secondary-button" onClick={onAbrirCasos}>Abrir casos de saneamento</button>}
          </>}
        </div>
      </div>

      <details className="panel"><summary>Cobertura da pesquisa e versões</summary>
        <p><strong>Pesquisado:</strong></p><ul>{a.cobertura.pesquisado.map((x, i) => <li key={i}>{x}</li>)}</ul>
        <p><strong>Não pesquisado:</strong></p><ul>{a.cobertura.naoPesquisado.map((x, i) => <li key={i}>{x}</li>)}</ul>
        <p className="muted">{Object.entries(a.decisao.versoes).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>
      </details>

      {erro && <div className="error-box" role="alert">{erro}</div>}

      {p.estado === "AGUARDANDO_CONFERENCIA" && (
        <div className="panel">
          <h3>Conferência</h3>
          {!pode("certidao.emissao.conferir") ? <p>Seu perfil não confere emissões.</p> : <Conferencia p={p} anexos={anexos} busy={busy} agir={agir} />}
        </div>
      )}
      {p.estado === "NAO_EMITIR_POR_CONFERENCIA_PRODUCAO" && (
        <div className="error-box" role="status">
          <strong>Não emitir: processo encontrado no eTCM de produção</strong> no período que a base replicada não cobre. O pedido fica marcado e é reavaliado
          automaticamente quando o recorte do eTCM for atualizado; se o recorte novo mostrar o processo, ele passa a "consta processo".
        </div>
      )}
      {p.estado === "PRONTO_PARA_EMITIR" && pode("certidao.emissao.conferir") && (
        <button className="primary-button" disabled={busy} onClick={() => void agir(() => e.emitir(p.id, p.versao))}>Emitir minuta</button>
      )}
      {["EM_SANEAMENTO", "REVISAO_HUMANA", "ENCERRADO_SEM_EMISSAO", "RECUSADO_NA_CONFERENCIA", "AGUARDANDO_CONFERENCIA", "NAO_EMITIR_POR_CONFERENCIA_PRODUCAO"].includes(p.estado) && (
        <button className="secondary-button" disabled={busy} onClick={() => void agir(() => e.reavaliar(p.id, p.versao))}>Reavaliar com as decisões atuais</button>
      )}
      {minuta && (
        <div className="success-box">
          <p><strong>{minuta.natureza === "MINUTA" ? "Minuta" : "Certidão"} {minuta.numero}</strong> emitida em {dataHora(minuta.emitidaEm)}, válida até {dataBr(minuta.validaAte)}.</p>
          {minuta.codigoVerificacao && <p>Código de verificação: {minuta.codigoVerificacao}</p>}
          <a href={e.urlPdf(p.id)}>Baixar PDF da minuta</a>
        </div>
      )}
    </div>
  );
}

function Pedidos({ onAbrir }: { onAbrir: (id: string) => void }) {
  const [estado, setEstado] = useState("AGUARDANDO_CONFERENCIA");
  const [offset, setOffset] = useState(0);
  const [lista, setLista] = useState<e.PedidoResumo[]>([]);
  const [total, setTotal] = useState(0);
  const [erro, setErro] = useState("");
  useEffect(() => { void e.pedidos(estado, offset).then((r) => { setLista(r.pedidos); setTotal(r.total); }).catch((x) => setErro((x as Error).message)); }, [estado, offset]);
  return (
    <>
      <label>Estado<select value={estado} onChange={(x) => { setEstado(x.target.value); setOffset(0); }}>{ESTADOS.map((s) => <option key={s.chave} value={s.chave}>{s.rotulo}</option>)}</select></label>
      {erro && <div className="error-box" role="alert">{erro}</div>}
      <p>{total} pedido(s)</p>
      <div className="table-wrap"><table className="curadoria-tabela"><thead><tr><th>CNPJ</th><th>Razão social (Receita)</th><th>Desfecho</th><th>Estado</th><th>Origem</th><th>Minuta</th><th>Criado</th><th /></tr></thead>
        <tbody>{lista.map((p) => <tr key={p.id}><td>{p.cnpjFormatado}</td><td>{p.razaoSocial ?? "—"}</td><td>{e.DESFECHOS[p.desfecho]?.rotulo ?? p.desfecho}</td><td>{p.estado}</td><td>{p.origem}</td>
          <td>{p.numeroMinuta ?? "—"}</td><td>{dataHora(p.criadoEm)}</td><td><button className="secondary-button" onClick={() => onAbrir(p.id)}>Abrir</button></td></tr>)}</tbody></table></div>
      <div className="button-row">
        <button className="secondary-button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>Anteriores</button>
        <button className="secondary-button" disabled={offset + 50 >= total} onClick={() => setOffset(offset + 50)}>Próximos</button>
      </div>
    </>
  );
}

function Lotes({ pode, onAbrir }: { pode: (c: string) => boolean; onAbrir: (pedidoId: string) => void }) {
  const [texto, setTexto] = useState("");
  const [lista, setLista] = useState<e.Lote[]>([]);
  const [aberto, setAberto] = useState<string | null>(null);
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);
  const carregar = () => void e.lotes().then((r) => setLista(r.lotes)).catch((x) => setErro((x as Error).message));
  useEffect(carregar, []);
  async function arquivo(ev: React.ChangeEvent<HTMLInputElement>) {
    const f = ev.target.files?.[0];
    if (f) setTexto(await f.text());
  }
  async function criar() {
    setBusy(true); setErro("");
    try { const r = await e.criarLote(texto); setTexto(""); setAberto(r.lote.id); carregar(); } catch (x) { setErro((x as Error).message); } finally { setBusy(false); }
  }
  if (aberto) return <DetalheLote id={aberto} pode={pode} onVoltar={() => { setAberto(null); carregar(); }} onAbrir={onAbrir} />;
  return (
    <>
      <div className="panel">
        <h3>Novo lote (até 500 CNPJs)</h3>
        <label>Cole os CNPJs (um por linha, com ou sem máscara) ou envie um CSV/TXT<textarea rows={8} value={texto} onChange={(x) => setTexto(x.target.value)} /></label>
        <input type="file" accept=".csv,.txt,text/plain,text/csv" onChange={(x) => void arquivo(x)} />
        <button className="primary-button" disabled={busy || texto.trim().length < 14 || !pode("certidao.emissao.solicitar")} onClick={() => void criar()}>Processar lote</button>
      </div>
      {erro && <div className="error-box" role="alert">{erro}</div>}
      <div className="table-wrap"><table className="curadoria-tabela"><thead><tr><th>Lote</th><th>Criado</th><th>Válidos</th><th>Inválidos</th><th>Duplicados</th><th>Processados</th><th>Estado</th><th /></tr></thead>
        <tbody>{lista.map((l) => <tr key={l.id}><td>{l.id.slice(0, 8)}</td><td>{dataHora(l.criadoEm)}</td><td>{l.total}</td><td>{l.invalidos}</td><td>{l.duplicados}</td><td>{l.processados}</td><td>{l.estado}</td>
          <td><button className="secondary-button" onClick={() => setAberto(l.id)}>Abrir</button></td></tr>)}</tbody></table></div>
    </>
  );
}

function DetalheLote({ id, pode, onVoltar, onAbrir }: { id: string; pode: (c: string) => boolean; onVoltar: () => void; onAbrir: (pedidoId: string) => void }) {
  const [d, setD] = useState<Awaited<ReturnType<typeof e.lote>> | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [just, setJust] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [resultado, setResultado] = useState("");
  const [erro, setErro] = useState("");
  const carregar = () => void e.lote(id).then(setD).catch((x) => setErro((x as Error).message));
  useEffect(() => {
    carregar();
    const t = setInterval(() => { if (d?.lote.estado !== "CONCLUIDO") carregar(); }, 3000);
    return () => clearInterval(t);
  }, [id, d?.lote.estado]);
  const aguardando = useMemo(() => (d?.pedidos ?? []).filter((p) => p.estado === "AGUARDANDO_CONFERENCIA"), [d]);
  async function emitirSelecionados() {
    setErro(""); setResultado("");
    try {
      const r = await e.conferirLote(id, sel, marcados, just, confirmacao);
      const falhas = r.resultados.filter((x) => !x.ok);
      setResultado(`${r.emitidos} minuta(s) emitida(s).${falhas.length ? ` ${falhas.length} não emitida(s): ${[...new Set(falhas.map((f) => f.codigo))].join(", ")}.` : ""}`);
      setSel([]); setConfirmacao(""); carregar();
    } catch (x) { setErro((x as Error).message); }
  }
  if (!d) return <p>{erro || "Carregando..."}</p>;
  return (
    <div className="page-stack">
      <button className="secondary-button" onClick={onVoltar}>Voltar aos lotes</button>
      <div className="panel">
        <h3>Lote {d.lote.id.slice(0, 8)} — {d.lote.estado} ({d.lote.processados}/{d.lote.total})</h3>
        <p>Inválidos: {d.lote.invalidos} · duplicados: {d.lote.duplicados}{d.lote.invalidosLista.length ? ` · ${d.lote.invalidosLista.join(", ")}` : ""}</p>
        <p>{Object.entries(d.porDesfecho).map(([k, v]) => `${e.DESFECHOS[k]?.rotulo ?? k}: ${v}`).join(" · ")}</p>
        <div className="button-row">
          <a href={e.urlLote(id, "relatorio.csv")}>Relatório CSV (CNPJ mascarado)</a>
          <a href={e.urlLote(id, "relatorio.xlsx")}>Relatório XLSX</a>
          <a href={e.urlLote(id, "minutas.zip")}>ZIP das minutas emitidas</a>
        </div>
      </div>
      {erro && <div className="error-box" role="alert">{erro}</div>}
      {resultado && <div className="success-box" role="status">{resultado}</div>}
      {pode("certidao.emissao.conferir") && aguardando.length > 0 && (
        <div className="panel">
          <h3>Conferir e emitir os selecionados</h3>
          <p>Cada pedido exige os itens do próprio checklist; os que faltarem não são emitidos e aparecem no resultado.</p>
          {e.CHECKLIST_CONHECIDO.map((i) => (
            <label key={i.id} style={{ display: "flex", gap: 8 }}>
              <input type="checkbox" style={{ width: "auto" }} checked={marcados.includes(i.id)} onChange={(x) => setMarcados(x.target.checked ? [...marcados, i.id] : marcados.filter((m) => m !== i.id))} />{i.texto}
            </label>
          ))}
          <label>Justificativa<textarea value={just} maxLength={1000} onChange={(x) => setJust(x.target.value)} /></label>
          <label>Digite EMITIR {sel.length} para confirmar<input value={confirmacao} onChange={(x) => setConfirmacao(x.target.value)} /></label>
          <button className="primary-button" disabled={!sel.length || just.trim().length < 10 || confirmacao !== `EMITIR ${sel.length}`} onClick={() => void emitirSelecionados()}>Emitir {sel.length} minuta(s)</button>
        </div>
      )}
      <div className="table-wrap"><table className="curadoria-tabela"><thead><tr><th>
        <input type="checkbox" aria-label="Selecionar todos os aguardando conferência" style={{ width: "auto" }} checked={sel.length > 0 && sel.length === aguardando.length}
          onChange={(x) => setSel(x.target.checked ? aguardando.map((p) => p.id) : [])} /></th><th>CNPJ</th><th>Razão social</th><th>Desfecho</th><th>Estado</th><th>Minuta</th><th /></tr></thead>
        <tbody>{d.pedidos.map((p) => <tr key={p.id}>
          <td>{p.estado === "AGUARDANDO_CONFERENCIA" && <input type="checkbox" aria-label={`Selecionar ${p.cnpjFormatado}`} style={{ width: "auto" }} checked={sel.includes(p.id)} onChange={(x) => setSel(x.target.checked ? [...sel, p.id] : sel.filter((s) => s !== p.id))} />}</td>
          <td>{p.cnpjFormatado}</td><td>{p.razaoSocial ?? "—"}</td><td>{e.DESFECHOS[p.desfecho]?.rotulo ?? p.desfecho}</td><td>{p.estado}</td><td>{p.numeroMinuta ?? "—"}</td>
          <td><button className="secondary-button" onClick={() => onAbrir(p.id)}>Ficha</button></td></tr>)}</tbody></table></div>
      {d.itens.some((i) => i.estado === "ERRO") && <div className="panel"><h4>Itens com erro</h4><ul>{d.itens.filter((i) => i.estado === "ERRO").map((i) => <li key={i.seq}>{i.cnpjFormatado}: {i.erro}</li>)}</ul></div>}
    </div>
  );
}

const ROTULO_CRITERIO: Record<string, string> = { RAIZ_CNPJ: "Raiz do CNPJ", RAZAO_SOCIAL: "Razão social", NOME_FANTASIA: "Nome fantasia" };
const somarDia = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const hojeLocal = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const agoraLocal = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

/**
 * CONFERÊNCIA com o formulário estruturado da verificação do trecho descoberto.
 * Com trecho descoberto, emitir exige o formulário completo (o servidor confere
 * de novo). Processo achado na produção vira "Não emitir" sem número no registro.
 */
function Conferencia({ p, anexos, busy, agir }: { p: e.Pedido; anexos: boolean; busy: boolean; agir: (f: () => Promise<unknown>) => Promise<void> }) {
  const a = p.avaliacao;
  const trecho = a.decisao.trechoDescoberto;
  const temFantasia = Boolean(a.receita.registro?.nomeFantasia);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [just, setJust] = useState("");
  const [motivo, setMotivo] = useState("OUTRO");
  const [verificadoEm, setVerificadoEm] = useState(agoraLocal());
  const [criterios, setCriterios] = useState<Array<"RAIZ_CNPJ" | "RAZAO_SOCIAL" | "NOME_FANTASIA">>([]);
  const [de, setDe] = useState(trecho ? somarDia(trecho.dataCorte, 1) : hojeLocal());
  const [ate, setAte] = useState(hojeLocal());
  const [resultado, setResultado] = useState<"NENHUM_PROCESSO" | "PROCESSOS_ENCONTRADOS">("NENHUM_PROCESSO");
  const [quantidade, setQuantidade] = useState("");
  const [anexo, setAnexo] = useState<{ id: string; sha256: string } | null>(null);
  const [erroAnexo, setErroAnexo] = useState("");

  const qtd = Number(quantidade);
  const criteriosNegativa = criterios.includes("RAIZ_CNPJ") && criterios.includes("RAZAO_SOCIAL") && (!temFantasia || criterios.includes("NOME_FANTASIA"));
  const periodoOk = /^\d{4}-\d{2}-\d{2}$/.test(de) && /^\d{4}-\d{2}-\d{2}$/.test(ate) && de <= ate;
  const formBase = Boolean(verificadoEm) && criterios.length > 0 && periodoOk;
  const formNegativo = formBase && resultado === "NENHUM_PROCESSO" && criteriosNegativa;
  const formProducao = formBase && resultado === "PROCESSOS_ENCONTRADOS" && Number.isInteger(qtd) && qtd >= 1;
  const checklistOk = a.decisao.checklist.every((i) => marcados.includes(i.id)) && just.trim().length >= 10;
  const verificacao = (): e.Verificacao => ({
    verificadoEm: new Date(verificadoEm).toISOString(), criterios, periodoDe: de, periodoAte: ate, resultado,
    quantidade: resultado === "PROCESSOS_ENCONTRADOS" ? qtd : null, anexoId: anexo?.id ?? null
  });
  async function enviar(ev: React.ChangeEvent<HTMLInputElement>) {
    const arq = ev.target.files?.[0];
    if (!arq) return;
    setErroAnexo("");
    try {
      const b64 = await new Promise<string>((ok, falha) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result).split(",")[1] ?? "");
        r.onerror = () => falha(new Error("Falha ao ler o arquivo."));
        r.readAsDataURL(arq);
      });
      const res = await e.enviarAnexo(p.id, arq.type, b64);
      setAnexo({ id: res.anexo.id, sha256: res.anexo.sha256 });
    } catch (x) { setErroAnexo((x as Error).message); }
  }
  return (
    <>
      <p>Marque cada item depois de conferi-lo. Quem solicitou não confere a própria emissão (com dois ou mais conferentes ativos).</p>
      {a.decisao.checklist.map((i) => (
        <label key={i.id} style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <input type="checkbox" style={{ width: "auto" }} checked={marcados.includes(i.id)} onChange={(x) => setMarcados(x.target.checked ? [...marcados, i.id] : marcados.filter((m) => m !== i.id))} />
          {i.texto}
        </label>
      ))}
      <div className="formulario-verificacao">
        <h4>Verificação do trecho descoberto no eTCM de produção{trecho ? " (obrigatória)" : " (só se encontrar processo)"}</h4>
        {trecho && <p>A base replicada tem registros até {dataBr(trecho.dataCorte)} ({trecho.dias} dias). Consulte o eTCM de produção a partir de {dataBr(somarDia(trecho.dataCorte, 1))} até hoje.</p>}
        <div className="linha">
          <label>Data e hora da verificação<input type="datetime-local" value={verificadoEm} onChange={(x) => setVerificadoEm(x.target.value)} /></label>
          <label>Período de<input type="date" value={de} onChange={(x) => setDe(x.target.value)} /></label>
          <label>até<input type="date" value={ate} onChange={(x) => setAte(x.target.value)} /></label>
        </div>
        <fieldset>
          <legend>Critérios usados</legend>
          <div className="linha">
            {(["RAIZ_CNPJ", "RAZAO_SOCIAL", "NOME_FANTASIA"] as const).map((c) => (
              <label key={c} style={{ display: "flex", gap: 6 }}>
                <input type="checkbox" style={{ width: "auto" }} checked={criterios.includes(c)} onChange={(x) => setCriterios(x.target.checked ? [...criterios, c] : criterios.filter((k) => k !== c))} />
                {ROTULO_CRITERIO[c]}{c === "NOME_FANTASIA" && !temFantasia ? " (a Receita não registra)" : ""}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>Resultado</legend>
          <div className="linha">
            <label style={{ display: "flex", gap: 6 }}><input type="radio" style={{ width: "auto" }} checked={resultado === "NENHUM_PROCESSO"} onChange={() => setResultado("NENHUM_PROCESSO")} />Nenhum processo</label>
            <label style={{ display: "flex", gap: 6 }}><input type="radio" style={{ width: "auto" }} checked={resultado === "PROCESSOS_ENCONTRADOS"} onChange={() => setResultado("PROCESSOS_ENCONTRADOS")} />Processo(s) encontrado(s)</label>
            {resultado === "PROCESSOS_ENCONTRADOS" && <label>Quantidade (não informe o número do processo)<input type="number" min={1} value={quantidade} onChange={(x) => setQuantidade(x.target.value)} /></label>}
          </div>
        </fieldset>
        {resultado === "NENHUM_PROCESSO" && !criteriosNegativa && criterios.length > 0 && (
          <p className="muted">Para "nenhum processo", marque a raiz do CNPJ e a razão social{temFantasia ? " e o nome fantasia" : ""}.</p>
        )}
        {anexos && (
          <label>Comprovante opcional (PDF, PNG ou JPEG até 5 MB; fica em pasta restrita, com SHA-256)
            <input type="file" accept="application/pdf,image/png,image/jpeg" onChange={(x) => void enviar(x)} />
          </label>
        )}
        {anexo && <p className="muted">Comprovante enviado · SHA-256 {anexo.sha256.slice(0, 16)}… · <a href={e.urlAnexo(anexo.id)}>abrir</a></p>}
        {erroAnexo && <div className="error-box" role="alert">{erroAnexo}</div>}
      </div>
      <label>Justificativa (mínimo de 10 caracteres)<textarea value={just} maxLength={1000} onChange={(x) => setJust(x.target.value)} /></label>
      <div className="button-row">
        <button className="primary-button" disabled={busy || !checklistOk || (trecho !== null && !formNegativo) || resultado !== "NENHUM_PROCESSO"}
          onClick={() => void agir(() => e.conferir(p.id, p.versao, "CONFERIDO", marcados, just, { verificacao: trecho || formNegativo ? verificacao() : null }))}>Conferir e emitir minuta</button>
        <button className="secondary-button" disabled={busy || !formProducao || just.trim().length < 10}
          onClick={() => void agir(() => e.conferir(p.id, p.versao, "PROCESSO_NA_PRODUCAO", [], just, { verificacao: verificacao() }))}>Não emitir: processo na produção</button>
        <label>Motivo da recusa<select value={motivo} onChange={(x) => setMotivo(x.target.value)}>{e.MOTIVOS_RECUSA.map((m) => <option key={m.id} value={m.id}>{m.rotulo}</option>)}</select></label>
        <button className="secondary-button" disabled={busy || just.trim().length < 10} onClick={() => void agir(() => e.conferir(p.id, p.versao, "RECUSADO", marcados, just, { motivoRecusa: motivo }))}>Recusar</button>
      </div>
    </>
  );
}

const ROTULO_FONTE: Record<string, string> = {
  RAZAO_SOCIAL_RFB: "razão social (Receita)", NOME_FANTASIA_RFB: "nome fantasia (Receita)", FANTASIA_MESMA_RAIZ_RFB: "fantasia de outro estabelecimento da raiz",
  NOME_CORRIGIDO_CONSOLIDACAO: "nome corrigido na consolidação", GRUPO_CONSOLIDACAO_ETCM: "grupo de consolidação do eTCM", RAIZ_CNPJ_INVALIDO: "mesma raiz com CNPJ inválido"
};
const ROTULO_CAMPO: Record<string, string> = { RAZAO_SOCIAL: "razão social do cadastro", NOME: "nome do cadastro (legado)" };

/** Explicação legível de cada achado de um candidato (fonte × campo do cadastro — termos em comum). */
export function explicacaoAchados(c: e.Candidato): string[] {
  return c.achados.map((x) => `${ROTULO_FONTE[x.fonte] ?? x.fonte}${x.campoCadastro ? ` × ${ROTULO_CAMPO[x.campoCadastro] ?? x.campoCadastro}` : ""}${x.termosComuns?.length ? ` — termos: ${x.termosComuns.join(", ")}` : ""}`);
}

/** Candidatos agrupados por cadastro, na ordem da evidência (regra versionada no servidor). Sem número de processo. */
export function TabelaCandidatos({ candidatos }: { candidatos: e.Candidato[] }) {
  return (
    <table className="tabela-compacta">
      <thead><tr><th>Cadastro</th><th>Evidência</th><th>Por que foi encontrado</th><th>CNPJ</th><th>Nome</th><th>Processos aplicáveis</th></tr></thead>
      <tbody>{candidatos.map((c) => (
        <tr key={c.codPessoa}>
          <td>{c.codPessoa}</td>
          <td>{c.evidencia?.rotulo ?? "—"}</td>
          <td>{explicacaoAchados(c).map((x, i) => <div key={i}>{x}</div>)}</td>
          <td>{c.cnpj ?? "—"}{c.cnpj && !c.cnpjValido ? " (inválido)" : ""}</td>
          <td>{c.nome ?? "—"}</td>
          <td>{c.processosIncluidos}{c.processosDatas?.primeira ? ` (${dataBr(c.processosDatas.primeira)} a ${dataBr(c.processosDatas.ultima)})` : ""}</td>
        </tr>
      ))}</tbody>
    </table>
  );
}

function Indicadores() {
  const [d, setD] = useState<Awaited<ReturnType<typeof e.indicadores>> | null>(null);
  const [erro, setErro] = useState("");
  useEffect(() => { void e.indicadores().then(setD).catch((x) => setErro((x as Error).message)); }, []);
  if (erro) return <div className="error-box" role="alert">{erro}</div>;
  if (!d) return <p>Carregando...</p>;
  const i = d.indicadores;
  const pct = (x: number | null) => (x === null ? "—" : `${(x * 100).toFixed(1)}%`);
  const seg = (x: number | null) => (x === null ? "—" : x < 3600 ? `${Math.round(x / 60)} min` : `${(x / 3600).toFixed(1)} h`);
  return (
    <div className="page-stack">
      <p className="muted">Só contagens, tempos e datas (regra {d.versaoRegra}; gerado em {dataHora(d.geradoEm)}). Estas são as medidas que a ADR-025 exige antes de qualquer conversa sobre emissão sem conferência.</p>
      <div className="indicadores-grade">
        <div className="panel"><h4>Pedidos</h4><div className="numero">{i.pedidos.total}</div>
          <ul className="compact-list">{Object.entries(i.pedidos.porDesfecho).map(([k, v]) => <li key={k}>{e.DESFECHOS[k]?.rotulo ?? k}: {v}</li>)}</ul></div>
        <div className="panel"><h4>Fila de conferência</h4><div className="numero">{i.fila.aguardandoConferencia}</div>
          <p>Mais antigo: {i.fila.maisAntigoHoras === null ? "—" : `${i.fila.maisAntigoHoras} h`}</p></div>
        <div className="panel"><h4>Conferências</h4><div className="numero">{i.conferencias.total}</div>
          <p>Conferidas {i.conferencias.conferidas} · recusadas {i.conferencias.recusadas} · processo na produção {i.conferencias.processoNaProducao}</p>
          <p>Taxa de recusa: {pct(i.conferencias.taxaRecusa)} · com verificação do trecho: {i.conferencias.comVerificacaoTrecho}</p>
          {Object.keys(i.conferencias.recusasPorMotivo).length > 0 && <ul className="compact-list">{Object.entries(i.conferencias.recusasPorMotivo).map(([k, v]) => <li key={k}>{e.MOTIVOS_RECUSA.find((m) => m.id === k)?.rotulo ?? k}: {v}</li>)}</ul>}</div>
        <div className="panel"><h4>Saneamento originado de certidão</h4>
          <p>Abertos {i.saneamento.casosAbertos} · resolvidos {i.saneamento.casosResolvidos}</p>
          <p>Decisões {i.saneamento.decisoes} · desfeitas {i.saneamento.desfeitas} · pedidos que mudaram de desfecho {i.saneamento.pedidosQueMudaramDesfecho}</p></div>
        <div className="panel"><h4>Tempo do pedido até a minuta</h4><p>p50 {seg(i.tempoAteMinutaSegundos.p50)} · p95 {seg(i.tempoAteMinutaSegundos.p95)} (n = {i.tempoAteMinutaSegundos.n})</p></div>
        <div className="panel"><h4>Receita</h4><p>Mês da base RFB: {d.rfb.mesReferencia ?? "—"}</p>
          <p>Uso do espelho: {pct(i.espelho.taxa)} ({i.espelho.viaEspelho} de {i.espelho.pedidosComReceita})</p></div>
        <div className="panel"><h4>Frescor do eTCM</h4><p>{d.frescor.recorte.texto} [{d.frescor.recorte.nivel}]</p>
          <p>{d.frescor.replica ? `Réplica: ${d.frescor.replica.texto.replace("Dados do eTCM", "registros")} (medida em ${dataBr(d.frescor.replica.medidoEm)})` : "Réplica não medida"}</p>
          <p>Reavaliações por troca de recorte: {i.reavaliacoesPorRecorte.total} (mudaram {i.reavaliacoesPorRecorte.mudaram})</p></div>
      </div>
      {i.pedidosPorDia.length > 0 && (
        <div className="table-wrap"><table className="curadoria-tabela"><caption>Pedidos por dia (últimos 30 dias)</caption>
          <thead><tr><th>Dia</th><th>Total</th><th>Por desfecho</th></tr></thead>
          <tbody>{i.pedidosPorDia.map((x) => <tr key={x.dia}><td>{dataBr(x.dia)}</td><td>{x.total}</td><td>{Object.entries(x.porDesfecho).map(([k, v]) => `${e.DESFECHOS[k]?.rotulo ?? k}: ${v}`).join(" · ")}</td></tr>)}</tbody>
        </table></div>
      )}
    </div>
  );
}
