# Diagnostico do repositorio

Data: 2026-07-02. Escopo: `C:\Users\20386\certidao\mvp-certidoes-etcm`.

## Stack detectada (fato observado no codigo)

| Camada | Tecnologia |
|---|---|
| Backend | Node.js >= 24, TypeScript 5.9, Fastify 5 (helmet, cors, rate-limit, cookie, static) |
| Acesso SQL Server | `mssql` (tedious) para SQL Auth; `msnodesqlv8` opcional para Windows Auth |
| Storage local | SQLite via `sql.js` (sem binario nativo), persistido em `data/app.sqlite` |
| Frontend | React 19 + Vite 7 + TypeScript, paginas em `src/client/src/pages` |
| Validacao | Zod 4 |
| Testes | Vitest 4 (`npm run test`), typecheck duplo (`npm run check`) |
| Autenticacao | Cookie HTTP-only, bcryptjs, RBAC (`src/server/auth`) |
| Observacao | Nao e repositorio git (sem `.git`); considerar `git init` para rastreabilidade |

## Principais arquivos

- `src/server/index.ts` / `app.ts`: bootstrap Fastify, middlewares, rotas.
- `src/server/config/env.ts`: configuracao via `.env` (sem segredo hardcoded).
- `src/server/db/sqlServer.ts`: pool somente leitura, queries parametrizadas, timeout, circuit breaker (3 falhas/60s), bloqueio regex de `INSERT|UPDATE|DELETE|MERGE|TRUNCATE|DROP|ALTER|CREATE|EXEC`.
- `src/server/db/sqlite.ts` + `migrations.ts`: storage local (usuarios, auditoria, feedback, `rule_versions`, `query_history`).
- `src/server/domain/cnpj.ts`: normalizacao, validacao de digitos, mascara e hash SHA-256 com salt.
- `src/server/domain/repositories/cnpjRepository.ts`: trilha CNPJ -> `cod_pessoa` -> `interessado_processo` -> `processo` -> (join por `cod_protocolo`) -> `Resultado_Sessao_Item` -> `Resultado_Sessao_Item_Julgamento`; agregacoes `decisionFacts`; evidencias criticas; modo demo deterministico.
- `src/server/domain/rules/riskRules.ts`: motor de regras versionado (`RULE_VERSION = 2026.06.30-mvp-1`).
- `src/server/domain/rules/julgamentoDicionario.ts`: dicionario versionado de termos de julgamento (`2026.07.02-dic-1`) — fonte unica para regras, SQL e demo.
- `src/server/domain/services/`: classificacao, data quality (`2026.07.02-dq-1`), relatorio interno Markdown, dashboard, feedback.
- `src/server/routes/`: `health`, `auth`, `cnpj`, `dashboard`, `feedback`, `audit`, `admin` (rules + data-quality summary).
- `src/client/src/pages/`: Login, Dashboard, ConsultaCnpj, DetalhesCnpj, ProcessamentoLote, NadaConsta, Auditoria, Feedback, Sobre.
- `scripts/`: `db-setup.ts`, `preflight-sql.ts` (diagnostico critico de driver/rede/permissao), `diagnostics.ts`.

## O que ja existia antes desta rodada

- Camada de conexao SQL Server somente leitura, parametrizada, com circuit breaker.
- Tela e endpoints de consulta por CNPJ (`GET /api/certidoes/consulta-cnpj/:cnpj`, alias legado `GET /api/cnpj/:cnpj`, `/details`), lote e Nada Consta (previa nao oficial).
- Regras de classificacao versionadas com filas executivas e fluxo automatico com evidencias.
- Auditoria local sem CNPJ em claro (hash + mascara), RBAC, rate limit.
- Data quality versionado e endpoints admin de transparencia.
- Testes de CNPJ, regras, classificacao e data quality.

## Lacunas encontradas nesta rodada (2026-07-02)

1. **Termos de julgamento duplicados em 3 lugares** (riskRules, SQL do repositorio, modo demo) — risco de deriva semantica apontado pela rec. 4 do relatorio. RESOLVIDO: dicionario unico versionado.
2. **Sem conjunto curado de casos de prova** (rec. 11). RESOLVIDO: `casosProva.test.ts` com os 8 cenarios do relatorio como baseline de regressao.
3. **Pasta `docs/` inexistente** — sem diagnostico, backlog, arquitetura, LGPD, guia de validacao e handoff. RESOLVIDO nesta rodada.
4. Nao e repositorio git — PENDENTE (decisao do autor).
5. Metricas de falso positivo/negativo com amostra validada — PENDENTE (depende de Ramon/CP).

## Riscos remanescentes

- **Hipotese tecnica nao homologada**: nomes de tabelas/colunas da trilha (`comum.pessoa_juridica`, `etce.interessado_processo`, `etce.Resultado_Sessao_Item[_Julgamento]`, `comum.tipo_classificacao`, `etce.tipo_processo`) foram observados na base replicada mas nao conferidos formalmente com NTI; conferir com `VIEW DEFINITION` antes de uso institucional.
- **Dicionario de julgamento e hipotese inicial**: termos IRREGULAR/MULTA/ambiguos/favoraveis nao foram homologados pela CP.
- **Tabelas SIS.* e etce.multa(s) integradas como camada ADAPTAVEL** (financeiroRepository.ts, versao 2026.07.02-fin-1): descoberta de esquema em runtime via INFORMATION_SCHEMA, degradacao graciosa e evidencia de revisao POSSIVEL_PENDENCIA_FINANCEIRA. Esquema real e semantica de situacao/valor PENDENTES de homologacao com NTI; SIS.Receita ficou fora por nao ser fonte de pendencia.
- Segredos padrao do `.env.example` (`trocar-este-valor`) precisam ser trocados antes de qualquer uso real.
- `.env` real existe no diretorio; conferir que esta no `.gitignore` antes de eventual `git init`.

## Oportunidades vindas do deep-research-report.md

Ver rastreabilidade completa em `docs/backlog-pesquisa-para-mvp.md`. Resumo: das 12 recomendacoes praticas do relatorio, 10 estao implementadas e verificaveis; ficam pendentes indices na replica (rec. 5, depende do NTI) e a rodada de validacao institucional com casos reais.

## Plano de implementacao por etapas

| Etapa | Conteudo | Status |
|---|---|---|
| 1 | Diagnostico de rede/driver/permissao (`npm run preflight`) | Ferramenta pronta; execucao depende de credencial real |
| 2 | Repositorio read-only pela trilha `cod_protocolo` | Concluido |
| 3 | Classificador conservador com regras + dicionario versionados | Concluido nesta rodada |
| 4 | Dashboard, consulta CNPJ, lote, auditoria | Concluido |
| 5 | Feedback estruturado e base local de aprendizado | Concluido |
| 6 | Casos curados de prova e modo demo | Concluido nesta rodada |
| 7 | Validacao com Ramon/CP (checklist juridico + amostra real) | Pendente |
| 8 | Metricas de erro, ajustes finais, documentacao TCC | Parcial (documentacao pronta) |
