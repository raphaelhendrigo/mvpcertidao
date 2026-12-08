# Baseline de produção — reprodução forense

> **O que este arquivo é.** O registro do que foi **executado nesta máquina**,
> com comando, resultado e data. Não é um plano nem uma promessa. Onde um gate
> não pôde ser executado, está escrito por quê, e o gate fica **BLOQUEADO** —
> não "aprovado antes".

Data da rodada: **2026-09-18**.
HEAD inicial: `12e815e` · HEAD final: `5ab3b6c` (13 commits).
Branch: `feat/saneamento-assistido-curadoria` (local, **não publicada**, sem PR).

---

## 1. Ambiente medido

| Item | Valor medido |
|---|---|
| SO | Windows 10 Pro 10.0.19045 |
| Node.js | v24.14.1 |
| npm | 11.11.0 |
| SQL Server | 2022 RTM 16.0.1000.6 **Express Edition** |
| Instância | `MVPCERTIDOES` (serviço `MSSQL$MVPCERTIDOES`, em execução) |
| Autenticação do servidor | **somente Windows** (`IsIntegratedSecurityOnly = 1`) |
| Terminal desta rodada | **ELEVADO** (`TCM\20386` é `BUILTIN\Administradores`) |
| Usuário do banco de laboratório | `TCM\20386`, papel `mvp_runtime` |

### 1.1 A consequência da elevação

`TCM\20386` é sysadmin **por pertencer a `BUILTIN\Administradores`**. Com token
elevado, `IS_SRVROLEMEMBER('sysadmin')` devolve 1 e a guarda de runtime recusa a
conexão — **corretamente**. Não foi usado nenhum contorno: nem token restrito,
nem `runas`, nem alteração de grupo, nem mudança de política do servidor.

A saída definitiva é um **login dedicado de runtime**. Ela não foi executada
porque a instância está em modo **somente Windows**: criar um login SQL exige
trocar o `LoginMode` do servidor e reiniciar o serviço — uma mudança de política
de autenticação do laboratório, que é decisão do autor, não minha. Está no
bloqueio **B-01**.

---

## 2. Gates executados

Todos os comandos abaixo foram rodados nesta máquina, nesta rodada.

### 2.1 Reprodução do baseline declarado (antes de qualquer alteração)

| Gate | Comando | Resultado | Confere com o declarado? |
|---|---|---|---|
| Suíte | `npm test` | **69 arquivos / 1.092 testes / exit 0** (33,6 s) | sim |
| Typecheck servidor | `tsc -p tsconfig.server.json --noEmit` | exit 0 | sim |
| Typecheck cliente | `tsc -p src/client/tsconfig.json --noEmit` | exit 0 | sim |
| Typecheck testes | `tsc -p tsconfig.server.tests.json --noEmit` | exit 0 | sim |
| Build | `npm run build` | exit 0 | sim |
| BOM | `npm run lint:bom` | exit 0, **394** arquivos | declarado 383 — ver §2.4 |
| PS1 ASCII | `npm run lint:ps1` | exit 0, 7 arquivos | — |
| Trajetórias | `npm run appdb:trajetorias` | **6/6 OK** | sim |
| Integração SQL | `npm run curadoria:verificar` | **46/46 OK** | sim |
| Backup/restauração | `npm run curadoria:recuperacao` | **6/6 OK** | ver §2.4 |

**O baseline declarado se sustenta.** Nenhum número foi encontrado inflado.

### 2.2 Gates que NÃO puderam ser executados

| Gate | Comando | O que aconteceu |
|---|---|---|
| Menor privilégio | `npm run appdb:permissoes` | **exit 1.** `Identidade conectada e SYSADMIN. […] Use um terminal NAO elevado ou uma conta dedicada.` A guarda funcionou. |
| Situação das migrações | `npm run appdb:status` | **exit 1**, mesma recusa — ver §3.1 |
| Fluxo do piloto | `npm run curadoria:piloto` | **exit 1**, `ECONNREFUSED` — depende de uma instância no ar na porta 8099 |
| Reinício | `npm run curadoria:reinicio` | **exit 2**, `uso: … antes\|depois <arquivo-de-estado>` — ver §3.2 |

Os números da rodada anterior (`appdb:permissoes` 86/86, `curadoria:piloto`
37/37, reinício 2/2 + 5/5) **continuam válidos como medição daquela rodada** e
não foram repetidos como se tivessem sido refeitos aqui.

### 2.3 Gate que não existia e foi criado

| Gate | Comando | Resultado |
|---|---|---|
| Dependências | `npm audit` | **15 vulnerabilidades: 9 altas, 6 moderadas** |

Não havia nenhum gate de dependência no `package.json`. Ver §4.

### 2.4 Divergências, todas explicadas

- **BOM 394 vs. 383 declarados.** O contador varre arquivos de texto
  *rastreados*; a rodada anterior acrescentou arquivos. É crescimento, não
  regressão. Ao fim desta rodada: 400.
- **`curadoria:recuperacao` 6/6 vs. 8/8 declarados.** Duas verificações são
  **puladas** quando não há projeção de principal no banco
  (`simulacao de divergencia PULADA — nao ha projecao no banco`). A projeção vem
  de `curadoria:piloto`, que não executou. Cascata da elevação, não falha.

---

## 3. Defeitos encontrados **executando**, não lendo

Nenhum destes aparece na leitura do código nem com a suíte verde.

### 3.1 A causa da falha sumia do log e do console — `06fefe3`

Subir o servidor falhava imprimindo **apenas** `Falha fatal ao iniciar
aplicacao.` O arquivo registrava
`{"statusCode":409,"code":"APP_SQLITE_WRITE_LOCK_HELD"}`: **sem a frase**.

Duas causas somadas:

1. `JSON.stringify(new Error("x"))` devolve `"{}"` — `name`, `message` e `stack`
   não são enumeráveis;
2. `write()` mandava só `message` ao console; `meta` ia apenas para o arquivo.

Corrigido e **verificado contra a falha real**. O operador agora recebe qual
processo detém o lock, desde quando e qual arquivo remover.

> **Registro honesto de uma inferência minha que estava errada.** Atribuí a
> falha de partida à guarda de sysadmin. Não era: era o lock de escrita retido
> pelo servidor de homologação de 15/09 (**pid 21180, porta 8081, commit
> `a4a27f7`, ainda no ar**). O comportamento do lock estava correto; o que estava
> errado era ele não dizer isso.

### 3.2 `appdb:status` e `curadoria:reinicio` não são operáveis como documentado

- `appdb:status` é a única forma de consultar a situação das migrações, e roda em
  modo **runtime** (`--status` não chama `usarModoMigrator()`). O terminal que
  aplica migrações é, por construção, o elevado — e nele o comando recusa. Quem
  administra o banco não consegue consultar o estado dele.
- `npm run curadoria:reinicio` sozinho **não funciona**: o script exige
  `antes|depois <arquivo>` e o `package.json` não os passa. A continuidade cita
  o comando como se fosse executável direto.

Ambos estão registrados, **não corrigidos nesta rodada** (são mudanças de
contrato de script que merecem decisão do autor), e constam da matriz de gates.

### 3.3 Nove vulnerabilidades altas, uma delas explorável com impacto direto — `f9f6391`

Ver §4.

### 3.4 A recomendação de `trustProxy` do repositório virou perigosa — `f9f6391`

Ver §4.2.

---

## 4. Segurança

### 4.1 Dependências

| Momento | Crítica | Alta | Moderada | Total |
|---|---|---|---|---|
| Baseline | 0 | **9** | 6 | 15 |
| Após `npm audit fix` | 0 | 1 | 2 | 3 |
| Após `@fastify/static@^10.1.4` | **0** | **0** | 2 | 2 |

A relevante era **`@fastify/static` 9.x**, dependência direta:

- GHSA-83w8-p2f5-377r — *route guard bypass via path traversal* (CVSS 7.5)
- GHSA-8pvw-jcv7-9cmj — *authorization bypass via non-canonical URL paths*

**O impacto aqui não é teórico.** O plugin serve `dist/client` no prefixo `/`, e
`.env` e `data/app.sqlite` estão **dois níveis acima**. Uma travessia
bem-sucedida entrega string de conexão, `SESSION_SECRET` e a base com dados
pessoais, por requisição **sem autenticação**.

Restam **2 moderadas** (`exceljs`/`uuid`) cujo "fix" do npm é um **downgrade** de
`exceljs` 4.4.0 → 3.4.0. Downgrade de major não é correção: ficam como **risco
aceito e rastreado**, não aplicadas.

Regressão permanente: `src/server/security/arquivosEstaticos.test.ts`, 14
caminhos hostis (`../`, `%2f`, `%252e` duplo-encoded, barra invertida, `....//`).
A asserção é sobre o **conteúdo**, não o status — um 200 com a SPA é inofensivo,
um 200 com `SESSION_SECRET=` não é. Inclui verificação de que o plugin está mesmo
servindo `dist/client`: sem ela, um ambiente sem build faria todo caminho hostil
cair no *notFoundHandler* e os testes passariam por engano.

### 4.2 Contagem de hops no `trustProxy` deixou de ser honrada

Encontrado pelo `tsc` depois do upgrade. No Fastify atual
(`lib/request.js#getTrustProxyFn`):

```js
if (typeof tp === 'number') {
  // Hop-count-only trust cannot validate the immediate peer. Fail closed
  return function () { return false }
}
```

Um número passou a significar **"não confie em ninguém"**. Quem configurasse
`SECURITY_TRUST_PROXY=2` teria `request.ip` igual ao endereço do **proxy** em
toda requisição — e o rate limit contaria a instituição inteira num balde só,
**sem erro visível**.

O repositório **recomendava hops em três lugares**: o comentário do `env.ts`, a
mensagem de `TRUST_PROXY_IRRESTRITO` e um teste que afirmava *"ACEITA trustProxy
por número de hops em produção"*. Os três foram corrigidos para lista de
IPs/sub-redes, e valor numérico passou a **bloquear o startup**
(`TRUST_PROXY_HOPS_NAO_SUPORTADO`), em qualquer ambiente.

### 4.3 O que foi verificado e está correto

- `.env` está no `.gitignore` (`git check-ignore` confirma) e não há segredo
  versionado.
- A base institucional `etcm` **não foi tocada**: nenhuma escrita, nenhuma
  conexão de escrita, `SQLSERVER_READONLY` intacto.
- `pjCertidaoService.ts`, `chaveCanonica()` e `buscarCanonicaPorHash()` **não
  foram alterados**.

---

## 5. O corte de persistência: o que mudou de verdade

### 5.1 Situação inicial

Nove consumidores síncronos de `sql.js`, conferidos **no código** (não na lista):
`app.ts`, `auditRepository`, `authService`, `dashboardRepository`,
`saneamentoRepository`, `cnpjClassificationService`, `feedbackService`,
`adminRoutes`, `healthRoutes`.

### 5.2 O que estava faltando para destravar

Converter um consumidor ao contrato assíncrono obrigava, no mesmo commit, a
apontá-lo para o SQL Server — trocar **contrato** e **motor** de uma vez, sem
poder separar uma regressão da outra. Com nove consumidores, isso é um
*big-bang*.

`c1baca5` entrega o **provider assíncrono sobre sql.js**, que parte a conversão
em duas etapas verificáveis. O ponto difícil foi a transação: `LocalSqlite`
persiste com `db.export()`, que fecha e reabre o banco e **destrói a transação
aberta** — e num contrato assíncrono qualquer `await` dentro de `work` dá chance
a outra tarefa de escrever. Resolvido com escopo de transação explícito no
`LocalSqlite` e **mutex de processo** no provider. O teste *"escrita concorrente
espera a transação terminar"* falha sem o mutex.

### 5.3 O achado que mais importa desta rodada

`cutoverReadiness` respondia a **uma** pergunta: *"este consumidor ainda chama
`getLocalDb`?"*. É uma pergunta sobre a **forma**. Ela não alcança o **dialeto** —
e o dialeto está em **todos** os consumidores:

| Consumidor | Dialeto encontrado |
|---|---|
| `auditRepository` | `FROM audit_logs`, `INTO incidents` |
| `authService` | `FROM users`, `INTO sessions` |
| `dashboardRepository` | `FROM query_history`, `feedback`, `rule_versions` + `LIMIT` |
| `saneamentoRepository` | `FROM saneamento_*` + `LIMIT` |
| `cnpjClassificationService` | `FROM query_history` |
| `feedbackService` | **`last_insert_rowid()`** + `FROM feedback` + `LIMIT` |
| `adminRoutes` | `FROM rule_versions`, `query_history` + `LIMIT` |

No `sql.js` as tabelas se chamam assim. No SQL Server a `0001_init` cria
`app.users`, `app.feedback`, `audit.audit_logs` — **com schema**. `LIMIT` e
`last_insert_rowid()` não existem em T-SQL.

**Consequência:** era possível converter os nove, esvaziar a lista, o startup
liberar `APP_PERSISTENCE_PROVIDER=sqlserver` — e **toda** consulta falhar por
objeto inexistente. É o mesmo **corte falso** que o módulo foi escrito para
impedir, um nível mais fundo: de *"anuncia SQL Server e grava no SQLite"* para
*"anuncia SQL Server e não grava em lugar nenhum"*.

`6430b75` fecha isso: `avaliarProntidaoCorte` passa a exigir as **duas** listas
vazias, e o teste arquitetural varre o código com o próprio analisador —
reprovando lista incompleta **ou com sobra**.

### 5.4 A terceira forma do corte falso

Ao fim da rodada as **duas listas de código esvaziaram**. Esse é o momento mais
perigoso da história inteira deste módulo: um guarda que olhasse só o código
liberaria `APP_PERSISTENCE_PROVIDER=sqlserver` **agora**.

E seria a pior coisa a fazer:

- **os dados continuam em `data/app.sqlite`.** Ninguém os migrou. O sistema
  subiria com usuários, sessões, trilha e histórico **vazios**;
- a identidade da aplicação **nunca foi verificada sem privilégio** (B-01): a
  prova de menor privilégio de hoje depende de terminal não elevado, que é um
  **token** restrito, não uma conta;
- **não houve ensaio de corte** com congelamento, reconciliação e retorno.

As duas primeiras formas do corte falso quebravam **visivelmente** (persistência
no lugar errado; consulta em objeto inexistente). Esta **não quebra**: a
aplicação sobe, anuncia SQL Server, e os usuários sumiram. Parece sucesso.

Por isso o gate ganhou uma terceira dimensão,
`PRECONDICOES_OPERACIONAIS_PENDENTES`, com três itens que **nenhuma varredura de
código pode provar**. Eles saem de lá quando alguém verificar, com evidência
nesta matriz.

> O corte continua **bloqueado**, e agora pelo motivo certo: não é mais "falta
> converter código", é **"falta migrar o dado e verificar a conta"**.

### 5.5 Situação ao fim da rodada

| Dimensão | Início | Fim |
|---|---|---|
| Consumidores síncronos (forma) | 9 | **0** |
| Consumidores com SQL não portável (dialeto) | não medido | **0** |
| Precondições operacionais | não existia | **3 pendentes** |
| Corte liberado? | não | **não** — pelo motivo certo |

Os nove foram convertidos **de verdade**: as listas esvaziaram porque o **teste
arquitetural varre o código** e reprovaria lista que não corresponda, não porque
alguém editou um número.

### 5.6 Defeitos de portabilidade encontrados **executando**

Nenhum destes aparece lendo código, e nenhum apareceria numa suíte que só roda
sobre `sql.js`. Todos vieram de `npm run corte:dialeto`, que executa o mesmo
código contra os **dois** motores e compara.

| Onde | Defeito | Efeito no corte |
|---|---|---|
| `app.users` (SQL Server) | **faltavam `ativo` e `deve_trocar_senha`** — a ADR-022 só alterou o esquema do sql.js | **ninguém conseguiria entrar no sistema**. Migration `0008` |
| `dashboardRepository` | `AVG` sobre coluna `INT` faz **divisão inteira** no SQL Server | o painel **mentiria** sem erro: medido `3,0000` contra `3,3333` |
| `adminRoutes` | coluna nua fora do `GROUP BY` | aceito pelo SQLite, **recusado** pelo SQL Server: 500 para o admin |
| `authService` | `CURRENT_TIMESTAMP` é UTC no SQLite e **hora local** no SQL Server, enquanto o `DEFAULT` da coluna é `SYSUTCDATETIME()` | a mesma coluna passaria a **misturar dois fusos** |
| `feedbackService` | `last_insert_rowid()` numa leitura separada do `INSERT` | uma releitura com retry podia devolver **o id de outra escrita** |
| `saneamentoRepository` | parâmetro **órfão** (`[runId, limite]`) após o `LIMIT ?` sair do SQL | descasamento de parâmetros — o motivo de `topSeguro` existir |

### 5.7 `scripts/` não passa por typecheck

`tsconfig.server.json` e o de testes incluem **apenas `src/server/**`**. Nenhum
dos 40+ scripts — **incluindo os que servem de gate** — é verificado.

Foi assim que um valor inválido (`mode: "completo"`, fora do union
`"mock" | "dry_run" | "real"`) chegou até a execução e só falhou no `CHECK` do
SQL Server.

**Medido: 13 erros hoje**, a maioria de import de `.mjs` sem declaração. Não
corrigidos nesta rodada: são scripts não relacionados ao corte. Fica o número
para a próxima dimensionar.

---

## 6. Suíte ao longo da rodada

| Momento | Arquivos | Testes |
|---|---|---|
| Baseline | 69 | 1.092 |
| Fim | **77** | **1.259** |

167 testes novos — entre eles os **primeiros** de autenticação, `feedbackService`,
`auditRepository` e `/health/local-db`, que não tinham nenhum. `npm run build` exit 0 e os **três** `tsc` exit 0 ao fim.
`appdb:trajetorias` 6/6 e `curadoria:verificar` 46/46 reexecutados **depois** do
upgrade de dependências.

---

## 7. Bloqueios ativos

| ID | Bloqueio | Responsável | O que destrava |
|---|---|---|---|
| **B-01** | Login dedicado de runtime. A instância está em modo **somente Windows**; criar login SQL exige trocar `LoginMode` e reiniciar o serviço — política do laboratório, decisão do autor. | **autor** (lab) / DBA (produção) | `appdb:permissoes`, `curadoria:piloto`, `curadoria:reinicio`, e a prova de menor privilégio deixa de depender de terminal não elevado |
| **B-02** | Conta de leitura dedicada na réplica | DBA | fila `OPERACAO` deixa de ficar vazia |
| **B-03** | Rota de rede até a réplica | NTI | idem |
| **B-04** | Mecanismo e periodicidade de atualização da réplica | DBA | publicação deixa de ser recusada por `FONTE_DESATUALIZADA` |
| **B-05** | Identificadores dos dois servidores da CP, adjudicador e janela | CP | piloto sintético (P17, PRD-24/25) |
| **B-06** | Amostra-ouro rotulada | CP | comparação de métodos (PRD-26) |
| **B-07** | Homologação da política de dupla revisão | CP | PRD-27 |

> O servidor de homologação **pid 21180** (porta 8081, commit `a4a27f7`, no ar
> desde 15/09) detém o lock de escrita do `data/app.sqlite`. Ele precisa ser
> encerrado antes de qualquer ensaio que exija subir a aplicação sobre o banco
> local do projeto.

---

## 8. O que **não** foi feito, e por quê

- **Nenhum `push`, PR, merge, tag, release ou deploy.** A branch continua local.
- **Nenhuma alteração na `etcm`** nem na réplica.
- **Nenhuma conexão `production_readonly`** ligada.
- **Nenhuma integração da certidão** com a camada curada.
- **Nenhuma mudança de política do servidor SQL** (ver B-01).
- **Nenhuma aprovação humana inferida** a partir de teste automatizado.
