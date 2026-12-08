# ADR-022 — Identidade da aplicação e projeção de principal da curadoria

| | |
|---|---|
| Data | 2026-09-18 |
| Estado | **Aceita** |
| Contexto | Fechamento de lacunas para o piloto supervisionado da curadoria |
| Relacionada | ADR-020 (persistência SQL Server local), migrations `0003`, `0005`, `0006` |

## O problema

A autenticação, a sessão e o cadastro de usuários vivem em **sql.js**
(`data/app.sqlite`). As tabelas da curadoria vivem em **SQL Server**
(`mvp_certidoes_lab`), e três chaves estrangeiras apontam para o `app.users`
**daquele** banco:

- `FK_dq_curadoria_casos_reserva` (quem reservou o caso);
- `FK_dq_curadoria_decisoes_autor` (quem decidiu);
- `FK_app_perfis_curadoria_user` (quem recebeu perfil).

Os dois `app.users` só coincidem por causa da migração *shadow*, que copiou as
linhas preservando o `id` com `IDENTITY_INSERT` — privilégio de **migrator**.
Nada mantém os dois em sincronia: `AuthService.createUser` insere apenas no
sql.js. O primeiro usuário criado pela aplicação depois daquela cópia recebe
violação de FOREIGN KEY ao assumir um caso.

A revisão independente mitigou o sintoma (recusa tipada
`USUARIO_NAO_PROVISIONADO` em vez de 500) e deixou a causa em aberto. Esta ADR
decide a causa.

Um esclarecimento factual, porque a documentação anterior errava neste ponto: a
rota `POST /api/auth/users` **existe** e está registrada
(`src/server/auth/authRoutes.ts`), protegida por `requireRole("admin")`. O que
não existia era (a) qualquer interface que a alcançasse, (b) qualquer efeito
dela no banco da curadoria e (c) qualquer caminho de atribuição de perfil pela
aplicação. Criar o usuário pela rota existente produzia exatamente o usuário
órfão descrito acima.

## As alternativas avaliadas

### Alternativa 1 — converter agora o domínio inteiro de identidade para SQL Server

Mover usuários, sessões e autorização para o contrato assíncrono e para o SQL
Server, eliminando a duplicação na origem.

| Critério | Avaliação |
|---|---|
| Atomicidade | **Ótima.** Um único armazenamento; decisão e autoria na mesma transação. |
| Falha parcial | Deixa de existir na criação de usuário. |
| Recuperação | Backup único, restauração consistente. |
| Revogação | Imediata e transacional. |
| Multi-instância | Resolve também o escritor único do sql.js. |
| Migração futura | É o destino declarado pela ADR-020. |
| Segurança | Melhor: uma única superfície de credencial. |
| Esforço | **Proibitivo agora.** `cutoverReadiness` lista **9 consumidores síncronos** pendentes; o startup recusa `APP_PERSISTENCE_PROVIDER=sqlserver` justamente para não anunciar um corte que não aconteceu. Converter identidade sem converter o resto criaria uma terceira topologia, pior que as duas atuais. |

**Recusada nesta rodada** — não por mérito, mas por ordem. É o alvo; o corte de
provider é o pré-requisito, e ele continua bloqueado pelos mesmos 9 consumidores.

### Alternativa 2 — projeção explícita de principal no banco da curadoria

A autenticação continua em sql.js, que permanece a **fonte da identidade**. O
banco da curadoria passa a ter um registro **explícito e nomeado** do principal
correspondente, vinculado ao identificador imutável do usuário na fonte.

| Critério | Avaliação |
|---|---|
| Atomicidade | **Não existe entre os dois bancos, e o desenho não finge que existe.** A operação é modelada em duas etapas, cada uma com estado próprio. |
| Falha parcial | **Representada**: `PENDENTE_SINCRONIZACAO` é estado de primeira classe, não um erro perdido. |
| Recuperação | Retomada idempotente pela mesma chave; reconciliação explícita após restauração. |
| Revogação | **Soft**, com trilha: o vínculo é marcado revogado, nunca apagado, e a checagem ocorre no instante da gravação. |
| Multi-instância | O sql.js continua com escritor único (limitação herdada, não agravada). |
| Backup | **Dois backups, dois instantes.** Exige ordem declarada e reconciliação — ver runbook. |
| Migração futura | A projeção é exatamente a tabela de correspondência de que a Alternativa 1 precisará. Não vira trabalho jogado fora. |
| Segurança | O principal projetado **não é credencial**: nenhuma autenticação ocorre contra o SQL Server. |
| Esforço | Uma migration aditiva, um serviço, uma rota, uma tela. |

**Escolhida.**

### Alternativa 3 — manter o `app.users` *shadow* como duplicação implícita

É o estado atual: as linhas existem nos dois bancos porque alguém rodou a
migração *shadow* uma vez, e ninguém declarou que isso é um contrato.

| Critério | Avaliação |
|---|---|
| Falha parcial | **Invisível.** O usuário existe, autentica, abre a tela — e falha no primeiro clique que grava. |
| Revogação | Não existe: desabilitar no sql.js não diz nada ao SQL Server. |
| Recuperação | Depende de rodar de novo um script de migração de dados em modo migrator. |
| Correção da identidade | O `id` só coincide por efeito colateral do `IDENTITY_INSERT`. Um usuário criado depois recebe `id` de uma sequência diferente. **Dois usuários distintos podem receber o mesmo número em bancos diferentes** — e esse número é a chave de autoria da decisão. |
| Esforço | Zero. |

**Recusada explicitamente.** É a alternativa que o prompt proíbe manter
implícita, e a razão é a linha em negrito acima: a coincidência de `id` é uma
propriedade acidental que hoje sustenta a autoria de uma decisão institucional.

## A decisão

Adotar a **Alternativa 2**.

1. **A fonte da identidade continua sendo o sql.js.** Criar e autenticar usuário
   não muda de lugar.
2. **O banco da curadoria ganha `app.curadoria_principal`**, que declara: este
   principal do SQL Server corresponde àquele usuário da fonte. A
   correspondência é por `(origem, origem_user_id)` — o identificador
   **imutável** do usuário na fonte —, não por nome nem por coincidência de
   sequência.
3. **A igualdade de `id` deixa de ser exigida.** O serviço da curadoria passa a
   trabalhar com o **id do principal**, resolvido pela projeção. Onde os dois
   coincidem (usuários vindos da migração *shadow*), a reconciliação reaproveita
   a linha existente e a história de decisões é preservada.
4. **A atribuição de perfil só conclui depois da projeção.** Não há perfil
   concedido a usuário sem principal: seria competência órfã.
5. **Falha parcial é um estado, não uma exceção.** Se o SQL Server não responder
   depois de o usuário existir no sql.js, o provisionamento fica
   `PENDENTE_SINCRONIZACAO`, visível na tela e retomável pela mesma chave de
   idempotência, sem duplicar nada.
6. **Revogação é soft e auditada.** `app.user_perfis_curadoria` ganha
   `revogado_em` / `revogado_por` / `revogado_motivo`; o runtime recebe `UPDATE`
   e continua **sem** `DELETE`. Revogar não apaga decisões históricas — elas são
   da pessoa, e a trilha é append-only.
7. **Nenhuma transação distribuída é simulada.** Não há 2PC nem compensação
   automática silenciosa. O que existe é estado explícito e reconciliação
   idempotente.

## Por que a projeção escreve em `app.users` do SQL Server

As FKs da `0003` e da `0005` já apontam para `app.users(id)`, e as migrations
aplicadas não podem ser alteradas retroativamente. Logo a projeção precisa
materializar uma linha ali.

Isso tem uma consequência que é melhor dizer do que esconder: existe no SQL
Server uma linha com forma de usuário que **não é credencial**. `password_hash`
é `NOT NULL`, então grava-se um marcador que não é um hash bcrypt válido —
`verifyPassword` contra ele devolve `false` por construção, e nenhuma
autenticação ocorre contra esse banco de qualquer forma. Um teste fixa essa
propriedade para que ela não se perca por refatoração.

A alternativa seria uma tabela de principal independente com FKs próprias, o que
exigiria reescrever as três FKs de migrations já aplicadas. Não compensa.

## O que a decisão custa

- **Dois backups em instantes diferentes.** Restaurar o SQL Server para um ponto
  anterior pode deixar projeções sem contraparte, ou usuários da fonte sem
  projeção. O runbook declara a ordem de backup e o comando de reconciliação.
- **A revogação depende do momento da gravação.** Uma sessão aberta continua
  aberta; o que ela perde é a capacidade, verificada quando a decisão é gravada.
  É a escolha correta para um sistema com sessão em outro armazenamento, e está
  coberta por teste.
- **A projeção é mais um estado a observar.** A tela de provisionamento e os
  indicadores mostram `PENDENTE_SINCRONIZACAO` explicitamente; um pendente
  silencioso seria pior que o problema original.

## O que a decisão remove

- O usuário órfão silencioso: passa a existir caminho pela aplicação, com
  autorização, auditoria e estado.
- A dependência de `IDENTITY_INSERT` e de privilégio de migrator para que um
  servidor da CP consiga trabalhar.
- A concessão de perfil por script de laboratório como único caminho.

`npm run curadoria:perfis` **continua existindo** como ferramenta de diagnóstico
e de recuperação assistida. O que ele não é mais é o único caminho.
