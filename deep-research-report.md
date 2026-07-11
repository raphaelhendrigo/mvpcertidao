# Benchmark analítico para o MVP de triagem de certidões de CNPJ no eTCM

## Resumo executivo

O panorama público brasileiro mostra que **tribunais de contas já oferecem certidões automáticas ou semiautomáticas para CPF e, em vários casos, também para CNPJ**, mas quase nunca sob um único conceito uniforme de “nada consta”. A nomenclatura varia entre **certidão negativa de processos**, **contas julgadas irregulares**, **pendências**, **apenados**, **transferências voluntárias** e **operações de crédito**. Além disso, os critérios variam: alguns serviços são baseados em **decisão transitada em julgado**, outros em **registros de penalidades no momento da consulta**, e alguns exigem **login/cadastro** para pessoa jurídica. Esse benchmark é altamente compatível com o seu cenário: o MVP do eTCM deve ser entendido como **ferramenta de triagem e rastreabilidade**, não como emissor automático de certidão final, pelo menos na primeira fase. citeturn24view0turn8view2turn11view0turn31view0

O caso mais instrutivo é o do **TCU em 2026**. O próprio Tribunal informou que sua nova plataforma de certidões foi criada para substituir um modelo “**fragmentado em múltiplas plataformas descentralizadas**”; também reconheceu que o sistema anterior, o **Cadirreg**, era **isolado**, sem integração com bases de pessoal, processo eletrônico e acórdãos, o que criava **riscos de falhas de registro e até emissão indevida de certidões negativas**. A solução adotada foi **plataforma unificada**, simplificação da linguagem e integração progressiva com **gov.br**. Essa experiência pública converge diretamente com os achados do seu projeto: ligação indireta por `cod_protocolo`, baixa cobertura de `Resultado_Sessao_Item_Julgamento_Interessado` para PJ, ausência prática de `resumo_julgamento`, relevância de `data_fim_transito_julgado`, necessidade de consolidação por CNPJ e uso de **regras conservadoras com filas de revisão**. citeturn31view1turn31view2

Em outros tribunais, o padrão predominante não é “reescrever todo o legado”, mas **encapsular múltiplos sistemas em portais de serviços**. O **TCESP** expõe certidões e serviços sobre uma paisagem com **Audesp**, **e‑TCESP**, **PUSH**, painéis e protocolo digital; o **TCE‑CE** organiza certidões no **Portal de Serviços**, mas mantém integrações específicas com **SIMWEB** e **eTransparência**; o **TCE‑ES** reúne **Certidões**, **CidadES**, **e‑TCEES** e **SisaudWeb**; o **TCE‑MT** publica a certidão dentro de um portal que convive com **PCE Juris**, **Sessão Virtual** e outros serviços. Em termos arquiteturais, isso reforça que o seu MVP deve ser uma **camada web estável, auditável e somente leitura**, construída sobre a réplica do SQL Server, com **lógica de classificação versionada** e **explicabilidade**. citeturn23view0turn11view0turn24view4turn9view0

No plano acadêmico, os trabalhos encontrados reforçam três pontos que dialogam diretamente com o seu TCC: **usabilidade e comunicação** importam para a adoção do processo eletrônico; **celeridade** e desenho do fluxo importam tanto quanto a regra jurídica; e **tratamento inteligente de dados**, com integração entre bases e fontes externas, é uma frente explícita de modernização do controle externo. Em outras palavras: o valor do seu MVP está menos em “decidir sozinho” e mais em **reduzir risco, organizar a fila, documentar o motivo da classificação e capturar feedback da CP para refinamento iterativo**. citeturn29search1turn29search0turn25view2turn25view3turn28search0

```mermaid
pie title Distribuição preliminar dos 3.162 CNPJs do MVP
    "Alerta forte" : 806
    "Revisão" : 1635
    "Favorável/residual" : 343
    "Sem vínculo localizado" : 378
```

## Mapeamento dos tribunais e dos padrões de certidão

A leitura comparada dos portais mostra uma lição importante para o seu projeto: **não existe um único modelo nacional de certidão “nada consta” em tribunal de contas**. O que existe é uma família de documentos digitais, com recortes e critérios diferentes. Para o MVP do eTCM, isso significa que a saída mais institucionalmente segura é uma **classificação preliminar por fila**, acompanhada do tipo de certidão potencialmente impactada e do motivo do alerta. citeturn24view0turn8view2turn11view0turn31view0

| Tribunal | Tipo(s) de certidão/consulta digital visível | CPF | CNPJ | Observações operacionais |
|---|---|---:|---:|---|
| **TCU** | Certidão negativa de processo; certidão de contas julgadas irregulares; consulta consolidada de PJ | Sim | Sim | Emissão web por CPF/CNPJ no serviço de processo; em 2026 o TCU unificou a plataforma por reconhecer fragmentação e risco operacional; a consulta consolidada de PJ reúne TCU, CNJ e CGU e promete emissão imediata na internet. citeturn15search2turn31view1turn31view0 |
| **TCESP** | Contas julgadas irregulares PF/PJ; apenados de contrato/licitação; apenados de repasse; distribuição de processos | Sim | Sim | Para PF, a certidão considera contas com decisão **transitada em julgado**; para PJ, a pesquisa é focada em repasses ao Terceiro Setor; certidões de apenados operam no “exato momento da consulta”. citeturn24view0turn24view1turn8view1 |
| **TCE‑PR** | Certidão de contas julgadas irregulares; certidão de pendências; certidão liberatória | Sim | Sim | A certidão negativa PF é baseada em **trânsito em julgado** e exclui processos ainda em tramitação; a certidão de pendências aceita CPF e CNPJ. citeturn8view2turn8view3 |
| **TCE‑CE** | Certidão negativa de contas julgadas irregulares; certidão de processos; certidão da transparência; convênio/operação de crédito | Sim | Sim | Pessoa física pode emitir certas certidões sem cadastro; para PJ, o tribunal informa uso do **Portal de Serviços** com login, podendo emitir com base em **CPF ou CNPJ**; a certidão da transparência foi automatizada via **eTransparência**. citeturn11view0turn11view1 |
| **TCE‑MT** | Certidão on-line; validar, emitir e acompanhar | Sim | Sim | O próprio portal informa que a “Certidão On Line” atende **Pessoas Físicas, Pessoas Jurídicas e Fiscalizados** dentro do Portal de Serviços. citeturn9view0 |
| **TCE‑BA** | Certidão negativa; certidão de contas julgadas; emissão para CNPJ | Sim | Sim | O portal principal exibe campos de **CPF** e **CNPJ** para emissão/validação; a página de serviço explicita “Certidão de Contas Julgadas” por CPF e o portal lista também “Emissão de certidões CNPJ”. citeturn24view2turn24view3turn12view0 |
| **TCE‑RO** | Certidão negativa e positiva; validação de certidão | Sim | Sim | O portal do TCE‑RO expõe links separados para **solicitação de certidão de pessoa física**, **pessoa jurídica** e **validação**. citeturn8view4 |
| **TCM‑BA** | Certidões; certidão de recursos repassados; impedidos de contratar | Sim | Sim | O portal público indica emissão de certidões com horizonte de **oito anos**; FAQ pública informa emissão com **nome, CPF/CNPJ e e‑mail**; para recursos repassados, a emissão é por **CNPJ e nome da entidade**. citeturn10search0turn10search1turn10search2turn10search7 |
| **TCM‑GO** | Certidão online; emissão e validação de certidões | Indício público | Indício público | O portal institucional divulga “**Sistema de Emissão e Validação de Certidões do TCM GO**”; a página de certidão online está publicada publicamente, embora o HTML completo do formulário não esteja bem indexado. citeturn13search1turn13search0 |
| **TCE‑AM** | Certidão negativa de processos | Sim | Parcial | O TCE‑AM informou sistema **automatizado** para PF e serviço 24x7; para **gestores e pessoas jurídicas**, a certidão segue de forma convencional, por protocolo e análise específica. Esse é um benchmark útil de maturidade intermediária. citeturn11view2 |
| **TCE‑ES** | Certidão negativa de contas julgadas irregulares; transferências voluntárias; operação de crédito | Sim | Não especificado na página indexada | O portal mostra o catálogo de certidões, mas o modo público de emissão por documento não ficou explícito no conteúdo indexado. Ainda assim, o conjunto de serviços e a coexistência com CidadES e e‑TCEES mostram uma arquitetura de portal sobre múltiplos sistemas. citeturn24view4 |

Duas conclusões são particularmente importantes para o seu MVP. A primeira é que **`data_fim_transito_julgado` é um sinal crítico**: TCE‑PR, TCE‑CE, TCESP e TCU deixam claro que várias certidões negativas dependem de **julgamento definitivo** ou **decisão transitada em julgado**, e não de mera existência de processo. A segunda é que o conceito de “PJ relevante” costuma envolver **repasses, contratos, impedimentos e sanções**, não qualquer processo em que o CNPJ apareça. Isso reforça a sua estratégia de **regras conservadoras + filas executivas + explicação do motivo**. citeturn8view2turn11view0turn24view0turn31view0

## Repositórios públicos e trabalhos acadêmicos prioritários

Nos repositórios públicos encontrados, há uma concentração clara em torno de **TCU, dados públicos, crawling, validação de CPF/CNPJ e integração de consultas**, e não em torno de motores abertos de certidão dos tribunais estaduais e municipais. Essa assimetria é relevante: ela sugere que, na prática, **as regras de emissão costumam permanecer internas/proprietárias**, enquanto a comunidade abre mais facilmente os componentes de **coleta, integração, padronização e validação de entidades**. Para o seu MVP, isso favorece uma arquitetura modular: separar **coleta/consulta**, **normalização**, **classificação**, **auditoria** e **feedback**. citeturn17view0turn17view1turn17view2turn27view0turn27view2

| Projeto público | Natureza | O que oferece | Utilidade prática para o MVP |
|---|---|---|---|
| **AppCivico / AppCivicoPlataforma** | Repositório público relacionado ao TCU | Documentação de endpoints para acesso a dados abertos; o README afirma que o TCU criou a plataforma para facilitar acesso via API REST a informações abertas. citeturn17view0 | Referência de **API façade** e publicação de dados em camadas reaproveitáveis. |
| **Mcp‑Brasil / módulo TCU** | Comunidade/open source | Expõe ferramentas para **acórdãos, inabilitados, inidôneos, certidões APF, débitos, contratos, pautas e Cadirreg**; changelog informa cobertura de testes para o módulo TCU. citeturn17view2turn17view3 | Inspiração para **encapsular consultas heterogêneas** em uma interface coerente. |
| **netoferraz/acordaos-tcu** | Comunidade/open source | Base de acórdãos do TCU coletada por crawling, com publicação em **SQLite** e uso de Selenium/Scrapy. citeturn17view1 | Prova prática de que **camadas de extração + repositório de leitura** podem atender análises sem tocar o sistema transacional. |
| **controlecidadao/sinarc** | Comunidade/open source, com vínculo à Rede MPContas | Ferramenta de análise exploratória da base pública de CNPJ via grafos; o projeto informa integração ao Plano de Metas 2025 da Rede MPContas. citeturn27view0 | Referência forte para **consolidação por CNPJ**, detecção de duplicidades e visão em grafo de relações. |
| **klawdyo/validation-br** | Biblioteca open source | Validação e máscaras para CPF, CNPJ e outros identificadores brasileiros, inclusive suporte a CNPJ alfanumérico. citeturn27view2 | Útil para **input seguro**, higienização e testes. |
| **FredericoSFerreira/cnpj-cpf-validator** | Biblioteca open source | Validação, limpeza e máscara para CPF/CNPJ em TypeScript, sem dependências. citeturn27view4 | Adequada para o seu stack **Node + TypeScript**. |
| **VitorLuizC/brazilian-values** | Biblioteca open source | Funções de formatação e validação de documentos e valores brasileiros. citeturn27view3 | Útil para formatação de saída e consistência de UX. |
| **br-api/empresas-brasil** | Biblioteca de coleta de dados cadastrais de empresas | Coleta dados de CNPJ de fontes oficiais e exporta CSV/JSON. citeturn27view5 | Boa referência para **pipeline de enriquecimento/normalização** fora do banco principal. |

A literatura encontrada ajuda a fechar o argumento do TCC. Há uma linha aplicada, focada no ecossistema dos tribunais de contas, que associa transformação digital a **cultura organizacional**, **capacitação**, **tratamento de dados** e **inteligência analítica**; e há uma linha mais operacional, que enfatiza **usabilidade**, **comunicação com o usuário externo** e **duração razoável do processo eletrônico**. Isso combina perfeitamente com o seu desafio: o gargalo não é apenas técnico; ele é também **organizacional, semântico e jurídico-procedimental**. citeturn25view2turn25view3turn29search1turn29search0turn28search0

| Trabalho | Tipo | Achado útil para o MVP | Fonte |
|---|---|---|---|
| **Percepções dos usuários externos do TCE‑PB acerca da implantação do processo eletrônico** – Araújo, 2013 | Dissertação UFPB | Mostra que processo eletrônico precisa ser compreensível na comunicação com o usuário externo. citeturn29search1 | Repositório institucional UFPB. citeturn29search1 |
| **A razoável duração do processo frente à implantação do processo eletrônico perante o TCE‑PB** – Chaves, 2013 | Dissertação UFPB | Relaciona processo eletrônico com celeridade e duração razoável; útil para desenho de filas e SLAs. citeturn29search0turn29search4 | Repositório institucional UFPB. citeturn29search0 |
| **Uma análise da usabilidade do portal do TCE‑MG** – Rodrigues, 2008 | Dissertação/FJP | Reforça a importância de **usabilidade** e disponibilização formal da informação para controle social. citeturn28search0turn28search1 | Repositório FJP / IRB. citeturn28search0turn28search1 |
| **Transformação digital no controle externo** – Nazareth, TCE‑RJ | Artigo | Defende alinhamento entre estratégia digital, cultura e capacitação. citeturn25view3 | Revista do TCE‑RJ. citeturn25view3 |
| **Inteligência analítica de controle externo** – Soares e Piana, TCE‑RJ | Artigo | Defende extração de padrões a partir de bancos internos e fontes externas para atuação preventiva. citeturn25view2 | Revista do TCE‑RJ. citeturn25view2 |
| **Cadernos Enap 166 – Experiência e prática de governo digital no Brasil** | Publicação institucional | Destaca interoperabilidade, entrega de valor e transformação digital centrada no cidadão. citeturn25view5 | Repositório Enap. citeturn25view5 |

## Bases legadas, soluções adotadas e arquitetura recomendada

Os casos públicos mais maduros apontam para uma solução recorrente: **não substituir o legado de uma vez, mas criar um portal/fachada unificada, reduzir fragmentação e tornar explícitas as regras de emissão**. O TCU verbalizou isso de maneira rara e direta em 2026: o modelo anterior era fragmentado, o Cadirreg era isolado e a falta de integração com processo eletrônico, acórdãos e bases de pessoal podia gerar emissão indevida. O novo sistema buscou **unificação, confiabilidade, linguagem simples e menor risco operacional**. Esse relato é quase um espelho do seu caso e legitima tecnicamente a estratégia do MVP: **camada web separada na VM, acesso somente leitura ao SQL Server remoto, classificação versionada, e storage local apenas para auditoria, feedback e aprendizado**. citeturn31view1turn31view2

Os portais estaduais reforçam o mesmo desenho incremental. O **TCESP** coexistiu com múltiplos sistemas especializados (**Audesp**, **e‑TCESP**, **PUSH**, painéis e protocolo digital); o **TCE‑CE** expõe certidões em um portal, mas usa também **SIMWEB** e **eTransparência**; o **TCE‑ES** combina **Certidões**, **CidadES**, **e‑TCEES** e **SisaudWeb**; o **TCE‑MT** disponibiliza certidões em um portal junto de **PCE Juris** e **Sessão Virtual**. Em síntese, o padrão observado sugere fortemente uma modernização por **façade + integração gradual + regras explícitas**, e não por reescritura monolítica do legado. citeturn23view0turn11view0turn24view4turn9view0

No seu projeto, esse princípio se encaixa ainda melhor por causa dos achados já confirmados:  
o caminho de julgamento para PJ passa por **`processo.cod_protocolo -> Resultado_Sessao_Item.cod_protocolo`**, e não por um `cod_processo` direto;  
a tabela **`Resultado_Sessao_Item_Julgamento_Interessado`** tem baixa cobertura para pessoa jurídica, então ela precisa ser **fonte complementar**, não eixo principal;  
o campo **`resumo_julgamento`** não tem qualidade prática para o MVP;  
e **`data_fim_transito_julgado`** é o campo mais próximo dos critérios que os próprios tribunais e o TCU publicizam ao emitir certidões de efetivo “nada consta” ou “julgado irregular”. Esses fatos, combinados, inviabilizam uma emissão automática binária no curto prazo e favorecem uma camada de **triagem explicável**.

```mermaid
flowchart TD
    A[CNPJ informado] --> B[Normalizar e validar]
    B --> C[Buscar pessoa_juridica por CNPJ]
    C --> D[Consolidar todos os cod_pessoa]
    D --> E[Buscar interessado_processo]
    E --> F[Buscar processo]
    F --> G[Join por cod_protocolo]
    G --> H[Resultado_Sessao_Item]
    H --> I[Resultado_Sessao_Item_Julgamento]
    I --> J[Mapear cod_julgamento e termos]
    J --> K[Aplicar regra conservadora]
    K --> L[Classificar em fila executiva]
    K --> M[Registrar auditoria]
    L --> N[Permitir feedback do analista]
```

```mermaid
flowchart LR
    U[Usuários internos] --> W[VM Web<br/>React + Node/TS]
    W --> A[Autenticação e RBAC]
    W --> H[Healthcheck + Circuit Breaker]
    W --> S[(SQLite local<br/>auditoria, feedback, sessões, versão das regras)]
    W --> P[Pool de conexões SQL Server]
    P --> R[(SQL Server 2022 remoto<br/>base replicada do eTCM<br/>somente leitura)]
    W --> D[Dashboard e filas de triagem]
    W --> Q[Consulta de CNPJ]
    Q --> X[Classificador<br/>regras versionadas]
    X --> S
```

A seguir estão as recomendações práticas mais prioritárias para implementação, já adaptadas ao seu contexto técnico e institucional:

1. **Trate o MVP como camada de triagem, não como motor de certidão final.** A própria prática pública mostra que as certidões variam por domínio; seu sistema deve organizar filas e justificar o motivo da classe. Isso reduz risco institucional e se alinha ao padrão de evolução dos tribunais. citeturn24view0turn31view1

2. **Faça a trilha principal por `cod_protocolo`, não por `cod_processo` em sessão/julgamento.** Esse é um achado estrutural do seu banco. O benchmark do TCU mostra que integrações erradas entre cadastros são justamente o tipo de lacuna que gera risco operacional.

3. **Consolide por CNPJ normalizado antes de qualquer conclusão.** Seu próprio diagnóstico revelou duplicidades de `cod_pessoa` para um mesmo CNPJ; os repositórios de CNPJ e grafos encontrados reforçam que entity resolution é parte central do problema. citeturn27view0turn27view5turn27view2

4. **Versione o dicionário de `cod_julgamento` e a regra de classificação.** Como `resumo_julgamento` é fraco e a semântica varia, o caminho mais robusto é manter um dicionário versionado de termos e classes, inspirado em abordagens de taxonomia pública e padronização terminológica. O TCU, por exemplo, mantém tesauro e reorganizou a linguagem de suas certidões na nova plataforma. citeturn15search5turn31view1

5. **Crie índices apenas na réplica ou em base de apoio, nunca na base fonte do eTCM.** Se a réplica permitir tuning, os índices mais úteis tendem a ser: `comum.pessoa_juridica(cnpj)`, `etce.interessado_processo(cod_pessoa, cod_processo)`, `etce.processo(cod, cod_protocolo, cod_tipo_processo, cod_situacao)`, `etce.Resultado_Sessao_Item(cod_protocolo, cod)` e `etce.Resultado_Sessao_Item_Julgamento(cod_sessao_item, cod_julgamento, data_fim_transito_julgado)`.

6. **Implemente timeouts, retry limitado e circuit breaker desde o MVP.** Os próprios tribunais operam sobre ecossistemas plurais; sua camada web não pode cair quando o SQL remoto ou a rede falhar. O TCU tratou exatamente de risco operacional e confiabilidade na unificação da plataforma. citeturn31view1

7. **Use SQLite local apenas para metadados do MVP.** Logs de auditoria, feedback, aprendizado, incidentes e versões de regra devem ficar locais; nunca replique massivamente a base sensível do eTCM para a VM web.

8. **Torne a explicabilidade obrigatória.** Toda resposta deve mostrar **classe preliminar, flags, versão da regra e trilha resumida**. Isso é crucial porque a sua base tem lacunas conhecidas: baixa cobertura do interessado no julgamento e muitos perfis indefinidos.

9. **Separe uma fila de irrelevância previdenciária/pessoal e uma fila institucional.** O seu próprio levantamento mostrou prevalência de processos previdenciários e mistura com UJ/órgão externo; sem esse filtro, o ruído derruba a utilidade do sistema.

10. **Crie modo demo com agregados e cenários fictícios mascarados.** Isso viabiliza teste de UX, apresentação ao Ramon e validação de fluxo mesmo quando o SQL remoto estiver indisponível.

11. **Monte um conjunto curado de casos de prova.** O ideal é ter amostras de: sem vínculo; contratado com alerta forte e trânsito; contratado com alerta forte sem trânsito; ambíguo; previdenciário; duplicado; julgamento favorável; vínculo indefinido.

12. **Capture feedback estruturado e use isso para aprendizado institucional, não para “treinar IA” sem governança.** A literatura e a prática pública apontam que transformação digital em controle externo depende de cultura, usuários e regras explícitas, não só de automação técnica. citeturn25view2turn25view3

## Riscos jurídicos, LGPD e mitigação

No setor público, o tratamento de dados pessoais não depende necessariamente de consentimento quando embasado em **política pública**, **obrigação legal/regulatória** ou exercício de competências legais; mesmo assim, a administração continua obrigada a observar **finalidade**, **transparência**, direitos do titular e regras complementares dos arts. 23 a 30 da LGPD. O guia oficial do governo federal também destaca que o poder público deve informar com clareza **finalidade e forma de tratamento**, indicar encarregado, e manter dados em **formato interoperável e estruturado** quando houver uso compartilhado legítimo. Isso combina exatamente com o desenho do seu MVP: finalidade explícita de **triagem preliminar interna**, acesso apenas a usuários autorizados, e auditoria completa. citeturn26view1turn22search0turn22search4

A mitigação mais importante é conceitual: **não prometer certidão automática** enquanto a regra jurídica do TCM‑SP para CNPJ não estiver validada com Ramon/CP. A interface deve dizer de forma ostensiva que se trata de **“ferramenta de triagem preliminar”**. Isso não é conservadorismo excessivo; é coerência com a experiência do TCU, que modernizou o serviço justamente para reduzir risco operacional e elevar confiabilidade. citeturn31view1

| Risco | Impacto | Mitigação prática |
|---|---|---|
| **Emissão ou interpretação indevida como certidão final** | Alto | Rotular sempre como **classificação preliminar**; exigir revisão humana para filas 1 a 5; registrar versão da regra e motivo da classe. |
| **Exposição excessiva de dados pessoais ou empresariais** | Alto | Mascarar CNPJ na interface por padrão; nunca exibir CPF; usar hash com salt nos logs; exportar apenas agregados; perfis RBAC. Isso se alinha aos princípios e às obrigações do guia para o poder público. citeturn26view1 |
| **Compartilhamento interno sem finalidade clara** | Alto | Formalizar a finalidade pública do MVP, base legal e aviso interno de privacidade; listar dados tratados, rotas e responsáveis. citeturn26view1turn22search1 |
| **Confusão entre bases legadas e resultado incorreto** | Alto | Explicabilidade obrigatória, regra conservadora, fallback para revisão quando houver baixa cobertura ou ambiguidade; nunca depender só de `Resultado_Sessao_Item_Julgamento_Interessado`. |
| **Falha de disponibilidade do SQL remoto** | Médio/alto | Pool, timeout, retry curto, circuit breaker e dashboard com estado degradado sem derrubar a aplicação. |
| **Uso indevido por perfil não autorizado** | Médio/alto | Login local inicial no MVP, trilha de auditoria e, idealmente, futura integração com identidade corporativa, em linha com a tendência observada no TCU/gov.br. citeturn31view2 |
| **Consulta em massa sem critério** | Médio | Rate limit, limitação de resultados, paginação, proibição de SQL livre e bloqueio de exportações sensíveis. |
| **Falsos positivos por massa previdenciária e perfis indefinidos** | Médio | Filas específicas, exclusão/rebaixamento por tipo de processo, e feedback operacional contínuo da CP. |

Há ainda um risco reputacional específico: se o MVP mostrar algo parecendo “nada consta” sem explicar o universo consultado, o usuário pode entender que o sistema certificou **qualquer tipo de regularidade**. O benchmark mostra que os tribunais especificam precisamente o escopo da certidão: **processos**, **contas julgadas irregulares**, **apenamentos**, **repasses**, **operações de crédito**. Seu sistema precisa adotar o mesmo princípio de **escopo explícito**. citeturn15search2turn24view0turn31view0

## Fontes prioritárias, consultas de validação e cronograma das próximas semanas

Para continuar a validação, a ordem de confiança recomendada é: **páginas oficiais de certidões e notícias dos próprios tribunais**, depois **repositórios universitários institucionais**, depois **repositórios GitHub úteis para componentes técnicos**, e só por último fontes de terceiros comerciais. Essa priorização foi adotada neste relatório e é especialmente importante porque o tema envolve **decisão administrativa, dados pessoais e risco institucional**. citeturn31view1turn29search1turn17view0turn17view5

| Prioridade | Tipo de fonte | Exemplos para este projeto |
|---|---|---|
| Muito alta | Portal oficial do tribunal | Páginas de certidão, FAQ, notícias de modernização, carta de serviços. citeturn24view0turn11view0turn31view1 |
| Alta | Repositório institucional acadêmico | UFPB, FJP, BDTD/Oasisbr, Enap. citeturn29search1turn28search0turn25view5 |
| Média | GitHub open source útil | AppCivico, Mcp‑Brasil, acordaos‑tcu, SINARC, validation‑br. citeturn17view0turn17view2turn17view1turn27view0turn27view2 |
| Baixa | Fornecedor/terceiros | Infosimples e issues correlatas servem como indício de demanda e automação de mercado, mas não como regra jurídica. citeturn17view4turn17view5 |

As consultas abaixo tendem a trazer resultados de maior qualidade para a próxima rodada de validação:

| Objetivo | Consulta sugerida |
|---|---|
| Mapear tribunais com certidões por CPF/CNPJ | `site:tce.*.br certidão negativa CPF CNPJ tribunal de contas` |
| Verificar trânsito em julgado como critério | `site:tce.*.br "trânsito em julgado" certidão tribunal de contas` |
| Identificar portais sobre múltiplos legados | `site:tce.*.br portal de serviços certidões processo eletrônico audesp cidades simweb` |
| Encontrar dissertações sobre processo eletrônico em tribunais de contas | `site:bdtd.ibict.br "processo eletrônico" "tribunal de contas"` |
| Encontrar estudos sobre usabilidade/controle social | `site:bdtd.ibict.br usabilidade portal tribunal de contas` |
| Encontrar componentes open source para CNPJ | `site:github.com cnpj validator typescript brasil` |
| Encontrar repositórios de integração pública | `site:github.com tribunal contas tcu api dados abertos` |

### Checklist curto para a reunião com Ramon

1. **Qual é o critério institucional mínimo** para um CNPJ “não constar”: ausência de processo, ausência de decisão desfavorável, ausência de débito/multa, ou trânsito em julgado?  
2. **Processo em andamento** entra como impedimento, alerta ou mera informação?  
3. **Irregularidade ou multa sem trânsito** cai em fila de revisão ou já impede?  
4. **Contratado, responsável e consorciado** devem ter pesos iguais ou distintos?  
5. **UJ e órgão externo** devem ser separados da análise de empresa privada?  
6. **Processos previdenciários/pessoal** devem ser excluídos da lógica de certidão de CNPJ?  
7. Quando a base estiver **indefinida ou sem julgamento localizado**, a saída correta é obrigatoriamente **revisão manual**?  
8. Quais **motivos mínimos** precisam aparecer na tela para a CP confiar no resultado: classe, trânsito, papel processual, quantidade de processos, tipo de julgamento, duplicidade de CNPJ?

### Itens ainda não especificados e que afetam a implantação

O host final do SQL Server de produção da réplica, o **modo de autenticação** a ser usado pela VM web, a existência ou não de **driver ODBC/driver Node compatível** na VM, o **certificado/TLS interno** e, principalmente, o **alcance jurídico exato da futura certidão de CNPJ no TCM‑SP** continuam dependentes de validação institucional.

```mermaid
timeline
    title Próximas 8 semanas do MVP
    Semana 1 : Diagnóstico de rede, driver e autenticação
    Semana 2 : Repositório read-only e queries pela trilha cod_protocolo
    Semana 3 : Classificador conservador com regras versionadas
    Semana 4 : Dashboard, consulta por CNPJ e logs de auditoria
    Semana 5 : Feedback dos analistas e base local de aprendizado
    Semana 6 : Testes de carga, falha de banco e modo demo
    Semana 7 : Validação com Ramon/CP em casos curados
    Semana 8 : Ajustes finais, documentação e apresentação
```

A conclusão prática do benchmark é direta: **o seu caminho está correto**. O que deu certo nos tribunais mais maduros não foi “deixar a máquina emitir tudo sozinha”, mas **unificar acesso**, **explicitar escopo**, **integrar bases antes isoladas**, **usar critérios jurídicos auditáveis** e **dar melhor experiência ao usuário**. No seu caso, isso significa construir primeiro um **MVP robusto de triagem**, com foco em CNPJ consolidado, trânsito em julgado, filas executivas, logs, LGPD e aprendizagem operacional. Se esse núcleo ficar sólido, a etapa posterior de automação de saída documental deixa de ser um salto no escuro e passa a ser uma evolução controlada. citeturn31view1turn31view2turn25view2turn25view3turn26view1