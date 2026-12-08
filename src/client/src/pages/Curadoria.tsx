import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleSlash, Info, Loader2, RefreshCcw, ShieldQuestion } from "lucide-react";
import {
  assumirCaso,
  liberarCaso,
  listarCasos,
  listarPublicacoes,
  novaIdempotencyKey,
  obterCaso,
  obterSituacao,
  publicarCaso,
  reabrirCaso,
  registrarDecisao,
  type CasoCuradoria,
  type CasoDetalhado,
  type EstadoCaso,
  type FilaCuradoria,
  type PaginaFila,
  type RelacaoCadastral,
  type ResultadoDecisao,
  type PublicacaoDoCaso,
  type SituacaoCuradoria
} from "../api/curadoria";
import { FichaPiloto, PainelSnapshot, usePiloto } from "../components/Piloto";

/**
 * ÁREA DE CURADORIA (§11 do prompt de evolução).
 *
 * Três compromissos que orientaram a tela:
 *
 *   1. "Nenhum caso encontrado" e "não foi possível carregar" são estados
 *      DIFERENTES, e o módulo desabilitado é um TERCEIRO. Confundir os três
 *      levaria o servidor a achar que o trabalho acabou quando o sistema caiu.
 *   2. Nada de botão "corrigir tudo". As oito conclusões são explícitas, e a
 *      relação entre cadastros é escolhida à parte — "mesmo estabelecimento" e
 *      "estabelecimentos da mesma raiz" não são a mesma resposta.
 *   3. Diferença nunca é indicada só por cor: cada sinal tem ícone e texto.
 */

type Aba = "minha-fila" | "disponiveis" | "conferencia" | "divergencias" | "concluidos" | "ajuda";

const ABAS: Array<{ chave: Aba; rotulo: string; estados?: EstadoCaso[]; apenasMinhas?: boolean }> = [
  { chave: "minha-fila", rotulo: "Minha fila", estados: ["EM_ANALISE"], apenasMinhas: true },
  { chave: "disponiveis", rotulo: "Casos disponíveis", estados: ["NOVO", "REABERTO", "AGUARDANDO_EVIDENCIA"] },
  { chave: "conferencia", rotulo: "Segunda conferência", estados: ["AGUARDANDO_CONFERENCIA"] },
  { chave: "divergencias", rotulo: "Dúvidas e divergências", estados: ["DIVERGENTE"] },
  { chave: "concluidos", rotulo: "Concluídos", estados: ["VALIDADO", "REJEITADO", "PUBLICADO_NA_CAMADA_CURADA"] },
  { chave: "ajuda", rotulo: "Ajuda" }
];

/**
 * As três filas, com o aviso que cada uma precisa carregar na tela.
 *
 * §9.2: amostra-ouro não se mistura com operação. Um caso de treino decidido
 * como se fosse real, ou um caso real decidido "só para treinar", são os dois
 * erros que este rótulo permanente existe para impedir.
 */
const FILAS: Array<{ chave: FilaCuradoria; rotulo: string; aviso: string }> = [
  { chave: "OPERACAO", rotulo: "Operação", aviso: "" },
  {
    chave: "INVESTIGACAO_REGRA",
    rotulo: "Treinamento e investigação de regra",
    aviso:
      "Os casos desta fila são SINTÉTICOS ou de investigação de regra. Nada aqui corresponde a uma " +
      "empresa ou processo real, e nenhuma decisão tomada aqui alimenta a camada de apoio."
  },
  {
    chave: "AMOSTRA_OURO",
    rotulo: "Amostra-ouro (avaliação)",
    aviso:
      "Fila da avaliação científica: a decisão do outro revisor fica oculta até você concluir, e a " +
      "sugestão do robô não é exibida. Não use esta fila para trabalho de operação."
  },
  {
    chave: "PILOTO_REAL",
    rotulo: "Piloto real (snapshot)",
    aviso:
      "Casos REAIS de um snapshot CONGELADO. Nenhuma decisão aqui altera o e-TCM ou a certidão oficial: " +
      "a publicação vai só para a camada do banco do piloto. Toda decisão passa por conferência " +
      "independente de outra pessoa, e a classificação legada só aparece depois que você decide."
  }
];

const ROTULO_RESULTADO: Record<ResultadoDecisao, string> = {
  CONFIRMAR_PROBLEMA: "Confirmo que há um problema",
  REJEITAR_SUSPEITA: "O dado está correto — a suspeita é improcedente",
  CONFIRMAR_CORRECAO_PROPOSTA: "A correção sugerida está certa",
  PROPOR_OUTRA_CORRECAO: "A correção certa é outra",
  EVIDENCIA_INSUFICIENTE: "Não dá para decidir: falta evidência",
  NAO_APLICAVEL: "A regra não se aplica a este registro",
  ENCAMINHAR_SUPERVISAO: "Encaminhar à supervisão",
  REABRIR: "Reabrir decisão anterior"
};

const AJUDA_RESULTADO: Record<ResultadoDecisao, string> = {
  CONFIRMAR_PROBLEMA: "Confirma o problema sem afirmar qual é o valor correto.",
  REJEITAR_SUSPEITA: "O robô se enganou: o cadastro está legítimo como está.",
  CONFIRMAR_CORRECAO_PROPOSTA: "Exige evidência registrada.",
  PROPOR_OUTRA_CORRECAO: "Exige indicar a correção e a evidência.",
  EVIDENCIA_INSUFICIENTE: "Abstenção. O caso fica aguardando evidência.",
  NAO_APLICAVEL: "Ex.: o campo não era exigido no período do cadastro.",
  ENCAMINHAR_SUPERVISAO: "A dúvida excede sua alçada.",
  REABRIR: "Só para casos já concluídos."
};

const ROTULO_RELACAO: Record<RelacaoCadastral, string> = {
  MESMO_ESTABELECIMENTO: "O mesmo estabelecimento, cadastrado duas vezes",
  ESTABELECIMENTOS_MESMA_RAIZ: "Estabelecimentos da mesma empresa (matriz e filial)",
  ALIAS_DENOMINACAO_HISTORICA: "Mesma entidade, nome antigo ou abreviado",
  ENTIDADES_DISTINTAS: "São empresas diferentes",
  POSSIVEL_SUCESSAO_A_ANALISAR: "Pode haver sucessão — precisa de análise",
  INCONCLUSIVO: "Não consegui concluir"
};

const ROTULO_ESTADO: Record<EstadoCaso, string> = {
  NOVO: "Novo",
  EM_ANALISE: "Em análise",
  AGUARDANDO_EVIDENCIA: "Aguardando evidência",
  AGUARDANDO_CONFERENCIA: "Aguardando conferência",
  DIVERGENTE: "Divergente",
  VALIDADO: "Validado",
  REJEITADO: "Rejeitado",
  PUBLICADO_NA_CAMADA_CURADA: "Publicado",
  REABERTO: "Reaberto",
  SUPERADO: "Superado"
};

/** Resultados que exigem escolher a relação entre cadastros. */
const EXIGEM_RELACAO: ResultadoDecisao[] = ["CONFIRMAR_PROBLEMA", "CONFIRMAR_CORRECAO_PROPOSTA", "PROPOR_OUTRA_CORRECAO"];

/** Resultados que, pela regra do servidor, exigem justificativa escrita. */
const EXIGEM_JUSTIFICATIVA: ResultadoDecisao[] = [
  "CONFIRMAR_CORRECAO_PROPOSTA",
  "PROPOR_OUTRA_CORRECAO",
  "ENCAMINHAR_SUPERVISAO",
  "REABRIR"
];

const RELACOES_QUE_AFIRMAM_IDENTIDADE: RelacaoCadastral[] = [
  "MESMO_ESTABELECIMENTO",
  "ALIAS_DENOMINACAO_HISTORICA",
  "ENTIDADES_DISTINTAS"
];

type EstadoCarga<T> =
  | { fase: "carregando" }
  | { fase: "pronto"; dados: T }
  | { fase: "erro"; mensagem: string };

export function Curadoria() {
  const piloto = usePiloto();
  const [situacao, setSituacao] = useState<EstadoCarga<SituacaoCuradoria>>({ fase: "carregando" });
  const [aba, setAba] = useState<Aba>("minha-fila");
  /**
   * QUAL FILA. Estava fixo em `OPERACAO`, e o efeito era silencioso: os casos
   * sintéticos do `npm run curadoria:treino` nascem em `INVESTIGACAO_REGRA` e
   * portanto NUNCA apareciam na tela. O ambiente de treinamento existia no
   * banco e não existia para quem ia treinar.
   *
   * A fila é explícita e sempre visível justamente para que ninguém decida num
   * caso de treino pensando que é operação — e vice-versa.
   */
  const [filaSelecionada, setFilaSelecionada] = useState<FilaCuradoria>("OPERACAO");
  const [pagina, setPagina] = useState(1);
  const [fila, setFila] = useState<EstadoCarga<PaginaFila>>({ fase: "carregando" });
  const [casoAberto, setCasoAberto] = useState<string | null>(null);

  // No piloto so existe a fila PILOTO_REAL; fora dele, ela nao aparece.
  useEffect(() => {
    if (piloto.ativo) setFilaSelecionada("PILOTO_REAL");
  }, [piloto.ativo]);
  const filasVisiveis = FILAS.filter((f) => (piloto.ativo ? f.chave === "PILOTO_REAL" : f.chave !== "PILOTO_REAL"));

  const carregarSituacao = useCallback(async () => {
    setSituacao({ fase: "carregando" });
    try {
      setSituacao({ fase: "pronto", dados: await obterSituacao() });
    } catch (erro) {
      setSituacao({ fase: "erro", mensagem: erro instanceof Error ? erro.message : "Falha ao consultar o módulo." });
    }
  }, []);

  const carregarFila = useCallback(async () => {
    const definicao = ABAS.find((a) => a.chave === aba);
    if (!definicao?.estados) return;
    setFila({ fase: "carregando" });
    try {
      const dados = await listarCasos({
        fila: filaSelecionada,
        estados: definicao.estados,
        apenasMinhas: definicao.apenasMinhas,
        pagina,
        tamanhoPagina: 25
      });
      setFila({ fase: "pronto", dados });
    } catch (erro) {
      setFila({ fase: "erro", mensagem: erro instanceof Error ? erro.message : "Falha ao carregar a fila." });
    }
  }, [aba, pagina, filaSelecionada]);

  useEffect(() => {
    void carregarSituacao();
  }, [carregarSituacao]);

  useEffect(() => {
    if (situacao.fase === "pronto" && situacao.dados.disponivel && aba !== "ajuda") void carregarFila();
  }, [situacao, aba, carregarFila]);

  if (situacao.fase === "carregando") {
    return (
      <div className="page-stack">
        <p className="muted" role="status">
          <Loader2 size={16} className="spin" aria-hidden="true" /> Carregando o módulo de curadoria…
        </p>
      </div>
    );
  }

  if (situacao.fase === "erro") {
    return (
      <div className="page-stack">
        <div className="error-box" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>Não foi possível carregar o módulo.</strong>
            <p>{situacao.mensagem}</p>
            <button type="button" className="secondary-button" onClick={() => void carregarSituacao()}>
              <RefreshCcw size={15} aria-hidden="true" /> Tentar de novo
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Módulo desabilitado NÃO é erro: é configuração. Painel informativo.
  if (!situacao.dados.disponivel) {
    const desabilitado = situacao.dados.codigo === "CURADORIA_DESABILITADA";
    return (
      <div className="page-stack">
        <div className={desabilitado ? "panel" : "error-box"} role={desabilitado ? undefined : "alert"}>
          {desabilitado ? <Info size={18} aria-hidden="true" /> : <AlertTriangle size={18} aria-hidden="true" />}
          <div>
            <strong>{desabilitado ? "Módulo de curadoria desabilitado" : "Banco da curadoria indisponível"}</strong>
            <p>{situacao.dados.mensagem}</p>
            {desabilitado && (
              <p className="muted">
                Isto não é uma falha e não há dados perdidos. A fila de revisão só aparece depois que o
                módulo for habilitado pela equipe técnica.
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  const sujeito = situacao.dados.sujeito;
  const podeDecidir = sujeito?.capacidades.includes("curadoria.decisao.registrar") ?? false;

  return (
    <div className="page-stack">
      <div className="page-title-row">
        <h2>Curadoria do saneamento</h2>
        <div className="curadoria-fila-seletor">
          <label htmlFor="curadoria-fila">Fila</label>
          <select
            id="curadoria-fila"
            value={filaSelecionada}
            onChange={(e) => {
              setFilaSelecionada(e.target.value as FilaCuradoria);
              setPagina(1);
              setCasoAberto(null);
            }}
          >
            {filasVisiveis.map((f) => (
              <option key={f.chave} value={f.chave}>
                {f.rotulo}
              </option>
            ))}
          </select>
          <button type="button" className="secondary-button" onClick={() => void carregarFila()}>
            <RefreshCcw size={15} aria-hidden="true" /> Atualizar
          </button>
        </div>
      </div>

      {filaSelecionada !== "OPERACAO" && (
        <div className="curadoria-aviso-fila" role="note">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>{FILAS.find((f) => f.chave === filaSelecionada)?.rotulo}</strong>
            <p>{FILAS.find((f) => f.chave === filaSelecionada)?.aviso}</p>
          </div>
        </div>
      )}

      {piloto.ativo && <PainelSnapshot />}

      {situacao.dados.provisionado === false && (
        <div className="error-box" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>Seu usuário ainda não foi cadastrado no banco da curadoria.</strong>
            <p>
              Você consegue acompanhar a fila, mas nenhuma decisão sua pode ser registrada com autoria
              enquanto esse cadastro não existir. Isso é um passo administrativo da equipe técnica, não
              um problema do seu acesso.
            </p>
          </div>
        </div>
      )}

      {!podeDecidir && (
        <div className="panel" role="note">
          <ShieldQuestion size={18} aria-hidden="true" />
          <div>
            <strong>Você está em modo de leitura.</strong>
            <p>
              Seu acesso permite acompanhar os casos, mas não registrar decisões. Perfis atuais:{" "}
              {sujeito?.perfis.join(", ") || "nenhum"}.
              {sujeito && !sujeito.perfisAtribuidosExplicitamente && (
                <> Nenhum perfil de curadoria foi atribuído a você; peça ao administrador.</>
              )}
            </p>
          </div>
        </div>
      )}

      <nav className="curadoria-abas" aria-label="Seções da curadoria">
        {ABAS.map((a) => (
          <button
            key={a.chave}
            type="button"
            className={`nav-button ${aba === a.chave ? "active" : ""}`}
            aria-current={aba === a.chave ? "page" : undefined}
            onClick={() => {
              setAba(a.chave);
              setPagina(1);
              setCasoAberto(null);
            }}
          >
            {a.rotulo}
          </button>
        ))}
      </nav>

      {aba === "ajuda" ? (
        <Ajuda />
      ) : casoAberto ? (
        <DetalheCaso
          casoId={casoAberto}
          // As capacidades vem da SESSAO, resolvidas pelo servidor. A tela nao
          // deduz nada delas: ela so deixa de oferecer o que seria recusado.
          capacidades={sujeito?.capacidades ?? []}
          onVoltar={() => {
            setCasoAberto(null);
            void carregarFila();
          }}
        />
      ) : (
        <ListaFila
          estado={fila}
          pagina={pagina}
          onPagina={setPagina}
          onAbrir={setCasoAberto}
          onRecarregar={() => void carregarFila()}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function ListaFila({
  estado,
  pagina,
  onPagina,
  onAbrir,
  onRecarregar
}: {
  estado: EstadoCarga<PaginaFila>;
  pagina: number;
  onPagina: (p: number) => void;
  onAbrir: (id: string) => void;
  onRecarregar: () => void;
}) {
  if (estado.fase === "carregando") {
    return (
      <p className="muted" role="status">
        <Loader2 size={16} className="spin" aria-hidden="true" /> Carregando casos…
      </p>
    );
  }

  if (estado.fase === "erro") {
    return (
      <div className="error-box" role="alert">
        <AlertTriangle size={18} aria-hidden="true" />
        <div>
          <strong>Não foi possível carregar a fila.</strong>
          <p>{estado.mensagem}</p>
          <p className="muted">Isto é diferente de não haver casos: o sistema não conseguiu responder.</p>
          <button type="button" className="secondary-button" onClick={onRecarregar}>
            <RefreshCcw size={15} aria-hidden="true" /> Tentar de novo
          </button>
        </div>
      </div>
    );
  }

  const { itens, total, tamanhoPagina } = estado.dados;

  if (itens.length === 0) {
    return (
      <div className="empty-state">
        <CircleSlash size={20} aria-hidden="true" />
        <strong>Nenhum caso nesta seção.</strong>
        <p className="muted">
          A consulta funcionou e o resultado é zero. Se você esperava encontrar casos aqui, verifique os
          filtros ou fale com a equipe técnica.
        </p>
      </div>
    );
  }

  const totalPaginas = Math.max(1, Math.ceil(total / tamanhoPagina));

  return (
    <div className="panel">
      <p className="muted" aria-live="polite">
        Mostrando {itens.length} de <strong>{total}</strong> caso(s) · página {pagina} de {totalPaginas}
      </p>
      <table className="curadoria-tabela">
        <caption className="sr-only">Casos de curadoria</caption>
        <thead>
          <tr>
            <th scope="col">Código</th>
            <th scope="col">Assunto</th>
            <th scope="col">Situação</th>
            <th scope="col">Prioridade</th>
            <th scope="col">Ação</th>
          </tr>
        </thead>
        <tbody>
          {itens.map((caso) => (
            <tr key={caso.id}>
              <td>{caso.codigoPublico}</td>
              <td>
                {caso.assunto}
                {caso.afetaCertidao && (
                  <span className="flag" title="Pode alterar o resultado da certidão">
                    <AlertTriangle size={13} aria-hidden="true" /> afeta certidão
                  </span>
                )}
              </td>
              <td>{ROTULO_ESTADO[caso.estado]}</td>
              <td>{caso.prioridade}</td>
              <td>
                <button type="button" className="secondary-button" onClick={() => onAbrir(caso.id)}>
                  Abrir
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="button-row">
        <button type="button" className="secondary-button" disabled={pagina <= 1} onClick={() => onPagina(pagina - 1)}>
          Página anterior
        </button>
        <button
          type="button"
          className="secondary-button"
          disabled={pagina >= totalPaginas}
          onClick={() => onPagina(pagina + 1)}
        >
          Próxima página
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function DetalheCaso({
  casoId,
  capacidades,
  onVoltar
}: {
  casoId: string;
  capacidades: string[];
  onVoltar: () => void;
}) {
  const [estado, setEstado] = useState<EstadoCarga<CasoDetalhado>>({ fase: "carregando" });
  const [mensagem, setMensagem] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);

  const carregar = useCallback(async () => {
    setEstado({ fase: "carregando" });
    try {
      setEstado({ fase: "pronto", dados: await obterCaso(casoId) });
    } catch (erro) {
      setEstado({ fase: "erro", mensagem: erro instanceof Error ? erro.message : "Falha ao abrir o caso." });
    }
  }, [casoId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  if (estado.fase === "carregando") {
    return (
      <p className="muted" role="status">
        <Loader2 size={16} className="spin" aria-hidden="true" /> Abrindo o caso…
      </p>
    );
  }

  if (estado.fase === "erro") {
    return (
      <div className="error-box" role="alert">
        <AlertTriangle size={18} aria-hidden="true" />
        <div>
          <strong>Não foi possível abrir o caso.</strong>
          <p>{estado.mensagem}</p>
          <button type="button" className="secondary-button" onClick={onVoltar}>
            Voltar à fila
          </button>
        </div>
      </div>
    );
  }

  const { caso, decisoes, primeiroVotoOculto, rodadaCorrente, naturezaPendencia, podeDecidir, motivoBloqueio } =
    estado.dados;

  return (
    <div className="page-stack">
      <button type="button" className="secondary-button" onClick={onVoltar}>
        ← Voltar à fila
      </button>

      {mensagem && (
        <div className={mensagem.tipo === "ok" ? "success-box" : "error-box"} role={mensagem.tipo === "ok" ? "status" : "alert"}>
          {mensagem.tipo === "ok" ? <CheckCircle2 size={18} aria-hidden="true" /> : <AlertTriangle size={18} aria-hidden="true" />}
          <div>{mensagem.texto}</div>
        </div>
      )}

      <section className="panel" aria-labelledby="titulo-caso">
        <h3 id="titulo-caso">O que precisa ser conferido</h3>
        <p>
          <strong>{caso.codigoPublico}</strong> — {caso.assunto}
        </p>
        <dl className="details-grid">
          <div>
            <dt>Situação</dt>
            <dd>{ROTULO_ESTADO[caso.estado]}</dd>
          </div>
          <div>
            <dt>Prioridade</dt>
            <dd>
              {caso.prioridade}
              {caso.motivoPrioridade ? ` — ${caso.motivoPrioridade}` : ""}
            </dd>
          </div>
          <div>
            <dt>Origem</dt>
            <dd>{caso.runId ? `Execução ${caso.runId}` : "Origem não registrada"}</dd>
          </div>
          <div>
            <dt>Versão da fonte</dt>
            <dd>{caso.snapshotId ?? "Não registrada"}</dd>
          </div>
          <div>
            <dt>Revisão exigida</dt>
            <dd>{caso.exigeDoisUsuarios ? "Duas pessoas distintas" : "Revisão simples"}</dd>
          </div>
          <div>
            <dt>Afeta a certidão?</dt>
            <dd>{caso.afetaCertidao ? "Sim — pode mudar o resultado da pesquisa" : "Não"}</dd>
          </div>
        </dl>
      </section>

      {naturezaPendencia !== null && (
        <div className="panel" role="note">
          <Info size={18} aria-hidden="true" />
          <div>
            <strong>
              {naturezaPendencia === "ESCALONAMENTO"
                ? "Aguardando orientação da supervisão"
                : "Os revisores discordaram"}
            </strong>
            <p>
              {naturezaPendencia === "ESCALONAMENTO"
                ? "Os dois revisores concordaram em encaminhar o caso: ninguém discordou de ninguém. " +
                  "O caso espera uma orientação de quem tem alçada para decidi-lo."
                : "As duas revisões chegaram a conclusões incompatíveis. Cabe à supervisão decidir, " +
                  "com justificativa escrita."}
            </p>
          </div>
        </div>
      )}

      {primeiroVotoOculto && (
        <div className="panel" role="note">
          <Info size={18} aria-hidden="true" />
          <div>
            <strong>{caso.fila === "PILOTO_REAL" ? "Conferência independente." : "Revisão às cegas."}</strong>
            <p>
              {caso.fila === "PILOTO_REAL"
                ? "A decisão do primeiro revisor está oculta até você registrar a sua: a conferência precisa ser independente."
                : "Este caso é da amostra de qualidade. A decisão do primeiro revisor está oculta até você concluir a sua, para que ela não influencie seu julgamento."}
            </p>
          </div>
        </div>
      )}

      {caso.fila === "PILOTO_REAL" && (
        <FichaPiloto
          casoId={caso.id}
          podeAmpliar={capacidades.some((c) =>
            ["curadoria.decisao.registrar", "curadoria.conferencia.registrar", "curadoria.divergencia.adjudicar"].includes(c)
          )}
        />
      )}

      <section className="panel" aria-labelledby="titulo-historico">
        <h3 id="titulo-historico">Decisões já registradas</h3>
        {decisoes.length === 0 ? (
          <p className="muted">Nenhuma decisão registrada até agora.</p>
        ) : (
          <ul className="compact-list">
            {decisoes.map((d) => (
              <li key={d.id}>
                <strong>{ROTULO_RESULTADO[d.resultado]}</strong>
                {d.relacao && <> · {ROTULO_RELACAO[d.relacao]}</>}
                <br />
                <span className="muted">
                  {d.rodada.toLowerCase()} · {d.autorUsername ?? `usuário ${d.autorUsuarioId}`} ·{" "}
                  {new Date(d.registradoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}
                </span>
                {d.justificativa && <p>{d.justificativa}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <PainelPublicacao
        caso={caso}
        podePublicar={capacidades.includes("curadoria.publicacao.executar")}
        onMensagem={(tipo, texto) => setMensagem({ tipo, texto })}
        onMudou={() => void carregar()}
      />

      {podeDecidir && rodadaCorrente ? (
        <FormularioDecisao
          caso={caso}
          rodada={rodadaCorrente}
          onConcluido={(texto) => {
            setMensagem({ tipo: "ok", texto });
            void carregar();
          }}
          onFalha={(texto) => setMensagem({ tipo: "erro", texto })}
        />
      ) : (
        <div className="panel" role="note">
          <Info size={18} aria-hidden="true" />
          <div>
            <strong>Você não pode decidir este caso agora.</strong>
            <p>{motivoBloqueio ?? "Assuma a tarefa para registrar uma decisão."}</p>
            {caso.estado === "NOVO" || caso.estado === "REABERTO" || caso.estado === "AGUARDANDO_EVIDENCIA" ? (
              <BotaoAssumir casoId={caso.id} onOk={() => void carregar()} onErro={(t) => setMensagem({ tipo: "erro", texto: t })} />
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function BotaoAssumir({ casoId, onOk, onErro }: { casoId: string; onOk: () => void; onErro: (t: string) => void }) {
  const [ocupado, setOcupado] = useState(false);
  return (
    <button
      type="button"
      className="primary-button"
      disabled={ocupado}
      onClick={async () => {
        setOcupado(true);
        try {
          await assumirCaso(casoId);
          onOk();
        } catch (erro) {
          onErro(erro instanceof Error ? erro.message : "Não foi possível assumir o caso.");
        } finally {
          setOcupado(false);
        }
      }}
    >
      {ocupado ? "Assumindo…" : "Assumir esta tarefa"}
    </button>
  );
}

// ---------------------------------------------------------------------------

function FormularioDecisao({
  caso,
  rodada,
  onConcluido,
  onFalha
}: {
  caso: CasoCuradoria;
  rodada: "PRIMEIRA" | "CONFERENCIA" | "ADJUDICACAO";
  onConcluido: (texto: string) => void;
  onFalha: (texto: string) => void;
}) {
  const [resultado, setResultado] = useState<ResultadoDecisao | null>(null);
  const [relacao, setRelacao] = useState<RelacaoCadastral | "">("");
  const [justificativa, setJustificativa] = useState("");
  const [evidencias, setEvidencias] = useState("");
  const [propoeValor, setPropoeValor] = useState(false);
  const [contradiz, setContradiz] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [erroCampo, setErroCampo] = useState<string | null>(null);

  /**
   * A chave de idempotência é criada UMA vez por composição de decisão e
   * mantida em ref: se o envio falhar por rede, reenviar usa a MESMA chave, e o
   * servidor reconhece a repetição em vez de gravar duas decisões.
   */
  const chaveRef = useRef<string>(novaIdempotencyKey());

  const exigeRelacao = resultado !== null && EXIGEM_RELACAO.includes(resultado);
  const exigeJustificativa =
    resultado !== null &&
    (EXIGEM_JUSTIFICATIVA.includes(resultado) ||
      rodada === "ADJUDICACAO" ||
      contradiz ||
      (relacao !== "" && RELACOES_QUE_AFIRMAM_IDENTIDADE.includes(relacao)));

  const altoImpacto = relacao !== "" && RELACOES_QUE_AFIRMAM_IDENTIDADE.includes(relacao);

  const listaEvidencias = evidencias
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  function validar(): string | null {
    if (!resultado) return "Escolha uma conclusão.";
    if (exigeRelacao && relacao === "") return "Escolha a relação entre os cadastros.";
    if (exigeJustificativa && justificativa.trim().length < 15) {
      return "A justificativa precisa ter ao menos 15 caracteres e permitir que outra pessoa reconstrua seu raciocínio.";
    }
    if (altoImpacto && listaEvidencias.length === 0) {
      return "Afirmar ou negar identidade exige registrar ao menos uma evidência conferida.";
    }
    return null;
  }

  async function enviar() {
    const problema = validar();
    if (problema) {
      setErroCampo(problema);
      return;
    }
    setErroCampo(null);
    setEnviando(true);
    try {
      const r = await registrarDecisao(
        caso.id,
        {
          resultado: resultado!,
          relacao: relacao === "" ? null : relacao,
          justificativa: justificativa.trim() || null,
          evidenciasVistas: listaEvidencias,
          propoeValor,
          contradizEvidencia: contradiz,
          versaoCasoVista: caso.versao
        },
        chaveRef.current
      );
      // Decisão gravada: a próxima composição é outra operação, com chave nova.
      chaveRef.current = novaIdempotencyKey();
      onConcluido(`Decisão registrada. O caso passou de ${ROTULO_ESTADO[r.estadoAnterior]} para ${ROTULO_ESTADO[r.estadoNovo]}. ${r.explicacao}`);
    } catch (erro) {
      onFalha(erro instanceof Error ? erro.message : "Não foi possível registrar a decisão.");
    } finally {
      setEnviando(false);
      setConfirmando(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="titulo-decisao">
      <h3 id="titulo-decisao">Sua decisão</h3>
      <p className="muted">
        Rodada: {rodada === "PRIMEIRA" ? "primeira revisão" : rodada === "CONFERENCIA" ? "segunda conferência" : "adjudicação"}.
        A rodada é determinada pela situação do caso, não por você.
      </p>

      <fieldset className="form-stack">
        <legend>Qual é a sua conclusão?</legend>
        {(Object.keys(ROTULO_RESULTADO) as ResultadoDecisao[])
          .filter((r) => r !== "REABRIR")
          .map((r) => (
            <label key={r} className="decision-item">
              <input
                type="radio"
                name="resultado"
                value={r}
                checked={resultado === r}
                onChange={() => setResultado(r)}
              />
              <span>
                <strong>{ROTULO_RESULTADO[r]}</strong>
                <br />
                <span className="muted">{AJUDA_RESULTADO[r]}</span>
              </span>
            </label>
          ))}
      </fieldset>

      {exigeRelacao && (
        <div className="form-stack">
          <label htmlFor="relacao">Relação entre os cadastros</label>
          <select id="relacao" value={relacao} onChange={(e) => setRelacao(e.target.value as RelacaoCadastral | "")}>
            <option value="">Selecione…</option>
            {(Object.keys(ROTULO_RELACAO) as RelacaoCadastral[]).map((r) => (
              <option key={r} value={r}>
                {ROTULO_RELACAO[r]}
              </option>
            ))}
          </select>
          <p className="muted">
            Matriz e filial <strong>não</strong> são duplicidade: são estabelecimentos da mesma empresa.
          </p>
        </div>
      )}

      <div className="form-stack">
        <label htmlFor="evidencias">
          Evidências conferidas {altoImpacto && <span aria-hidden="true">*</span>}
          <span className="muted"> (uma por linha: processo, folha, consulta)</span>
        </label>
        <textarea
          id="evidencias"
          rows={3}
          value={evidencias}
          onChange={(e) => setEvidencias(e.target.value)}
          aria-describedby="ajuda-evidencias"
        />
        <p id="ajuda-evidencias" className="muted">
          Ex.: <code>TC/000123/2019 fls. 12</code>. Semelhança de nome não é evidência de identidade.
        </p>
      </div>

      <div className="form-stack">
        <label htmlFor="justificativa">
          Justificativa {exigeJustificativa && <span aria-hidden="true">*</span>}
          {exigeJustificativa && <span className="sr-only"> (obrigatória)</span>}
        </label>
        <textarea
          id="justificativa"
          rows={4}
          value={justificativa}
          onChange={(e) => setJustificativa(e.target.value)}
          aria-required={exigeJustificativa}
          aria-invalid={erroCampo !== null && exigeJustificativa}
          aria-describedby={erroCampo ? "erro-decisao" : undefined}
        />
      </div>

      <label className="decision-item">
        <input type="checkbox" checked={propoeValor} onChange={(e) => setPropoeValor(e.target.checked)} />
        <span>Estou propondo um valor a ser gravado</span>
      </label>

      <label className="decision-item">
        <input type="checkbox" checked={contradiz} onChange={(e) => setContradiz(e.target.checked)} />
        <span>Existe evidência que contradiz esta conclusão</span>
      </label>

      {erroCampo && (
        <p id="erro-decisao" className="error-box" role="alert">
          <AlertTriangle size={16} aria-hidden="true" /> {erroCampo}
        </p>
      )}

      {confirmando ? (
        <div className="panel" role="alertdialog" aria-labelledby="confirma-titulo">
          <strong id="confirma-titulo">Confirmar alteração de identidade</strong>
          <p>
            Você está afirmando: <strong>{relacao === "" ? "" : ROTULO_RELACAO[relacao]}</strong>. Isso pode
            mudar quais processos aparecem numa certidão desta empresa.
          </p>
          <div className="button-row">
            <button type="button" className="primary-button" disabled={enviando} onClick={() => void enviar()}>
              {enviando ? "Registrando…" : "Confirmar e registrar"}
            </button>
            <button type="button" className="secondary-button" disabled={enviando} onClick={() => setConfirmando(false)}>
              Voltar e revisar
            </button>
          </div>
        </div>
      ) : (
        <div className="button-row">
          <button
            type="button"
            className="primary-button"
            disabled={enviando}
            onClick={() => {
              const problema = validar();
              if (problema) {
                setErroCampo(problema);
                return;
              }
              setErroCampo(null);
              if (altoImpacto) setConfirmando(true);
              else void enviar();
            }}
          >
            {enviando ? "Registrando…" : "Registrar decisão"}
          </button>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------

function Ajuda() {
  return (
    <section className="panel">
      <h3>Como funciona a revisão</h3>
      <ol className="number-list">
        <li>
          <strong>O robô sugere, você decide.</strong> Nenhuma sugestão do sistema vira dado aprovado sem
          decisão humana.
        </li>
        <li>
          <strong>Assuma a tarefa antes de decidir.</strong> Isso evita que duas pessoas trabalhem no mesmo
          caso. A reserva expira sozinha se você sair.
        </li>
        <li>
          <strong>Casos que mudam identidade ou vínculo exigem duas pessoas.</strong> Quem registrou a
          primeira decisão não confere a própria — o sistema recusa.
        </li>
        <li>
          <strong>Se discordarem, o caso fica pendente</strong> até um responsável autorizado adjudicar.
          Discordância não é erro: é o processo funcionando.
        </li>
        <li>
          <strong>Falta evidência? Diga isso.</strong> "Não dá para decidir" é uma resposta legítima e
          preferível a um palpite.
        </li>
      </ol>

      <h3>O que o sistema nunca faz</h3>
      <ul className="about-list">
        <li>Não escreve nada no e-TCM. A origem permanece inalterada.</li>
        <li>Não preenche um CNPJ ausente por conta própria.</li>
        <li>Não funde cadastros só porque os nomes se parecem.</li>
        <li>Não trata matriz e filial como duplicidade.</li>
        <li>Não transforma "o robô terminou" em "o dado está aprovado".</li>
      </ul>

      <h3>Diferenças que importam</h3>
      <dl className="details-grid">
        <div>
          <dt>Nenhum caso encontrado</dt>
          <dd>A consulta funcionou e o resultado é zero.</dd>
        </div>
        <div>
          <dt>Não foi possível carregar</dt>
          <dd>O sistema não respondeu. Pode haver casos que você não está vendo.</dd>
        </div>
        <div>
          <dt>Módulo desabilitado</dt>
          <dd>Configuração da instalação, não falha.</dd>
        </div>
      </dl>
    </section>
  );
}

/**
 * PUBLICACAO E REABERTURA.
 *
 * Aparece so quando o caso ja esta em `VALIDADO` ou ja foi publicado, e so para
 * quem tem a capacidade — mas esconder o botao NAO e o controle: a rota recusa
 * do mesmo jeito. O que a tela faz e nao oferecer uma acao que seria recusada.
 *
 * O historico mostra a publicacao REVERTIDA junto da vigente, de proposito.
 * Reabrir suspende o conteudo e nao apaga o registro; uma lista que escondesse a
 * revertida faria a reabertura parecer um apagamento.
 */
function PainelPublicacao({
  caso,
  podePublicar,
  onMensagem,
  onMudou
}: {
  caso: CasoCuradoria;
  podePublicar: boolean;
  onMensagem: (tipo: "ok" | "erro", texto: string) => void;
  onMudou: () => void;
}) {
  const [publicacoes, setPublicacoes] = useState<PublicacaoDoCaso[] | null>(null);
  const [motivo, setMotivo] = useState("");
  const [justificativa, setJustificativa] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const publicavel = caso.estado === "VALIDADO";
  const publicado = caso.estado === "PUBLICADO_NA_CAMADA_CURADA";

  useEffect(() => {
    if (!publicavel && !publicado) return;
    listarPublicacoes(caso.id)
      .then((r) => setPublicacoes(r.publicacoes))
      .catch(() => setPublicacoes(null));
  }, [caso.id, publicavel, publicado]);

  if (!publicavel && !publicado) return null;

  return (
    <section className="panel" aria-labelledby="titulo-publicacao">
      <h3 id="titulo-publicacao">Camada curada</h3>

      {publicacoes && publicacoes.length > 0 && (
        <ul className="compact-list">
          {publicacoes.map((p) => (
            <li key={p.publicacaoId}>
              <strong>Versão {p.versao}</strong>
              {" · "}
              {new Date(p.publicadoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}
              <br />
              <span className="muted">
                {p.revertidaEm
                  ? `Revertida em ${new Date(p.revertidaEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} — o conteúdo está suspenso, e o registro permanece.`
                  : `Vigente · ${p.entidadesAtivas} registro(s) ativo(s)`}
              </span>
            </li>
          ))}
        </ul>
      )}

      {!podePublicar && (
        <p className="muted" role="note">
          <Info size={16} aria-hidden="true" /> Seu perfil não publica nem reabre. Publicar e reabrir
          exigem a capacidade de supervisão — tirar conteúdo de circulação tem o mesmo peso de
          colocá-lo.
        </p>
      )}

      {podePublicar && publicavel && (
        <div className="form-stack">
          <label htmlFor="motivo-publicacao">Motivo da publicação</label>
          <textarea
            id="motivo-publicacao"
            rows={3}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder="Ex.: dupla revisão concluída; evidência documental conferida nos autos."
            aria-describedby="ajuda-publicacao"
          />
          <p id="ajuda-publicacao" className="muted">
            A camada curada alimenta consulta institucional. O registro precisa dizer por quê, e a
            publicação fica vinculada às decisões que a sustentam.
          </p>
          <button
            type="button"
            className="primary-button"
            disabled={ocupado || motivo.trim().length < 15}
            onClick={async () => {
              setOcupado(true);
              try {
                const r = await publicarCaso(
                  caso.id,
                  { versaoCasoVista: caso.versao, motivo: motivo.trim() },
                  novaIdempotencyKey()
                );
                onMensagem(
                  "ok",
                  r.repetida
                    ? "Esta publicação já havia sido registrada; nada foi gravado de novo."
                    : `Publicado na camada curada como versão ${r.versao}.`
                );
                setMotivo("");
                onMudou();
              } catch (e) {
                onMensagem("erro", e instanceof Error ? e.message : "Não foi possível publicar.");
              } finally {
                setOcupado(false);
              }
            }}
          >
            {ocupado ? "Publicando…" : "Publicar na camada curada"}
          </button>
        </div>
      )}

      {podePublicar && publicado && (
        <div className="form-stack">
          <label htmlFor="justificativa-reabertura">Justificativa da reabertura</label>
          <textarea
            id="justificativa-reabertura"
            rows={3}
            value={justificativa}
            onChange={(e) => setJustificativa(e.target.value)}
            placeholder="Ex.: evidência nova nos autos contradiz a relação publicada."
            aria-describedby="ajuda-reabertura"
          />
          <p id="ajuda-reabertura" className="muted">
            Reabrir <strong>suspende</strong> o conteúdo publicado e devolve o caso para reanálise. A
            publicação anterior não é apagada: ela fica registrada com quem reverteu, quando e por
            quê.
          </p>
          <button
            type="button"
            className="secondary-button"
            disabled={ocupado || justificativa.trim().length < 20}
            onClick={async () => {
              setOcupado(true);
              try {
                const r = await reabrirCaso(caso.id, {
                  versaoCasoVista: caso.versao,
                  justificativa: justificativa.trim()
                });
                onMensagem("ok", r.aviso);
                setJustificativa("");
                onMudou();
              } catch (e) {
                onMensagem("erro", e instanceof Error ? e.message : "Não foi possível reabrir.");
              } finally {
                setOcupado(false);
              }
            }}
          >
            {ocupado ? "Reabrindo…" : "Reabrir caso publicado"}
          </button>
        </div>
      )}
    </section>
  );
}
