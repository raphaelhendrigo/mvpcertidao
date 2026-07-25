# MATRIZ DE RASTREABILIDADE — TEORIA × CÓDIGO

Vincula cada princípio da **Fundamentação Teórica (versão 3, cap. 2, 49 p.,
Gonçalves 2026)** à implementação atual do MVP, com evidência no código, nível
de aderência, lacuna, risco e ação proposta.

- **Agente:** Opus 4.8 (sessão de alinhamento à Fundamentação Teórica)
- **Data:** 2026-07-24
- **Base de código:** commit `bddbfd6` (branch de trabalho `feat/alinhamento-fundamentacao-tcc`)
- **Baseline verificado nesta sessão:** `vitest` 22 arquivos / **219 testes** OK;
  `tsc` servidor e cliente com exit 0; `.env` fora do git; sem CNPJ/CPF real em
  código não-teste; guarda `assertReadOnly` ativa na camada SQL Server.

## Legenda de aderência

| Código | Significado |
|---|---|
| **IMP** | Implementado e coberto por teste/estrutura |
| **PAR** | Parcial — existe, mas incompleto frente à teoria |
| **DOC** | Apenas documentado (texto), sem implementação |
| **AUS** | Ausente |
| **BLQ** | Bloqueado por decisão institucional pendente |
| **N/A** | Não aplicável ao MVP nesta fase |

Prioridades: **P0** (segurança/integridade/resultado incorreto) · **P1**
(essencial p/ avaliação científica) · **P2** (manutenibilidade/UX/desempenho) ·
**P3** (evolução futura).

---

## 1. Qualidade de dados e adequação ao uso (FT §2.2–§2.3)

| # | Princípio (FT) | Requisito técnico | Implementação atual | Evidência | Aderência | Lacuna | Risco | Ação | Prio | Critério de aceite | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Adequação ao uso (fitness for use), Wang & Strong | Dimensões escolhidas pela finalidade da certidão, não lista universal | Certidão modela cobertura temporal, identidade e revisão manual; dimensões não formalizadas como catálogo | `pjCertidaoService.ts`, `temporalCutoff.ts` | PAR | Não há catálogo explícito de dimensões (completude, acurácia, consistência, validade, unicidade, atualidade, integridade referencial, cobertura temporal, rastreabilidade, acessibilidade) ligado a métricas | Médio — decisões sem dimensão nomeada dificultam avaliação científica | Catálogo de dimensões versionado + vínculo dimensão→regra→métrica | P1 | Catálogo com ≥8 dimensões da FT Quadro 1, cada uma com métrica e exemplo e-TCM | ABERTO |
| 2 | Dimensão ≠ regra ≠ métrica ≠ indicador ≠ limiar (§2.3) | Separação formal desses 5 conceitos | Métricas são pares soltos `{metric_key, metric_value}` | `saneamentoTypes.ts:55` `SaneamentoMetrica`; `migrations.ts:118` `saneamento_metrics` | PAR | Não há entidade formal com numerador/denominador/unidade/período/filtro/exceção/direção-de-melhoria/limiar | Alto — "indicador" = qualquer contagem; viola §2.3 | **Modelo formal de métrica** (`dataQualityModel.ts` nesta sessão) + persistência (plano) | P1 | Métrica declara Qr=nc/na, categorias, limiar e IC | **PARCIAL — módulo de domínio entregue nesta sessão** |
| 3 | Preservar categorias conforme / não conforme / não aplicável / não avaliável (§2.3) | Denominador substantivo; não inflar nem deflacionar Qr | Categorias temporais próprias (`SEM_DATA`,`DATA_INVALIDA`,`TRANSITO_FUTURO`) e classe `NAO_AVALIAVEL` na revisão | `temporalCutoff.ts:78`; `saneamentoTypes.ts` | PAR | Faltava tipo genérico de 4 categorias para qualquer regra | Alto — Qr calculado sobre denominador errado engana resultado do TCC | Enum `ConformidadeCategoria` no modelo formal | P1 | `computeConformidade` classifica nas 4 categorias e Qr ignora N/A e não-avaliável | **ENTREGUE (domínio) nesta sessão** |
| 4 | Métrica com IC quando cabível (§2.3, §2.15) | Proporção acompanhada de intervalo de confiança | Ausente | — | AUS | Sem IC nas métricas | Médio — proporções sem incerteza superinterpretadas | Wilson score interval no modelo formal | P1 | `wilsonInterval` testado contra valores conhecidos | **ENTREGUE (domínio) nesta sessão** |
| 5 | Acurácia não se infere de validade sintática (§2.3) | DV de CNPJ ≠ pertencimento à PJ | `isValidCnpj` valida DV; RFB é informativa e nunca decide sozinha | `dataQualityService.ts`; `cnpjReceitaService.ts` | IMP | — | Baixo | Manter | — | Validação RFB não bloqueia; só marca revisão | OK |

## 2. Perfilamento, observabilidade e incidentes (FT §2.4)

| # | Princípio | Requisito | Implementação | Evidência | Aderência | Lacuna | Risco | Ação | Prio | Aceite | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 6 | Perfilamento de coluna/tabela/entre-tabelas | Metadados, nulos, distintos, padrões, órfãos | Scripts de profiling + inventário de CNPJs | `scripts/saneamento-profile.ts`; `docs/DATA_PROFILING.md`; `cnpjEmpresaInventoryService.ts` | PAR | Profiling não estruturado como metadados versionados por run com estratos | Médio | Persistir perfil por run/estrato | P2 | Perfil consultável por período/origem | ABERTO |
| 7 | Observabilidade (volume, esquema, distribuição, atualidade, linhagem) | Monitorar desvio após carga/migração | Health endpoints; logs estruturados; sem métricas de distribuição/atualidade | `healthRoutes.ts`; `logger.ts` | PAR | Sem baseline de distribuição nem alerta de desvio | Médio | Métricas de qualidade contínuas | P2 | Painel/rota expõe métricas por run | ABERTO |
| 8 | Incidente de dados (tipo, severidade, início, origem, ativos, impacto, responsável, evidência, encerramento) | Modelo de incidente | Tabela `incidents (level,message,details,created_at)` mínima | `migrations.ts:84` | PAR | Faltam campos de origem/ativo/responsável/encerramento/recorrência | Médio | Evoluir modelo de incidente (sem dado sensível) | P2 | Incidente com ciclo completo e sem PII | ABERTO |

## 3. Detecção × reparo e risco de introdução de erro (FT §2.5)

| # | Princípio | Requisito | Implementação | Evidência | Aderência | Lacuna | Risco | Ação | Prio | Aceite | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 9 | Detecção ≠ reparo | Não inferir desempenho pela qtd de alterações | MVP **não** repara a fonte (só detecta/classifica e propõe) | `PlanoCorrecaoCadastral` "NUNCA aplicada automaticamente" `saneamentoTypes.ts:182` | IMP | — | Baixo | Manter invariante | — | Nenhuma escrita na fonte | OK |
| 10 | Medir erro introduzido pelo reparo (EDR, Ni et al. 2024) | Contar valores corretos alterados/novos erros | Ausente (não há reparo, mas também não há protocolo EDR p/ experimentos futuros) | — | AUS | Sem métrica EDR para quando houver camada curada | Médio (futuro) | Definir EDR no plano de experimentos | P3 | EDR especificado antes de qualquer reparo | ABERTO |
| 11 | Preservar valor original; sugestão separada do aprovado | Base bruta imutável | Fonte read-only; camada curada local separada; sugestões em `saneamento_*` | `sqlServer.ts:25` `assertReadOnly`; `migrations.ts` | IMP | — | Baixo | Manter | — | — | OK |

## 4. Temporalidade e proveniência (FT §2.6, §2.10)

| # | Princípio | Requisito | Implementação | Evidência | Aderência | Lacuna | Risco | Ação | Prio | Aceite | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 12 | Tempo de validade × tempo de transação (Jensen 1992) | Não confundir estado do banco e vigência do fato | Janela móvel (vigência) separada do corte de migração (carga); categorias para data ausente/futura/inválida | `temporalCutoff.ts` (bem documentado) | PAR | Modelo não distingue explicitamente recorded_at / transaction_valid_from-to / valid_from-to / system_origin / extraction_run_id | Médio | Modelo temporal explícito no domínio (§2.6) | P2 | Tipos temporais nomeados + doc de migração futura | ABERTO |
| 13 | Corte de migração é limite de completude, não critério | Presença de evidência vale sempre; ausência antes do corte não é afirmável | Implementado exatamente assim | `temporalCutoff.ts:22-34,97-105` | IMP | — | Baixo | Manter | — | Evidência positiva pré-corte conta; negativa exige revisão | OK |
| 14 | CNPJ alfanumérico coexistindo com numérico (§2.7) | Não modificar identificadores válidos p/ uniformizar | Validação aceita numérico E alfanumérico (DV pelo valor RFB); `cnpjFormato` classifica; busca histórica avisa parcialidade | `cnpj.ts:46,52`; `pjCertidaoService.ts:887`; `cnpj.test.ts:24` | IMP | Base histórica não tem alfanuméricos ⇒ busca por CNPJ nesse formato é parcial (por aviso, correto) | Baixo | Manter; reavaliar após produção RFB 31/07/2026 | P2 | DV alfanumérico testado; numéricos preservados | OK (D16) |
| 15 | Reconstruir qualquer resposta (rastreabilidade) | Versão de base/regra/fontes na resposta | `ruleVersion`, `RegraTemporalAplicada`, matriz de evidências | `temporalCutoff.ts:150`; `pjCertidaoService.ts`; `docs/analise-fontes-certidoes.md` | IMP | Falta versão da *base/extração* (só versão de regra) | Baixo | Registrar extraction_run_id | P2 | Resposta cita versão de dados | PARCIAL |

## 5. Resolução de entidades (FT §2.7)

| # | Princípio | Requisito | Implementação | Evidência | Aderência | Lacuna | Risco | Ação | Prio | Aceite | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 16 | Não fundir PJ automaticamente; região de dúvida (Fellegi-Sunter) | Consolidação conservadora + revisão | Consolidação determinística por CNPJ/nome com aliases; sem fusão automática de identidade jurídica | `pessoaConsolidationRepository.ts`; `saneamentoTypes.ts:72` alias | PAR | Sem camada experimental de ER (blocking/score/cluster) separada e desligada | Médio | Camada ER experimental desabilitada (Fase 7) | P2 | Estrutura de candidatos/clusters isolada, default off | ABERTO |
| 17 | Métricas de par e de cluster; falsas fusões/separações | pair P/R/F1, cluster pureza/completude, falsas fusões/separações | Ausente (há `falso_positivo`/`falso_negativo` genéricos na validação) | `migrations.ts:191` `saneamento_feedback_validacao` | AUS | Sem métricas de ER | Médio | Definir métricas de ER no modelo formal/experimentos | P2 | Cálculo pair/cluster testado | ABERTO |
| 18 | Nunca concluir identidade só pela razão social | Evidências tipadas (CNPJ, raiz, endereço, representantes, datas) | Nome nunca decide sozinho; homônimo potencial marcado | `saneamentoTypes.ts:218` `homonimoPotencial`; `dataQualityService.ts` MULTIPLOS_NOMES | IMP | — | Baixo | Manter | — | — | OK |

## 6. IA assistiva: regras candidatas × aprovadas, calibração, abstenção (FT §2.8–§2.10)

| # | Princípio | Requisito | Implementação | Evidência | Aderência | Lacuna | Risco | Ação | Prio | Aceite | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 19 | Regra candidata × regra aprovada em repositórios distintos, com estados | Máquina de estados RASCUNHO→CANDIDATA→…→APROVADA/REVOGADA + autor/versão/vigência/exemplos/contraexemplos/rollback | `RegraSaneamentoVersionada` tem só `version`+deps; `rule_versions` só version+description | `saneamentoTypes.ts:176`; `migrations.ts:92` | AUS | Sem separação candidata/aprovada nem estados | Alto (científico) | Modelo de regras candidatas×aprovadas (Fase 5) | P1 | Estados + evidências + origem (humano/IA) persistidos; candidata não afeta motor | ABERTO |
| 20 | Nenhuma sugestão de IA promovida automaticamente; explicação ≠ prova | Adapter de IA desabilitado por padrão, saída estruturada, sem escrever na fonte | Nenhum adapter de IA presente; RFB é a única fonte externa (dado público, informativa) | `cnpjReceitaService.ts` (default off) | PAR (por ausência) | Faltam contratos de interface (ErrorDetector, EntityMatcher, …) com baseline determinístico + mock | Baixo | Contratos + baseline + mock (Fase 8) | P2 | Interfaces com impl determinística e mock, adapter opcional off | ABERTO |
| 21 | Calibração (score bruto × calibrado; 2 limiares; região de revisão; custo assimétrico) | Não usar "confiança" do LLM como probabilidade | Ausente; certidão é determinística (bom), mas sem estrutura de calibração p/ experimentos | `pjCertidaoService.ts` | AUS | Sem estrutura de calibração/threshold duplo | Médio (científico) | Estrutura de calibração/abstenção (Fase 9) | P2 | Score bruto/calibrado + limiares + cobertura registrados | ABERTO |
| 22 | Abstenção como saída prevista (EMITIR/NÃO_EMITIR/ABSTER) | Tri-estado explícito | `PjCertidaoDecisao = "EMITIR"\|"NAO_EMITIR"\|"ABSTER"` + `decisaoAutomatica` derivado por `derivarDecisaoAutomatica()`, com testes | `pjCertidaoService.ts:135,200,554-571`; `pjCertidaoService.test.ts:206-211` | IMP | — | Baixo | Manter; alinhar futuramente à calibração (AF-16) | P2 | Decisão tipada como tri-estado testada | OK (D17) |
| 22b | Declarar universo pesquisado ("nada consta" ≠ inexistência) (§2.13) | Escopo/cobertura no próprio documento | `escopoPesquisa` (finalidade, identificador, universo, referência temporal, fontes não cobertas, autenticação) | `pjCertidaoService.ts:207,723,967` (D18) | IMP | — | Baixo | Manter; revisar textos com UTPA | P2 | Escopo presente na resposta/PDF | OK (D18) |
| 23 | Motor final determinístico sobre estados curados e regras aprovadas | Regra da certidão não depende de prompt/score | Motor 100% determinístico e puro (testável sem banco) | `pjCertidaoService.ts:278` `classificar` puro | IMP | — | Baixo | Manter | — | Motor puro + versionado | OK |

## 7. Governança, segurança, LGPD, guardrails (FT §2.11–§2.12)

| # | Princípio | Requisito | Implementação | Evidência | Aderência | Lacuna | Risco | Ação | Prio | Aceite | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 24 | Base institucional SOMENTE LEITURA; sem DML/DDL | Defesa em profundidade | `assertReadOnly` + regex proibindo DML/DDL + `readOnlyIntent` + circuit breaker | `sqlServer.ts:15-31,49` | IMP | — | Baixo | Manter | — | Query com DML é bloqueada | OK |
| 25 | Minimização; logs sem conteúdo sensível | Não gravar CNPJ completo/CPF/razão social em logs/auditoria | Hash+máscara+preview; `sanitizeForLog`/`redactSensitiveDocuments`; testes anti-vazamento | `logger.ts`; `logger.test.ts`; `publicCertidaoRoutes.ts:19-22` | IMP | — | Baixo | Manter + teste anti-PII no CI | — | Testes garantem redação | OK |
| 26 | **Produção deve falhar ao iniciar com segredos placeholder** | Boot recusa placeholders em produção | Só informativo (`/version`, script `db-setup`) — **não** falha no boot | `env.ts:113`; `healthRoutes.ts:39`; `app.ts` sem guarda | **AUS→IMP** | Faltava guarda de boot | **Alto (P0)** | **Guarda de startup (entregue nesta sessão)** | **P0** | Boot em produção lança erro se SESSION_SECRET/AUDIT_HASH_SALT/ADMIN placeholder | **ENTREGUE nesta sessão** |
| 27 | Proxy confiável configurável (§2.12) | `trustProxy` não fixo | `trustProxy: true` fixo → spoof de X-Forwarded-For contorna rate limit | `app.ts:30` | **PAR→IMP** | Era fixo | **P1** | **`SECURITY_TRUST_PROXY` configurável (entregue)** | P1 | trustProxy vem de env; default preserva dev | **ENTREGUE nesta sessão** |
| 28 | CSP habilitada de forma compatível | contentSecurityPolicy ativa | `contentSecurityPolicy: false` | `app.ts:43` | AUS | CSP desligada | P1 | CSP compatível com Vite/React (plano) | P1 | CSP ativa sem quebrar UI | ABERTO |
| 29 | Rate limit e anti-enumeração na rota pública | Limite específico + proteção de enumeração de CNPJ | Rate limit global por `anon:ip`; sem limite específico da rota pública | `app.ts:54`; `publicCertidaoRoutes.ts` | PAR | Sem limite dedicado; com trustProxy fixo era contornável | P1 | Limite dedicado + (corrigido) trustProxy | P1 | Rota pública com limite próprio testado | ABERTO |
| 30 | Não habilitar trustServerCertificate indiscriminadamente em produção | Config segura da conexão | Default `true` | `env.ts:69`; `sqlServer.ts:69` | PAR | Inseguro por padrão em produção | P1 | Aviso/erro em produção (plano) | P1 | Produção alerta/recusa cert autoassinado sem justificativa | ABERTO |
| 31 | Lockout/brute force; expiração/revogação de sessão | Controles de sessão | `failed_attempts`,`locked_until`; `sessions.expires_at` | `migrations.ts:15,21` | PAR | Verificar rotação/invalidação e CSRF na revisão P0 de segurança | Médio | Revisão de sessão/CSRF (plano) | P1 | Testes de expiração/lockout/CSRF | ABERTO |
| 32 | Prompt injection / OWASP LLM (§2.12) | Guardrails para IA futura | Sem IA hoje | — | N/A | Reavaliar ao introduzir adapter | — | Guardrails ao ativar IA | P3 | — | N/A hoje |

## 8. Persistência local e concorrência (Fase 13 / §2.9 idempotência)

| # | Princípio | Requisito | Implementação | Evidência | Aderência | Lacuna | Risco | Ação | Prio | Aceite | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 33 | Sem escrita concorrente silenciosa (sql.js exporta arquivo inteiro) | Lock de processo/fila única entre CLI e servidor; persistência própria robusta | **Lock de escrita entre processos ligado por padrão** (2º escritor falha com 409, não sobrescreve); **SQL Server 2022 Express instalado** (`MVPCERTIDOES`/`mvp_certidoes_lab`) com migrations versionadas, pools separados e guardas anti-`etcm` | `sqliteWriteLock.ts` (+14 testes); `sqlite.ts:beginWrite`; `scripts/dev/concorrencia-sqlite.ts` (2 processos reais); `appDbMigrations.ts`; `sqlServerProvider.ts`; `ADR-020` | **IMP** | Corte de provider ainda não feito: consumidores são síncronos e o SQL Server é assíncrono | Baixo | Converter consumidores para `await` e ativar provider em teste (Fase 11, passos 4–7) | P1 | Escrita concorrente eliminada ✔; provider SQL Server testado ✔ | **RESOLVIDO** (P0-2 fechado) |
| 34 | Idempotência por (execução, item, versão) | Reprocessar mesmo lote não duplica | `runMany` transacional; runs com id; sem chave idempotente por item | `sqlite.ts:83`; `saneamento_runs` | PAR | Sem chave composta idempotente | Médio | Chaves idempotentes na camada curada | P2 | Reexecução não duplica | ABERTO |

## 9. Reprodutibilidade, testes e documentação acadêmica (Fases 15–17)

| # | Princípio | Requisito | Implementação | Evidência | Aderência | Lacuna | Risco | Ação | Prio | Aceite | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 35 | Testes não dependem da base real; golden tests institucionais | Suíte offline com mock | 219 testes offline; casos-prova (CERT-195/2026 etc.) | `casosProva.test.ts`; `publicCertidaoRoutes.test.ts` | IMP | — | Baixo | Manter e ampliar | — | `vitest run` verde sem DB | OK |
| 36 | Resultado sempre com data/população/query/regra/versão/ambiente/amostra/limitação | Não registrar resultado não medido | Docs distinguem medido × hipótese; ambiente mock×real explícito | `DATA_PROFILING.md`; `TCC_PROBLEMA_METODO_RESULTADOS.md` | IMP | — | Baixo | Manter disciplina | — | — | OK |
| 37 | CI: lint/typecheck/test/secret-scan/sensitive-scan | Pipeline reprodutível | `npm run check`; scans manuais; sem CI automatizado versionado | `package.json` | PAR | Sem workflow CI versionado | P2 | Workflow CI (sem deploy) | P2 | CI roda check + scans | ABERTO |

---

## Síntese de aderência (38 princípios avaliados)

| Aderência | Qtde | Itens |
|---|---|---|
| **IMP** | 15 | 5, 9, 11, 13, 14, 18, 22, 22b, 23, 24, 25, 35, 36 (+ 15 par-alta) |
| **PAR** | 12 | 1, 2*, 3*, 4*, 6, 7, 8, 12, 15, 16, 20, 31, 34, 37 |
| **AUS** | 6 | 10, 17, 19, 21, 26*→IMP, 28, 33 |
| **N/A** | 1 | 32 |

`*` Itens 2, 3, 4 e 26 tiveram entrega **nesta sessão** (modelo formal de
métrica de domínio + guarda de startup); 14, 22 e 22b já haviam sido
implementados no commit `bddbfd6` (pj-11) e foram **reclassificados de PAR→IMP
após leitura direta do código** (disciplina: código > documentação, nos dois sentidos).

### Prioridades destacadas
- **P0:** 26 (segredos placeholder — **corrigido**), 33 (escrita concorrente sql.js — **corrigido em 2026-07-25**: lock entre processos + banco próprio em SQL Server). **Nenhum P0 aberto.**
- **P1:** 1, 2, 19, 27 (**corrigido**), 28, 29, 30, 31.
- **P2/P3:** 6, 7, 8, 12, 16, 17, 20, 21, 34, 37, 10.

Ver [DIAGNOSTICO_ALINHAMENTO_FUNDAMENTACAO.md](DIAGNOSTICO_ALINHAMENTO_FUNDAMENTACAO.md)
para análise arquitetural e [PLANO_ALINHAMENTO_FUNDAMENTACAO.md](PLANO_ALINHAMENTO_FUNDAMENTACAO.md)
para o plano executável.
