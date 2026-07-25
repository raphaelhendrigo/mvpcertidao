/**
 * TROCA DE SENHA ADMINISTRATIVA (ADR-021 §7).
 *
 *   npm run admin:senha -- --usuario admin
 *   npm run admin:senha -- --usuario admin --encerrar-sessoes
 *
 * POR QUE ESTE COMANDO EXISTE
 * Mudar `ADMIN_INITIAL_PASSWORD` no `.env` **não altera** o usuário já criado:
 * essa variável só é lida na criação do PRIMEIRO admin. A senha efetiva é o
 * hash gravado em `users.password_hash`. Acreditar que editar o `.env` rotaciona
 * a senha é uma falsa sensação de segurança — exatamente o risco levantado no
 * incidente de empacotamento.
 *
 * GARANTIAS
 *   - a senha é lida por prompt OCULTO (sem eco) ou de variável efêmera;
 *   - NUNCA é impressa, ecoada, registrada em log ou passada em argv;
 *   - recusa senha curta ou com valor placeholder;
 *   - grava apenas o hash (bcrypt);
 *   - opcionalmente encerra as sessões ativas do usuário.
 */

import readline from "node:readline";
import { Writable } from "node:stream";
import { env, isPlaceholderSecret } from "../src/server/config/env";
import { getLocalDb } from "../src/server/db/sqlite";
import { hashPassword } from "../src/server/auth/password";

const TAMANHO_MINIMO = 12;

function argumento(nome: string, padrao = ""): string {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : padrao;
}

/** Lê a senha SEM ecoar no terminal. */
async function lerSenhaOculta(rotulo: string): Promise<string> {
  // Variável efêmera permite uso não interativo sem expor em argv (que é
  // visível na lista de processos).
  const doAmbiente = process.env.ADMIN_NEW_PASSWORD;
  if (doAmbiente) return doAmbiente;

  const mudo = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    }
  });

  const rl = readline.createInterface({ input: process.stdin, output: mudo, terminal: true });
  process.stdout.write(rotulo);
  return new Promise<string>((resolve) => {
    rl.question("", (resposta) => {
      rl.close();
      process.stdout.write("\n");
      resolve(resposta);
    });
  });
}

async function main(): Promise<void> {
  const usuario = argumento("usuario", env.ADMIN_INITIAL_USER);
  const encerrarSessoes = process.argv.includes("--encerrar-sessoes");

  if (!usuario) throw new Error("Informe --usuario <login>.");

  const db = await getLocalDb(env.SQLITE_PATH);
  const existente = db.get<{ id: number; username: string; role: string }>(
    "SELECT id, username, role FROM users WHERE username = ?",
    [usuario]
  );
  if (!existente) {
    throw new Error(`Usuario '${usuario}' nao encontrado. Nenhuma alteracao feita.`);
  }
  console.log(`[senha] usuario alvo: ${existente.username} (perfil ${existente.role})`);

  const nova = await lerSenhaOculta("Nova senha (nao sera exibida): ");
  const confirmacao = process.env.ADMIN_NEW_PASSWORD
    ? nova
    : await lerSenhaOculta("Confirme a nova senha: ");

  if (nova !== confirmacao) throw new Error("As senhas nao conferem. Nenhuma alteracao feita.");
  if (nova.trim().length < TAMANHO_MINIMO) {
    throw new Error(`Senha muito curta: minimo de ${TAMANHO_MINIMO} caracteres. Nenhuma alteracao feita.`);
  }
  if (isPlaceholderSecret(nova)) {
    throw new Error("Senha e um valor placeholder. Escolha um segredo real. Nenhuma alteracao feita.");
  }
  if (nova === env.ADMIN_INITIAL_PASSWORD) {
    throw new Error(
      "A nova senha e igual a ADMIN_INITIAL_PASSWORD do .env — que esteve no pacote compartilhado. Escolha outra."
    );
  }

  const hash = await hashPassword(nova);

  // Uma unica unidade atomica: senha + desbloqueio + (opcional) sessoes.
  const statements: Array<{ sql: string; params?: Array<string | number | null> }> = [
    {
      sql: `UPDATE users
               SET password_hash = ?, failed_attempts = 0, locked_until = NULL,
                   updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
      params: [hash, existente.id]
    }
  ];
  if (encerrarSessoes) {
    statements.push({ sql: "DELETE FROM sessions WHERE user_id = ?", params: [existente.id] });
  }
  // Auditoria SEM a senha: registra o ATO, nunca o segredo.
  statements.push({
    sql: `INSERT INTO audit_logs (username, method, route, action, success)
          VALUES (?, 'CLI', 'admin:senha', 'troca_de_senha_administrativa', 1)`,
    params: [existente.username]
  });

  db.runMany(statements);

  console.log("[senha] senha atualizada e tentativas/bloqueio zerados.");
  if (encerrarSessoes) console.log("[senha] sessoes do usuario encerradas: novo login exigido.");
  console.log("[senha] o valor NAO foi impresso nem registrado em log.");
}

main().catch((error: unknown) => {
  console.error(`[senha] ERRO: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
