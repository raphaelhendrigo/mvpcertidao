/**
 * BOOTSTRAP DOS QUATRO REVISORES PLENOS (ADR-024).
 *
 * Ato de OPERADOR, fora do fluxo HTTP de Usuários, que continua igual (senha
 * gerada pelo servidor e vedação de autoconcessão). As exceções deliberadas:
 *
 *   - senha provisória COMUM e conhecida, lida só de variável de ambiente
 *     efêmera; sai do ambiente do processo logo após a leitura e nunca vai
 *     para argv, log, stdout, arquivo ou resultado;
 *   - sempre `deve_trocar_senha = 1`; a guarda global do servidor impede
 *     qualquer uso além da troca até que ela aconteça;
 *   - o operador pode ser um dos quatro: o ato é registrado na trilha com o
 *     nome do operador e a justificativa citando a ADR.
 *
 * Nome igual não é a mesma pessoa: usuário preexistente que não veio deste
 * bootstrap só é usado com `--vincular-existente <nome>` explícito, e nesse caso
 * papel e flags existentes NÃO são rebaixados nem ampliados em silêncio.
 */
import type { FonteIdentidadeLocal, UsuarioLocal } from "../../db/identidadeLocalRepository";

export const REVISORES_PLENOS = ["ramon", "marcelo", "raphael", "caio"] as const;
export const VARIAVEL_SENHA_INICIAL = "PILOTO_SENHA_INICIAL_REVISORES";
export const ACAO_BOOTSTRAP = "BOOTSTRAP_REVISOR";
export const ACAO_REDEFINICAO = "BOOTSTRAP_REDEFINIR_SENHA";

export type DependenciasBootstrap = {
  local: FonteIdentidadeLocal;
  hash: (senha: string) => Promise<string>;
  /** Já existe evento de bootstrap concluído para este id de origem? */
  jaBootstrapado: (origemUserId: number) => Promise<boolean>;
  /** Projeta principal e aplica `curador_pleno` pelo serviço existente. */
  provisionar: (usuario: UsuarioLocal) => Promise<{ estadoProjecao: string; principalUserId: number | null }>;
  registrarEvento: (e: { origemUserId: number; principalUserId: number | null; username: string; acao: string; motivo: string }) => Promise<void>;
};
export type OpcoesBootstrap = { vincularExistente: readonly string[]; redefinirSenha: readonly string[]; justificativa: string; operador: string; plano: boolean };
export type SituacaoRevisor = { username: string; situacao: "CRIADO" | "JA_PROVISIONADO" | "VINCULADO" | "CONFLITO_NOME_EXISTENTE" | "A_CRIAR";
  ativo: boolean | null; deveTrocarSenha: boolean | null; estadoProjecao: string | null; senhaRedefinida: boolean };

/** Lê e REMOVE a senha do ambiente. Sem valor, recusa. O valor nunca é devolvido em mensagem. */
export function lerSenhaInicial(ambiente: Record<string, string | undefined>): string {
  const senha = ambiente[VARIAVEL_SENHA_INICIAL];
  delete ambiente[VARIAVEL_SENHA_INICIAL];
  if (!senha || !senha.trim()) throw new Error(`BOOTSTRAP_SENHA_AUSENTE: defina ${VARIAVEL_SENHA_INICIAL} so para este comando.`);
  return senha;
}

export async function bootstrapRevisores(deps: DependenciasBootstrap, senha: string | null, opcoes: OpcoesBootstrap): Promise<SituacaoRevisor[]> {
  if ((opcoes.justificativa ?? "").trim().length < 20) throw new Error("BOOTSTRAP_JUSTIFICATIVA_CURTA");
  for (const n of [...opcoes.vincularExistente, ...opcoes.redefinirSenha])
    if (!(REVISORES_PLENOS as readonly string[]).includes(n)) throw new Error(`BOOTSTRAP_USUARIO_FORA_DA_LISTA: ${n}`);
  // 1) Avaliação completa ANTES de qualquer escrita: conflito em um nome recusa o lote inteiro.
  const avaliacao: Array<{ username: string; existente: UsuarioLocal | null; nosso: boolean }> = [];
  for (const username of REVISORES_PLENOS) {
    const existente = await deps.local.buscarUsuarioPorUsername(username);
    avaliacao.push({ username, existente, nosso: existente ? await deps.jaBootstrapado(existente.id) : false });
  }
  const conflitos = avaliacao.filter(a => a.existente && !a.nosso && !opcoes.vincularExistente.includes(a.username));
  if (opcoes.plano || conflitos.length) {
    const situacoes = avaliacao.map(a => ({ username: a.username,
      situacao: !a.existente ? "A_CRIAR" as const : a.nosso ? "JA_PROVISIONADO" as const : opcoes.vincularExistente.includes(a.username) ? "VINCULADO" as const : "CONFLITO_NOME_EXISTENTE" as const,
      ativo: a.existente?.ativo ?? null, deveTrocarSenha: a.existente?.deveTrocarSenha ?? null, estadoProjecao: null, senhaRedefinida: false }));
    if (conflitos.length && !opcoes.plano)
      throw Object.assign(new Error(`BOOTSTRAP_NOME_EXISTENTE: ${conflitos.map(c => c.username).join(",")} ja existe(m) e nao veio deste bootstrap; use --vincular-existente <nome> se for a mesma pessoa.`), { situacoes });
    return situacoes;
  }
  if (senha === null) throw new Error("BOOTSTRAP_SENHA_AUSENTE");
  // 2) Escrita.
  const resultado: SituacaoRevisor[] = [];
  for (const a of avaliacao) {
    let usuario = a.existente;
    let situacao: SituacaoRevisor["situacao"] = a.nosso ? "JA_PROVISIONADO" : "VINCULADO";
    let senhaRedefinida = false;
    if (!usuario) {
      usuario = await deps.local.criarUsuario({ username: a.username, passwordHash: await deps.hash(senha), role: "analista", canViewFullCnpj: true, deveTrocarSenha: true });
      situacao = "CRIADO";
    } else if (opcoes.redefinirSenha.includes(a.username)) {
      // Volta à provisória e derruba sessões: a pessoa troca de novo no próximo login.
      await deps.local.definirSenha(usuario.id, await deps.hash(senha), true);
      await deps.local.encerrarSessoes(usuario.id);
      senhaRedefinida = true;
    }
    const projecao = await deps.provisionar(usuario);
    if (projecao.estadoProjecao !== "ATIVO") throw new Error(`BOOTSTRAP_PROJECAO_${projecao.estadoProjecao}: ${a.username}`);
    // BOOTSTRAP marca a conta como deste ato (reexecução não pede vínculo de novo);
    // a redefinição tem evento próprio, inclusive quando ocorre no mesmo ato do vínculo.
    const evento = (acao: string) => deps.registrarEvento({ origemUserId: usuario!.id, principalUserId: projecao.principalUserId, username: a.username, acao,
      motivo: `ADR-024 bootstrap revisores plenos; operador ${opcoes.operador}; ${situacao}; ${opcoes.justificativa.trim()}`.slice(0, 1000) });
    if (!a.nosso) await evento(ACAO_BOOTSTRAP);
    if (senhaRedefinida) await evento(ACAO_REDEFINICAO);
    const final = (await deps.local.buscarUsuarioPorId(usuario.id))!;
    resultado.push({ username: a.username, situacao, ativo: final.ativo, deveTrocarSenha: final.deveTrocarSenha, estadoProjecao: projecao.estadoProjecao, senhaRedefinida });
  }
  return resultado;
}
