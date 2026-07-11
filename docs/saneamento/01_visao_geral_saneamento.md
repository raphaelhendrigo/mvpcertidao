# 01 — Visao geral do saneamento

## Objetivo

Criar uma frente de saneamento automatico da base historica do eTCM que rode em paralelo a base clonada (`etcm`, somente leitura), produzindo uma camada saneada local, auditavel e versionada, validada por humanos ANTES de qualquer uso em producao.

## Fluxo alvo

```
base clonada (etcm, read-only)
        |
        v
   profiling (SQLs 01-15 + saneamento:profile)   -> data/saneamento/reports
        |
        v
   saneamento automatico (saneamento:run)        -> SQLite local (saneamento_*)
        |
        v
   camada saneada paralela (SQLite hoje; schema certidoes_saneamento futuro)
        |
        v
   validacao humana (doc 07 + saneamento_feedback_validacao)
        |
        v
   MVP consultando camada saneada (ENABLE_SANEAMENTO_LAYER=true, com fallback)
        |
        v
   implantacao futura controlada (doc 08)
```

## Regra absoluta de seguranca

A base `etcm` e SOMENTE LEITURA. Sao proibidos contra ela: INSERT, UPDATE, DELETE, MERGE, DROP, ALTER, TRUNCATE, CREATE, EXEC, EXECUTE. A guarda `assertReadOnly` de `src/server/db/sqlServer.ts` bloqueia esses verbos em toda query. Escrita permitida apenas em:

1. SQLite local (`data/app.sqlite`);
2. arquivos locais em `data/saneamento/`;
3. banco/schema paralelo de saneamento — SOMENTE com `SANEAMENTO_SQLSERVER_DATABASE` configurado e autorizacao formal do DBA/NTI (fase futura; nenhum codigo desta entrega escreve la).

Por padrao tudo roda em MOCK ou DRY-RUN. Execucao real (leitura em volume da base clonada) exige `SANEAMENTO_ALLOW_REAL_RUN=true`. Mesmo com a flag, NUNCA ha escrita em `etcm`.

## Modos de execucao

| Modo | Fonte de dados | Escrita | Quando ocorre |
|---|---|---|---|
| `mock` | dados sinteticos deterministicos | SQLite local | demo mode ativo ou `SANEAMENTO_SOURCE=mock` |
| `dry_run` | base clonada, leitura CAPADA (min(SANEAMENTO_MAX_ROWS, 200) PJs) | SQLite local (marcado dry_run) | default com banco real e `SANEAMENTO_ALLOW_REAL_RUN` ausente/false |
| `real` | base clonada, leitura ate `SANEAMENTO_MAX_ROWS` em batches de `SANEAMENTO_BATCH_SIZE` | SQLite local | somente `SANEAMENTO_ALLOW_REAL_RUN=true` |

Em TODOS os modos a base `etcm` recebe apenas SELECTs parametrizados com TOP/paginacao.

## Componentes entregues

| Componente | Caminho |
|---|---|
| Documentacao | `docs/saneamento/00..11` |
| SQLs de profiling (somente leitura) | `scripts/saneamento/01..15_*.sql` |
| Dominio TypeScript | `src/server/domain/saneamento/*` |
| Tabelas locais | `saneamento_*` no SQLite (migrations) |
| Pipeline npm | `saneamento:profile`, `saneamento:run`, `saneamento:export`, `saneamento:report`, `saneamento:all` |
| Rotas admin | `GET/POST /api/admin/saneamento/*` (RBAC admin) |
| UI admin | pagina interna "Saneamento" |
| Aprendizado local | `saneamentoLearningService.ts` (feedback, FP/FN, sugestoes) |

## Principios

1. Ambiguidade gera REVISAO MANUAL, nunca decisao automatica.
2. Toda saida carrega `run_id`, versao de regra e origem (mock/dry_run/real) — auditavel, rastreavel e reversivel (basta descartar o run).
3. Nenhum dado sensivel em claro: CNPJ so hash+mascara; CPF nunca lido em conteudo; nome so hash+preview truncado.
4. Nada de SQL livre, `SELECT *`, API externa ou IA externa.
5. O cadastro oficial nao e alterado: correcoes viram plano documentado para o NTI (doc 05/06).
