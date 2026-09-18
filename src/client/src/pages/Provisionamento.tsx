import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, Loader2, RefreshCcw, ShieldOff, UserPlus } from "lucide-react";
import {
  listarProvisionamento,
  provisionarUsuario,
  reabilitarAcesso,
  reconciliarProvisionamento,
  revogarCompetencia,
  type PerfilCuradoria,
  type ProvisionamentoAceito,
  type SituacaoUsuario
} from "../api/provisionamento";
import { novaIdempotencyKey } from "../api/curadoria";

/**
 * PROVISIONAMENTO DE IDENTIDADE DA CURADORIA (ADR-022).
 *
 * Esta tela existe porque o piloto dependia de inserir linha à mão no banco. A
 * autenticação vive em sql.js e as chaves estrangeiras da curadoria vivem em
 * SQL Server; criar o usuário só de um lado produzia alguém que autentica,
 * abre a fila e falha no primeiro clique que grava.
 *
 * TRÊS COISAS QUE ESTA TELA FAZ DE PROPÓSITO
 *
 * 1. MOSTRA O ESTADO `PENDENTE_SINCRONIZACAO`. Falha parcial entre os dois
 *    bancos é um estado de primeira classe, não um erro perdido. Escondê-la
 *    seria pior do que o problema original: o administrador acharia que
 *    concedeu competência que não existe.
 *
 * 2. NÃO PEDE SENHA. Quem provisiona não escolhe a senha do outro — o servidor
 *    gera, entrega **uma vez** nesta tela e obriga a troca no primeiro acesso.
 *    Uma senha digitada por um terceiro fica no histórico do navegador.
 *
 * 3. MOSTRA O PERFIL REVOGADO, e não só os vigentes. Revogar marca, não apaga;
 *    esconder o revogado faria a revogação parecer um apagamento.
 */

const PERFIS: Array<{ chave: PerfilCuradoria; rotulo: string; ajuda: string }> = [
  {
    chave: "revisor_cp",
    rotulo: "Revisor (CP)",
    ajuda: "Assume casos, registra a primeira decisão e também confere casos de OUTRA pessoa."
  },
  {
    chave: "conferente_cp",
    rotulo: "Conferente (CP)",
    ajuda: "Mesmo conjunto do revisor. Os dois servidores alternam os papéis caso a caso."
  },
  {
    chave: "supervisor_cp",
    rotulo: "Supervisor (CP)",
    ajuda: "Além do revisor: resolve divergência, publica na camada curada e reabre publicação."
  },
  {
    chave: "admin_tecnico",
    rotulo: "Administração técnica",
    ajuda: "Opera a aplicação e o detector. NÃO decide, NÃO confere e NÃO publica."
  },
  { chave: "auditor", rotulo: "Auditor", ajuda: "Só leitura da fila e da trilha." },
  { chave: "robo", rotulo: "Robô", ajuda: "Registra candidatos. Não aprova nada." }
];

const ROTULO_ESTADO: Record<string, string> = {
  ATIVO: "Ativo",
  PENDENTE_SINCRONIZACAO: "Pendente de sincronização",
  REVOGADO: "Revogado"
};

export function Provisionamento() {
  const [usuarios, setUsuarios] = useState<SituacaoUsuario[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [senhaEntregue, setSenhaEntregue] = useState<ProvisionamentoAceito | null>(null);
  const [mensagem, setMensagem] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const r = await listarProvisionamento();
      setUsuarios(r.usuarios);
    } catch (e) {
      setUsuarios(null);
      setErro(e instanceof Error ? e.message : "Falha ao carregar.");
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const pendentes = (usuarios ?? []).filter((u) => u.estadoProjecao === "PENDENTE_SINCRONIZACAO");

  return (
    <div className="page-stack">
      <div className="page-title-row">
        <h2>Usuários da curadoria</h2>
        <button type="button" className="secondary-button" onClick={() => void carregar()}>
          <RefreshCcw size={16} aria-hidden="true" /> Atualizar
        </button>
      </div>

      <div className="panel" role="note">
        <p className="muted">
          A autenticação e a curadoria guardam dados em <strong>bancos diferentes</strong>. Criar o
          usuário aqui faz as duas coisas: o cadastro que permite entrar no sistema e a{" "}
          <strong>projeção</strong> que permite assinar uma decisão. Se o segundo banco não responder,
          o pedido fica <strong>pendente de sincronização</strong> e pode ser retomado — o usuário
          existe e entra no sistema, mas ainda não decide nada.
        </p>
      </div>

      {erro && (
        <div className="error-box" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>Não foi possível carregar</strong>
            <p className="muted">{erro}</p>
            <p className="muted">
              Isto é diferente de "não há usuários": o sistema não conseguiu responder.
            </p>
          </div>
        </div>
      )}

      {senhaEntregue?.senhaInicial && (
        <div className="panel" role="alert" aria-live="assertive">
          <h3>
            <CheckCircle2 size={18} aria-hidden="true" /> Senha inicial de {senhaEntregue.username}
          </h3>
          <p>
            <code>{senhaEntregue.senhaInicial}</code>
          </p>
          <p className="muted">
            <strong>Anote agora.</strong> Ela não fica guardada em lugar nenhum e não pode ser
            consultada depois. Entregue pessoalmente; o sistema obriga a troca no primeiro acesso.
          </p>
          <button type="button" className="secondary-button" onClick={() => setSenhaEntregue(null)}>
            Já anotei — ocultar
          </button>
        </div>
      )}

      {mensagem && (
        <div className="panel" role="status" aria-live="polite">
          <p>{mensagem}</p>
        </div>
      )}

      {pendentes.length > 0 && (
        <div className="error-box" role="alert">
          <Clock size={18} aria-hidden="true" />
          <div>
            <strong>
              {pendentes.length} provisionamento(s) pendente(s) de sincronização
            </strong>
            <p className="muted">
              Estes usuários existem na base de autenticação e <strong>ainda não têm</strong> a
              projeção no banco da curadoria. Eles entram no sistema e não conseguem decidir. A
              reconciliação retoma de onde parou, sem duplicar nada.
            </p>
            <button
              type="button"
              className="primary-button"
              onClick={async () => {
                try {
                  const r = await reconciliarProvisionamento();
                  setMensagem(
                    `Reconciliação: ${r.concluidos} concluído(s), ${r.aindaPendentes} ainda pendente(s). ` +
                      r.detalhes.map((d) => `${d.username}: ${d.motivo}`).join(" | ")
                  );
                  await carregar();
                } catch (e) {
                  setErro(e instanceof Error ? e.message : "Falha na reconciliação.");
                }
              }}
            >
              Reconciliar agora
            </button>
          </div>
        </div>
      )}

      <FormularioNovoUsuario
        onCriado={async (r) => {
          setSenhaEntregue(r);
          setMensagem(r.aviso);
          await carregar();
        }}
        onErro={setErro}
      />

      {carregando && (
        <p className="muted" role="status">
          <Loader2 size={16} className="spin" aria-hidden="true" /> Carregando usuários…
        </p>
      )}

      {usuarios && usuarios.length === 0 && !carregando && (
        <div className="empty-state">
          <p>Nenhum usuário cadastrado além do administrador inicial.</p>
        </div>
      )}

      {usuarios && usuarios.length > 0 && (
        <div className="panel">
          <table className="curadoria-tabela">
            <caption className="sr-only">Usuários e suas competências de curadoria</caption>
            <thead>
              <tr>
                <th scope="col">Usuário</th>
                <th scope="col">Acesso</th>
                <th scope="col">Projeção</th>
                <th scope="col">Competências</th>
                <th scope="col">Ações</th>
              </tr>
            </thead>
            <tbody>
              {usuarios.map((u) => (
                <LinhaUsuario
                  key={u.origemUserId}
                  usuario={u}
                  onMudou={async (msg) => {
                    setMensagem(msg);
                    await carregar();
                  }}
                  onErro={setErro}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function LinhaUsuario({
  usuario,
  onMudou,
  onErro
}: {
  usuario: SituacaoUsuario;
  onMudou: (mensagem: string) => Promise<void>;
  onErro: (mensagem: string) => void;
}) {
  const [revogando, setRevogando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [desabilitar, setDesabilitar] = useState(false);

  const estado = usuario.estadoProjecao;

  return (
    <tr>
      <th scope="row">
        {usuario.username}
        <br />
        <span className="muted">{usuario.papelLegado}</span>
        {usuario.deveTrocarSenha && (
          <>
            <br />
            <span className="flag" title="Ainda usa a senha inicial gerada pelo servidor">
              deve trocar a senha
            </span>
          </>
        )}
      </th>

      <td>
        {/* Texto, e nao so cor: a §11 pede que a tela funcione sem depender de cor. */}
        {usuario.ativo ? (
          <>
            <CheckCircle2 size={14} aria-hidden="true" /> Habilitado
          </>
        ) : (
          <>
            <ShieldOff size={14} aria-hidden="true" /> Desabilitado
          </>
        )}
      </td>

      <td>
        {estado === null ? (
          <span className="muted">Nunca provisionado</span>
        ) : (
          <>
            {estado === "PENDENTE_SINCRONIZACAO" && <Clock size={14} aria-hidden="true" />}
            {estado === "ATIVO" && <CheckCircle2 size={14} aria-hidden="true" />}
            {estado === "REVOGADO" && <ShieldOff size={14} aria-hidden="true" />}{" "}
            {ROTULO_ESTADO[estado] ?? estado}
            {usuario.ultimoErro && (
              <>
                <br />
                <span className="muted">Último erro: {usuario.ultimoErro}</span>
              </>
            )}
          </>
        )}
      </td>

      <td>
        {usuario.perfisVigentes.length === 0 ? (
          <span className="muted">Nenhuma — não decide, não confere, não publica</span>
        ) : (
          usuario.perfisVigentes.join(", ")
        )}
        {usuario.perfisRevogados.length > 0 && (
          <>
            <br />
            {/* O revogado CONTINUA visivel: revogar marca, nao apaga. */}
            <span className="muted">Revogados: {usuario.perfisRevogados.join(", ")}</span>
          </>
        )}
      </td>

      <td>
        {!revogando && usuario.perfisVigentes.length > 0 && (
          <button type="button" className="secondary-button" onClick={() => setRevogando(true)}>
            Revogar competência
          </button>
        )}
        {!usuario.ativo && (
          <button
            type="button"
            className="secondary-button"
            onClick={async () => {
              try {
                await reabilitarAcesso(usuario.origemUserId);
                await onMudou(
                  `Acesso de ${usuario.username} reabilitado. As competências de curadoria NÃO foram ` +
                    "restauradas: reconceder é um ato separado."
                );
              } catch (e) {
                onErro(e instanceof Error ? e.message : "Falha ao reabilitar.");
              }
            }}
          >
            Reabilitar acesso
          </button>
        )}

        {revogando && (
          <div className="form-stack">
            <label htmlFor={`motivo-${usuario.origemUserId}`}>
              Motivo (a trilha precisa dizer por quê)
            </label>
            <textarea
              id={`motivo-${usuario.origemUserId}`}
              value={motivo}
              rows={2}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ex.: mudança de lotação em 18/09/2026."
            />
            <label className="opcao">
              <input
                type="checkbox"
                checked={desabilitar}
                onChange={(e) => setDesabilitar(e.target.checked)}
              />
              <span>Também desabilitar o acesso e encerrar as sessões</span>
            </label>
            <p className="muted">
              Revogar <strong>não apaga</strong> as decisões que esta pessoa já registrou: elas
              continuam sendo dela, e a trilha é permanente.
            </p>
            <div className="button-row">
              <button
                type="button"
                className="primary-button"
                disabled={motivo.trim().length < 10}
                onClick={async () => {
                  try {
                    const r = await revogarCompetencia(
                      {
                        origemUserId: usuario.origemUserId,
                        perfis: usuario.perfisVigentes,
                        motivo,
                        desabilitarAcesso: desabilitar
                      },
                      novaIdempotencyKey()
                    );
                    setRevogando(false);
                    setMotivo("");
                    await onMudou(
                      `Revogado de ${r.username}: ${r.revogados.join(", ") || "nada vigente"}.` +
                        (r.acessoDesabilitado
                          ? ` Acesso desabilitado; ${r.sessoesEncerradas} sessão(ões) encerrada(s).`
                          : "")
                    );
                  } catch (e) {
                    onErro(e instanceof Error ? e.message : "Falha ao revogar.");
                  }
                }}
              >
                Confirmar revogação
              </button>
              <button type="button" className="secondary-button" onClick={() => setRevogando(false)}>
                Cancelar
              </button>
            </div>
          </div>
        )}
      </td>
    </tr>
  );
}

function FormularioNovoUsuario({
  onCriado,
  onErro
}: {
  onCriado: (r: ProvisionamentoAceito) => Promise<void>;
  onErro: (mensagem: string) => void;
}) {
  const [username, setUsername] = useState("");
  const [papelLegado, setPapelLegado] = useState<"admin" | "analista" | "visualizador">("analista");
  const [perfis, setPerfis] = useState<PerfilCuradoria[]>(["revisor_cp", "conferente_cp"]);
  const [podeVerCnpjIntegral, setPodeVerCnpjIntegral] = useState(false);
  const [vincular, setVincular] = useState(false);
  const [enviando, setEnviando] = useState(false);

  function alternar(perfil: PerfilCuradoria): void {
    setPerfis((atual) =>
      atual.includes(perfil) ? atual.filter((p) => p !== perfil) : [...atual, perfil]
    );
  }

  return (
    <section className="panel" aria-labelledby="titulo-novo-usuario">
      <h3 id="titulo-novo-usuario">
        <UserPlus size={18} aria-hidden="true" /> Cadastrar servidor da Coordenadoria Processual
      </h3>

      <div className="form-stack">
        <label htmlFor="novo-username">Nome de usuário</label>
        <input
          id="novo-username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="ex.: servidor.sobrenome"
          aria-describedby="ajuda-username"
        />
        <p id="ajuda-username" className="muted">
          Letras minúsculas, dígitos, ponto, hífen e sublinhado. Sem espaço: dois nomes que só
          diferem por espaço seriam indistinguíveis na tela onde o supervisor confere quem decidiu.
        </p>

        <label htmlFor="novo-papel">Papel no sistema (acesso geral)</label>
        <select
          id="novo-papel"
          value={papelLegado}
          onChange={(e) => setPapelLegado(e.target.value as "admin" | "analista" | "visualizador")}
        >
          <option value="visualizador">Visualizador</option>
          <option value="analista">Analista</option>
          <option value="admin">Administrador</option>
        </select>
        <p className="muted">
          O papel do sistema <strong>não</strong> concede competência de curadoria. Administrador
          técnico não decide, não confere e não publica — isso vem dos perfis abaixo.
        </p>

        <fieldset>
          <legend>Competências de curadoria</legend>
          {PERFIS.map((p) => (
            <div key={p.chave}>
              <label className="opcao" htmlFor={`perfil-${p.chave}`}>
                <input
                  id={`perfil-${p.chave}`}
                  type="checkbox"
                  checked={perfis.includes(p.chave)}
                  onChange={() => alternar(p.chave)}
                />
                <span>{p.rotulo}</span>
              </label>
              <p className="muted ajuda-opcao">{p.ajuda}</p>
            </div>
          ))}
        </fieldset>

        <label className="opcao">
          <input
            type="checkbox"
            checked={podeVerCnpjIntegral}
            onChange={(e) => setPodeVerCnpjIntegral(e.target.checked)}
          />
          <span>Pode ver o CNPJ integral (autorização de dado pessoal, auditada)</span>
        </label>

        <label className="opcao">
          <input type="checkbox" checked={vincular} onChange={(e) => setVincular(e.target.checked)} />
          <span>
            Este nome de usuário já existe e é <strong>a mesma pessoa</strong>
          </span>
        </label>
        <p className="muted">
          Marque somente se tiver certeza. Nome igual não prova que é a mesma pessoa, e reaproveitar
          por coincidência de texto funde duas pessoas numa única autoria de decisão.
        </p>

        <div className="button-row">
          <button
            type="button"
            className="primary-button"
            disabled={enviando || username.trim().length < 3 || perfis.length === 0}
            onClick={async () => {
              setEnviando(true);
              try {
                const r = await provisionarUsuario(
                  {
                    username: username.trim(),
                    papelLegado,
                    perfisCuradoria: perfis,
                    podeVerCnpjIntegral,
                    vincularUsuarioExistente: vincular
                  },
                  novaIdempotencyKey()
                );
                setUsername("");
                setVincular(false);
                await onCriado(r);
              } catch (e) {
                onErro(e instanceof Error ? e.message : "Falha ao provisionar.");
              } finally {
                setEnviando(false);
              }
            }}
          >
            {enviando ? "Provisionando…" : "Provisionar"}
          </button>
        </div>
        <p className="muted">
          A senha inicial é gerada pelo servidor e aparece <strong>uma única vez</strong> depois de
          confirmar. Ela não é armazenada em claro e não pode ser consultada depois.
        </p>
      </div>
    </section>
  );
}
