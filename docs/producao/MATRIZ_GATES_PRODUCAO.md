# Matriz de gates de produção — PRD-01 a PRD-35

> **Regra única.** Um gate só é **APROVADO** com evidência **desta rodada**.
> "Implementado", "documentado" ou "passou antes" não equivalem a aprovado hoje.
>
> Estados: `APROVADO` · `REPROVADO` · `BLOQUEADO EXTERNO` · `NÃO EXECUTADO` ·
> `NÃO APLICÁVEL` (com justificativa).

Rodada: **2026-09-18/19** · HEAD `12e815e` → `5ab3b6c` (13 commits) · alvo: **Release A**
(aplicação de curadoria em produção lendo a réplica).

Evidência detalhada em [`BASELINE_PRODUCAO.md`](BASELINE_PRODUCAO.md).

Atualização **2026-09-23** (HEAD `8743adb` + commits desta rodada): PRD-03, PRD-04 e PRD-18 remedidos; ver [`PRD03_MIGRACAO_DE_DADOS.md`](PRD03_MIGRACAO_DE_DADOS.md) e [`RELEASE_8081.md`](RELEASE_8081.md).

Atualização técnica **2026-10-06**, exclusiva do piloto 8099, código/release `a655a1ef552e`: [relatório da consolidação](../continuidade/RESULTADOS_20261006.md). As classificações históricas de produção abaixo não são aceites desta nova rodada. Nenhum aceite humano ou institucional foi alterado.

| Gate relacionado | Evidência atual no piloto | Limite |
|---|---|---|
| PRD-01 / P16 | quatro tsc, 1.438 testes/88 arquivos, lints; npm ci/build isolados, saída 0 | prova da release piloto |
| PRD-04 | checksums anteriores; somente 0011 aplicada após backup | banco vazio/upgrade geral não reexecutados |
| PRD-05 / P05/P18 | 13 provas SQL com rollback; checkpoint real 20→206 e reentrada sem duplicação | sem queda forçada do SQL |
| PRD-06 / P22 | snapshot READ_ONLY; EXCEPT bidirecional sete tabelas/4.164 linhas/zero diferenças | fonte congelada |
| PRD-09 / P20 | processo rebaixado; piloto_runtime sem CONTROL/db_owner e sem leitura lab | conexão fora impersonação ainda lê lab; conta dedicada pendente |
| PRD-11/15 / P04 | testes de rotas, máscaras/perfis; endpoints reais anônimos 401 | pessoas reais e navegação autenticada não ensaiadas |
| PRD-17/33 | SHA remoto, build separado, manifesto 164 arquivos, SBOM; smoke 14/14 | nenhum deploy/reversão de produção |
| PRD-18 | backup SQL atual COPY_ONLY/CHECKSUM/VERIFYONLY; hashes do pareado anterior conferidos | sem restore vivo nem captura pareada nova |
| PRD-26/27 / P17 | amostra 15, dois estratos, rótulos vazios; resultados não conferidos | precisão/recall/F1 e CP pendentes |
| PRD-31 | código e documentação enviados normalmente à branch autorizada | CI/revisão por pares/PR aprovado não declarados |

---

## Resumo

| Estado | Quantidade |
|---|---|
| APROVADO | 5 |
| REPROVADO | 4 |
| BLOQUEADO EXTERNO | 14 |
| NÃO EXECUTADO | 12 |
| **Total** | **35** |

**Nenhum gate G0 pode ser declarado aprovado por antecipação.** A classificação
resultante está no fim deste arquivo.

---

## Código e dados

| ID | Crit. | Requisito | Estado | Evidência / o que falta |
|---|---|---|---|---|
| **PRD-01** | G0 | Suíte, lint, typecheck e build reproduzíveis e verdes | **APROVADO** | `npm run check` exit 0 (**77 arquivos / 1.259 testes**, inclui os três `tsc`); `npm run build` exit 0; `lint:bom` **414** OK; `lint:ps1` 7 OK. Baseline reproduzido no início (69/1.092) e reexecutado ao fim |
| **PRD-02** | G0 | Zero consumidor síncrono e corte SQL Server completo | **APROVADO na parte de CÓDIGO** | Os **nove** consumidores convertidos: forma **9→0**, dialeto **7→0**, verificado pela varredura do código, não por contagem. `npm run corte:dialeto` **32/32** roda o mesmo código contra os dois motores e compara. **O corte continua bloqueado** — pela terceira dimensão, operacional (ver PRD-03) |
| **PRD-03** | G0 | Migração sql.js→SQL Server ensaiada, reconciliada e reversível | **BLOQUEADO EXTERNO** | Ferramenta pronta e provada em **laboratório** (2026-09-23): módulo 83/83, ensaio sintético 37/37, dry-run na origem viva sem escrita (medido), carga do **snapshot real** em banco de ensaio reconciliada **14/14** por contagem e hash. **Migração real não executada**: falta destino autorizado, janela, conta dedicada (B-01), aceites e regra para `curadoria_provisionamento*`. Não há migração reversa. Ver [`PRD03_MIGRACAO_DE_DADOS.md`](PRD03_MIGRACAO_DE_DADOS.md) |
| **PRD-04** | G0 | Migrações forward testadas em banco vazio e populado | **APROVADO** | `npm run appdb:trajetorias` **6/6** em 2026-09-23, **incluindo a `0009`**. Cobre instalação nova, reentrada, upgrade 0002→0009 e comparação de **355** colunas |
| **PRD-05** | G0 | Concorrência, idempotência e `rowversion` validadas no SQL Server | **APROVADO** | `npm run curadoria:verificar` **46/46** contra o SQL Server real, reexecutado após o upgrade |
| **PRD-06** | G0 | Nenhuma escrita possível na réplica/e-TCM | **APROVADO** | Nenhuma conexão de escrita à `etcm` nesta rodada; `SQLSERVER_READONLY` intacto; guardas `etcmGuard` cobertas por teste; diff não toca `pjCertidaoService.ts` |
| **PRD-07** | G0 | Detector real com checkpoint, cobertura, snapshot e retomada | **BLOQUEADO EXTERNO** | Job implementado e coberto por teste, mas **não lê a réplica real**. Bloqueios B-02/B-03/B-04 |
| **PRD-08** | G0 | Publicação/reabertura com integridade e trilha verificadas | **NÃO EXECUTADO** | Verificado contra o SQL Server em `curadoria:verificar` 46/46, mas com **fonte sintética**. Sobre fonte real depende de B-02/B-04 |

## Identidade e segurança

| ID | Crit. | Requisito | Estado | Evidência / o que falta |
|---|---|---|---|---|
| **PRD-09** | G0 | Runtime dedicado não privilegiado e matriz de permissões aprovada | **BLOQUEADO EXTERNO** | **B-01**, decidido pelo autor nesta rodada: **não mexer** na política da instância. Entregue `MATRIZ_IDENTIDADES_E_PERMISSOES.md` + três scripts em `scripts/dba/`. `appdb:permissoes` recusou corretamente sob token elevado |
| **PRD-10** | G0 | *Source reader* separado e somente leitura | **BLOQUEADO EXTERNO** | B-02. `leitorFonte` já recusa identidade sysadmin/db_owner, mas a conta não existe |
| **PRD-11** | G0 | Testes positivos/negativos de RBAC e segregação | **NÃO EXECUTADO** | Cobertura de segregação na suíte e em `curadoria:verificar`; a prova **no banco, por identidade**, depende de B-01. Script pronto: `scripts/dba/03_verificar_identidades.sql`, com **seis testes negativos** |
| **PRD-12** | G0 | Gestão de segredos e TLS aprovadas | **NÃO EXECUTADO** | `.env` gitignorado e sem segredo versionado (verificado). Cofre institucional, TLS de borda e rotação **não definidos** |
| **PRD-13** | G0 | Nenhum achado crítico/alto explorável aberto | **APROVADO com ressalva** | Baseline tinha **9 altas**; hoje **0 altas, 0 críticas**. Restam **2 moderadas** (`exceljs`/`uuid`) cujo "fix" é downgrade de major — risco aceito e rastreado. Ressalva: não houve SAST nem DAST |
| **PRD-14** | G1 | Matriz ASVS aplicável revisada | **NÃO EXECUTADO** | — |
| **PRD-15** | G0 | Logs, exportações e telas sem vazamento sensível | **REPROVADO** | A redação de CNPJ/CPF/e-mail/senha funciona e foi ampliada para dentro de `Error`. Mas o `stack` passou a ir ao arquivo de log, e **não há política de retenção nem de acesso** a `logs/app.log`. Falta revisão de exportações e telas |

## Operação

| ID | Crit. | Requisito | Estado | Evidência / o que falta |
|---|---|---|---|---|
| **PRD-16** | G0 | Deploy reproduzível em staging equivalente | **NÃO EXECUTADO** | Não há staging equivalente definido |
| **PRD-17** | G0 | Smoke test pós-deploy e rollback ensaiados | **NÃO EXECUTADO** | — |
| **PRD-18** | G0 | Backup e restauração integral testados | **REPROVADO** | `npm run curadoria:recuperacao` **8/8** em 2026-09-23 sobre o banco de ensaio carregado com o snapshot real — backup `COPY_ONLY`, restauração em cópia e conferência. Mas `data/app.sqlite`, que hoje guarda a persistência real, **continua sem ensaio de restauração** |
| **PRD-19** | G0 | RPO/RTO definidos e aceitos | **BLOQUEADO EXTERNO** | Decisão institucional |
| **PRD-20** | G0 | Health/readiness, métricas e alertas integrados | **REPROVADO** | `/health`, `/health/db` e `/health/local-db` existem — e `/health/local-db` passou a declarar `provider` e `alvo`. Mas **não há readiness distinta de liveness**, nem métricas, nem alertas, nem plataforma de monitoramento definida |
| **PRD-21** | G1 | Carga, pico e soak dentro dos limites aceitos | **NÃO EXECUTADO** | — |
| **PRD-22** | G0 | Runbooks e escala de suporte aprovados | **NÃO EXECUTADO** | Três runbooks existem (`RUNBOOK_DETECTOR_E_RECUPERACAO`, `_PROVISIONAMENTO`, `_PUBLICACAO_E_REABERTURA`); **nenhum homologado**, e a escala de suporte não existe |
| **PRD-23** | G0 | Plano de incidente e indisponibilidade da fonte aprovado | **NÃO EXECUTADO** | — |

## Pessoas e governança

| ID | Crit. | Requisito | Estado | Evidência / o que falta |
|---|---|---|---|---|
| **PRD-24** | G0 | Piloto sintético com dois servidores e adjudicador | **BLOQUEADO EXTERNO** | **B-05.** Material pronto em `docs/curadoria/piloto/`; a sessão **não aconteceu** |
| **PRD-25** | G0 | P17 sem ressalva | **BLOQUEADO EXTERNO** | B-05. P17 segue *"APROVADO com ressalva"*: falta a sessão manual simultânea por duas pessoas |
| **PRD-26** | G0 | Piloto na réplica e amostra-ouro inicial | **BLOQUEADO EXTERNO** | B-02/B-03/B-04/B-06 |
| **PRD-27** | G0 | CP homologa fluxos, taxonomia e manuais | **BLOQUEADO EXTERNO** | B-07. `MATRIZ_DECISOES_CP.md` com D-01 a D-10, **nenhuma homologada** |
| **PRD-28** | G0 | DBA homologa schema, contas, carga, backup e restauração | **BLOQUEADO EXTERNO** | B-01/B-02/B-04. Pacote pronto: `PACOTE_DBA_NTI_REPLICA.md` |
| **PRD-29** | G0 | NTI homologa rede, runtime, TLS, monitoramento e implantação | **BLOQUEADO EXTERNO** | B-03 |
| **PRD-30** | G0 | Dono do sistema aprova go-live, janela e rollback | **BLOQUEADO EXTERNO** | Depende de todos os anteriores |

## Repositório e release

| ID | Crit. | Requisito | Estado | Evidência / o que falta |
|---|---|---|---|---|
| **PRD-31** | G0 | Branch publicada com revisão por pares e CI verde | **BLOQUEADO EXTERNO** | **Nada foi publicado.** Publicação depende de autorização expressa do autor. **Não há CI configurada** no repositório |
| **PRD-32** | G0 | PR aprovado sem achado bloqueador | **BLOQUEADO EXTERNO** | Descrição pronta em `DESCRICAO_PR_CURADORIA.md`; PR não aberto |
| **PRD-33** | G0 | Artefato de release imutável, manifesto, checksum e SBOM | **REPROVADO** | `npm run build` produz `dist/`, mas não há artefato versionado, manifesto, checksum nem **SBOM** |
| **PRD-34** | G0 | Versão e release notes aprovadas | **NÃO EXECUTADO** | `package.json` em `0.1.0` desde o início; sem release notes |
| **PRD-35** | G0 | Reunião formal de go/no-go registra decisão e responsáveis | **NÃO EXECUTADO** | — |

---

## Gates G0 que dependem apenas de trabalho técnico (não de terceiros)

Ordenados por valor para a próxima rodada:

1. **PRD-03** — ferramenta pronta e provada em laboratório (2026-09-23). Falta
   a migração **real**: destino autorizado, janela, conta dedicada (B-01),
   aceites e regra para `curadoria_provisionamento*`.
2. **PRD-20** — readiness distinta de liveness, métricas e alertas.
3. **PRD-33** — SBOM, manifesto e checksum no build.
4. **PRD-15** — retenção e controle de acesso de `logs/app.log`.
5. **PRD-18** — ensaio de restauração que inclua `data/app.sqlite`.
6. ~~**Typecheck de `scripts/`**~~ — **feito**: os 13 erros foram corrigidos e
   `check:scripts` faz parte de `npm run check`.

## Gates que dependem de decisão do autor

- **B-01 / PRD-09** — **decidido nesta rodada:** não mexer na política da
  instância; o pacote vai ao DBA. Os quatro gates dependentes seguem bloqueados.
- **PRD-31/32** — autorizar publicação da branch e abertura de PR.

---

## Classificação

Com **6 gates G0 REPROVADOS**, **12 NÃO EXECUTADOS** e **13 BLOQUEADOS
EXTERNOS**, a Release A não é candidata a go-live.

> ### PRONTO PARA PILOTO SINTÉTICO
>
> O laboratório sustenta o treinamento dos dois servidores da CP na fila
> sintética: a suíte, o build, os três typechecks, as trajetórias de migração e
> a integração no SQL Server foram **reproduzidos nesta rodada**, e a superfície
> HTTP não tem mais vulnerabilidade alta conhecida.
>
> **A rodada não avançou para "piloto controlado na réplica"** porque a fonte
> real continua inacessível (B-02/B-03/B-04), e **não pode avançar para
> go-live** porque o corte de persistência segue bloqueado.
>
> O que mudou é a **natureza** do bloqueio do corte. Ele deixou de ser "falta
> converter código" — os nove consumidores foram convertidos e verificados
> contra os dois motores — e passou a ser **"falta migrar o dado e verificar a
> conta"**. É um bloqueio operacional, não mais de engenharia, e está registrado
> no próprio código (`PRECONDICOES_OPERACIONAIS_PENDENTES`), onde bloqueia o
> startup em vez de depender de alguém lembrar.
