# DIAGNÓSTICO DE ALINHAMENTO À FUNDAMENTAÇÃO TEÓRICA

- **Agente:** Opus 4.8 · **Data:** 2026-07-24 · **Commit base:** `bddbfd6`
- **Branch:** `feat/alinhamento-fundamentacao-tcc`
- **Insumos:** Fundamentação Teórica (3) cap. 2 (49 p.); leitura de `src/server`,
  `src/client`, `scripts`, `docs`, `migrations`, `package.json`.
- **Baseline medido:** 219 testes OK · typecheck servidor+cliente OK · sem
  escrita em `etcm` · sem CNPJ/CPF real em código não-teste.

Complementa a [MATRIZ_RASTREABILIDADE_TEORIA_CODIGO.md](MATRIZ_RASTREABILIDADE_TEORIA_CODIGO.md).
Este documento **não** relata vulnerabilidade explorável com dados institucionais;
detalhes sensíveis, quando houver, vão para documento interno.

---

## 1. Leitura geral

O MVP está **substancialmente mais maduro** do que um protótipo. Ele já
incorpora, de forma correta, vários princípios centrais da Fundamentação:

- **Base institucional imutável e somente leitura** com defesa em profundidade
  (`assertReadOnly`, `readOnlyIntent`, circuit breaker) — FT §2.9/§2.12.
- **Separação detecção × reparo**: o sistema **nunca** escreve na fonte; correções
  são *propostas* (`PlanoCorrecaoCadastral`, "NUNCA aplicada automaticamente") — FT §2.5.
- **Motor de certidão determinístico e puro**, versionado e testável sem banco — FT §2.10/§2.13.
- **Temporalidade** bem tratada no ponto mais crítico: janela móvel de 8 anos
  (vigência) separada do corte de migração (completude), com a regra correta de
  "presença de evidência vale sempre; ausência antes do corte não é afirmável" — FT §2.6.
- **Abstenção** existe como classe `PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES` com
  `podeGerarPrevia:false` — FT §2.10.
- **Minimização/LGPD**: hash+máscara+preview; logs redigidos; testes anti-vazamento — FT §2.12.

As lacunas são majoritariamente de **formalização científica** (transformar
conceitos corretos em estruturas mensuráveis e versionadas) e de **endurecimento
de segurança/operação para além do dev**. Não há, no estado atual, violação das
invariantes absolutas.

---

## 2. Achados por prioridade

### P0 — risco de segurança, integridade ou resultado incorreto

**P0-1 · Segredos placeholder não impedem boot em produção.** *(CORRIGIDO nesta sessão)*
`env.ts` define defaults `trocar-...` para `SESSION_SECRET`, `AUDIT_HASH_SALT`,
`ADMIN_INITIAL_PASSWORD`. A checagem existia só como informação (`/version`,
script `db-setup`), sem impedir a inicialização. Um deploy institucional com
`.env` incompleto subiria com cookie/sessão assináveis por segredo conhecido e
admin com senha padrão.
→ **Entrega:** `assertStartupSecurity()` recusa boot quando `APP_ENV=production`
e há placeholder; em dev apenas alerta. Ver §4.

**P0-2 · Escrita concorrente silenciosa no sql.js.** *(ABERTO)*
`LocalSqlite.persist()` exporta o **arquivo inteiro** a cada gravação. Com CLI de
saneamento e servidor rodando juntos, o último a persistir sobrescreve o outro —
perda silenciosa. Não há lock entre processos (o singleton só protege dentro do
mesmo processo). Já registrado em memória do projeto ([[sqlite-escritor-unico]]).
→ **Ação:** ADR comparando (A) sql.js + lock/fila, (B) better-sqlite3, (C) driver
nativo, (D) schema autorizado no SQL Server; no mínimo, lock de arquivo + recusa
de escrita concorrente. **Requer decisão** (não implementado nesta sessão para não
introduzir risco sem ADR).

### P1 — essencial para avaliação científica e endurecimento

**P1-1 · `trustProxy: true` fixo.** *(CORRIGIDO)* Com trust incondicional, o
`keyGenerator` do rate limit usa `request.ip` derivado de `X-Forwarded-For`,
spoofável → contorno de rate limit e enumeração de CNPJ na rota pública.
→ **Entrega:** `SECURITY_TRUST_PROXY` configurável (default preserva dev). Ver §4.

**P1-2 · CSP desabilitada** (`contentSecurityPolicy:false`). Sem CSP, uma
injeção de conteúdo no front tem superfície maior. → Habilitar CSP compatível com
Vite/React (plano AF-08).

**P1-3 · Rota pública sem rate limit dedicado.** Depende do limite global; com o
trustProxy corrigido melhora, mas ainda convém limite próprio + backoff para a
rota de consulta pública. → Plano AF-09.

**P1-4 · `SQLSERVER_TRUST_SERVER_CERTIFICATE` default `true`.** Aceitável em dev,
inseguro em produção. → Alertar/recusar em produção sem justificativa (plano AF-10).

**P1-5 · Métricas como "contagens soltas".** `SaneamentoMetrica {metric_key,
metric_value}` viola FT §2.3 (dimensão≠regra≠métrica≠indicador≠limiar; denominador
substantivo). *(MITIGADO — modelo de domínio formal entregue; persistência no
plano AF-04.)*

**P1-6 · Regras candidatas × aprovadas inexistente.** `RegraSaneamentoVersionada`
só tem `version`. Sem máquina de estados, autoria (humano/IA), evidências,
contraexemplos, vigência e rollback → não há como conduzir o experimento de IA
assistiva com segregação geração/aprovação (FT §2.8). → Plano AF-05.

**P1-7 · Sessão/CSRF/lockout** precisam de verificação e testes explícitos
(expiração, revogação, cookie flags, CSRF na área autenticada). → Plano AF-11.

### P2 — manutenibilidade, UX, desempenho, ciência de médio prazo

- **P2-1** Modelo temporal explícito (recorded_at / transaction_valid_* /
  valid_* / system_origin / extraction_run_id) no domínio — hoje implícito (FT §2.6).
- **P2-2** Camada de ER experimental (blocking/score/cluster) isolada e **desligada**,
  com métricas de par/cluster e falsas fusões/separações (FT §2.7).
- **P2-3** Contratos de interface para IA assistiva (ErrorDetector, EntityMatcher,
  ExplanationProvider, CalibrationService, AbstentionPolicy) com **baseline
  determinístico + mock**, adapter opcional **off** (FT §2.8).
- **P2-4** Calibração/abstenção estruturadas (score bruto×calibrado, 2 limiares,
  custo assimétrico) para experimentos (FT §2.10).
- **P2-5** Observabilidade de qualidade (distribuição/atualidade/linhagem) e
  modelo de incidente completo sem PII (FT §2.4).
- **P2-6** CNPJ alfanumérico (prazo RFB 31/07/2026) (FT §2.7).
- **P2-7** Idempotência por (execução, item, versão) na camada curada (FT §2.9).
- **P2-8** CI versionado (typecheck/test/secret-scan/sensitive-scan), sem deploy.

### P3 — evolução futura

- Variante experimental inspirada no ZeroDC (pares contrastivos, Isolation Forest,
  clustering, seleção por incerteza+diversidade, votação com empate=abstenção),
  **sem aplicação automática**, só como triagem com evidências (FT §2.8).
- RAG interno para normas/dicionários com controle de acesso e citação (FT §2.12).
- Migração futura da camada curada para schema autorizado no SQL Server (FT §2.9).

---

## 3. Arquitetura: acoplamento, coesão, boundaries

- **Camadas claras**: `routes → services (domain) → repositories → db`. Domínio
  puro e testável (motor de certidão, regras temporais, dicionário de julgamento).
- **Boundary institucional forte**: toda a saída para `etcm` passa por `sqlServer.ts`
  com guarda read-only. Recomenda-se manter *toda* query nova por esse caminho.
- **Persistência local** é o ponto arquitetural frágil (P0-2). A abstração
  `LocalSqlite` é adequada para trocar a implementação depois do ADR.
- **Deriva doc↔código**: baixa e monitorada; a documentação distingue medido ×
  hipótese e mock × real. Esta rodada adiciona a matriz teoria×código como
  artefato de controle dessa deriva.

## 4. Entregas de código desta sessão (P0/P1)

1. **`src/server/config/startupChecks.ts`** — `assertStartupSecurity(env)`:
   em `APP_ENV=production` lança erro listando segredos placeholder
   (`SESSION_SECRET`, `AUDIT_HASH_SALT`, `ADMIN_INITIAL_PASSWORD`) e alerta sobre
   `SQLSERVER_TRUST_SERVER_CERTIFICATE=true`; em dev retorna avisos sem derrubar.
   Também resolve `SECURITY_TRUST_PROXY` para `trustProxy` do Fastify. Wired em
   `app.ts`/`index.ts`. **P0-1 e P1-1.**
2. **`src/server/domain/quality/dataQualityModel.ts`** — modelo formal FT §2.3:
   `ConformidadeCategoria` (CONFORME/NAO_CONFORME/NAO_APLICAVEL/NAO_AVALIAVEL),
   `computeConformidade`, taxa `Qr = nc/na`, `wilsonInterval` (IC), chave de
   estrato (período/origem) e verdito de limiar. Puro, sem persistência (P1-5,
   itens de matriz 2–4). Persistência fica para o plano (AF-04).

Ambas: aditivas, reversíveis, cobertas por teste, sem tocar em regra de negócio
existente, sem escrita em `etcm`, sem novo dado sensível.

## 5. Confirmações de invariantes (pós-sessão)

- ✅ `etcm` permaneceu **somente leitura** (nenhuma query nova; guarda intacta).
- ✅ Nenhuma decisão de IA aplicada automaticamente (não há IA).
- ✅ Nenhum CPF/CNPJ real exposto; nenhum novo dado sensível versionado.
- ✅ Nenhuma regra de negócio alterada (motor de certidão intocado).
- ✅ Testes não desabilitados; suíte permanece verde.
