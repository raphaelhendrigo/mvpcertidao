# Plano por fatias — saneamento assistido do e-TCM

Registrado em **2026-09-17**. Complementa `DIAGNOSTICO_SANEAMENTO_ASSISTIDO.md`.

Cada fatia é **vertical e verificável**: sai com código, teste e documentação, e
só então a próxima começa. Uma fatia não é dada por concluída porque compilou.

## Ordem e justificativa da ordem

A ordem não é arbitrária. O núcleo de domínio vem primeiro porque **é ele que
define o que a tabela precisa guardar e o que a tela precisa perguntar**. Criar a
tabela antes da máquina de estados produziria colunas que não sustentam as
transições, e uma migração de correção logo em seguida.

| Fatia | Entrega | Depende de | Depende de acesso externo? |
|---|---|---|---|
| 1 | Núcleo de domínio da curadoria | — | **não** |
| 2 | Persistência, reserva e concorrência | 1 | banco próprio |
| 3 | Identidade canônica e camada curada | 1, 2 | banco próprio |
| 4 | API e interface de curadoria | 1, 2, 3 | — |
| 5 | Contrato de fonte e modo `production_readonly` | 2 | réplica (leitura) |
| 6 | Tutoriais e ambiente de treinamento | 4 | **prompt completo** |
| 7 | Comparação de métodos (Python) e amostra-ouro | 3, 5 | extração autorizada |

## Fatia 1 — núcleo de domínio da curadoria (esta execução)

Domínio puro, sem I/O, sem banco, sem rede. Quatro módulos:

1. **`capacidades.ts`** — autorização por capacidade e por objeto.
   Resolve o achado 2.A: `requireRole` hierárquico não expressa segregação de
   funções. Perfis de curadoria mapeiam para capacidades; a checagem de
   "conferente ≠ autor" recebe o **caso** como argumento, não só o usuário.
2. **`decisoes.ts`** — taxonomia fechada de decisão (§10.1) e de relação
   cadastral (§9.1/§10.1), com exigência de justificativa proporcional ao risco.
3. **`estadosCaso.ts`** — máquina de 10 estados (§10.2) com guardas de transição.
4. **`politicaDuplaRevisao.ts`** — política conservadora inicial (§10.3),
   explicitamente marcada como proposta sujeita à homologação da CP.

**Critério de pronto:** os quatro módulos existem, têm teste próprio, `npm run check`
passa e o baseline de 633 testes não regride.

**Fora do escopo desta fatia, de propósito:** nenhuma tabela, nenhuma rota,
nenhuma tela. Domínio primeiro.

## Fatia 2 — persistência, reserva e concorrência

- Migrações dos schemas `dq`/`curated`/`audit` para caso, decisão, proposta,
  conferência, evidência, reserva e evento.
- Reserva atômica com prazo e heartbeat; `UPDATE ... OUTPUT` condicional nas
  **tabelas da aplicação** (nunca `UPDLOCK/READPAST` em tabela institucional).
- Concorrência otimista por `rowversion`, transportado como **token opaco**.
- `Idempotency-Key` + hash do payload nas operações críticas.
- Decisão, transição de estado, proposta e evento de auditoria em **uma** transação.

Risco conhecido: a persistência atual é `sql.js` síncrona. Esta fatia escreve
contra o contrato assíncrono `PersistenceProvider` já definido, para não criar
dívida nova — mas **não** remove nenhum item de `CONSUMIDORES_SINCRONOS_PENDENTES`.

## Fatia 3 — identidade canônica e camada curada

- `curated.entidade_canonica` com **UUID próprio** (achado 2.B).
- Hash de nome rebaixado a índice de blocking, com teste de colisão de homônimos.
- Publicação curada vinculada a **decisão validada**, não a run `concluido`
  (achado 2.C).
- Reversão de publicação preservando histórico.

## Fatia 4 — API e interface

- Endpoints de fila, detalhe, reserva, rascunho, decisão, conferência,
  adjudicação, publicação e reabertura, documentados em OpenAPI.
- Área "Saneamento" com as sete navegações da §11.
- Distinção visível entre "nenhum caso encontrado" e "não foi possível carregar".
- WCAG 2.2 AA como alvo, com registro do que foi testado à mão.

## Fatia 5 — contrato de fonte

- Três modos (`demo`, `replica`, `production_readonly`) atrás de um contrato.
- `production_readonly` **entregue desativado**, com trava explícita.
- Cada fonte informa identidade do ambiente, banco verificado após conexão,
  instante conhecido de atualização e limitações de cobertura.
- Descobrir o mecanismo real de atualização da réplica antes de nomeá-lo.

## Fatia 6 — tutoriais e treinamento

**Bloqueada** até o restante do prompt chegar: a §12 foi truncada no meio e as
seções seguintes não foram recebidas. O que já se sabe: os tutoriais usam dados
sintéticos e capturas da versão realmente implementada.

## Fatia 7 — comparação de métodos

Só depois do baseline e do fluxo humano completos, como a §5 determina.
Nenhum framework é instalado por ter sido citado. Adoção exige benefício medido
em amostra independente e aprovação nos controles de segurança.

## Invariantes que valem em todas as fatias

Da §6, os que serão exercidos por teste e não apenas documentados:

- Nenhum caminho escreve na fonte institucional.
- `cod_processo` permanece string opaca — nunca `Number(cod_processo)`.
- Autor de decisão vem da sessão autenticada, nunca do corpo da requisição.
- Fila vazia, fonte indisponível, fonte defasada, truncamento e inexistência
  confirmada são estados distintos.
- Execução técnica concluída não é homologação.
- O sistema funciona com IA desligada.
