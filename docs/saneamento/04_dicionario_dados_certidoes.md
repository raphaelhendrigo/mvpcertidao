# 04 — Dicionario de dados da camada saneada (SQLite local)

Todas as tabelas ficam em `data/app.sqlite` (migrations em `src/server/db/migrations.ts`). NUNCA armazenam CNPJ completo, CPF ou razao social completa.

## saneamento_runs — execucoes do pipeline

| Campo | Tipo | Descricao |
|---|---|---|
| id | TEXT PK | uuid do run (`run_id`) |
| started_at / finished_at | TEXT ISO | inicio/fim |
| status | TEXT | `executando` / `concluido` / `erro` / `cancelado` |
| mode | TEXT | `mock` / `dry_run` / `real` |
| source_database | TEXT | `mock` ou nome do database de origem (ex.: `etcm`) |
| rule_version | TEXT | versao de `saneamentoRules` usada |
| total_records | INTEGER | entidades processadas |
| total_errors | INTEGER | erros de processamento |
| notes | TEXT | observacoes livres (sem dado sensivel) |

## saneamento_metrics — metricas agregadas por run

| Campo | Tipo | Descricao |
|---|---|---|
| id | INTEGER PK | |
| run_id | TEXT FK | run |
| metric_key | TEXT | ex.: `cnpj_valido_unico`, `possivel_pj_como_pf` |
| metric_value | REAL | valor |
| metric_group | TEXT | `qualidade_cnpj` / `vinculos` / `julgamentos` / `certidao` / `execucao` |
| description | TEXT | legenda humana |

## saneamento_pj_canonica — 1 linha por entidade consolidada

| Campo | Tipo | Descricao |
|---|---|---|
| id | INTEGER PK | |
| run_id | TEXT FK | run que gerou |
| cnpj_hash | TEXT | SHA-256(salt:cnpj14); para entidades sem CNPJ = hash do nome canonico prefixado `nome:` |
| cnpj_masked | TEXT | `NN.***.***/****-NN` ou `SEM-CNPJ` |
| cnpj_raiz_hash | TEXT | hash dos 8 primeiros digitos (matriz/filial); NULL sem CNPJ |
| cnpj_valido | INTEGER 0/1 | DV valido |
| total_cod_pessoa | INTEGER | aliases consolidados |
| total_processos | INTEGER | processos distintos |
| total_julgamentos | INTEGER | julgamentos localizados |
| total_irregular_8_anos | INTEGER | processos irregulares transitados na janela |
| classe_qualidade | TEXT | classe de qualidade cadastral (doc 03) |
| classe_certidao_1 | TEXT | `CANDIDATO_AUTOMACAO_CERTIDAO_1` / `CONSTA_PROCESSO` / `REVISAO_MANUAL_OBRIGATORIA` |
| classe_certidao_2 | TEXT | `CANDIDATO_AUTOMACAO_CERTIDAO_2` / `IRREGULAR_TRANSITO_8_ANOS` / `REVISAO_MANUAL_OBRIGATORIA` |
| requer_revisao_manual | INTEGER 0/1 | |
| motivos_json | TEXT JSON | array de `MotivoRevisaoManual`/classes acumuladas |
| created_at | TEXT ISO | |

## saneamento_pj_alias — 1 linha por cod_pessoa consolidado

| Campo | Tipo | Descricao |
|---|---|---|
| id | INTEGER PK | |
| run_id | TEXT FK | |
| cnpj_hash | TEXT | hash da canonica dona |
| cod_pessoa | INTEGER | codigo tecnico (nao e dado pessoal) |
| nome_hash | TEXT | SHA-256(salt:nome normalizado) |
| nome_preview | TEXT | ate 20 chars + `...` (minimo para conferencia humana) |
| origem_match | TEXT | `cnpj` / `nome` / `cnpj+nome` / `mock` |
| tem_cnpj | INTEGER 0/1 | alias tem CNPJ proprio |
| possivel_pf_migrada | INTEGER 0/1 | pessoa tipo Fisica com cpf nulo |
| qualidade | TEXT | `alta` / `media` / `baixa` |

## saneamento_evidencias — achados rastreaveis

| Campo | Tipo | Descricao |
|---|---|---|
| id | INTEGER PK | |
| run_id | TEXT FK | |
| cnpj_hash | TEXT | entidade |
| tipo | TEXT | codigo de classe/achado (ex.: `JULGAMENTO_ALERTA_FORTE_COM_TRANSITO`) |
| severidade | TEXT | `bloqueante` / `revisao` / `informativa` |
| origem_schema / origem_tabela / origem_campo | TEXT | linhagem do achado |
| processo_masked | TEXT | `TC/****23/2018` (numero parcialmente mascarado) |
| descricao | TEXT | texto sem dado sensivel |
| recomendacao | TEXT | acao sugerida |
| payload_json | TEXT JSON | detalhes agregados (contagens, datas), sem identificadores em claro |

## saneamento_revisao_manual — fila de validacao humana

| Campo | Tipo | Descricao |
|---|---|---|
| id | INTEGER PK | |
| run_id | TEXT FK | |
| cnpj_hash / cnpj_masked | TEXT | entidade |
| motivo | TEXT | codigo `MotivoRevisaoManual` |
| prioridade | TEXT | `maxima` / `alta` / `media` / `baixa` |
| status | TEXT | `pendente` / `em_analise` / `validado` / `rejeitado` |
| observacao | TEXT | livre, sem dado sensivel |
| created_at | TEXT ISO | |

## saneamento_feedback_validacao — aprendizado local

| Campo | Tipo | Descricao |
|---|---|---|
| id | INTEGER PK | |
| run_id | TEXT FK | |
| cnpj_hash | TEXT | entidade avaliada |
| classe_sistema | TEXT | o que o saneamento decidiu |
| classe_validada | TEXT | o que o humano concluiu |
| falso_positivo / falso_negativo | INTEGER 0/1 | marcacao |
| observacao | TEXT | justificativa |
| usuario | TEXT | quem validou (username interno) |
| created_at | TEXT ISO | |

## Convencoes

- Datas sempre ISO-8601 UTC.
- `cnpj_hash` usa o MESMO salt (`AUDIT_HASH_SALT`) da auditoria, permitindo cruzar com `query_history` sem expor CNPJ.
- Exclusao de um run (rollback logico): `DELETE` em cascata pelas tabelas filhas via `run_id` — reversibilidade garantida.

## Dicionarios versionados em codigo (nao residem no SQLite)

| Dicionario | Arquivo | Versao | Conteudo |
|---|---|---|---|
| Julgamentos | `src/server/domain/rules/julgamentoDicionario.ts` | `2026.07.02-dic-1` | termos alerta_forte/ambiguo/favoravel/previdenciario |
| Abreviacoes de nome PJ | `src/server/domain/saneamento/nameAbbreviationDictionary.ts` | `2026.07.10-abrev-1` | pares extenso <-> abreviacao com direcao explicita (para/p/, ltda/limitada, cia/companhia, fund/fundacao, ...); todo match por abreviacao gera evidencia `ABREVIACAO` e exige revisao manual |

Estrutura de consolidacao de pessoas na replica (somente leitura; oficialidade pendente — checklist DBA itens 21-34): `comum.tConsolidacaoPessoa` (cod, cod_pessoa_principal, cod_status, UsuarioSolicitante, DataHora*), `comum.tConsolidacaoPessoaItem` (cod_ConsolidacaoPessoa, cod_pessoa_substituido), `comum.tStatusConsolidacaoPessoa` (cod, Descricao).
