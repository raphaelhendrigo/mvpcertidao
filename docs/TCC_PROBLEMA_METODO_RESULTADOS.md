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
`Number("TC/010885/2017")` devolve `NaN`, e `Set` trata `NaN` como igual a si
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

## 22. Trabalhos futuros

Integração Texto no Arquivo/Visões; fuzzy matching homologado; extensão a CPF; correção física na fonte via governança (dono do dado); métricas longitudinais de operação assistida; generalização para outros tribunais de contas.
