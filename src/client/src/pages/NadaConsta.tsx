import { FormEvent, useState } from "react";
import { FileText, Printer, Search, ShieldAlert } from "lucide-react";
import { api } from "../api/client";
import type { CnpjResult } from "../types";

function formatCnpjInput(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 14);
  return digits
    .replace(/^(\d{2})(\d)/, "$1.$2")
    .replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1/$2")
    .replace(/(\d{4})(\d)/, "$1-$2");
}

function todayPtBr(): string {
  return new Date().toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });
}

export function NadaConsta() {
  const [cnpj, setCnpj] = useState("");
  const [result, setResult] = useState<CnpjResult | null>(null);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setMessage("");
    setResult(null);

    try {
      const data = await api<CnpjResult>(`/api/certidoes/consulta-cnpj/${encodeURIComponent(cnpj)}`);
      setResult(data);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Falha na consulta.");
    } finally {
      setLoading(false);
    }
  }

  const isNotFound = result?.classification.classe === "CNPJ_NAO_LOCALIZADO_NO_CADASTRO";

  return (
    <section className="page-stack">
      <div className="page-title-row">
        <div>
          <h1>Nada Consta</h1>
          <p>Previa nao oficial quando o CNPJ nao consta no cadastro analisado.</p>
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
          {loading ? "Consultando..." : "Verificar"}
        </button>
      </form>

      {message && <div className="error-box">{message}</div>}

      {result && !isNotFound && (
        <section className="panel">
          <div className="auto-flow review">
            <div className="auto-flow-heading">
              <ShieldAlert size={22} />
              <div>
                <strong>Nada consta nao disponivel</strong>
                <span>{result.classification.classe}</span>
              </div>
            </div>
            <p>
              O CNPJ foi localizado na base analisada. Use a tela Consulta para validar a classificacao,
              os processos relacionados e as evidencias de revisao.
            </p>
            <p>
              <strong>Fluxo:</strong> {result.fluxoAutomatico.status}
            </p>
          </div>
        </section>
      )}

      {result && isNotFound && (
        <section className="certificate-preview">
          <div className="certificate-actions">
            <button className="secondary-button" type="button" onClick={() => window.print()}>
              <Printer size={17} />
              Imprimir
            </button>
          </div>

          <article className="certificate-document">
            <div className="draft-watermark">PREVIA NAO OFICIAL</div>
            <header className="certificate-header">
              <div>
                <strong>MVP Certidoes eTCM</strong>
                <span>Triagem preliminar / base replicada / somente leitura</span>
              </div>
              <FileText size={34} />
            </header>

            <h2>Previa de Nada Consta na Base Analisada</h2>

            <p>
              Certifica-se, para fins de triagem preliminar interna, que o CNPJ abaixo informado
              nao foi localizado no cadastro de pessoa juridica da base replicada analisada no momento da consulta.
            </p>

            <dl className="certificate-fields">
              <div>
                <dt>CNPJ consultado</dt>
                <dd>{result.cnpjMasked}</dd>
              </div>
              <div>
                <dt>Resultado tecnico</dt>
                <dd>CNPJ nao localizado no cadastro analisado</dd>
              </div>
              <div>
                <dt>Origem</dt>
                <dd>{result.source}</dd>
              </div>
              <div>
                <dt>Regra</dt>
                <dd>{result.classification.ruleVersion}</dd>
              </div>
              <div>
                <dt>Data da consulta</dt>
                <dd>{todayPtBr()}</dd>
              </div>
            </dl>

            <div className="certificate-warning">
              Este documento nao e certidao oficial, nao substitui validacao institucional e nao emite
              certidao negativa automaticamente. Ele apenas registra que o CNPJ nao foi encontrado na base
              replicada analisada pela regra vigente.
            </div>
          </article>
        </section>
      )}
    </section>
  );
}
