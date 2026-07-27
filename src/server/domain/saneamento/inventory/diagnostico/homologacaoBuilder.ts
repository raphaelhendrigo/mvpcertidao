/**
 * ABA `Matriz_Homologacao_Negocial` (Fase 8).
 *
 * Instrumento de REUNIAO, nao de sistema. Cada linha e uma pergunta que a
 * engenharia nao pode responder sozinha, acompanhada do achado tecnico que a
 * motiva e da evidencia quantitativa que a sustenta.
 *
 * ## Por que as opcoes vem preenchidas e a decisao nao
 *
 * Oferecer opcoes A/B/C com impacto e risco e trabalho tecnico legitimo: mostra
 * o que muda em cada caminho. Preencher a coluna `decisao` seria outra coisa —
 * seria a planilha decidindo por quem tem competencia. As colunas de decisao,
 * responsavel, data e vigencia saem VAZIAS de proposito, com o codigo de
 * ausencia explicito.
 */

import { AUSENCIA } from "../../cnpjInventoryMissingValues";
import type { DefinicaoColuna } from "../processos/processosSheetBuilder";

export type QuestaoHomologacao = {
  tema: string;
  pergunta: string;
  achadoTecnico: string;
  /** Preenchido na execucao com os numeros medidos. */
  evidencia: string;
  opcaoA: string;
  impactoA: string;
  opcaoB: string;
  impactoB: string;
  opcaoC: string;
  impactoC: string;
  risco: string;
  areaResponsavel: string;
  documentoReferencia: string;
};

export type NumerosParaMatriz = {
  grupos: number;
  gruposRascunho: number;
  gruposUnidadeGestora: number;
  gruposEmpresa: number;
  gruposSemItem: number;
  paresCandidatosNovos: number;
  processosCandidatosAusentes: number;
  cnpjsComCandidatoNovo: number;
  cnpjsValidos: number;
  cnpjsSemProcessoDireto: number;
  cadastrosSemCnpj: number;
  transitosInvertidos: number;
  processosAnterioresAoEscopo: number;
  datasFuturasExtremas: number;
  itensEmMaisDeUmProcesso: number;
  classificacoesNaoAvaliaveis: number;
  linhasJulgamento: number;
  coberturaClassificacao: number;
};

export function construirQuestoes(n: NumerosParaMatriz): QuestaoHomologacao[] {
  return [
    {
      tema: "Consolidacao - efeito do status",
      pergunta: "Grupos em status Rascunho podem produzir algum efeito sobre pesquisa ou certidao?",
      achadoTecnico: "Todos os grupos da replica estao em Rascunho; nenhum foi processado na origem.",
      evidencia: `${n.gruposRascunho} de ${n.grupos} grupos em Rascunho; ${n.gruposSemItem} sem item.`,
      opcaoA: "Nenhum efeito: Rascunho e trabalho em andamento.",
      impactoA: "Consolidacao deixa de ser caminho de busca ate haver grupo processado. Zero mudanca hoje.",
      opcaoB: "Efeito apenas informativo: exibir como indicio para o revisor.",
      impactoB: `${n.paresCandidatosNovos} pares candidatos entram como sinal de revisao, sem alterar totais.`,
      opcaoC: "Efeito pleno: tratar como identidade.",
      impactoC: "Risco de FALSA FUSAO. Nao recomendado sem homologacao do tipo e do status.",
      risco: "Tratar rascunho como decisao produz atribuicao indevida de processo a terceiro.",
      areaResponsavel: "Coordenadoria Processual + area dona da rotina de consolidacao",
      documentoReferencia: "docs/IDENTIDADE_CADASTRAL_E_CONSOLIDACAO.md"
    },
    {
      tema: "Consolidacao - semantica do tipo",
      pergunta: "O que diferencia, na pratica, um grupo de 'Unidade Gestora' de um grupo de 'Empresa'?",
      achadoTecnico: "O dominio tem quatro tipos; todos os grupos existentes sao de Unidade Gestora.",
      evidencia: `Unidade Gestora=${n.gruposUnidadeGestora}; Empresa=${n.gruposEmpresa}.`,
      opcaoA: "Sao finalidades distintas: unidade gestora nao trata de identidade de pessoa juridica.",
      impactoA: "Consolidacao atual fica fora do escopo de certidao de PJ.",
      opcaoB: "Sao equivalentes na pratica; o tipo e apenas rotulo de origem.",
      impactoB: "Os grupos passam a ser candidatos legitimos apos homologacao do status.",
      opcaoC: "Depende do caso; exige analise grupo a grupo.",
      impactoC: `Revisao de ${n.grupos} grupos antes de qualquer uso.`,
      risco: "Usar grupo de unidade gestora como identidade empresarial troca a pergunta.",
      areaResponsavel: "Area dona da rotina de consolidacao + NTI",
      documentoReferencia: "aba Grupos_Consolidacao"
    },
    {
      tema: "Consolidacao - status habilitante",
      pergunta: "Qual status torna a consolidacao valida para uso em pesquisa?",
      achadoTecnico: "Cinco status no dominio; apenas Rascunho em uso na replica.",
      evidencia: "Rascunho, Solicitado, Processado_com_sucesso, Processado_com_erro, Lista_de_suspensos.",
      opcaoA: "Somente Processado_com_sucesso.",
      impactoA: "Criterio objetivo e verificavel automaticamente.",
      opcaoB: "Processado_com_sucesso e Solicitado.",
      impactoB: "Amplia a cobertura, mas inclui grupo ainda nao aplicado.",
      opcaoC: "Qualquer status, com marcacao de confianca.",
      impactoC: "Exige que o revisor avalie o status caso a caso.",
      risco: "Sem criterio objetivo, cada execucao pode adotar recorte diferente.",
      areaResponsavel: "Coordenadoria Processual",
      documentoReferencia: "aba Metadados_Execucao"
    },
    {
      tema: "Consolidacao - identidade canonica",
      pergunta: "O cadastro marcado como principal representa identidade canonica da entidade?",
      achadoTecnico: "O inventario recusa esse vocabulario: 'principal' e marcacao de usuario no grupo.",
      evidencia: `${n.grupos} grupos com pessoa principal declarada.`,
      opcaoA: "Sim, apos processamento: o principal e o cadastro sobrevivente.",
      impactoA: "Habilita futura consolidacao fisica de cadastros.",
      opcaoB: "Nao: e apenas o alvo da rotina, sem valor de identidade.",
      impactoB: "Consolidacao permanece evidencia de busca, nunca de identidade.",
      opcaoC: "Depende do tipo do grupo.",
      impactoC: "Regra composta status + tipo.",
      risco: "Adotar canonicidade sem homologacao altera o sujeito da certidao.",
      areaResponsavel: "Coordenadoria Processual + juridico",
      documentoReferencia: "docs/IDENTIDADE_CADASTRAL_E_CONSOLIDACAO.md"
    },
    {
      tema: "Consolidacao - atribuicao de processos",
      pergunta: "Processos de cadastros substituidos devem ser atribuidos ao cadastro principal?",
      achadoTecnico: "O inventario exibe como candidato e nao atribui.",
      evidencia: `${n.paresCandidatosNovos} pares novos; ${n.processosCandidatosAusentes} processos ausentes do universo direto.`,
      opcaoA: "Sim, apos homologacao do grupo.",
      impactoA: `Ate ${n.cnpjsComCandidatoNovo} CNPJs teriam cobertura ampliada.`,
      opcaoB: "Nao: cada cadastro responde pelos seus proprios processos.",
      impactoB: "Cobertura permanece a direta; candidatos ficam so como sinal.",
      opcaoC: "Sim, com marcacao permanente de origem por consolidacao.",
      impactoC: "Exige campo de procedencia em toda evidencia derivada.",
      risco: "Atribuicao indevida gera certidao positiva contra quem nao tem processo.",
      areaResponsavel: "Coordenadoria Processual",
      documentoReferencia: "aba Candidatos_Via_Consolidacao"
    },
    {
      tema: "Consolidacao - retroatividade",
      pergunta: "A atribuicao por consolidacao vale retroativamente para certidoes ja emitidas?",
      achadoTecnico: "Fora do alcance tecnico: depende de efeito juridico da consolidacao.",
      evidencia: AUSENCIA.NAO_APLICAVEL,
      opcaoA: "Nao: vale da homologacao em diante.",
      impactoA: "Certidoes anteriores permanecem validas.",
      opcaoB: "Sim, com revisao das emissoes no periodo.",
      impactoB: "Exige levantamento das certidoes emitidas e reanalise.",
      opcaoC: "Somente para certidoes ainda nao utilizadas.",
      impactoC: "Exige controle de uso das certidoes.",
      risco: "Retroatividade nao decidida gera insegurança sobre emissoes passadas.",
      areaResponsavel: "Juridico + Coordenadoria Processual",
      documentoReferencia: AUSENCIA.NAO_APLICAVEL
    },
    {
      tema: "Consolidacao - grupo vazio",
      pergunta: "Um grupo sem nenhum item e erro, rascunho valido ou registro incompleto?",
      achadoTecnico: "Grupo preservado na aba Grupos_Consolidacao; nao aparece na aba de relacoes por nao ter aresta.",
      evidencia: `${n.gruposSemItem} grupo(s) sem item.`,
      opcaoA: "Rascunho valido: usuario iniciou e nao concluiu.",
      impactoA: "Nenhuma acao; apenas ignorar no processamento.",
      opcaoB: "Registro incompleto que deve ser limpo.",
      impactoB: "Acao de saneamento na origem, fora deste MVP.",
      opcaoC: "Erro de montagem que exige apuracao.",
      impactoC: "Investigacao caso a caso.",
      risco: "Baixo. Registrado para nao desaparecer do diagnostico.",
      areaResponsavel: "Area dona da rotina de consolidacao",
      documentoReferencia: "aba Grupos_Consolidacao"
    },
    {
      tema: "Cobertura - CNPJ sem processo",
      pergunta: "Que tratamento dar aos CNPJs validos sem nenhum processo localizado?",
      achadoTecnico: "Ausencia de vinculo NAO prova inexistencia de processo.",
      evidencia: `${n.cnpjsSemProcessoDireto} de ${n.cnpjsValidos} CNPJs validos sem vinculo direto.`,
      opcaoA: "Emitir previa negativa com escopo declarado.",
      impactoA: "Fluxo atual do MVP; mantem o humano no circuito.",
      opcaoB: "Abster e exigir pesquisa complementar.",
      impactoB: "Mais casos em revisao manual; menor risco de falso negativo.",
      opcaoC: "Criterio por porte ou tipo de entidade.",
      impactoC: "Exige regra adicional homologada.",
      risco: "Falso negativo e o erro que uma certidao negativa nao pode cometer.",
      areaResponsavel: "Coordenadoria Processual",
      documentoReferencia: "docs/REGRAS_NEGOCIO.md"
    },
    {
      tema: "Cadastro - entidades sem CNPJ",
      pergunta: "Como tratar os cadastros de pessoa juridica sem CNPJ preenchido?",
      achadoTecnico: "Sem CNPJ valido nao ha chave de agregacao; a busca depende de nome.",
      evidencia: `${n.cadastrosSemCnpj} cadastros sem CNPJ valido.`,
      opcaoA: "Campanha de saneamento na origem.",
      impactoA: "Melhora estrutural permanente; custo operacional alto.",
      opcaoB: "Busca por nome com revisao obrigatoria.",
      impactoB: "Fluxo atual; mantem risco de homonimo.",
      opcaoC: "Enriquecimento por fonte externa homologada.",
      impactoC: "Depende de decisao de LGPD e de contrato.",
      risco: "86% dos cadastros nesta condicao: e a maior lacuna estrutural da base.",
      areaResponsavel: "NTI + area dona do cadastro",
      documentoReferencia: "aba Cadastros_Sem_CNPJ"
    },
    {
      tema: "Julgamento - transito invertido",
      pergunta: "Qual regra aplicar a registros com data de inicio de transito posterior a de fim?",
      achadoTecnico: "Inconsistencia da FONTE. Registros preservados e marcados DADO CONFLITANTE.",
      evidencia: `${n.transitosInvertidos} registro(s) com transito invertido.`,
      opcaoA: "Ignorar a data de inicio e usar somente a de fim.",
      impactoA: "Simples; assume que a de fim esta correta.",
      opcaoB: "Excluir o registro da avaliacao temporal.",
      impactoB: "Conservador; pode gerar abstencao desnecessaria.",
      opcaoC: "Abster e enviar para revisao manual.",
      impactoC: "Mais seguro; aumenta a fila de revisao.",
      risco: "Escolher a data errada muda a classificacao temporal da certidao.",
      areaResponsavel: "Coordenadoria Processual + DBA",
      documentoReferencia: "aba Julgamentos_Por_CNPJ"
    },
    {
      tema: "Escopo temporal",
      pergunta: "Processos anteriores a 1986 pertencem ao escopo do inventario?",
      achadoTecnico: "Volume despenca antes de 1986; registros preservados e marcados OUTLIER.",
      evidencia: `${n.processosAnterioresAoEscopo} processo(s) exportado(s) anterior(es) ao escopo declarado.`,
      opcaoA: "Sim: acervo migrado legitimo, mantem no escopo.",
      impactoA: "Nenhuma exclusao; apenas marcacao.",
      opcaoB: "Nao: tratar como fora de escopo declarado.",
      impactoB: "Exige nota no escopo da certidao.",
      opcaoC: "Investigar caso a caso antes de decidir.",
      impactoC: "Volume pequeno torna a investigacao viavel.",
      risco: "Excluir por engano remove processo real do universo pesquisado.",
      areaResponsavel: "Coordenadoria Processual + DBA",
      documentoReferencia: "aba Metadados_Execucao"
    },
    {
      tema: "Qualidade temporal",
      pergunta: "Datas futuras extremas sao erro de digitacao ou codificacao especial?",
      achadoTecnico: "Datas alem do ano seguinte ao corrente, preservadas e sinalizadas.",
      evidencia: `${n.datasFuturasExtremas} data(s) futura(s) extrema(s).`,
      opcaoA: "Erro de digitacao: corrigir na origem.",
      impactoA: "Acao de saneamento fora deste MVP.",
      opcaoB: "Codificacao especial (ex.: prazo indefinido).",
      impactoB: "Exige regra de interpretacao homologada.",
      opcaoC: "Ignorar na avaliacao temporal e marcar.",
      impactoC: "Conservador; mantem rastreabilidade.",
      risco: "Interpretar codificacao como data real distorce a janela temporal.",
      areaResponsavel: "DBA + Coordenadoria Processual",
      documentoReferencia: "aba Julgamentos_Por_CNPJ"
    },
    {
      tema: "Relacionamento - join por protocolo",
      pergunta: "O join processo -> julgamento por protocolo pode ser homologado?",
      achadoTecnico: "NAO existe FK. Ambiguidade medida a cada execucao.",
      evidencia: `${n.itensEmMaisDeUmProcesso} item(ns) de sessao alcancando mais de um processo.`,
      opcaoA: "Homologar: a medicao sustenta o caminho.",
      impactoA: "Confianca sobe de empirica para declarada.",
      opcaoB: "Nao homologar: exigir chave explicita na origem.",
      impactoB: "Exige mudanca de esquema, fora deste MVP.",
      opcaoC: "Homologar com reavaliacao periodica da ambiguidade.",
      impactoC: "Mantem a medicao como controle continuo.",
      risco: "Sem homologacao, todo julgamento permanece com confianca reduzida.",
      areaResponsavel: "DBA + NTI",
      documentoReferencia: "aba Metadados_Execucao"
    },
    {
      tema: "Classificacao textual",
      pergunta: "A classificacao textual de julgamento pode ser usada como triagem?",
      achadoTecnico: "Derivada de texto livre, com cobertura parcial e vocabulario nao homologado.",
      evidencia: `Cobertura de ${n.coberturaClassificacao}% em ${n.linhasJulgamento} linhas; ${n.classificacoesNaoAvaliaveis} sem texto.`,
      opcaoA: "Sim, somente como triagem, com revisao obrigatoria.",
      impactoA: "Postura atual do MVP.",
      opcaoB: "Nao usar ate homologar o vocabulario.",
      impactoB: "Remove o rotulo da planilha; perde priorizacao.",
      opcaoC: "Homologar o dicionario e ampliar o uso.",
      impactoC: "Exige trabalho conjunto com a Coordenadoria.",
      risco: "Tratar rotulo textual como decisao juridica e o risco central deste bloco.",
      areaResponsavel: "Coordenadoria Processual",
      documentoReferencia: "aba Dicionario_Dados"
    },
    {
      tema: "Abstencao obrigatoria",
      pergunta: "Quais casos exigem abstencao obrigatoria na emissao?",
      achadoTecnico: "R-ENL ja define abstencao para entidade nao localizada.",
      evidencia: `${n.cnpjsSemProcessoDireto} CNPJs sem vinculo direto; ${n.cadastrosSemCnpj} cadastros sem CNPJ.`,
      opcaoA: "Manter apenas R-ENL.",
      impactoA: "Regra atual; ja cobre o caso mais critico.",
      opcaoB: "Ampliar para cobertura parcial declarada.",
      impactoB: "Mais abstencoes; menor risco de falso negativo.",
      opcaoC: "Ampliar para casos com evidencia conflitante.",
      impactoC: "Exige catalogo de conflitos homologado.",
      risco: "Abster de menos gera falso negativo; abster demais inviabiliza o servico.",
      areaResponsavel: "Coordenadoria Processual + juridico",
      documentoReferencia: "docs/REGRAS_NEGOCIO.md (D44)"
    }
  ];
}

export function construirLinhaMatriz(q: QuestaoHomologacao, indice: number): Record<string, string | null> {
  return {
    decisao_id: `HN-${String(indice + 1).padStart(3, "0")}`,
    tema: q.tema,
    pergunta_negocial: q.pergunta,
    achado_tecnico: q.achadoTecnico,
    evidencia_quantitativa: q.evidencia,
    opcao_a: q.opcaoA,
    impacto_a: q.impactoA,
    opcao_b: q.opcaoB,
    impacto_b: q.impactoB,
    opcao_c: q.opcaoC,
    impacto_c: q.impactoC,
    risco: q.risco,
    area_responsavel: q.areaResponsavel,
    // As quatro colunas seguintes ficam VAZIAS de proposito. Preenche-las seria
    // a planilha decidindo por quem tem competencia.
    decisao: AUSENCIA.PENDENTE_HOMOLOGACAO,
    responsavel_pela_decisao: AUSENCIA.PENDENTE_HOMOLOGACAO,
    data_da_decisao: AUSENCIA.PENDENTE_HOMOLOGACAO,
    vigencia: AUSENCIA.PENDENTE_HOMOLOGACAO,
    documento_de_referencia: q.documentoReferencia,
    status: "AGUARDANDO DECISAO",
    observacao:
      "Opcoes e impactos sao analise tecnica. A decisao NAO foi preenchida: cabe a area responsavel."
  };
}

export const COLUNAS_MATRIZ: ReadonlyArray<DefinicaoColuna> = [
  { header: "decisao_id", key: "decisao_id", width: 14, description: "Identificador estavel da questao." },
  { header: "tema", key: "tema", width: 34, description: "Bloco tematico." },
  { header: "pergunta_negocial", key: "pergunta_negocial", width: 80, description: "A pergunta que a engenharia nao pode responder sozinha." },
  { header: "achado_tecnico", key: "achado_tecnico", width: 80, description: "O que a medicao mostrou." },
  { header: "evidencia_quantitativa", key: "evidencia_quantitativa", width: 70, description: "Numeros desta execucao que sustentam a pergunta." },
  { header: "opcao_a", key: "opcao_a", width: 60, description: "Primeiro caminho possivel." },
  { header: "impacto_a", key: "impacto_a", width: 70, description: "O que muda se A for adotada." },
  { header: "opcao_b", key: "opcao_b", width: 60, description: "Segundo caminho." },
  { header: "impacto_b", key: "impacto_b", width: 70, description: "O que muda se B for adotada." },
  { header: "opcao_c", key: "opcao_c", width: 60, description: "Terceiro caminho." },
  { header: "impacto_c", key: "impacto_c", width: 70, description: "O que muda se C for adotada." },
  { header: "risco", key: "risco", width: 80, description: "Consequencia de decidir errado ou de nao decidir." },
  { header: "area_responsavel", key: "area_responsavel", width: 46, description: "Sugestao de quem tem competencia." },
  { header: "decisao", key: "decisao", width: 40, description: "VAZIA de proposito. Para preenchimento na reuniao." },
  { header: "responsavel_pela_decisao", key: "responsavel_pela_decisao", width: 40, description: "VAZIA de proposito." },
  { header: "data_da_decisao", key: "data_da_decisao", width: 40, description: "VAZIA de proposito." },
  { header: "vigencia", key: "vigencia", width: 40, description: "VAZIA de proposito." },
  { header: "documento_de_referencia", key: "documento_de_referencia", width: 50, description: "Onde ler o detalhamento." },
  { header: "status", key: "status", width: 24, description: "AGUARDANDO DECISAO ate que a area responda." },
  { header: "observacao", key: "observacao", width: 80, description: "Ressalva sobre o limite da analise tecnica." }
];
