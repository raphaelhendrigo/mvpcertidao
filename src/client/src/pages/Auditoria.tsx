import { useEffect, useState } from "react";
import { RefreshCcw } from "lucide-react";
import { api } from "../api/client";

export function Auditoria() {
  const [logs, setLogs] = useState<any[]>([]);
  const [error, setError] = useState("");

  async function load() {
    setError("");
    try {
      const result = await api<{ logs: any[] }>("/api/audit?limit=100");
      setLogs(result.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao carregar auditoria.");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <section className="page-stack">
      <div className="page-title-row">
        <div>
          <h1>Auditoria</h1>
          <p>Registros locais com CNPJ mascarado ou hash.</p>
        </div>
        <button className="secondary-button" onClick={load} title="Atualizar">
          <RefreshCcw size={17} />
          Atualizar
        </button>
      </div>
      {error && <div className="error-box">{error}</div>}
      <section className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Data</th>
                <th>Usuário</th>
                <th>Ação</th>
                <th>CNPJ</th>
                <th>Classe</th>
                <th>Sucesso</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log.id}>
                  <td>{new Date(log.occurredAt).toLocaleString("pt-BR")}</td>
                  <td>{log.username ?? "-"}</td>
                  <td>{log.action}</td>
                  <td>{log.cnpjMasked ?? log.cnpjHash ?? "-"}</td>
                  <td>{log.classReturned ?? "-"}</td>
                  <td>{Number(log.success) ? "sim" : "não"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  );
}
