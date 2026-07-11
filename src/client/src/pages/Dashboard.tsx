import { RefreshCcw } from "lucide-react";

type Props = {
  data: any;
  loading: boolean;
  onRefresh: () => void;
};

function metricLabel(key: string): string {
  const labels: Record<string, string> = {
    cnpjsDistintos: "CNPJs distintos",
    cnpjsComVinculoProcessual: "Com vínculo processual",
    cnpjsSemVinculo: "Sem vínculo",
    alertaForteTotal: "Alerta forte",
    revisao: "Exigem revisão",
    aparentementeFavoravelResidual: "Favorável / residual"
  };
  return labels[key] ?? key;
}

export function Dashboard({ data, loading, onRefresh }: Props) {
  const totals = data?.matrix?.totals ?? {};
  const filas = data?.matrix?.filas ?? [];
  const usage = data?.usage ?? {};

  return (
    <section className="page-stack">
      <div className="page-title-row">
        <div>
          <h1>Dashboard executivo</h1>
          <p>Matriz preliminar de filas e uso do MVP.</p>
        </div>
        <button className="secondary-button" onClick={onRefresh} disabled={loading} title="Atualizar">
          <RefreshCcw size={17} />
          Atualizar
        </button>
      </div>

      <div className="metric-grid">
        {Object.entries(totals).map(([key, value]) => (
          <article className="metric-card" key={key}>
            <span>{metricLabel(key)}</span>
            <strong>{Number(value).toLocaleString("pt-BR")}</strong>
          </article>
        ))}
      </div>

      <section className="panel">
        <h2>Matriz executiva</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Fila</th>
                <th>Nome</th>
                <th>Quantidade</th>
                <th>Prioridade</th>
                <th>Ação</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((fila: any) => (
                <tr key={fila.fila}>
                  <td>{fila.fila}</td>
                  <td>{fila.nome}</td>
                  <td>{Number(fila.quantidade).toLocaleString("pt-BR")}</td>
                  <td><span className={`priority ${fila.prioridade}`}>{fila.prioridade}</span></td>
                  <td>{fila.acao}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="two-col">
        <section className="panel">
          <h2>Uso</h2>
          <div className="stat-list">
            <span>Total de consultas</span>
            <strong>{Number(usage.totalConsultas ?? 0).toLocaleString("pt-BR")}</strong>
            <span>Tempo médio</span>
            <strong>{Number(usage.tempoMedioRespostaMs ?? 0).toLocaleString("pt-BR")} ms</strong>
          </div>
        </section>
        <section className="panel">
          <h2>Classes consultadas</h2>
          <SimpleList rows={usage.consultasPorClasse ?? []} labelKey="classe" />
        </section>
      </div>
    </section>
  );
}

function SimpleList({ rows, labelKey }: { rows: any[]; labelKey: string }) {
  if (!rows.length) return <p className="muted">Sem registros locais.</p>;
  return (
    <ul className="compact-list">
      {rows.map((row, index) => (
        <li key={index}>
          <span>{row[labelKey] ?? "Não informado"}</span>
          <strong>{row.total}</strong>
        </li>
      ))}
    </ul>
  );
}
