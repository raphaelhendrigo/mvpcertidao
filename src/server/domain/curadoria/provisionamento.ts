/**
 * POLÍTICA DE PROVISIONAMENTO DE IDENTIDADE DA CURADORIA (ADR-022).
 *
 * Este módulo decide **o que é permitido**; quem executa é
 * `provisionamentoService`, e quem grava é `provisionamentoRepository`. A
 * separação existe porque a política é a parte que precisa ser lida por quem
 * não lê SQL — a CP homologa isto, não o `INSERT`.
 *
 * As quatro regras que este arquivo faz cumprir, e o motivo de cada uma:
 *
 *   1. NINGUÉM SE CONCEDE COMPETÊNCIA NEGOCIAL. Um administrador técnico que
 *      pudesse se dar `revisor_cp` transformaria privilégio de operação em
 *      competência de homologação com um clique — e sem segunda pessoa no
 *      caminho. A segregação de funções da §10 começa aqui, não na conferência.
 *
 *   2. NOME IGUAL NÃO É A MESMA PESSOA. Encontrar um `username` existente não
 *      autoriza reaproveitá-lo: seria fundir duas pessoas por coincidência de
 *      texto, que é a versão humana do achado 2.B (hash de nome usado como
 *      identidade). Reaproveitar exige declaração explícita de quem provisiona.
 *
 *   3. SENHA NÃO TRAFEGA NA REQUISIÇÃO. Quem provisiona não escolhe a senha do
 *      outro: o servidor gera uma, entrega uma vez e obriga a troca. Uma senha
 *      digitada por um terceiro fica no histórico do navegador, no log do proxy
 *      e na memória de quem digitou.
 *
 *   4. PERFIL SEM PRINCIPAL É COMPETÊNCIA ÓRFÃ. A atribuição só conclui depois
 *      de a projeção existir no banco da curadoria. Enquanto não existir, o
 *      pedido fica pendente e VISÍVEL — não concedido.
 *
 * Módulo PURO exceto pelo gerador de senha, que precisa de `crypto` para ser
 * imprevisível. Nenhum I/O de banco ou de rede.
 */

import { createHash, randomInt } from "node:crypto";
import { PERFIS_CURADORIA, type PerfilCuradoria } from "./capacidades";

// ---------------------------------------------------------------------------
// Estados
// ---------------------------------------------------------------------------

/**
 * Estado da PROJEÇÃO, não do usuário.
 *
 * `PENDENTE_SINCRONIZACAO` é o estado que a ADR-022 existe para tornar
 * representável: o usuário já existe na fonte de autenticação e ainda não tem
 * principal no banco da curadoria. Sem ele, essa situação seria um erro perdido
 * e o operador veria "falhou" sobre um trabalho que ficou pela metade.
 */
export const ESTADOS_PROVISIONAMENTO = ["PENDENTE_SINCRONIZACAO", "ATIVO", "REVOGADO"] as const;
export type EstadoProvisionamento = (typeof ESTADOS_PROVISIONAMENTO)[number];

/**
 * Perfis que carregam competência NEGOCIAL — decidir, conferir, adjudicar,
 * publicar. São os que ninguém concede a si mesmo.
 *
 * `admin_tecnico`, `auditor` e `robo` ficam de fora porque não decidem nada:
 * ver o cabeçalho de `capacidades.ts`.
 */
export const PERFIS_DE_COMPETENCIA_NEGOCIAL: readonly PerfilCuradoria[] = [
  "revisor_cp",
  "conferente_cp",
  "supervisor_cp",
  "curador_pleno"
];

export function ehPerfilDeCompetenciaNegocial(perfil: PerfilCuradoria): boolean {
  return PERFIS_DE_COMPETENCIA_NEGOCIAL.includes(perfil);
}

export function ehPerfilConhecido(valor: string): valor is PerfilCuradoria {
  return (PERFIS_CURADORIA as readonly string[]).includes(valor);
}

// ---------------------------------------------------------------------------
// Nome de usuário
// ---------------------------------------------------------------------------

export const TAMANHO_MINIMO_USERNAME = 3;
export const TAMANHO_MAXIMO_USERNAME = 80;

/**
 * Formato aceito: letras, dígitos, ponto, hífen e sublinhado.
 *
 * Sem espaço e sem maiúscula por decisão deliberada: `Ana Silva` e `ana silva`
 * seriam dois usuários distintos que ninguém distingue lendo a tela, e a tela é
 * onde o supervisor confere quem decidiu o quê.
 */
const PADRAO_USERNAME = /^[a-z0-9][a-z0-9._-]*$/;

export type ValidacaoUsername =
  | { valido: true; normalizado: string }
  | { valido: false; codigo: "USERNAME_INVALIDO"; mensagem: string };

export function validarUsername(bruto: string): ValidacaoUsername {
  const normalizado = (bruto ?? "").trim().toLowerCase();

  if (normalizado.length < TAMANHO_MINIMO_USERNAME || normalizado.length > TAMANHO_MAXIMO_USERNAME) {
    return {
      valido: false,
      codigo: "USERNAME_INVALIDO",
      mensagem:
        `O nome de usuario precisa ter de ${TAMANHO_MINIMO_USERNAME} a ${TAMANHO_MAXIMO_USERNAME} ` +
        "caracteres."
    };
  }

  if (!PADRAO_USERNAME.test(normalizado)) {
    return {
      valido: false,
      codigo: "USERNAME_INVALIDO",
      mensagem:
        "Use apenas letras minusculas, digitos, ponto, hifen e sublinhado, comecando por letra ou " +
        "digito. Espaco nao e aceito: dois nomes que so diferem por espaco seriam indistinguiveis " +
        "na tela onde o supervisor confere quem decidiu."
    };
  }

  return { valido: true, normalizado };
}

// ---------------------------------------------------------------------------
// Senha inicial
// ---------------------------------------------------------------------------

export const TAMANHO_SENHA_INICIAL = 20;

/**
 * Alfabeto sem caracteres ambíguos (`0O1lI`) — a senha é lida em voz alta ou
 * copiada de uma tela uma única vez, e um `l` confundido com `1` vira um chamado
 * de suporte que termina em senha trocada por telefone.
 */
const ALFABETO_SENHA = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%*-_";

/**
 * Gera a senha inicial.
 *
 * `randomInt` do `crypto`, não `Math.random`: uma senha previsível entregue a
 * dois servidores da CP seria pior do que nenhuma. Não há semente configurável
 * e não há valor de exemplo em código — de propósito.
 */
export function gerarSenhaInicial(tamanho: number = TAMANHO_SENHA_INICIAL): string {
  let senha = "";
  for (let i = 0; i < tamanho; i += 1) {
    senha += ALFABETO_SENHA[randomInt(0, ALFABETO_SENHA.length)];
  }
  return senha;
}

export const TAMANHO_MINIMO_SENHA = 12;

/**
 * Valores que jamais podem virar senha, mesmo atendendo ao tamanho.
 *
 * A lista não pretende ser uma política de senha completa; ela existe para que
 * a senha de exemplo de um manual não vire a senha real de um servidor.
 */
const SENHAS_PROIBIDAS = new Set([
  "senha",
  "senha123",
  "trocar",
  "trocar123",
  "mudar123",
  "password",
  "123456789012",
  "admin",
  "administrador",
  "curadoria",
  "tcmsp",
  "alterar-esta-senha",
  "definir-depois",
  // Senha provisória comum do bootstrap dos revisores (ADR-024): nunca definitiva.
  "tcmsaneado"
]);
/** Fragmentos que não podem compor a senha definitiva, nem com sufixo. */
const FRAGMENTOS_PROIBIDOS = ["tcmsaneado"];

export type ValidacaoSenha =
  | { valida: true }
  | { valida: false; codigo: "SENHA_FRACA"; mensagem: string };

/**
 * Política mínima para a senha que o próprio usuário define.
 *
 * Tamanho é o fator que mais importa e o único que não se contorna, então é o
 * que se exige. Não se pede "um caractere especial": regras de composição
 * empurram para `Senha@123`, que atende à regra e não resiste a nada.
 */
export function validarSenhaEscolhida(bruta: string): ValidacaoSenha {
  const senha = bruta ?? "";

  if (senha.length < TAMANHO_MINIMO_SENHA) {
    return {
      valida: false,
      codigo: "SENHA_FRACA",
      mensagem: `A senha precisa ter ao menos ${TAMANHO_MINIMO_SENHA} caracteres.`
    };
  }

  const comparavel = senha.trim().toLowerCase();
  if (SENHAS_PROIBIDAS.has(comparavel) || FRAGMENTOS_PROIBIDOS.some((f) => comparavel.includes(f))) {
    return {
      valida: false,
      codigo: "SENHA_FRACA",
      mensagem: "Esta senha e um valor de exemplo conhecido. Escolha outra."
    };
  }

  if (new Set(senha).size < 5) {
    return {
      valida: false,
      codigo: "SENHA_FRACA",
      mensagem: "A senha repete poucos caracteres distintos. Escolha outra."
    };
  }

  return { valida: true };
}

// ---------------------------------------------------------------------------
// Política do pedido
// ---------------------------------------------------------------------------

export type PedidoProvisionamento = {
  username: string;
  /** Papel legado do RBAC existente. Não concede curadoria (ver `capacidades`). */
  papelLegado: "admin" | "analista" | "visualizador";
  perfisCuradoria: readonly string[];
  podeVerCnpjIntegral: boolean;
  /**
   * Quem provisiona declarou, explicitamente, que um `username` já existente é
   * a MESMA pessoa e deve ser reaproveitado. Sem isto, nome repetido é recusa.
   */
  vincularUsuarioExistente: boolean;
};

export type ContextoPedido = {
  /** Id do ator na fonte de autenticação. Vem da sessão. */
  atorOrigemUserId: number;
  atorUsername: string;
  /** O `username` pedido já existe na fonte, e com qual id? */
  usuarioExistenteId: number | null;
};

export const CODIGOS_RECUSA_PROVISIONAMENTO = [
  "USERNAME_INVALIDO",
  "PERFIL_DESCONHECIDO",
  "AUTOCONCESSAO_VEDADA",
  "USUARIO_JA_EXISTE",
  "SEM_PERFIL_SOLICITADO"
] as const;

export type CodigoRecusaProvisionamento = (typeof CODIGOS_RECUSA_PROVISIONAMENTO)[number];

export type AvaliacaoPedido =
  | {
      permitido: true;
      username: string;
      perfis: readonly PerfilCuradoria[];
      /** Reaproveita o usuário existente em vez de criar um novo. */
      reaproveitaExistente: boolean;
    }
  | { permitido: false; codigo: CodigoRecusaProvisionamento; mensagem: string };

/**
 * Avalia o pedido antes de qualquer escrita.
 *
 * Recusa por padrão: qualquer dúvida devolve motivo em vez de tentar acertar.
 */
export function avaliarPedidoProvisionamento(
  pedido: PedidoProvisionamento,
  contexto: ContextoPedido
): AvaliacaoPedido {
  const nome = validarUsername(pedido.username);
  if (!nome.valido) return { permitido: false, codigo: nome.codigo, mensagem: nome.mensagem };

  const desconhecido = pedido.perfisCuradoria.find((p) => !ehPerfilConhecido(p));
  if (desconhecido !== undefined) {
    return {
      permitido: false,
      codigo: "PERFIL_DESCONHECIDO",
      mensagem:
        `Perfil "${desconhecido}" nao existe. Perfis validos: ${PERFIS_CURADORIA.join(", ")}. ` +
        "Conceder um perfil que o sistema nao conhece nao faria nada — e pareceria ter feito."
    };
  }

  const perfis = [...new Set(pedido.perfisCuradoria.filter(ehPerfilConhecido))];

  if (perfis.length === 0) {
    return {
      permitido: false,
      codigo: "SEM_PERFIL_SOLICITADO",
      mensagem:
        "Nenhum perfil de curadoria foi indicado. Um usuario sem perfil nao decide, nao confere e " +
        "nao publica: provisiona-lo sem perfil nao o habilita a nada."
    };
  }

  /**
   * AUTOCONCESSÃO.
   *
   * A comparação é pelo id de ORIGEM, não pelo nome: um ator poderia pedir
   * `Ana.Silva` para si mesmo e o nome normalizado bateria; o que não muda é o
   * id dele na sessão.
   */
  const alvoEhOAtor =
    contexto.usuarioExistenteId !== null && contexto.usuarioExistenteId === contexto.atorOrigemUserId;

  if (alvoEhOAtor) {
    const negociais = perfis.filter(ehPerfilDeCompetenciaNegocial);
    if (negociais.length > 0) {
      return {
        permitido: false,
        codigo: "AUTOCONCESSAO_VEDADA",
        mensagem:
          `O usuario ${contexto.atorUsername} nao pode conceder a si mesmo ${negociais.join(", ")}. ` +
          "Competencia de homologacao e atribuida por outra pessoa; privilegio tecnico nao se " +
          "converte em competencia negocial por um clique."
      };
    }
  }

  if (contexto.usuarioExistenteId !== null && !pedido.vincularUsuarioExistente) {
    return {
      permitido: false,
      codigo: "USUARIO_JA_EXISTE",
      mensagem:
        `Ja existe um usuario chamado "${nome.normalizado}". Nome igual NAO prova que e a mesma ` +
        "pessoa. Se for, confirme o vinculo explicitamente; se nao for, escolha outro nome de " +
        "usuario. Reaproveitar por coincidencia de texto funde duas pessoas numa so autoria."
    };
  }

  return {
    permitido: true,
    username: nome.normalizado,
    perfis,
    reaproveitaExistente: contexto.usuarioExistenteId !== null
  };
}

// ---------------------------------------------------------------------------
// Revogação
// ---------------------------------------------------------------------------

export type PedidoRevogacao = {
  alvoOrigemUserId: number;
  perfis: readonly string[];
  motivo: string;
};

export const TAMANHO_MINIMO_MOTIVO_REVOGACAO = 10;

export type AvaliacaoRevogacao =
  | { permitido: true; perfis: readonly PerfilCuradoria[] }
  | {
      permitido: false;
      codigo: "PERFIL_DESCONHECIDO" | "MOTIVO_OBRIGATORIO" | "SEM_PERFIL_SOLICITADO";
      mensagem: string;
    };

/**
 * Avalia uma revogação.
 *
 * Revogar a si mesmo é PERMITIDO: renunciar à própria competência não é escalada
 * de privilégio, e impedir isso só criaria um caminho manual para o caso em que
 * alguém percebe que não deveria estar naquele papel.
 */
export function avaliarPedidoRevogacao(pedido: PedidoRevogacao): AvaliacaoRevogacao {
  const desconhecido = pedido.perfis.find((p) => !ehPerfilConhecido(p));
  if (desconhecido !== undefined) {
    return {
      permitido: false,
      codigo: "PERFIL_DESCONHECIDO",
      mensagem: `Perfil "${desconhecido}" nao existe.`
    };
  }

  const perfis = [...new Set(pedido.perfis.filter(ehPerfilConhecido))];
  if (perfis.length === 0) {
    return {
      permitido: false,
      codigo: "SEM_PERFIL_SOLICITADO",
      mensagem: "Indique ao menos um perfil a revogar."
    };
  }

  if ((pedido.motivo ?? "").trim().length < TAMANHO_MINIMO_MOTIVO_REVOGACAO) {
    return {
      permitido: false,
      codigo: "MOTIVO_OBRIGATORIO",
      mensagem:
        `Revogar competencia exige motivo de ao menos ${TAMANHO_MINIMO_MOTIVO_REVOGACAO} caracteres. ` +
        "A trilha precisa dizer por que, nao so quando."
    };
  }

  return { permitido: true, perfis };
}

// ---------------------------------------------------------------------------
// Idempotência
// ---------------------------------------------------------------------------

/**
 * Canonicaliza antes de hashear.
 *
 * `JSON.stringify` preserva a ordem de inserção das chaves: reordenar campos do
 * corpo mudaria o hash do mesmo conteúdo, e um reenvio legítimo seria acusado de
 * conflito. Mesma função e mesmo motivo do `curadoriaRepository`.
 */
export function canonicalizarPayload(valor: unknown): unknown {
  if (valor === undefined) return null;
  if (valor === null || typeof valor !== "object") return valor;
  if (Array.isArray(valor)) return valor.map(canonicalizarPayload);
  const entradas = Object.entries(valor as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const saida: Record<string, unknown> = {};
  for (const [chave, v] of entradas) saida[chave] = canonicalizarPayload(v);
  return saida;
}

/**
 * Hash do payload do PEDIDO.
 *
 * Só entram campos que o cliente enviou. Nada derivado do estado do servidor —
 * senão o reenvio recalcularia outro hash e a mesma requisição viraria
 * conflito, que foi exatamente o defeito A-01 da revisão anterior.
 */
export function hashPedidoProvisionamento(pedido: {
  operacao: string;
  atorOrigemUserId: number;
  username: string;
  perfis: readonly string[];
  papelLegado?: string;
  podeVerCnpjIntegral?: boolean;
  motivo?: string;
}): string {
  const canonico = canonicalizarPayload({
    operacao: pedido.operacao,
    atorOrigemUserId: pedido.atorOrigemUserId,
    username: pedido.username.trim().toLowerCase(),
    perfis: [...pedido.perfis].sort(),
    papelLegado: pedido.papelLegado ?? null,
    podeVerCnpjIntegral: pedido.podeVerCnpjIntegral ?? null,
    motivo: pedido.motivo ?? null
  });
  return createHash("sha256").update(JSON.stringify(canonico), "utf8").digest("hex");
}
