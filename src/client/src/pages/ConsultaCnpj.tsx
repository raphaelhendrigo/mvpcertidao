import { FormEvent, useState } from "react";
import { CheckCircle2, Clipboard, Download, Search, Send, ShieldAlert, ShieldCheck } from "lucide-react";
import { api } from "../api/client";
import type { CnpjResult, PjCertidaoResponse } from "../types";

type Props = {
  onResult: (result: CnpjResult, cnpjInput: string) => void;
};

function formatCnpjInput(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 14);
  return digits
    .replace(/^(\d{2})(\d)/, "$1.$2")
    .replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1/$2")
    .replace(/(\d{4})(\d)/, "$1-$2");
}

export function ConsultaCnpj({ onResult }: Props) {
  const [cnpj, setCnpj] = useState("");
  const [result, setResult] = useState<CnpjResult | null>(null);
  const [certidao, setCertidao] = useState<PjCertidaoResponse | null>(null);
  const [feedback, setFeedback] = useState("classificacao_correta");
  const [observation, setObservation] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setMessage("");
    setResult(null);
    setCertidao(null);
    try {
      const data = await api<CnpjResult>(`/api/certidoes/consulta-cnpj/${encodeURIComponent(cnpj)}`);
      const previa = await api<PjCertidaoResponse>("/api/certidoes/pj/consulta-interna", {
        method: "POST",
        body: JSON.stringify({ cnpj })
      });
      setResult(data);
      setCertidao(previa);
      onResult(data, cnpj);
    } catch (err) {
      setResult(null);
      setCertidao(null);
      setMessage(err instanceof Error ? err.message : "Falha na consulta.");
    } finally {
      setLoading(false);
    }
  }

  async function sendFeedback() {
    if (!result) return;
    setMessage("");
    try {
      await api("/api/feedback", {
        method: "POST",
        body: JSON.stringify({
          cnpj,
          type: feedback,
          observation,
          classReturned: result.classification.classe
        })
      });
      setObservation("");
      setMessage("Feedback registrado.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Falha ao registrar feedback.");
    }
  }

  async function copyTechnicalSummary() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.relatorioInternoMarkdown);
      setMessage("Resumo tecnico copiado.");
    } catch {
      setMessage("Nao foi possivel copiar o resumo tecnico.");
    }
  }

  function exportInternalReport() {
    if (!result) return;
    const blob = new Blob([result.relatorioInternoMarkdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `relatorio-interno-${result.cnpjMasked.replace(/\W/g, "")}.md`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="page-stack">
      <div className="page-title-row">
        <div>
          <h1>Consulta CNPJ</h1>
          <p>Classificação preliminar com motivos e agregações.</p>
        </div>
      </div>

      <form className="query-bar" onSubmit={submit}>
        <input
          value={cnpj}
          onChange={(event) => setCnpj(formatCnpjInput(event.target.value))}
          placeholder="00.000.000/0000-00"
          inputMode="numeric"
        />
        <button className="primary-button" disabled={loading}>
          <Search size={18} />
          {loading ? "Consultando..." : "Consultar"}
        </button>
      </form>

      {message && <div className={message.includes("registrado") ? "success-box" : "error-box"}>{message}</div>}

      {result && (
        <>
          <section className="result-grid">
            <article className="metric-card wide">
              <span>Classe preliminar</span>
              <strong>{result.classification.classe}</strong>
            </article>
            <article className="metric-card">
              <span>Fila</span>
              <strong>{result.classification.fila ?? "-"}</strong>
            </article>
            <article className="metric-card">
              <span>Prioridade</span>
              <strong>{result.classification.prioridade}</strong>
            </article>
            <article className="metric-card">
              <span>Tempo</span>
              <strong>{result.elapsedMs} ms</strong>
            </article>
          </section>

          <section className="panel">
            <h2>Resumo executivo</h2>
            <div className="summary-grid">
              <div><span>CNPJ</span><strong>{result.cnpjMasked}</strong></div>
              <div><span>Origem</span><strong>{result.source}</strong></div>
              <div><span>cod_pessoa</span><strong>{String(result.summary.totalCodPessoa ?? 0)}</strong></div>
              <div><span>Processos</span><strong>{String(result.summary.totalProcessos ?? 0)}</strong></div>
              <div><span>Regra</span><strong>{result.classification.ruleVersion}</strong></div>
            </div>
            <h3>Ação recomendada</h3>
            <p>{result.classification.acaoRecomendada}</p>
            <h3>Motivos</h3>
            <ul className="compact-list plain">
              {result.classification.motivos.map((motivo) => <li key={motivo}>{motivo}</li>)}
            </ul>
          </section>

          <section className="panel">
            <h2>Resultado preliminar padronizado</h2>
            <div className="summary-grid">
              <div><span>Classificacao</span><strong>{result.resultadoPreliminar.classificacao}</strong></div>
              <div><span>Nivel de risco</span><strong>{result.resultadoPreliminar.nivelRisco}</strong></div>
              <div><span>Status operacional</span><strong>{result.resultadoPreliminar.statusOperacional}</strong></div>
              <div><span>Evidencias usadas</span><strong>{result.resultadoPreliminar.evidenciasUtilizadas.length}</strong></div>
            </div>
            <h3>Justificativa</h3>
            <p>{result.resultadoPreliminar.justificativa}</p>
            <h3>Limitacoes</h3>
            <ul className="compact-list plain">
              {result.resultadoPreliminar.limitacoes.map((item) => <li key={item}>{item}</li>)}
            </ul>
            <div className="button-row">
              <button className="secondary-button" type="button" onClick={copyTechnicalSummary}>
                <Clipboard size={16} />
                Copiar resumo tecnico
              </button>
              <button className="secondary-button" type="button" onClick={exportInternalReport}>
                <Download size={16} />
                Exportar relatorio interno
              </button>
            </div>
          </section>

          <section className="panel">
            <h2>Qualidade dos dados</h2>
            <div className="summary-grid">
              <div><span>Nivel</span><strong>{result.dataQuality.nivel}</strong></div>
              <div><span>Score</span><strong>{result.dataQuality.score}/100</strong></div>
              <div><span>Versao</span><strong>{result.dataQuality.version}</strong></div>
              <div><span>Apontamentos</span><strong>{result.dataQuality.issues.length}</strong></div>
            </div>
            <p className="muted">{result.dataQuality.resumo}</p>
            {result.dataQuality.issues.length > 0 && (
              <ul className="compact-list plain">
                {result.dataQuality.issues.map((issue) => (
                  <li key={issue.code}>
                    <strong>{issue.code}</strong>: {issue.descricao} Recomendacao: {issue.recomendacao}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel">
            <h2>Fluxo automatico</h2>
            <div className={`auto-flow ${result.fluxoAutomatico.podeSeguirAutomaticamente ? "ok" : "review"}`}>
              <div className="auto-flow-heading">
                {result.fluxoAutomatico.podeSeguirAutomaticamente ? <ShieldCheck size={22} /> : <ShieldAlert size={22} />}
                <div>
                  <strong>{result.fluxoAutomatico.titulo}</strong>
                  <span>{result.fluxoAutomatico.status}</span>
                </div>
              </div>
              <p>{result.fluxoAutomatico.resumo}</p>
              <div className="automation-meter">
                <span>Confianca da automacao</span>
                <strong>{result.fluxoAutomatico.confiancaAutomacao}%</strong>
              </div>
              <p><strong>Escopo:</strong> {result.fluxoAutomatico.escopoDecisao}</p>
              <p><strong>Acao automatica:</strong> {result.fluxoAutomatico.acaoAutomatica}</p>
            </div>
          </section>

          <section className="panel">
            <h2>Evidencias para revisao manual</h2>
            {result.fluxoAutomatico.evidencias.length ? (
              <EvidenceTable rows={result.fluxoAutomatico.evidencias.slice(0, 30)} />
            ) : (
              <p className="muted">Nenhuma evidencia de excecao encontrada pela regra atual.</p>
            )}
          </section>

          <section className="panel">
            <h2>Flags</h2>
            <div className="flag-grid">
              {Object.entries(result.classification.flags).map(([key, value]) => (
                <span className={value ? "flag on" : "flag"} key={key}>
                  {value && <CheckCircle2 size={14} />}
                  {key}
                </span>
              ))}
            </div>
          </section>

          <section className="panel">
            <h2>Resultado automatizado da certidão</h2>
            {certidao ? (
              <>
                <div className="summary-grid">
                  <div><span>Decisão preliminar</span><strong>{certidao.decisaoAutomatica}</strong></div>
                  <div><span>Classe</span><strong>{certidao.tituloResultado}</strong></div>
                  <div><span>Conferência humana</span><strong>{certidao.requerValidacaoManual ? "Obrigatória" : "Antes de qualquer emissão oficial"}</strong></div>
                  <div><span>Regra</span><strong>{certidao.versaoRegra}</strong></div>
                </div>
                <p>{certidao.mensagemUsuario}</p>
                {certidao.textoCertidaoPreliminar && (
                  <div className="panel">
                    <h3>Prévia para conferência — sem validade oficial</h3>
                    <p>{certidao.textoCertidaoPreliminar}</p>
                  </div>
                )}
                {certidao.avisos.length > 0 && (
                  <ul>{certidao.avisos.map((aviso, index) => <li key={`${index}-${aviso}`}>{aviso}</li>)}</ul>
                )}
              </>
            ) : <p className="muted">A prévia automatizada não foi carregada.</p>}
          </section>

          <section className="panel">
            <h2>Processos relacionados</h2>
            <p className="muted">
              {result.processosRelacionados.totalReturned} processos retornados
              {result.processosRelacionados.truncated ? `, lista limitada a ${result.processosRelacionados.limit}.` : "."}
            </p>
            <ProcessTable rows={result.processosRelacionados.items.slice(0, 20)} />
          </section>

          <section className="panel">
            <h2>Pedidos de certidão anteriores</h2>
            <p className="muted">
              A réplica não informa o resultado desses pedidos. Eles servem como referência para conferência e não alteram os achados desta consulta.
            </p>
            {result.pedidosCertidaoAnterioresTruncados && <p className="muted">A lista foi limitada aos 100 pedidos mais recentes.</p>}
            <PriorCertificateRequests rows={result.pedidosCertidaoAnteriores ?? []} />
          </section>

          <section className="panel">
            <h2>Feedback da análise</h2>
            <div className="feedback-row">
              <select value={feedback} onChange={(event) => setFeedback(event.target.value)}>
                <option value="classificacao_correta">Classificação correta</option>
                <option value="falso_positivo">Falso positivo</option>
                <option value="falso_negativo">Falso negativo</option>
                <option value="ajustar_regra">Precisa ajustar regra</option>
              </select>
              <input value={observation} onChange={(event) => setObservation(event.target.value)} placeholder="Observação" />
              <button className="secondary-button" type="button" onClick={sendFeedback}>
                <Send size={16} />
                Registrar
              </button>
            </div>
          </section>
        </>
      )}
    </section>
  );
}

function EvidenceTable({ rows }: { rows: CnpjResult["fluxoAutomatico"]["evidencias"] }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Severidade</th>
            <th>Processo</th>
            <th>Motivo</th>
            <th>Julgamento</th>
            <th>Transito</th>
            <th>Acao</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row.codigo}-${row.processo ?? "global"}-${index}`}>
              <td><span className={`severity ${row.severidade}`}>{row.severidade}</span></td>
              <td>{row.processo ?? "-"}</td>
              <td>{row.motivo}</td>
              <td>{row.julgamento ?? "-"}</td>
              <td>{row.transito ?? "-"}</td>
              <td>{row.acao}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProcessTable({ rows }: { rows: CnpjResult["processosRelacionados"]["items"] }) {
  if (!rows.length) return <p className="muted">Nenhum processo relacionado retornado.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Processo</th>
            <th>Protocolo</th>
            <th>Tipo</th>
            <th>Perfil</th>
            <th>Origem</th>
            <th>Relator</th>
            <th>Localização atual</th>
            <th>Última tramitação</th>
            <th>Julgamento</th>
            <th>Transito</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.codProcesso}-${row.codPessoa}-${row.codProtocolo ?? "sem"}`}>
              <td>{row.numeroProcesso}</td>
              <td>{row.codProtocolo ?? "-"}</td>
              <td>{row.tipoProcesso}</td>
              <td>{row.perfilProcessual}</td>
              <td>{row.origemBusca ?? "CNPJ"}{row.requerConferenciaHumana ? " · conferir" : ""}</td>
              <td>{row.relator ?? "-"}</td>
              <td>{row.localizacaoAtual ?? "-"}</td>
              <td>{row.dataUltimaTramitacao ? new Date(row.dataUltimaTramitacao).toLocaleString("pt-BR") : "-"}</td>
              <td>{row.julgamentos.join("; ") || "-"}</td>
              <td>{row.statusTransito.join(", ") || "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PriorCertificateRequests({ rows }: { rows: NonNullable<CnpjResult["pedidosCertidaoAnteriores"]> }) {
  if (!rows.length) return <p className="muted">Nenhum pedido anterior localizado na réplica.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Protocolo</th><th>Expediente</th><th>Data</th><th>Tipo</th><th>Resultado</th></tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={`${row.codPessoa}-${row.codProtocolo}`}>
            <td>{row.codProtocolo}</td><td>{row.expediente ?? "-"}</td>
            <td>{row.dataEntrada ? new Date(row.dataEntrada).toLocaleString("pt-BR") : "-"}</td>
            <td>{row.tipoDocumento ?? "-"}</td><td>Não disponível na réplica</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
