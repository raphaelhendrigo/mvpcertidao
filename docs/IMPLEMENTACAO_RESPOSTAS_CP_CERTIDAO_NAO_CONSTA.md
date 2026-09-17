# Implementacao das respostas da Coordenadoria Processual

Data de incorporacao: 2026-09-15  
Fonte: `Perguntas_Respondidas_Coordenadoria_Processual_Projeto_Certidoes_eTCM.docx`  
Escopo desta etapa: **Certidao de Nao Consta Como Interessado em Processo de Controle Externo - Pessoa Juridica**.

O arquivo foi conferido por inteiro. Ele contem 126 perguntas numeradas. Ha
respostas expressas nas questoes 1 a 34, 38 a 53 e respostas inseridas no
proprio enunciado das questoes 63, 65 e 66. As demais estao em branco ou
registram que a definicao ainda depende de outra pessoa/unidade. Nenhuma
lacuna foi transformada em regra automatica.

## Regras implementadas nesta etapa

| Perguntas | Decisao da CP | Implementacao |
|---|---|---|
| 1-4 | Primeira modalidade = nao consta como interessado; corpo sem a expressao generica "nada consta" | Rota e interface exibem somente esta modalidade; texto afirma especificamente a inexistencia de processo de controle externo com a requerente como interessada |
| 3, 29-30 | Nao abrange processos administrativos internos; depois do filtro, excluir aposentadoria e pensao | Filtro processual versionado por competencia e tipo; exclusoes aparecem nas evidencias e na minuta |
| 5, 31-32, 48, 53 | Para esta certidao, o cadastro estrutural como interessado basta; julgamento e transito nao importam | Um unico vinculo estruturado no universo aplicavel produz `NAO_EMITIR`, sem consultar o resultado do julgamento |
| 6 | Uso externo, inclusive apresentacao em licitacao | Finalidade declarada no escopo; a finalidade nao altera a regra de pesquisa |
| 7 | Primeira etapa para pessoa juridica; pessoa fisica apenas como possivel evolucao | Rota atual aceita pesquisa de pessoa juridica somente por CNPJ ou somente por nome; nenhuma funcionalidade de CPF foi ativada |
| 8, 24 | Conteudo: Coordenador Processual, Secretario-Geral e Presidencia; consolidacoes: CP e SG | Minuta identifica os cargos aprovadores e nao fixa nomes de titulares; consolidacao sem homologacao nao vira prova automatica |
| 9-10 | Validade de 30 dias; razao social atual, CNPJ, base nos dados informados, exclusao administrativa, emissao e autenticidade | Resposta e PDF exibem emissao, vencimento, codigo e link de verificacao assinado; razao social da RFB prevalece quando disponivel |
| 11-16 | Identidade por raiz do CNPJ; todos os codigos, matriz e filiais pesquisados conjuntamente e afetam uns aos outros | SQL compara as oito primeiras posicoes normalizadas e agrega todos os `cod_pessoa`; processos sao deduplicados |
| 17-20, 28 | CNPJ ausente/invalido precisa de saneamento; associacao apenas por nome e caso a caso/revisao humana | Nome isolado pode localizar cadastros e processos, mas nao autoriza conclusao negativa automatica; cadastro associado sem CNPJ/invalido bloqueia previa negativa e leva a abstencao/revisao |
| 21 | Razao social deve estar atualizada sempre que possivel | Na busca por nome, o valor informado e a chave de pesquisa; na busca por CNPJ, a razao social da RFB prevalece quando disponivel; divergencia gera revisao |
| 22-23 | Fusao, cisao, incorporacao/sucessao sao caso concreto; confirmacao usa CNPJ e razao social | Nao ha inferencia automatica de sucessao; o limite fica declarado e divergencias seguem para revisao |
| 25-27 | Sem definicao suficiente sobre grupos/status de consolidacao | Grupos ajudam a localizar candidatos, mas nunca comprovam sozinhos a identidade nesta etapa |
| 33-35 | Ocorrencia apenas em documento exige analise humana; integracao de "Texto no Arquivo" depende de Ramon | Busca textual nao produz efeito automatico e consta expressamente como fonte ainda nao coberta |
| 36-38 | Sem regra definida para arquivados/quitados/anulados etc. | Nenhuma exclusao foi criada: se o vinculo estrutural aplicavel existe, ele continua contando, de modo conservador |
| 39 | Processos sigilosos devem ser considerados | Entram na contagem e na decisao; seus identificadores sao ocultados da resposta publica |
| 40 | Cobertura historica indicada: eTCM | A consulta usa a replica do eTCM; nao presume cobertura de outros sistemas |
| 41 | Pode haver vinculo incorreto, embora sem caso lembrado | Cobertura truncada, identidade ambigua e camadas heuristicamente alcancadas geram abstencao/revisao |
| 43-53 | Respostas sobre julgamentos destinam-se principalmente a segunda certidao; para a primeira, julgamento nao importa e o cadastro de interessado e a evidencia | Nenhuma regra de resultado, transito, multa ou quitacao participa desta etapa |
| 63 | Primeira certidao sem marco temporal | Todos os periodos cobertos pela replica sao pesquisados |
| 65 | Marco de 19/08/2018 refere-se a segunda certidao | Nenhum corte de oito anos ou de 19/08/2018 e aplicado nesta etapa |
| 66 | Registros anteriores a 1986/inconsistentes devem ser saneados | Sao mantidos de forma conservadora na decisao e sinalizados separadamente para saneamento |

## Tratamento das aparentes contradicoes

A resposta 43, isoladamente, diz que a existencia de processo nao deveria
impedir a certidao. No contexto da secao de julgamentos, ela se refere a
necessidade de resultado impeditivo da **segunda modalidade**. Para a primeira
modalidade, as respostas 5 e 32 dizem expressamente que a mera existencia
impede, a resposta 48 diz que julgamentos nao importam e a resposta 53 define
o cadastro de interessado como evidencia suficiente. Por especificidade e
coerencia interna, prevalece esta ultima leitura na implementacao.

## Pendencias preservadas (nao automatizadas)

- Nome oficial definitivo: a resposta 1 deixou `?`; o sistema usa a descricao
  funcional informada, sem afirmar homologacao nominal definitiva.
- Semantica dos grupos de consolidacao e de seus status (25-27).
- Integracao da busca em `Consultar Atos/Documentos - Texto no Arquivo` (34-35).
- Tratamento especial de arquivamento, quitacao, anulacao, cancelamento,
  duplicidade, reautuacao ou renumeracao (36-38).
- Evidencia minima de cobertura (42) e todas as perguntas sem resposta a partir
  de 54, exceto 63, 65 e 66.
