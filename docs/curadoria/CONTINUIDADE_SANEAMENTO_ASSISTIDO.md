# Continuidade — saneamento assistido do e-TCM

> **Arquivo de retomada.** Quem assumir o trabalho depois de uma compactação de
> contexto lê **este** arquivo primeiro, depois `DIAGNOSTICO_...md` e
> `PLANO_...md` na mesma pasta. Não depender de memória de conversa.

Última atualização: **2026-09-17**, depois da **revisão independente**.

> Leia junto com `REVISAO_INDEPENDENTE_SANEAMENTO_ASSISTIDO.md`, que é o registro
> da revisão adversarial: ele reconcilia os números, lista os achados e diz o que
> foi corrigido, com evidência. Onde os dois divergirem, vale a revisão.

## Onde o trabalho está

| Item | Valor |
|---|---|
| Branch | `feat/saneamento-assistido-curadoria` |
| Criada a partir de | `feat/alinhamento-fundamentacao-tcc` @ `4182966` |
| HEAD | `f9aa9aa` (8 commits de implementação + 2 de correção pela revisão) |
| Fatias concluídas | **1 a 6** (a 7 é uma decisão de não fazer ainda — ver abaixo) |
| Suíte | **62 arquivos / 947 testes / exit 0** (baseline inicial: 50/633) |
| `npm run check` | inclui agora o **typecheck dos testes do servidor** |
| `npm run lint:bom` | OK (342 arquivos) |
| `npm run build` | OK |
| Migrações aplicadas | `0003`, `0004`, `0005` em `mvp_certidoes_lab` |
| Trajetórias de migration | **6/6** — `npm run appdb:trajetorias` (nova, upgrade da 0002, reentrada) |
| Integração no SQL Server | **27/27 OK** — `npm run curadoria:verificar` |
| Menor privilégio de runtime | **74/74 OK** — `npm run appdb:permissoes` (terminal **não** elevado) |
| Ambiente de treino | **6 casos sintéticos** — `npm run curadoria:treino` |
| Perfis de curadoria | `npm run curadoria:perfis` (novo; antes não havia caminho nenhum) |
| Publicado no GitHub | **não** — a branch é local até o autor decidir |

## O que existe, por fatia

| Fatia | Entrega | Arquivos |
|---|---|---|
| 1 | Núcleo de domínio | `estadosCaso`, `decisoes`, `capacidades`, `politicaDuplaRevisao` |
| 2 | Persistência e concorrência | migração `0003`, `curadoriaRepository` |
| 3 | Identidade canônica e camada curada | migração `0004`, `identidadeCanonica`, `publicacaoCurada` |
| 4 | Serviço, rotas e interface | migração `0005`, `curadoriaService`, `curadoriaRoutes`, `pages/Curadoria.tsx` |
| 5 | Contrato de fonte | `fonte/contratoFonte`, `fonte/fonteAtual`, guarda no startup |
| 6 | Detecção, treino e manuais | `deteccao`, `semear-curadoria-treino`, `docs/curadoria/manuais/` |

## Decisões que a próxima rodada NÃO deve desfazer

1. **`admin_tecnico` e `robo` não decidem, não adjudicam, não publicam.**
   Precisa dessas ações? Atribua um perfil de curadoria.
2. **Papel legado não vira revisor.** `admin → admin_tecnico`,
   `analista|visualizador → auditor`. Atribuir curadoria é ato explícito.
3. **Publicar exige `VALIDADO` *e* proposta elegível *e* fonte de idade
   conhecida.** Confirmar um problema não gera valor publicável.
4. **Concordância exige mesmo resultado *e* mesma relação.** Confirmar o problema
   discordando entre "mesmo estabelecimento" e "mesma raiz" é **divergência** —
   é aí que mora a fusão indevida.
5. **A rodada vem do ESTADO do caso, nunca do cliente.** Um cliente que pudesse
   declarar "isto é uma conferência" escaparia da segregação de funções.
6. **`exigeDoisUsuarios` não recebe volume, prazo ou tamanho de fila.**
7. **`escritaComRetorno()` não pode virar `provider.all`.** `all` é leitura e tem
   retry; usá-la em `UPDATE ... OUTPUT` tornaria a escrita repetível.
8. **`rowversion` lido com `CAST(versao AS BINARY(8))` antes do estilo 1.** Sem o
   cast, `CONVERT(VARCHAR(34), versao, 1)` numa coluna `timestamp` devolve bytes
   crus, silenciosamente.
9. **SQL usa `?` posicional.** `@pN` escrito à mão não funciona: o provider conta
   `?` e recusa com `APP_DB_PARAM_MISMATCH`.
10. **A decisão libera a reserva na mesma transação.** Sem isso, a dupla revisão
    não acontece — o segundo revisor bate em `RESERVA_DE_OUTRO_USUARIO`.
11. **`curated.indice_blocking_nome` não tem unique em `nome_hash` sozinho.** É
    1:N de propósito; a unique reintroduziria o achado 2.B.
12. **Fusão exige evidência para todo par do cluster**, não uma árvore geradora.
13. **`CURADORIA_ENABLED` não é o corte de provider.** Ver abaixo.

## A questão arquitetural mais importante

O repositório da curadoria fala **T-SQL** e a única implementação viva do
contrato assíncrono é SQL Server. O runtime do MVP ainda usa `sql.js`. Por isso a
curadoria abre a **própria** conexão, atrás de `CURADORIA_ENABLED` (padrão
`false`).

**Ligar esse flag não é o corte de provider.** `APP_PERSISTENCE_PROVIDER` continua
`sqljs`, `cutoverReadiness` continua com os mesmos **9** consumidores síncronos e
o startup continua recusando `sqlserver`. São coisas diferentes: aqui um módulo
novo usa o contrato novo; lá a persistência inteira migraria.

## Bugs encontrados por verificação contra o banco real

Nenhum destes apareceria em teste com provider falso:

1. **Placeholders `@pN`** — o provider converte `?` posicional. Corrigido em todo
   o repositório, e o `FakeProvider` passou a validar a contagem com a **mesma
   função** do provider real.
2. **`rowversion` para hexadecimal** — o estilo 1 é ignorado em coluna
   `timestamp`. Era silencioso: gerava token inválido que só falharia depois.
3. **Reserva não liberada pela decisão** — travava a segunda conferência.
4. **`AGUARDANDO_CONFERENCIA` não era assumível**, e a reserva rebaixava o estado
   para `EM_ANALISE`, apagando o fato de existir primeira decisão.

## Bugs que a REVISÃO INDEPENDENTE encontrou

Nenhum destes aparece lendo código nem rodando a suíte verde. Detalhe e
evidência em `REVISAO_INDEPENDENTE_SANEAMENTO_ASSISTIDO.md`.

1. **A idempotência não protegia a resposta perdida.** Três barreiras recusavam
   o reenvio antes de alguém consultar a chave: a transição, o hash (que incluía
   dados derivados do estado) e a autorização. O revisor concluía que a decisão
   não fora registrada — e decidia de novo.
2. **O botão "Assumir tarefa" não funcionava no navegador.** `api()` mandava
   `Content-Type: application/json` sem corpo; o Fastify recusava e virava 400
   `INTERNAL_ERROR`. Os testes não pegavam porque `inject` sem `payload` também
   não manda o cabeçalho.
3. **Não havia como atribuir perfil de curadoria.** Sem perfil, ninguém decide:
   o módulo inteiro era inalcançável.
4. **A fila de treino era invisível.** A tela pedia sempre `OPERACAO`; os casos
   sintéticos nascem em `INVESTIGACAO_REGRA`.
5. **Identidade partida entre dois bancos.** Usuário criado pela aplicação entra
   só no sql.js; as FKs da curadoria apontam para o `app.users` do SQL Server.
   Dava violação de FK e 500.
6. **Os testes do servidor não passavam por typecheck**, e dois erros reais
   estavam escondidos aí.
7. **Escalonamento era contado como divergência** na tela.

## Estado da fatia 7 (comparação de métodos)

**Decisão: não executada, e nada foi instalado.** A §5 manda implementar baseline
e fluxo humano primeiro, e proíbe instalar frameworks só porque foram citados.
Falta o insumo — a amostra-ouro rotulada não existe (a amostra V6.1 tinha as
decisões humanas pendentes). O protocolo completo está em
`COMPARACAO_DE_METODOS.md`, inclusive o critério de que **não adotar nada é um
resultado legítimo**.

## Bloqueios ativos

1. **Prompt de evolução truncado em 50.000 caracteres.** Corta no meio da §12; as
   seções seguintes e as "referências detalhadas ao final" citadas pela §4.2 não
   foram recebidas. Os manuais cobrem os itens que a §12 chegou a listar.
   *Ação: pedir o restante ao autor.*
2. **Capturas de tela dos manuais.** Precisam sair da versão instalada, com os
   casos sintéticos. Não foram fabricadas de propósito.
3. **Anexos da §4.1 não estão no repositório** e não foram abertos. Os inventários
   V6.1 estão no diretório-pai, fora do versionamento — manter assim.
4. **Detector sobre dados reais.** `deteccao.ts` está pronto e testado, mas nada
   ainda lê a réplica para produzir achados. A fila de `OPERACAO` fica vazia; só
   a de treino tem casos.
5. **Corte de persistência** continua bloqueado e corretamente: 9 consumidores.
6. ~~**Três itens de integração** dependem da identidade de runtime.~~
   **RESOLVIDO pela revisão, e a descrição estava errada.** `UNIQUE` e `FOREIGN
   KEY` são aplicados pelo banco para qualquer principal, inclusive `sysadmin`:
   não dependiam de runtime, e agora são verificados (`curadoria:verificar`
   27/27). Só o *append-only* por `DENY` exigia identidade não privilegiada — e
   foi provado com token restrito (`npm run appdb:permissoes`, 74/74).
7. **Não existe rota nem script para CRIAR usuário.** `AuthService.createUser` só
   é chamado na semeadura do administrador inicial. O passo da §10 "o
   administrador cadastra os dois servidores" não tem implementação — e, por
   causa do item abaixo, criar o usuário em um lugar só não basta.
8. **Cadastro de usuário duplicado entre armazenamentos.** Login e sessão em
   sql.js; FKs da curadoria em SQL Server. Nada mantém os dois sincronizados. A
   aplicação hoje **recusa com mensagem clara** (`USUARIO_NAO_PROVISIONADO`) em
   vez de estourar FK, mas a decisão de fundo continua pendente.
9. **A publicação na camada curada não está implementada.** Existe o esquema e
   existe o avaliador de elegibilidade; **nenhum código de produção escreve em
   `curated.*`**.

## O que NÃO foi tocado

- `pjCertidaoService.ts` e as regras da primeira certidão.
- `chaveCanonica()` — preservada; a identidade por UUID entrou ao lado.
- `buscarCanonicaPorHash()` — ainda lê `status = 'concluido'`. **Só trocar quando
  a camada nova tiver dados**, senão a pesquisa fica sem lastro.
- `CONSUMIDORES_SINCRONOS_PENDENTES` — os mesmos 9 itens.
- `src/server/auth/rbac.ts` e `saneamentoRoutes.ts` — intactos.
- `dq.saneamento_revisao_manual` e as procedures da `0002` — intactas.

## Lacuna de verificação — RESOLVIDA, com dívida nomeada

Era: `tsconfig.server.json` exclui `*.test.ts`, então os testes não passavam por
typecheck. A afirmação de que "os testes da curadoria foram checados à parte e
estão limpos" **era falsa**: `curadoriaRoutes.test.ts` tinha dois `TS18046`.

Agora existe `tsconfig.server.tests.json` e `npm run check:tests`, dentro de
`npm run check`. O projeto **inclui** os testes por padrão; a dívida anterior a
esta branch fica nomeada em `exclude`, três arquivos, cada um com o motivo. Um
teste novo entra no gate automaticamente.

## Próxima ação recomendada

**Provisionar os dois servidores da CP** — é o que agora bloqueia o piloto, e
não o detector. Sem rota de criação de usuário e sem resolver o cadastro
duplicado entre sql.js e SQL Server, o fluxo dos dois revisores não roda no
navegador, por mais correto que o domínio esteja.

Depois disso, **detector sobre a réplica**. É o que falta para a fila de
operação deixar de estar vazia. `deteccao.ts` já tem triagem, prioridade explicável e fingerprint
idempotente; falta o job que lê a fonte e chama `registrarCasoDetectado`.

Ordem sugerida:

1. Job retomável (§9.3): checkpoint, cancelamento seguro, e **declarar** cobertura
   parcial em vez de apresentar execução truncada como concluída.
2. Ligar `snapshotId` ao contrato de fonte, para a publicação deixar de ser
   bloqueada por fonte desconhecida.
3. Produzir a amostra-ouro pela fila `AMOSTRA_OURO`, que já tem cegamento.

## Comando para retomar

```powershell
cd c:\Users\20386\certidao\mvp-certidoes-etcm
git status
git log --oneline -10
npm run check                 # esperado: 62 arquivos / 947 testes verdes
npm run curadoria:verificar   # esperado: 27/27 OK (exige o SQL Server de laboratorio)
npm run appdb:trajetorias     # esperado: 6/6 (cria e derruba bancos temporarios)
npm run appdb:permissoes      # esperado: 74/74 — em terminal NAO elevado
npm run curadoria:treino      # casos sinteticos
npm run curadoria:perfis      # quem tem qual perfil de curadoria
# na tela Curadoria, trocar o seletor Fila para "Treinamento e investigacao de regra"
# ler: docs/curadoria/REVISAO_INDEPENDENTE_SANEAMENTO_ASSISTIDO.md (primeiro)
#   -> docs/curadoria/CONTINUIDADE_SANEAMENTO_ASSISTIDO.md (este)
#   -> docs/curadoria/DIAGNOSTICO_SANEAMENTO_ASSISTIDO.md
#   -> docs/curadoria/PLANO_SANEAMENTO_ASSISTIDO.md
#   -> docs/curadoria/COMPARACAO_DE_METODOS.md
#   -> docs/curadoria/manuais/
```
