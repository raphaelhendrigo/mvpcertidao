# Revisão independente — saneamento assistido do e-TCM

> **O que este documento é.** O registro de uma revisão adversarial da branch
> `feat/saneamento-assistido-curadoria`, feita sem tomar o relatório anterior
> como verdade. Cada afirmação daquele relatório virou hipótese, e cada hipótese
> foi reproduzida, confirmada com ressalva ou reprovada — sempre com o comando
> que produziu a evidência.
>
> **O que este documento não é.** Não é homologação institucional. Nada aqui foi
> validado pela Coordenadoria Processual, pelo DBA ou pelo NTI. Os dados usados
> são sintéticos; o banco tocado é o de laboratório.

| | |
|---|---|
| Data | 2026-09-17 |
| Branch | `feat/saneamento-assistido-curadoria` |
| HEAD ao iniciar | `22d39c2` |
| HEAD ao encerrar | o último commit da branch, que é o de documentação desta revisão |
| Commits revisados | 8 (`4182966..22d39c2`) |
| Commits criados na revisão | 3: `24d0d55` (idempotência + cobertura HTTP), `f9aa9aa` (assumir tarefa + identidade), e o de documentação que registra este texto |
| Publicado no GitHub | **não** — nada foi enviado, nenhum PR aberto |
| Banco tocado | `mvp_certidoes_lab` (instância local `MVPCERTIDOES`) e dois bancos temporários criados e removidos pela própria revisão |
| Base institucional `etcm` | **não tocada** em nenhum momento |

---

## 1. Como a revisão foi feita

Duas passagens, como manda o método:

- **Passagem A — auditoria sem correção.** Reprodução do estado, leitura de cada
  arquivo do diff, execução dos gates que não alteram banco, e registro dos
  achados *antes* de qualquer conserto. Nenhum teste foi alterado para passar.
- **Passagem B — correção verificada.** Correção dos achados críticos e altos,
  com teste que demonstra o defeito antes e o comportamento depois, regressão
  pertinente e atualização deste registro.

Três decisões de método que mudaram o resultado:

1. **Testar comportamento, não presença.** "Existe o arquivo X" e "o teste está
   verde" não foram aceitos como prova de nada. Foi essa regra que revelou um
   teste cujo corpo era um *no-op* e outro que media o cenário errado.
2. **Executar a aplicação de verdade.** Os dois defeitos de maior impacto
   prático (§3, A-02 e A-03) **não aparecem lendo código nem rodando a suíte**.
   Apareceram ao subir o servidor e clicar no primeiro botão do fluxo.
3. **Oráculo independente onde o oráculo era comum.** Onde o teste usava a mesma
   função da implementação dos dois lados, foi acrescentada verificação com
   expectativa independente, e uma mutação real confirmou que o teste falha
   quando o invariante é violado.

---

## 2. Reconciliação dos números relatados

| Alegação anterior | Estado | Evidência |
|---|---|---|
| 8 commits locais | **confirmada** | `git rev-list --count 4182966..HEAD` = 8 |
| Árvore limpa | **confirmada** | `git status --porcelain` vazio no início |
| 52 arquivos | **confirmada** | `git diff --name-status` = 52 |
| 10.930 linhas | **confirmada com ressalva** | são 10.930 **inserções**; remoções = 3; *churn* = 10.933. "Linhas" sem qualificar é ambíguo |
| Nada publicado | **confirmada** | branch sem `upstream`; `origin/main` e `origin/feat/alinhamento-...` seguem em `4182966` |
| `npm run check` 61/913 | **confirmada** | reproduzido: 61 arquivos / 913 testes / exit 0 em 44 s |
| `npm run build` OK | **confirmada** | exit 0 em 11 s |
| `npm run lint:bom` OK em 326 arquivos | **confirmada com ressalva** | OK, mas em **336** arquivos. O número 326 é de um commit anterior |
| `curadoria:verificar` 21/21 | **confirmada** | reproduzido 21/21 contra SQL Server; **agora 27/27** (ver §5) |
| `curadoria:treino` 6 casos | **confirmada** | 6 casos criados em `INVESTIGACAO_REGRA` |
| Migrações 0003/0004/0005 aplicadas | **confirmada** | `audit.schema_migrations` lista as cinco |
| Corte global bloqueado, 9 consumidores | **confirmada** | `CONSUMIDORES_SINCRONOS_PENDENTES` tem 9 itens, inalterados |
| Fatia 7 não executada | **confirmada** | nenhuma dependência de ML/LLM instalada; `COMPARACAO_DE_METODOS.md` traz o protocolo |
| "Testes da curadoria checados à parte e limpos" | **REPROVADA** | `curadoriaRoutes.test.ts` tinha **2 erros de tipo reais** (`TS18046`). Ver A-06 |
| "Três verificações dependem da identidade de runtime" | **REPROVADA** | duas delas não dependem, e a terceira era verificável neste ambiente. Ver §4 |

**Composição do diff auditado** (inserções): documentação e manuais 1.524
(14,0%); scripts de apoio 839 (7,7%); cliente React 1.128 (10,3%); servidor
7.439 (68,1%). Documentação extensa não foi contada como funcionalidade.

---

## 3. Achados

Gravidade pelo critério do próprio roteiro. Nenhuma foi inflada: os dois
achados de maior impacto prático são **altos**, não críticos, porque não
produzem conclusão indevida nem vazam informação — impedem o trabalho.

### A-01 · Alto · A idempotência não protegia o único caso para o qual existe

**Onde** `src/server/domain/curadoria/curadoriaRepository.ts`,
`src/server/domain/curadoria/curadoriaService.ts`

**Cenário** O revisor decide. O servidor grava e confirma. A resposta se perde
na rede. O navegador reenvia a mesma requisição, com a mesma `Idempotency-Key` e
o mesmo token de versão.

**O que acontecia** Três barreiras, em camadas diferentes, recusavam o reenvio
*antes* de alguém consultar a chave:

1. `registrarDecisao` avaliava a transição antes da idempotência. No reenvio o
   caso já está em `AGUARDANDO_CONFERENCIA`, e a transição
   `AGUARDANDO_CONFERENCIA → AGUARDANDO_CONFERENCIA` não existe: **`TRANSICAO_INVALIDA`**.
2. O hash da chave incluía `rodada` e `estadoAlvo`, **ambos derivados do estado**.
   No reenvio o servidor recalcula outros valores, o hash muda, e a *mesma*
   requisição vira **`IDEMPOTENCIA_CONFLITO`** — a acusação exatamente oposta ao
   que ocorreu.
3. `curadoriaService.decidir` autorizava antes de consultar a chave. Quem
   reenvia é o autor da primeira decisão, que não pode conferir:
   **`SEGREGACAO_FUNCOES`** — "você já decidiu aqui", dito justamente a quem
   tenta descobrir se decidiu.

**Impacto** Em qualquer um dos três caminhos o revisor conclui que a decisão não
foi registrada e decide de novo. A decisão original fica na trilha.

**Por que passou** O teste `"requisicao repetida nao grava de novo"` montava o
caso **ainda em `EM_ANALISE`** — isto é, simulava um reenvio que nunca chegou a
gravar. Esse não é o cenário que a idempotência existe para resolver.

**Correção** A chave é consultada antes de qualquer guarda, no serviço e no
repositório; o escopo do hash passou a ser **ator + caso + payload do cliente**,
sem nada derivado do servidor; o desfecho completo (`estadoAnterior`,
`estadoNovo`, `versao`) é persistido para ser reproduzido; e um conflito de
versão contra o próprio envio duplo devolve o desfecho em vez de erro.

**Testes** `curadoriaRepository.test.ts` ("resposta perdida APOS o commit",
"envio duplo simultaneo", hash canônico) e `curadoriaRoutesFluxo.test.ts`
("o REENVIO com a mesma chave devolve o mesmo desfecho").

**Prova contra o banco real** (instância isolada, identidade de runtime):

```
decisao 1 -> 200 AGUARDANDO_CONFERENCIA
reenvio   -> 200 AGUARDANDO_CONFERENCIA | "Requisicao repetida: este e o
                 desfecho ja registrado, nada foi gravado de novo."
chave reusada com outra decisao -> 409 IDEMPOTENCIA_CONFLITO
```

**Estado: corrigido e verificado.**

### A-02 · Alto · O botão "Assumir tarefa" não funcionava no navegador

**Onde** `src/client/src/api/client.ts`, `src/server/routes/curadoriaRoutes.ts`

**Cenário** O primeiro clique do fluxo, em qualquer caso.

**O que acontecia** `api()` fixava `Content-Type: application/json` em toda
chamada, e `assumir`, `liberar` e `renovar` não têm corpo. O Fastify recusa
corpo JSON vazio (`FST_ERR_CTP_EMPTY_JSON_BODY`) e o tratador global converte
isso em **400 com código `INTERNAL_ERROR`** — a mensagem menos útil possível.

**Reproduzido contra a aplicação em execução**, três variantes da mesma
requisição:

| Variante | Resposta |
|---|---|
| (A) exatamente como o React envia | `400 INTERNAL_ERROR` |
| (B) sem `Content-Type` | `403 CAPACIDADE_AUSENTE` (correto) |
| (C) com corpo `{}` | `403 CAPACIDADE_AUSENTE` (correto) |

**Por que passou** `inject` sem `payload` também omite o `content-type`: os
testes de rota não reproduziam o navegador. A suíte inteira podia ficar verde
com o módulo inutilizável.

**Correção** O cliente só envia o cabeçalho quando há corpo. Como defesa em
profundidade, um parser de corpo vazio **escopado ao plugin de curadoria** —
o Fastify encapsula por contexto, então nada no resto da aplicação foi afrouxado.

**Testes** `curadoriaRoutesFluxo.test.ts`, três casos que injetam com
`content-type: application/json` e **sem** `payload`.

**Estado: corrigido e verificado** (`assumir -> 200` na aplicação em execução).

### A-03 · Alto · Identidade partida entre dois armazenamentos

**Onde** `src/server/auth/authService.ts` (sql.js) x migrations 0003/0005 (SQL Server)

**O fato** A autenticação e a sessão vivem em **sql.js**. As tabelas da curadoria
vivem em **SQL Server**, e três FKs apontam para o `app.users` *daquele* banco:
`FK_dq_curadoria_casos_reserva`, `FK_dq_curadoria_decisoes_autor`,
`FK_app_perfis_curadoria_user`. Os dois `app.users` só coincidem por causa da
migração *shadow*, e **nada os mantém sincronizados**: `authService` insere
usuário somente no sql.js.

**Impacto** O primeiro usuário criado pela aplicação depois daquela migração
recebe violação de FOREIGN KEY ao assumir um caso. Reproduzido no laboratório:

```
EXCECAO NAO TRATADA em assumirCaso: ... conflitou com a restricao do
FOREIGN KEY "FK_dq_curadoria_casos_reserva"
```

Vira **500 "erro interno"**. A resposta HTTP não vaza topologia
(`sanitizeErrorMessage` devolve a mensagem genérica), mas também não diz nada
útil a ninguém.

**Correção** `assumir` e `decidir` recusam antes de escrever, com
`USUARIO_NAO_PROVISIONADO` (409) e mensagem que explica que é cadastro
administrativo, não problema de acesso. `/api/curadoria/situacao` passou a
devolver `provisionado`, e a tela exibe o aviso. **Provisionar automaticamente
seria pior**: criaria identidade num segundo armazenamento sem nenhuma decisão a
respeito.

**Estado: mitigado e verificado.** A causa (dois cadastros de usuário sem
sincronização) é decisão arquitetural pendente — ver §7.

### A-04 · Alto · O ambiente de treino existia no banco e não existia na tela

**Onde** `src/client/src/pages/Curadoria.tsx`

**O fato** `carregarFila` pedia `fila: "OPERACAO"` fixo. Os casos sintéticos de
`npm run curadoria:treino` nascem em `INVESTIGACAO_REGRA`. **Nenhum deles jamais
apareceria na tela** — apesar de o próprio script dizer que existe para "tornar a
tela demonstrável".

Confirmado contra a API real: `fila OPERACAO -> total=0`;
`fila INVESTIGACAO_REGRA -> total=6`.

**Correção** Seletor de fila sempre visível, com aviso permanente quando a fila
não é a de operação — decidir num caso sintético achando que é real (ou o
contrário) é o erro que o rótulo existe para impedir.

**Estado: corrigido e verificado.**

### A-05 · Alto · Não havia nenhum caminho para atribuir perfil de curadoria

**Onde** migration `0005`, rotas, scripts

**O fato** A `0005` cria `app.user_perfis_curadoria` **vazia** de propósito e
**nega** INSERT/UPDATE/DELETE ao principal de runtime, comentando que "quem
atribui é a administração, em rota própria". Essa rota não existe. Nenhum script
existia. O único escritor da tabela era a *fixture* do script de verificação,
que a apaga em seguida.

**Consequência** Todo usuário caía na derivação conservadora (`auditor` ou
`admin_tecnico`), que não decide, não confere e não publica: **o módulo inteiro
era inalcançável**, inclusive para o treinamento. Confirmado no laboratório —
`perfis=0` antes desta revisão.

**Correção** `npm run curadoria:perfis` (lista / concede / revoga, em modo
migrator, com `--confirmar` obrigatório para escrever). Exercitado nos dois
sentidos e o laboratório foi devolvido ao estado anterior.

**Pendente (não corrigido, fora do escopo de uma revisão):** também não existe
rota nem script para **criar** usuário — `AuthService.createUser` só é chamado
na semeadura do administrador inicial. O passo da §10 "o administrador cadastra
os dois servidores" não tem implementação. Ver §8, pendências.

### A-06 · Médio · Os testes do servidor não passavam por typecheck

**Onde** `tsconfig.server.json`

**O fato** `exclude: ["src/server/**/*.test.ts"]`. O relatório anterior afirmava
que "os testes da curadoria foram checados à parte e estão limpos". **Não
estavam**: `curadoriaRoutes.test.ts` tinha dois `TS18046` reais.

Ao ampliar para toda a suíte do servidor: **70 erros**, dos quais 68 são dívida
**anterior** a esta branch, concentrada em três arquivos.

**Correção** `tsconfig.server.tests.json` + `npm run check:tests`, agora dentro
de `npm run check`. O projeto **inclui** os testes por padrão; a dívida
pré-existente fica nomeada em `exclude`, item a item, em vez de escondida por
uma exclusão genérica. Um teste novo entra no gate automaticamente — é isso que
torna o gate sustentável. Os dois erros da curadoria foram corrigidos.

### A-07 · Médio · Um teste cujo corpo era um *no-op*

**Onde** `src/server/routes/curadoriaRoutes.test.ts`

O teste `"decisao sem Idempotency-Key e recusada com codigo proprio"` fazia:

```ts
const anterior = process.env.CURADORIA_ENABLED;
process.env.CURADORIA_ENABLED = "false";
process.env.CURADORIA_ENABLED = anterior ?? "false";
```

— salvava e restaurava na linha seguinte. O módulo continuava desabilitado, a
resposta era sempre 503, e a asserção `expect([400, 503]).toContain(...)`
passava sem jamais chegar à checagem do cabeçalho. **O nome do teste afirmava
uma cobertura que não existia.**

**Correção** Renomeado para o que de fato mede, com asserção exata (`503` +
`CURADORIA_DESABILITADA`). A verificação real da `Idempotency-Key` foi escrita
em `curadoriaRoutesFluxo.test.ts`, com o módulo disponível.

### A-08 · Médio · A cobertura de rotas não exercitava autorização nenhuma

**Onde** `src/server/routes/curadoriaRoutes.test.ts`

Todos os testes rodavam com `CURADORIA_ENABLED=false`, então só exercitavam o
caminho 503. A única verificação "de segurança" era uma **busca textual** por
`requireRole` no arquivo de rotas — que, como o próprio roteiro avisa, não prova
nem reprova nada.

Não havia, pela camada HTTP: autorização por capacidade, segregação por objeto,
reserva de terceiro, rodada derivada do estado, autor vindo da sessão, cegamento
da amostra-ouro, nem idempotência.

**Correção** `curadoriaRoutesFluxo.test.ts`: **24 casos** com dois revisores e
dois usuários sem competência, atravessando rota → serviço → domínio →
repositório. Só o motor SQL é substituído (`bancoFalsoCuradoria.ts`), e ele
valida a contagem de `?` com a mesma função do provider real.

### A-09 · Médio · O hash da chave de idempotência não era canônico

`JSON.stringify` preserva a ordem de inserção das chaves. O payload é montado a
partir de um *spread* do corpo da requisição: uma reordenação inocente de campos
mudaria o hash do mesmo conteúdo, e o efeito não seria um erro visível — seria
um reenvio legítimo classificado como `IDEMPOTENCIA_CONFLITO`.

**Correção** `canonicalizar()` ordena chaves em qualquer profundidade e
normaliza `undefined` para `null`. Teste com expectativa independente.

### A-10 · Médio · Escalonamento contado como divergência

`DIVERGENTE` acumulava duas situações diferentes: revisores que **discordaram** e
revisores que **concordaram em pedir orientação**. `avaliarConferencia` já
distinguia as duas no momento da conferência, mas a informação morria ali — o
estado persistido é o mesmo. Quem abrisse a fila depois via "divergência" onde
houve pedido de orientação, e qualquer taxa de divergência calculada sobre o
estado contaria escalonamento como conflito.

**Correção** `naturezaDaPendencia()` reconstrói a classificação a partir da
trilha (que é append-only e é a fonte — um campo paralelo poderia divergir
dela); o detalhe do caso devolve `naturezaPendencia`; a tela mostra
**"Aguardando orientação da supervisão"** em vez de acusar conflito.

Verificado pela camada HTTP nos dois sentidos, inclusive o caso que mais
importa: mesmo resultado com **relação diferente** (`MESMO_ESTABELECIMENTO` x
`ESTABELECIMENTOS_MESMA_RAIZ`) é divergência de verdade — é aí que mora a fusão
indevida.

### A-11 · Médio · A documentação descrevia errado o que depende de runtime

O arquivo de continuidade listava três itens como "dependentes da identidade de
runtime". **Dois não dependem**: `UNIQUE` e `FOREIGN KEY` são aplicados pelo
mecanismo de integridade do SQL Server para qualquer principal, inclusive
`sysadmin`. O que muda entre identidades é **permissão**, não integridade.

Os dois foram implementados e passam (§5). A descrição incorreta foi substituída
por um comentário que explica a distinção no próprio script.

### A-12 · Baixo · Observações que não foram corrigidas, e por quê

- **`npm run curadoria:treino -- --limpar` apaga decisões e eventos** dos casos
  `TREINO-*`, rodando como migrator — ou seja, contorna a garantia *append-only*.
  É limitado às próprias fixtures e é o comportamento correto para um *sandbox*
  de treinamento, mas merece ficar registrado.
- **A limpeza do treino não remove as marcas de idempotência.**
  `dq.curadoria_idempotencia` não entra no `--limpar`, então chaves usadas numa
  sessão sobrevivem à limpeza. Consequência prática pequena (as chaves são
  geradas pelo navegador e não se repetem), mas uma sessão de treinamento que
  reutilizasse uma chave receberia o desfecho antigo. Encontrado ao conferir o
  estado do laboratório no fim desta revisão — a linha deixada pela própria
  revisão foi removida.
- **`ESTABELECIMENTOS_MESMA_RAIZ` não exige dupla revisão** quando o caso não
  afeta a certidão e não há valor proposto. É uma afirmação sobre relação entre
  cadastros e poderia ser tratada como separação. Não foi alterado: mexer nisso
  é decisão da CP, não de revisão técnica.
- **A adjudicação não exige reserva** (`ACOES_QUE_EXIGEM_RESERVA` não a inclui).
  O `rowversion` impede sobrescrita concorrente e a segregação impede que o
  adjudicador tenha votado, então o risco é baixo. Registrado.

---

## 4. Permissões e identidade de runtime — a maior correção de rumo

O relatório anterior dava três itens como bloqueados por falta de identidade de
runtime. **Os três estavam verificáveis neste ambiente**, e agora estão
verificados.

Também é preciso corrigir uma leitura minha, feita no meio da revisão e
publicada aqui para não se perder: eu havia concluído que o principal
`mvp_runtime` não existia e que os blocos `GRANT`/`DENY` das migrations teriam
sido pulados. **Estava errado** — a consulta que usei filtrava *roles*.
`mvp_runtime` é um **role de banco**, existe, e os blocos foram aplicados: 47
permissões ligadas à curadoria, com os `DENY` nos lugares certos.

| Item | Antes | Agora |
|---|---|---|
| `UNIQUE (caso_id, rodada, autor_user_id)` | "depende de runtime" | **verificado** — o banco recusa o voto duplicado, e aceita o mesmo autor em outra rodada (a *unique* não é larga demais) |
| FKs de `curated.*` para `dq.curadoria_decisoes` | "depende de runtime" | **verificado** nos dois sentidos: vínculo sem decisão é recusado, e **com decisão real é aceito** (sem essa metade, a primeira poderia ser um falso positivo) |
| *Append-only* por `DENY` | "depende de runtime" | **verificado com a identidade de runtime real** |

A terceira exigia mesmo um principal não privilegiado — a sessão de trabalho é
`sysadmin` por herança do grupo Administradores, e `DENY` não restringe
`sysadmin`. A saída foi executar a prova com **token restrito**
(`runas /trustlevel:0x20000`), que remove o grupo do token. O script de
permissões, que ignorava por completo as tabelas da curadoria, foi estendido:

```
[perm] OK  dq.curadoria_decisoes    UPDATE efetivo=0 esperado=0
[perm] OK  dq.curadoria_decisoes    DELETE efetivo=0 esperado=0
[perm] OK  audit.curadoria_eventos  UPDATE efetivo=0 esperado=0
[perm] OK  audit.curadoria_eventos  DELETE efetivo=0 esperado=0
[perm] OK  app.user_perfis_curadoria INSERT efetivo=0 esperado=0
[perm] 74/74 regras corretas.
[perm] MENOR PRIVILEGIO CONFIRMADO com a identidade da aplicacao.
```

Eram 38 regras; passaram a 74. **A trilha de decisões é comprovadamente
append-only para a aplicação.**

---

## 5. Verificações executadas

### Gates que não alteram banco

| Comando | Resultado | Duração |
|---|---|---|
| `npm run lint:bom` | OK, 344 arquivos rastreados | — |
| `npm run check` | **62 arquivos / 947 testes / exit 0** | 44 s |
| `npm run check:tests` (novo) | exit 0 | — |
| `npm run build` | exit 0 | 11 s |

Nenhum teste `.skip`, `.only`, `.todo`, `xit` ou `xdescribe` em toda a suíte —
verificado por varredura, não por confiança.

### Integração contra SQL Server

`npm run curadoria:verificar` — **27/27** (eram 21). Além das 21 originais:
unicidade de voto por rodada (duas verificações, incluindo o oráculo negativo),
FKs da camada curada (três verificações, incluindo a metade positiva), e uma
linha que **declara explicitamente** o que aquela identidade não consegue provar,
em vez de produzir um verde enganoso.

As 21 originais foram confirmadas como SQL real: o *pool* conecta e reporta
`database=mvp_certidoes_lab, instancia=MVPCERTIDOES`. Não caem em *fake*, *mock*
nem `sql.js`.

### Trajetórias de migration (novo: `npm run appdb:trajetorias`)

Em bancos temporários criados e removidos pelo próprio script, com prefixo fixo
e recusa a qualquer nome fora dele:

```
OK | trajetoria 1 — banco NOVO vai do zero ate a 0005 — aplicadas=5
OK | trajetoria 3 — REENTRADA com tudo aplicado nao executa nada e nao falha
OK | trajetoria 2a — banco parado na 0002 (estado compativel anterior)
OK | trajetoria 2b — UPGRADE 0002 -> 0005 aplica exatamente as tres pendentes
OK | esquema resultante do UPGRADE e identico ao da instalacao NOVA — 247 colunas
OK | objetos legados da 0001/0002 continuam presentes apos a 0005
6/6 OK.
```

A comparação de esquema entre instalação nova e upgrade é o que impede uma
bomba-relógio: dois caminhos que chegam a esquemas diferentes só divergem em
produção. Nenhuma migration aplicada foi alterada.

### Aplicação em execução

Instância **isolada** (porta 8099, cópia do SQLite no diretório temporário,
identidade de runtime não privilegiada) — a instância de homologação na 8081 não
foi tocada.

```
login              -> 200
situacao           -> 200 | habilitado=true disponivel=true provisionado=true
fila OPERACAO      -> 200 total=0      (a fila de operação está vazia)
fila INVESTIGACAO_REGRA -> 200 total=6 (os casos de treino)
assumir            -> 200
decisao            -> 200 AGUARDANDO_CONFERENCIA
reenvio            -> 200 (desfecho original, nada gravado de novo)
chave reusada      -> 409 IDEMPOTENCIA_CONFLITO
auto-conferencia   -> 409 SEGREGACAO_FUNCOES
origem estranha    -> 403 (CSRF)
```

Depois disso o laboratório foi devolvido ao estado anterior: casos de treino
recriados, perfis concedidos revogados, instância encerrada.

### Mutação real do invariante mais caro

`ACOES_COM_SEGREGACAO` foi esvaziado temporariamente. **Três testes falharam**,
incluindo o de fluxo HTTP. A mutação foi revertida e a reversão conferida por
`git diff` limpo. Nenhuma mutação ficou no commit.

---

## 6. Onde cada domínio realmente persiste

| Domínio | Armazenamento | Observação |
|---|---|---|
| Autenticação, sessão, usuários | **sql.js** (`data/app.sqlite`) | escritor único garantido por lock entre processos |
| Auditoria geral, histórico, feedback | **sql.js** | idem |
| Curadoria (casos, decisões, propostas, idempotência, eventos) | **SQL Server** `mvp_certidoes_lab`, conexão própria sob `CURADORIA_ENABLED` | padrão `false` |
| Camada curada (`curated.*` nova) | **SQL Server** — esquema existe, **nenhuma linha é escrita por código de produção** | ver §7 |
| Camada saneada legada | **sql.js** | lida pela certidão só com `ENABLE_SANEAMENTO_LAYER=true` (padrão `false`) |

**`CURADORIA_ENABLED` não é o corte de provider** — confirmado.
`APP_PERSISTENCE_PROVIDER` continua `sqljs`, os 9 consumidores síncronos seguem
pendentes e inalterados, `cutoverReadiness` continua recusando o corte, e o
startup continua recusando `sqlserver`. Não há escrita dupla nem *fallback*
silencioso de SQL Server para sql.js: quando o banco próprio não responde, a
resposta é 503 tipado, verificado em teste.

---

## 7. O que não existe, e precisa ser dito sem rodeio

**A publicação na camada curada não está implementada.** Existe o esquema
(migration 0004) e existe o avaliador de elegibilidade
(`avaliarElegibilidadePublicacao`), que é rigoroso e recusa por padrão. **Não
existe nenhum código de produção que escreva em `curated.*`** — a única
escrita no repositório inteiro está no script de verificação. A rota
`/publicacao` avalia e não publica. A tabela `curated.entidade_canonica` tem
0 linhas.

Isso é coerente com o que os comentários do serviço dizem, mas a tabela de
fatias do arquivo de continuidade apresenta a "camada curada" como entregue, o
que se presta a mal-entendido.

**A fila de operação está vazia e continuará vazia.** `deteccao.ts` é um módulo
puro, testado, com triagem e prioridade explicável — e nada lê a réplica para
produzir achados. Não há *job*, não há adaptador de leitura, não há checkpoint.
Confirmado pela API: `fila OPERACAO -> total=0`.

**A camada legada continua sendo o que era.** `buscarCanonicaPorHash()` segue
selecionando por `r.status = 'concluido'` e é consumida por `pjCertidaoService`
através de `consultarCamadaSaneada`, atrás de `ENABLE_SANEAMENTO_LAYER` (padrão
`false`). Esta branch **não tocou** nesse caminho — corretamente, porque a
camada nova não tem dados. Mas o achado 2.C **não foi resolvido**: ele foi
resolvido *no modelo novo*, que ninguém usa ainda.

**A primeira certidão está intacta.** `pjCertidaoService.ts`, `chaveCanonica()`,
`rbac.ts` e `saneamentoRoutes.ts` não aparecem no diff — verificado, não
assumido. E como nada escreve em `curated.*`, não há caminho pelo qual curadoria
inelegível alcance a certidão. A integração futura é que vai exigir os *gates* de
regressão descritos no roteiro.

---

## 8. Gates G01–G20

| Gate | Situação | Evidência |
|---|---|---|
| G01 — diff e números reconciliados | **aprovado** | §2; 8 commits, 52 arquivos, 10.930 inserções / 3 remoções |
| G02 — build, BOM, check, typecheck dos testes | **aprovado** | §5; typecheck de testes passou a existir (A-06) |
| G03 — migrations nova/upgrade/reentrada | **aprovado** | `npm run appdb:trajetorias` 6/6, com equivalência de esquema |
| G04 — 21 testes SQL identificados, *fakes* não contados | **aprovado** | 27/27 contra SQL Server; *pool* confirmado |
| G05 — runtime mínimo provado | **aprovado** | 74/74 com identidade de runtime real (§4) |
| G06 — reserva, decisão, conferência, adjudicação concorrentes | **aprovado com ressalva** | reserva concorrente (3 simultâneas, 1 vencedor) e trava de versão verificadas no servidor; **publicação e reabertura não têm implementação para testar** |
| G07 — idempotência resiste a resposta perdida e concorrência | **aprovado** | A-01, corrigido e verificado contra o banco real |
| G08 — autenticação, autorização por objeto, CSRF, IDOR, DTOs pela API | **aprovado** | 24 casos HTTP + CSRF verificado na aplicação em execução (403) |
| G09 — dois usuários completam o fluxo sintético | **aprovado com ressalva** | completo pela camada HTTP com dois usuários distintos; **no navegador não é possível hoje**: não existe rota para criar o segundo usuário (A-05) |
| G10 — escalonamento distinguível de divergência | **aprovado** | A-10; domínio, DTO e tela. **Não há painel de indicadores** para verificar métrica |
| G11 — cluster contraditório e homônimos não são fundidos | **aprovado** | *blocking* 1:N verificado no servidor (dois homônimos sob o mesmo hash); concordância exige mesmo resultado **e** mesma relação, verificado por HTTP |
| G12 — legado concluído não é aceito como curadoria aprovada | **aprovado com ressalva** | o modelo novo recusa por construção; o caminho legado **continua existindo** atrás de flag desligada (§7) |
| G13 — primeira certidão mantém invariantes | **aprovado** | arquivos intocados, verificado por diff; nenhum caminho de curadoria alcança a certidão |
| G14 — detector com integração real ou bloqueio honesto | **bloqueado** | não há job nem adaptador; o bloqueio é honesto, mas o pacote executável para o DBA **não existe** |
| G15 — snapshot, cobertura e atualidade chegam à decisão | **aprovado com ressalva** | o contrato existe e `fonteSustentaPublicacao` devolve `false` corretamente; `snapshotId` dos casos é `null` porque nada os produz a partir de fonte real |
| G16 — dez tutoriais correspondem à interface | **reprovado** | ver §8.1 |
| G17 — treino isolado de operação e da amostra | **aprovado** | filas separadas, prefixo `TREINO-`, recusa fora de `FONTE_MODO=demo`; e agora a fila de treino é **alcançável** (A-04) |
| G18 — produção somente leitura travada, nenhuma origem recebeu escrita | **aprovado** | `production_readonly` exige dois reconhecimentos; `etcm` não foi tocada em nenhum momento desta revisão |
| G19 — reinício não perde decisão nem cria estado enganoso | **aprovado com ressalva** | decisão + transição + proposta + evento + marca de idempotência são uma transação única, verificado; reinício **durante** a transação não foi testado (exigiria derrubar o servidor no meio) |
| G20 — documentação reflete só evidências executadas | **aprovado** | este documento e a continuidade foram reescritos com os números reproduzidos |

### 8.1 Por que o G16 foi reprovado

Mapeei os dez tutoriais exigidos contra o conteúdo real dos seis documentos, em
vez de contar arquivos. **Os dez assuntos estão cobertos em algum lugar** — a
reprovação não é por ausência de conteúdo:

| # | Assunto | Onde aparece |
|---|---|---|
| 1 | entender o trabalho, acessar a fila | `MANUAL_REVISOR` §1–§3 |
| 2 | duplicidade com mesmo CNPJ | `ROTEIRO_TREINAMENTO` (exercício) |
| 3 | CNPJ ausente | `GUIA_RAPIDO`, `MANUAL_REVISOR`, `ROTEIRO_TREINAMENTO` |
| 4 | homônimo, filial, nome histórico | 5 documentos — é o mais bem coberto |
| 5 | segunda revisão e divergência | 6 documentos |
| 6 | dado antigo, fonte indisponível, concorrência | 5 documentos |
| 7 | datas e registros históricos incomuns | só `FAQ_E_GLOSSARIO`, de passagem |
| 8 | publicação, reabertura, correção na origem | 4 documentos |
| 9 | indicadores e encerramento do dia | **uma frase**, dizendo que casos por hora não é indicador de qualidade |
| 10 | supervisor e treinamento inicial | 5 documentos |

Reprova por três razões objetivas:

1. **Não são dez tutoriais.** São seis documentos temáticos. O roteiro pede, para
   cada tutorial, objetivo, perfil e pré-requisito, passos com controles reais,
   exercício sintético, resultado esperado, erros comuns e canal de apoio.
   `MANUAL_REVISOR`, `MANUAL_CONFERENTE_SUPERVISOR` e `ROTEIRO_TREINAMENTO` têm
   quase toda essa estrutura; `GUIA_RAPIDO` e `FAQ_E_GLOSSARIO` não têm exercício
   nem canal de apoio, e não deveriam mesmo ter — são outro gênero de texto.
2. **O tutorial 9 não pode corresponder à interface**, porque não existe tela de
   indicadores nem endpoint que os calcule. Escrevê-lo hoje seria descrever algo
   que não existe.
3. **Não há nenhuma captura de tela.** O relatório anterior registrou isso como
   escolha deliberada — correta, e mantida: nenhuma imagem foi fabricada nesta
   revisão. Agora que a tela é utilizável (A-04, A-05, A-02), as capturas
   passaram a ser *possíveis*, o que antes não eram.

**O que a revisão corrigiu nos manuais**, já que a tela mudou: a preparação do
`ROTEIRO_TREINAMENTO` passou a citar `npm run curadoria:perfis` e o seletor de
fila (antes mandava "criar um usuário e atribuir perfis", sem dizer como — e não
havia como); `MANUAL_REVISOR` ganhou a explicação das três filas e do aviso de
usuário não provisionado; `ROTEIRO_HOMOLOGACAO` ganhou os itens de verificação
correspondentes. Nenhum manual citava elemento de tela inexistente — isso foi
conferido rótulo a rótulo.

---

## 9. Pendências, por responsável

**Raphael / equipe técnica**

1. Rota ou script de **criação de usuário** e a decisão sobre o cadastro
   duplicado entre sql.js e SQL Server (A-03, A-05). Enquanto não houver, o
   fluxo dos dois servidores não roda no navegador.
2. **Job de detecção** sobre a réplica: adaptador somente leitura, checkpoint
   durável, cobertura declarada, *fingerprint* idempotente (G14).
3. **Escrita** na camada curada, com transação única e vínculo às decisões que a
   sustentam (§7).
4. Fechar a **dívida de typecheck** dos três arquivos nomeados em
   `tsconfig.server.tests.json`.
5. **Capturas de tela** dos manuais, a partir da instalação, com casos
   sintéticos — agora possíveis, porque a tela ficou utilizável. E reorganizar o
   conteúdo nos dez tutoriais com a estrutura pedida (§8.1). O tutorial 9
   depende de existir uma tela de indicadores.

**Coordenadoria Processual (Ramon)**

6. Homologar a **política de dupla revisão** como proposta operacional, incluindo
   o tratamento de `ESTABELECIMENTOS_MESMA_RAIZ` (A-12) e o uso de `DIVERGENTE`
   para escalonamento.
7. Definir se o **adjudicador** pode ter votado antes (hoje a opção conservadora
   está implementada).

**DBA**

8. Criar um **login dedicado** de runtime, para que a prova de menor privilégio
   não dependa de token restrito de uma conta administrativa.
9. Responder o **mecanismo real de atualização da réplica** e a sua periodicidade
   — sem isso `fonteSustentaPublicacao` continua, corretamente, `false`.

**NTI**

10. Autorizar (ou não) a leitura da réplica pelo job, e a topologia de rede.

---

## 10. Avaliação final

**Pronto para continuar em laboratório.** Não é "pronto para piloto
supervisionado", e a razão é objetiva: até esta revisão o módulo **não podia ser
usado por ninguém** — não havia como atribuir perfil, o primeiro botão do fluxo
não funcionava e a fila de treino era invisível. Esses três impedimentos foram
corrigidos e verificados, mas o piloto ainda depende de criar os dois usuários
da CP, coisa que a aplicação não sabe fazer.

O que a revisão encontrou de bom, e vale registrar com a mesma clareza: o núcleo
de domínio é sólido e bem raciocinado, a concorrência otimista está correta
contra o motor real, a segregação de funções resiste a mutação, as migrations
são aditivas e reentrantes, o menor privilégio é real, e as recusas são tipadas
em vez de genéricas. Os defeitos encontrados estavam nas **costuras** — entre
camadas, entre armazenamentos, entre o teste e o navegador — que é exatamente
onde um relatório escrito por quem construiu tende a não olhar.

Nada aqui autoriza emissão de certidão, e nenhuma conclusão deste documento
substitui homologação institucional.
