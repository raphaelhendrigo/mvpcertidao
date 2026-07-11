# 08 — Plano de implantacao em producao

Fases incrementais; cada fase so inicia com a anterior aceita. Rollback sempre disponivel porque nenhuma fase altera a base `etcm`.

## Fase 0 — Diagnostico somente leitura (CONCLUIDA nesta entrega)

- Objetivo: conhecer qualidade cadastral e trilha processual sem escrever nada.
- Entrada: base clonada `etcm` (leitura), SQLs 01-15, `saneamento:profile`.
- Saida: relatorio de profiling em `data/saneamento/reports/`, doc 00.
- Responsaveis: autor (Raphael).
- Criterio de aceite: profiling roda sem erro em mock e em dry-run real capado.
- Riscos: carga de leitura na replica -> mitigado com TOP/batch/timeout.
- Rollback: nenhum necessario (só leitura).

## Fase 1 — SQLite local de saneamento (CONCLUIDA nesta entrega)

- Objetivo: materializar camada curada local versionada por run.
- Entrada: `saneamento:run` (mock/dry-run/real capado).
- Saida: tabelas `saneamento_*` populadas; export mascarado; relatorio executivo.
- Responsaveis: autor.
- Criterio de aceite: criterios 1-17 do prompt de missao (`npm run check`/`build` verdes; sem CNPJ em claro; sem escrita em etcm).
- Riscos: volume no sql.js -> `SANEAMENTO_MAX_ROWS`; dados estagnados -> carimbo de run.
- Rollback: `DELETE` por `run_id` ou apagar `data/app.sqlite` (regenera via migrations).

## Fase 2 — Validacao com amostra real

- Objetivo: medir FP/FN com CP/UTPA (doc 07).
- Entrada: export mascarado + acesso proprio dos validadores ao eTCM.
- Saida: `saneamento_feedback_validacao` preenchida + relatorio de aprendizado.
- Responsaveis: Ramon (CP), Marcelo (UTPA), autor.
- Criterio de aceite: metas do doc 07 (FN zero nos candidatos a automacao).
- Riscos: disponibilidade dos validadores; amostra pequena -> estratificar.
- Rollback: descartar run e recalibrar regras (bump de versao).

## Fase 3 — Banco/schema paralelo na replica

- Objetivo: dar escala e compartilhamento a camada curada.
- Entrada: autorizacao formal DBA/NTI (docs 06/10), login de escrita restrito, `SANEAMENTO_SQLSERVER_DATABASE` configurado.
- Saida: `certidoes_saneamento.*` carregado a partir de run validado.
- Responsaveis: DBA/NTI + autor.
- Criterio de aceite: carga 1:1 auditada; nenhum privilegio em `etcm`; indices aprovados.
- Riscos: refresh da replica destruir o schema -> definir com DBA (banco separado sobrevive a restore de `etcm`).
- Rollback: DROP do banco paralelo (nao afeta nada mais).

## Fase 4 — MVP consultando camada curada

- Objetivo: certidao publica responde primeiro pela camada curada.
- Entrada: `ENABLE_SANEAMENTO_LAYER=true` (+ `SANEAMENTO_SOURCE`).
- Saida: respostas com `origemConsulta: saneamento|direta|mock`, `saneamentoRunId`, fallback registrado.
- Responsaveis: autor; homologacao CP.
- Criterio de aceite: divergencia saneado vs direto < limiar acordado em shadow test; fallback funcional.
- Riscos: camada defasada -> exibir carimbo do run; fallback automatico cobre ausencia.
- Rollback: desligar a flag (comportamento identico ao atual).

## Fase 5 — Homologacao CP/NTI/DBA

- Objetivo: aceite institucional formal (regras, LGPD, infra).
- Saida: ata/registro de homologacao; ajustes finais.
- Criterio de aceite: assinatura das tres areas.

## Fase 6 — Piloto controlado

- Objetivo: uso assistido pela UTPA em casos reais, com dupla checagem eTCM.
- Saida: metricas de uso/erro; feedback continuo.
- Criterio de aceite: N semanas sem falso negativo; tempo de atendimento reduzido.
- Rollback: voltar ao fluxo manual (MVP continua como apoio).

## Fase 7 — Producao monitorada

- Objetivo: operacao regular com monitoramento (metricas por run, alertas de fallback, auditoria).
- Criterio de aceite: SLO de disponibilidade e divergencia; revisao mensal de metricas.

## Fase 8 — Revisao periodica de regras

- Objetivo: ciclo trimestral: relatorio de aprendizado -> proposta de regra -> homologacao CP -> bump de versao -> novo run.
- Rollback: versoes de regra sao imutaveis; sempre e possivel reprocessar com versao anterior.
