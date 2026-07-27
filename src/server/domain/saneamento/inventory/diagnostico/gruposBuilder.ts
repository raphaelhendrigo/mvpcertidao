/**
 * ABA `Grupos_Consolidacao` (Fase 4).
 *
 * Uma linha por GRUPO — inclusive o grupo SEM item, que a aba detalhada de
 * relacoes nao mostra por nao ter aresta nenhuma. Esconder o grupo vazio faria
 * a anomalia desaparecer justamente do lugar onde ela deveria ser lida.
 *
 * A coluna decisiva e `permite_uso_como_identidade`. Ela responde a pergunta que
 * importa e, nesta replica, responde NAO para todos os grupos — com o motivo
 * escrito, nao subentendido.
 */

import { AUSENCIA, textoOu } from "../../cnpjInventoryMissingValues";
import type { DefinicaoColuna } from "../processos/processosSheetBuilder";
import type { GrupoConsolidacaoRow } from "../consolidacao/consolidacaoRepository";

const STATUS_QUE_APLICA = "Processado_com_sucesso";
const TIPO_EMPRESARIAL = "Empresa";

export type LinhaGrupo = Record<string, string | number | Date | null>;

export function construirLinhaGrupo(
  g: GrupoConsolidacaoRow,
  contexto: { pessoasEmOutroGrupo: ReadonlySet<number>; gruposComMultiplasPrincipais: ReadonlySet<number> }
): LinhaGrupo {
  const status = g.descricaoStatus ?? "(sem status)";
  const tipo = g.descricaoTipo ?? "(sem tipo)";
  const processado = status === STATUS_QUE_APLICA;
  const empresarial = tipo === TIPO_EMPRESARIAL;
  const possuiItem = Number(g.quantidadeItens) > 0;
  const principalExiste = Boolean(Number(g.principalExiste));
  const multiplasPrincipais = contexto.gruposComMultiplasPrincipais.has(Number(g.codGrupo));
  const autorreferencia = Number(g.autorreferentes) > 0;
  const pessoaEmOutroGrupo = contexto.pessoasEmOutroGrupo.has(Number(g.codPessoaPrincipal));

  // Todas as condicoes precisam valer. Basta uma falhar para o grupo nao servir
  // como identidade — e o motivo fica listado, nao resumido a um "NAO".
  const impedimentos: string[] = [];
  if (!processado) impedimentos.push(`status '${status}': o grupo nao foi processado na origem`);
  if (!empresarial) impedimentos.push(`tipo '${tipo}': nao trata de identidade empresarial`);
  if (!possuiItem) impedimentos.push("grupo sem item: nao ha cadastro relacionado");
  if (!principalExiste) impedimentos.push("pessoa principal nao localizada em comum.pessoa");
  if (multiplasPrincipais) impedimentos.push("grupo com mais de uma pessoa principal");
  if (autorreferencia) impedimentos.push("grupo com relacao autorreferente");
  impedimentos.push("semantica institucional NAO homologada");

  const estrutural = !principalExiste
    ? "BAIXA - pessoa principal ausente de comum.pessoa"
    : multiplasPrincipais
      ? "BAIXA - mais de uma pessoa principal"
      : !possuiItem
        ? "MEDIA - grupo integro porem vazio: nada a relacionar"
        : autorreferencia
          ? "BAIXA - relacao autorreferente"
          : "ALTA - grupo integro: principal unica, existente e com itens";

  const semantica = !processado
    ? `NAO AVALIAVEL - status '${status}'`
    : !empresarial
      ? `BAIXA - tipo '${tipo}'`
      : "MEDIA - processado e do tipo Empresa; ainda assim PENDENTE DE HOMOLOGACAO";

  return {
    cod_grupo: g.codGrupo,
    descricao_status: textoOu(g.descricaoStatus, AUSENCIA.NAO_INFORMADO),
    descricao_tipo: textoOu(g.descricaoTipo, AUSENCIA.NAO_INFORMADO),
    cod_pessoa_principal: g.codPessoaPrincipal,
    principal_existe: principalExiste ? "SIM" : "NAO",
    quantidade_itens: Number(g.quantidadeItens),
    quantidade_pessoas_relacionadas: Number(g.pessoasRelacionadasDistintas),
    possui_item: possuiItem ? "SIM" : "NAO",
    possui_principal: principalExiste ? "SIM" : "NAO",
    possui_multiplas_principais: multiplasPrincipais ? "SIM" : "NAO",
    possui_autorreferencia: autorreferencia ? "SIM" : "NAO",
    possui_pessoa_em_outro_grupo: pessoaEmOutroGrupo ? "SIM" : "NAO",
    processado_com_sucesso: processado ? "SIM" : "NAO",
    // A resposta a pergunta que interessa, com os motivos por extenso.
    permite_uso_como_identidade: "NAO",
    confianca_estrutural: estrutural,
    confianca_semantica: semantica,
    semantica_homologada: `NAO - ${AUSENCIA.PENDENTE_HOMOLOGACAO}`,
    requer_revisao: "SIM",
    motivo_revisao: impedimentos.join("; "),
    fonte: "comum.tConsolidacaoPessoa + tConsolidacaoPessoaItem + tStatusConsolidacaoPessoa + tTipoConsolidacaoPessoa",
    observacao: possuiItem
      ? "Grupo com itens. A pessoa principal NAO e entidade canonica oficial."
      : "GRUPO SEM ITEM: preservado de proposito. Pode ser rascunho abandonado, erro de montagem ou registro incompleto - decisao pendente."
  };
}

export const COLUNAS_GRUPOS: ReadonlyArray<DefinicaoColuna> = [
  { header: "cod_grupo", key: "cod_grupo", width: 14, description: "comum.tConsolidacaoPessoa.cod. Chave da aba." },
  { header: "descricao_status", key: "descricao_status", width: 26, description: "Dominio: Rascunho, Solicitado, Processado_com_sucesso, Processado_com_erro, Lista_de_suspensos." },
  { header: "descricao_tipo", key: "descricao_tipo", width: 24, description: "Dominio: Unidade Gestora, Pessoa Fisica, Empresa, Generico." },
  { header: "cod_pessoa_principal", key: "cod_pessoa_principal", width: 22, description: "Cadastro marcado como principal. NAO e entidade canonica oficial." },
  { header: "principal_existe", key: "principal_existe", width: 18, description: "Se o cadastro principal existe em comum.pessoa." },
  { header: "quantidade_itens", key: "quantidade_itens", width: 18, description: "Itens do grupo. Zero indica grupo vazio." },
  { header: "quantidade_pessoas_relacionadas", key: "quantidade_pessoas_relacionadas", width: 32, description: "Cadastros substituidos DISTINTOS." },
  { header: "possui_item", key: "possui_item", width: 14, description: "NAO revela grupo vazio: anomalia preservada." },
  { header: "possui_principal", key: "possui_principal", width: 18, description: "Anomalia estrutural quando NAO." },
  { header: "possui_multiplas_principais", key: "possui_multiplas_principais", width: 28, description: "Anomalia estrutural quando SIM." },
  { header: "possui_autorreferencia", key: "possui_autorreferencia", width: 24, description: "Substituido igual ao principal." },
  { header: "possui_pessoa_em_outro_grupo", key: "possui_pessoa_em_outro_grupo", width: 30, description: "Principal participa de outro grupo: exige conferencia." },
  { header: "processado_com_sucesso", key: "processado_com_sucesso", width: 24, description: "Somente este status indicaria grupo aplicado na origem." },
  { header: "permite_uso_como_identidade", key: "permite_uso_como_identidade", width: 30, description: "Resposta direta: o grupo pode ser tratado como identidade? Motivos em motivo_revisao." },
  { header: "confianca_estrutural", key: "confianca_estrutural", width: 56, description: "A relacao esta bem formada no esquema?" },
  { header: "confianca_semantica", key: "confianca_semantica", width: 60, description: "A relacao significa mesma entidade? Pergunta DIFERENTE." },
  { header: "semantica_homologada", key: "semantica_homologada", width: 46, description: "Sempre NAO nesta versao." },
  { header: "requer_revisao", key: "requer_revisao", width: 16, description: "Sempre SIM." },
  { header: "motivo_revisao", key: "motivo_revisao", width: 100, description: "Todos os impedimentos, listados." },
  { header: "fonte", key: "fonte", width: 90, description: "Tabelas fisicas utilizadas." },
  { header: "observacao", key: "observacao", width: 100, description: "Ressalva por grupo." }
];
