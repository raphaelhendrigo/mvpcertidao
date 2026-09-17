/**
 * ELEGIBILIDADE DE PUBLICAÇÃO NA CAMADA CURADA (achado 2.C; §2 e §6 do prompt).
 *
 * O PROBLEMA, medido no código atual: `buscarCanonicaPorHash()` em
 * `saneamentoRepository.ts` seleciona pela condição
 *
 *     INNER JOIN saneamento_runs r ON r.id = c.run_id AND r.status = 'concluido'
 *
 * `status = 'concluido'` significa que o robô terminou sem exceção. Não
 * significa que um humano conferiu, nem que a fonte estava atualizada, nem que
 * havia evidência. A §2 é explícita: "Somente decisões humanas aprovadas
 * atualizam a camada curada do próprio sistema".
 *
 * A CORREÇÃO: a elegibilidade é uma função das DECISÕES, não do status do run.
 * O identificador do run continua sendo guardado — como procedência, que é o que
 * ele sempre foi.
 *
 * Esta é a última barreira antes de um dado do robô virar dado curado. Ela
 * recusa por padrão: qualquer dúvida devolve NÃO elegível com motivo.
 *
 * Módulo PURO: sem I/O.
 */

import type { ResultadoDecisao, RodadaDecisao } from "./decisoes";
import { PUBLICACAO_EXIGE_ESTADO, type EstadoCaso } from "./estadosCaso";
import { exigeDoisUsuarios, type AcaoSemantica, type FilaCuradoria } from "./politicaDuplaRevisao";

export type DecisaoRegistrada = {
  autorUsuarioId: number;
  rodada: RodadaDecisao;
  resultado: ResultadoDecisao;
  /** Quantidade de evidências que o revisor declarou ter visto. */
  totalEvidencias: number;
};

export type ContextoPublicacao = {
  casoId: string;
  estado: EstadoCaso;
  fila: FilaCuradoria;
  acao: AcaoSemantica;
  afetaResultadoDaCertidao: boolean;
  decisoes: readonly DecisaoRegistrada[];
  /** Existe proposta aprovada, com valor a gravar? */
  possuiProposta: boolean;
  /**
   * A versão da fonte que sustentou a decisão ainda é a atual?
   * §10.4: se a fonte mudou, revalidar antes de publicar.
   */
  fonteAindaAtual: boolean;
};

export const CODIGOS_RECUSA_PUBLICACAO = [
  "ESTADO_NAO_VALIDADO",
  "SEM_PROPOSTA",
  "SEM_DECISAO_HUMANA",
  "DUPLA_REVISAO_AUSENTE",
  "REVISORES_NAO_DISTINTOS",
  "DECISAO_NAO_CONCLUSIVA",
  "SEM_EVIDENCIA",
  "FONTE_DESATUALIZADA"
] as const;

export type CodigoRecusaPublicacao = (typeof CODIGOS_RECUSA_PUBLICACAO)[number];

export type ElegibilidadePublicacao =
  | { elegivel: true; decisoesAprovadoras: readonly DecisaoRegistrada[] }
  | { elegivel: false; codigo: CodigoRecusaPublicacao; mensagem: string };

/**
 * Resultados que NÃO sustentam publicação, mesmo tendo sido decididos por
 * humano. Abster-se é uma decisão legítima — só não é uma aprovação.
 */
const RESULTADOS_NAO_PUBLICAVEIS: readonly ResultadoDecisao[] = [
  "EVIDENCIA_INSUFICIENTE",
  "ENCAMINHAR_SUPERVISAO",
  "REABRIR",
  "REJEITAR_SUSPEITA",
  "NAO_APLICAVEL",
  // Confirmar que existe um problema nao produz valor a gravar (§10.2).
  "CONFIRMAR_PROBLEMA"
];

/**
 * Decide se um caso pode alimentar a camada curada.
 *
 * NÃO recebe status de run de propósito. Se um chamador quiser publicar com base
 * em "o robô terminou", não há parâmetro por onde fazê-lo.
 */
export function avaliarElegibilidadePublicacao(ctx: ContextoPublicacao): ElegibilidadePublicacao {
  if (ctx.estado !== PUBLICACAO_EXIGE_ESTADO) {
    return {
      elegivel: false,
      codigo: "ESTADO_NAO_VALIDADO",
      mensagem:
        `O caso ${ctx.casoId} esta em ${ctx.estado}; a publicacao exige ${PUBLICACAO_EXIGE_ESTADO}. ` +
        "Execucao tecnica concluida nao e homologacao de dados."
    };
  }

  if (!ctx.possuiProposta) {
    return {
      elegivel: false,
      codigo: "SEM_PROPOSTA",
      mensagem:
        "Nao ha proposta aprovada com valor a gravar. Encerrar a investigacao nao completa o cadastro."
    };
  }

  if (!ctx.fonteAindaAtual) {
    return {
      elegivel: false,
      codigo: "FONTE_DESATUALIZADA",
      mensagem:
        "A fonte que sustentou a decisao mudou desde entao. Revalide o caso antes de publicar."
    };
  }

  const aprovadoras = ctx.decisoes.filter((d) => !RESULTADOS_NAO_PUBLICAVEIS.includes(d.resultado));

  if (aprovadoras.length === 0) {
    if (ctx.decisoes.length === 0) {
      return {
        elegivel: false,
        codigo: "SEM_DECISAO_HUMANA",
        mensagem: "Nenhuma decisao humana registrada. Sugestao do robo nao publica."
      };
    }
    return {
      elegivel: false,
      codigo: "DECISAO_NAO_CONCLUSIVA",
      mensagem:
        "As decisoes registradas nao sustentam publicacao (abstencao, rejeicao, encaminhamento " +
        "ou mera confirmacao de que ha problema)."
    };
  }

  if (aprovadoras.some((d) => d.totalEvidencias === 0)) {
    return {
      elegivel: false,
      codigo: "SEM_EVIDENCIA",
      mensagem: "Ha decisao aprovadora sem evidencia registrada. Publicacao exige evidencia."
    };
  }

  const exigencia = exigeDoisUsuarios({
    acao: ctx.acao,
    afetaResultadoDaCertidao: ctx.afetaResultadoDaCertidao,
    fila: ctx.fila
  });

  if (exigencia.exigeDoisUsuarios) {
    // Uma ADJUDICACAO encerra a divergencia e conta como a segunda instancia,
    // desde que o adjudicador nao seja um dos revisores — o que `capacidades`
    // ja recusa no momento de gravar.
    const autores = new Set(aprovadoras.map((d) => d.autorUsuarioId));
    if (aprovadoras.length < 2) {
      return {
        elegivel: false,
        codigo: "DUPLA_REVISAO_AUSENTE",
        mensagem: `${exigencia.motivo} Ha apenas ${aprovadoras.length} decisao aprovadora.`
      };
    }
    if (autores.size < 2) {
      return {
        elegivel: false,
        codigo: "REVISORES_NAO_DISTINTOS",
        mensagem: "As decisoes aprovadoras sao do mesmo usuario. A segunda revisao exige outra pessoa."
      };
    }
  }

  return { elegivel: true, decisoesAprovadoras: aprovadoras };
}

/**
 * §11.2 exige "histórico de reversão; não botão que apague o passado".
 *
 * Reverter é publicar uma NOVA versão que desfaz o efeito, preservando a
 * anterior. Esta função diz o que a reversão precisa carregar para não virar
 * um apagamento disfarçado.
 */
export type PedidoReversao = {
  publicacaoId: string;
  solicitanteUsuarioId: number;
  justificativa: string;
  /** A publicação já foi revertida antes? */
  jaRevertida: boolean;
};

export type ResultadoReversao =
  | { permitida: true }
  | { permitida: false; codigo: "JA_REVERTIDA" | "JUSTIFICATIVA_OBRIGATORIA"; mensagem: string };

export const TAMANHO_MINIMO_JUSTIFICATIVA_REVERSAO = 20;

export function avaliarReversao(pedido: PedidoReversao): ResultadoReversao {
  if (pedido.jaRevertida) {
    return {
      permitida: false,
      codigo: "JA_REVERTIDA",
      mensagem: "Esta publicacao ja foi revertida. Trate a versao vigente."
    };
  }
  const texto = pedido.justificativa.trim();
  if (texto.length < TAMANHO_MINIMO_JUSTIFICATIVA_REVERSAO) {
    return {
      permitida: false,
      codigo: "JUSTIFICATIVA_OBRIGATORIA",
      mensagem:
        `Reverter uma publicacao exige justificativa de ao menos ` +
        `${TAMANHO_MINIMO_JUSTIFICATIVA_REVERSAO} caracteres.`
    };
  }
  return { permitida: true };
}
