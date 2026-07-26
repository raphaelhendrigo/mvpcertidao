# HANDOFF — alinhamento do MVP à Fundamentação Teórica

> Documento de troca de agente. **A seção 0 é o ESTADO ATUAL e prevalece sobre
> tudo o que vem depois.** As seções seguintes ficam como histórico e estão
> marcadas como **SUPERADAS** quando o conteúdo já não vale.
> Complementa (não substitui) `docs/HANDOFF_AGENTES.md` e `docs/handoff-codex.md`.

## 0. ESTADO ATUAL (2026-07-26) — a única seção válida para decidir

| Campo | Valor |
|---|---|
| **Branch** | `feat/alinhamento-fundamentacao-tcc` (sem upstream — **nenhum push**) |
| **HEAD** | ver `git log -1`; a rodada de revisão pós-AF-13 acrescentou 6 commits locais |
| **Working tree** | limpo (exceto `Fundamentação Teórica(3).pdf`, agora ignorado) |
| **Suíte** | **35 arquivos / 415 testes** verdes |
| **Build** | `npm run build` exit 0 |
| **preflight / diagnostics** | exit 0 / exit 0 |
| **Banco do MVP** | SQL Server 2022 **Express 16.0.1000.6** (RTM), instância `MVPCERTIDOES`, `localhost,14333`, banco `mvp_certidoes_lab` |
| **Migrations** | `0001_init` + **`0002_harden_runtime_permissions`** aplicadas |
| **Provider ativo** | **`sqljs`** — o corte para SQL Server **não** foi feito |
| **Menor privilégio** | **38/38** regras verificadas com a identidade da aplicação (`npm run appdb:permissoes`) |
| **`etcm`** | remota, **somente leitura**, intocada |

### O que esta rodada corrigiu (tudo verificado, não apenas afirmado)

1. **SQLite era reescrito ao ser "lido".** `close()` chamava `persist()` sempre;
   a migração shadow reescrevia o arquivo de rollback, sem lock. Corrigido com
   `readOnly`, controle `dirty` e **persistência atômica** (tmp + fsync + rename).
2. **Retry duplicava escritas.** `run()` era reexecutado em falha ambígua.
   Separado em leitura (com retry) × escrita (sem retry) × idempotente (com prova)
   × transação (retry da unidade inteira).
3. **Privilégio maior que o documentado.** O `GRANT ... ON SCHEMA::` da `0001`
   deixava o runtime inserir em `audit.schema_migrations` e apagar `dq`/`curated`.
   Migration `0002` reescreve por tabela, com papéis e `DENY`.
4. **Rate limit por usuário não existia** (hook rodava depois do limitador) e o
   **CNPJ alfanumérico não era redigido** em log.
5. **CSP habilitada**, `trustProxy` seguro por padrão, CSRF por Origin/Referer,
   anti-enumeração na rota pública.

### O que NÃO foi feito (e por quê)

| Item | Situação |
|---|---|
| Corte `APP_PERSISTENCE_PROVIDER=sqlserver` | **Bloqueado por desenho**: `sql.js` é síncrono, SQL Server é assíncrono; exige refatorar ~15 consumidores (plano em lotes A–E no `PLANO_...`) |
| CU/GDR do SQL Server | **Não aplicado** — ver `docs/infra/SQL_SERVER_PATCH_HISTORY.md` |
| Rotação de `SESSION_SECRET` / `AUDIT_HASH_SALT` / senha do admin | **Mecanismo pronto** (ADR-021 + `npm run admin:senha`); execução **exige decisão do autor** |
| Equivalência da migração além de contagem | Parcial — ver `REVISAO_POS_AF13.md` §D4 |

### Leia primeiro

1. `docs/REVISAO_POS_AF13.md` — o que foi confirmado × divergente × não reproduzido
2. `docs/seguranca/INCIDENTE_EMPACOTAMENTO_2026_07_25.md`
3. `docs/adr/ADR-020-...` (persistência) e `docs/adr/ADR-021-...` (pseudonimização)
4. `docs/infra/SQL_SERVER_LOCAL_CONFIGURACAO.md` e `..._RUNBOOK.md`

---

## ⚠️ SEÇÕES ABAIXO: HISTÓRICO

O que segue registra rodadas anteriores. Onde houver conflito, **vale a seção 0**.

---

## ADDENDUM 2026-07-25 — AF-13 executada: SQL Server local instalado e integrado

> Este addendum **substitui** o de 2026-07-24 no que diz respeito ao estado da
> instalação (que naquele momento estava bloqueada por elevação).

**O que existe agora, verificado:**
- **SQL Server 2022 Express `16.0.1000.6`**, instância **`MVPCERTIDOES`**, porta
  **14333** fixa, Named Pipes/Browser **off**, **sem** regra de firewall,
  `max server memory = 4096 MB`, collation **`Latin1_General_CI_AI`**.
- Banco **`mvp_certidoes_lab`** (`SIMPLE`, compat 160, AUTO_CLOSE/SHRINK off,
  Query Store on), schemas `app/dq/stage/curated/audit`, **dono = `sa`** (desabilitado).
- **Migration `0001_init`** aplicada (16 tabelas) por runner próprio com
  **checksum, histórico, transação, idempotência** e guardas anti-`etcm`.
- **4.575 linhas** migradas do `data/app.sqlite` para o SQL Server, **validadas
  por contagem**. O SQLite **não foi apagado** — é o rollback.
- **Menor privilégio verificado empiricamente**: a identidade da aplicação
  (processo não elevado) **não é sysadmin nem db_owner**; `UPDATE`/`DELETE` em
  `audit`, DDL, `CREATE DATABASE`, `BACKUP` e `sp_configure` são **negados**.
- **P0-2 eliminado (AF-13b):** lock de escrita entre processos no sql.js,
  demonstrado com **dois processos reais** (o segundo é recusado, exit 42).
- `preflight` e `diagnostics` agora testam **separadamente** `etcm` (somente
  leitura) e o banco gravável do MVP (versão, instância/banco esperados,
  identidade, migrations). Ambos **exit 0**.

**Achado de segurança (importante):** o Setup do SQL Server provisionou a conta
instaladora como membro **DIRETO** de `sysadmin`, o que **anulava** a separação
pretendida por UAC — a aplicação teria rodado como sysadmin. Corrigido por
`scripts/infra/harden-mvpcertidoes.ps1`, que remove o membro direto **por último**,
com verificação antes/depois e **rollback automático** para não deixar a instância
sem administrador (`sa` está desabilitado).

**O que NÃO mudou:** `APP_PERSISTENCE_PROVIDER` continua **`sqljs`**. O corte é
**shadow**. O bloqueio real não é infraestrutura, é **impedância síncrono ×
assíncrono**: os ~15 consumidores usam `sql.js` de forma síncrona e precisam ser
convertidos para `await` antes de ativar o provider SQL Server.

**Verificação:** `npm run check` **30 arquivos / 333 testes** OK · `npm run build`
exit 0 · `preflight` exit 0 · `diagnostics` exit 0 · **nenhuma escrita em `etcm`**
· **nenhum dado sensível exposto** · **nenhum push**.

**Ler primeiro:** `docs/adr/ADR-020-persistencia-sql-server-local.md`,
`docs/infra/SQL_SERVER_LOCAL_CONFIGURACAO.md`, `docs/infra/SQL_SERVER_LOCAL_RUNBOOK.md`,
`src/server/db/appDb/`.

---

## ADDENDUM 2026-07-24 (tarde) — AF-13: persistência própria (SQL Server local) *(histórico)*

- **Commits locais (sem push):** `9c64f4b` (alinhamento AF-01/AF-02 + docs — o
  checkpoint autorizado) e o commit da groundwork de AF-13 (guardas + docs infra).
- **Decisão (ADR-020, atualizada):** banco gravável próprio = **SQL Server 2022
  Express** (grátis, legal em produção; escolha do autor p/ evitar risco de
  licenciamento numa estação), **autenticação Windows** integrada, instância
  `MVPCERTIDOES`, banco `mvp_certidoes_lab`, host **`WKS-RAMON`** (confirmado pelo
  autor). `etcm` permanece remota e **somente leitura**.
- **⚠️ Instalação executada pelo AUTOR (não pelo agente).** O autor tem admin,
  mas o processo do agente é **não-elevado** e a **UAC está ativa** ⇒ o instalador
  machine-wide exige elevação interativa. Pacote pronto: `ConfigurationFile.ini`
  (scratchpad, fora do Git), sequência exata de comandos elevados (ODBC 18 →
  mídia Express → `setup.exe /ConfigurationFile` → porta 14333 → restart) em
  `docs/infra/SQL_SERVER_LOCAL_PLANO_INSTALACAO.md §4`, e
  `scripts/sql/appdb-provision.sql` (DB+schemas+login Windows do app, menor
  privilégio). **Após o autor instalar, o agente conecta em `localhost,14333` e
  provisiona + faz o corte shadow** (`APP_PERSISTENCE_PROVIDER=sqlserver`).
- **Entregue (aditivo, sem servidor):** ADR-020; `docs/infra/SQL_SERVER_LOCAL_*`
  (inventário, plano+config.ini, configuração, backup/restore, runbook, rollback);
  `src/server/db/appDb/etcmGuard.ts` + `persistenceProvider.ts` (provider default
  `sqljs`, guardas anti-`etcm`, asserção de startup, contrato assíncrono alvo);
  env `APP_PERSISTENCE_PROVIDER` + `APP_DB_*`; relato em `diagnostics.ts`. **+15 testes.**
- **Achado técnico:** sql.js é **síncrono**, SQL Server é **assíncrono** ⇒ o corte
  exige refatorar consumidores (não é drop-in) → corte **shadow** (Fase 11).
- **Verificação:** `npm run check` **26 arquivos / 257 testes** OK; `npm run build`
  exit 0. Sem CNPJ/CPF real; sem segredo; **nenhuma escrita em `etcm`**; **nenhum push**.
- **Próximo passo:** (1) prover **host não produtivo + admin** e instalar conforme
  `docs/infra/SQL_SERVER_LOCAL_PLANO_INSTALACAO.md`; (2) **AF-13b** — lock interino
  do sql.js; (3) migration com guarda anti-`etcm` + migração de dados + corte shadow.
- **Ler primeiro (AF-13):** `docs/adr/ADR-020-persistencia-sql-server-local.md`,
  `docs/infra/SQL_SERVER_LOCAL_INVENTARIO_VM.md`, `src/server/db/appDb/*`.

## 2. Objetivo da rodada
Analisar o projeto à luz da Fundamentação Teórica (3) — cap. 2, 49 p. — e:
diagnosticar lacunas teoria×código, priorizá-las, planejar entregas incrementais
e implementar ao menos uma entrega P0/P1 com testes, **preservando o
funcionamento atual e todas as invariantes** (etcm read-only, sem IA automática,
sem dado sensível novo).

## 3. Diagnóstico resumido
O MVP já implementa corretamente vários pilares da FT: base institucional
**somente leitura** com defesa em profundidade (`assertReadOnly`), **separação
detecção×reparo** (nunca escreve na fonte), **motor de certidão determinístico e
puro**, **temporalidade** correta (janela móvel de 8 anos × corte de migração),
**abstenção** (`PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES`) e **minimização/LGPD**
(hash+máscara+preview, logs redigidos). As lacunas são de **formalização
científica** (métricas como "contagens soltas", sem regras candidatas×aprovadas,
sem calibração/ER experimental) e de **endurecimento de segurança para produção**
(segredos placeholder, `trustProxy` fixo, CSP off) e **persistência concorrente**
(sql.js). Detalhe em `docs/DIAGNOSTICO_ALINHAMENTO_FUNDAMENTACAO.md`.

## 4. Tarefas concluídas
- Leitura integral da Fundamentação Teórica (extraída via PyMuPDF local; 49 p.).
- Baseline reproduzível (Fase 0): 219 testes OK, typecheck OK, scans de segredo/PII.
- **Fase 1** — `docs/MATRIZ_RASTREABILIDADE_TEORIA_CODIGO.md` (37 princípios, aderência IMP/PAR/AUS).
- **Fase 2** — `docs/DIAGNOSTICO_ALINHAMENTO_FUNDAMENTACAO.md` (achados P0–P3).
- **Fase 3** — `docs/PLANO_ALINHAMENTO_FUNDAMENTACAO.md` (AF-01…AF-18, incremental).
- **Entrega P0 (AF-01)** — guarda de startup (falha segura com segredos placeholder + `trustProxy` configurável) + testes.
- **Entrega P1 (AF-02)** — modelo formal de métrica de qualidade (Qr, 4 categorias, cobertura, Wilson CI, limiar) + testes.
- `docs/STATUS_ALINHAMENTO_FUNDAMENTACAO.json` e este handoff.

## 5. Tarefas em andamento
- Documentação acadêmica (Fase 17): matriz/diagnóstico/plano criados; falta
  integrar resultados ao `TCC_PROBLEMA_METODO_RESULTADOS.md` e `DIARIO_TECNICO`.

## 6. Tarefas não iniciadas (próximas rodadas — ver plano)
AF-03 (catálogo de dimensões), AF-04 (persistência de métricas), AF-05 (regras
candidatas×aprovadas), AF-06 (tri-estado EMITIR/NÃO_EMITIR/ABSTER), AF-07
(temporal explícito), AF-08 (CSP), AF-09 (rate limit rota pública), AF-10
(endurecer conexão SQL prod), AF-11 (sessão/CSRF/lockout), AF-12 (incidente),
**AF-13 (ADR persistência — REQUER DECISÃO)**, AF-14 (ER experimental), AF-15
(contratos de IA assistiva), AF-16 (calibração), AF-17 (CI), AF-18 (CNPJ alfanumérico).

## 7. Arquivos criados
- `docs/MATRIZ_RASTREABILIDADE_TEORIA_CODIGO.md`
- `docs/DIAGNOSTICO_ALINHAMENTO_FUNDAMENTACAO.md`
- `docs/PLANO_ALINHAMENTO_FUNDAMENTACAO.md`
- `docs/STATUS_ALINHAMENTO_FUNDAMENTACAO.json`
- `docs/HANDOFF_OPUS5_TO_SOL56.md` (este)
- `src/server/config/startupChecks.ts` + `startupChecks.test.ts`
- `src/server/domain/quality/dataQualityModel.ts` + `dataQualityModel.test.ts`

## 8. Arquivos modificados
- `src/server/config/env.ts` — nova var `SECURITY_TRUST_PROXY`.
- `src/server/app.ts` — chama `assertStartupSecurity(env)` e usa `resolveTrustProxy(...)` no `trustProxy`.
- `.env.example` — documenta `SECURITY_TRUST_PROXY` e a política de falha segura em produção.

## 9. Migrations / scripts / rotas
- **Migrations:** nenhuma nova (entregas são de domínio puro/config; persistência do modelo de métrica = AF-04).
- **Scripts:** nenhum novo.
- **Rotas:** nenhuma nova. Comportamento HTTP inalterado exceto `trustProxy` agora vir de env (default `true` preserva o anterior).

## 10. Decisões
- Entregar duas mudanças **aditivas e reversíveis** (guarda de startup + modelo
  de métrica) em vez de tocar persistência (P0-2/AF-13), que exige ADR e decisão
  do autor. Motivo: preservar funcionamento e invariantes; não introduzir risco.
- `trustProxy` mantém default `true` para não quebrar o dev; produção deve fixar
  hops/IPs.

## 11. Riscos
- **P0-2 (aberto):** escrita concorrente silenciosa no sql.js (CLI + servidor).
  Não mitigado nesta rodada (aguarda ADR AF-13). Mitigação operacional atual:
  não rodar CLI de saneamento e servidor simultaneamente ([[sqlite-escritor-unico]]).
- CSP ainda desabilitada (AF-08).

## 12. Testes executados
- `npm run check` (tsc servidor + tsc cliente + vitest): **exit 0** — **24 arquivos / 242 testes** (era 22/219; +23 dos novos módulos).
- `npx tsc -p tsconfig.server.json --noEmit`: exit 0.
- `npm run build`: ver §21.

## 13. Testes não executados
- `npm run preflight` / `npm run diagnostics` (dependem de conexão SQL Server real; ambiente sem base — não executados por decisão).

## 14. Falhas
- Nenhuma. PDF exigiu instalar PyMuPDF localmente (scratchpad) para extração; sem impacto no repositório.

## 15. Resultado do build
Ver §21 (executado ao fim da rodada).

## 16. Resultado de segurança
- `.env` fora do git (confirmado); nenhum segredo versionado.
- Guarda `assertReadOnly` na camada SQL Server intacta; **nenhuma query nova**.
- Sem CNPJ/CPF real em código não-teste (fixtures são sintéticas + testes anti-vazamento).
- **P0 corrigido:** produção não sobe com segredos placeholder.

## 17. Pendências institucionais (BLQ — não inventadas)
Persistência local/schema SQL Server autorizado (AF-13); fundamentação normativa
do corte de migração e da janela de 8 anos; autorização definitiva da validação
RFB; modalidade/alcance exatos da certidão. (Ver `docs/pendencias-regra-negocio.md`.)

## 18. Próximo passo exato
1. Decidir a alternativa de persistência (AF-13) → então implementar lock/fila.
2. Implementar AF-03 (catálogo de dimensões) e AF-04 (persistir `MedidaQualidade`
   em `quality_measurements`), ligando o modelo formal ao pipeline de saneamento.

## 19. Comando exato para continuar
```powershell
cd C:\Users\20386\certidao\mvp-certidoes-etcm
git checkout feat/alinhamento-fundamentacao-tcc
npm run check   # deve ficar verde: 24 arquivos / 242 testes
# ler docs/PLANO_ALINHAMENTO_FUNDAMENTACAO.md e seguir AF-03/AF-04 (ou AF-13 se houver decisão do autor)
```

## 20. Arquivos que o próximo agente deve ler primeiro
1. `docs/MATRIZ_RASTREABILIDADE_TEORIA_CODIGO.md`
2. `docs/DIAGNOSTICO_ALINHAMENTO_FUNDAMENTACAO.md`
3. `docs/PLANO_ALINHAMENTO_FUNDAMENTACAO.md`
4. `src/server/domain/quality/dataQualityModel.ts`
5. `src/server/config/startupChecks.ts`
6. `src/server/db/sqlite.ts` (para AF-13) e `src/server/domain/saneamento/saneamentoTypes.ts`

## 21. Diff relevante ainda não commitado
```
 M .env.example              (+9)
 M src/server/app.ts         (+10 −1)  guarda de startup + trustProxy via env
 M src/server/config/env.ts  (+6)      SECURITY_TRUST_PROXY
 ?? src/server/config/startupChecks.ts (+ .test.ts)
 ?? src/server/domain/quality/dataQualityModel.ts (+ .test.ts)
 ?? docs/MATRIZ_..., DIAGNOSTICO_..., PLANO_..., STATUS_....json, este handoff
```
Build (`npm run build`): **executado ao fim da rodada — registrar resultado no
commit**. Nada foi commitado nem enviado ao remoto (aguarda autorização).

## 22. Confirmação — etcm somente leitura
✅ Nenhuma escrita em `etcm`. Nenhuma query SQL Server nova. Guarda read-only intacta.

## 23. Confirmação — dados sensíveis
✅ Nenhum CPF/CNPJ real exposto ou versionado. Nenhum novo dado sensível. Fixtures
de teste são sintéticas; testes anti-vazamento continuam verdes.

## 24. Observações para o TCC
- A matriz teoria×código é insumo direto para a seção de método/resultados: mostra,
  princípio a princípio, o que está IMP/PAR/AUS, com evidência no código.
- O modelo formal `dataQualityModel.ts` operacionaliza a Eq. 1 da FT (Qr=nc/na)
  preservando as 4 categorias e reportando IC de Wilson e cobertura — exatamente
  o que a FT §2.3 exige de uma métrica bem definida. É o embrião reprodutível das
  medições de qualidade do experimento.
- A guarda de startup materializa o guardrail "produção falha ao iniciar com
  segredo placeholder" (FT §2.12) — item citável na análise de segurança.

---
### Nota de protocolo
O prompt desta rodada pediu handoff para "ChatGPT 5.6 Sol". O fluxo histórico do
projeto ([[fluxo-handoff-codex]]) usava `docs/handoff-codex.md` + `PROMPT_CODEX.md`.
Este documento adiciona o handoff pedido **sem** remover os anteriores; se o
próximo agente for o Codex, `docs/handoff-codex.md` segue válido.
