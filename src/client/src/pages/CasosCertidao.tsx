import { useEffect, useState } from "react";
import * as e from "../api/emissao";
import { explicacaoAchados } from "./EmissaoCnpj";

/**
 * CASOS DE SANEAMENTO ORIGINADOS DE PEDIDO DE CERTIDÃO (ADR-025).
 *
 * A busca ampliada da emissão achou cadastros candidatos (sem CNPJ, CNPJ
 * inválido, outro CNPJ ou grupo). O revisor decide, cadastro a cadastro, se é
 * a MESMA pessoa jurídica (vincular: passa a contar na busca pela raiz) ou
 * não (memória negativa: sai da busca ampliada deste CNPJ). Decisões têm
 * autoria, versão, justificativa e podem ser desfeitas/refeitas. Nada é
 * escrito na origem institucional.
 */
const ACOES: Record<string, string> = {
  VINCULAR: "Vincular CNPJ ao cadastro (mesma pessoa jurídica)",
  NAO_E_A_MESMA: "Não é a mesma pessoa jurídica",
  DESFAZER: "Desfazer",
  REFAZER: "Refazer"
};

export function CasosCertidao() {
  const [estado, setEstado] = useState("ABERTO");
  const [lista, setLista] = useState<e.CasoResumo[]>([]);
  const [aberto, setAberto] = useState<string | null>(null);
  const [erro, setErro] = useState("");
  const [podeDecidir, setPodeDecidir] = useState(false);
  const carregar = () => void e.casos(estado).then((r) => setLista(r.casos)).catch((x) => setErro((x as Error).message));
  useEffect(carregar, [estado]);
  useEffect(() => { void e.situacao().then((s) => setPodeDecidir(s.capacidades.includes("certidao.saneamento.decidir"))).catch(() => setPodeDecidir(false)); }, []);
  if (aberto) return <FichaCaso id={aberto} podeDecidir={podeDecidir} onVoltar={() => { setAberto(null); carregar(); }} />;
  return (
    <div className="page-stack">
      <div className="panel" role="note">
        <p>Casos abertos pela emissão por CNPJ quando a busca por razão social e nome fantasia encontrou cadastros que podem ser da requerente. Nenhuma certidão sai enquanto o caso tiver candidato sem decisão.</p>
        <p>Fusão automática do robô não conferida não muda nenhum desfecho de certidão: só decisões humanas vigentes contam.</p>
      </div>
      <label>Estado<select value={estado} onChange={(x) => setEstado(x.target.value)}>
        <option value="ABERTO">Abertos</option><option value="RESOLVIDO">Resolvidos</option><option value="">Todos</option></select></label>
      {erro && <div className="error-box" role="alert">{erro}</div>}
      {!lista.length && !erro && <p>Nenhum caso nesta situação.</p>}
      <div className="table-wrap"><table className="curadoria-tabela"><thead><tr><th>CNPJ do pedido</th><th>Raiz</th><th>Candidatos</th><th>Estado</th><th>Atualizado</th><th /></tr></thead>
        <tbody>{lista.map((c) => <tr key={c.id}><td>{c.cnpjFormatado}</td><td>{c.raiz}</td><td>{c.candidatos}</td><td>{c.estado}</td>
          <td>{new Date(c.atualizadoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</td><td><button className="secondary-button" onClick={() => setAberto(c.id)}>Abrir</button></td></tr>)}</tbody></table></div>
    </div>
  );
}

function FichaCaso({ id, podeDecidir, onVoltar }: { id: string; podeDecidir: boolean; onVoltar: () => void }) {
  const [f, setF] = useState<e.CasoFicha | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [just, setJust] = useState("");
  const [busy, setBusy] = useState(false);
  const carregar = async () => setF(await e.caso(id));
  useEffect(() => { void carregar().catch((x) => setErro((x as Error).message)); }, [id]);
  async function decidir(cod: number, acao: string) {
    if (!f) return;
    setBusy(true); setErro(""); setAviso("");
    try {
      const r = await e.decidirCaso(id, cod, acao, just, f.caso.versao);
      setJust("");
      setAviso(r.reavaliados.length
        ? `Decisão registrada. Pedidos reavaliados: ${r.reavaliados.map((x) => `${e.DESFECHOS[x.antes]?.rotulo ?? x.antes} → ${e.DESFECHOS[x.depois]?.rotulo ?? x.depois}`).join("; ")}.`
        : "Decisão registrada.");
      await carregar();
    } catch (x) { setErro((x as Error).message); } finally { setBusy(false); }
  }
  if (!f) return <p>{erro || "Carregando..."}</p>;
  const reg = f.caso.rfb.registro;
  return (
    <div className="page-stack">
      <button className="secondary-button" onClick={onVoltar}>Voltar aos casos</button>
      <div className="panel">
        <h2>Caso {f.caso.id.slice(0, 8)} — {f.caso.cnpjFormatado} ({f.caso.estado})</h2>
        <p>Receita: {reg?.razaoSocial ?? "—"}{reg?.nomeFantasia ? ` · fantasia: ${reg.nomeFantasia}` : ""} · situação {reg?.situacao ?? "—"} · fonte {f.caso.rfb.fonte?.natureza ?? "—"}{f.caso.rfb.fonte?.dataReferencia ? ` (${f.caso.rfb.fonte.dataReferencia})` : ""}</p>
        <p>Pedidos parados neste caso: {f.pedidosEmSaneamento.length}. A decisão reavalia esses pedidos automaticamente.</p>
      </div>
      {erro && <div className="error-box" role="alert">{erro}</div>}
      {aviso && <div className="success-box" role="status">{aviso}</div>}
      {podeDecidir && <label>Justificativa da decisão (mínimo de 10 caracteres)<textarea value={just} maxLength={1000} onChange={(x) => setJust(x.target.value)} /></label>}
      <div className="table-wrap"><table className="curadoria-tabela"><thead><tr><th>Cadastro</th><th>Tipo</th><th>CNPJ</th><th>Nome no eTCM</th><th>Motivo</th><th>Evidência</th><th>Por que foi encontrado</th><th>Processos aplicáveis</th><th>Decisão vigente</th><th>Ações</th></tr></thead>
        <tbody>{f.candidatos.map((c) => <tr key={c.codPessoa}>
          <td>{c.codPessoa}</td><td>{c.tipo}</td><td>{c.cnpjFormatado ?? "—"}</td><td>{c.nome ?? "—"}</td><td>{c.motivo}</td>
          <td>{c.evidencia?.rotulo ?? "—"}</td><td>{explicacaoAchados(c).map((x, i) => <div key={i}>{x}</div>)}</td>
          <td>{c.processosIncluidos}{c.processosDatas?.primeira ? ` (${new Date(`${c.processosDatas.primeira}T12:00:00Z`).toLocaleDateString("pt-BR")} a ${new Date(`${c.processosDatas.ultima}T12:00:00Z`).toLocaleDateString("pt-BR")})` : ""}</td><td>{c.vigente ? ACOES[c.vigente] : "sem decisão"}</td>
          <td>{podeDecidir && <div className="button-row">
            {c.vigente !== "VINCULAR" && <button className="secondary-button" disabled={busy || just.trim().length < 10} onClick={() => void decidir(c.codPessoa, "VINCULAR")}>Vincular</button>}
            {c.vigente !== "NAO_E_A_MESMA" && <button className="secondary-button" disabled={busy || just.trim().length < 10} onClick={() => void decidir(c.codPessoa, "NAO_E_A_MESMA")}>Não é a mesma</button>}
            {c.podeDesfazer && <button className="secondary-button" disabled={busy || just.trim().length < 10} onClick={() => void decidir(c.codPessoa, "DESFAZER")}>Desfazer</button>}
            {c.podeRefazer && <button className="secondary-button" disabled={busy || just.trim().length < 10} onClick={() => void decidir(c.codPessoa, "REFAZER")}>Refazer</button>}
          </div>}</td></tr>)}</tbody></table></div>
      {f.historico.length > 0 && <div className="panel"><h3>Histórico</h3><ul>{f.historico.map((h) => <li key={h.seq}>
        {new Date(h.criadoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} — cadastro {h.codPessoa}: {ACOES[h.acao] ?? h.acao} (principal {h.ator}). {h.justificativa}</li>)}</ul></div>}
    </div>
  );
}
