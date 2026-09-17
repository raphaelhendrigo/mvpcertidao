/**
 * IDENTIDADE CANÔNICA (achado 2.B do diagnóstico; §6, §8 e §9.1 do prompt).
 *
 * O PROBLEMA, medido no código atual: `chaveCanonica()` em
 * `saneamentoRepository.ts` devolve, quando **não** há CNPJ, o hash do nome
 * normalizado como CHAVE. Dois cadastros homônimos e juridicamente distintos
 * colidem na mesma chave canônica. Como 22.039 dos 25.542 cadastros históricos
 * não têm CNPJ válido (V6.1), esse é o caminho majoritário, não a borda.
 *
 * A CORREÇÃO, e o motivo de ela ser desta forma:
 *
 *   - A identidade é um **UUID próprio**, que não deriva de nenhum dado. Trocar
 *     a razão social de uma entidade não muda quem ela é. Um hash muda.
 *   - O hash de nome vira **índice de blocking**: um hash aponta para VÁRIAS
 *     entidades (relação 1:N), e a função que o consulta devolve uma LISTA de
 *     candidatos. É impossível, pela assinatura, confundir "encontrei um
 *     candidato" com "confirmei a identidade".
 *   - Nada aqui altera `chaveCanonica()`. Os runs históricos dependem dela; a
 *     identidade nova entra AO LADO.
 *
 * Módulo PURO: sem I/O, sem banco.
 */

import { randomUUID } from "node:crypto";

/** Identificador canônico. Opaco por contrato: ninguém interpreta o conteúdo. */
export type IdentidadeCanonica = string;

export function novaIdentidadeCanonica(): IdentidadeCanonica {
  return randomUUID();
}

/**
 * Candidato devolvido por uma busca de blocking. O nome do tipo é deliberado:
 * é um CANDIDATO, não uma entidade resolvida.
 */
export type CandidatoBlocking = {
  entidadeId: IdentidadeCanonica;
  nomePreview: string;
  cnpjMascarado: string | null;
  temCnpjValido: boolean;
  /** Qual estratégia de blocking encontrou este candidato (§9.1). */
  estrategia: EstrategiaBlocking;
};

export const ESTRATEGIAS_BLOCKING = [
  "RAIZ_CNPJ",
  "HASH_NOME_NORMALIZADO",
  "PREFIXO_NOME",
  "ALIAS_CONHECIDO"
] as const;

export type EstrategiaBlocking = (typeof ESTRATEGIAS_BLOCKING)[number];

/**
 * Resultado de uma busca por nome.
 *
 * Note que NÃO existe um caso "IDENTIDADE_ENCONTRADA". Mesmo um único candidato
 * continua sendo candidato: a §6 diz que hash de nome é índice de busca, nunca
 * identidade suficiente. Quem conclui é o revisor.
 */
export type ResolucaoPorNome =
  | { tipo: "NENHUM_CANDIDATO" }
  | { tipo: "CANDIDATO_UNICO"; candidato: CandidatoBlocking; exigeConfirmacaoHumana: true }
  | { tipo: "MULTIPLOS_CANDIDATOS"; candidatos: CandidatoBlocking[]; exigeConfirmacaoHumana: true };

/**
 * Converte a lista crua do índice de blocking no resultado tipado.
 *
 * O teste `identidadeCanonica.test.ts` prova o caso que motivou tudo isto: dois
 * homônimos sem CNPJ produzem MULTIPLOS_CANDIDATOS, e não uma fusão silenciosa.
 */
export function resolverPorHashDeNome(candidatos: readonly CandidatoBlocking[]): ResolucaoPorNome {
  if (candidatos.length === 0) return { tipo: "NENHUM_CANDIDATO" };
  if (candidatos.length === 1) {
    return { tipo: "CANDIDATO_UNICO", candidato: candidatos[0], exigeConfirmacaoHumana: true };
  }
  return { tipo: "MULTIPLOS_CANDIDATOS", candidatos: [...candidatos], exigeConfirmacaoHumana: true };
}

// ---------------------------------------------------------------------------
// Fusão de cluster
// ---------------------------------------------------------------------------

/** Par não ordenado, normalizado para comparação estável. */
function chavePar(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export type EvidenciaDePar = {
  a: IdentidadeCanonica;
  b: IdentidadeCanonica;
  /** Identificadores das evidências que sustentam ESTE par especificamente. */
  evidencias: readonly string[];
};

export type RestricaoNaoLigar = {
  a: IdentidadeCanonica;
  b: IdentidadeCanonica;
  motivo: string;
};

export type PropostaFusao = {
  membros: readonly IdentidadeCanonica[];
  paresComEvidencia: readonly EvidenciaDePar[];
  restricoes: readonly RestricaoNaoLigar[];
  /** CNPJs completos e válidos conhecidos por membro (hash, nunca o valor). */
  cnpjHashPorMembro: Readonly<Record<string, string | null>>;
};

export type CodigoRecusaFusao =
  | "MEMBROS_INSUFICIENTES"
  | "VIOLA_RESTRICAO_NAO_LIGAR"
  | "TRANSITIVIDADE_CEGA"
  | "IDENTIFICADORES_CONFLITANTES";

export type ResultadoFusao =
  | { permitida: true; membros: readonly IdentidadeCanonica[] }
  | { permitida: false; codigo: CodigoRecusaFusao; mensagem: string };

/**
 * Avalia se um cluster pode ser fundido numa única identidade.
 *
 * A regra mais importante é a da TRANSITIVIDADE CEGA. A §6 diz: "A parece B e B
 * parece C não basta para aprovar A=B=C". A leitura conservadora, adotada aqui,
 * é exigir evidência para **todo par** do cluster — o grafo completo, não uma
 * árvore geradora. Um cluster de 3 membros precisa de 3 pares com evidência.
 *
 * Isso é caro de propósito: fundir duas empresas distintas pode ocultar um
 * vínculo processual de uma certidão, que é o dano que este projeto existe para
 * evitar. Separar depois é muito mais difícil do que não fundir agora.
 */
export function avaliarFusaoDeCluster(proposta: PropostaFusao): ResultadoFusao {
  const membros = [...new Set(proposta.membros)];

  if (membros.length < 2) {
    return {
      permitida: false,
      codigo: "MEMBROS_INSUFICIENTES",
      mensagem: "Uma fusao exige ao menos dois membros distintos."
    };
  }

  // 1) Restrição cannot-link vence tudo.
  const restricoes = new Set(proposta.restricoes.map((r) => chavePar(r.a, r.b)));
  for (let i = 0; i < membros.length; i += 1) {
    for (let j = i + 1; j < membros.length; j += 1) {
      const chave = chavePar(membros[i], membros[j]);
      if (restricoes.has(chave)) {
        const motivo = proposta.restricoes.find((r) => chavePar(r.a, r.b) === chave)?.motivo ?? "";
        return {
          permitida: false,
          codigo: "VIOLA_RESTRICAO_NAO_LIGAR",
          mensagem: `Ha restricao de nao ligar entre dois membros do cluster. ${motivo}`.trim()
        };
      }
    }
  }

  // 2) Identificadores válidos conflitantes impedem fusão automática.
  const hashes = membros
    .map((m) => proposta.cnpjHashPorMembro[m] ?? null)
    .filter((h): h is string => h !== null);
  if (new Set(hashes).size > 1) {
    return {
      permitida: false,
      codigo: "IDENTIFICADORES_CONFLITANTES",
      mensagem:
        "Os membros carregam CNPJs validos DIFERENTES. Identificadores conflitantes nao se " +
        "resolvem por semelhanca de nome; pode ser sucessao ou entidades distintas."
    };
  }

  // 3) Transitividade cega: exige evidência para TODO par.
  const comEvidencia = new Set(
    proposta.paresComEvidencia.filter((p) => p.evidencias.length > 0).map((p) => chavePar(p.a, p.b))
  );
  const faltantes: string[] = [];
  for (let i = 0; i < membros.length; i += 1) {
    for (let j = i + 1; j < membros.length; j += 1) {
      const chave = chavePar(membros[i], membros[j]);
      if (!comEvidencia.has(chave)) faltantes.push(chave);
    }
  }
  if (faltantes.length > 0) {
    const total = (membros.length * (membros.length - 1)) / 2;
    return {
      permitida: false,
      codigo: "TRANSITIVIDADE_CEGA",
      mensagem:
        `O cluster tem ${total} par(es) e ${faltantes.length} sem evidencia propria. ` +
        "A parece B e B parece C nao basta para aprovar A=B=C: cada par precisa da sua evidencia."
    };
  }

  return { permitida: true, membros };
}

// ---------------------------------------------------------------------------
// Raiz de CNPJ: orienta a busca, não apaga o estabelecimento
// ---------------------------------------------------------------------------

/**
 * §3.1: "A raiz orienta a pesquisa; não autoriza apagar a individualidade dos
 * estabelecimentos." §9.1: "Registros com a mesma raiz podem ser
 * estabelecimentos diferentes. Use relação tipada, não fusão destrutiva."
 *
 * Esta função existe para que ninguém precise reinventar a regra na fatia da UI:
 * mesma raiz com estabelecimentos diferentes NÃO é duplicidade.
 */
export type ComparacaoPorRaiz = {
  mesmaRaiz: boolean;
  mesmoEstabelecimento: boolean;
  relacaoSugerida: "MESMO_ESTABELECIMENTO" | "ESTABELECIMENTOS_MESMA_RAIZ" | "ENTIDADES_DISTINTAS" | "INCONCLUSIVO";
  podeFundir: boolean;
  explicacao: string;
};

/**
 * Compara dois CNPJs já NORMALIZADOS (14 posições, preservando letras do formato
 * alfanumérico). Não normaliza nada aqui: normalização é de `domain/cnpj.ts`,
 * e duplicar essa lógica criaria duas verdades.
 */
export function compararPorRaiz(
  cnpjNormalizadoA: string | null,
  cnpjNormalizadoB: string | null
): ComparacaoPorRaiz {
  if (!cnpjNormalizadoA || !cnpjNormalizadoB) {
    return {
      mesmaRaiz: false,
      mesmoEstabelecimento: false,
      relacaoSugerida: "INCONCLUSIVO",
      podeFundir: false,
      explicacao: "Ao menos um dos cadastros nao tem CNPJ; a raiz nao pode ser comparada."
    };
  }

  const raizA = cnpjNormalizadoA.slice(0, 8);
  const raizB = cnpjNormalizadoB.slice(0, 8);
  const estabA = cnpjNormalizadoA.slice(8, 12);
  const estabB = cnpjNormalizadoB.slice(8, 12);

  if (raizA !== raizB) {
    return {
      mesmaRaiz: false,
      mesmoEstabelecimento: false,
      relacaoSugerida: "ENTIDADES_DISTINTAS",
      podeFundir: false,
      explicacao: "Raizes diferentes: sao pessoas juridicas distintas."
    };
  }

  if (estabA === estabB) {
    return {
      mesmaRaiz: true,
      mesmoEstabelecimento: true,
      relacaoSugerida: "MESMO_ESTABELECIMENTO",
      podeFundir: true,
      explicacao: "Mesma raiz e mesmo estabelecimento: cadastros do mesmo CNPJ completo."
    };
  }

  return {
    mesmaRaiz: true,
    mesmoEstabelecimento: false,
    relacaoSugerida: "ESTABELECIMENTOS_MESMA_RAIZ",
    podeFundir: false,
    explicacao:
      "Mesma raiz, estabelecimentos diferentes (matriz e filial). Sao pesquisados em conjunto, " +
      "mas NAO se fundem: cada estabelecimento mantem a sua individualidade."
  };
}
