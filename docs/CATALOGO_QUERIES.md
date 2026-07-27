# CATÁLOGO DE QUERIES — MVP Certidões eTCM/TCM-SP

Versão 1.0 · Última revisão: 2026-07-15 · Mantenedor: agente de engenharia (Fable/Sol)

> Regra: NENHUMA query importante existe só no código. Toda alteração relevante
> de query deve atualizar este catálogo. SQL executável no SSMS (com DECLAREs e
> comentários por query): `docs/entregas/2026-07-14_dba_e_negocio/queries_dba_comentadas.sql`.
> Fonte no código: `src/server/domain/repositories/cnpjRepository.ts` (produção),
> `src/server/domain/saneamento/*.ts` e `scripts/saneamento/*.sql` (exploração).

## Convenções de todas as queries de produção

- **Parametrização total**: entrada de usuário nunca é concatenada (`@cnpj`, `@nomeLike`, `@cp0..@cpN`); termos de dicionário passam por whitelist `^[A-Z0-9 /]+$` antes de virar LIKE.
- **TOP (N+1) como detector de truncamento**: se voltar N+1 linhas, a cobertura é incompleta ⇒ a prévia automática é BLOQUEADA (limites: cadastros=200, vínculos=500, julgamentos=500).
- **`COLLATE Latin1_General_CI_AI`** nas comparações de nome (ignora caixa/acento). Custo: LIKE `%...%` não usa índice ⇒ scan (pergunta Q4 ao DBA: coluna computada normalizada/FTS na réplica).
- **Duas fases**: a varredura por CNPJ/nome roda UMA vez (Q-01) e devolve `cod_pessoa`; as demais queries recebem a lista via `VALUES (@cp0),(@cp1)...` (CTE repetido estourava o timeout de 30s).
- Somente leitura (`executeReadOnlyQuery` rejeita DML/DDL); nenhum CNPJ completo/CPF em log.

---

## Q-01 — Busca de cadastros por CNPJ e/ou nome (`getCnpjCadastro`)

| Campo | Conteúdo |
|---|---|
| Objetivo de negócio | Localizar TODOS os cadastros (`cod_pessoa`) que podem pertencer à requerente, mesmo com CNPJ não preenchido ou grafia divergente |
| Pergunta que responde | "Quais registros de pessoa na base podem ser esta empresa?" |
| SQL | `cnpjRepository.ts` (~linha 327) · dossiê A1 |
| Tabelas | `comum.pessoa pe` LEFT JOIN `comum.pessoa_juridica pj ON pj.cod_pessoa = pe.cod`; NOT EXISTS em `comum.pessoa_fisica pf` |
| Por que cada JOIN | LEFT JOIN em `pessoa_juridica` porque PJs legadas existem em `pessoa` SEM linha correspondente com CNPJ (86% sem CNPJ); INNER perderia esses cadastros ⇒ **falso negativo**. NOT EXISTS descarta homônimo pessoa física apenas quando `pf.cpf IS NOT NULL` (PJs migradas como PF têm cpf NULO — CONFIRMADO na base) |
| Filtros | Match CNPJ: normalização por REPLACEs sobre `pj.cnpj` (dado sujo com pontuação/espaço) = `@cnpj`; Match nome: LIKE CI_AI em `pe.nome` e `pj.razao_social` com `ESCAPE '\'`; variantes de abreviação (`@nvlN`, dicionário "PARA"↔"P/") e termos E/OU/Exceto (`@termoN`/`@excetoN`) replicando a busca do sistema legado |
| Parâmetros | `@cnpj` (14 dígitos ou ''), `@nomeLike`, `@nvl*`, `@termo*`, `@exceto*` |
| Saída | `codPessoa, cnpj, nome` + flags de origem do match (matchPorCnpj/Nome/NomeExato/NomeVariante/TermosE/TermosOu) — base da explicabilidade |
| Falso positivo | Homônimos e LIKE amplo por termos ⇒ mitigado: match por nome/abreviação NUNCA decide sozinho (revisão manual) |
| Falso negativo | Grafia fora do dicionário de abreviações; fuzzy não implementado (decisão: só com homologação) |
| Qualidade de dados envolvida | CNPJ ausente (22.039), sujo (pontuação), PJ-como-PF (cpf nulo), grafias múltiplas |
| Performance | Scan em `pessoa`/`pessoa_juridica` por LIKE; segundos hoje; índice/coluna computada = conversa com DBA (Q4) |
| Relação com o TCC | Materializa a resposta ao problema de fragmentação cadastral: cobertura 6→37 processos no caso real (evidência central) |

**Camada 1 (iniciante):** procura a empresa na base de três jeitos ao mesmo tempo — pelo número do CNPJ limpo de pontuação, pelo nome parecido (ignorando acento/maiúscula) e por variações conhecidas de escrita — e devolve todos os cadastros que baterem, dizendo POR QUAL critério cada um bateu.

**Camada 2 (analista):** `comum.pessoa` é a tabela-mãe de qualquer pessoa; `comum.pessoa_juridica` é a extensão 1:1 opcional com CNPJ/razão social. Como o legado migrou PJs sem a extensão (e até como "pessoa física" com CPF nulo), a raiz da busca precisa ser `pessoa` com LEFT JOIN — nunca a extensão.

**Camada 3 (DBA):** predicados OR entre 2–4 famílias de match; cardinalidade esperada baixa (poucas linhas por empresa), mas o custo é dominado pelo scan do LIKE não-sargable com COLLATE explícito; TOP 201 limita o pior caso; DISTINCT elimina duplicação entre famílias de match; sem hint — plano fica a cargo do otimizador. Mitigação futura: coluna computada persistida `nome_normalizado` + índice, ou Full-Text.

**Camada 4 (TCC):** é o instrumento de medição da dimensão "completude de cobertura da busca": permite comparar busca simples × ampliada por camadas e quantificar o ganho (36→37 no caso Dorina; 6→37 vs. pesquisa institucional de 14).

---

## Q-02 — Expansão via consolidação de pessoas (`pessoaConsolidationRepository`)

- **Objetivo**: dado o conjunto de `cod_pessoa` da Q-01, trazer os grupos da rotina "Consolidação de Registros de Pessoas" do eTCM (principal + substituídos) para não perder processos ligados a cadastros substituídos.
- **Descoberta por metadados** (Q-02a): `INFORMATION_SCHEMA.COLUMNS WHERE LOWER(TABLE_NAME) LIKE '%consolida%'`, com whitelist `^[A-Za-z0-9_]+$` sobre cada identificador antes de compor o SQL (anti-injeção estrutural). Resolve hoje para `comum.tConsolidacaoPessoa`, `comum.tConsolidacaoPessoaItem`, `comum.tStatusConsolidacaoPessoa` (CONFIRMADO na réplica; oficialidade = pergunta Q7 ao DBA).
- **Expansão** (Q-02b): CTE `pessoa` por VALUES → grupos onde o cod_pessoa é principal OU substituído → itens do grupo. TOP 501.
- **Risco**: réplica desatualizada (grupo da Dorina criado na produção não existia na réplica — CONFIRMADO) ⇒ consolidação pode voltar vazia; aviso registrado na resposta.
- **TCC**: evidência da dimensão "unicidade/fragmentação" e da dependência de SLA de réplica.

## Q-03 — Cadastros por lista de `cod_pessoa` (`getCadastroByCodPessoas`)

Carrega nome/CNPJ dos códigos vindos da consolidação, marcados `viaConsolidacao` para a trilha de explicabilidade. `VALUES` parametrizado; TOP 201; LEFT JOIN pela mesma razão da Q-01.

## Q-04 — Vínculos processuais (`getCnpjProcessLinks`)

- `pessoa (VALUES)` → INNER `etce.interessado_processo ip ON ip.cod_pessoa` → INNER `etce.processo p ON p.cod = ip.cod_processo` → LEFT `etce.tipo_processo`, LEFT `comum.tipo_classificacao` (2×: tipo interessado e qualificação).
- INNERs porque sem vínculo não há linha a retornar (é a própria pergunta da modalidade 1); LEFTs nos domínios porque descrição ausente não pode suprimir o vínculo (viraria falso negativo).
- Responde: "em quais processos a empresa consta como interessada, e em que papel?". Base da certidão "não há processo autuado" e universo da modalidade 2.
- Limitação: cobre SÓ `interessado_processo` — outras formas de vínculo (responsável em relatório de fiscalização, p.ex.) exigem "Texto no Arquivo"/Visões, não integrados (pendência 8).

## Q-05 — Julgamentos e trânsito em julgado (`getCnpjJudgments`)

- Trilha: `processo.cod_protocolo` → `etce.Resultado_Sessao_Item rsi (cod_protocolo)` → `etce.Resultado_Sessao_Item_Julgamento rsij (cod_sessao_item = rsi.cod)` → `comum.tipo_classificacao tc (cod = rsij.cod_julgamento)`.
- Devolve `julgamentoDescricao`, `data_decisao`, `data_inicio/fim_transito_julgado` (ISO 126). **`data_fim_transito_julgado` é O campo decisivo da modalidade 2** (CONFIRMADO pelo expediente 006520/2026: a Coordenadoria classificou cada TC por essa data).
- O critério temporal NÃO é aplicado no SQL de propósito: a classificação temporal acontece na aplicação para manter julgamentos fora do período RASTREÁVEIS (fora ≠ inexistente) e auditáveis pela `regraTemporal` gravada em cada resposta.
- Falso negativo possível: decisões fora dessa trilha (monocráticas? embargos?) — pergunta Q6 ao DBA (pendência 5).

**Camada 1:** para cada processo da empresa, busca o resultado do julgamento e a data em que a decisão se tornou definitiva.
**Camada 2:** o elo processo→julgamento é o `cod_protocolo` (não o número do processo); um processo pode ter vários itens de sessão e vários julgamentos.
**Camada 3:** cadeia de LEFT JOINs com filtro `rsij.cod IS NOT NULL OR tc.cod IS NOT NULL` para descartar linhas totalmente vazias sem perder julgamento sem classificação (que DEVE aparecer — vira ambíguo/revisão); cardinalidade 1:N:N; TOP 501; DISTINCT por segurança contra fan-out.
**Camada 4:** produz a variável dependente da triagem (situação temporal-decisória de cada processo) e o insumo das métricas de cobertura de julgamento (processos sem julgamento localizável).

## Q-06 — Fatos agregados de decisão (`getCnpjDecisionFacts`)

Um único round-trip com CTEs (`pessoa`→`links`→`julgamentos`→`julgamento_por_processo`) computa: totais de pessoas/processos/julgamentos; alertas com/sem trânsito (dicionário `alerta_forte` = `%IRREGULAR%`,`%MULTA%`); ambíguos (`%SEM CLASSIFICACAO%`,`%OUTROS%`,`%DETERMINACAO%`,`%PRESCRICAO%`,`%RECURSO NEGADO%`); favoráveis (`%APROVAD%`,`%ACOLHID%`,`%IMPROCEDENTE%`,`%/IMPROC%`,`%PREJUDICADA%`); processos sem julgamento; flags de perfil (contratado/responsável/unidade/órgão externo/indefinido/previdenciário). Uma única "foto" evita números inconsistentes entre subconsultas. Termos = PROXY textual PENDENTE de homologação jurídica (dicionário versionado `2026.07.02-dic-1`; termo desconhecido ⇒ ambíguo ⇒ revisão, conservador).

## Q-07 — Evidências críticas para o revisor (`getCnpjCriticalEvidence`)

Mesmas CTEs da Q-06 + três blocos UNION ALL (alertas TOP 100, ambíguos TOP 50, perfis TOP 10) com severidade/motivo/ação e nº do processo/protocolo. É o que o validador humano vê. Não decide nada — apenas explica.

## Q-08 — Métricas de profiling (`saneamentoRepository.profileMetrics`)

Volumetria em COUNT_BIG: pessoas, PJs, PFs, `pf.cpf IS NULL`, PJs com CNPJ ausente, processos, vínculos, julgamentos, julgamentos com trânsito, alertas na janela temporal. Parâmetros: `@corte = inicioJanelaMovel(agora)` — SEM piso no corte de migração (decisão 2026-07-15: evidência dentro da janela conta mesmo anterior ao corte); `@agora` descarta trânsitos futuros. Alimenta `docs/DATA_PROFILING.md`.

## Q-09 — Descobertas por metadados (INFORMATION_SCHEMA)

Três usos: consolidação (Q-02a), fontes financeiras (`%divida%`,`%certidao%`,`%multa%` → SELECT TOP 50 montado só com colunas confirmadas) e inventário de colunas com CNPJ. Padrão de segurança: identificador descoberto → whitelist → só então entra no SQL.

## Scripts exploratórios (`scripts/saneamento/*.sql`) — rodar sob demanda, saída agregada/mascarada

| # | Script | Pergunta que responde |
|---|---|---|
| 01 | perfil_cadastro_pj | Volumetria e perfil do cadastro PJ |
| 02 | qualidade_cnpj | Quantos CNPJs válidos/inválidos/ausentes? |
| 03 | duplicidade_cnpj_cod_pessoa | Quais CNPJs têm múltiplos cadastros? |
| 04 | cadastros_sem_cnpj_por_nome | Agrupáveis por nome sem CNPJ? |
| 05 | possiveis_pj_como_pf_cpf_nulo | Quantas PJs viraram "PF" na migração? |
| 06 | vinculo_pj_processo | Volumetria de vínculos por empresa |
| 07 | perfil_tipo_interessado_qualificacao | Domínios reais de papel do interessado |
| 08 | perfil_tipo_processo_situacao | Domínios de tipo/situação de processo |
| 09 | julgamentos_transito | Cobertura de julgamento e trânsito |
| 10 | irregularidade_transito_8_anos | Alertas dentro/fora do período temporal |
| 11 | fontes_financeiras_sis_etce | Que tabelas financeiras existem? |
| 12 | matriz_certidao_pj | Matriz executiva por CNPJ (PESADA — janela com DBA) |
| 13 | casos_revisao_manual | Fila de casos que exigem humano |
| 14 | amostra_validacao_sem_dados_sensiveis | Amostras mascaradas p/ validação |
| 15 | resumo_executivo_saneamento | Painel executivo em uma saída |
| 16 | descoberta_consolidacao_pessoas | Metadados das tabelas de consolidação |

## Q-10 — Censos de reconciliação do inventário (2026-07-26)

`src/server/domain/saneamento/inventory/censo/censoRepository.ts` — somente
agregados, nenhuma linha identificável.

| consulta | o que mede | por que existe |
|---|---|---|
| `medirCensoProcessual` | `COUNT_BIG` de vínculos, processos distintos, documentos com processo e faixa de anos, sobre o universo de cadastros com documento preenchido | Referência EXTERNA ao pipeline. Sem ela, a validação compara agregado contra detalhe — ambos do mesmo código |
| `medirCensoElegivel` | mesmas medidas restritas aos `cod_pessoa` com CNPJ válido | O outro lado da equação `bruto = excluídas + elegíveis` |
| `medirCensoJulgamentos` | `COUNT_BIG` de julgamentos, registros e itens distintos pelo caminho do protocolo | Idem, para o bloco de julgamentos |
| `inventariarJoinProtocolo` | protocolo nulo, protocolos compartilhados, itens em mais de um processo, processos com múltiplos itens, itens sem processo, julgamentos sem item, itens sem julgamento | Quantifica o risco de um join que **não é FK**, a cada execução |
| `lerTiposSqlDosIdentificadores` | `DATA_TYPE`/`CHARACTER_MAXIMUM_LENGTH` das colunas de identificador | `PROC-15`: se `cod_processo` deixar de ser textual, todo o desenho perde o fundamento |

**Deliberadamente sem validação de dígito verificador** no universo: o exportador
agrega só por CNPJ válido, e a diferença entre os dois é exatamente o que precisa
ser explicado. Medir só o que sobra esconderia a diferença.

### Consultas do auditor independente

`scripts/auditoria/auditar-inventario-v4.ts` reescreve os mesmos censos **do
zero**, sem importar nada do exportador. A duplicação é intencional: reaproveitar
a consulta destruiria a independência.

## Q-11 — Consolidação de pessoas e candidatos (2026-07-26)

`src/server/domain/saneamento/inventory/consolidacao/consolidacaoRepository.ts`

| consulta | o que faz | cuidado embutido |
|---|---|---|
| `buscarVinculosConsolidacao` | arestas **declaradas** do grupo (principal ↔ substituída), em lote de `cod_pessoa` | `UNION ALL` das duas direções; **um salto**, sem fecho transitivo |
| `buscarProcessosCandidatos` | processos dos cadastros relacionados | **sem `DISTINCT`** de propósito: a deduplicação acontece no agregador, no grão declarado, para que as 49 colisões sejam contadas |
| `medirCensoConsolidacao` | censo estrutural (grupos, itens, anomalias, cadastros ausentes) | mede `substituidasSemCadastro` porque **não há FK** para `comum.pessoa` |
| `distribuicaoDeGrupos` | grupos por status e por tipo | é o que revela que todos os grupos são `Rascunho` / `Unidade Gestora` |
| `contarProcessosInexistentes` | processos candidatos ausentes de `etce.processo` | `CONS-09`; passa pela abstração da fonte para ser testável |
| `listarGrupos` | um registro por grupo, com principal, status, tipo e contagem de itens | `LEFT JOIN` nos itens **de propósito**: o grupo sem item precisa aparecer, senão some do diagnóstico exatamente o caso que mais interessa |
| `medirReconciliacaoCandidatos` | censo bruto, exclusões e duplicidades no grão dos candidatos | fecha a **igualdade** `6.030 = 0 + 0 + 49 + 5.981`; desigualdade não denunciaria perda por defeito (`CONS-15`) |

A CTE `arestas` é o coração: a fonte modela uma **estrela**, e as duas direções
(principal vê substituída; substituída vê principal) são materializadas
explicitamente. Duas substituídas do mesmo grupo **não** têm aresta — e a consulta
não inventa uma.

### Módulos de diagnóstico (V6) — sem SQL próprio

`src/server/domain/saneamento/inventory/diagnostico/` (grupos, evidências,
fontes/pendências, homologação, amostra, gráficos, orquestrador) é **puro**: não
abre conexão nem escreve consulta. Recebe o que os repositórios já mediram e
deriva. Isso mantém o inventário com um único conjunto de caminhos de acesso ao
`etcm` e torna cada módulo testável sem banco.

Consequência para `Fontes_Por_CNPJ`: `registros_localizados` vazio significa
**fonte não consultada**; zero significa **consultada e sem resultado**. A
distinção existe porque célula vazia não separa "não perguntei" de "perguntei e
não achou", e essa diferença muda a ação do analista.

### Auditor independente

`scripts/auditoria/auditar-inventario-v6.ts` (AUD-01…AUD-45) reescreve **do
zero** os censos que confere, incluindo a CTE de arestas. A duplicação é
intencional: reaproveitar a consulta destruiria a independência que o script
existe para garantir. O script é proibido de importar qualquer módulo do
exportador.

Duas armadilhas que o próprio auditor já pisou e hoje tem trava:

- **`cod_julgamento` não é identificador** — é código de domínio (224 valores em
  327.095 linhas, 5.202 nulos). O auditor caiu nisso na V4 e produziu um falso
  positivo de "grão repetido". O identificador é `rsij.cod`.
- **Serial de data do Excel parece CPF** — lendo o XLSX com `styles: "ignore"`, a
  data volta como `45484.65763059028`, e a parte fracionária forma 11 dígitos
  seguidos. Isso disparou 2.038 falsos positivos de LGPD na V6. A isenção passou
  a ser **por tipo** (`ehSerialDeData`: um CPF nunca é fracionário), não por
  lista de nomes de coluna — a lista resolveria o caso, o tipo resolve a classe.

## Como explicar este conjunto ao DBA (roteiro)

1. A aplicação resolve a empresa 1x (Q-01) e depois trabalha por `cod_pessoa` — nada de repetir varredura.
2. Tudo parametrizado, somente leitura, timeout 30s, TOP N+1 como cinto de segurança.
3. As 3 perguntas que mais preciso dele: trilha oficial de julgamento (Q-05), evidência da data de migração e SLA/atualização da réplica (Q-02), e viabilidade de coluna computada normalizada para a busca por nome (Q-01).
