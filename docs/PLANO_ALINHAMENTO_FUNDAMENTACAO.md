# PLANO EXECUTÁVEL DE ALINHAMENTO À FUNDAMENTAÇÃO TEÓRICA

- **Agente:** Opus 4.8 · **Data:** 2026-07-24 · **Branch:** `feat/alinhamento-fundamentacao-tcc`
- Base: [MATRIZ](MATRIZ_RASTREABILIDADE_TEORIA_CODIGO.md) + [DIAGNOSTICO](DIAGNOSTICO_ALINHAMENTO_FUNDAMENTACAO.md).

Entregas **pequenas e incrementais**. Cada tarefa preserva o funcionamento atual,
tem teste e rollback trivial (aditiva/reversível). Ordem sugerida por prioridade;
itens `CONCLUÍDA` foram feitos nesta sessão.

## Convenções
- **Rollback padrão:** reverter arquivos criados (aditivos) ou o commit da tarefa.
- Nada de escrita em `etcm`. Nada promovido de IA automaticamente. Sem push sem autorização.

---

### AF-01 — Guarda de startup: segredos placeholder + trustProxy configurável · P0 · **CONCLUÍDA**
- **Objetivo:** produção falha ao iniciar com segredo placeholder; `trustProxy` via env.
- **Justificativa teórica:** FT §2.12 (guardrails, "regras de emissão/controle não dependem de prompt"; menor privilégio; falha segura).
- **Arquivos:** `src/server/config/startupChecks.ts` (novo), `config/env.ts` (`SECURITY_TRUST_PROXY`), `app.ts`, `index.ts`, `startupChecks.test.ts` (novo), `.env.example`.
- **Risco:** baixo — só atua em `APP_ENV=production`.
- **Testes:** produção+placeholder ⇒ erro; produção+reais ⇒ ok; dev+placeholder ⇒ avisos sem erro; resolução de trustProxy.
- **Aceite:** testes verdes; dev inalterado. **✔**

### AF-02 — Modelo formal de métrica de qualidade (domínio) · P1 · **CONCLUÍDA**
- **Objetivo:** `Qr = nc/na` com 4 categorias, limiar e IC (Wilson), por estrato.
- **Justificativa teórica:** FT §2.3 (dimensão≠regra≠métrica≠indicador≠limiar; denominador substantivo; IC quando cabível).
- **Arquivos:** `src/server/domain/quality/dataQualityModel.ts` (novo) + `.test.ts`.
- **Risco:** nulo — módulo puro, não referenciado por fluxo crítico ainda.
- **Aceite:** testes de Qr, categorias, Wilson e verdito de limiar verdes. **✔**

### AF-03 — Catálogo versionado de dimensões de qualidade · P1
- **Objetivo:** ≥8 dimensões da FT Quadro 1 (completude, acurácia, consistência, validade, unicidade, atualidade, integridade referencial, cobertura temporal, rastreabilidade, acessibilidade) com definição operacional, métrica e exemplo e-TCM, vinculando `dimensão → regra → métrica`.
- **Justificativa:** FT §2.2–§2.3. **Arquivos:** `dataQualityDimensions.ts` (novo) + teste. **Risco:** baixo. **Aceite:** catálogo tipado e testado, referenciado pelo modelo AF-02.

### AF-04 — Persistência do modelo de métrica (camada curada local) · P1
- **Objetivo:** tabela `quality_measurements` (dimensão, regra, versão_regra, vigência, unidade, período, sistema_origem, numerador, denominador, conforme, nao_conforme, nao_aplicavel, nao_avaliavel, qr, ic_low, ic_high, limiar, verdito, run_id) + repositório + testes.
- **Justificativa:** FT §2.3/§2.9 (idempotência por execução/item/versão). **Depende de:** AF-02, decisão AF-13 (persistência). **Risco:** médio (schema). **Aceite:** grava/lê sem PII; reexecução idempotente.

### AF-05 — Regras candidatas × aprovadas (estados + evidências) · P1
- **Objetivo:** repositórios distintos; estados `RASCUNHO/CANDIDATA/EM_VALIDACAO/APROVADA/REJEITADA/REVOGADA`; origem (humano/IA + modelo/prompt_version/dataset), vigência, versão, exemplos, contraexemplos, critério de rollback, decisão humana. **Regra candidata nunca afeta o motor da certidão.**
- **Justificativa:** FT §2.8.1/§2.8.3. **Arquivos:** `domain/rules/ruleRegistry.ts` + migration + testes. **Risco:** médio. **Aceite:** teste garante que candidata não altera saída do motor.

### AF-06 — Nomear tri-estado da decisão (EMITIR/NÃO_EMITIR/ABSTER) · P2 · **JÁ FEITO (commit `bddbfd6`)**
- Implementado como `PjCertidaoDecisao` + `decisaoAutomatica`/`derivarDecisaoAutomatica()` com testes (D17). Também há `escopoPesquisa` (D18). Próximo passo é apenas alinhá-lo à calibração (AF-16).

### AF-07 — Modelo temporal explícito no domínio · P2
- **Objetivo:** tipos `recorded_at`, `transaction_valid_from/to`, `valid_from/to`, `system_origin`, `source_record_id`, `extraction_run_id`; doc de migração futura (temporal tables SQL Server). **Justificativa:** FT §2.6. **Risco:** baixo. **Aceite:** tipos + teste + doc.

### AF-08 — Habilitar CSP compatível · P1
- **Objetivo:** `contentSecurityPolicy` ativa e compatível com Vite/React (nonce/hashes; ajustar dev vs prod). **Justificativa:** FT §2.12. **Arquivos:** `app.ts` + teste de headers. **Risco:** médio (pode quebrar UI). **Aceite:** UI funciona; header CSP presente; teste de header.

### AF-09 — Rate limit dedicado da rota pública + anti-enumeração · P1
- **Objetivo:** limite próprio (mais estrito) na rota pública, backoff, e teste de enumeração. **Justificativa:** FT §2.12/§2.13. **Arquivos:** `publicCertidaoRoutes.ts` + teste. **Risco:** baixo. **Aceite:** limite testado; erros não vazam existência de CNPJ.

### AF-10 — Endurecer conexão SQL Server em produção · P1
- **Objetivo:** em produção, `trustServerCertificate=true` exige justificativa explícita (env) ou é recusado; documentar. **Justificativa:** FT §2.12. **Arquivos:** `startupChecks.ts` (estender) + teste. **Risco:** baixo. **Aceite:** produção alerta/recusa sem quebrar dev.

### AF-11 — Revisão de sessão/CSRF/lockout com testes · P1
- **Objetivo:** validar/adicionar expiração, revogação, flags de cookie (`httpOnly/secure/sameSite`), CSRF na área autenticada, lockout. **Justificativa:** FT §2.12. **Arquivos:** `authService.ts`, `app.ts` + testes. **Risco:** médio. **Aceite:** testes de expiração/lockout/CSRF verdes.

### AF-12 — Modelo de incidente de dados completo (sem PII) · P2
- **Objetivo:** evoluir `incidents` para tipo/severidade/início/origem/ativos/impacto/responsável/ações/evidências/encerramento/recorrência. **Justificativa:** FT §2.4. **Risco:** baixo. **Aceite:** ciclo completo, sem dado sensível.

### AF-13 — Persistência própria (SQL Server local) e fim da escrita concorrente · P0 · ✅ **EXECUTADA (2026-07-25), com pendências**
- **Decisão do autor:** SQL Server 2022 gravável, separado e paralelo ao `etcm` (remoto, somente leitura). Edição final: **Express** (gratuita e legal em produção ⇒ dispensa classificar o ambiente para licença), instância `MVPCERTIDOES`.
- **Infraestrutura entregue:** instância **Express `16.0.1000.6`**, porta **14333** fixa, Named Pipes/Browser off, **sem regra de firewall**, `max server memory` **4096 MB**, collation **`Latin1_General_CI_AI`** (igual à do `etcm`, verificada por consulta somente leitura); banco `mvp_certidoes_lab` (`SIMPLE`, compat 160, AUTO_CLOSE/SHRINK off, Query Store on) com schemas `app/dq/stage/curated/audit`; dono = `sa` (desabilitado).
- **Software entregue:** runner de **migrations** próprio (histórico, checksum, idempotência, transação, detecção de migration modificada, allowlist de schemas, guardas anti-`etcm` e de identidade); **`SqlServerPersistenceProvider`** (pool gravável **separado** do de leitura do `etcm`, parâmetros sempre nomeados, `SELECT *` proibido, retry de deadlock/timeout); **migração de dados** com backup+SHA-256, `IDENTITY_INSERT` e validação por contagem; `preflight`/`diagnostics` separando `etcm` × banco do MVP.
- **AF-13b — CONCLUÍDA:** lock de escrita **entre processos** para o sql.js (`APP_SQLITE_WRITE_LOCK`, ligado por padrão). O P0-2 deixou de existir: o segundo escritor **falha visivelmente**. Demonstrado com **dois processos reais** (`scripts/dev/concorrencia-sqlite.ts`).
- **Achado de segurança:** o Setup adicionou a conta instaladora como membro **direto** de `sysadmin`, anulando a separação por UAC; corrigido com verificação e rollback automático (`harden-mvpcertidoes.ps1`). Menor privilégio **verificado empiricamente**.
- **Achado técnico (mantém-se):** `sql.js` é síncrono e o SQL Server é assíncrono ⇒ o corte exige refatorar os ~15 consumidores. Por isso `APP_PERSISTENCE_PROVIDER` continua **`sqljs`** (shadow).
- **Aceite restante:** shadow read comparativo; conversão dos consumidores para assíncrono; ativar provider em teste; CU do SQL Server; agendar backup conforme política do NTI.

### AF-14 — Camada ER experimental (desligada por padrão) · P2
- **Objetivo:** blocking (CNPJ/raiz/tokens/município), comparação (Jaro-Winkler/Levenshtein/Jaccard/TF-IDF), score, clusters candidatos, revisão, **abstenção**; métricas pair/cluster, falsas fusões/separações. **Não** altera fontes; default off. **Justificativa:** FT §2.7. **Risco:** baixo (isolado/off). **Aceite:** roda em amostra sintética; nunca consolida sozinho.

### AF-15 — Contratos de IA assistiva (baseline + mock) · P2
- **Objetivo:** interfaces `ErrorDetector`, `CandidateRuleGenerator`, `ContextRetriever`, `EntityMatcher`, `ExplanationProvider`, `CalibrationService`, `AbstentionPolicy`; cada uma com **implementação determinística baseline + mock**; adapter experimental **opcional e off**, com registro de modelo/versão/params/prompt-version/hash-entrada/custo/latência/confiança bruta×calibrada e suporte a abstenção/timeout/circuit breaker. Nunca API pública com dado real. **Justificativa:** FT §2.8–§2.10. **Risco:** baixo. **Aceite:** baseline+mock testados; adapter off por padrão.

### AF-16 — Estrutura de calibração e abstenção · P2
- **Objetivo:** score bruto/calibrado, método, conjunto de calibração, versão, 2 limiares, região de revisão, cobertura, taxa de erro observada; decisão `MATCH/NAO_MATCH/REVISAR/NAO_AVALIAVEL` e certidão `EMITIR/NAO_EMITIR/ABSTER` com custo assimétrico. **Justificativa:** FT §2.10. **Risco:** baixo. **Aceite:** limiares e cobertura testados; não maximiza só F1.

### AF-17 — CI versionado (sem deploy) · P2
- **Objetivo:** workflow com typecheck + test + secret-scan + sensitive-data-scan + (opcional) build. **Justificativa:** Fase 16. **Risco:** baixo. **Aceite:** pipeline reproduzível; nunca versiona `node_modules`/`dist`/`.env`.

### AF-18 — CNPJ alfanumérico · P2 · **JÁ FEITO (commit `bddbfd6`)**
- `isValidCnpj`/`cnpjFormato` já aceitam numérico E alfanumérico (DV pelo valor RFB), preservando os identificadores numéricos; testes em `cnpj.test.ts` (D16). Reavaliar após produção RFB 31/07/2026.

---

## Sequenciamento recomendado (próximas rodadas)
1. **AF-13** (ADR persistência — decisão do autor) e **AF-03/AF-04** (dimensões + persistência de métricas) → fecham o núcleo científico de qualidade.
2. **AF-08/AF-09/AF-10/AF-11** → endurecimento de segurança para além do dev.
3. **AF-05/AF-06/AF-16** → regras candidatas×aprovadas + tri-estado + calibração.
4. **AF-14/AF-15** → experimentos de ER e IA assistiva (isolados, off).
5. **AF-07/AF-12/AF-17/AF-18** → temporalidade explícita, incidentes, CI, alfanumérico.

## Pendências institucionais (BLQ — não inventar)
- Alternativa de persistência (AF-13) e eventual schema autorizado no SQL Server.
- Fundamentação normativa formal do corte de migração e da janela de 8 anos
  (já em `docs/pendencias-regra-negocio.md`).
- Autorização definitiva da validação RFB (item 9 das pendências).
- Modalidade/alcance exatos da certidão (denominação, classes, papéis) — FT §2.13.
