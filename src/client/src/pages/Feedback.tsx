import { FormEvent, useEffect, useState } from "react";
import { Plus, RefreshCcw } from "lucide-react";
import { api } from "../api/client";

export function Feedback() {
  const [items, setItems] = useState<any[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [message, setMessage] = useState("");

  async function load() {
    const result = await api<{ feedback: any[] }>("/api/feedback");
    setItems(result.feedback);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    try {
      await api("/api/suggestions", {
        method: "POST",
        body: JSON.stringify({ title, description })
      });
      setTitle("");
      setDescription("");
      setMessage("Sugestão registrada.");
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Falha ao registrar sugestão.");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <section className="page-stack">
      <div className="page-title-row">
        <div>
          <h1>Feedback e melhoria</h1>
          <p>Casos para validação com CP/Ramon e ajustes de regra.</p>
        </div>
        <button className="secondary-button" onClick={() => void load()} title="Atualizar">
          <RefreshCcw size={17} />
          Atualizar
        </button>
      </div>

      {message && <div className={message.includes("registrada") ? "success-box" : "error-box"}>{message}</div>}

      <form className="panel form-stack" onSubmit={submit}>
        <h2>Nova sugestão</h2>
        <label>
          Título
          <input value={title} onChange={(event) => setTitle(event.target.value)} />
        </label>
        <label>
          Proposta de melhoria
          <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={4} />
        </label>
        <button className="primary-button">
          <Plus size={17} />
          Registrar
        </button>
      </form>

      <section className="panel">
        <h2>Feedbacks recentes</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Data</th>
                <th>Usuário</th>
                <th>Tipo</th>
                <th>Status</th>
                <th>Classe</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>{new Date(item.createdAt).toLocaleString("pt-BR")}</td>
                  <td>{item.username ?? "-"}</td>
                  <td>{item.type}</td>
                  <td>{item.status}</td>
                  <td>{item.classReturned ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  );
}
