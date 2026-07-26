/**
 * AGREGACAO DE CONSOLIDACAO e de PROCESSOS CANDIDATOS (Fases 5, 7 e 8).
 *
 * Modulo PURO: nao conhece SQL nem Excel.
 *
 * ## Grao de `Consolidacoes_Por_CNPJ`
 *
 *   cnpj x cod_pessoa x cod_grupo x papel_no_grupo x cod_pessoa_principal
 *   x cod_pessoa_relacionada
 *
 * Medido antes de escolher: 584 arestas do universo, 584 combinacoes distintas —
 * unico sem deduplicacao. `cod_pessoa_principal` entra na chave mesmo com zero
 * grupos multi-principais hoje, para que a chave nao dependa dessa contingencia.
 *
 * ## Grao de `Processos_Via_Consolidacao_Candidatos`
 *
 *   cnpj x cod_pessoa_origem x cod_grupo x cod_pessoa_relacionada x cod_processo
 *   x tipo_interessado x qualificacao_interessado x caminho_consolidacao
 *
 * Medido: 6.030 linhas brutas para 5.981 combinacoes distintas — 49 colisoes
 * reais, que sao CONTADAS em vez de escondidas por um `DISTINCT` no banco.
 *
 * ## A separacao que este modulo existe para garantir
 *
 * Candidato NAO e vinculo. Nenhum numero daqui entra em
 * `quantidade_processos_distintos` nem em `quantidade_vinculos_pessoa_processo`.
 * A cobertura ampliada e EXPERIMENTAL e so vale depois de homologacao.
 */

import { compararIdentificadores } from "../identificadores";
import type { PapelNoGrupo, ProcessoCandidatoRow, VinculoConsolidacaoRow } from "./consolidacaoRepository";

/** Status do dominio que indicam grupo efetivamente aplicado na origem. */
const STATUS_PROCESSADOS = new Set(["Processado_com_sucesso"]);

export type LinhaConsolidacaoNoGrao = {
  cnpjNormalizado: string;
  codPessoa: number;
  codGrupo: number;
  papel: PapelNoGrupo;
  codPessoaPrincipal: number;
  codPessoaRelacionada: number;
  papelRelacionada: PapelNoGrupo;
  codStatus: number;
  descricaoStatus: string | null;
  codTipo: number;
  descricaoTipo: string | null;
  /** true quando a relacao aponta para o proprio cadastro. */
  autorreferente: boolean;
};

export type AgregadoConsolidacaoCnpj = {
  cnpjNormalizado: string;
  linhasNoGrao: number;
  gruposRelacionados: number;
  cadastrosRelacionados: number;
  statusDistintos: Set<string>;
  tiposDistintos: Set<string>;
  algumStatusProcessado: boolean;
};

export type ResultadoConsolidacao = {
  linhas: LinhaConsolidacaoNoGrao[];
  porCnpj: Map<string, AgregadoConsolidacaoCnpj>;
  duplicadasNoGrao: number;
  totais: {
    linhasNoGrao: number;
    cnpjsComGrupo: number;
    gruposAlcancados: number;
    cadastrosRelacionados: number;
    autorreferentes: number;
    pessoasEmMultiplosGrupos: number;
  };
};

export function chaveDoGraoConsolidacao(l: {
  cnpjNormalizado: string;
  codPessoa: number;
  codGrupo: number;
  papel: string;
  codPessoaPrincipal: number;
  codPessoaRelacionada: number;
}): string {
  return [l.cnpjNormalizado, l.codPessoa, l.codGrupo, l.papel, l.codPessoaPrincipal, l.codPessoaRelacionada].join("|");
}

function novoAgregado(cnpjNormalizado: string): AgregadoConsolidacaoCnpj {
  return {
    cnpjNormalizado,
    linhasNoGrao: 0,
    gruposRelacionados: 0,
    cadastrosRelacionados: 0,
    statusDistintos: new Set(),
    tiposDistintos: new Set(),
    algumStatusProcessado: false
  };
}

export function agregarConsolidacao(
  vinculos: readonly VinculoConsolidacaoRow[],
  cnpjPorCodPessoa: ReadonlyMap<number, ReadonlySet<string>>
): ResultadoConsolidacao {
  const vistos = new Set<string>();
  const linhas: LinhaConsolidacaoNoGrao[] = [];
  const porCnpj = new Map<string, AgregadoConsolidacaoCnpj>();
  const gruposPorCnpj = new Map<string, Set<number>>();
  const relacionadosPorCnpj = new Map<string, Set<number>>();
  const gruposGlobais = new Set<number>();
  const relacionadosGlobais = new Set<number>();
  const gruposPorPessoa = new Map<number, Set<number>>();
  let duplicadasNoGrao = 0;
  let autorreferentes = 0;

  for (const bruto of vinculos) {
    const cnpjs = cnpjPorCodPessoa.get(Number(bruto.codPessoa));
    if (!cnpjs || cnpjs.size === 0) continue;

    for (const cnpj of cnpjs) {
      const linha: LinhaConsolidacaoNoGrao = {
        cnpjNormalizado: cnpj,
        codPessoa: Number(bruto.codPessoa),
        codGrupo: Number(bruto.codGrupo),
        papel: bruto.papel,
        codPessoaPrincipal: Number(bruto.codPessoaPrincipal),
        codPessoaRelacionada: Number(bruto.codPessoaRelacionada),
        papelRelacionada: bruto.papelRelacionada,
        codStatus: Number(bruto.codStatus),
        descricaoStatus: bruto.descricaoStatus ?? null,
        codTipo: Number(bruto.codTipo),
        descricaoTipo: bruto.descricaoTipo ?? null,
        autorreferente: Number(bruto.codPessoa) === Number(bruto.codPessoaRelacionada)
      };

      const chave = chaveDoGraoConsolidacao(linha);
      if (vistos.has(chave)) {
        duplicadasNoGrao += 1;
        continue;
      }
      vistos.add(chave);
      linhas.push(linha);
      if (linha.autorreferente) autorreferentes += 1;

      const agregado = porCnpj.get(cnpj) ?? novoAgregado(cnpj);
      porCnpj.set(cnpj, agregado);
      agregado.linhasNoGrao += 1;
      if (linha.descricaoStatus) agregado.statusDistintos.add(linha.descricaoStatus);
      if (linha.descricaoTipo) agregado.tiposDistintos.add(linha.descricaoTipo);
      if (linha.descricaoStatus && STATUS_PROCESSADOS.has(linha.descricaoStatus)) {
        agregado.algumStatusProcessado = true;
      }

      const g = gruposPorCnpj.get(cnpj) ?? new Set<number>();
      g.add(linha.codGrupo);
      gruposPorCnpj.set(cnpj, g);
      const r = relacionadosPorCnpj.get(cnpj) ?? new Set<number>();
      r.add(linha.codPessoaRelacionada);
      relacionadosPorCnpj.set(cnpj, r);

      gruposGlobais.add(linha.codGrupo);
      relacionadosGlobais.add(linha.codPessoaRelacionada);
      const gp = gruposPorPessoa.get(linha.codPessoa) ?? new Set<number>();
      gp.add(linha.codGrupo);
      gruposPorPessoa.set(linha.codPessoa, gp);
    }
  }

  for (const [cnpj, agregado] of porCnpj) {
    agregado.gruposRelacionados = gruposPorCnpj.get(cnpj)?.size ?? 0;
    agregado.cadastrosRelacionados = relacionadosPorCnpj.get(cnpj)?.size ?? 0;
  }

  linhas.sort(
    (a, b) =>
      a.cnpjNormalizado.localeCompare(b.cnpjNormalizado) ||
      a.codPessoa - b.codPessoa ||
      a.codGrupo - b.codGrupo ||
      a.codPessoaRelacionada - b.codPessoaRelacionada
  );

  let pessoasEmMultiplosGrupos = 0;
  for (const grupos of gruposPorPessoa.values()) if (grupos.size > 1) pessoasEmMultiplosGrupos += 1;

  return {
    linhas,
    porCnpj,
    duplicadasNoGrao,
    totais: {
      linhasNoGrao: linhas.length,
      cnpjsComGrupo: porCnpj.size,
      gruposAlcancados: gruposGlobais.size,
      cadastrosRelacionados: relacionadosGlobais.size,
      autorreferentes,
      pessoasEmMultiplosGrupos
    }
  };
}

// ---------------------------------------------------------------------------
// PROCESSOS CANDIDATOS
// ---------------------------------------------------------------------------

export type CandidatoNoGrao = {
  cnpjNormalizado: string;
  codPessoaOrigem: number;
  codGrupo: number;
  codPessoaRelacionada: number;
  papelOrigem: PapelNoGrupo;
  papelRelacionada: PapelNoGrupo;
  caminhoConsolidacao: string;
  codProcesso: string;
  numeroProcesso: number | null;
  anoProcesso: number | null;
  codProtocolo: string | null;
  tipoInteressado: number | null;
  qualificacaoInteressado: number | null;
  codTipoProcesso: number | null;
  tipoProcessoNome: string | null;
  situacaoProcessual: number | null;
  dataAutuacao: Date | string | null;
  /** true quando o par (CNPJ, processo) JA existe no bloco processual direto. */
  jaLocalizadoDiretamente: boolean;
};

export type AgregadoCandidatosCnpj = {
  cnpjNormalizado: string;
  linhasNoGrao: number;
  processosCandidatos: number;
  processosNovos: number;
  processosJaCobertos: number;
  gruposRelacionados: number;
  cadastrosRelacionados: number;
};

export type ResultadoCandidatos = {
  linhas: CandidatoNoGrao[];
  porCnpj: Map<string, AgregadoCandidatosCnpj>;
  duplicadasNoGrao: number;
  totais: {
    linhasNoGrao: number;
    processosCandidatosDistintos: number;
    paresCnpjProcessoCandidato: number;
    paresNovos: number;
    paresJaCobertos: number;
    cnpjsComCandidato: number;
    cnpjsComCandidatoNovo: number;
    cnpjsSemDiretoComCandidato: number;
  };
};

export function chaveDoGraoCandidato(c: {
  cnpjNormalizado: string;
  codPessoaOrigem: number;
  codGrupo: number;
  codPessoaRelacionada: number;
  codProcesso: string;
  tipoInteressado: number | null;
  qualificacaoInteressado: number | null;
  caminhoConsolidacao: string;
}): string {
  return [
    c.cnpjNormalizado,
    c.codPessoaOrigem,
    c.codGrupo,
    c.codPessoaRelacionada,
    c.codProcesso,
    c.tipoInteressado ?? "-",
    c.qualificacaoInteressado ?? "-",
    c.caminhoConsolidacao
  ].join("|");
}

/**
 * Agrega os candidatos.
 *
 * @param paresDiretos pares `cnpj|cod_processo` ja cobertos pelo bloco DIRETO.
 *        A sobreposicao e registrada explicitamente: um candidato que ja existe
 *        como vinculo direto nao e novidade, e somar os dois inflaria a cobertura.
 * @param cnpjsComVinculoDireto CNPJs que tem ao menos um vinculo direto.
 */
export function agregarCandidatos(
  candidatos: readonly ProcessoCandidatoRow[],
  cnpjPorCodPessoa: ReadonlyMap<number, ReadonlySet<string>>,
  paresDiretos: ReadonlySet<string>,
  cnpjsComVinculoDireto: ReadonlySet<string>
): ResultadoCandidatos {
  const vistos = new Set<string>();
  const linhas: CandidatoNoGrao[] = [];
  const porCnpj = new Map<string, AgregadoCandidatosCnpj>();
  const processosGlobais = new Set<string>();
  const paresGlobais = new Set<string>();
  const paresNovosGlobais = new Set<string>();
  const paresCobertosGlobais = new Set<string>();
  const processosPorCnpj = new Map<string, Set<string>>();
  const novosPorCnpj = new Map<string, Set<string>>();
  const cobertosPorCnpj = new Map<string, Set<string>>();
  const gruposPorCnpj = new Map<string, Set<number>>();
  const relacionadosPorCnpj = new Map<string, Set<number>>();
  let duplicadasNoGrao = 0;

  for (const bruto of candidatos) {
    const cnpjs = cnpjPorCodPessoa.get(Number(bruto.codPessoaOrigem));
    if (!cnpjs || cnpjs.size === 0) continue;

    for (const cnpj of cnpjs) {
      const codProcesso = String(bruto.codProcesso ?? "").trim();
      if (codProcesso === "") continue;
      const par = `${cnpj}|${codProcesso}`;
      const caminho =
        `cod_pessoa(${bruto.papelOrigem}) -> grupo ${bruto.codGrupo} -> ` +
        `cod_pessoa_relacionada(${bruto.papelRelacionada}) -> interessado_processo`;

      const linha: CandidatoNoGrao = {
        cnpjNormalizado: cnpj,
        codPessoaOrigem: Number(bruto.codPessoaOrigem),
        codGrupo: Number(bruto.codGrupo),
        codPessoaRelacionada: Number(bruto.codPessoaRelacionada),
        papelOrigem: bruto.papelOrigem,
        papelRelacionada: bruto.papelRelacionada,
        caminhoConsolidacao: caminho,
        codProcesso,
        numeroProcesso: bruto.numeroProcesso === null ? null : Number(bruto.numeroProcesso),
        anoProcesso: bruto.anoProcesso === null ? null : Number(bruto.anoProcesso),
        codProtocolo: bruto.codProtocolo === null || bruto.codProtocolo === undefined ? null : String(bruto.codProtocolo),
        tipoInteressado: bruto.codTipoInteressado === null ? null : Number(bruto.codTipoInteressado),
        qualificacaoInteressado: bruto.codTipoQualificacao === null ? null : Number(bruto.codTipoQualificacao),
        codTipoProcesso: bruto.codTipoProcesso === null ? null : Number(bruto.codTipoProcesso),
        tipoProcessoNome: bruto.tipoProcessoNome ?? null,
        situacaoProcessual: bruto.codSituacaoProcesso === null ? null : Number(bruto.codSituacaoProcesso),
        dataAutuacao: bruto.dataAutuacao ?? null,
        jaLocalizadoDiretamente: paresDiretos.has(par)
      };

      const chave = chaveDoGraoCandidato(linha);
      if (vistos.has(chave)) {
        duplicadasNoGrao += 1;
        continue;
      }
      vistos.add(chave);
      linhas.push(linha);

      const agregado = porCnpj.get(cnpj) ?? {
        cnpjNormalizado: cnpj, linhasNoGrao: 0, processosCandidatos: 0,
        processosNovos: 0, processosJaCobertos: 0, gruposRelacionados: 0, cadastrosRelacionados: 0
      };
      porCnpj.set(cnpj, agregado);
      agregado.linhasNoGrao += 1;

      processosGlobais.add(codProcesso);
      paresGlobais.add(par);
      // Categorias MUTUAMENTE EXCLUSIVAS (CONS-10): o par e novo ou ja coberto.
      if (linha.jaLocalizadoDiretamente) paresCobertosGlobais.add(par);
      else paresNovosGlobais.add(par);

      const p = processosPorCnpj.get(cnpj) ?? new Set<string>();
      p.add(codProcesso);
      processosPorCnpj.set(cnpj, p);
      const alvo = linha.jaLocalizadoDiretamente ? cobertosPorCnpj : novosPorCnpj;
      const s = alvo.get(cnpj) ?? new Set<string>();
      s.add(codProcesso);
      alvo.set(cnpj, s);
      const g = gruposPorCnpj.get(cnpj) ?? new Set<number>();
      g.add(linha.codGrupo);
      gruposPorCnpj.set(cnpj, g);
      const r = relacionadosPorCnpj.get(cnpj) ?? new Set<number>();
      r.add(linha.codPessoaRelacionada);
      relacionadosPorCnpj.set(cnpj, r);
    }
  }

  for (const [cnpj, agregado] of porCnpj) {
    agregado.processosCandidatos = processosPorCnpj.get(cnpj)?.size ?? 0;
    agregado.processosNovos = novosPorCnpj.get(cnpj)?.size ?? 0;
    agregado.processosJaCobertos = cobertosPorCnpj.get(cnpj)?.size ?? 0;
    agregado.gruposRelacionados = gruposPorCnpj.get(cnpj)?.size ?? 0;
    agregado.cadastrosRelacionados = relacionadosPorCnpj.get(cnpj)?.size ?? 0;
  }

  linhas.sort(
    (a, b) =>
      a.cnpjNormalizado.localeCompare(b.cnpjNormalizado) ||
      a.codPessoaOrigem - b.codPessoaOrigem ||
      a.codGrupo - b.codGrupo ||
      a.codPessoaRelacionada - b.codPessoaRelacionada ||
      compararIdentificadores(a.codProcesso, b.codProcesso) ||
      (a.tipoInteressado ?? -1) - (b.tipoInteressado ?? -1) ||
      (a.qualificacaoInteressado ?? -1) - (b.qualificacaoInteressado ?? -1)
  );

  let cnpjsComCandidatoNovo = 0;
  let cnpjsSemDiretoComCandidato = 0;
  for (const [cnpj, agregado] of porCnpj) {
    if (agregado.processosNovos > 0) cnpjsComCandidatoNovo += 1;
    if (!cnpjsComVinculoDireto.has(cnpj)) cnpjsSemDiretoComCandidato += 1;
  }

  return {
    linhas,
    porCnpj,
    duplicadasNoGrao,
    totais: {
      linhasNoGrao: linhas.length,
      processosCandidatosDistintos: processosGlobais.size,
      paresCnpjProcessoCandidato: paresGlobais.size,
      paresNovos: paresNovosGlobais.size,
      paresJaCobertos: paresCobertosGlobais.size,
      cnpjsComCandidato: porCnpj.size,
      cnpjsComCandidatoNovo,
      cnpjsSemDiretoComCandidato
    }
  };
}
