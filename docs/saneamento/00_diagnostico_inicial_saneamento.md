# 00 — Diagnostico inicial da frente de saneamento

Data: 2026-07-07. Autor: sessao de engenharia (Claude Code) sob direcao de Raphael Goncalves.

## 1. Stack identificada

| Camada | Tecnologia | Observacao |
|---|---|---|
| Backend | Node.js 24 + TypeScript + Fastify 5 | `src/server`, build via `tsc -p tsconfig.server.json` |
| Frontend | React 19 + Vite 7 + TypeScript | `src/client`, SPA com pagina publica de certidoes e area admin com RBAC |
| Banco clonado | SQL Server 2022 (`SQL2022-4`, database `etcm`) | SOMENTE LEITURA; Windows Auth via msnodesqlv8; guarda `assertReadOnly` bloqueia DML/DDL em `executeReadOnlyQuery` |
| Banco local | SQLite via `sql.js` (`data/app.sqlite`) | unico destino de escrita do MVP; migrations em `src/server/db/migrations.ts` |
| Testes | Vitest (81 testes verdes em 2026-07-06) | `npm run check` = tsc server + tsc client + vitest |

## 2. Estado atual do projeto (pre-saneamento)

- **Git: NAO existe** (`git status` => "not a git repository"). Registrado aqui e no handoff; NAO foi inicializado automaticamente (decisao pertence ao autor).
- Pagina publica de certidao PJ com dois modelos (modalidade 1 "nao ha processo autuado" e modalidade 2 "irregulares transitadas em 8 anos") e tres criterios de busca (CNPJ, nome, CNPJ+nome), regra `2026.07.06-pj-3`.
- Repositorio `cnpjRepository.ts` resolve `cod_pessoa` por CNPJ e/ou nome em duas fases (varredura unica + agregacoes por lista `VALUES`), com dicionario versionado de julgamentos (`2026.07.02-dic-1`).
- Auditoria local com hash+mascara de CNPJ; razao social/nome nunca logados (coberto por teste).
- Modo demo deterministico (sufixo do CNPJ) permite rodar tudo sem banco real.
- Documentacao previa: `docs/arquitetura-mvp.md`, `docs/lgpd-e-seguranca.md`, `docs/guia-validacao-com-ramon.md`, `docs/handoff-codex.md`, `deep-research-report.md`.

## 3. Fatos ja verificados na base real (sessoes anteriores, leitura apenas)

- `comum.pessoa(cod, nome, cod_tipo, ...)`; `comum.pessoa_juridica(cod_pessoa, cnpj varchar(16), razao_social)`; `comum.pessoa_fisica(cod_pessoa, cpf, ...)`.
- `cod_tipo` 27 = "Fisica", 28 = "Juridica" (`comum.tipo_classificacao`).
- **Achado critico**: cadastros legados de PJ foram migrados como pessoa "Fisica" com `cpf NULL` (ex.: Fundacao Dorina Nowill, cod_pessoa 328057/328058/445021). Ha ~212 mil pessoas tipo 27, das quais ~212 mil tem linha em `pessoa_fisica`; quantas sao PJ disfarcada e questao aberta para o profiling.
- Trilha processual (hipotese tecnica NAO homologada com NTI): `comum.pessoa_juridica/pessoa -> etce.interessado_processo -> etce.processo -> etce.Resultado_Sessao_Item -> etce.Resultado_Sessao_Item_Julgamento -> comum.tipo_classificacao (julgamento)`; transito em `rsij.data_fim_transito_julgado`.
- Caso de calibracao validado: CNPJ CNPJ da fundação (caso-controle; número na evidência restrita) tem 6 processos por CNPJ e 37 por nome (superconjunto dos 14 do expediente 006520/2026).

## 4. Riscos tecnicos

1. **Trilha nao homologada**: nomes de tabelas/colunas observados na replica, sem confirmacao formal do DBA/NTI (mitigacao: doc 06 e 10, checklist de reuniao).
2. **Performance**: varredura LIKE em `comum.pessoa` (~460k+ linhas somando tipos) roda em segundos por consulta; em lote (profiling massivo) exige batches, TOP e paginacao por chave (`cod_pessoa`), nunca OFFSET profundo.
3. **Timeout de 30s por request SQL**: agregacoes em massa devem ser fatiadas (aprendido em 2026-07-06, quando CTE repetido estourou timeout).
4. **sql.js em memoria**: SQLite inteiro carregado em RAM e persistido a cada `run`; volume de saneamento deve respeitar `SANEAMENTO_MAX_ROWS` e gravar em transacao por batch.
5. **Driver legado** ("SQL Server" ODBC de 32/64 bits antigo) na VM web: tipos NVARCHAR implicitos, cuidado com acentos em parametros (ja contornado com COLLATE CI_AI no lado coluna).
6. **Sem Git**: qualquer regressao e dificil de reverter; mitigado por mudancas incrementais e documentadas (pendencia registrada: decidir versionamento).

## 5. Riscos de negocio

1. Falso negativo de certidao (emitir "nada consta" para quem tem processo via cadastro legado sem CNPJ) — motivo central desta frente; a consolidacao por nome + CNPJ e obrigatoria.
2. Falso positivo (bloquear certidao por homonimo) — busca por nome e sensivel; toda decisao ambigua vai para revisao manual, nunca automatica.
3. Semantica de julgamento nao homologada (IRREGULAR/MULTA como proxy) — dicionario e hipotese; classes de alerta exigem validacao CP.
4. Janela de 8 anos depende de `data_fim_transito_julgado` estar completa — profiling deve medir cobertura de transito.
5. Cadastro oficial nunca sera alterado por esta frente: correcoes cadastrais viram PLANO (doc 05/06) para execucao futura pelo NTI, nao acao automatica.

## 6. Riscos LGPD / seguranca

1. CNPJ e dado de PJ, mas o MVP trata tudo como sensivel: hash (SHA-256 + salt) + mascara `NN.***.***/****-NN`; NUNCA CNPJ completo em SQLite de saneamento, logs, relatorios ou exports CSV/JSON. Excecao controlada: o XLSX restrito `inventario_cnpjs_empresas_RESTRITO_*.xlsx`, ignorado pelo Git, pode conter CNPJ completo para saneamento interno.
2. CPF NUNCA e lido em SELECT de saneamento (apenas `cpf IS NULL/NOT NULL` como fato agregado); nunca exibido, exportado ou persistido.
3. Razao social/nome: nunca em logs; em SQLite apenas `nome_hash` + `nome_preview` truncado (ate 20 chars + reticencias) para conferencia humana minima; exports usam apenas preview quando imprescindivel.
4. Rotas de saneamento: somente `admin`, auditadas via `auditMiddleware` existente.
5. Nenhuma API externa; nenhuma IA externa; aprendizado 100% local (SQLite).
6. `.gitignore` ja cobre `.env`, `data/`, `logs/`, `dist/`, `node_modules/`; exports de saneamento ficam sob `data/saneamento/` (ja ignorado por `data/`).

## 7. Lacunas encontradas (antes desta frente)

1. Nao existia nenhuma estrutura de saneamento (`docs/saneamento`, `scripts/saneamento`, dominio, tabelas locais) — criada nesta sessao.
2. Nao havia profiling sistematico da qualidade cadastral (duplicidade de CNPJ, CNPJ invalido, cadastro sem CNPJ, PJ-como-PF).
3. Nao havia camada curada nem feature flag para o MVP consultar resultado saneado.
4. Nao havia registro estruturado de feedback de validacao humana (falso positivo/negativo) para aprendizado de regras.
5. Nao havia lista consolidada de perguntas para o DBA (trilha oficial, codigos de julgamento, politica da replica).

## 8. Plano de execucao em fases

| Fase | Conteudo | Escrita permitida | Status |
|---|---|---|---|
| 0 | Diagnostico e profiling somente leitura (`saneamento:profile`, SQLs 01-15) | `data/saneamento/reports` | ENTREGUE nesta sessao |
| 1 | Saneamento logico local (`saneamento:run` mock/dry-run/real-capped) gravando SQLite | `data/app.sqlite` | ENTREGUE nesta sessao |
| 2 | Validacao humana de amostra (doc 07) + feedback em `saneamento_feedback_validacao` | SQLite | estrutura pronta; execucao pendente (CP/UTPA) |
| 3 | Banco/schema paralelo `certidoes_saneamento` na replica (exige autorizacao formal + `SANEAMENTO_SQLSERVER_DATABASE`) | schema paralelo (NUNCA `etcm`) | NAO iniciado; requer DBA |
| 4 | MVP consultando camada curada com fallback (`ENABLE_SANEAMENTO_LAYER=true`) | — | implementado atras de flag (default off) |
| 5-8 | Homologacao, piloto, producao monitorada, revisao periodica | — | doc 08 |

## 9. Decisao de arquitetura resumida

O saneamento NAO altera a base `etcm` nem o fluxo atual do MVP. Ele materializa, no SQLite local, uma visao consolidada por CNPJ (canonica + aliases + evidencias + fila de revisao), versionada por `run_id` e por versao de regra, que (a) alimenta relatorios executivos e validacao humana e (b) opcionalmente responde a certidao publica via feature flag com fallback para consulta direta. A promocao para schema paralelo no SQL Server e uma fase futura, condicionada a autorizacao formal, e reutilizara as mesmas regras versionadas.
