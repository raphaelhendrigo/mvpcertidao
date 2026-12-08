# 11 — Handoff da frente de saneamento

Data: 2026-07-07. Sessao: Claude Code sob direcao de Raphael Goncalves. Sem Git no projeto (registrado; NAO inicializado — decisao do autor).

## Estado inicial

MVP funcional (certidao PJ publica com busca CNPJ/nome, regra `2026.07.06-pj-3`, 81 testes verdes). Nenhuma estrutura de saneamento existia. Diagnostico completo em `00_diagnostico_inicial_saneamento.md`.

## Arquivos criados

| Grupo | Arquivos |
|---|---|
| Docs | `docs/saneamento/00..11` (12 documentos) |
| SQL somente leitura | `scripts/saneamento/01_perfil_cadastro_pj.sql` ... `15_resumo_executivo_saneamento.sql` (15 scripts) |
| Dominio | `src/server/domain/saneamento/{saneamentoTypes,saneamentoRules,saneamentoRepository,saneamentoService,saneamentoExportService,saneamentoReportService,saneamentoJobs,saneamentoLearningService}.ts` |
| Testes | `saneamentoRules.test.ts` (18), `saneamentoService.test.ts` (7), `saneamentoExportService.test.ts` (3), `saneamentoLearningService.test.ts` (5), `src/server/routes/saneamentoRoutes.test.ts` (3) |
| Pipeline CLI | `scripts/saneamento-{profile,run,export,report}.ts` |
| Rotas | `src/server/routes/saneamentoRoutes.ts` |
| UI | `src/client/src/pages/Saneamento.tsx` |

## Arquivos modificados

| Arquivo | Mudanca |
|---|---|
| `src/server/db/migrations.ts` | 7 tabelas `saneamento_*` + indices (hash/run) |
| `src/server/db/sqlite.ts` | novo `runMany()` (lote atomico com persist unico); documentado bug de `transaction()` + `persist()` (export do sql.js fecha/reabre o banco e destroi transacao ativa) |
| `src/server/config/env.ts` | 8 flags `ENABLE_SANEAMENTO_LAYER`, `SANEAMENTO_*` |
| `.env.example` | mesmas flags documentadas |
| `src/server/domain/services/pjCertidaoService.ts` | consulta a camada saneada com fallback (flag off por default); resposta ganhou `origemConsulta`, `saneamentoRunId`, `saneamentoVersao` |
| `src/server/app.ts` | registro de `saneamentoRoutes` |
| `src/client/src/{App,components/Shell,types}.tsx/ts` | pagina/nav "Saneamento" (admin) + tipos |
| `package.json` | scripts `saneamento:{profile,run,export,report,all}` |

## Comandos executados e resultados

```powershell
npm run check   # 15 suites, 121 testes, todos verdes
npm run build   # vite + tsc OK

$env:ENABLE_MOCK_DATA='true'; npm run saneamento:all
#  -> profiling mock, run mock (50 entidades, 0 erros), export CSV/JSON, relatorio executivo

$env:SANEAMENTO_MAX_ROWS='20'; npm run saneamento:run   # DRY-RUN REAL contra a replica
#  -> run a736678f..., 40 entidades (20 com CNPJ + 20 sem), 0 erros
#  -> achados reais: 8/20 CNPJs duplicados, 3/20 invalidos, 29 aliases padrao PJ-como-PF
npm run saneamento:export; npm run saneamento:report     # artefatos do run real
```

Auditoria dos artefatos: 0 ocorrencias de CNPJ (14 digitos) ou CPF em claro em todos os CSV/JSON/MD gerados (varredura por regex confirmada). NENHUMA escrita ocorreu em `etcm` (todas as queries passam por `assertReadOnly`; unico destino de escrita foi `data/app.sqlite` e `data/saneamento/`).

## Como rodar

| Cenario | Comando |
|---|---|
| Mock (sem banco) | `$env:ENABLE_MOCK_DATA='true'; npm run saneamento:all` |
| Dry-run real (capado em 200; recomendado comecar com menos) | `$env:SANEAMENTO_MAX_ROWS='50'; npm run saneamento:run` |
| Real em volume (leitura ate MAX_ROWS; segue sem escrever em etcm) | `.env`: `SANEAMENTO_ALLOW_REAL_RUN=true` e `SANEAMENTO_DRY_RUN=false`, depois `npm run saneamento:run` — combinar janela com DBA antes |
| Ligar camada saneada na certidao | `.env`: `ENABLE_SANEAMENTO_LAYER=true` (fallback automatico p/ consulta direta) |
| UI admin | login admin -> menu "Saneamento" (executar run, exportar, ver fila de revisao) |

Relatorios: `data/saneamento/reports/`. Exports: `data/saneamento/exports/`. Fila de revisao e feedback: tabelas `saneamento_revisao_manual` / `saneamento_feedback_validacao` no `data/app.sqlite`.

## Como validar

- **Com analista de negocios (Ramon/Marcelo)**: seguir `07_protocolo_validacao_amostra.md` usando o export mascarado; registrar veredito via `registrarFeedbackValidacao` (learning service); metas: FN=0 nos candidatos a automacao.
- **Com DBA**: levar `10_checklist_reuniao_dba.md` + `06_pedidos_para_dba.md`; homologar trilha/termos; discutir login dedicado e schema paralelo (fase 3).

## REGRA OPERACIONAL (descoberta em 2026-07-07, apos a entrega)

NAO rode `npm run saneamento:run/export/report` via CLI enquanto o servidor (8081) estiver no ar: o sql.js persiste o banco INTEIRO a cada escrita, e servidor + CLI abrem copias independentes de `data/app.sqlite` — o ultimo a escrever sobrescreve o outro (runs criados por CLI foram perdidos assim). Com o servidor rodando, use a UI admin (pagina Saneamento) ou as rotas `/api/admin/saneamento/*`; CLI somente com o servidor parado.

## Riscos e limitacoes conhecidos

1. Trilha processual e termos IRREGULAR/MULTA sao hipotese tecnica nao homologada.
2. Equivalencia por nome usa igualdade normalizada — abreviacoes ("P/") nao casam; subestimacao de aliases documentada.
3. `fetchPaginaSemCnpj` e a expansao por nome fazem varreduras; em volume real, rodar em janela acordada (30s de timeout por query).
4. sql.js persiste o banco inteiro a cada lote; para MAX_ROWS altos considerar particionar runs.
5. Camada saneada e indexada por hash de CNPJ: buscas por NOME sempre caem no fallback direto.
6. `POST /api/admin/saneamento/run` e sincrono; runs longos podem estourar timeout HTTP do cliente — preferir CLI para volume.

## Pendencias (ordem de prioridade)

1. Validacao humana da amostra real (doc 07) e primeiro relatorio de aprendizado.
2. Reuniao DBA (docs 06/10): trilha oficial, codigos de julgamento, login dedicado, schema paralelo, janela de execucao.
3. Rodar `saneamento:profile` real completo (agregados da base inteira) em janela combinada.
4. UI: tela de registro de feedback de validacao (hoje via service/console) e listagem de runs historicos.
5. Decisao institucional sobre `PlanoCorrecaoCadastral` (PJ-como-PF, CNPJ faltante) com NTI.
6. Decidir versionamento (git init) — continua sem Git.

## Proximos passos exatos

1. `$env:SANEAMENTO_MAX_ROWS='200'; npm run saneamento:run` + `saneamento:export` -> entregar CSV mascarado para Marcelo validar contra o eTCM.
2. Apos FN=0 na amostra: agendar fase 3 (schema paralelo) com DBA.
3. Shadow test da flag: `ENABLE_SANEAMENTO_LAYER=true` em homolog, comparando `origemConsulta=saneamento` vs consulta direta para os mesmos CNPJs.

---

## Sessao 2026-07-10 — busca ampliada (consolidacao de pessoas + abreviacoes, caso 36 x 37)

Nova frente sobre o caso Fundacao Dorina Nowill: o MVP achava 36 processos e o sistema do analista 37 (cadastro legado grafado "P/ CEGOS"). Entregue: dicionario versionado de abreviacoes (`nameAbbreviationDictionary.ts`, `2026.07.10-abrev-1`), normalizador de nomes PJ (`pessoaJuridicaNameNormalizer.ts`), repositorio somente leitura de consolidacao de pessoas com descoberta por metadados e fallback (`pessoaConsolidationRepository.ts` + `scripts/saneamento/16_descoberta_consolidacao_pessoas.sql`), busca em camadas com explicabilidade (`pjBuscaAmpliadaService.ts`, `2026.07.10-busca-1`), resposta da API com `buscaAmpliada`, painel na UI publica e golden test.

**Validacao real (real-readonly, 2026-07-10): 37 processos atingidos** (36 na busca simples; 37o = TC/******/1992 via variante "P/", cod_pessoa 445021). Relatorio: `data/saneamento/reports/validacao_fundacao_dorina_nowill.md`. Estrutura real de consolidacao localizada por metadados (`comum.tConsolidacaoPessoa`/`tConsolidacaoPessoaItem`/`tStatusConsolidacaoPessoa`), mas o grupo da Dorina ("Solicitado") foi criado APOS o clone e nao consta na replica (9 grupos, todos "Rascunho"). Perguntas novas para o DBA: itens 21-34 do doc 10. Documentacao da descoberta nos docs 12 e 13. `npm run check` => 154 testes verdes; `npm run build` OK; nenhuma escrita em etcm; nenhum CNPJ/CPF em claro nos artefatos.
