import { useState } from "react";
import { AlertTriangle, KeyRound } from "lucide-react";
import { trocarPropriaSenha } from "../api/provisionamento";

/**
 * TROCA DA PRÓPRIA SENHA (ADR-022).
 *
 * Exibida como PORTA, e não como aviso, quando o usuário ainda usa a senha
 * inicial gerada pelo servidor. Um banner que se pode ignorar deixaria dois
 * servidores da CP trabalhando meses com a senha que um terceiro digitou e
 * entregou — e a trilha diria que foi aquela pessoa quem decidiu.
 *
 * Exige a senha ATUAL: sem isso, um cookie roubado viraria tomada de conta
 * permanente. Ao concluir, o servidor encerra todas as sessões, inclusive esta —
 * é o que torna a troca eficaz contra uma sessão já comprometida, e por isso a
 * tela avisa que será preciso entrar de novo.
 */
export function TrocarSenha({
  obrigatoria,
  onConcluido,
  onCancelar
}: {
  obrigatoria: boolean;
  onConcluido: () => void;
  onCancelar?: () => void;
}) {
  const [senhaAtual, setSenhaAtual] = useState("");
  const [senhaNova, setSenhaNova] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const divergem = confirmacao.length > 0 && senhaNova !== confirmacao;
  const podeEnviar =
    !ocupado && senhaAtual.length > 0 && senhaNova.length >= 12 && senhaNova === confirmacao;

  return (
    <div className="page-stack">
      <section className="panel" aria-labelledby="titulo-trocar-senha">
        <h2 id="titulo-trocar-senha">
          <KeyRound size={18} aria-hidden="true" /> Defina a sua senha
        </h2>

        {obrigatoria && (
          <p role="note">
            <AlertTriangle size={16} aria-hidden="true" /> Você está usando a senha inicial gerada
            pelo sistema e entregue por outra pessoa. Defina a sua antes de continuar: a trilha
            registra decisões em seu nome.
          </p>
        )}

        {erro && (
          <div className="error-box" role="alert">
            <AlertTriangle size={18} aria-hidden="true" />
            <div>{erro}</div>
          </div>
        )}

        <div className="form-stack">
          <label htmlFor="senha-atual">Senha atual</label>
          <input
            id="senha-atual"
            type="password"
            autoComplete="current-password"
            value={senhaAtual}
            onChange={(e) => setSenhaAtual(e.target.value)}
          />

          <label htmlFor="senha-nova">Senha nova</label>
          <input
            id="senha-nova"
            type="password"
            autoComplete="new-password"
            value={senhaNova}
            onChange={(e) => setSenhaNova(e.target.value)}
            aria-describedby="ajuda-senha"
          />
          <p id="ajuda-senha" className="muted">
            Ao menos 12 caracteres, diferente da senha atual e sem conter a senha provisória comum
            entregue aos revisores (o servidor recusa). Uma frase de quatro ou cinco palavras é mais
            segura e mais fácil de lembrar do que uma sequência com símbolos. Depois da troca todas as
            sessões são encerradas e é preciso entrar de novo.
          </p>

          <label htmlFor="senha-confirmacao">Repita a senha nova</label>
          <input
            id="senha-confirmacao"
            type="password"
            autoComplete="new-password"
            value={confirmacao}
            onChange={(e) => setConfirmacao(e.target.value)}
            aria-invalid={divergem}
          />
          {divergem && (
            <p role="alert" className="muted">
              As duas digitações não são iguais.
            </p>
          )}

          <p className="muted">
            Ao concluir, <strong>todas as suas sessões são encerradas</strong>, inclusive esta. Você
            precisará entrar de novo com a senha nova.
          </p>

          <div className="button-row">
            <button
              type="button"
              className="primary-button"
              disabled={!podeEnviar}
              onClick={async () => {
                setOcupado(true);
                setErro(null);
                try {
                  await trocarPropriaSenha(senhaAtual, senhaNova);
                  onConcluido();
                } catch (e) {
                  setErro(e instanceof Error ? e.message : "Não foi possível trocar a senha.");
                } finally {
                  setOcupado(false);
                }
              }}
            >
              {ocupado ? "Trocando…" : "Trocar a senha"}
            </button>
            {!obrigatoria && onCancelar && (
              <button type="button" className="secondary-button" onClick={onCancelar}>
                Cancelar
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
