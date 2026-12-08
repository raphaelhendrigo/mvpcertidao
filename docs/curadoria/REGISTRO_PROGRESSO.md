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
| 2026-09-17 | Commit da fatia 1 | `2163218`, 13 arquivos, +2018 linhas |
| 2026-09-17 | Alvo de persistência resolvido | `SqlServerPersistenceProvider` já implementa o contrato assíncrono; a §7.1 já respondia a dúvida — fatia 2 escreve contra o contrato |
| 2026-09-17 | Conectividade do banco próprio | `appdb:status`: instância viva em `localhost,14333`, runtime **recusado** por identidade sysadmin (ADR-020 Fase 6). Guarda **não** contornada |
| 2026-09-17 | Fatia 2 — migração `0003` | 5 tabelas, índices, GRANT/DENY no padrão da `0002`; aditiva |
| 2026-09-17 | Fatia 2 — `curadoriaRepository.ts` | Reserva atômica, rowversion opaco, idempotência, transação única |
| 2026-09-17 | Correção durante a fatia 2 | `provider.all` faz retry de leitura; usá-lo em `UPDATE ... OUTPUT` tornaria a escrita repetível. Substituído por `escritaComRetorno()` |
| 2026-09-17 | Verificação da fatia 2 | `npm run check` = 55 arquivos / **753 testes** / exit 0 |
| 2026-09-17 | Typecheck dos testes | Feito à parte: `tsconfig.server.json` exclui `*.test.ts`. Arquivos da curadoria limpos |
| 2026-09-17 | Commit da fatia 2 | `ac7687d`, 6 arquivos, +1439 linhas |
| 2026-09-17 | Migração `0003` aplicada | `mvp_certidoes_lab`, 427 ms, modo migrator |
| 2026-09-17 | **Bug 1 achado pela integração** | SQL usava `@p0`; o provider converte **`?` posicional** para `@mvpPn`. Todo o repositório reescrito; `FakeProvider` passou a validar contagem com `toNamedParameters` |
| 2026-09-17 | **Bug 2 achado pela integração** | `CONVERT(VARCHAR(34), versao, 1)` em coluna `timestamp` **ignora o estilo** e devolve bytes crus. Corrigido para `CAST(versao AS BINARY(8))` antes do estilo |
| 2026-09-17 | Verificação de integração | `npm run curadoria:verificar` = **9/9 OK** contra o SQL Server vivo |
| 2026-09-17 | Verificação final da fatia 2 | `npm run check` = 55 arquivos / **757 testes** / exit 0; `lint:bom` OK |
| 2026-09-17 | Commit da fatia 2 (correções) | `7468346` |
| 2026-09-17 | Fatia 3 — `identidadeCanonica.ts` | UUID próprio; hash de nome rebaixado a índice 1:N; fusão exige evidência por **par** |
| 2026-09-17 | Fatia 3 — `publicacaoCurada.ts` | Elegibilidade por **decisão**; o contexto não tem campo para status de run |
| 2026-09-17 | Fatia 3 — migração `0004` | `curated.entidade_canonica.criado_por_publicacao_id` NOT NULL; blocking 1:N **sem** unique no hash |
| 2026-09-17 | Migração `0004` aplicada | `mvp_certidoes_lab`, 133 ms |
| 2026-09-17 | Integração ampliada | `npm run curadoria:verificar` = **12/12 OK** |
| 2026-09-17 | Verificação final da fatia 3 | `npm run check` = 57 arquivos / **810 testes** / exit 0; `lint:bom` OK |

| 2026-09-17 | Commit da fatia 3 | `4b068b6` |
| 2026-09-17 | Fatia 4 — serviço, rotas e interface | `curadoriaService`, `curadoriaRoutes`, `pages/Curadoria.tsx`, migração `0005` |
| 2026-09-17 | **Bug 3 achado pelo fluxo real** | A decisão não liberava a reserva: o 2º revisor batia em `RESERVA_DE_OUTRO_USUARIO` e a dupla revisão não acontecia |
| 2026-09-17 | **Bug 4 achado pelo fluxo real** | `AGUARDANDO_CONFERENCIA` não era assumível e a reserva rebaixava o estado, apagando a 1ª decisão |
| 2026-09-17 | Verificação da fatia 4 | `check` 59/858; `build` OK; integração **21/21** com o ciclo completo dos dois revisores |
| 2026-09-17 | Commit da fatia 4 | `07a55dd` |
| 2026-09-17 | Fatia 5 — contrato de fonte | 3 modos; `production_readonly` preparado e desativado com dois reconhecimentos; guarda no startup |
| 2026-09-17 | Verificação da fatia 5 | `check` 60/888; integração 21/21 |
| 2026-09-17 | Commit da fatia 5 | `8973318` |
| 2026-09-17 | Fatia 6 — detecção | `deteccao.ts`: triagem que recusa despejar 22 mil itens, prioridade explicável, fingerprint idempotente |
| 2026-09-17 | Fatia 6 — ambiente de treino | `npm run curadoria:treino`: 6 casos sintéticos na fila `INVESTIGACAO_REGRA`, nunca em `OPERACAO` |
| 2026-09-17 | Fatia 6 — manuais | Guia rápido, manual do revisor, do conferente/supervisor, roteiro de treinamento, FAQ/glossário e roteiro de homologação |
| 2026-09-17 | Fatia 7 — decisão registrada | **Nada instalado.** Falta amostra-ouro rotulada; protocolo em `COMPARACAO_DE_METODOS.md` |
| 2026-09-17 | Verificação final | `check` = 61 arquivos / **913 testes** / exit 0; `lint:bom` OK |

## Aberto

- Restante do prompt de evolução (truncado em 50.000 caracteres) — bloqueia a fatia 6.
- Testes de integração que ainda dependem de caso/decisão reais: UNIQUE `(caso, rodada, autor)`, as FKs de `curated.entidade_origem`/`restricao_nao_ligar` para `dq.curadoria_decisoes`, e os `DENY UPDATE/DELETE` sob identidade de runtime (o script roda como migrator, que ignora DENY).
- Testes do projeto não passam por typecheck (`exclude` no `tsconfig.server.json`).
- Migração dos dados de `curated.saneamento_pj_canonica` (chave por hash) para `curated.entidade_canonica` (UUID) — decisão de negócio, não de esquema.
