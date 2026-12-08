import { useCallback, useEffect, useState } from "react";
import { usePiloto } from "../components/Piloto";
import { AlertTriangle, Database, Info, Loader2, RefreshCcw } from "lucide-react";
import {
  cancelarExecucaoDeteccao,
  listarExecucoesDeteccao,
  obterIndicadores,
  type ExecucaoDeteccao,
  type FilaCuradoria,
  type Indicador,
  type PainelIndicadores,
  type ResumoDeteccao,
  type ValorOpcional
} from "../api/curadoria";

/**
 * INDICADORES DA CURADORIA (§11 do prompt de evolução).
 *
 * A tela NÃO CALCULA NADA. Todos os agregados chegam prontos do servidor, com
 * denominador explícito, e o motivo é duplo: somar no navegador exigiria trazer
 * a fila inteira (lento e uma exposição desnecessária de casos), e uma divisão
 * escrita no JSX é onde `0/0` vira `NaN` ou `100%` conforme quem escreveu.
 *
 * TRÊS REGRAS VISÍVEIS AQUI
 *
 * 1. "Não calculável" é um resultado exibido, com o motivo ao lado. Nenhuma
 *    barra de 100% aparece porque o denominador era zero.
 * 2. Divergência e escalonamento são dois números, nunca um. O estado
 *    persistido é o mesmo para os dois, e somá-los inflaria a taxa de conflito
 *    com casos em que ninguém discordou.
 * 3. Nada é indicado só por cor. Cada aviso tem ícone e frase.
 *
 * O que esta tela NÃO mostra, e não é esquecimento: acurácia, produtividade por
 * pessoa e ganho de qualidade. Não há amostra que sustente esses números, e
 * exibi-los mudaria o comportamento medido.
 */

const FILAS: Array<{ chave: FilaCuradoria; rotulo: string }> = [
  { chave: "OPERACAO", rotulo: "Operação" },
  { chave: "INVESTIGACAO_REGRA", rotulo: "Treinamento e investigação de regra" },
  { chave: "AMOSTRA_OURO", rotulo: "Amostra-ouro (avaliação)" },
  { chave: "PILOTO_REAL", rotulo: "Piloto real (snapshot)" }
];

function formatarPercentual(v: ValorOpcional | null): { texto: string; explicacao: string | null } {
  if (v === null) return { texto: "—", explicacao: null };
  if (!v.calculavel) return { texto: "não calculável", explicacao: v.motivo };
  return { texto: `${(v.valor * 100).toFixed(1)}%`, explicacao: null };
}

export function Indicadores() {
  const piloto = usePiloto();
  const [fila, setFila] = useState<FilaCuradoria>("OPERACAO");
  useEffect(() => {
    if (piloto.ativo) setFila("PILOTO_REAL");
  }, [piloto.ativo]);
  const filasVisiveis = FILAS.filter((f) => (piloto.ativo ? f.chave === "PILOTO_REAL" : f.chave !== "PILOTO_REAL"));
  const [painel, setPainel] = useState<PainelIndicadores | null>(null);
  const [deteccao, setDeteccao] = useState<ResumoDeteccao | null>(null);
  const [execucoes, setExecucoes] = useState<ExecucaoDeteccao[] | null>(null);
  const [geradoEm, setGeradoEm] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [semPermissao, setSemPermissao] = useState(false);
  const [carregando, setCarregando] = useState(true);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    setSemPermissao(false);
    try {
      const r = await obterIndicadores(fila);
      setPainel(r.painel);
      setDeteccao(r.deteccao);
      setGeradoEm(r.geradoEm);
      try {
        const e = await listarExecucoesDeteccao();
        setExecucoes(e.execucoes);
      } catch {
        // Execucoes sao complementares: nao poder le-las nao derruba o painel.
        setExecucoes(null);
      }
    } catch (e) {
      const mensagem = e instanceof Error ? e.message : "Falha ao carregar.";
      setPainel(null);
      setDeteccao(null);
      if (/perfil sem acesso/i.test(mensagem)) setSemPermissao(true);
      else setErro(mensagem);
    } finally {
      setCarregando(false);
    }
  }, [fila]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  return (
    <div className="page-stack">
      <div className="page-title-row">
        <h2>Indicadores da curadoria</h2>
        <div className="curadoria-fila-seletor">
          <label htmlFor="indicadores-fila">Fila</label>
          <select
            id="indicadores-fila"
            value={fila}
            onChange={(e) => setFila(e.target.value as FilaCuradoria)}
          >
            {filasVisiveis.map((f) => (
              <option key={f.chave} value={f.chave}>
                {f.rotulo}
              </option>
            ))}
          </select>
          <button type="button" className="secondary-button" onClick={() => void carregar()}>
            <RefreshCcw size={16} aria-hidden="true" /> Atualizar
          </button>
        </div>
      </div>

      {carregando && (
        <p className="muted" role="status">
          <Loader2 size={16} className="spin" aria-hidden="true" /> Carregando indicadores…
        </p>
      )}

      {semPermissao && (
        <div className="error-box" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>Seu perfil não alcança os indicadores da curadoria</strong>
            <p className="muted">
              Isto não é uma falha: é a autorização funcionando. Procure a administração se precisar
              deste acesso.
            </p>
          </div>
        </div>
      )}

      {erro && (
        <div className="error-box" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>Não foi possível carregar os indicadores</strong>
            <p className="muted">{erro}</p>
            <p className="muted">
              Isto é diferente de "não há dados": o sistema não conseguiu responder, e os números
              abaixo <strong>não</strong> devem ser lidos como zero.
            </p>
            <button type="button" className="secondary-button" onClick={() => void carregar()}>
              Tentar de novo
            </button>
          </div>
        </div>
      )}

      {painel?.ehFilaDeTreinamento && (
        <div className="curadoria-aviso-fila" role="note">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            Estes números são da fila <strong>{painel.fila}</strong>, que não é a de operação. Eles
            medem treinamento ou investigação de regra, e não o trabalho sobre dados reais.
          </span>
        </div>
      )}

      {/*
        O aviso de fila de treinamento ja aparece no bloco acima, em destaque.
        Repeti-lo aqui fazia a mesma frase surgir duas vezes seguidas, o que
        treina o leitor a pular avisos — e o proximo aviso pode ser o que
        importa. Os demais avisos do painel continuam sendo exibidos.
      */}
      {painel?.avisos
        .filter((aviso) => !painel.ehFilaDeTreinamento || !aviso.includes("NAO e a de operacao"))
        .map((aviso) => (
          <div key={aviso} className="panel" role="note">
            <p>
              <Info size={16} aria-hidden="true" /> {aviso}
            </p>
          </div>
        ))}

      {painel && <BlocoIndicadores indicadores={painel.indicadores} />}

      {painel && painel.porEstado.length > 0 && (
        <section className="panel" aria-labelledby="titulo-por-estado">
          <h3 id="titulo-por-estado">Casos por estado</h3>
          <table className="curadoria-tabela">
            <caption className="sr-only">Distribuição dos casos por estado</caption>
            <thead>
              <tr>
                <th scope="col">Estado</th>
                <th scope="col">Casos</th>
                <th scope="col">Espera máxima na fila</th>
              </tr>
            </thead>
            <tbody>
              {painel.porEstado.map((linha) => {
                const idade = painel.idadePorEstado.find((i) => i.estado === linha.estado);
                return (
                  <tr key={linha.estado}>
                    <th scope="row">{linha.estado}</th>
                    <td>{linha.total}</td>
                    <td>
                      {idade?.horas === null || idade === undefined ? (
                        <span className="muted">—</span>
                      ) : (
                        `${idade.horas} h`
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted">
            A coluna mede <strong>espera na fila</strong> desde a última mudança do caso, e não tempo
            de análise: não existe marca separada de "comecei a trabalhar neste caso".
          </p>
        </section>
      )}

      {painel && painel.porAssunto.length > 0 && (
        <section className="panel" aria-labelledby="titulo-por-assunto">
          <h3 id="titulo-por-assunto">Casos por assunto</h3>
          <table className="curadoria-tabela">
            <caption className="sr-only">Distribuição dos casos por assunto</caption>
            <thead>
              <tr>
                <th scope="col">Assunto</th>
                <th scope="col">Casos</th>
              </tr>
            </thead>
            <tbody>
              {painel.porAssunto.map((a) => (
                <tr key={a.assunto}>
                  <th scope="row">{a.assunto}</th>
                  <td>{a.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {deteccao && <BlocoDeteccao resumo={deteccao} />}

      {execucoes && execucoes.length > 0 && (
        <BlocoExecucoes execucoes={execucoes} onMudou={() => void carregar()} />
      )}

      {geradoEm && (
        <p className="muted">
          Números gerados em {new Date(geradoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}.
        </p>
      )}
    </div>
  );
}

function BlocoIndicadores({ indicadores }: { indicadores: Indicador[] }) {
  return (
    <section className="panel" aria-labelledby="titulo-indicadores">
      <h3 id="titulo-indicadores">Situação da fila</h3>
      <table className="curadoria-tabela">
        <caption className="sr-only">Indicadores operacionais</caption>
        <thead>
          <tr>
            <th scope="col">Indicador</th>
            <th scope="col">Valor</th>
            <th scope="col">Sobre</th>
            <th scope="col">Percentual</th>
          </tr>
        </thead>
        <tbody>
          {indicadores.map((i) => {
            const p = formatarPercentual(i.percentual);
            return (
              <tr key={i.chave}>
                <th scope="row">
                  {i.rotulo}
                  <br />
                  <span className="muted">{i.significado}</span>
                </th>
                <td>{i.valor ?? "—"}</td>
                <td>{i.denominador === null ? <span className="muted">—</span> : i.denominador}</td>
                <td>
                  {p.texto}
                  {p.explicacao && (
                    <>
                      <br />
                      <span className="muted">{p.explicacao}</span>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted">
        A coluna <strong>Sobre</strong> é o denominador: o percentual sempre diz sobre o quê foi
        calculado. Onde o denominador é zero, o resultado é <strong>não calculável</strong> — nunca
        100%.
      </p>
    </section>
  );
}

function BlocoDeteccao({ resumo }: { resumo: ResumoDeteccao }) {
  const cobertura = formatarPercentual(resumo.cobertura);
  return (
    <section className="panel" aria-labelledby="titulo-deteccao">
      <h3 id="titulo-deteccao">
        <Database size={18} aria-hidden="true" /> Procedência da fila
      </h3>

      {resumo.avisos.map((aviso) => (
        <p key={aviso} role="note">
          <AlertTriangle size={16} aria-hidden="true" /> {aviso}
        </p>
      ))}

      {resumo.ultimaExecucao ? (
        <dl className="details-grid">
          <dt>Última execução</dt>
          <dd>
            {resumo.ultimaExecucao.estado} — escopo {resumo.ultimaExecucao.escopo}, modo{" "}
            {resumo.ultimaExecucao.modoFonte}
          </dd>
          <dt>Registros lidos</dt>
          <dd>
            {resumo.ultimaExecucao.lidos}
            {resumo.ultimaExecucao.totalDeclarado === null
              ? " (total do recorte não declarado pela fonte)"
              : ` de ${resumo.ultimaExecucao.totalDeclarado} declarados`}
          </dd>
          <dt>Cobertura</dt>
          <dd>
            {cobertura.texto}
            {cobertura.explicacao && (
              <>
                <br />
                <span className="muted">{cobertura.explicacao}</span>
              </>
            )}
          </dd>
          <dt>Casos detectados</dt>
          <dd>{resumo.ultimaExecucao.detectados}</dd>
        </dl>
      ) : (
        <p className="muted">Nenhuma execução do detector registrada.</p>
      )}

      <p className="muted">
        <strong>Atualidade da fonte:</strong> {resumo.atualidadeExplicacao}
      </p>
      {!resumo.atualidadeSustentaConclusao && (
        <p role="note">
          <AlertTriangle size={16} aria-hidden="true" /> Enquanto a atualidade não for confirmada, a
          publicação na camada curada continua bloqueada. Isso é intencional: uma conclusão negativa
          não se apoia em fonte de idade desconhecida.
        </p>
      )}
    </section>
  );
}

function BlocoExecucoes({
  execucoes,
  onMudou
}: {
  execucoes: ExecucaoDeteccao[];
  onMudou: () => void;
}) {
  const [erro, setErro] = useState<string | null>(null);

  return (
    <section className="panel" aria-labelledby="titulo-execucoes">
      <h3 id="titulo-execucoes">Execuções do detector</h3>
      {erro && (
        <p role="alert">
          <AlertTriangle size={16} aria-hidden="true" /> {erro}
        </p>
      )}
      <table className="curadoria-tabela">
        <caption className="sr-only">Execuções recentes do detector</caption>
        <thead>
          <tr>
            <th scope="col">Escopo</th>
            <th scope="col">Estado</th>
            <th scope="col">Cobertura</th>
            <th scope="col">Contagens</th>
            <th scope="col">Checkpoint</th>
            <th scope="col">Ação</th>
          </tr>
        </thead>
        <tbody>
          {execucoes.map((e) => (
            <tr key={e.id}>
              <th scope="row">
                {e.escopo}
                <br />
                <span className="muted">
                  {e.fila} · {e.modoFonte}
                </span>
              </th>
              <td>
                {e.estado}
                {e.truncado && (
                  <>
                    <br />
                    <span className="flag" title="A execução parou num limite antes do fim do recorte">
                      truncada
                    </span>
                  </>
                )}
                {e.motivoEncerramento && (
                  <>
                    <br />
                    <span className="muted">{e.motivoEncerramento}</span>
                  </>
                )}
              </td>
              <td>
                {e.cobertura.fracao === null ? (
                  <>
                    não calculável
                    <br />
                    <span className="muted">{e.cobertura.motivo}</span>
                  </>
                ) : (
                  `${(e.cobertura.fracao * 100).toFixed(1)}%`
                )}
              </td>
              <td>
                lidos {e.contagens.lidos} · detectados {e.contagens.detectados} · duplicados{" "}
                {e.contagens.duplicados} · rejeitados {e.contagens.rejeitados} · erro{" "}
                {e.contagens.comErro}
              </td>
              <td>
                {e.checkpoint ? (
                  <>
                    lote {e.checkpoint.loteSeq}
                    <br />
                    <span className="muted">{e.checkpoint.ultimaChave ?? "(início)"}</span>
                  </>
                ) : (
                  <span className="muted">nenhum</span>
                )}
              </td>
              <td>
                {["CRIADO", "EM_EXECUCAO"].includes(e.estado) && (
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={async () => {
                      const motivo = window.prompt(
                        "Motivo do cancelamento (mínimo 10 caracteres). A execução para no limite do lote seguinte, com checkpoint gravado."
                      );
                      if (!motivo || motivo.trim().length < 10) return;
                      try {
                        await cancelarExecucaoDeteccao(e.id, motivo.trim());
                        onMudou();
                      } catch (err) {
                        setErro(err instanceof Error ? err.message : "Falha ao cancelar.");
                      }
                    }}
                  >
                    Cancelar execução
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">
        O detector é acionado por comando (<code>npm run curadoria:detectar</code>), e não por esta
        tela: a leitura da réplica dura minutos e travaria a aplicação inteira. O que se faz aqui é
        acompanhar e cancelar.
      </p>
    </section>
  );
}
