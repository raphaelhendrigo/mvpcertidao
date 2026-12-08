# TCC — PROBLEMA, MÉTODO E RESULTADOS (documento acadêmico vivo)

MBA em Ciência de Dados — USP · Defesa prevista: **janeiro de 2027**
Versão 1.0 · Última revisão: 2026-07-15 · Autor: Raphael Hendrigo (TCM-SP)

> Regras deste documento: nenhum resultado inventado; todo número tem
> query/data/população registradas (ver `docs/DATA_PROFILING.md` e
> `docs/DIARIO_TECNICO_PROJETO.md`); refinamentos do problema de pesquisa
> preservam a formulação anterior (§4.1).

## 1. Contexto institucional

O TCM-SP emite, a pedido, certidões sobre pessoas jurídicas — em especial a
Certidão Negativa de Contas Julgadas Irregulares (fundamento citado nos
expedientes: MROSC, Lei 13.019/2014, art. 39, VI/VII). A pesquisa que
fundamenta a certidão é manual: consultas ao eTCM por nome E CNPJ, à
funcionalidade "Texto no Arquivo" e ao sistema Visões, com conhecimento tácito
das unidades (UTPA → SG → Coordenadoria Processual → Presidência). Casos reais
estudados integralmente: expedientes 006797/2026 (nada consta) e 006520/2026
(14 processos localizados e certidão negativa emitida — a existência de
processo não impede a certidão; decide a data do trânsito em julgado de
julgamento irregular).

## 2. Problema institucional

A pesquisa manual depende de consultas dispersas e de uma base legada com
qualidade cadastral heterogênea: 86% das PJs sem CNPJ, fragmentação da mesma
empresa em múltiplos cadastros, PJs migradas como pessoa física, abreviações
legadas de grafia e réplica sem SLA de atualização — com risco concreto de
falso negativo (não localizar processos) e de esforço manual alto.

## 3. Problema científico

Como avaliar e tratar sistematicamente a qualidade de uma base legada de
controle externo para produzir uma camada de dados rastreável e adequada a um
mecanismo explicável de apoio à triagem — sem escrita na base-fonte e sem
substituir a decisão humana?

## 4. Pergunta de pesquisa

**Formulação vigente (definida pelo autor em 2026-07-15):**

"Como avaliar, tratar e estruturar a qualidade dos dados históricos de pessoas
jurídicas e de seus vínculos processuais em uma base legada de controle
externo municipal, de modo a viabilizar uma triagem rastreável, explicável e
segura para apoiar o processo de emissão de Certidão Negativa de Contas
Julgadas Irregulares, sem alterar a base-fonte e sem substituir a decisão
humana?"

### 4.1 Histórico de refinamentos
- v1 (2026-07-15): formulação acima (inicial oficial). Nenhum refinamento até o momento.

## 5. Objetivo geral

Avaliar e tratar a qualidade dos dados históricos relacionados a pessoas
jurídicas e seus vínculos processuais em uma base legada de controle externo
municipal, desenvolvendo uma arquitetura de dados saneada e um mecanismo
rastreável e explicável de apoio à triagem da Certidão Negativa de Contas
Julgadas Irregulares.

## 6. Objetivos específicos

1. Data Profiling da base histórica relevante para PJ. 2. Identificar
problemas de completude, validade, consistência, unicidade, duplicidade,
integridade referencial, padronização, atualidade, ambiguidade e fragmentação
cadastral. 3. Mapear tabelas/campos/relacionamentos. 4. Catalogar e explicar
as queries. 5. Construir camada saneada separada da base original.
6. Regras transparentes de transformação/consolidação. 7. Mecanismos de
triagem. 8. Avaliar qualidade dos resultados. 9. Comparar processo atual ×
apoiado. 10. Documentação técnica e científica reprodutível.

Status: 1–7 com implementações iniciais reais; 8–9 parcialmente (validação
Dorina; casos 006797/006520 reproduzidos); 10 em curso contínuo.

## 7. Hipóteses / questões investigativas

- H1: a busca somente por CNPJ tem cobertura materialmente inferior à busca ampliada por camadas. **Evidência atual: suportada** (6→37 processos no caso real; 86% do cadastro sem CNPJ).
- H2: regras determinísticas versionadas + fallback conservador (ambíguo⇒humano) permitem triagem segura sem decisão automática indevida. Evidência atual: nenhuma decisão automática indevida detectada nos casos reais reproduzidos; medição sistemática pendente (§16).
- H3: a camada saneada auditável reduz retrabalho sem perder rastreabilidade. Pendente de medição.
- Q-invest: qual a trilha de julgamento oficial completa? (risco de falso negativo — pergunta ao DBA).

## 8. Dados utilizados

Réplica `etcm` (SQL Server 2022, SQL2022-4), recorte PJ: `comum.pessoa[,_juridica,_fisica]`, `comum.tipo_classificacao`, `comum.tConsolidacaoPessoa*`, `etce.processo`, `etce.interessado_processo`, `etce.tipo_processo`, `etce.Resultado_Sessao_Item[_Julgamento]`; dados públicos do cadastro CNPJ/RFB (validação informativa); expedientes reais 006797/2026 e 006520/2026 como padrão-ouro qualitativo.

## 9. Limitações de acesso

Somente leitura; sem acesso aos sistemas "Texto no Arquivo" e Visões (cobertura declaradamente parcial); réplica sem SLA conhecido; sem credencial de escrita em qualquer ambiente institucional.

## 10. Base read-only

Invariante A2 (`docs/REGRAS_NEGOCIO.md`): guard programático que rejeita DML/DDL; toda o saneamento ocorre em camada própria (SQLite local versionado por run).

## 11. Metodologia

Design Science Research adaptada: ciclos de (i) diagnóstico empírico (profiling), (ii) construção de artefato (camadas de busca/saneamento/triagem versionadas), (iii) avaliação contra casos reais e pesquisa institucional de referência, (iv) documentação/auditoria. Instrumentação: queries catalogadas, regras com versão semântica datada, testes automatizados (210), diário técnico.

## 12. Data Profiling

Ver `docs/DATA_PROFILING.md` (números medidos + backlog). Síntese: ausência de CNPJ é o problema dominante (86%); duplicidade real (153 CNPJs multi-cadastro); inconsistência de tipo (PJ-como-PF com CPF nulo); padronização de nomes (abreviações legadas); atualidade da réplica comprometida para consolidação.

## 13. Dimensões de qualidade

Operacionalizadas: completude, validade, unicidade, consistência, padronização, atualidade, integridade (parcial), rastreabilidade (por construção do artefato). Pendentes de medição sistemática: precisão, coerência temporal fina (§ backlog do profiling).

## 14. Arquitetura de saneamento

SOURCE (réplica read-only) → STAGING (extração parametrizada em memória, batch/keyset) → CLEAN (SQLite local: runs versionados, original+saneado+regra+versão+timestamp+confiança) → CURATED/APP (visão canônica consultada pela certidão via feature flag, com fallback à consulta direta). Justificativa e alternativas: `docs/adr/ADR-001-arquitetura-base-saneada.md`.

## 15. Desenvolvimento do MVP

Fastify+React+TS; busca ampliada em camadas com explicabilidade por processo; classificação com fallback conservador; modelos de certidão por ocorrência (espelhando os expedientes reais); validação RFB informativa; PDFs com disclaimer de MVP; auditoria com hash/máscara (LGPD).

## 16. Estratégia de avaliação

(a) reprodução de casos reais (006797: reproduzido integralmente; 006520/Dorina: cobertura 37 alcançada; emissão vai a revisão manual por cobertura de julgamento — comportamento conservador correto); (b) comparação busca simples × ampliada; (c) [PLANEJADO] amostra validada por humanos (UTPA) com matriz de concordância sistema×analista; (d) [PLANEJADO] métricas de falso negativo/positivo sobre amostra curada; (e) [PLANEJADO] tempo de pesquisa antes/depois.

## 17. Métricas

Definidas e já mensuráveis: cobertura de busca (processos únicos por camada), taxa de encaminhamento a revisão, contagens de qualidade (profiling). Pendentes: concordância humano×sistema, FN/FP, tempo.

## 18. Resultados preliminares (somente medidos)

- Cobertura: 6 (CNPJ) → 37 (ampliada) processos no caso Dorina; 37 = referência do sistema atual do analista; pesquisa institucional listou 14.
- Reprodução institucional: caso 006797 reproduzido fim-a-fim (nada consta + RFB ATIVA + razão social oficial impressa).
- Qualidade: 25.542 PJs; 86% sem CNPJ; 153 CNPJs duplicados; 28 inválidos; 24 agrupamentos multi-CNPJ.
- Engenharia: 210 testes automatizados verdes; regras 100% versionadas; zero CNPJ completo/CPF em logs (auditado por regex).

## 19. Limitações

Cobertura parcial de fontes (Texto no Arquivo/Visões); trilha de julgamento não confirmada como exaustiva; réplica datada; dicionário semântico não homologado juridicamente; provedor RFB não homologado; TRECHO DESCOBERTO temporal até 19/08/2026 (janela móvel inicia antes do corte de migração 2018-08-19 — negativas exigem conferência humana do trecho; evolução da regra documentada com 3 formulações em `docs/REGRAS_NEGOCIO.md` §2, material metodológico relevante sobre governança de regras).

## 20. Riscos

Falso negativo jurídico (trilha/fonte incompleta), falso positivo (homônimo), mudança de regra institucional, dependência de indivíduo, indisponibilidade de provedor externo.

## 21. Contribuições (esperadas)

(i) diagnóstico quantificado de qualidade de uma base legada de controle externo; (ii) arquitetura de saneamento auditável sem escrita na fonte; (iii) mecanismo de triagem explicável com fallback humano; (iv) protocolo de validação com casos institucionais reais; (v) catálogo didático de queries como instrumento de governança.

## 21-A. Validação independente como requisito metodológico (2026-07-26)

Achado metodológico central desta fase, detalhado em
`docs/LICOES_VALIDACAO_INDEPENDENTE.md`.

**O defeito.** `etce.interessado_processo.cod_processo` é `varchar(20)` — um
identificador textual `SS/NNNNNN/AAAA`. O código o tratava como número.
`Number("TC/999002/2099")` devolve `NaN`, e `Set` trata `NaN` como igual a si
mesmo (SameValueZero). A contagem de processos distintos colapsou de **56.827
para 1**, e 66.625 das 71.726 linhas foram descartadas como falsas duplicatas.

**Por que doze checagens não pegaram.** Todas comparavam agregado contra
detalhe — ambos produzidos pelo mesmo pipeline, ambos igualmente errados. *Um
sistema que se valida contra si mesmo confirma a própria versão dos fatos.* A
única verificação com referência externa (`PROC-10`, comparação com censo
`COUNT_BIG`) estava marcada como pendência tolerada e nunca executava. O defeito
foi encontrado por leitura humana de um número implausível no console.

**A correção metodológica**, em três camadas:

1. censo `COUNT_BIG` medido na própria execução, por caminho de consulta distinto
   do que monta as linhas, com equações de reconciliação bloqueantes
   (`censo_bruto = excluídas + elegíveis`; `elegíveis = duplicidades +
   exportadas`) — nenhum número fixado em código;
2. verificações de **cardinalidade** (`PROC-13/14`, `JULG-02/14`), que denunciam
   a assinatura de uma chave destruída, algo que nenhuma comparação interna vê;
3. **auditor externo versionado**, que lê o artefato final e escreve as próprias
   consultas, sem importar nenhum módulo do exportador.

**Identificadores opacos.** A lição de fundo não é "cuidado com `Number()`", e
sim que identificador não é quantidade. Tipos marcados
(`OpaqueIdentifier<K>`) e um teste arquitetural por AST tornam a conversão
impossível de reintroduzir por descuido.

**O auditor também erra.** Na primeira execução ele reprovou quatro checagens:
três eram defeitos dele — inclusive ter caído na mesma armadilha do nome
enganoso `cod_julgamento`, que é código de domínio e não identificador — e uma
era defeito real do exportador. Divergência entre duas implementações
independentes é pedido de investigação, nunca prova de qual está certa.

**Consequência para a tese.** Validação cruzada interna é condição necessária e
insuficiente. Onde a conclusão tem efeito jurídico, a verificação precisa de
referência externa ao processo que produziu o número — caso contrário mede-se
apenas a consistência interna do próprio erro.

## 21-B. Resolução de entidades: exibir sem incorporar (2026-07-26)

Detalhamento em `docs/IDENTIDADE_CADASTRAL_E_CONSOLIDACAO.md`.

**Identidade cadastral ≠ entidade.** `cod_pessoa` identifica um registro, não uma
organização. Nada no esquema prova que dois cadastros são a mesma entidade — nem
que são diferentes. A única declaração institucional disponível são os **grupos
de consolidação** do eTCM.

**Declaração não é prova.** Os 9 grupos da réplica são estruturalmente íntegros
(0 sem principal, 0 com múltiplas principais, 0 autorreferentes, 0 cadastros
inexistentes) e ainda assim **semanticamente inaplicáveis**: todos estão em
status `Rascunho` e todos são do tipo `Unidade Gestora` — o tipo `Empresa` existe
no domínio e não tem nenhum grupo. Daí a separação, adotada em toda a exportação,
entre **confiança estrutural** e **confiança semântica**: tratá-las como uma só
produz falsa sensação de solidez.

**A assimetria que define o desenho.** Há dois erros simétricos e ambos caros:

- *falsa fusão* — tratar grupo não homologado como identidade junta entidades
  distintas e produz acusação indevida numa certidão;
- *falsa separação* — ignorar grupo legítimo deixa de localizar processos
  existentes: falso negativo, o erro que uma certidão negativa não pode cometer.

A resposta adotada é **exibir sem incorporar**. Os 5.104 pares (CNPJ, processo)
alcançáveis por consolidação e não pela busca direta ficam visíveis, com o
caminho completo percorrido, mas **nunca** entram em
`quantidade_processos_distintos`. Descartar esconderia o risco de falsa
separação; incorporar criaria o de falsa fusão.

**Sobreposição medida, não estimada.** Dos 5.487 pares candidatos, 383 já existem
no bloco direto. Sem registrar essa sobreposição, o impacto sairia inflado em
7,5%. Duas categorias mutuamente exclusivas e exaustivas (`CONS-10`/`CONS-11`),
reconferidas de forma independente pelo auditor (`AUD-29`).

**Impacto potencial**: 9 de 3.134 CNPJs válidos (0,29%), todos já com vínculo
direto — nenhum passaria de "sem processo" para "com processo". O risco imediato
é baixo, mas a questão permanece aberta porque a réplica **não contém todos os
grupos** (o caso Dorina já mostrou isso).

**Três travas contra alteração automática da emissão**: de dados (`CONS-12`
compara os totais diretos antes e depois), de vocabulário (`PROCESSO CANDIDATO
… PENDENTE DE HOMOLOGACAO`, nunca `PROCESSO LOCALIZADO`) e de processo
(`requer_revisao_manual = SIM`). Nenhum cadastro foi fundido (`CONS-13`).

**Consequência para a tese.** Em resolução de entidades sobre base legada, a
contribuição defensável não é decidir a identidade — é **quantificar o que a
decisão mudaria** e entregar isso a quem tem competência para homologar.

## 21-C. Unidade de medida como requisito de validade (2026-07-26)

Detalhamento em `docs/UNIDADES_E_CENARIO_EXPLORATORIO.md`.

**O erro que a V5 cometeu.** O Resumo somou `56.827 + 5.104`. Ambas as parcelas
estavam corretas — e a soma não tem referente. 56.827 são **processos
distintos**; 5.104 são **pares (CNPJ, processo) novos**. Não existe grandeza no
domínio que valha 61.931. O defeito é insidioso porque *cada parcela sobrevive à
revisão isolada*: só a declaração da unidade ao lado do valor o torna visível.

**Três unidades, todas legítimas.** Linha do grão (um caminho percorrido até o
dado), processo (`cod_processo` distinto) e par (`cnpj_normalizado`,
`cod_processo`). Linhas > pares porque o mesmo par é alcançado por caminhos
diferentes; pares > processos porque um processo com duas partes conta duas vezes
por par. Medir "o total" sem dizer de quê é ambiguidade, não síntese.

**Consequência mensurável.** Medidos em separado, os incrementos do cenário
exploratório **divergem**: 8,84% em processos e 7,25% em pares. Reportar um só
deles como "o incremento" já seria impreciso. A V6 agrega por **união dentro de
um mesmo universo**, nunca por soma entre universos, e `CONS-18` bloqueia a
exportação se alguma identidade falhar. O auditor externo procura literalmente a
soma proibida no texto do Resumo (`AUD-36`).

**Reconciliação por igualdade, não por desigualdade.** `exportadas <= censo` é
verdadeiro mesmo quando linhas somem por defeito. A equação exata obriga a nomear
cada ausência: `6.030 brutas − 0 documentais − 0 estruturais − 49 duplicidades
exatas = 5.981 exportadas`. As 49 são colisões reais no grão, contadas e não
escondidas por um `DISTINCT` no banco.

**"Cobertura" vira "cenário".** `cobertura_ampliada_experimental` foi renomeado
para `cenario_exploratorio_relacoes_nao_homologadas`. Cobertura tem peso
operacional — sugere alcance efetivo da busca, algo que a certidão pode invocar.
A troca não é cosmética: é a diferença entre um número citável numa decisão e um
que não é.

**O que a decisão negocial precisa saber.** Nenhum dos 373 CNPJs sem vínculo
direto ganharia processo pelo cenário exploratório; os 9 CNPJs com candidato novo
já têm vínculo direto. Homologar a consolidação amanhã **não moveria um único
CNPJ** de "sem processo" para "com processo". Isso reduz a urgência — e não a
elimina, porque a réplica não contém todos os grupos.

**Amostra estratificada determinística.** Amostragem aleatória simples sobre
3.162 CNPJs quase não pegaria os casos raros que mais importam. 12 estratos, com
os pequenos entrando por **censo** (trânsitos invertidos, processos anteriores ao
escopo, datas futuras, grupos). Semente fixa e PRNG próprio, porque
`Math.random()` não aceita semente: sem determinismo, dois revisores discutindo
"o caso 47" olhariam registros diferentes e o método não seria declarável. As
colunas de decisão do revisor saem **vazias** — preenchê-las simularia a
validação humana que a amostra existe para obter (`AUD-43` bloqueia).

**Consequência para a tese.** Em base legada, a unidade de medida não é
formalidade de redação: é condição de validade do resultado. Um número sem
unidade declarada não é verificável, não é reproduzível e — quando alimenta
decisão com efeito jurídico — não é defensável.

## 21-D. Revisão humana da consolidação e protocolo de avaliação (2026-10-06)

O robô consolida primeiro na camada derivada: no recorte integral foram 17 fusões por CNPJ completo válido com nome compatível, e todas aparecem como não conferidas. Quatro revisores humanos com plenos poderes sobre essa camada (ADR-024) operam o resultado: confirmar, corrigir, separar, rejeitar, unir, excluir logicamente, restaurar, desfazer e refazer. Cada ato tem autoria, versão e histórico compensatório.

A metodologia distingue três níveis de evidência: (i) o funcionamento do algoritmo em fixtures e em ensaio SQL; (ii) a aplicação técnica ao recorte real; (iii) a qualidade validada por pessoas. Só o terceiro sustenta afirmações de precisão ou recall. As decisões operacionais tomadas na tela **não** são verdade de referência, porque a tela mostra a decisão do robô e ancora o julgamento. A avaliação usa rótulos cegos de dois anotadores independentes (servidores identificados aqui só pela função de revisor), adjudicação por um terceiro (o autor, que não anota) e concordância medida por kappa de Cohen por estrato. As unidades são o censo dos grupos fundidos e uma amostra estratificada com semente fixa, que inclui pares fora do blocking para estimar a fragmentação. Protocolo completo em `docs/continuidade/PROTOCOLO_ANOTACAO_TCC.md`. Até a coleta, todas as métricas de qualidade são reportadas como não avaliadas.

## 21-E. Emissão por CNPJ: segundo uso aplicado do saneamento (2026-10-07/08)

A emissão de certidão por CNPJ (ADR-025 e ADR-026) é o segundo uso aplicado da camada de saneamento. A busca ampliada por nome transforma cadastros parecidos em casos de saneamento; a decisão humana (vincular ou "não é a mesma pessoa jurídica") muda o desfecho da certidão. O desenho de avaliação separa três tipos de resultado, que não se misturam:

1. **Resultado técnico observado (simulação agregada).** O pipeline completo foi executado sem gravar nada sobre uma amostra reprodutível da base oficial da Receita (semente `SIM-EMISSAO-20261008-v1`; `TABLESAMPLE` com um estabelecimento por raiz; 1.000 CNPJs ativos do município de São Paulo, deliberadamente sobre-representado, e 1.000 dos demais; mais 500 não ativos em amostra separada). Unidade: pedido simulado (um CNPJ). Resultados: 88,4% elegível com conferência, 11,6% saneamento, 0,05% "consta processo"; candidatos por pedido com mediana 0, p95 2 e máximo 408; latência total p50 51 ms e p95 1,1 s. Os números descrevem o comportamento do sistema sobre empresas quaisquer, **não** a população de requerentes reais (que tende a ter mais relação com o Tribunal) e **não** a correção das decisões. As tabelas em LaTeX (só contagens) ficam fora do Git.
2. **Coleta em andamento (operação assistida).** Conferências, recusas por motivo, verificações do trecho descoberto com processo encontrado, casos de saneamento originados de certidão (abertos, decididos, desfeitos) e tempo do pedido até a minuta. São registrados pelo próprio sistema (painel de indicadores) a partir do primeiro uso real assistido. Até 08/10/2026 não houve pedido real: todas essas métricas estão **não observadas**.
3. **Qualidade da consolidação (rótulos cegos).** Precisão, recall e F1 continuam **não avaliados** até a anotação cega da seção 21-D. Decisões operacionais em casos originados de certidão não são rótulos.

Dois achados metodológicos desta etapa reforçam a seção 21-A: (i) a simulação revelou dois defeitos que os testes com dublês não alcançavam (consulta à base oficial que falhava com dois parâmetros e outra que varria 73 milhões de linhas por conversão implícita de tipo); (ii) o ensaio SQL real revelou colunas curtas demais para os estados novos. Em ambos, o resultado anterior "funciona nos testes" não implicava "funciona no banco real".

A defasagem da fonte também é medida, não suposta: o diagnóstico somente leitura mostrou que a cópia do eTCM foi criada em 24/06/2026 a partir de uma carga pontual, com zero registros novos a partir de julho. Toda conclusão negativa depende, portanto, de uma verificação humana registrada do período posterior; o sistema a exige como formulário estruturado.

## 22. Trabalhos futuros

Integração Texto no Arquivo/Visões; fuzzy matching homologado; extensão a CPF; correção física na fonte via governança (dono do dado); métricas longitudinais de operação assistida; generalização para outros tribunais de contas.
