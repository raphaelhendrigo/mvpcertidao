import { FormEvent, useState } from "react";
import { Play, RotateCcw } from "lucide-react";
import { api } from "../api/client";
import type { CnpjResult } from "../types";

type BatchRow = {
  cnpj: string;
  status: "pendente" | "processando" | "ok" | "erro";
  result?: CnpjResult;
  error?: string;
};

function normalizeCnpj(value: string): string {
  return value.replace(/\D/g, "");
}

function maskCnpj(value: string): string {
  const digits = normalizeCnpj(value).padStart(14, "*");
  return `${digits.slice(0, 2)}.***.***/****-${digits.slice(-2)}`;
}

function parseCnpjs(value: string): string[] {
  return [...new Set(value.split(/\s|,|;|\|/).map(normalizeCnpj).filter((item) => item.length === 14))];
}

export function ProcessamentoLote() {
  const [input, setInput] = useState("");
  const [rows, setRows] = useState<BatchRow[]>([]);
  const [running, setRunning] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const cnpjs = parseCnpjs(input).slice(0, 100);
    const initialRows: BatchRow[] = cnpjs.map((cnpj) => ({ cnpj, status: "pendente" }));
    setRows(initialRows);
    setRunning(true);

    const nextRows = [...initialRows];
    for (let index = 0; index < nextRows.length; index += 1) {
      nextRows[index] = { ...nextRows[index], status: "processando" };
      setRows([...nextRows]);
      try {
        const result = await api<CnpjResult>(`/api/certidoes/consulta-cnpj/${nextRows[index].cnpj}`);
        nextRows[index] = { ...nextRows[index], status: "ok", result };
      } catch (error) {
        nextRows[index] = {
          ...nextRows[index],
          status: "erro",
          error: error instanceof Error ? error.message : "Falha na consulta."
        };
      }
      setRows([...nextRows]);
    }

    setRunning(false);
  }

  const totals = rows.reduce(
    (acc, row) => {
      if (row.status === "ok" && row.result) {
        const status = row.result.fluxoAutomatico.status;
        acc[status] = (acc[status] ?? 0) + 1;
      }
      if (row.status === "erro") acc.erros += 1;
      return acc;
    },
    {
      AUTO_PRE_APROVADO: 0,
      SEM_VINCULO_PRELIMINAR_LOCALIZADO: 0,
      REVISAO_OBRIGATORIA: 0,
      ALERTA_FORTE_REVISAO_PRIORITARIA: 0,
      DADOS_INSUFICIENTES: 0,
      erros: 0
    } as Record<string, number>
  );

  return (
    <section className="page-stack">
      <div className="page-title-row">
        <div>
          <h1>Processamento em lote</h1>
          <p>Triagem automatica de varios CNPJs; revisao manual apenas para excecoes.</p>
        </div>
      </div>

      <form className="panel form-stack" onSubmit={submit}>
        <label>
          CNPJs
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            rows={7}
            placeholder="Cole ate 100 CNPJs, separados por linha, espaco, virgula ou ponto e virgula"
          />
        </label>
        <div className="button-row">
          <button className="primary-button" disabled={running}>
            <Play size={17} />
            {running ? "Processando..." : "Processar lote"}
          </button>
          <button className="secondary-button" type="button" disabled={running} onClick={() => { setRows([]); setInput(""); }}>
            <RotateCcw size={17} />
            Limpar
          </button>
        </div>
      </form>

      {rows.length > 0 && (
        <>
          <section className="metric-grid">
            <article className="metric-card"><span>Auto pre-aprovado</span><strong>{totals.AUTO_PRE_APROVADO}</strong></article>
            <article className="metric-card"><span>Sem vinculo</span><strong>{totals.SEM_VINCULO_PRELIMINAR_LOCALIZADO}</strong></article>
            <article className="metric-card"><span>Revisao</span><strong>{totals.REVISAO_OBRIGATORIA}</strong></article>
            <article className="metric-card"><span>Alerta forte</span><strong>{totals.ALERTA_FORTE_REVISAO_PRIORITARIA}</strong></article>
            <article className="metric-card"><span>Dados insuficientes</span><strong>{totals.DADOS_INSUFICIENTES}</strong></article>
          </section>

          <section className="panel">
            <h2>Resultado do lote</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>CNPJ</th>
                    <th>Status operacional</th>
                    <th>Classe</th>
                    <th>Confianca</th>
                    <th>Revisao manual</th>
                    <th>Processos avaliados</th>
                    <th>Evidencias</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.cnpj}>
                      <td>{row.result?.cnpjMasked ?? maskCnpj(row.cnpj)}</td>
                      <td>{row.result?.fluxoAutomatico.status ?? row.status}</td>
                      <td>{row.result?.classification.classe ?? row.error ?? "-"}</td>
                      <td>{row.result ? `${row.result.fluxoAutomatico.confiancaAutomacao}%` : "-"}</td>
                      <td>{row.result ? (row.result.fluxoAutomatico.revisaoManualObrigatoria ? "sim" : "nao") : "-"}</td>
                      <td>{String(row.result?.summary.totalProcessos ?? "-")}</td>
                      <td>{row.result?.fluxoAutomatico.evidencias.slice(0, 3).map((item) => item.processo ?? item.codigo).join("; ") ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </section>
  );
}
