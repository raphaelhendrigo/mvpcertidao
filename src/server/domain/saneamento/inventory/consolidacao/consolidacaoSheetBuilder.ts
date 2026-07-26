/**
 * MONTAGEM das abas `Consolidacoes_Por_CNPJ` e
 * `Processos_Via_Consolidacao_Candidatos`, e dos agregados candidatos da aba
 * principal (Fases 6, 7 e 8).
 *
 * Modulo PURO.
 *
 * ## Vocabulario que este modulo se recusa a usar
 *
 * A pessoa principal do grupo NAO e chamada de "entidade canonica oficial". O
 * que a fonte diz e que alguem, em algum momento, MARCOU aquele cadastro como
 * principal num rascunho. Chamar isso de canonico transformaria uma intencao de
 * usuario em fato do dominio.
 *
 * Da mesma forma, processo alcancado por consolidacao e CANDIDATO, nunca
 * "localizado". A distincao esta no texto de cada celula de status.
 */

import { AUSENCIA, textoOu } from "../../cnpjInventoryMissingValues";
import type { DefinicaoColuna } from "../processos/processosSheetBuilder";
import type { AgregadoCandidatosCnpj, CandidatoNoGrao, LinhaConsolidacaoNoGrao } from "./consolidacaoAggregator";

const FORMATO_DATA = "yyyy-mm-dd hh:mm:ss";

/** Status do dominio cujo grupo foi de fato aplicado na origem. */
const STATUS_APLICADOS = new Set(["Processado_com_sucesso"]);
/** Tipo de grupo que sustentaria hipotese de identidade EMPRESARIAL. */
const TIPO_EMPRESARIAL = "Empresa";

export const VERSAO_REGRA_CONSOLIDACAO = "consolidacao-candidatos-1.0.0";

/** Texto unico para o status processual quando so ha candidato. */
export const STATUS_CANDIDATO =
  "PROCESSO CANDIDATO LOCALIZADO VIA CONSOLIDACAO — PENDENTE DE HOMOLOGACAO";

export const COBERTURA_AMPLIADA_EXPERIMENTAL =
  "EXPERIMENTAL - inclui processos de cadastros do mesmo grupo de consolidacao. " +
  "NAO homologada, NAO substitui a cobertura direta e NAO sustenta certidao.";

function formatarCnpj(n: string): string {
  if (n.length !== 14) return n;
  return `${n.slice(0, 2)}.${n.slice(2, 5)}.${n.slice(5, 8)}/${n.slice(8, 12)}-${n.slice(12)}`;
}

function formatarNumeroProcesso(numero: number | null, ano: number | null): string | null {
  if (numero === null || ano === null) return null;
  return `${String(numero).padStart(6, "0")}/${ano}`;
}

/**
 * Confianca ESTRUTURAL: a relacao existe e esta bem formada no esquema?
 * Confianca SEMANTICA: a relacao significa "mesma entidade"?
 *
 * Sao perguntas diferentes e podem divergir — hoje divergem em todos os grupos:
 * estruturalmente integros, semanticamente nao aplicaveis (tipo `Unidade
 * Gestora`, status `Rascunho`).
 */
function confiancaEstrutural(l: {
  autorreferente: boolean;
  grupoPossuiPrincipal: boolean;
  grupoPossuiMultiplasPrincipais: boolean;
  relacionadoExisteEmPessoa: boolean;
}): string {
  if (!l.relacionadoExisteEmPessoa) return "BAIXA - cadastro relacionado nao localizado em comum.pessoa";
  if (l.grupoPossuiMultiplasPrincipais) return "BAIXA - grupo com mais de uma pessoa principal";
  if (!l.grupoPossuiPrincipal) return "BAIXA - grupo sem pessoa principal";
  if (l.autorreferente) return "BAIXA - relacao autorreferente";
  return "ALTA - relacao integra: grupo com principal unica e cadastros existentes";
}

function confiancaSemantica(descricaoStatus: string | null, descricaoTipo: string | null): string {
  const status = descricaoStatus ?? "(sem status)";
  const tipo = descricaoTipo ?? "(sem tipo)";
  if (!STATUS_APLICADOS.has(status)) {
    return `NAO AVALIAVEL - grupo em status '${status}': nao foi processado na origem`;
  }
  if (tipo !== TIPO_EMPRESARIAL) {
    return `BAIXA - grupo do tipo '${tipo}', que nao trata de identidade empresarial`;
  }
  return "MEDIA - grupo processado e do tipo Empresa; ainda assim PENDENTE DE HOMOLOGACAO";
}

export type ContextoEstrutural = {
  gruposSemPrincipal: ReadonlySet<number>;
  gruposComMultiplasPrincipais: ReadonlySet<number>;
  pessoasEmMultiplosGrupos: ReadonlySet<number>;
  cadastrosInexistentes: ReadonlySet<number>;
  relacoesDuplicadasNaFonte: ReadonlySet<string>;
  nomePorCodPessoa: ReadonlyMap<number, string>;
};

export type LinhaConsolidacaoPlanilha = Record<string, string | number | Date | null>;

export function construirLinhaConsolidacao(
  l: LinhaConsolidacaoNoGrao,
  nomeCadastral: string | null,
  ctx: ContextoEstrutural
): LinhaConsolidacaoPlanilha {
  const semPrincipal = ctx.gruposSemPrincipal.has(l.codGrupo);
  const multiplas = ctx.gruposComMultiplasPrincipais.has(l.codGrupo);
  const relacionadoExiste = !ctx.cadastrosInexistentes.has(l.codPessoaRelacionada);
  const duplicada = ctx.relacoesDuplicadasNaFonte.has(`${l.codGrupo}|${l.codPessoaRelacionada}`);
  const statusAplicado = STATUS_APLICADOS.has(l.descricaoStatus ?? "");

  const motivos: string[] = [];
  if (!statusAplicado) motivos.push(`Grupo em status '${l.descricaoStatus ?? "(nulo)"}': nao processado na origem.`);
  if ((l.descricaoTipo ?? "") !== TIPO_EMPRESARIAL) {
    motivos.push(`Grupo do tipo '${l.descricaoTipo ?? "(nulo)"}', nao '${TIPO_EMPRESARIAL}'.`);
  }
  if (semPrincipal) motivos.push("Grupo sem pessoa principal.");
  if (multiplas) motivos.push("Grupo com mais de uma pessoa principal.");
  if (l.autorreferente) motivos.push("Relacao autorreferente.");
  if (!relacionadoExiste) motivos.push("Cadastro relacionado nao localizado em comum.pessoa.");
  if (ctx.pessoasEmMultiplosGrupos.has(l.codPessoa)) motivos.push("Cadastro participa de mais de um grupo.");

  return {
    cnpj_normalizado: l.cnpjNormalizado,
    cnpj_formatado: formatarCnpj(l.cnpjNormalizado),
    cod_pessoa: l.codPessoa,
    nome_cadastral: textoOu(nomeCadastral, AUSENCIA.NAO_INFORMADO),
    cod_grupo_consolidacao: l.codGrupo,
    cod_pessoa_principal: l.codPessoaPrincipal,
    nome_pessoa_principal: textoOu(ctx.nomePorCodPessoa.get(l.codPessoaPrincipal) ?? null, AUSENCIA.NAO_LOCALIZADO),
    cod_pessoa_relacionada: l.codPessoaRelacionada,
    nome_pessoa_relacionada: textoOu(
      ctx.nomePorCodPessoa.get(l.codPessoaRelacionada) ?? null,
      relacionadoExiste ? AUSENCIA.NAO_INFORMADO : AUSENCIA.NAO_LOCALIZADO
    ),
    papel_no_grupo: l.papel,
    papel_da_relacionada: l.papelRelacionada,
    cod_status_grupo: l.codStatus,
    descricao_status_grupo: textoOu(l.descricaoStatus, AUSENCIA.NAO_INFORMADO),
    cod_tipo_grupo: l.codTipo,
    descricao_tipo_grupo: textoOu(l.descricaoTipo, AUSENCIA.NAO_INFORMADO),
    // O status NUNCA e homologado nesta versao. A coluna existe para que a
    // resposta seja lida, e nao presumida.
    status_homologado: `NAO - ${AUSENCIA.PENDENTE_HOMOLOGACAO} (SEMANTICA_STATUS_PENDENTE_HOMOLOGACAO)`,
    grupo_possui_principal: semPrincipal ? "NAO" : "SIM",
    grupo_possui_multiplas_principais: multiplas ? "SIM" : "NAO",
    pessoa_em_multiplos_grupos: ctx.pessoasEmMultiplosGrupos.has(l.codPessoa) ? "SIM" : "NAO",
    relacionamento_autorreferente: l.autorreferente ? "SIM" : "NAO",
    relacionamento_duplicado: duplicada ? "SIM" : "NAO",
    confianca_estrutural: confiancaEstrutural({
      autorreferente: l.autorreferente,
      grupoPossuiPrincipal: !semPrincipal,
      grupoPossuiMultiplasPrincipais: multiplas,
      relacionadoExisteEmPessoa: relacionadoExiste
    }),
    confianca_semantica: confiancaSemantica(l.descricaoStatus, l.descricaoTipo),
    requer_revisao_manual: "SIM",
    fonte_schema: "comum",
    fonte_tabela: "comum.tConsolidacaoPessoa + comum.tConsolidacaoPessoaItem + comum.tStatusConsolidacaoPessoa + comum.tTipoConsolidacaoPessoa",
    observacao:
      "A pessoa marcada como principal NAO e entidade canonica oficial: e a marcacao feita por um usuario no grupo. " +
      (motivos.length > 0 ? `Ressalvas: ${motivos.join(" ")}` : "Sem ressalvas estruturais adicionais.")
  };
}

export type LinhaCandidatoPlanilha = Record<string, string | number | Date | null>;

export function construirLinhaCandidato(
  c: CandidatoNoGrao,
  nomeOrigem: string | null,
  ctx: ContextoEstrutural,
  contextoGrupo: { descricaoStatus: string | null; descricaoTipo: string | null }
): LinhaCandidatoPlanilha {
  const relacionadoExiste = !ctx.cadastrosInexistentes.has(c.codPessoaRelacionada);
  const dataAutuacao =
    c.dataAutuacao === null || c.dataAutuacao === undefined
      ? null
      : c.dataAutuacao instanceof Date
        ? c.dataAutuacao
        : new Date(String(c.dataAutuacao));

  return {
    cnpj_normalizado: c.cnpjNormalizado,
    cnpj_formatado: formatarCnpj(c.cnpjNormalizado),
    cod_pessoa_origem: c.codPessoaOrigem,
    nome_cadastral_origem: textoOu(nomeOrigem, AUSENCIA.NAO_INFORMADO),
    cod_grupo_consolidacao: c.codGrupo,
    cod_pessoa_relacionada: c.codPessoaRelacionada,
    nome_cadastral_relacionada: textoOu(
      ctx.nomePorCodPessoa.get(c.codPessoaRelacionada) ?? null,
      relacionadoExiste ? AUSENCIA.NAO_INFORMADO : AUSENCIA.NAO_LOCALIZADO
    ),
    papel_origem: c.papelOrigem,
    papel_relacionada: c.papelRelacionada,
    cod_processo: c.codProcesso,
    numero_processo: c.numeroProcesso,
    ano_processo: c.anoProcesso,
    numero_processo_formatado: textoOu(
      formatarNumeroProcesso(c.numeroProcesso, c.anoProcesso),
      AUSENCIA.NAO_LOCALIZADO
    ),
    cod_protocolo: textoOu(c.codProtocolo, AUSENCIA.NAO_INFORMADO),
    cod_tipo_processo: c.codTipoProcesso,
    descricao_tipo_processo: textoOu(c.tipoProcessoNome, AUSENCIA.NAO_LOCALIZADO),
    situacao_processual:
      c.situacaoProcessual === null
        ? AUSENCIA.NAO_INFORMADO
        : `COD ${c.situacaoProcessual} (${AUSENCIA.PENDENTE_HOMOLOGACAO})`,
    tipo_interessado:
      c.tipoInteressado === null ? AUSENCIA.NAO_INFORMADO : `COD ${c.tipoInteressado} (${AUSENCIA.PENDENTE_HOMOLOGACAO})`,
    qualificacao_interessado:
      c.qualificacaoInteressado === null
        ? AUSENCIA.NAO_INFORMADO
        : `COD ${c.qualificacaoInteressado} (${AUSENCIA.PENDENTE_HOMOLOGACAO})`,
    data_autuacao: dataAutuacao,
    data_autuacao_status: dataAutuacao === null ? AUSENCIA.NAO_INFORMADO : "OK - DATA MAPEADA",
    origem_vinculo: "VIA_CONSOLIDACAO",
    caminho_consolidacao: c.caminhoConsolidacao,
    // As duas colunas seguintes sao MUTUAMENTE EXCLUSIVAS por construcao
    // (CONS-10). Registrar a sobreposicao e o que impede somar candidato com
    // direto e inflar a cobertura.
    ja_localizado_diretamente: c.jaLocalizadoDiretamente ? "SIM" : "NAO",
    candidato_novo: c.jaLocalizadoDiretamente ? "NAO" : "SIM",
    descricao_status_grupo: textoOu(contextoGrupo.descricaoStatus, AUSENCIA.NAO_INFORMADO),
    descricao_tipo_grupo: textoOu(contextoGrupo.descricaoTipo, AUSENCIA.NAO_INFORMADO),
    confianca_estrutural: relacionadoExiste
      ? "ALTA - vinculo processual existe para o cadastro relacionado"
      : "BAIXA - cadastro relacionado nao localizado em comum.pessoa",
    confianca_semantica: confiancaSemantica(contextoGrupo.descricaoStatus, contextoGrupo.descricaoTipo),
    semantica_homologada: `NAO - ${AUSENCIA.PENDENTE_HOMOLOGACAO}`,
    requer_revisao_manual: "SIM",
    motivo_da_candidatura: c.jaLocalizadoDiretamente
      ? "Processo ja coberto pelo vinculo DIRETO deste CNPJ. Linha mantida para registrar a SOBREPOSICAO e impedir dupla contagem."
      : "Processo de cadastro do mesmo grupo de consolidacao, NAO alcancado pelo vinculo direto deste CNPJ.",
    status_candidato: STATUS_CANDIDATO,
    fonte_schema: "comum + etce",
    fonte_tabela: "comum.tConsolidacaoPessoa(+Item) + etce.interessado_processo + etce.processo",
    observacao:
      "CANDIDATO EXPERIMENTAL. NAO entra nos totais processuais diretos e NAO sustenta certidao. " +
      "A hipotese de identidade depende de homologacao institucional do grupo."
  };
}

// ---------------------------------------------------------------------------
// Agregados na aba principal (Fase 8)
// ---------------------------------------------------------------------------

export type AgregadoCandidatosPlanilha = Record<string, string | number | null>;

export function construirAgregadoCandidatos(
  candidatos: AgregadoCandidatosCnpj | undefined,
  contexto: {
    consultado: boolean;
    gruposRelacionados: number;
    cadastrosRelacionados: number;
    processosDiretos: number;
    statusGrupos: ReadonlySet<string>;
    temGrupo: boolean;
  }
): AgregadoCandidatosPlanilha {
  if (!contexto.consultado) {
    return {
      quantidade_processos_candidatos_via_consolidacao: null,
      quantidade_processos_novos_candidatos: null,
      quantidade_candidatos_ja_cobertos_diretamente: null,
      quantidade_grupos_relacionados: null,
      quantidade_cadastros_relacionados: null,
      cobertura_processual_direta: AUSENCIA.NAO_APLICAVEL,
      cobertura_processual_ampliada_experimental: AUSENCIA.NAO_APLICAVEL,
      status_consolidacao: AUSENCIA.NAO_APLICAVEL,
      requer_homologacao_consolidacao: AUSENCIA.NAO_APLICAVEL
    };
  }

  const novos = candidatos?.processosNovos ?? 0;
  const cobertos = candidatos?.processosJaCobertos ?? 0;
  const coberturaDireta = `${contexto.processosDiretos} processo(s) por vinculo DIRETO (unica cobertura valida hoje)`;

  return {
    quantidade_processos_candidatos_via_consolidacao: candidatos?.processosCandidatos ?? 0,
    quantidade_processos_novos_candidatos: novos,
    quantidade_candidatos_ja_cobertos_diretamente: cobertos,
    quantidade_grupos_relacionados: contexto.gruposRelacionados,
    quantidade_cadastros_relacionados: contexto.cadastrosRelacionados,
    cobertura_processual_direta: coberturaDireta,
    cobertura_processual_ampliada_experimental:
      novos > 0
        ? `${contexto.processosDiretos} diretos + ${novos} candidato(s) novo(s) = ` +
          `${contexto.processosDiretos + novos} EXPERIMENTAL. ${COBERTURA_AMPLIADA_EXPERIMENTAL}`
        : contexto.temGrupo
          ? `Sem candidato novo: a consolidacao nao ampliaria a cobertura deste CNPJ. ${COBERTURA_AMPLIADA_EXPERIMENTAL}`
          : AUSENCIA.SEM_CONSOLIDACAO,
    status_consolidacao: contexto.temGrupo
      ? novos > 0
        ? STATUS_CANDIDATO
        : "GRUPO DE CONSOLIDACAO LOCALIZADO, SEM PROCESSO CANDIDATO NOVO"
      : AUSENCIA.SEM_CONSOLIDACAO,
    requer_homologacao_consolidacao: contexto.temGrupo
      ? `SIM - status observado(s): ${[...contexto.statusGrupos].sort().join(" | ") || "(nenhum)"}`
      : AUSENCIA.NAO_APLICAVEL
  };
}

// ---------------------------------------------------------------------------
// Catalogo de colunas
// ---------------------------------------------------------------------------

export const COLUNAS_CONSOLIDACOES: ReadonlyArray<DefinicaoColuna> = [
  { header: "cnpj_normalizado", key: "cnpj_normalizado", width: 20, description: "CNPJ com 14 posicoes. Dado RESTRITO. Compoe o GRAO." },
  { header: "cnpj_formatado", key: "cnpj_formatado", width: 22, description: "CNPJ com mascara. Dado RESTRITO." },
  { header: "cod_pessoa", key: "cod_pessoa", width: 14, description: "comum.pessoa.cod do cadastro deste CNPJ. Compoe o GRAO." },
  { header: "nome_cadastral", key: "nome_cadastral", width: 46, description: "Nome do cadastro. Dado RESTRITO." },
  { header: "cod_grupo_consolidacao", key: "cod_grupo_consolidacao", width: 24, description: "comum.tConsolidacaoPessoa.cod. Compoe o GRAO." },
  { header: "cod_pessoa_principal", key: "cod_pessoa_principal", width: 22, description: "Cadastro marcado como principal no grupo. NAO e entidade canonica oficial. Compoe o GRAO." },
  { header: "nome_pessoa_principal", key: "nome_pessoa_principal", width: 46, description: "Nome do cadastro principal. Dado RESTRITO." },
  { header: "cod_pessoa_relacionada", key: "cod_pessoa_relacionada", width: 24, description: "Outro membro do grupo, a UM salto da aresta declarada. Compoe o GRAO." },
  { header: "nome_pessoa_relacionada", key: "nome_pessoa_relacionada", width: 46, description: "Nome do cadastro relacionado. Dado RESTRITO." },
  { header: "papel_no_grupo", key: "papel_no_grupo", width: 18, description: "PRINCIPAL ou SUBSTITUIDA, para o cadastro deste CNPJ. Compoe o GRAO." },
  { header: "papel_da_relacionada", key: "papel_da_relacionada", width: 20, description: "Papel do cadastro relacionado. Estrutura em estrela: principal <-> substituida." },
  { header: "cod_status_grupo", key: "cod_status_grupo", width: 18, description: "tConsolidacaoPessoa.cod_status." },
  { header: "descricao_status_grupo", key: "descricao_status_grupo", width: 28, description: "Descricao do status. Dominio: Rascunho, Solicitado, Processado_com_sucesso, Processado_com_erro, Lista_de_suspensos." },
  { header: "cod_tipo_grupo", key: "cod_tipo_grupo", width: 16, description: "tConsolidacaoPessoa.cod_tipo." },
  { header: "descricao_tipo_grupo", key: "descricao_tipo_grupo", width: 26, description: "Dominio: Unidade Gestora, Pessoa Fisica, Empresa, Generico. So 'Empresa' trataria de identidade empresarial." },
  { header: "status_homologado", key: "status_homologado", width: 64, description: "Sempre NAO nesta versao: SEMANTICA_STATUS_PENDENTE_HOMOLOGACAO." },
  { header: "grupo_possui_principal", key: "grupo_possui_principal", width: 24, description: "Anomalia estrutural quando NAO." },
  { header: "grupo_possui_multiplas_principais", key: "grupo_possui_multiplas_principais", width: 32, description: "Anomalia estrutural quando SIM." },
  { header: "pessoa_em_multiplos_grupos", key: "pessoa_em_multiplos_grupos", width: 28, description: "Cadastro em mais de um grupo: exige conferencia." },
  { header: "relacionamento_autorreferente", key: "relacionamento_autorreferente", width: 30, description: "Substituido igual ao principal." },
  { header: "relacionamento_duplicado", key: "relacionamento_duplicado", width: 26, description: "Mesma dupla (grupo, substituido) repetida na fonte." },
  { header: "confianca_estrutural", key: "confianca_estrutural", width: 60, description: "A relacao existe e esta bem formada no esquema?" },
  { header: "confianca_semantica", key: "confianca_semantica", width: 70, description: "A relacao significa 'mesma entidade'? Pergunta DIFERENTE da estrutural." },
  { header: "requer_revisao_manual", key: "requer_revisao_manual", width: 24, description: "Sempre SIM: consolidacao e evidencia, nunca decisao." },
  { header: "fonte_schema", key: "fonte_schema", width: 14, description: "Schema de origem." },
  { header: "fonte_tabela", key: "fonte_tabela", width: 90, description: "Tabelas fisicas utilizadas." },
  { header: "observacao", key: "observacao", width: 100, description: "Ressalvas estruturais e semanticas da linha." }
];

export const COLUNAS_CANDIDATOS: ReadonlyArray<DefinicaoColuna> = [
  { header: "cnpj_normalizado", key: "cnpj_normalizado", width: 20, description: "CNPJ com 14 posicoes. Compoe o GRAO." },
  { header: "cnpj_formatado", key: "cnpj_formatado", width: 22, description: "CNPJ com mascara. Dado RESTRITO." },
  { header: "cod_pessoa_origem", key: "cod_pessoa_origem", width: 18, description: "Cadastro deste CNPJ, ponto de partida. Compoe o GRAO." },
  { header: "nome_cadastral_origem", key: "nome_cadastral_origem", width: 46, description: "Nome do cadastro de origem. Dado RESTRITO." },
  { header: "cod_grupo_consolidacao", key: "cod_grupo_consolidacao", width: 24, description: "Grupo percorrido. Compoe o GRAO." },
  { header: "cod_pessoa_relacionada", key: "cod_pessoa_relacionada", width: 24, description: "Cadastro do mesmo grupo que traz o processo. Compoe o GRAO." },
  { header: "nome_cadastral_relacionada", key: "nome_cadastral_relacionada", width: 46, description: "Nome do cadastro relacionado. Dado RESTRITO." },
  { header: "papel_origem", key: "papel_origem", width: 16, description: "Papel do cadastro de origem no grupo." },
  { header: "papel_relacionada", key: "papel_relacionada", width: 18, description: "Papel do cadastro relacionado." },
  { header: "cod_processo", key: "cod_processo", width: 20, description: "etce.processo.cod — varchar(20), TEXTO. Compoe o GRAO." },
  { header: "numero_processo", key: "numero_processo", width: 16, vazioExplicadoPor: "numero_processo_formatado", description: "etce.processo.numero." },
  { header: "ano_processo", key: "ano_processo", width: 12, vazioExplicadoPor: "numero_processo_formatado", description: "etce.processo.ano." },
  { header: "numero_processo_formatado", key: "numero_processo_formatado", width: 24, description: "NNNNNN/AAAA quando numero e ano existem." },
  { header: "cod_protocolo", key: "cod_protocolo", width: 18, description: "Identificador OPACO, exportado como TEXTO." },
  { header: "cod_tipo_processo", key: "cod_tipo_processo", width: 18, vazioExplicadoPor: "descricao_tipo_processo", description: "etce.processo.cod_tipo_processo." },
  { header: "descricao_tipo_processo", key: "descricao_tipo_processo", width: 38, description: "etce.tipo_processo.nome." },
  { header: "situacao_processual", key: "situacao_processual", width: 34, description: "Codigo cru; dominio pendente de homologacao." },
  { header: "tipo_interessado", key: "tipo_interessado", width: 34, description: "Codigo cru. Compoe o GRAO." },
  { header: "qualificacao_interessado", key: "qualificacao_interessado", width: 34, description: "Codigo cru. Compoe o GRAO." },
  { header: "data_autuacao", key: "data_autuacao", width: 22, numFmt: FORMATO_DATA, vazioExplicadoPor: "data_autuacao_status", description: "Data TIPADA do processo candidato." },
  { header: "data_autuacao_status", key: "data_autuacao_status", width: 30, description: "Motivo da ausencia da data." },
  { header: "origem_vinculo", key: "origem_vinculo", width: 20, description: "Sempre VIA_CONSOLIDACAO nesta aba." },
  { header: "caminho_consolidacao", key: "caminho_consolidacao", width: 80, description: "Caminho COMPLETO percorrido, um salto. Compoe o GRAO." },
  { header: "ja_localizado_diretamente", key: "ja_localizado_diretamente", width: 26, description: "SIM quando o par (CNPJ, processo) ja existe em Processos_Por_CNPJ." },
  { header: "candidato_novo", key: "candidato_novo", width: 18, description: "Complemento exclusivo da coluna anterior. Somar as duas da o total de pares." },
  { header: "descricao_status_grupo", key: "descricao_status_grupo", width: 28, description: "Status do grupo percorrido." },
  { header: "descricao_tipo_grupo", key: "descricao_tipo_grupo", width: 26, description: "Tipo do grupo percorrido." },
  { header: "confianca_estrutural", key: "confianca_estrutural", width: 60, description: "Integridade da relacao no esquema." },
  { header: "confianca_semantica", key: "confianca_semantica", width: 70, description: "Plausibilidade de ser a mesma entidade." },
  { header: "semantica_homologada", key: "semantica_homologada", width: 46, description: "Sempre NAO nesta versao." },
  { header: "requer_revisao_manual", key: "requer_revisao_manual", width: 24, description: "Sempre SIM." },
  { header: "motivo_da_candidatura", key: "motivo_da_candidatura", width: 100, description: "Por que a linha existe, incluindo o caso de sobreposicao." },
  { header: "status_candidato", key: "status_candidato", width: 68, description: "Texto unico: PROCESSO CANDIDATO LOCALIZADO VIA CONSOLIDACAO — PENDENTE DE HOMOLOGACAO." },
  { header: "fonte_schema", key: "fonte_schema", width: 16, description: "Schemas de origem." },
  { header: "fonte_tabela", key: "fonte_tabela", width: 80, description: "Tabelas fisicas percorridas." },
  { header: "observacao", key: "observacao", width: 100, description: "Ressalva obrigatoria: candidato nao entra em total direto e nao sustenta certidao." }
];

export const COLUNAS_AGREGADO_CANDIDATOS: ReadonlyArray<DefinicaoColuna> = [
  { header: "quantidade_processos_candidatos_via_consolidacao", key: "quantidade_processos_candidatos_via_consolidacao", width: 44, vazioExplicadoPor: "status_consolidacao", description: "Processos DISTINTOS alcancados por consolidacao. NAO somar com os diretos." },
  { header: "quantidade_processos_novos_candidatos", key: "quantidade_processos_novos_candidatos", width: 38, vazioExplicadoPor: "status_consolidacao", description: "Candidatos que NAO estao no bloco direto. E o impacto experimental de cobertura." },
  { header: "quantidade_candidatos_ja_cobertos_diretamente", key: "quantidade_candidatos_ja_cobertos_diretamente", width: 42, vazioExplicadoPor: "status_consolidacao", description: "Sobreposicao com o bloco direto. Registrada para impedir dupla contagem." },
  { header: "quantidade_grupos_relacionados", key: "quantidade_grupos_relacionados", width: 30, vazioExplicadoPor: "status_consolidacao", description: "Grupos de consolidacao que alcancam este CNPJ." },
  { header: "quantidade_cadastros_relacionados", key: "quantidade_cadastros_relacionados", width: 32, vazioExplicadoPor: "status_consolidacao", description: "Cadastros do mesmo grupo, a um salto." },
  { header: "cobertura_processual_direta", key: "cobertura_processual_direta", width: 66, description: "A UNICA cobertura valida hoje." },
  { header: "cobertura_processual_ampliada_experimental", key: "cobertura_processual_ampliada_experimental", width: 110, description: "Hipotetica. NAO homologada, NAO substitui a direta, NAO sustenta certidao." },
  { header: "status_consolidacao", key: "status_consolidacao", width: 68, description: "Situacao da consolidacao para este CNPJ." },
  { header: "requer_homologacao_consolidacao", key: "requer_homologacao_consolidacao", width: 46, description: "Sempre SIM quando ha grupo, com os status observados." }
];
