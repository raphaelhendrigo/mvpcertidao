# Fechamento de lacunas — preparação do piloto supervisionado

> **O que este documento é.** O registro da rodada que fechou as lacunas
> apontadas pela revisão independente. Cada afirmação tem o comando que a
> produziu e o número que ele devolveu.
>
> **O que este documento não é.** Não é homologação institucional. Nada aqui foi
> validado pela Coordenadoria Processual, pelo DBA ou pelo NTI. Os dados são
> sintéticos; o banco tocado é o de laboratório; a base `etcm` **não foi tocada**
> em nenhum momento.

| | |
|---|---|
| Data | 2026-09-18 |
| Branch | `feat/saneamento-assistido-curadoria` (local) |
| HEAD ao iniciar | `04c5850` |
| HEAD ao encerrar | o último commit desta rodada |
| Commits criados | os de `04c5850..HEAD` — `git rev-list --count 04c5850..HEAD` |
| Diff acumulado | `git diff --shortstat 04c5850..HEAD` (na medição do fechamento: 81 arquivos, 15.830 inserções, 447 remoções — o número cresce a cada commit de correção deste próprio documento) |
| Publicado no GitHub | **não** — nenhum push, nenhum PR, nenhum merge |
| Ambiente | Windows 10, SQL Server 2022 **Express** (instância `MVPCERTIDOES`), banco `mvp_certidoes_lab` |
| Identidade de runtime | token restrito (`runas /trustlevel:0x20000`); a conta da sessão é `sysadmin` por herança do grupo Administradores |

---

## 1. Reprodução do baseline

Executado **antes** de qualquer alteração, em `04c5850`.

| Item | Relatado pela revisão | Reproduzido | Observação |
|---|---|---|---|
| HEAD e árvore limpa | `04c5850`, limpa | **confirmado** | `git status --porcelain` vazio |
| Suíte | 62 arquivos / 947 testes / exit 0 | **confirmado** — 62/947, exit 0, 31 s | — |
| `npm run build` | exit 0 | **confirmado** — 11 s | — |
| `npm run check:tests` | exit 0 | **confirmado** — 7 s | — |
| `npm run lint:bom` | OK, 344 arquivos | **confirmado** | — |
| `npm run curadoria:verificar` | 27/27 | **confirmado** — 27/27 | — |
| `npm run appdb:trajetorias` | 6/6 | **confirmado** — 6/6 | — |
| `npm run appdb:permissoes` | 74/74 | **confirmado com ressalva** — 74/74 | **só com token restrito**; em terminal elevado o script recusa, corretamente |
| Fila `OPERACAO` | zero casos | **confirmado** | — |
| Camada `curated.*` | zero publicações por código de produção | **confirmado** | — |
| Corte global | bloqueado, 9 consumidores síncronos | **confirmado** — continuam 9 | inalterado por esta rodada |
| `.skip` / `.only` / `.todo` | nenhum | **confirmado** — varredura vazia | reconferido ao final |

### 1.1 Divergências encontradas na reprodução

Duas, e as duas importam.

**(a) A dívida de typecheck era MAIOR do que a primeira medição indicou.**
Minha medição inicial acusou 26 erros em 2 arquivos. Estava errada: eu havia
canalizado a saída do `tsc` por `head`, e o `SIGPIPE` matou o compilador no meio.
Medida corretamente, a dívida era de **68 erros em 3 arquivos** — que é o número
que a revisão independente havia registrado. O erro era meu, não do relatório.

**(b) A afirmação de que "não existe rota para criar usuário" estava errada.**
`POST /api/auth/users` **existe** e está registrada (`src/server/auth/authRoutes.ts`),
protegida por `requireRole("admin")`. O que não existia era: interface que a
alcançasse, efeito dela no banco da curadoria e caminho de atribuição de perfil.
Criar usuário por ali produzia exatamente o usuário órfão descrito no achado
A-03 — então a conclusão prática do relatório estava certa, mas o fato citado
não.

---

## 2. Números ao final da rodada

| Gate | Antes | Depois | Comando |
|---|---|---|---|
| Suíte | 62 / 947 | **69 arquivos / 1.092 testes / exit 0** (38 s) | `npx vitest run` |
| `npm run check` completo | exit 0 | **exit 0** (56 s) | `npm run check` |
| Typecheck dos testes | exit 0, com **3 arquivos excluídos** | **exit 0, `exclude` VAZIO** | `npm run check:tests` |
| Dívida de typecheck | 68 erros em 3 arquivos | **0** | `tsc` com `exclude: []` |
| Build | exit 0 | **exit 0** (13 s) | `npm run build` |
| BOM | 344 arquivos | **382 arquivos, OK** | `npm run lint:bom` |
| Integração SQL Server | 27/27 | **46/46** | `npm run curadoria:verificar` |
| Trajetórias de migration | 6/6 (até `0005`) | **6/6 (até `0007`)** | `npm run appdb:trajetorias` |
| Menor privilégio | 74/74 | **86/86** | `npm run appdb:permissoes` (token restrito) |
| Fluxo do piloto (HTTP real) | não existia | **37/37** | `npm run curadoria:piloto` |
| Reinício entre etapas | não existia | **2/2 + 5/5** | `npm run curadoria:reinicio antes\|depois` |
| Backup e restauração | não existia | **8/8** | `npm run curadoria:recuperacao` (ver nota) |

> **Nota sobre `curadoria:recuperacao`.** O 8/8 é o resultado com o laboratório
> **populado**: a simulação de divergência precisa de ao menos uma projeção para
> apagar. Com o laboratório limpo — que é como ele foi deixado ao final desta
> rodada — o script reporta **6/6** e declara a etapa como *PULADA*, dizendo qual
> comando rodar antes. Para reproduzir o 8/8: `npm run curadoria:piloto` e depois
> `npm run curadoria:recuperacao`.

Migrations aplicadas nesta rodada: **`0006`** (projeção de principal) e
**`0007`** (execuções do detector). As migrations `0003`, `0004` e `0005` **não
foram alteradas**.

### 2.1 Estado em que o laboratório foi deixado

`npm run curadoria:piloto:limpar -- --confirmar` devolveu o banco ao estado
anterior aos ensaios: **1 usuário** (o administrador original), **zero**
projeções, **zero** decisões, **zero** publicações, **zero** execuções de
detector e os **6** casos de treinamento de volta em `NOVO`. A instância isolada
da porta 8099 foi encerrada; a de homologação (8081) não estava no ar e não foi
tocada.

---

## 3. Identidade e provisionamento — a decisão e o porquê

A ADR-022 compara as três alternativas exigidas e escolhe a **projeção explícita
de principal**. O resumo do raciocínio:

- **Converter todo o domínio de identidade para SQL Server** é o alvo declarado
  pela ADR-020, e continua **bloqueado**: `cutoverReadiness` lista 9 consumidores
  síncronos e o startup recusa `APP_PERSISTENCE_PROVIDER=sqlserver`. Converter só
  a identidade criaria uma terceira topologia, pior que as duas atuais.
- **Manter o `app.users` *shadow* como duplicação implícita** é o estado que a
  rodada encerrou, e a razão é específica: o `id` só coincidia entre os dois
  bancos por efeito colateral do `IDENTITY_INSERT` da migração *shadow*. Esse
  número é a **chave de autoria de uma decisão institucional**, e ele coincidia
  por acidente. Um usuário criado depois daquela cópia recebe id de outra
  sequência.
- **A projeção explícita** vincula o principal do SQL Server ao identificador
  **imutável** do usuário na fonte, por `(origem, origem_user_id)` — nunca por
  nome, nunca por coincidência de sequência.

### O que mudou no código

- `SujeitoCuradoria.usuarioId` virou `number | null` e passou a ser o **principal**,
  resolvido por `carregarSujeito`. O compilador passou a exigir a checagem em
  toda escrita: era esse `null` implícito que deixava a autoria apontar para o id
  errado.
- Os testes usam principal **diferente** do id de sessão de propósito. Repetir a
  coincidência não provaria que a resolução funciona.
- `listarPerfisDoUsuario` filtra `revogado_em IS NULL`. Sem esse filtro, a
  revogação não teria efeito nenhum sobre a autorização.
- A `0005` negava INSERT/UPDATE ao runtime dizendo que a atribuição seria "em
  rota própria". A rota nunca existiu e **não podia** existir: o DENY deixava o
  migrator como único escritor. A `0006` concede INSERT/UPDATE e **mantém o DENY
  de DELETE** — revogar marca `revogado_em`, e é isso que torna o ato auditável.

### Falha parcial

A intenção é registrada no sql.js **antes** de tocar o SQL Server, porque é o
lado que continua de pé quando o outro cai. Se a projeção falhar, o pedido fica
`PENDENTE_SINCRONIZACAO` e a rota responde **202** — "aceito, incompleto,
retomável". A reconciliação pergunta se o principal já existe antes de projetar,
então retomar não cria segunda identidade. **Nenhuma transação distribuída é
simulada.**

Dois defeitos reais foram encontrados pelos testes de queda do banco e
corrigidos: a resolução do principal do ator estava **fora** do `try` (a exceção
escapava e virava 500 depois de o usuário já existir), e a mesma consulta
abortava a reconciliação inteira antes de avaliar qualquer pendência.

---

## 4. Como criar, atribuir, revogar e reconciliar os dois usuários

Procedimento completo em `RUNBOOK_PROVISIONAMENTO.md`. Em resumo:

1. Administrador entra e abre **Usuários**.
2. Preenche nome, escolhe papel `Analista` e marca **Revisor (CP)** + **Conferente
   (CP)** para cada um dos dois servidores.
3. Clica **Provisionar**. A senha inicial aparece **uma única vez**, é gerada pelo
   servidor e não fica armazenada em claro.
4. O servidor entra e o sistema **não deixa passar**: abre direto a tela de
   definir senha. Ao concluir, todas as sessões são encerradas.
5. Revogar: botão na linha da pessoa, com motivo obrigatório e opção de
   desabilitar o acesso. Nada é apagado.
6. Reconciliar: botão no topo, quando houver pendente.

Verificado ponta a ponta em `npm run curadoria:piloto` (37/37), contra a
aplicação em execução.

---

## 5. Detector, réplica, checkpoint e a fila de OPERAÇÃO

| | Estado |
|---|---|
| **Implementação** | **pronta** — migration `0007`, `execucaoDeteccao`, `leitorFonte`, `jobDeteccao`, CLI e rotas de observação |
| **Integração na réplica** | **não executada** — depende da conta de leitura e da autorização de rede |
| **Dados avaliados pela CP** | **não** — depende do item acima |
| **Fila `OPERACAO`** | **vazia**, e a tela de indicadores diz isso com todas as letras |

O que a implementação garante, verificado por teste automatizado
(`jobDeteccao.test.ts`, 14 casos):

- retomada da **mesma** execução a partir do checkpoint, sem reler desde o início
  e sem duplicar caso;
- cancelamento que para **no limite do lote seguinte**, com checkpoint gravado;
- truncamento por teto de casos ou de lotes que **impede** o estado `CONCLUIDO`;
- total não declarado pela fonte que torna a cobertura **não calculável** — e a
  execução `PARCIAL`;
- exclusividade por escopo, por índice único filtrado no banco **próprio**;
- `OPERACAO` recusando execução em modo `demo` ou sem `snapshotId`.

O preflight recusa modo divergente, banco inesperado, schema incompatível e
identidade `sysadmin` na fonte — porque com privilégio de escrita, "zero escrita"
seria promessa do código e não propriedade do banco.

O pacote executável para o DBA/NTI está em **`PACOTE_DBA_NTI_REPLICA.md`**:
consulta real com tabelas e colunas já inventariadas, permissões mínimas (SELECT
em **duas** tabelas), preflight, *dry run*, como comprovar zero escrita por
Extended Events, cancelamento/retomada/reconciliação e matriz de
responsabilidade.

---

## 6. Publicação em `curated.*`

**Antes desta rodada, nenhum código de produção escrevia em `curated.*`.** Agora
escreve, numa transação única: revalidação de estado e versão, publicação, vínculo
com as **decisões**, entidade canônica, supersessão da anterior, transição do
caso, evento *append-only* e marca de idempotência. Se uma etapa falhar, nenhuma
acontece.

Verificado contra o SQL Server (`npm run curadoria:verificar`, 46/46):

- publicação completa e estado do caso alterado na **mesma** transação;
- publicação apontando para as decisões que a sustentam;
- evento de auditoria gravado junto;
- contrato de conteúdo aprovado encontrando a entidade vigente;
- **reenvio** com a mesma chave devolvendo a publicação já criada;
- mesma chave com payload diferente → `IDEMPOTENCIA_CONFLITO`;
- reabertura: publicação **preservada** e marcada revertida, entidade
  **suspensa** (`ativa = 0`), contrato aprovado deixando de encontrá-la, e o
  histórico continuando a mostrar a revertida.

### Um defeito real, encontrado pela verificação contra o banco

O serviço avaliava a elegibilidade **antes** de consultar a chave de
idempotência. Depois de publicar, o caso sai de `VALIDADO`, então o reenvio
recebia `ESTADO_NAO_VALIDADO` — e o supervisor concluiria que a publicação não
aconteceu. É o achado A-01 se repetindo num caminho novo. Corrigido, com teste de
regressão (`publicacaoFluxo.test.ts`).

O escopo do hash também estava errado pelo mesmo motivo de fundo: `relacao` e
`chavesOrigem` são lidas do caso e da proposta, ou seja **mudam** depois da
publicação. Agora o hash é ator + caso + motivo.

### A atualidade da fonte bloqueia a publicação, e isso é correto

Com a configuração real desta instalação, publicar é recusado com
`FONTE_DESATUALIZADA`: o mecanismo de atualização da réplica não foi confirmado
com o DBA. A verificação prova **os dois lados** — que a configuração real
bloqueia, e que a mecânica funciona quando a fonte sustenta. Para o segundo lado,
a avaliação de atualidade é **injetada explicitamente pelo script**, que declara
isso no próprio código.

---

## 7. Legado e certidão

- **A certidão não foi conectada a nada disto.** `pjCertidaoService.ts`,
  `chaveCanonica()`, `rbac.ts` e `saneamentoRoutes.ts` não aparecem no diff desta
  rodada — verificado, não assumido.
- **`ENABLE_SANEAMENTO_LAYER` continua `false`.** `CURADORIA_ENABLED` continua
  `false` por padrão, e **não** é o corte de provider.
- **Dois contratos separados, sem *fallback* entre eles:**
  - legado: `buscarCanonicaPorHash()` seleciona por `run.status = 'concluido'`;
  - aprovado: `buscarAprovadaPorCnpjHash()` seleciona por entidade **ativa**
    criada por publicação **não revertida**.

Quando não há publicação aprovada, a resposta é "não há" — nunca "então use o
último run concluído".

---

## 8. Indicadores, tutoriais e capturas

**Indicadores.** Tela nova (`Indicadores`), com agregados calculados no
**servidor**. As três regras que o módulo faz cumprir:

1. denominador zero é **"não calculável"**, com o motivo ao lado — nunca 100%;
2. **divergência e escalonamento são dois números**, nunca um. O estado
   persistido é o mesmo para quem discordou e para quem pediu orientação, e
   somá-los inflaria a taxa de conflito com casos em que ninguém discordou;
3. **não existe** acurácia, produtividade por pessoa ou ganho de qualidade —
   não há amostra que os sustente, e um painel com ranking mudaria o
   comportamento medido.

O denominador de "publicados sobre validados" vem da **trilha**, e não do estado
atual: um caso publicado já saiu de `VALIDADO`, e usar o estado atual daria um
denominador que encolhe a cada publicação, com a taxa subindo sozinha.

**Tutoriais.** `manuais/TUTORIAIS.md` — **dez** tutoriais, cada um com objetivo,
perfil, pré-requisitos, passos com os rótulos **exatos** da tela, exercício
sintético, resultado esperado, erro comum, recuperação e canal de apoio. Os
rótulos foram conferidos um a um contra o código da interface, e quatro foram
corrigidos por divergirem (as relações entre cadastros).

**Capturas.** Oito imagens reais em `capturas/`, geradas de uma instância
isolada na porta 8099, com dados sintéticos e identidade de runtime não
privilegiada. Detalhe de sanitização em `capturas/LEIA-ME.md`. Duas capturas
foram **refeitas** porque o arquivo não correspondia ao passo que o nome dizia
ilustrar.

Uma correção de interface saiu da conferência das capturas: a regra global
`input { width: 100% }` fazia a caixa de seleção ocupar a linha inteira e empurrar
o rótulo da competência para fora do painel. Numa tela que concede competência de
homologação, marcar a caixa errada tem consequência.

---

## 9. Matriz P01–P24

| Gate | Situação | Evidência |
|---|---|---|
| **P01** — baseline reproduzido | **APROVADO** | §1; 947/27/6/74 reproduzidos. Duas divergências explicadas em §1.1, uma delas erro de medição meu |
| **P02** — dois usuários criados, com perfil, autenticando e revogáveis | **APROVADO** | `curadoria:piloto` 37/37: quatro usuários provisionados pela aplicação, senha inicial única, troca forçada, revogação com sessão aberta |
| **P03** — falha entre sql.js e SQL Server visível e retomável | **APROVADO** | `provisionamentoService.test.ts`: queda do SQL Server → `PENDENTE_SINCRONIZACAO` + 202; reconciliação retoma sem duplicar; reconciliar duas vezes não cria nada a mais |
| **P04** — ninguém decide sem capacidade explícita | **APROVADO** | `curadoria:piloto`: auditor sem `curadoria.decisao.registrar`; `curadoria:verificar`: principal revogado zera o sujeito |
| **P05** — job retomável, cancelável, idempotente, declara parcialidade | **APROVADO** | `jobDeteccao.test.ts` 14 casos; `execucaoDeteccao.test.ts` 27 casos |
| **P06** — réplica integrada, **ou** pacote DBA/NTI executável | **APROVADO pelo pacote** | `PACOTE_DBA_NTI_REPLICA.md`. **A integração NÃO foi executada** — bloqueio externo |
| **P07** — `OPERACAO` só recebe caso com fonte e snapshot reais | **APROVADO** | `avaliarPedidoExecucao` recusa `demo` e ausência de snapshot; teste cobre os dois |
| **P08** — publicação exige decisão, proposta, evidência e fonte elegíveis | **APROVADO** | `publicacaoFluxo.test.ts` 15 casos; `curadoria:verificar` |
| **P09** — publicação, estado e auditoria atômicos; reenvio não duplica | **APROVADO** | `curadoria:verificar` 46/46, contra o SQL Server |
| **P10** — reabertura preserva histórico e trata a anterior explicitamente | **APROVADO** | entidade **suspensa** (`ativa = 0`), publicação marcada revertida, histórico mostrando as duas |
| **P11** — contrato aprovado separado do legado | **APROVADO** | `buscarAprovadaPorCnpjHash` x `buscarCanonicaPorHash`; sem *fallback* |
| **P12** — certidão e produção continuam desativadas | **APROVADO** | diff não toca `pjCertidaoService.ts`; flags `false`; 9 consumidores síncronos inalterados |
| **P13** — tela de indicadores existe, respeita autorização, não inventa métrica | **APROVADO** | `indicadores.test.ts` 19 casos; captura `05`/`06`; 403 para perfil sem acesso |
| **P14** — dez tutoriais correspondem à interface executada | **APROVADO** | `manuais/TUTORIAIS.md`; rótulos conferidos contra o código, quatro corrigidos |
| **P15** — capturas reais, sintéticas e sanitizadas | **APROVADO** | 8 imagens; `capturas/LEIA-ME.md`; duas refeitas por não corresponderem ao passo |
| **P16** — todo código e teste novo passa por typecheck | **APROVADO** | `exclude` **vazio**; dívida de 68 erros fechada; `npm run check` exit 0 |
| **P17** — dois navegadores concluem decisão e conferência; terceiro perfil resolve | **APROVADO com ressalva** | Fluxo completo e segregação verificados pela **API HTTP** com quatro sessões distintas e pela interface renderizada (capturas). **Não foi feita** uma sessão manual simultânea em dois navegadores por duas pessoas |
| **P18** — concorrência, idempotência, sessão expirada e falha após commit | **APROVADO** | `curadoria:piloto` (reenvio, conflito de chave, reserva de terceiro, sessão encerrada pela troca de senha); `curadoria:verificar` (reserva concorrente 3→1, trava de versão) |
| **P19** — reinício, indisponibilidade, backup/restauração e reconciliação | **APROVADO** | `curadoria:reinicio` 2/2 + 5/5 com o processo morto de fato; `curadoria:recuperacao` 8/8 |
| **P20** — menor privilégio e auditoria *append-only* | **APROVADO** | `appdb:permissoes` 86/86 com token restrito; DENY de DELETE em toda a área nova |
| **P21** — treino, operação e amostra separados | **APROVADO** | filas separadas; `FILA_NAO_PUBLICAVEL`; aviso permanente na tela; indicadores por fila |
| **P22** — nenhuma escrita na origem; logs sem segredo | **APROVADO** | `etcm` não foi tocada; `SQLSERVER_READONLY`; erros de conexão registram a classe, não a mensagem do driver |
| **P23** — documentação descreve o comportamento executado | **APROVADO** | este documento, ADR-022, três runbooks e o pacote DBA/NTI, com os comandos e números |
| **P24** — laboratório apto ao piloto supervisionado | **ver §11** | classificação final abaixo |

### Sobre P06 e P14, que o roteiro manda não aprovar de leve

- **P06 não é aprovado pela existência do código.** Ele é aprovado **pelo pacote
  entregue**, e o documento separa explicitamente as três coisas: implementação
  pronta (sim), integração executada (**não**), dados avaliados pela CP (**não**).
- **P14 não é aprovado pela presença de arquivos.** Os dez tutoriais foram
  escritos com a estrutura exigida e os rótulos foram conferidos contra o código
  da interface — quatro estavam errados e foram corrigidos.
- **P24 não é aprovado por inserção manual.** Os usuários funcionam pela
  aplicação; `npm run curadoria:perfis` continua existindo apenas como ferramenta
  de diagnóstico e recuperação.

---

## 10. Bloqueios restantes

| Bloqueio | Responsável | Efeito |
|---|---|---|
| Conta de leitura dedicada na réplica | **DBA** | sem ela, o detector não roda; a fila de `OPERACAO` continua vazia |
| Autorização de rede até a réplica | **NTI** | idem |
| Mecanismo e periodicidade de atualização da réplica | **DBA** | sem resposta, `fonteSustentaPublicacao()` devolve `false` e a publicação continua bloqueada — corretamente |
| Login dedicado de runtime | **DBA** | hoje a prova de menor privilégio depende de token restrito de uma conta administrativa |
| Homologação da política de dupla revisão | **CP (Ramon)** | inclui o tratamento de `ESTABELECIMENTOS_MESMA_RAIZ` e o uso de `DIVERGENTE` para escalonamento |
| Decisão sobre o adjudicador ter votado antes | **CP** | hoje está implementada a opção conservadora |
| Amostra-ouro rotulada | **CP** | sem ela, a comparação de métodos (fatia 7) continua sem insumo |

### Limitações desta rodada, ditas sem rodeio

- **Sessão manual simultânea em dois navegadores por duas pessoas não foi feita.**
  O fluxo foi exercitado por quatro sessões HTTP distintas e a interface foi
  renderizada e capturada, mas ninguém sentou em duas máquinas ao mesmo tempo.
  É o que o P17 registra como ressalva.
- **A restauração real de um backup sobre o banco de trabalho não foi feita.**
  O ensaio restaura numa cópia com outro nome. Restaurar por cima em plena sessão
  de trabalho seria destrutivo sem necessidade; o runbook descreve o
  procedimento e a reconciliação seguinte.
- **A comparação de métodos (fatia 7) continua não executada**, e nada de ML ou
  LLM foi instalado. Falta o insumo, não a ferramenta.

---

## 11. Classificação final

> ### PRONTO PARA PILOTO DE TREINAMENTO SINTÉTICO

**Por que não é "pronto para piloto supervisionado":** a fila de operação está
vazia e continuará vazia até o DBA liberar a conta de leitura e o NTI autorizar a
rota de rede. O critério do próprio roteiro é explícito: sem acesso à réplica, a
classificação máxima é esta.

**Por que não é "continuar em laboratório":** os quatro impedimentos que
sustentavam aquela classificação foram removidos e verificados contra a aplicação
em execução —

1. os dois servidores da CP **podem** receber conta e perfil individuais por um
   fluxo controlado, sem inserção manual e sem privilégio de migrator;
2. decisões e publicações ocorrem no banco próprio, sob runtime de menor
   privilégio comprovado (86/86);
3. dupla revisão e supervisão exigem usuários distintos, verificado pela camada
   HTTP e contra o SQL Server;
4. a recuperação de falha e de reinício está demonstrada, com o processo morto de
   fato;
5. os manuais correspondem às telas, e as capturas foram conferidas uma a uma;
6. CP, DBA e NTI têm suas decisões e responsabilidades identificadas no pacote.

**O que isso autoriza, em termos práticos:** treinar os dois servidores da CP na
fila sintética, com os dez tutoriais, medindo o fluxo real de ponta a ponta.

**O que isso não autoriza:** apresentar qualquer resultado como avaliação de
dados reais do e-TCM. Enquanto a réplica não for liberada, **não há dado real na
fila** — e o Tutorial 10 manda dizer isso ao time no primeiro dia.

Nada aqui autoriza emissão de certidão, e nenhuma conclusão deste documento
substitui homologação institucional.
