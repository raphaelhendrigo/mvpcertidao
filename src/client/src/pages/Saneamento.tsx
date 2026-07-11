import { useEffect, useState } from "react";
import { Download, Play, RefreshCcw } from "lucide-react";
import { api } from "../api/client";

/**
 * Dashboard ADMIN da frente de saneamento (camada em validacao).
 * Consome apenas dados mascarados/agregados das rotas /api/admin/saneamento/*.
 */

type Status = {
  habilitado: boolean;
  modoResolvido: string;
  ruleVersion: string;
  ultimoRun: {
    id: string;
    startedAt: string;
    finishedAt: string | null;
    status: string;
    mode: string;
    sourceDatabase: string;
    ruleVersion: string;
    totalRecords: number;
    totalErrors: number;
  } | null;
  config: Record<string, unknown>;
};

type Metrica = { metricKey: string; metricValue: number; metricGroup: string; description: string };
type RevisaoItem = { cnpjMasked: string; motivo: string; prioridade: string; status: string; observacao: string };

const LABELS: Record<string, string> = {
  entidades_total: "CNPJs/entidades analisados",
  cnpj_valido_unico: "CNPJs válidos (único cadastro)",
  cnpj_valido_duplicado: "CNPJs duplicados (multi cod_pessoa)",
  cnpj_invalido: "CNPJs inválidos",
  cnpj_ausente: "CNPJ ausente no cadastro",
  cadastro_sem_cnpj: "Cadastros sem CNPJ",
  possivel_pj_como_pf: "Possíveis PJ cadastradas como PF",
  sem_processo: "Sem processo autuado",
  com_processo: "Com processo autuado",
  irregular_transito_8_anos: "Irregular transitada (8 anos)",
  revisao_manual: "Para revisão manual",
  candidato_certidao_1: "Candidatas — certidão modelo 1",
  candidato_certidao_2: "Candidatas — certidão modelo 2"
};

export function Saneamento() {
  const [status, setStatus] = useState<Status | null>(null);
  const [metricas, setMetricas] = useState<Metrica[]>([]);
  const [revisao, setRevisao] = useState<RevisaoItem[]>([]);
  const [mensagem, setMensagem] = useState("");
  const [executando, setExecutando] = useState(false);

  async function carregar() {
    const [statusResp, metricasResp, revisaoResp] = await Promise.all([
      api<Status>("/api/admin/saneamento/status"),
      api<{ metricas: Metrica[] }>("/api/admin/saneamento/metrics"),
      api<{ itens: RevisaoItem[] }>("/api/admin/saneamento/revisao-manual")
    ]);
    setStatus(statusResp);
    setMetricas(metricasResp.metricas);
    setRevisao(revisaoResp.itens.slice(0, 20));
  }

  async function executarRun() {
    setExecutando(true);
    setMensagem("");
    try {
      const resultado = await api<{ run: { id: string; totalRecords: number }; relatorio: string }>(
        "/api/admin/saneamento/run",
        { method: "POST", body: JSON.stringify({ notas: "disparado pela UI admin" }) }
      );
      setMensagem(`Run ${resultado.run.id.slice(0, 8)} concluído (${resultado.run.totalRecords} entidades). Relatório: ${resultado.relatorio}`);
      await carregar();
    } catch (error) {
      setMensagem(error instanceof Error ? error.message : "Falha ao executar saneamento.");
    } finally {
      setExecutando(false);
    }
  }

  async function exportar() {
    setMensagem("");
    try {
      const resultado = await api<{ arquivos: Array<{ arquivo: string; formato: string; linhas: number }> }>(
        "/api/admin/saneamento/export"
      );
      setMensagem(`Export gerado: ${resultado.arquivos.map((a) => `${a.formato.toUpperCase()} (${a.linhas} linhas)`).join(", ")} em data/saneamento/exports.`);
    } catch (error) {
      setMensagem(error instanceof Error ? error.message : "Falha ao exportar.");
    }
  }

  useEffect(() => {
    void carregar();
  }, []);

  const valor = (chave: string) => metricas.find((m) => m.metricKey === chave)?.metricValue ?? 0;
  const motivosFrequentes = revisao.reduce<Record<string, number>>((acc, item) => {
    acc[item.motivo] = (acc[item.motivo] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <section className="page-stack">
      <div className="page-title-row">
        <div>
          <h1>Saneamento da base histórica</h1>
          <p>Camada curada local, versionada por execução (run), sobre a réplica somente leitura.</p>
        </div>
        <button className="secondary-button" onClick={() => void carregar()} title="Atualizar">
          <RefreshCcw size={17} />
          Atualizar
        </button>
      </div>

      <div className="error-box" role="alert">
        Camada de saneamento em validação. Não usar como certidão oficial.
      </div>

      {mensagem && <div className={mensagem.includes("Falha") ? "error-box" : "success-box"}>{mensagem}</div>}

      <section className="panel">
        <h2>Última execução</h2>
        {status?.ultimoRun ? (
          <div className="table-wrap">
            <table>
              <tbody>
                <tr><th>Run</th><td><code>{status.ultimoRun.id}</code></td></tr>
                <tr><th>Status</th><td>{status.ultimoRun.status}</td></tr>
                <tr><th>Modo</th><td>{status.ultimoRun.mode} (fonte: {status.ultimoRun.sourceDatabase})</td></tr>
                <tr><th>Regra</th><td><code>{status.ultimoRun.ruleVersion}</code></td></tr>
                <tr><th>Início / fim</th><td>{status.ultimoRun.startedAt} → {status.ultimoRun.finishedAt ?? "(em andamento)"}</td></tr>
                <tr><th>Entidades / erros</th><td>{status.ultimoRun.totalRecords} / {status.ultimoRun.totalErrors}</td></tr>
              </tbody>
            </table>
          </div>
        ) : (
          <p>Nenhuma execução registrada. Rode um saneamento em mock/dry-run.</p>
        )}
        <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
          <button className="primary-button" onClick={() => void executarRun()} disabled={executando}>
            <Play size={17} />
            {executando ? "Executando..." : `Executar saneamento (${status?.modoResolvido ?? "mock/dry-run"}) + relatório`}
          </button>
          <button className="secondary-button" onClick={() => void exportar()}>
            <Download size={17} />
            Exportar CSV/JSON mascarado
          </button>
        </div>
      </section>

      <section className="panel">
        <h2>Indicadores do último run</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Indicador</th><th>Valor</th></tr>
            </thead>
            <tbody>
              {Object.entries(LABELS).map(([chave, rotulo]) => (
                <tr key={chave}>
                  <td>{rotulo}</td>
                  <td>{valor(chave).toLocaleString("pt-BR")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <h2>Principais motivos de revisão manual</h2>
        {Object.keys(motivosFrequentes).length === 0 ? (
          <p>Fila de revisão vazia neste run.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Motivo</th><th>Casos (amostra)</th></tr>
              </thead>
              <tbody>
                {Object.entries(motivosFrequentes)
                  .sort((a, b) => b[1] - a[1])
                  .map(([motivo, total]) => (
                    <tr key={motivo}><td>{motivo}</td><td>{total}</td></tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>Fila de revisão manual (top 20, mascarada)</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>CNPJ</th><th>Motivo</th><th>Prioridade</th><th>Status</th></tr>
            </thead>
            <tbody>
              {revisao.map((item, index) => (
                <tr key={`${item.cnpjMasked}-${index}`}>
                  <td><code>{item.cnpjMasked}</code></td>
                  <td>{item.motivo}</td>
                  <td>{item.prioridade}</td>
                  <td>{item.status}</td>
                </tr>
              ))}
              {revisao.length === 0 && (
                <tr><td colSpan={4}>Sem itens pendentes.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  );
}
