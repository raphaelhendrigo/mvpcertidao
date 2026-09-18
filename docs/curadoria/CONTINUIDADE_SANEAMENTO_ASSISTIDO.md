# Continuidade — saneamento assistido do e-TCM

> **Arquivo de retomada.** Quem assumir o trabalho depois de uma compactação de
> contexto lê **este** arquivo primeiro, depois `FECHAMENTO_LACUNAS_PILOTO.md` e
> `REVISAO_INDEPENDENTE_SANEAMENTO_ASSISTIDO.md`. Não depender de memória de
> conversa.

Última atualização: **2026-09-18**, depois da **rodada de fechamento de lacunas**.

> Onde este arquivo divergir de `FECHAMENTO_LACUNAS_PILOTO.md`, vale o
> fechamento: ele tem os comandos e os números.

## Onde o trabalho está

| Item | Valor |
|---|---|
| Branch | `feat/saneamento-assistido-curadoria` (local, **não publicada**) |
| Criada a partir de | `feat/alinhamento-fundamentacao-tcc` @ `4182966` |
| Rodadas | implementação (`4182966..22d39c2`) + revisão independente (`..04c5850`) + **fechamento (`04c5850..HEAD`)** |
| Suíte | **69 arquivos / 1.092 testes / exit 0** |
| `npm run check` | exit 0 (inclui typecheck do servidor, do cliente e **de todos os testes**) |
| Dívida de typecheck | **zero** — `exclude` do `tsconfig.server.tests.json` está VAZIO |
| `npm run lint:bom` | OK, 382 arquivos |
| `npm run build` | exit 0 |
| Migrações aplicadas | `0003` a **`0007`** em `mvp_certidoes_lab` |
| Trajetórias de migration | **6/6** — `npm run appdb:trajetorias` |
| Integração no SQL Server | **46/46** — `npm run curadoria:verificar` |
| Menor privilégio | **86/86** — `npm run appdb:permissoes` (terminal **não** elevado) |
| Fluxo do piloto (HTTP real) | **37/37** — `npm run curadoria:piloto` |
| Reinício entre etapas | **2/2 + 5/5** — `npm run curadoria:reinicio` |
| Backup e restauração | **8/8** — `npm run curadoria:recuperacao` |
| Classificação | **PRONTO PARA PILOTO DE TREINAMENTO SINTÉTICO** |

## O que existe agora, por fatia

| Fatia | Entrega | Arquivos principais |
|---|---|---|
| 1 | Núcleo de domínio | `estadosCaso`, `decisoes`, `capacidades`, `politicaDuplaRevisao` |
| 2 | Persistência e concorrência | migração `0003`, `curadoriaRepository` |
| 3 | Identidade canônica e camada curada (esquema) | migração `0004`, `identidadeCanonica`, `publicacaoCurada` |
| 4 | Serviço, rotas e interface | migração `0005`, `curadoriaService`, `curadoriaRoutes`, `pages/Curadoria.tsx` |
| 5 | Contrato de fonte | `fonte/contratoFonte`, `fonte/fonteAtual` |
| 6 | Detecção, treino e manuais | `deteccao`, `semear-curadoria-treino`, `manuais/` |
| **7** | **Projeção de principal e provisionamento** | ADR-022, migração **`0006`**, `provisionamento*`, `identidadeLocalRepository`, `pages/Provisionamento.tsx`, `pages/TrocarSenha.tsx` |
| **8** | **Job do detector, retomável** | migração **`0007`**, `execucaoDeteccao*`, `leitorFonte`, `jobDeteccao`, `scripts/curadoria-detectar.ts` |
| **9** | **Publicação e reabertura reais** | `publicacaoRepository`, `publicar`/`reabrir` em `curadoriaService` |
| **10** | **Indicadores** | `indicadores`, `indicadoresRepository`, `pages/Indicadores.tsx` |

## Decisões que a próxima rodada NÃO deve desfazer

As treze da rodada anterior continuam valendo, e passam a valer mais nove:

1. **`admin_tecnico` e `robo` não decidem, não adjudicam, não publicam.**
2. **Papel legado não vira revisor.** Atribuir curadoria é ato explícito.
3. **Publicar exige `VALIDADO` *e* proposta elegível *e* fonte de idade conhecida.**
4. **Concordância exige mesmo resultado *e* mesma relação.**
5. **A rodada vem do ESTADO do caso, nunca do cliente.**
6. **`exigeDoisUsuarios` não recebe volume, prazo ou tamanho de fila.**
7. **`escritaComRetorno()` não pode virar `provider.all`.**
8. **`rowversion` lido com `CAST(versao AS BINARY(8))` antes do estilo 1.**
9. **SQL usa `?` posicional.**
10. **A decisão libera a reserva na mesma transação.**
11. **`curated.indice_blocking_nome` não tem unique em `nome_hash` sozinho.**
12. **Fusão exige evidência para todo par do cluster.**
13. **`CURADORIA_ENABLED` não é o corte de provider.**
14. **O principal NÃO é o id da sessão.** `SujeitoCuradoria.usuarioId` é o
    principal projetado, e é `null` quando não há projeção. Voltar a usar o id de
    sessão reintroduz a coincidência acidental que sustentava a autoria.
15. **Revogar é UPDATE, nunca DELETE.** O runtime não tem DELETE em
    `app.user_perfis_curadoria` nem em `app.curadoria_principal`.
16. **`listarPerfisDoUsuario` filtra `revogado_em IS NULL`.** Sem o filtro, a
    revogação não tem efeito nenhum sobre a autorização.
17. **A chave de idempotência é consultada ANTES de qualquer guarda**, na decisão
    **e** na publicação. O hash contém apenas ator + caso + payload do cliente.
18. **Quem decide o estado da execução é `decidirDesfecho`, não o job.** Ele
    recusa `CONCLUIDO` com truncamento, lote perdido ou contagem que não fecha.
19. **A fila `OPERACAO` não aceita caso de modo `demo` nem sem snapshot.**
20. **Denominador zero é "não calculável", nunca 100%** — em toda a tela de
    indicadores.
21. **Divergência e escalonamento são dois números separados**, sempre.
22. **Não se acrescenta nome ao `exclude` do `tsconfig.server.tests.json`.**
    A lista está vazia; encher de novo é admitir que um teste deixou de ser
    verificado.

## A questão arquitetural mais importante, atualizada

O repositório da curadoria fala **T-SQL**; o runtime do MVP ainda usa `sql.js`. A
curadoria abre a **própria** conexão, atrás de `CURADORIA_ENABLED` (padrão
`false`). **Ligar esse flag não é o corte de provider**: `APP_PERSISTENCE_PROVIDER`
continua `sqljs` e `cutoverReadiness` continua com os mesmos **9** consumidores
síncronos.

A novidade desta rodada é que a **identidade** deixou de depender de coincidência
entre os dois bancos. A ADR-022 explica por quê e o que custa. A projeção criada
ali é exatamente a tabela de correspondência de que o corte completo precisará —
não é trabalho jogado fora.

`identidadeLocalRepository.ts` vive em `src/server/db/` de propósito: acesso
síncrono ao `sql.js` é implementação de persistência, e o guarda do corte
(`cutoverReadiness.test.ts`) varre `src/server` fora dessa camada. O domínio
recebe a interface `FonteIdentidadeLocal` e nunca vê o motor.

## Bugs encontrados nesta rodada, e como

Nenhum destes aparece lendo código nem rodando a suíte verde.

1. **Idempotência da publicação consultada tarde demais** (§6 do fechamento).
   Achado ao rodar `curadoria:verificar` contra o SQL Server: o reenvio recebia
   `ESTADO_NAO_VALIDADO`, e o supervisor concluiria que não publicou.
2. **Hash da publicação com dados derivados do servidor.** Mesma causa de fundo
   do A-01.
3. **Resolução do principal do ator fora do `try`.** Com o SQL Server fora do ar,
   a exceção escapava e virava 500 **depois** de o usuário já existir na fonte —
   a falha parcial invisível que a ADR-022 existe para eliminar. Achado por teste
   de queda do banco.
4. **A mesma consulta abortava a reconciliação inteira** antes de avaliar
   qualquer pendência — justamente a operação que existe para o caso em que
   aquele banco esteve fora.
5. **Rótulo de caixa de seleção empurrado para fora do painel** pela regra global
   `input { width: 100% }`. Achado ao conferir as capturas de tela, não ao ler o
   código.
6. **Duas capturas que não correspondiam ao passo** que o nome dizia ilustrar.
7. **Script de trajetórias com números fixos** (`5` e `3`), que reprovava ao
   acrescentar a `0006` — e que poderia continuar verde com uma migration **a
   menos** no catálogo. Agora deriva do catálogo.
8. **Limpeza do script de verificação ancorada no campo errado**, deixando linhas
   órfãs e estourando em `FK_curated_entidade_pub`.

## Bloqueios ativos

1. **Conta de leitura dedicada na réplica** — DBA. Sem ela a fila de `OPERACAO`
   continua vazia. Pacote pronto: `PACOTE_DBA_NTI_REPLICA.md`.
2. **Autorização de rede até a réplica** — NTI.
3. **Mecanismo e periodicidade de atualização da réplica** — DBA. Sem resposta, a
   publicação continua bloqueada, corretamente.
4. **Login dedicado de runtime** — DBA. Hoje a prova de menor privilégio depende
   de token restrito de uma conta administrativa.
5. **Homologação da política de dupla revisão** — CP.
6. **Amostra-ouro rotulada** — CP. Sem ela a fatia de comparação de métodos
   continua sem insumo, e nada de ML ou LLM foi instalado.
7. **Corte de persistência** continua bloqueado e corretamente: 9 consumidores.

## O que NÃO foi tocado

- `pjCertidaoService.ts` e as regras da primeira certidão.
- `chaveCanonica()` e `buscarCanonicaPorHash()` — o contrato legado continua
  intacto, ao lado do contrato de conteúdo aprovado.
- `CONSUMIDORES_SINCRONOS_PENDENTES` — os mesmos 9 itens.
- `src/server/auth/rbac.ts` (exceto os dois campos novos de `AuthUser`) e
  `saneamentoRoutes.ts`.
- `dq.saneamento_revisao_manual` e as procedures da `0002`.
- As migrations `0003`, `0004` e `0005`.

## Próxima ação recomendada

**Entregar `PACOTE_DBA_NTI_REPLICA.md` ao DBA e ao NTI.** É o único bloqueio que
separa "piloto de treinamento sintético" de "piloto supervisionado", e o pacote
já pede o mínimo: `SELECT` em duas tabelas e uma rota de rede.

Enquanto isso não volta, o que rende:

1. **Treinar os dois servidores da CP** na fila sintética, com os dez tutoriais.
   Isso não depende de ninguém de fora e produz o insumo que falta na fatia 7 —
   as primeiras decisões humanas rotuladas.
2. **Homologar com a CP** o tratamento de `ESTABELECIMENTOS_MESMA_RAIZ` e o uso
   de `DIVERGENTE` para escalonamento.
3. **Pedir ao DBA o login dedicado de runtime**, para a prova de menor privilégio
   deixar de depender de token restrito.
