/**
 * ABA `LEIA_ME` — a primeira da pasta de trabalho (Fase 5).
 *
 * Existe porque um XLSX circula sem o seu relatorio. Alguem encaminha o anexo, o
 * MANIFESTO fica para tras e a planilha passa a ser lida sozinha, sem nenhum dos
 * avisos que a tornam interpretavel. Tudo que muda a leitura dos numeros precisa
 * estar DENTRO do arquivo.
 *
 * O texto e deliberadamente direto sobre o que a planilha NAO prova. A tentacao
 * de ler "0 julgamentos" como "empresa regular" e a falha mais provavel deste
 * artefato, e ela nao se resolve com nota de rodape em outro documento.
 */

export type LinhaLeiaMe = { secao: string; item: string; conteudo: string };

export type ContextoLeiaMe = {
  commit: string;
  branch: string;
  geradoEm: Date;
  versaoExportador: string;
  bancoOrigem: string;
  modoExecucao: string;
  totalCadastros: number;
  totalCnpjsDistintos: number;
  totalLinhasProcessuais: number;
  totalLinhasJulgamentos: number;
  totalLinhasConsolidacao: number;
  totalLinhasCandidatos: number;
  candidatosNovos: number;
  intervaloAnos: string;
};

export function construirLeiaMe(ctx: ContextoLeiaMe): LinhaLeiaMe[] {
  const l = (secao: string, item: string, conteudo: string): LinhaLeiaMe => ({ secao, item, conteudo });

  return [
    // ----------------------------------------------------------------- aviso
    l("1. CLASSIFICACAO", "Classificacao", "MATERIAL INTERNO RESTRITO."),
    l("1. CLASSIFICACAO", "Circulacao", "Uso interno de saneamento cadastral. NAO enviar a terceiros, NAO publicar, NAO versionar em repositorio."),
    l("1. CLASSIFICACAO", "Conteudo sensivel", "Contem CNPJ completo e nomes empresariais."),
    l("1. CLASSIFICACAO", "CPF", "NAO contem CPF. A coluna comum.pessoa_fisica.cpf foi usada apenas em predicado IS NULL, jamais selecionada."),

    // ------------------------------------------------------------- o que nao e
    l("2. O QUE ESTE ARQUIVO NAO E", "Nao e certidao", "Este arquivo NAO e certidao e nao tem validade oficial."),
    l("2. O QUE ESTE ARQUIVO NAO E", "Nao decide", "NAO produz decisao administrativa nem substitui analise da Coordenadoria Processual."),
    l("2. O QUE ESTE ARQUIVO NAO E", "Nao conclui", "Nenhuma coluna deste arquivo, isolada ou combinada, autoriza afirmar regularidade ou irregularidade de uma entidade."),

    // ------------------------------------------------------------------ fonte
    l("3. FONTE DOS DADOS", "Banco", `${ctx.bancoOrigem} — REPLICA institucional.`),
    l("3. FONTE DOS DADOS", "Modo", `${ctx.modoExecucao}. SOMENTE LEITURA: nenhuma escrita, DML ou DDL foi executada.`),
    l("3. FONTE DOS DADOS", "Defasagem", "Por ser replica, pode estar atras da base de origem. Registro recente pode ainda nao ter sido replicado."),
    l("3. FONTE DOS DADOS", "Cobertura", "Somente o eTCM. Fontes como 'Texto no Arquivo' e o sistema Visoes NAO foram consultadas — a pesquisa e PARCIAL frente a rotina institucional completa."),

    // ------------------------------------------------- as tres leituras erradas
    l("4. LEIA ANTES DE CONCLUIR", "Ausencia de vinculo", "Nao encontrar vinculo NAO prova que a entidade nao tem processo. Pode haver cadastro sem CNPJ, com grafia divergente ou fora do universo consultado."),
    l("4. LEIA ANTES DE CONCLUIR", "Ausencia de julgamento", "Nao encontrar julgamento NAO significa regularidade. Pode ser processo ainda nao julgado, ou julgamento nao alcancado pelo caminho do protocolo."),
    l("4. LEIA ANTES DE CONCLUIR", "Zero nunca e prova", "Onde a consulta foi feita e nada retornou, a celula traz o codigo de ausencia especifico. Onde a consulta NAO foi feita, a celula fica nula com NAO APLICAVEL. Os dois casos sao diferentes."),
    l("4. LEIA ANTES DE CONCLUIR", "Multiplos CNPJs", "Um mesmo nome com varios CNPJs NAO prova duplicidade: pode ser filial ou homonimo."),
    l("4. LEIA ANTES DE CONCLUIR", "Igualdade de nome", "Nome igual NAO estabelece identidade entre cadastros."),
    l("4. LEIA ANTES DE CONCLUIR", "Classificacao textual", "As categorias de julgamento sao rotulos de TRIAGEM extraidos de texto livre. NAO sao decisao juridica e nao foram homologadas."),

    // ------------------------------------------------- unidades de analise
    l("5. UNIDADES DE ANALISE", "(a) CADASTRO", "comum.pessoa.cod (cod_pessoa). E um REGISTRO cadastral, NAO uma empresa. A mesma empresa pode ter varios cadastros; nada no esquema prova que dois cadastros sao a mesma entidade."),
    l("5. UNIDADES DE ANALISE", "(b) CNPJ", "Documento normalizado com 14 posicoes. E a chave de agregacao deste inventario, e so entra na agregacao quando o digito verificador confere."),
    l("5. UNIDADES DE ANALISE", "(c) VINCULO PROCESSUAL", "Ligacao entre um cadastro e um processo, com papel e qualificacao. A mesma pessoa pode figurar no mesmo processo com papeis diferentes — sao vinculos distintos, nao duplicatas."),
    l("5. UNIDADES DE ANALISE", "(d) JULGAMENTO", "Registro em Resultado_Sessao_Item_Julgamento, alcancado a partir do processo pelo PROTOCOLO. Um processo pode ter varios itens de sessao e varios julgamentos."),
    l("5. UNIDADES DE ANALISE", "(e) RELACAO DE CONSOLIDACAO", "Aresta entre um cadastro e outro membro do mesmo grupo de consolidacao do eTCM. E DECLARACAO institucional de que se referem a mesma entidade — nao e prova."),
    l("5. UNIDADES DE ANALISE", "(f) PROCESSO CANDIDATO", "Processo de um cadastro relacionado por consolidacao, NAO alcancado pelo vinculo direto do CNPJ. E hipotese EXPERIMENTAL, nunca vinculo."),

    l("5-A. CONSOLIDACAO: O QUE E E O QUE NAO E", "O que a fonte declara", "Grupos com uma pessoa PRINCIPAL e N SUBSTITUIDAS. A estrutura e uma ESTRELA: nao ha aresta declarada entre duas substituidas."),
    l("5-A. CONSOLIDACAO: O QUE E E O QUE NAO E", "Pessoa principal", "NAO e entidade canonica oficial. E a marcacao feita por quem montou o grupo."),
    l("5-A. CONSOLIDACAO: O QUE E E O QUE NAO E", "Status dos grupos", "SEMANTICA_STATUS_PENDENTE_HOMOLOGACAO. O significado operacional de cada status NAO foi inferido pelo nome. Confira a distribuicao na aba Metadados_Execucao."),
    l("5-A. CONSOLIDACAO: O QUE E E O QUE NAO E", "Tipo dos grupos", "O dominio tem Unidade Gestora, Pessoa Fisica, Empresa e Generico. Apenas 'Empresa' trataria de identidade empresarial — confira quantos grupos sao desse tipo antes de concluir qualquer coisa."),
    l("5-A. CONSOLIDACAO: O QUE E E O QUE NAO E", "Nenhuma fusao", "NENHUM cadastro foi fundido, alterado ou unificado. O inventario nao escreve na base institucional."),
    l("5-A. CONSOLIDACAO: O QUE E E O QUE NAO E", "Risco de FALSA FUSAO", "Tratar um grupo nao homologado como identidade juntaria entidades distintas e produziria certidao errada contra quem nao tem processo."),
    l("5-A. CONSOLIDACAO: O QUE E E O QUE NAO E", "Risco de FALSA SEPARACAO", "Ignorar um grupo legitimo deixaria de localizar processos existentes — falso negativo, o erro que uma certidao negativa nao pode cometer. Por isso os candidatos sao EXIBIDOS, e nao descartados."),

    l("5-B. COBERTURA: DIRETA x AMPLIADA", "Cobertura DIRETA", "Processos alcancados pelo vinculo do proprio CNPJ. E a UNICA cobertura valida hoje, e a unica que alimenta quantidade_processos_distintos."),
    l("5-B. COBERTURA: DIRETA x AMPLIADA", "Cobertura AMPLIADA EXPERIMENTAL", "Hipotese: diretos + candidatos novos. NAO homologada, NAO confirmada, NAO substitui a direta e NAO sustenta certidao."),
    l("5-B. COBERTURA: DIRETA x AMPLIADA", "Sobreposicao", "Candidato cujo par (CNPJ, processo) ja existe no bloco direto. Registrado para IMPEDIR dupla contagem: somar candidatos aos diretos inflaria a cobertura."),
    l("5-B. COBERTURA: DIRETA x AMPLIADA", "Nao altera a emissao", "Nenhum candidato pode alterar automaticamente a emissao de certidao. A decisao depende de homologacao institucional dos grupos."),

    // ------------------------------------------------------------------ graos
    l("6. GRAO DE CADA ABA", "CNPJs_Distintos", "Uma linha por CNPJ normalizado distinto."),
    l("6. GRAO DE CADA ABA", "Cadastros_Por_CNPJ", "Uma linha por (CNPJ valido, cod_pessoa)."),
    l("6. GRAO DE CADA ABA", "Cadastros_Sem_CNPJ", "Uma linha por cod_pessoa sem CNPJ valido."),
    l("6. GRAO DE CADA ABA", "Processos_Por_CNPJ", "cnpj x cod_pessoa x cod_processo x tipo_interessado x qualificacao_interessado x origem_vinculo. Contar linhas SUPERESTIMA processos: use quantidade_processos_distintos."),
    l("6. GRAO DE CADA ABA", "Julgamentos_Por_CNPJ", "cnpj x cod_pessoa x cod_processo x cod_sessao_item x cod_registro_julgamento."),
    l("6. GRAO DE CADA ABA", "Consolidacoes_Por_CNPJ", "cnpj x cod_pessoa x cod_grupo x papel_no_grupo x cod_pessoa_principal x cod_pessoa_relacionada."),
    l("6. GRAO DE CADA ABA", "Candidatos_Via_Consolidacao", "cnpj x cod_pessoa_origem x cod_grupo x cod_pessoa_relacionada x cod_processo x tipo_interessado x qualificacao_interessado x caminho_consolidacao. O nome completo seria Processos_Via_Consolidacao_Candidatos, mas o Excel limita nome de aba a 31 caracteres."),
    l("6. GRAO DE CADA ABA", "CNPJs_Multiplos_Cadastros", "Uma linha por CNPJ que aparece em mais de um cadastro."),
    l("6. GRAO DE CADA ABA", "Nomes_Multiplos_CNPJs", "Uma linha por nome normalizado com mais de um CNPJ. Agrupamento HEURISTICO."),

    // ------------------------------------------------------- identificadores
    l("7. IDENTIFICADORES", "cod_processo", "etce.processo.cod e varchar(20), formato SS/NNNNNN/AAAA. E TEXTO. Converter para numero produz NaN e colapsa a contagem de processos distintos para 1."),
    l("7. IDENTIFICADORES", "cod_protocolo, cod_sessao_item, cod_registro_julgamento", "int no banco, mas tratados como identificadores OPACOS: nunca somados, ordenados aritmeticamente ou convertidos."),
    l("7. IDENTIFICADORES", "cod_julgamento", "APESAR DO NOME, nao identifica o julgamento: e codigo de DOMINIO (224 valores distintos, 5.202 nulos). O identificador e cod_registro_julgamento."),
    l("7. IDENTIFICADORES", "Se abrir no Excel", "Nao reformate estas colunas como numero: o Excel removeria zeros e barras, destruindo o identificador."),

    // ------------------------------------------------------- vocabulario
    l("8. ESTADOS DE AUSENCIA", "Por que existem", "Celula vazia e 'N/A' sao ambiguos: nao distinguem 'consultei e nao achei' de 'nao consultei' de 'a coluna nao existe'. Cada situacao exige acao diferente do analista."),
    l("8. ESTADOS DE AUSENCIA", "NAO LOCALIZADO NA FONTE CONSULTADA", "A consulta rodou e nao retornou registro. NAO prova inexistencia."),
    l("8. ESTADOS DE AUSENCIA", "NAO INFORMADO NO CADASTRO", "O registro existe, mas o campo esta vazio na origem."),
    l("8. ESTADOS DE AUSENCIA", "NAO MAPEADO NO ESQUEMA", "A coluna nao existe na replica. Ex.: endereco, municipio, UF, CEP, e-mail e telefone nao existem em comum.pessoa_juridica."),
    l("8. ESTADOS DE AUSENCIA", "NAO APLICAVEL", "A pergunta nao faz sentido para esta linha — inclusive quando a consulta nao foi feita por falta de chave valida."),
    l("8. ESTADOS DE AUSENCIA", "SEM PROCESSO / SEM JULGAMENTO LOCALIZADO", "Consulta feita, resultado vazio. Nunca leia como 'nao possui'."),
    l("8. ESTADOS DE AUSENCIA", "DADO CONFLITANTE", "Fontes ou caminhos discordam. Registro PRESERVADO para conferencia, nunca descartado."),
    l("8. ESTADOS DE AUSENCIA", "OUTLIER_TEMPORAL", "Data fora da faixa plausivel. O valor e PRESERVADO: a planilha nao decide que a fonte esta errada."),
    l("8. ESTADOS DE AUSENCIA", "PENDENTE DE HOMOLOGACAO INSTITUCIONAL", "O dado existe, mas o significado nao foi confirmado com a area responsavel."),

    // ------------------------------------------------------------ limitacoes
    l("9. LIMITACOES CONHECIDAS", "Relacionamento por protocolo", "processo -> julgamento passa por cod_protocolo. NAO existe chave estrangeira. A confianca declarada e ALTA_EMPIRICA_PENDENTE_HOMOLOGACAO — sustentada por medicao, nao por contrato do esquema."),
    l("9. LIMITACOES CONHECIDAS", "Codigos de dominio", "Tipo de interessado, qualificacao, situacao e cod_julgamento aparecem CRUS, prefixados por COD, porque nao ha tabela de dominio homologada."),
    l("9. LIMITACOES CONHECIDAS", "Recuperacao via consolidacao", "Implementada apenas como CANDIDATO EXPERIMENTAL, a UM salto da aresta declarada. Nenhum candidato entra nos totais diretos."),
    l("9. LIMITACOES CONHECIDAS", "Fecho transitivo", "NAO percorrido. Duas substituidas do mesmo grupo nao tem aresta declarada entre si; afirmar essa ligacao iria alem do que a fonte diz."),
    l("9. LIMITACOES CONHECIDAS", "Abas ausentes", "Evidencias_Criticas, Fontes_Por_CNPJ e Pendencias_Qualidade NAO fazem parte desta versao. Nenhuma aba vazia foi criada para aparentar conclusao."),
    l("9. LIMITACOES CONHECIDAS", "Amostra inicial", "A amostra dos 50 menores cod_pessoa foi teste tecnico de consulta. NAO e representativa e NAO foi extrapolada: todos os totais aqui vem de censo."),

    // ------------------------------------------------------------ procedencia
    l("10. PROCEDENCIA", "Commit", ctx.commit),
    l("10. PROCEDENCIA", "Branch", ctx.branch),
    l("10. PROCEDENCIA", "Gerado em", ctx.geradoEm.toISOString()),
    l("10. PROCEDENCIA", "Versao do exportador", ctx.versaoExportador),
    l("10. PROCEDENCIA", "Cadastros lidos", String(ctx.totalCadastros)),
    l("10. PROCEDENCIA", "CNPJs distintos", String(ctx.totalCnpjsDistintos)),
    l("10. PROCEDENCIA", "Linhas processuais", String(ctx.totalLinhasProcessuais)),
    l("10. PROCEDENCIA", "Linhas de julgamento", String(ctx.totalLinhasJulgamentos)),
    l("10. PROCEDENCIA", "Linhas de consolidacao", String(ctx.totalLinhasConsolidacao)),
    l("10. PROCEDENCIA", "Linhas de candidatos", `${ctx.totalLinhasCandidatos} (dos quais ${ctx.candidatosNovos} par(es) novo(s) — EXPERIMENTAL)`),
    l("10. PROCEDENCIA", "Intervalo temporal observado", ctx.intervaloAnos),
    l("10. PROCEDENCIA", "Onde conferir", "A aba Metadados_Execucao traz censos, tipos SQL, metodos e checagens. A aba Dicionario_Dados descreve cada coluna.")
  ];
}

export const COLUNAS_LEIA_ME = [
  { header: "secao", key: "secao", width: 30, description: "Bloco tematico do aviso." },
  { header: "item", key: "item", width: 44, description: "Assunto especifico." },
  { header: "conteudo", key: "conteudo", width: 130, description: "Texto do aviso, da definicao ou da limitacao." }
];
