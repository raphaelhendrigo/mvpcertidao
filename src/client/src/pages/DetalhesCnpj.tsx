import type { CnpjResult } from "../types";

type Props = {
  result: CnpjResult | null;
};

export function DetalhesCnpj({ result }: Props) {
  if (!result) {
    return (
      <section className="panel empty-state">
        <h1>Detalhes técnicos</h1>
        <p>Consulte um CNPJ para carregar as agregações técnicas.</p>
      </section>
    );
  }

  return (
    <section className="page-stack">
      <div className="page-title-row">
        <div>
          <h1>Detalhes técnicos</h1>
          <p>{result.cnpjMasked} · {result.classification.classe}</p>
        </div>
      </div>
      <div className="details-grid">
        <section className="panel process-panel">
          <h2>Resultado preliminar padronizado</h2>
          <div className="summary-grid">
            <div><span>Classificacao</span><strong>{result.resultadoPreliminar.classificacao}</strong></div>
            <div><span>Nivel de risco</span><strong>{result.resultadoPreliminar.nivelRisco}</strong></div>
            <div><span>Regra</span><strong>{result.resultadoPreliminar.versaoRegra}</strong></div>
            <div><span>Evidencias usadas</span><strong>{result.resultadoPreliminar.evidenciasUtilizadas.length}</strong></div>
          </div>
          <h3>Justificativa</h3>
          <p>{result.resultadoPreliminar.justificativa}</p>
          <h3>Limitacoes</h3>
          <ul className="compact-list plain">
            {result.resultadoPreliminar.limitacoes.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </section>

        <section className="panel process-panel">
          <h2>Qualidade dos dados</h2>
          <div className="summary-grid">
            <div><span>Nivel</span><strong>{result.dataQuality.nivel}</strong></div>
            <div><span>Score</span><strong>{result.dataQuality.score}/100</strong></div>
            <div><span>Versao</span><strong>{result.dataQuality.version}</strong></div>
            <div><span>Apontamentos</span><strong>{result.dataQuality.issues.length}</strong></div>
          </div>
          <p className="muted">{result.dataQuality.resumo}</p>
        </section>

        <section className="panel process-panel">
          <h2>Fluxo automatico</h2>
          <div className={`auto-flow ${result.fluxoAutomatico.podeSeguirAutomaticamente ? "ok" : "review"}`}>
            <div className="auto-flow-heading">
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

        <section className="panel process-panel">
          <h2>Evidencias para revisao manual</h2>
          {result.fluxoAutomatico.evidencias.length ? (
            <EvidenceTable rows={result.fluxoAutomatico.evidencias} />
          ) : (
            <p className="muted">Nenhuma evidencia de excecao encontrada pela regra atual.</p>
          )}
        </section>

        <section className="panel process-panel">
          <h2>Evidencias padronizadas</h2>
          <StandardEvidenceTable rows={result.evidenciasPadronizadas} />
        </section>

        {result.financeiro && (
          <section className="panel process-panel">
            <h2>Fontes financeiras complementares</h2>
            <p className="muted">
              Status geral: <strong>{result.financeiro.statusGeral}</strong> ·{" "}
              {result.financeiro.totalPossiveisPendencias} possivel(is) pendencia(s) · versao {result.financeiro.version}.
              Semantica pendente de homologacao com NTI/CP; registro localizado exige revisao humana.
            </p>
            <FinanceiroTable rows={result.financeiro.fontes} />
          </section>
        )}

        <section className="panel process-panel">
          <h2>Processos relacionados</h2>
          <p className="muted">
            {result.processosRelacionados.totalReturned} processos retornados
            {result.processosRelacionados.truncated ? `, lista limitada a ${result.processosRelacionados.limit}.` : "."}
          </p>
          <RelatedProcessTable rows={result.processosRelacionados.items} />
        </section>
        <section className="panel process-panel">
          <h2>Pedidos de certidão anteriores</h2>
          <p className="muted">
            A réplica não informa o resultado desses pedidos. Eles servem como referência para conferência e não alteram os achados desta consulta.
          </p>
          {result.pedidosCertidaoAnterioresTruncados && <p className="muted">A lista foi limitada aos 100 pedidos mais recentes.</p>}
          <PriorCertificateRequests rows={result.pedidosCertidaoAnteriores ?? []} />
        </section>
        {Object.entries(result.aggregates).map(([key, rows]) => (
          <section className="panel" key={key}>
            <h2>{label(key)}</h2>
            <AggregateTable rows={rows} />
          </section>
        ))}
      </div>
    </section>
  );
}

function StandardEvidenceTable({ rows }: { rows: CnpjResult["evidenciasPadronizadas"] }) {
  if (!rows.length) return <p className="muted">Nenhuma evidencia padronizada retornada.</p>;
  return (
    <div className="table-wrap compact">
      <table>
        <thead>
          <tr>
            <th>ID</th>
            <th>Tipo</th>
            <th>Origem</th>
            <th>Tabela</th>
            <th>Campo</th>
            <th>Valor</th>
            <th>Peso</th>
            <th>Qualidade</th>
            <th>Descricao</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{row.id}</td>
              <td>{row.tipo}</td>
              <td>{row.origem}</td>
              <td>{row.schema ? `${row.schema}.${row.tabela ?? ""}` : row.tabela ?? "-"}</td>
              <td>{row.campo ?? "-"}</td>
              <td>{row.valorMascarado ?? "-"}</td>
              <td>{row.peso}</td>
              <td>{row.qualidade}</td>
              <td>{row.descricao}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EvidenceTable({ rows }: { rows: CnpjResult["fluxoAutomatico"]["evidencias"] }) {
  return (
    <div className="table-wrap compact">
      <table>
        <thead>
          <tr>
            <th>Severidade</th>
            <th>Codigo</th>
            <th>Processo</th>
            <th>Protocolo</th>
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
              <td>{row.codigo}</td>
              <td>{row.processo ?? "-"}</td>
              <td>{row.codProtocolo ?? "-"}</td>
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

function FinanceiroTable({ rows }: { rows: NonNullable<CnpjResult["financeiro"]>["fontes"] }) {
  return (
    <div className="table-wrap compact">
      <table>
        <thead>
          <tr>
            <th>Fonte</th>
            <th>Papel</th>
            <th>Status</th>
            <th>Registros</th>
            <th>Observacao</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.fonte}>
              <td>{row.fonte}</td>
              <td>{row.papel}</td>
              <td>{row.status}</td>
              <td>{row.totalRegistros}</td>
              <td>{row.observacao}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RelatedProcessTable({ rows }: { rows: CnpjResult["processosRelacionados"]["items"] }) {
  if (!rows.length) return <p className="muted">Nenhum processo relacionado retornado.</p>;
  return (
    <div className="table-wrap compact">
      <table>
        <thead>
          <tr>
            <th>Processo</th>
            <th>cod_protocolo</th>
            <th>cod_pessoa</th>
            <th>Tipo</th>
            <th>Situacao</th>
            <th>Perfil</th>
            <th>Qualificacao</th>
            <th>Origem da busca</th>
            <th>Conferência humana</th>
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
              <td>{row.codPessoa}</td>
              <td>{row.tipoProcesso}</td>
              <td>{row.codSituacao ?? "-"}</td>
              <td>{row.perfilProcessual}</td>
              <td>{row.qualificacao}</td>
              <td>{row.origemBusca ?? "CNPJ"}</td>
              <td>{row.requerConferenciaHumana ? "Obrigatória" : "Não indicada pelo vínculo"}</td>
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
    <div className="table-wrap compact">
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

function label(key: string): string {
  const labels: Record<string, string> = {
    porCodPessoa: "Por cod_pessoa",
    porTipoProcesso: "Por tipo de processo",
    porSituacao: "Por situação",
    porPerfilProcessual: "Por perfil processual",
    porQualificacao: "Por qualificação",
    porJulgamento: "Por julgamento",
    porStatusTransito: "Por status de trânsito"
  };
  return labels[key] ?? key;
}

function AggregateTable({ rows }: { rows: Array<{ chave: string; total: number }> }) {
  if (!rows.length) return <p className="muted">Sem dados para esta agregação.</p>;
  return (
    <div className="table-wrap compact">
      <table>
        <thead>
          <tr>
            <th>Chave</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, 20).map((row) => (
            <tr key={row.chave}>
              <td>{row.chave}</td>
              <td>{row.total}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
