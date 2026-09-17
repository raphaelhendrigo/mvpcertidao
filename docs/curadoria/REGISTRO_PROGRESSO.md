# Registro de progresso — saneamento assistido

Uma linha por passo verificável. Curto de propósito: o estado consolidado está em
`CONTINUIDADE_SANEAMENTO_ASSISTIDO.md`.

| Data | Passo | Resultado verificado |
|---|---|---|
| 2026-09-17 | Investigação do checkout | HEAD `4182966` idêntico à referência; árvore limpa; sem `AGENTS.md`/`CLAUDE.md` |
| 2026-09-17 | Baseline de testes | `npm run check` = 50 arquivos / 633 testes / exit 0 |
| 2026-09-17 | Diagnóstico registrado | 5 achados (A–E) + matriz de 14 requisitos |
| 2026-09-17 | Plano registrado | 7 fatias, com dependências e bloqueios declarados |
| 2026-09-17 | Branch de trabalho | `feat/saneamento-assistido-curadoria` a partir de `4182966` |
| 2026-09-17 | Fatia 1 — `estadosCaso.ts` | 10 estados, publicação só de `VALIDADO` com proposta elegível |
| 2026-09-17 | Fatia 1 — `decisoes.ts` | 8 resultados, 6 relações, justificativa proporcional ao risco |
| 2026-09-17 | Fatia 1 — `capacidades.ts` | 9 capacidades, 6 perfis, segregação de funções por objeto |
| 2026-09-17 | Fatia 1 — `politicaDuplaRevisao.ts` | Exigência de dois usuários + desfecho da conferência |
| 2026-09-17 | Verificação da fatia 1 | `npm run check` = 54 arquivos / **727 testes** / exit 0 |
| 2026-09-17 | Lint de codificação | `npm run lint:bom` OK, 294 arquivos rastreados |

## Aberto

- Restante do prompt de evolução (truncado em 50.000 caracteres) — bloqueia a fatia 6.
- Decisão sobre o alvo de persistência da fatia 2 (contrato assíncrono × `sql.js` atual).
- Acesso ao SQL Server próprio nesta VM para testes de integração.
