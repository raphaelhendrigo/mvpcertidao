import { AlertTriangle, Eye, FileWarning, History, Loader2, Lock } from "lucide-react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import {
  obterFaixa,
  obterFicha,
  obterFichaAmpliada,
  obterLegado,
  obterSimulacao,
  obterSituacaoPiloto,
  type FaixaPiloto,
  type FichaCaso,
  type LegadoCaso,
  type SimulacaoCertidao,
  type SituacaoPiloto
} from "../api/piloto";

/**
 * COMPONENTES DO PILOTO REAL.
 *
 * A faixa é PERSISTENTE (sticky) e aparece em toda página, inclusive login e
 * emissão, porque o risco que ela evita é justamente alguém esquecer, no meio
 * do trabalho, que está vendo dado real congelado sem efeito oficial.
 */

const ContextoPiloto = createContext<FaixaPiloto>({ ativo: false });

export function usePiloto(): FaixaPiloto {
  return useContext(ContextoPiloto);
}

export function ProvedorPiloto({ children }: { children: ReactNode }) {
  const [faixa, setFaixa] = useState<FaixaPiloto>({ ativo: false });
  useEffect(() => {
    obterFaixa()
      .then(setFaixa)
      .catch(() => setFaixa({ ativo: false }));
  }, []);
  return (
    <ContextoPiloto.Provider value={faixa}>
      {faixa.ativo && (
        <div className="faixa-piloto" role="banner" aria-label="Aviso de ambiente piloto">
          <AlertTriangle size={18} aria-hidden="true" />
          <strong>
            {faixa.texto} — SNAPSHOT DE {faixa.dataSnapshot}
          </strong>
          <span className="faixa-piloto-detalhe">
            {faixa.snapshotId} · release {faixa.commit}
          </span>
        </div>
      )}
      {children}
    </ContextoPiloto.Provider>
  );
}

type Carga<T> = { fase: "carregando" } | { fase: "erro"; mensagem: string } | { fase: "pronto"; dados: T };

function msg(e: unknown): string {
  return e instanceof Error ? e.message : "Falha de comunicação.";
}

/** Idade, cobertura e ondas do snapshot — numerador E denominador, sempre. */
export function PainelSnapshot() {
  const [s, setS] = useState<Carga<SituacaoPiloto>>({ fase: "carregando" });
  useEffect(() => {
    obterSituacaoPiloto()
      .then((dados) => setS({ fase: "pronto", dados }))
      .catch((e) => setS({ fase: "erro", mensagem: msg(e) }));
  }, []);
  if (s.fase === "carregando") return <p className="muted">Carregando a situação do snapshot…</p>;
  if (s.fase === "erro") return <div className="error-box" role="alert"><AlertTriangle size={18} aria-hidden="true" /><div>{s.mensagem}</div></div>;
  const { snapshot, fila, ondas } = s.dados;
  return (
    <section className="panel painel-snapshot" aria-labelledby="titulo-snapshot">
      <h3 id="titulo-snapshot">Snapshot real congelado — {snapshot.snapshotId}</h3>
      <p>
        <strong>{fila.rotuloCobertura}.</strong>
      </p>
      <dl className="details-grid">
        <div>
          <dt>Dados até</dt>
          <dd>
            {snapshot.dataCorteBr} ({snapshot.idadeDias ?? "?"} dias atrás)
          </dd>
        </div>
        <div>
          <dt>Cópia coletada em</dt>
          <dd>{new Date(snapshot.coletadoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</dd>
        </div>
        <div>
          <dt>Cobertura do snapshot</dt>
          <dd>
            {snapshot.cobertura.entidadesUltimoRun} entidades (amostra do saneamento), {snapshot.cobertura.evidenciasTotais} evidências,{" "}
            {snapshot.cobertura.cadastrosTotais} cadastros vinculados
          </dd>
        </div>
        <div>
          <dt>Fila PILOTO_REAL</dt>
          <dd>
            {fila.totalCasos} caso(s):{" "}
            {Object.entries(fila.porEstado)
              .map(([e, n]) => `${n} ${e}`)
              .join(", ") || "vazia"}
          </dd>
        </div>
        <div>
          <dt>Ondas</dt>
          <dd>
            {ondas.map((o) => `onda ${o.numero}: ${o.tamanho} casos (${o.estado.toLowerCase()})`).join("; ") || "nenhuma"}
          </dd>
        </div>
        <div>
          <dt>Revisões legadas</dt>
          <dd>
            {snapshot.cobertura.revisoesLegado} sem revisor nem aprovador identificados — contexto, não dupla revisão
          </dd>
        </div>
      </dl>
      <details>
        <summary>O que este snapshot NÃO permite concluir</summary>
        <ul className="compact-list">
          {snapshot.cobertura.limitacoes.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}

/** Ficha do caso real: nível padrão mascarado; ampliado só com justificativa. */
export function FichaPiloto({ casoId, podeAmpliar }: { casoId: string; podeAmpliar: boolean }) {
  const [f, setF] = useState<Carga<FichaCaso>>({ fase: "carregando" });
  const [justificativa, setJustificativa] = useState("");
  const [erroAmpliar, setErroAmpliar] = useState<string | null>(null);
  const [legado, setLegado] = useState<Carga<LegadoCaso> | null>(null);
  const [sim, setSim] = useState<Carga<SimulacaoCertidao> | null>(null);

  useEffect(() => {
    setF({ fase: "carregando" });
    obterFicha(casoId)
      .then((dados) => setF({ fase: "pronto", dados }))
      .catch((e) => setF({ fase: "erro", mensagem: msg(e) }));
  }, [casoId]);

  if (f.fase === "carregando") return <p className="muted"><Loader2 size={16} className="spin" aria-hidden="true" /> Carregando a ficha…</p>;
  if (f.fase === "erro") return <div className="error-box" role="alert"><AlertTriangle size={18} aria-hidden="true" /><div>{f.mensagem}</div></div>;
  const d = f.dados;

  return (
    <section className="panel ficha-piloto" aria-labelledby="titulo-ficha">
      <h3 id="titulo-ficha">
        Evidências do snapshot {d.nivel === "AMPLIADO" ? "(visão ampliada — registrada)" : "(visão mascarada)"}
      </h3>
      <p className="muted">
        Onda {d.procedencia.onda} ({d.procedencia.tamanhoOnda} casos) · estrato {d.procedencia.estrato} · {d.procedencia.motivoSelecao}
      </p>
      {d.entidade && (
        <dl className="details-grid">
          <div><dt>CNPJ</dt><dd>{d.entidade.cnpj} {d.entidade.cnpjValido ? "(válido)" : "(inválido ou ausente)"}</dd></div>
          <div><dt>Classe atribuída pelo robô</dt><dd>{d.entidade.classeDoRobo}</dd></div>
          <div><dt>Cadastros / processos / julgamentos</dt><dd>{d.entidade.totalCadastros} / {d.entidade.totalProcessos} / {d.entidade.totalJulgamentos}</dd></div>
          <div><dt>Sinais sem expor nomes</dt><dd>{d.sinais.nomesDistintos} nome(s) distinto(s) entre {d.sinais.totalCadastros} cadastro(s){d.sinais.todosComMesmoNome ? " — todos com o MESMO nome" : ""}; {d.sinais.suspeitosPfMigrada} suspeito(s) de PF migrada</dd></div>
        </dl>
      )}
      {d.propostas.map((x, i) => (
        <p key={i} className="proposta-robo">
          <strong>Proposta do robô (saneamento, não homologada):</strong> vincular {x.descricao ?? "os cadastros"} à entidade
          canônica {x.entidadeProposta}. “Confirmar correção proposta” aceita esta consolidação; discordar pede outra relação.
        </p>
      ))}
      <table className="tabela-compacta">
        <caption>Cadastros vinculados (letras iguais em “nome” = nome idêntico)</caption>
        <thead><tr><th>Cadastro</th><th>Nome</th><th>Grupo</th><th>Vínculo</th><th>Tem CNPJ</th><th>PF migrada?</th>{d.nivel === "AMPLIADO" && <th>cod_pessoa</th>}</tr></thead>
        <tbody>
          {d.cadastros.map((c) => (
            <tr key={c.rotulo}>
              <td>{c.rotulo}</td><td>{c.nome}</td><td>{c.grupoNome}</td><td>{c.origemMatch} ({c.qualidade})</td>
              <td>{c.temCnpj ? "sim" : "não"}</td><td>{c.possivelPfMigrada ? "suspeita" : "não"}</td>
              {d.nivel === "AMPLIADO" && <td>{c.codPessoa}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <table className="tabela-compacta">
        <caption>Evidências ({d.evidencias.length})</caption>
        <thead><tr><th>Ref.</th><th>Tipo</th><th>Severidade</th><th>Origem</th><th>Processo</th><th>Descrição</th></tr></thead>
        <tbody>
          {d.evidencias.map((e) => (
            <tr key={e.ref}><td>{e.ref}</td><td>{e.tipo}</td><td>{e.severidade}</td><td>{e.origem ?? "—"}</td><td>{e.processo ?? "—"}</td><td>{e.descricao}</td></tr>
          ))}
        </tbody>
      </table>

      {d.nivel === "PADRAO" && podeAmpliar && (
        <div className="panel" role="group" aria-label="Visão ampliada">
          <Lock size={16} aria-hidden="true" />
          <div>
            <label htmlFor="just-ampliar"><strong>Visão ampliada</strong> (prévia do nome, processo e cod_pessoa como estão no snapshot). Use só se indispensável; o acesso fica registrado.</label>
            <textarea id="just-ampliar" rows={2} value={justificativa} onChange={(e) => setJustificativa(e.target.value)} placeholder="Por que é indispensável para decidir este caso?" />
            {erroAmpliar && <p className="erro-campo" role="alert">{erroAmpliar}</p>}
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                setErroAmpliar(null);
                obterFichaAmpliada(casoId, justificativa)
                  .then((dados) => setF({ fase: "pronto", dados }))
                  .catch((e) => setErroAmpliar(msg(e)));
              }}
            >
              <Eye size={15} aria-hidden="true" /> Ver ampliado
            </button>
          </div>
        </div>
      )}

      <div className="acoes-piloto">
        <button
          type="button"
          className="secondary-button"
          onClick={() => {
            setLegado({ fase: "carregando" });
            obterLegado(casoId)
              .then((dados) => setLegado({ fase: "pronto", dados }))
              .catch((e) => setLegado({ fase: "erro", mensagem: msg(e) }));
          }}
        >
          <History size={15} aria-hidden="true" /> Comparar com o legado (após decidir)
        </button>
        <button
          type="button"
          className="secondary-button"
          onClick={() => {
            setSim({ fase: "carregando" });
            obterSimulacao(casoId)
              .then((dados) => setSim({ fase: "pronto", dados }))
              .catch((e) => setSim({ fase: "erro", mensagem: msg(e) }));
          }}
        >
          <FileWarning size={15} aria-hidden="true" /> Simular efeito na certidão (sem validade)
        </button>
      </div>

      {legado?.fase === "erro" && <p className="muted" role="note">{legado.mensagem}</p>}
      {legado?.fase === "pronto" && (
        <div className="legado-nao-homologado" role="note">
          <strong>{legado.dados.rotulo}</strong>
          <p>Classes antigas: {legado.dados.classeCertidao1 ?? "—"} / {legado.dados.classeCertidao2 ?? "—"}</p>
          <ul className="compact-list">
            {legado.dados.revisoes.map((r, i) => (
              <li key={i}>{r.prioridade} · {r.status} · {r.motivo} · revisor identificado: {r.revisorIdentificado ? "sim" : "NÃO"} · aprovador identificado: {r.aprovadorIdentificado ? "sim" : "NÃO"}</li>
            ))}
          </ul>
        </div>
      )}

      {sim?.fase === "erro" && <p className="muted" role="note">{sim.mensagem}</p>}
      {sim?.fase === "pronto" && (
        <div className="simulacao-piloto" role="note" aria-label="Simulação sem validade">
          <div className="marca-dagua" aria-hidden="true">{sim.dados.marcaDagua}</div>
          <strong>{sim.dados.marcaDagua}</strong>
          <p>{sim.dados.aviso}</p>
          <p>Caso {sim.dados.identificacao.caso} · snapshot {sim.dados.identificacao.snapshot} · dados até {sim.dados.identificacao.dadosAte}</p>
          <p><strong>Situação na curadoria:</strong> {sim.dados.situacaoCuradoria}</p>
          <p><strong>Efeito hipotético:</strong> {sim.dados.efeitoHipotetico}</p>
          <p className="muted">{sim.dados.comparacaoLegado.rotulo}: {sim.dados.comparacaoLegado.classeQualidade ?? "—"}</p>
        </div>
      )}
    </section>
  );
}

/** Aviso na página pública de emissão quando o ambiente é o piloto. */
export function AvisoEmissaoNoPiloto() {
  const faixa = usePiloto();
  if (!faixa.ativo) return null;
  return (
    <div className="error-box" role="alert">
      <AlertTriangle size={18} aria-hidden="true" />
      <div>
        <strong>Emissão de certidão indisponível neste ambiente.</strong>
        <p>
          Este é o piloto com dados reais em snapshot, sem efeito na certidão oficial. Nenhuma certidão é emitida aqui.
          Use o serviço oficial.
        </p>
      </div>
    </div>
  );
}
